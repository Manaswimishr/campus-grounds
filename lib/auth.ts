// Staff authentication, timing-safe PIN check, and DB-backed rate limiting.

import crypto from "crypto";
import { cookies } from "next/headers";
import type { Client } from "@libsql/client";
import { createStaffSessionToken, verifyStaffSessionToken } from "./token";

export { createStaffSessionToken, verifyStaffSessionToken };

export const STAFF_COOKIE_NAME = "staff_session";
export const MAX_PIN_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export function verifyPinTimingSafe(pin: string, expectedPin: string | undefined): boolean {
  if (!pin || !expectedPin || !expectedPin.trim()) return false;
  const a = Buffer.from(pin);
  const b = Buffer.from(expectedPin.trim());
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export async function checkRateLimit(
  ip: string,
  db: Client
): Promise<{ allowed: boolean; remainingAttempts: number; retryAfterSeconds?: number }> {
  const result = await db.execute({
    sql: `SELECT attempts, locked_until FROM pin_attempts WHERE ip = ?`,
    args: [ip],
  });

  if (result.rows.length === 0) {
    return { allowed: true, remainingAttempts: MAX_PIN_ATTEMPTS };
  }

  const attempts = Number(result.rows[0].attempts);
  const lockedUntil = Number(result.rows[0].locked_until);
  const now = Date.now();

  if (lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((lockedUntil - now) / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  // Previous lockout expired; start a fresh window
  if (lockedUntil > 0 && lockedUntil <= now) {
    await db.execute({
      sql: `DELETE FROM pin_attempts WHERE ip = ?`,
      args: [ip],
    });
    return { allowed: true, remainingAttempts: MAX_PIN_ATTEMPTS };
  }

  return {
    allowed: true,
    remainingAttempts: Math.max(0, MAX_PIN_ATTEMPTS - attempts),
  };
}

export async function recordFailedAttempt(
  ip: string,
  db: Client
): Promise<{ locked: boolean; remainingAttempts: number; retryAfterSeconds?: number }> {
  const now = Date.now();
  const existing = await db.execute({
    sql: `SELECT attempts, locked_until FROM pin_attempts WHERE ip = ?`,
    args: [ip],
  });

  let attempts = 1;
  if (existing.rows.length > 0) {
    const prevLockedUntil = Number(existing.rows[0].locked_until);
    if (prevLockedUntil > 0 && prevLockedUntil <= now) {
      attempts = 1;
    } else {
      attempts = Number(existing.rows[0].attempts) + 1;
    }
  }

  let lockedUntil = 0;
  if (attempts >= MAX_PIN_ATTEMPTS) {
    lockedUntil = now + LOCKOUT_DURATION_MS;
  }

  await db.execute({
    sql: `INSERT INTO pin_attempts (ip, attempts, locked_until, last_attempt)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(ip) DO UPDATE SET
            attempts = excluded.attempts,
            locked_until = excluded.locked_until,
            last_attempt = excluded.last_attempt`,
    args: [ip, attempts, lockedUntil, now],
  });

  if (lockedUntil > 0) {
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
    };
  }

  return {
    locked: false,
    remainingAttempts: Math.max(0, MAX_PIN_ATTEMPTS - attempts),
  };
}

export async function recordSuccessfulLogin(ip: string, db: Client): Promise<void> {
  await db.execute({
    sql: `DELETE FROM pin_attempts WHERE ip = ?`,
    args: [ip],
  });
}

/**
 * Defense-in-depth verification for server API routes.
 * Fails closed if STAFF_PIN or STAFF_SESSION_SECRET is unset.
 */
export async function requireStaff(req?: Request): Promise<boolean> {
  const secret = process.env.STAFF_SESSION_SECRET;
  const pin = process.env.STAFF_PIN;

  // Fail closed if server is unconfigured
  if (!secret?.trim() || !pin?.trim()) {
    return false;
  }

  let token: string | undefined;

  if (req) {
    const cookieHeader = req.headers.get("cookie") || "";
    const match = cookieHeader.match(new RegExp(`(?:^|; )${STAFF_COOKIE_NAME}=([^;]*)`));
    if (match) {
      token = decodeURIComponent(match[1]);
    }
  }

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(STAFF_COOKIE_NAME)?.value;
    } catch {
      // Not in a request context with next/headers
    }
  }

  return verifyStaffSessionToken(token, secret);
}
