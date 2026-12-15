import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  checkRateLimit,
  recordFailedAttempt,
  recordSuccessfulLogin,
  verifyPinTimingSafe,
  createStaffSessionToken,
  STAFF_COOKIE_NAME,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { pin } = body ?? {};
  if (typeof pin !== "string" || !pin.trim()) {
    return NextResponse.json({ error: "PIN is required" }, { status: 400 });
  }

  const expectedPin = process.env.STAFF_PIN;
  const sessionSecret = process.env.STAFF_SESSION_SECRET;

  // Fail closed if server credentials are not configured
  if (!expectedPin?.trim() || !sessionSecret?.trim()) {
    return NextResponse.json(
      { error: "Staff authentication is not configured on this server." },
      { status: 500 }
    );
  }

  let db;
  try {
    db = await getDb();
  } catch (err: any) {
    console.error("[staff/login] database connection error:", err);
    return NextResponse.json(
      { error: err?.message ?? "Database unavailable on this server." },
      { status: 500 }
    );
  }

  const ip = getClientIp(req);

  // Check database-backed rate limit
  const rateLimit = await checkRateLimit(ip, db);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: `Too many failed attempts. Locked out for ${rateLimit.retryAfterSeconds ?? 300} seconds.`,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds ?? 300),
        },
      }
    );
  }

  const isMatch = verifyPinTimingSafe(pin.trim(), expectedPin);

  if (!isMatch) {
    const failed = await recordFailedAttempt(ip, db);
    if (failed.locked) {
      return NextResponse.json(
        {
          error: `Too many failed attempts. Locked out for ${failed.retryAfterSeconds ?? 300} seconds.`,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(failed.retryAfterSeconds ?? 300),
          },
        }
      );
    }
    return NextResponse.json(
      { error: `Incorrect PIN. ${failed.remainingAttempts} attempt(s) remaining.` },
      { status: 401 }
    );
  }

  // Clear failed attempts on successful login
  await recordSuccessfulLogin(ip, db);

  // Generate signed token with 12h expiry
  const token = await createStaffSessionToken(sessionSecret);

  const response = NextResponse.json({ success: true });
  response.cookies.set({
    name: STAFF_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });

  return response;
}
