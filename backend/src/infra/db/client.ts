import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';

import * as schema from './schema/index.js';

export type DbSchema = typeof schema;
export type DbClient = NodePgDatabase<DbSchema>;

export function createDbClient(pool: pg.Pool): DbClient {
  return drizzle(pool, { schema });
}
