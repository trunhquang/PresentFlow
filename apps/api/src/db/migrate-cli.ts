import { Pool } from 'pg';
import { migrate } from './migrate.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required');
const pool = new Pool({connectionString: process.env.DATABASE_URL});
try {
  const applied = await migrate(pool);
  console.log('Applied migrations:', applied.length ? applied.join(', ') : 'none');
} finally {
  await pool.end();
}
