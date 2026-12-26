import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

declare global {
  var twiggyPool: Pool | undefined;
}

export function getPool(): Pool {
  if (globalThis.twiggyPool) {
    return globalThis.twiggyPool;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to access Twiggy's database.");
  }

  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 5_000,
  });

  globalThis.twiggyPool = pool;
  return pool;
}

export function query<Row extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<QueryResult<Row>> {
  return getPool().query<Row>(text, values);
}

export async function withUserLock<T>(userId: string, action: () => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  const lockKey = `twiggy-user:${userId}`;
  try {
    await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [lockKey]);
    return await action();
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [lockKey]);
    } finally {
      client.release();
    }
  }
}

export async function inTransaction<T>(
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await action(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
