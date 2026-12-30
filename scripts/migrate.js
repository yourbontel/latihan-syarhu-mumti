import pg from 'pg';
import { ensureDatabaseSchema, normalizePgConnectionString } from '../server/handler.js';

const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL_POOLED;
if (!raw) {
  console.error('[db:migrate] DATABASE_URL belum diatur.');
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: normalizePgConnectionString(raw),
  max: 1,
  connectionTimeoutMillis: 15000,
});

try {
  await ensureDatabaseSchema(pool, { force: true });
  console.log('[db:migrate] Skema database Mumti Study siap.');
} finally {
  await pool.end();
}
