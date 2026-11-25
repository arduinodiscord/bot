-- Encryption at rest (pg_tde) does not cover system catalogs, and ANALYZE
-- stores sampled column values in one of them (pg_statistic). Turn column
-- statistics off for every table so no sample of our data is ever written
-- unencrypted. The bot re-applies this on every start for later columns
-- (src/utils/dbEncryption.ts).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT n.nspname, c.relname, a.attname
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attstattarget IS DISTINCT FROM 0
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ALTER COLUMN %I SET STATISTICS 0', r.nspname, r.relname, r.attname);
  END LOOP;
END $$;
