import { NextResponse } from "next/server";
import { orderQueue } from "@/lib/store";
import { getRazorpayTestConfig, verifyRazorpaySignature } from "@/lib/payments";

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

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body ?? {};
  if (
    typeof razorpay_order_id !== "string" ||
    !razorpay_order_id.trim() ||
    typeof razorpay_payment_id !== "string" ||
    !razorpay_payment_id.trim() ||
    typeof razorpay_signature !== "string" ||
    !razorpay_signature.trim()
  ) {
    return NextResponse.json({ error: "Missing payment verification fields" }, { status: 400 });
  }

  const isValid = verifyRazorpaySignature({
    orderId: razorpay_order_id.trim(),
    paymentId: razorpay_payment_id.trim(),
    signature: razorpay_signature.trim(),
    secret: config.keySecret,
  });

  if (!isValid) {
    return NextResponse.json({ error: "Invalid payment signature" }, { status: 400 });
  }

  const updated = await orderQueue.markOrderPaid(
    razorpay_order_id.trim(),
    razorpay_payment_id.trim()
  );

  if (!updated) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    token: updated.token,
    already_verified: updated.alreadyPaid,
  });
}
