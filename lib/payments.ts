import crypto from "crypto";
import { MENU, type MenuItem } from "./menu";

export interface AmountCalculationResult {
  menuItem: MenuItem;
  amountPaise: number;
}

/**
 * Computes order amount strictly on the server from lib/menu.ts in paise.
 * Any client-supplied price or amount is ignored.
 */
export function calculateOrderAmountPaise(
  itemId: string,
  _ignoredClientAmount?: unknown
): AmountCalculationResult {
  if (!itemId || typeof itemId !== "string") {
    throw new Error("Menu item id is required");
  }

  const menuItem = MENU.find((m) => m.id === itemId);
  if (!menuItem) {
    throw new Error(`Unknown menu item: ${itemId}`);
  }

  return {
    menuItem,
    amountPaise: Math.round(menuItem.price * 100),
  };
}

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
}

/**
 * Validates Razorpay TEST MODE credentials.
 * Refuses to run if RAZORPAY_KEY_ID does not start with rzp_test_.
 */
export function getRazorpayTestConfig(): RazorpayConfig {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() ?? "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() ?? "";

  if (!keyId || !keySecret) {
    throw new Error("Razorpay test credentials are not configured");
  }

  if (!keyId.startsWith("rzp_test_")) {
    throw new Error("Refusing to run payment route: RAZORPAY_KEY_ID must start with rzp_test_");
  }

  return { keyId, keySecret };
}

/**
 * Verifies the Razorpay payment signature (HMAC SHA256 of `${orderId}|${paymentId}`)
 * using timing-safe comparison.
 */
export function verifyRazorpaySignature({
  orderId,
  paymentId,
  signature,
  secret,
}: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret: string;
}): boolean {
  if (!orderId || !paymentId || !signature || !secret) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");

  if (expectedBuf.length !== actualBuf.length) {
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
