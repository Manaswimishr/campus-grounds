import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: token } = await params;

  if (!token || typeof token !== "string" || !token.trim()) {
    return NextResponse.json({ error: "Order token is required" }, { status: 400 });
  }

  const db = await getDb();
  const result = await db.execute({
    sql: `SELECT status, payment_status FROM orders WHERE token = ?`,
    args: [token.trim()],
  });

  if (result.rows.length === 0) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const rawStatus = String(result.rows[0].status);
  const paymentStatus = String(result.rows[0].payment_status ?? "paid");

  let status: string;
  if (paymentStatus === "pending") {
    status = "awaiting payment";
  } else if (rawStatus === "served") {
    status = "ready";
  } else {
    status = "being prepared";
  }

  return NextResponse.json(
    { status },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
