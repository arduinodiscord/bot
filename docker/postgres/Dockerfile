# Postgres with encryption at rest (Percona pg_tde). See initdb/10-pg-tde.sh.
FROM percona/percona-distribution-postgresql:18.7

USER root
# The keyring gets its own volume at /keys. A named volume takes the ownership
# of the directory it is mounted over, so create it here owned by postgres.
RUN mkdir -p /keys && chown postgres:postgres /keys && chmod 700 /keys
COPY --chmod=755 initdb/ /docker-entrypoint-initdb.d/
USER 26

ENV PG_TDE_KEYRING=/keys/pg_tde.keyring
# pg_tde must be preloaded on every start, including initdb's temporary server.
CMD ["postgres", "-c", "shared_preload_libraries=pg_tde"]
