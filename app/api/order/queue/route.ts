import { NextResponse } from "next/server";
import { orderQueue } from "@/lib/store";
import { serializeOrder } from "@/lib/serialize";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request) {
  if (!(await requireStaff(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const allOrders = await orderQueue.getAllOrders();
  const orders = allOrders.map(serializeOrder);
  return NextResponse.json(
    { orders },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
