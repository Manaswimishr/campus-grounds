import { NextResponse } from "next/server";
import Razorpay from "razorpay";
import { orderQueue } from "@/lib/store";
import { calculateOrderAmountPaise, getRazorpayTestConfig } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let config;
  try {
    config = getRazorpayTestConfig();
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message ?? "Payment gateway unavailable" },
      { status: 500 }
    );
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { customer_name, item_id, priority, is_faculty_delivery, delivery_location } = body ?? {};
  if (
    typeof customer_name !== "string" ||
    !customer_name.trim() ||
    typeof item_id !== "string" ||
    !item_id.trim() ||
    typeof priority !== "number"
  ) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (priority < 1 || priority > 3) {
    return NextResponse.json({ error: "priority must be 1, 2, or 3" }, { status: 400 });
  }

  let menuItem;
  let amountPaise: number;
  try {
    const calc = calculateOrderAmountPaise(item_id.trim(), body.amount);
    menuItem = calc.menuItem;
    amountPaise = calc.amountPaise;
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? "Unknown menu item" }, { status: 400 });
  }

  const razorpay = new Razorpay({
    key_id: config.keyId,
    key_secret: config.keySecret,
  });

  let rpOrder: { id: string; amount: number; currency: string };
  try {
    const created = await razorpay.orders.create({
      amount: amountPaise,
      currency: "INR",
      receipt: `cg_${Date.now()}`,
      notes: {
        item_id: menuItem.id,
        item_name: menuItem.name,
      },
    });
    rpOrder = {
      id: created.id,
      amount: Number(created.amount),
      currency: created.currency,
    };
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.error?.description ?? err?.message ?? "Failed to create payment order" },
      { status: 502 }
    );
  }

  const order = await orderQueue.addOrder({
    customerName: customer_name.trim(),
    item: menuItem.name,
    priority: priority as 1 | 2 | 3,
    isFacultyDelivery: Boolean(is_faculty_delivery),
    deliveryLocation: typeof delivery_location === "string" ? delivery_location : "",
    paymentStatus: "pending",
    razorpayOrderId: rpOrder.id,
    amountPaise,
  });

  return NextResponse.json({
    order_id: order.id,
    token: order.token,
    razorpay_order_id: rpOrder.id,
    amount_paise: amountPaise,
    currency: rpOrder.currency,
    key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || config.keyId,
  });
}
