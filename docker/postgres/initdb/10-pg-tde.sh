#!/usr/bin/env bash
# Encryption at rest with Percona pg_tde. Runs once, on the very first start of
# an empty data directory (before the bot's migrations create any table).
#
# - The key lives in the keyring file at $PG_TDE_KEYRING (its own volume, not
#   the data volume), so a copy of the data volume or a backup of it is
#   unreadable on its own.
# - Every database (template1 included, so new ones inherit it) gets the
#   extension; one principal key is the default for all of them and also
#   encrypts the WAL.
# - default_table_access_method=tde_heap makes every table, its indexes and
#   TOAST encrypted, and pg_tde.wal_encrypt encrypts the WAL. Both are written
#   with ALTER SYSTEM and take effect when the entrypoint restarts the server
#   at the end of initialisation, i.e. before the bot ever connects.
set -euo pipefail

keyring="${PG_TDE_KEYRING:-/keys/pg_tde.keyring}"
mkdir -p "$(dirname "$keyring")"

psql=(psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --no-password)

for db in template1 postgres "$POSTGRES_DB"; do
  "${psql[@]}" --dbname "$db" -c 'CREATE EXTENSION IF NOT EXISTS pg_tde;'
done

"${psql[@]}" --dbname postgres <<SQL
SELECT pg_tde_add_global_key_provider_file('bot-keyring', '${keyring}');
SELECT pg_tde_create_key_using_global_key_provider('bot-principal-key', 'bot-keyring');
SELECT pg_tde_set_default_key_using_global_key_provider('bot-principal-key', 'bot-keyring');
SELECT pg_tde_set_server_key_using_global_key_provider('bot-principal-key', 'bot-keyring');
ALTER SYSTEM SET default_table_access_method = 'tde_heap';
ALTER SYSTEM SET pg_tde.wal_encrypt = 'on';
SQL

echo "pg_tde: encryption at rest configured (keyring ${keyring})."
