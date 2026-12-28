import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { schema } from './schema.ts';

// Query is the one function the rest of the app needs: SQL in, rows out.
export type Query = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;
export interface Db {
  q: Query;
  tx: <T>(work: (q: Query) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
}

const DATE = 1082; // Postgres type id. Keep dates as plain strings.

export async function openDb(url = process.env.DATABASE_URL, dataDir?: string): Promise<Db> {
  const db = url ? openPostgres(url) : await openEmbedded(dataDir);
  if (url) await db.q(schema);
  return db;
}

function openPostgres(url: string): Db {
  pg.types.setTypeParser(DATE, (v) => v);
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  // Neon closes idle connections. Without this handler that would crash the server.
  pool.on('error', (e) => console.error('Database connection lost:', e.message));
  return {
    q: async (sql, params) => (await pool.query(sql, params as any[])).rows,
    tx: async (work) => {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await work(async (sql, params) => (await client.query(sql, params as any[])).rows);
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

// With no DATABASE_URL the app runs on an embedded Postgres, so local setup and tests need nothing installed.
async function openEmbedded(dataDir?: string): Promise<Db> {
  const lite = await PGlite.create({ dataDir, parsers: { [DATE]: (v: string) => v } });
  await lite.exec(schema);
  return {
    q: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (work) => lite.transaction((t) => work(async (sql, params) => (await t.query(sql, params as any[])).rows as any[])) as Promise<any>,
    close: () => lite.close(),
  };
}
