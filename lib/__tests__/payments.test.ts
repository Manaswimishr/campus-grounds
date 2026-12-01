import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { createClient, type Client } from "@libsql/client";
import { migrate } from "../db";
import { OrderQueueManager } from "../orderQueue";
import {
  calculateOrderAmountPaise,
  getRazorpayTestConfig,
  verifyRazorpaySignature,
} from "../payments";

describe("Razorpay payments & queue gating", () => {
  describe("verifyRazorpaySignature", () => {
    const secret = "rzp_test_secret_123456";
    const orderId = "order_Test123";
    const paymentId = "pay_Test456";

    function sign(oId: string, pId: string, sec: string): string {
      return crypto.createHmac("sha256", sec).update(`${oId}|${pId}`).digest("hex");
    }

    it("accepts a valid HMAC-SHA256 signature", () => {
      const signature = sign(orderId, paymentId, secret);
      expect(
        verifyRazorpaySignature({ orderId, paymentId, signature, secret })
      ).toBe(true);
    });

    it("rejects a tampered signature", () => {
      const signature = sign(orderId, paymentId, secret);
      const tampered = signature.slice(0, -1) + (signature.endsWith("0") ? "1" : "0");
      expect(
        verifyRazorpaySignature({ orderId, paymentId, signature: tampered, secret })
      ).toBe(false);
    });

    it("rejects a tampered orderId or paymentId", () => {
      const signature = sign(orderId, paymentId, secret);
      expect(
        verifyRazorpaySignature({
          orderId: "order_Tampered",
          paymentId,
          signature,
          secret,
        })
      ).toBe(false);
      expect(
        verifyRazorpaySignature({
          orderId,
          paymentId: "pay_Tampered",
          signature,
          secret,
        })
      ).toBe(false);
    });

    it("rejects when verified with the wrong secret", () => {
      const signature = sign(orderId, paymentId, secret);
      expect(
        verifyRazorpaySignature({
          orderId,
          paymentId,
          signature,
          secret: "wrong_secret",
        })
      ).toBe(false);
    });
  });

  describe("calculateOrderAmountPaise", () => {
    it("computes the exact price in paise from lib/menu.ts", () => {
      const result = calculateOrderAmountPaise("espresso");
      expect(result.menuItem.name).toBe("Espresso");
      expect(result.amountPaise).toBe(6000);
    });

    it("throws for an unknown menu item id", () => {
      expect(() => calculateOrderAmountPaise("non-existent-drink")).toThrow(
        /Unknown menu item/
      );
    });

    it("ignores any client-sent amount", () => {
      const result = calculateOrderAmountPaise("cold-brew", 100);
      expect(result.menuItem.name).toBe("Cold Brew");
      expect(result.amountPaise).toBe(12000);
    });
  });

  describe("getRazorpayTestConfig", () => {
    const prevKeyId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;

    afterEach(() => {
      if (prevKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
      else process.env.RAZORPAY_KEY_ID = prevKeyId;

      if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    });

    it("refuses live keys or non-rzp_test_ keys", () => {
      process.env.RAZORPAY_KEY_ID = "rzp_live_12345";
      process.env.RAZORPAY_KEY_SECRET = "secret";
      expect(() => getRazorpayTestConfig()).toThrow(/rzp_test_/);
    });

    it("accepts rzp_test_ keys", () => {
      process.env.RAZORPAY_KEY_ID = "rzp_test_12345";
      process.env.RAZORPAY_KEY_SECRET = "secret";
      expect(getRazorpayTestConfig()).toEqual({
        keyId: "rzp_test_12345",
        keySecret: "secret",
      });
    });
  });

  describe("unpaid orders gating in OrderQueueManager (local file DB)", () => {
    let tmpDir: string;
    let client: Client;

    beforeAll(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-payments-test-"));
      const dbPath = path.join(tmpDir, "test.db").replace(/\\/g, "/");
      client = createClient({ url: `file:${dbPath}` });
      await migrate(client);
    });

    beforeEach(async () => {
      await client.execute("DELETE FROM orders;");
    });

    afterAll(async () => {
      client.close();
      await new Promise((r) => setTimeout(r, 100));
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Windows may hold the SQLite file lock until the Jest worker exits
      }
    });

    it("never exposes pending (unpaid) orders in the queue until marked paid", async () => {
      const queue = new OrderQueueManager(client);

      const pendingOrder = await queue.addOrder({
        customerName: "Unpaid User",
        item: "Espresso",
        priority: 1,
        paymentStatus: "pending",
        razorpayOrderId: "order_pending_1",
        amountPaise: 6000,
      });

      expect(pendingOrder.paymentStatus).toBe("pending");
      expect(await queue.queueSize()).toBe(0);
      expect(await queue.getAllOrders()).toEqual([]);
      await expect(queue.serveNextOrder()).rejects.toThrow("Queue is empty");

      // Mark order paid
      const marked = await queue.markOrderPaid("order_pending_1", "pay_123");
      expect(marked).toMatchObject({ id: pendingOrder.id, alreadyPaid: false });
      expect(await queue.queueSize()).toBe(1);

      const orders = await queue.getAllOrders();
      expect(orders).toHaveLength(1);
      expect(orders[0].customerName).toBe("Unpaid User");

      // Double verification is idempotent and does not create duplicates
      const markedAgain = await queue.markOrderPaid("order_pending_1", "pay_123");
      expect(markedAgain).toMatchObject({ id: pendingOrder.id, alreadyPaid: true });
      expect(await queue.queueSize()).toBe(1);
    });

    it("includes paid_at_counter walk-up orders in the queue", async () => {
      const queue = new OrderQueueManager(client);

      await queue.addOrder({
        customerName: "Walk-in Guest",
        item: "Masala Chai",
        priority: 2,
        paymentStatus: "paid_at_counter",
        amountPaise: 4000,
      });

      expect(await queue.queueSize()).toBe(1);
      const next = await queue.serveNextOrder();
      expect(next.customerName).toBe("Walk-in Guest");
    });
  });
});
