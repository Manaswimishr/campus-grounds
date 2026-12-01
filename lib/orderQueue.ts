// Direct port of OrderQueueManager from order_queue.cpp.
// Tickets are ranked by priority first (1 is most urgent — faculty
// deliveries are forced to 1), then by timestamp (first come, first
// served within the same tier). Backed by a binary min-heap, same
// as the std::priority_queue in the original C++.
// Database is the single source of truth (no cross-request in-memory heap).

import type { Client } from "@libsql/client";
import { getDb } from "./db";
import { MinHeap } from "./minHeap";
import type { NewOrderInput, Order, PaymentStatus } from "./types";

function orderComesFirst(a: Order, b: Order): boolean {
  if (a.priority !== b.priority) return a.priority < b.priority;
  return a.timestamp < b.timestamp;
}

type OrderRow = {
  id: number;
  token?: string;
  customer_name: string;
  item: string;
  priority: number;
  timestamp: number;
  is_faculty_delivery: number;
  delivery_location: string;
  payment_status?: PaymentStatus;
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  amount_paise?: number;
};

function rowToOrder(row: OrderRow): Order {
  return {
    id: row.id,
    token: row.token,
    customerName: row.customer_name,
    item: row.item,
    priority: row.priority as 1 | 2 | 3,
    timestamp: row.timestamp,
    isFacultyDelivery: Boolean(row.is_faculty_delivery),
    deliveryLocation: row.delivery_location,
    paymentStatus: row.payment_status,
    razorpayOrderId: row.razorpay_order_id ?? undefined,
    razorpayPaymentId: row.razorpay_payment_id ?? undefined,
    amountPaise: row.amount_paise,
  };
}

export class OrderQueueManager {
  private dbPromise?: Promise<Client>;
  private db?: Client;

  constructor(db?: Client) {
    if (db) {
      this.db = db;
    }
  }

  private async getDbClient(): Promise<Client> {
    if (this.db) return this.db;
    if (!this.dbPromise) {
      this.dbPromise = getDb();
    }
    return this.dbPromise;
  }

  private async loadQueuedOrders(): Promise<Order[]> {
    const db = await this.getDbClient();
    const result = await db.execute(
      `SELECT id, token, customer_name, item, priority, timestamp,
              is_faculty_delivery, delivery_location,
              payment_status, razorpay_order_id, razorpay_payment_id, amount_paise
       FROM orders
       WHERE status = 'queued' AND payment_status IN ('paid', 'paid_at_counter')`
    );

    return result.rows.map((row: any) =>
      rowToOrder({
        id: Number(row.id),
        token: row.token ? String(row.token) : undefined,
        customer_name: String(row.customer_name),
        item: String(row.item),
        priority: Number(row.priority),
        timestamp: Number(row.timestamp),
        is_faculty_delivery: Number(row.is_faculty_delivery),
        delivery_location: String(row.delivery_location ?? ""),
        payment_status: row.payment_status ? (String(row.payment_status) as PaymentStatus) : "paid",
        razorpay_order_id: row.razorpay_order_id ? String(row.razorpay_order_id) : null,
        razorpay_payment_id: row.razorpay_payment_id ? String(row.razorpay_payment_id) : null,
        amount_paise: row.amount_paise !== undefined ? Number(row.amount_paise) : 0,
      })
    );
  }

  private rebuildHeap(orders: Order[]): MinHeap<Order> {
    const heap = new MinHeap<Order>(orderComesFirst);
    for (const order of orders) {
      heap.push(order);
    }
    return heap;
  }

  async addOrder(input: NewOrderInput): Promise<Order> {
    const db = await this.getDbClient();
    const isFacultyDelivery = Boolean(input.isFacultyDelivery);
    const priority = isFacultyDelivery ? 1 : input.priority;
    const timestamp = Date.now();
    const deliveryLocation = input.deliveryLocation ?? "";
    const token = crypto.randomUUID();
    const paymentStatus: PaymentStatus = input.paymentStatus ?? "paid";
    const razorpayOrderId = input.razorpayOrderId ?? null;
    const razorpayPaymentId = input.razorpayPaymentId ?? null;
    const amountPaise = input.amountPaise ?? 0;

    const result = await db.execute({
      sql: `INSERT INTO orders (
             token, customer_name, item, priority, timestamp,
             is_faculty_delivery, delivery_location, status,
             payment_status, razorpay_order_id, razorpay_payment_id, amount_paise
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
      args: [
        token,
        input.customerName,
        input.item,
        priority,
        timestamp,
        isFacultyDelivery ? 1 : 0,
        deliveryLocation,
        paymentStatus,
        razorpayOrderId,
        razorpayPaymentId,
        amountPaise,
      ],
    });

    const id = Number(result.lastInsertRowid);
    return {
      id,
      token,
      customerName: input.customerName,
      item: input.item,
      priority,
      timestamp,
      isFacultyDelivery,
      deliveryLocation,
      paymentStatus,
      razorpayOrderId: razorpayOrderId ?? undefined,
      razorpayPaymentId: razorpayPaymentId ?? undefined,
      amountPaise,
    };
  }

  async markOrderPaid(
    razorpayOrderId: string,
    razorpayPaymentId: string
  ): Promise<{ id: number; token: string; alreadyPaid: boolean } | null> {
    const db = await this.getDbClient();
    const existing = await db.execute({
      sql: `SELECT id, token, payment_status FROM orders WHERE razorpay_order_id = ?`,
      args: [razorpayOrderId],
    });

    if (existing.rows.length === 0) {
      return null;
    }

    const row = existing.rows[0];
    const id = Number(row.id);
    const token = String(row.token ?? "");
    const currentStatus = String(row.payment_status);

    if (currentStatus === "paid" || currentStatus === "paid_at_counter") {
      return { id, token, alreadyPaid: true };
    }

    const update = await db.execute({
      sql: `UPDATE orders
            SET payment_status = 'paid', razorpay_payment_id = ?
            WHERE razorpay_order_id = ? AND payment_status = 'pending'`,
      args: [razorpayPaymentId, razorpayOrderId],
    });

    return {
      id,
      token,
      alreadyPaid: update.rowsAffected === 0,
    };
  }

  async serveNextOrder(): Promise<Order> {
    const db = await this.getDbClient();
    const MAX_RETRIES = 5;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const queuedOrders = await this.loadQueuedOrders();
      if (queuedOrders.length === 0) {
        throw new Error("Queue is empty");
      }

      const heap = this.rebuildHeap(queuedOrders);
      const next = heap.pop();
      if (!next) {
        throw new Error("Queue is empty");
      }

      const result = await db.execute({
        sql: `UPDATE orders SET status = 'served'
              WHERE id = ? AND status = 'queued' AND payment_status IN ('paid', 'paid_at_counter')`,
        args: [next.id],
      });

      if (result.rowsAffected > 0) {
        return next;
      }
      // If 0 rows affected, another worker claimed this order; retry with fresh load
    }

    throw new Error("Queue is empty");
  }

  async peekNextOrder(): Promise<Order> {
    const queuedOrders = await this.loadQueuedOrders();
    const heap = this.rebuildHeap(queuedOrders);
    const next = heap.peek();
    if (!next) throw new Error("Queue is empty");
    return next;
  }

  async getAllOrders(): Promise<Order[]> {
    const queuedOrders = await this.loadQueuedOrders();
    const heap = this.rebuildHeap(queuedOrders);
    return heap.toSortedArray();
  }

  async queueSize(): Promise<number> {
    const db = await this.getDbClient();
    const result = await db.execute(
      `SELECT COUNT(*) as count FROM orders
       WHERE status = 'queued' AND payment_status IN ('paid', 'paid_at_counter')`
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async isEmpty(): Promise<boolean> {
    const size = await this.queueSize();
    return size === 0;
  }
}
