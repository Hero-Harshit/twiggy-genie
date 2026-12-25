import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

const { Pool } = pg;

declare global {
  // eslint-disable-next-line no-var
  var __twiggyPgPool: pg.Pool | undefined;
}

export function getPool(connectionString?: string): pg.Pool {
  const url = connectionString ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set.');
  }
  if (!globalThis.__twiggyPgPool) {
    globalThis.__twiggyPgPool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalThis.__twiggyPgPool;
}

export function getDb(connectionString?: string) {
  return drizzle(getPool(connectionString), { schema });
}

export type TwiggyDb = ReturnType<typeof getDb>;
export * from './schema.js';
