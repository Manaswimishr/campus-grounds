import { NextResponse } from "next/server";
import { orderQueue } from "@/lib/store";
import { notifyOrderReady } from "@/lib/notify";
import { serializeOrder } from "@/lib/serialize";
import { requireStaff } from "@/lib/auth";

export async function POST(req: Request) {
  if (!(await requireStaff(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const served = await orderQueue.serveNextOrder();
    await notifyOrderReady(served);
    return NextResponse.json(serializeOrder(served));
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? "Queue is empty" }, { status: 400 });
  }
}
