import { NextResponse } from "next/server";
import { orderQueue } from "@/lib/store";
import { requireStaff } from "@/lib/auth";
import { MENU } from "@/lib/menu";

export async function POST(req: Request) {
  if (!(await requireStaff(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { customer_name, item, priority } = body ?? {};
  if (
    typeof customer_name !== "string" ||
    !customer_name.trim() ||
    typeof item !== "string" ||
    !item.trim() ||
    typeof priority !== "number"
  ) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (priority < 1 || priority > 3) {
    return NextResponse.json({ error: "priority must be 1, 2, or 3" }, { status: 400 });
  }

  const matchedMenu = MENU.find((m) => m.name === item.trim() || m.id === item.trim());
  const amountPaise = matchedMenu ? Math.round(matchedMenu.price * 100) : 0;

  const order = await orderQueue.addOrder({
    customerName: customer_name.trim(),
    item: matchedMenu ? matchedMenu.name : item.trim(),
    priority: priority as 1 | 2 | 3,
    isFacultyDelivery: Boolean(body.is_faculty_delivery),
    deliveryLocation: typeof body.delivery_location === "string" ? body.delivery_location : "",
    paymentStatus: "paid_at_counter",
    amountPaise,
  });

  const queueSize = await orderQueue.queueSize();

  return NextResponse.json({
    success: true,
    order_id: order.id,
    token: order.token,
    queue_size: queueSize,
  });
}
