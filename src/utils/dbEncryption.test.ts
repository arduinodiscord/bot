import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DISABLE_COLUMN_STATISTICS_SQL, encryptionVerdict } from './dbEncryption';

test('encryption verdict: no extension, all encrypted, or a gap', () => {
  assert.deepEqual(encryptionVerdict(false, 0, 0), { kind: 'unencrypted' });
  assert.deepEqual(encryptionVerdict(true, 44, 44), { kind: 'encrypted', total: 44 });
  assert.deepEqual(encryptionVerdict(true, 44, 40), { kind: 'partial', total: 44, encrypted: 40 });
});

test('the startup statistics guard and the migration run the same SQL', () => {
  const migration = readFileSync(
    join(process.cwd(), 'prisma/migrations/20261125050000_no_column_statistics/migration.sql'),
    'utf8'
  );
  const body = (sql: string) => sql.slice(sql.indexOf('DO $$')).trim();
  assert.equal(body(migration), body(DISABLE_COLUMN_STATISTICS_SQL));
});
