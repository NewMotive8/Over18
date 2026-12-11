import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export type Db = ReturnType<typeof createDb>['db'];

/**
 * A transaction, as the callback receives it.
 *
 * Named here so a service that must run several statements as one unit can say
 * so in its signature instead of each module deriving the same type again.
 */
export type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * A database or a transaction: anything a query can be issued against.
 *
 * Structural rather than a union, following `economy-resolver`'s `Reader`: a
 * transaction is not a `Db` (it has no `$client`), so a union of the two is
 * assignable to neither. Naming the surface instead means both satisfy it and
 * either can be passed on.
 *
 * Used by services called BOTH on their own and from inside a caller's unit of
 * work. A service typed this way must not open a transaction of its own
 * expecting isolation -- nested ones are savepoints.
 */
export type Queryable = Pick<
  Db,
  'select' | 'selectDistinctOn' | 'execute' | 'insert' | 'update' | 'delete' | 'transaction'
>;

/**
 * Creates a connection pool + Drizzle instance for the given DATABASE_URL.
 * Kept as a factory (rather than a module-level singleton) so tests can
 * point at an isolated database.
 */
export function createDb(databaseUrl: string) {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });
  return { db, pool };
}
