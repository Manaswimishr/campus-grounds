import { createTestDb } from "../db";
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
});
