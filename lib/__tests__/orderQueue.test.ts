import fs from "fs";
import os from "os";
import path from "path";
import { createClient, type Client } from "@libsql/client";
import { createRawClient, createTestDb, getDb, migrate } from "../db";
import { OrderQueueManager } from "../orderQueue";

describe("OrderQueueManager with libSQL", () => {
  async function freshQueue() {
    const db = await createTestDb();
    return { queue: new OrderQueueManager(db), db };
  }

  it("adds orders and generates autoincrement ID from database", async () => {
    const { queue } = await freshQueue();
    const order1 = await queue.addOrder({
      customerName: "Alice",
      item: "Espresso",
      priority: 2,
    });
    const order2 = await queue.addOrder({
      customerName: "Bob",
      item: "Cappuccino",
      priority: 3,
    });

    expect(order1.id).toBe(1);
    expect(order2.id).toBe(2);
    expect(await queue.queueSize()).toBe(2);
  });

  it("ranks faculty delivery as priority 1 above student orders", async () => {
    const { queue } = await freshQueue();
    await queue.addOrder({
      customerName: "Student A",
      item: "Latte",
      priority: 2,
    });
    await queue.addOrder({
      customerName: "Prof. Rao",
      item: "Filter Coffee",
      priority: 3,
      isFacultyDelivery: true,
      deliveryLocation: "CSE Dept",
    });

    const next = await queue.serveNextOrder();
    expect(next.customerName).toBe("Prof. Rao");
    expect(next.priority).toBe(1);
    expect(next.isFacultyDelivery).toBe(true);

    const second = await queue.serveNextOrder();
    expect(second.customerName).toBe("Student A");
  });

  it("throws when queue is empty", async () => {
    const { queue } = await freshQueue();
    await expect(queue.serveNextOrder()).rejects.toThrow("Queue is empty");
  });

  it("getAllOrders returns sorted array without serving", async () => {
    const { queue } = await freshQueue();
    await queue.addOrder({ customerName: "Student A", item: "Latte", priority: 2 });
    await queue.addOrder({ customerName: "Staff B", item: "Tea", priority: 3 });

    const all = await queue.getAllOrders();
    expect(all).toHaveLength(2);
    expect(all[0].customerName).toBe("Student A");
    expect(await queue.queueSize()).toBe(2);
  });

  it("ignores TURSO_* env vars during Jest tests", async () => {
    const prevUrl = process.env.TURSO_DATABASE_URL;
    const prevToken = process.env.TURSO_AUTH_TOKEN;

    process.env.TURSO_DATABASE_URL = "libsql://should-be-ignored.turso.io";
    process.env.TURSO_AUTH_TOKEN = "should-be-ignored-token";

    try {
      const client = createRawClient();
      client.close();
      const db = await getDb();
      const res = await db.execute("SELECT 1 AS ok;");
      expect(Number(res.rows[0].ok)).toBe(1);
      db.close();
    } finally {
      if (prevUrl === undefined) delete process.env.TURSO_DATABASE_URL;
      else process.env.TURSO_DATABASE_URL = prevUrl;
      if (prevToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
      else process.env.TURSO_AUTH_TOKEN = prevToken;
    }
  });

  describe("atomic order claiming (local file DB)", () => {
    let tmpDir: string;
    let clientA: Client;
    let clientB: Client;

    beforeAll(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-queue-atomic-"));
      const dbPath = path.join(tmpDir, "test.db").replace(/\\/g, "/");
      clientA = createClient({ url: `file:${dbPath}` });
      clientB = createClient({ url: `file:${dbPath}` });
      await migrate(clientA);
      await clientA.execute("PRAGMA busy_timeout = 3000;");
      await clientB.execute("PRAGMA busy_timeout = 3000;");
    });

    beforeEach(async () => {
      await clientA.execute("DELETE FROM orders;");
    });

    afterAll(async () => {
      clientA.close();
      clientB.close();
      await new Promise((r) => setTimeout(r, 100));
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Windows may hold SQLite file handle until worker exits
      }
    });

    it("never serves the same order twice under concurrent claims and retries next", async () => {
      const q1 = new OrderQueueManager(clientA);
      const q2 = new OrderQueueManager(clientB);

      await q1.addOrder({ customerName: "First", item: "Espresso", priority: 1 });
      await q1.addOrder({ customerName: "Second", item: "Latte", priority: 2 });

      const [servedA, servedB] = await Promise.all([
        q1.serveNextOrder(),
        q2.serveNextOrder(),
      ]);

      expect(servedA.id).not.toBe(servedB.id);
      expect([servedA.customerName, servedB.customerName].sort()).toEqual([
        "First",
        "Second",
      ]);
      expect(await q1.queueSize()).toBe(0);
    });

    it("allows only one winner when two workers race for a single order", async () => {
      const q1 = new OrderQueueManager(clientA);
      const q2 = new OrderQueueManager(clientB);

      await q1.addOrder({ customerName: "Only One", item: "Masala Chai", priority: 2 });

      const results = await Promise.allSettled([
        q1.serveNextOrder(),
        q2.serveNextOrder(),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(await q1.queueSize()).toBe(0);
    });
  });
});
