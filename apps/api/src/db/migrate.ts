import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Pool } from 'pg';

// SQL files are checked-in trusted source, never supplied by HTTP users.
const defaultDir = fileURLToPath(new URL('../../../src/db/migrations/', import.meta.url));
export async function migrate(pool: Pool, dir = defaultDir): Promise<string[]> {
  const names = (await readdir(dir)).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  if (!names.length) throw new Error('No migrations found');
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(186230071, 1)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const name of names) {
      const sql = await readFile(join(dir,name),'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const old = await client.query<{checksum: string}>('SELECT checksum FROM schema_migrations WHERE name=$1',[name]);
      if (old.rows[0]) {
        if (old.rows[0].checksum !== checksum) throw new Error('Migration checksum mismatch: '+name);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',[name,checksum]);
      applied.push(name);
    }
    await client.query('COMMIT');
    return applied;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
