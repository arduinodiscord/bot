#!/usr/bin/env bash
# One-time move of the bot's data from the old, unencrypted Postgres 16 volume
# (`pgdata`) to the encrypted Postgres 18 + pg_tde database (`pgdata-encrypted`).
#
# Run from the repo root on the server, with the bot stopped:
#   docker compose stop bot
#   scripts/migrate-db-to-encrypted.sh
#
# What it does:
#   1. Starts a temporary Postgres 16 on the old volume (read only use).
#   2. Starts the new encrypted `db` service (first start sets up pg_tde).
#   3. Dumps the old database with the new pg_dump and restores it in three
#      steps: schema, then column statistics off (so no sampled values are ever
#      written to the unencrypted catalog), then data and indexes.
#   4. Compares row counts table by table and checks every table is encrypted.
# The old volume is left untouched, so this can be re-run or rolled back.
set -euo pipefail

cd "$(dirname "$0")/.."
DB_USER="${POSTGRES_USER:-arduino}"
DB_NAME="${POSTGRES_DB:-arduino}"
DB_PASS="${POSTGRES_PASSWORD:-arduino}"
[ -f .env ] && set -a && . ./.env && set +a && DB_USER="${POSTGRES_USER:-$DB_USER}" DB_NAME="${POSTGRES_DB:-$DB_NAME}" DB_PASS="${POSTGRES_PASSWORD:-$DB_PASS}"

PROJECT="$(docker compose config --format json | grep -o '"name": *"[^"]*"' | head -1 | sed 's/.*"\([^"]*\)"$/\1/')"
OLD_VOLUME="${OLD_VOLUME:-${PROJECT}_pgdata}"
NETWORK="${PROJECT}_default"
OLD="${PROJECT}-old-pg16"

if docker compose ps --status running --services 2>/dev/null | grep -qx bot; then
  echo "Stop the bot first: docker compose stop bot" >&2
  exit 1
fi
if ! docker volume inspect "$OLD_VOLUME" >/dev/null 2>&1; then
  echo "Old volume $OLD_VOLUME not found; nothing to move." >&2
  exit 1
fi

cleanup() { docker rm -f "$OLD" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "==> Starting the encrypted database"
docker compose up -d --build db
until docker compose exec -T db pg_isready -U "$DB_USER" >/dev/null 2>&1; do sleep 1; done
# The first start runs initdb and restarts once; wait for the final server.
sleep 3
until docker compose exec -T db pg_isready -U "$DB_USER" >/dev/null 2>&1; do sleep 1; done

new_sql() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -tAc "$1"; }
if [ "$(new_sql "select count(*) from pg_tables where schemaname='public'")" != "0" ]; then
  echo "The encrypted database already has tables. Refusing to restore over them." >&2
  echo "(To start over: docker compose down, then docker volume rm ${PROJECT}_pgdata-encrypted ${PROJECT}_pgkeys)" >&2
  exit 1
fi

echo "==> Starting the old Postgres 16 on $OLD_VOLUME"
docker run -d --name "$OLD" --network "$NETWORK" \
  -e POSTGRES_PASSWORD="$DB_PASS" -v "$OLD_VOLUME:/var/lib/postgresql/data" postgres:16-alpine >/dev/null
until docker exec "$OLD" pg_isready -U "$DB_USER" >/dev/null 2>&1; do sleep 1; done

echo "==> Dumping and restoring (schema, statistics off, data)"
docker compose exec -T -e PGPASSWORD="$DB_PASS" db sh -euc "
  pg_dump -h '$OLD' -U '$DB_USER' -d '$DB_NAME' -Fc --no-table-access-method --no-statistics -f /tmp/bot.dump
  pg_restore -U '$DB_USER' -d '$DB_NAME' --section=pre-data --no-owner --no-table-access-method /tmp/bot.dump
"
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" \
  < prisma/migrations/20261125050000_no_column_statistics/migration.sql >/dev/null
docker compose exec -T db sh -euc "
  pg_restore -U '$DB_USER' -d '$DB_NAME' --section=data --no-owner --no-table-access-method /tmp/bot.dump
  pg_restore -U '$DB_USER' -d '$DB_NAME' --section=post-data --no-owner --no-table-access-method /tmp/bot.dump
  rm -f /tmp/bot.dump
"

echo "==> Verifying"
COUNT_SQL="select string_agg(format('%s=%s', t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', t), false, true, '')))[1]::text), ' ' order by t) from (select tablename t from pg_tables where schemaname='public') s"
old_counts="$(docker exec "$OLD" psql -U "$DB_USER" -d "$DB_NAME" -tAc "$COUNT_SQL")"
new_counts="$(new_sql "$COUNT_SQL")"
if [ "$old_counts" != "$new_counts" ]; then
  echo "Row counts differ!" >&2
  echo " old: $old_counts" >&2
  echo " new: $new_counts" >&2
  exit 1
fi
unencrypted="$(new_sql "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p','i') and not pg_tde_is_encrypted(c.oid)")"
if [ "$unencrypted" != "0" ]; then
  echo "$unencrypted tables or indexes are not encrypted!" >&2
  exit 1
fi

echo "OK: every table matches the old database row for row, and all of them are encrypted."
echo "Next: start the bot (docker compose up -d). Its log should say 'Database: encrypted at rest'."
echo "Back up the key volume (${PROJECT}_pgkeys) somewhere safe. Once you are happy, remove the old data:"
echo "  docker volume rm $OLD_VOLUME"
