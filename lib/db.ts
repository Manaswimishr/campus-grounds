// Turso (libSQL) / local SQLite connection + lazy schema migration for Campus Grounds.
// Cached on globalThis so Next.js serverless / hot reloads do not open redundant handles.

import { createClient as createWebClient } from "@libsql/client/web";
import { createClient as createNodeClient, type Client } from "@libsql/client";
import fs from "fs";
import path from "path";

const SCHEMA_PATH = path.join(process.cwd(), "lib", "schema.sql");

declare global {
  // eslint-disable-next-line no-var
  var __cafeDbClient: Client | undefined;
  // eslint-disable-next-line no-var
  var __cafeDbMigration: Promise<void> | undefined;
}

export function isTestEnv(): boolean {
  return process.env.NODE_ENV === "test" || process.env.JEST_WORKER_ID !== undefined;
}

export function createRawClient(): Client {
  if (isTestEnv()) {
    return createNodeClient({ url: "file::memory:" });
  }

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (tursoUrl) {
    if (tursoUrl.startsWith("libsql:") || tursoUrl.startsWith("https:") || tursoUrl.startsWith("http:")) {
      return createWebClient({
        url: tursoUrl,
        authToken: tursoToken,
      });
    }
    return createNodeClient({
      url: tursoUrl,
      authToken: tursoToken,
    });
  }

  if (process.env.VERCEL) {
    throw new Error("TURSO_DATABASE_URL is not configured for Vercel deployment.");
  }

  // Fallback to local file database
  const dbDir = path.join(process.cwd(), "data");
  fs.mkdirSync(dbDir, { recursive: true });
  const localDbPath = path.join(dbDir, "local.db");
  const normalizedPath = localDbPath.replace(/\\/g, "/");
  return createNodeClient({ url: `file:${normalizedPath}` });
}

export async function migrate(client: Client): Promise<void> {
  const sql = fs.readFileSync(SCHEMA_PATH, "utf8");
  await client.executeMultiple(sql);

  // Guarded schema updates for existing databases
  const tableInfo = await client.execute("PRAGMA table_info(orders);");
  const existingCols = new Set(tableInfo.rows.map((r: any) => String(r.name)));

  const alterColumns: Array<[string, string]> = [
    ["token", "ALTER TABLE orders ADD COLUMN token TEXT;"],
    ["payment_status", "ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid';"],
    ["razorpay_order_id", "ALTER TABLE orders ADD COLUMN razorpay_order_id TEXT;"],
    ["razorpay_payment_id", "ALTER TABLE orders ADD COLUMN razorpay_payment_id TEXT;"],
    ["amount_paise", "ALTER TABLE orders ADD COLUMN amount_paise INTEGER NOT NULL DEFAULT 0;"],
  ];

  for (const [colName, alterSql] of alterColumns) {
    if (!existingCols.has(colName)) {
      await client.execute(alterSql);
    }
  }

  await client.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_token ON orders(token);");
  await client.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_razorpay_order_id ON orders(razorpay_order_id);");
  await client.execute("CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);");
}

/** Fresh in-memory database with schema applied — isolated for unit tests. */
export async function createTestDb(): Promise<Client> {
  const client = createNodeClient({ url: "file::memory:" });
  await migrate(client);
  return client;
}

export async function getDb(): Promise<Client> {
  if (isTestEnv()) {
    return createTestDb();
  }

  if (!globalThis.__cafeDbClient) {
    globalThis.__cafeDbClient = createRawClient();
  }
  const client = globalThis.__cafeDbClient;

  if (!globalThis.__cafeDbMigration) {
    globalThis.__cafeDbMigration = migrate(client).catch((err) => {
      globalThis.__cafeDbMigration = undefined;
      throw err;
    });
  }
  await globalThis.__cafeDbMigration;

  return client;
}
