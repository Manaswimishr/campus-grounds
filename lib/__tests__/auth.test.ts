import fs from "fs";
import os from "os";
import path from "path";
import { createClient, type Client } from "@libsql/client";
import { migrate } from "../db";
import {
  checkRateLimit,
  MAX_PIN_ATTEMPTS,
  recordFailedAttempt,
  recordSuccessfulLogin,
  verifyPinTimingSafe,
} from "../auth";
import { createStaffSessionToken, verifyStaffSessionToken } from "../token";

describe("Staff authentication & DB-backed rate limiting", () => {
  describe("verifyPinTimingSafe", () => {
    it("accepts matching PIN and rejects mismatches or unset PIN", () => {
      expect(verifyPinTimingSafe("1234", "1234")).toBe(true);
      expect(verifyPinTimingSafe("1235", "1234")).toBe(false);
      expect(verifyPinTimingSafe("123", "1234")).toBe(false);
      expect(verifyPinTimingSafe("1234", "")).toBe(false);
      expect(verifyPinTimingSafe("1234", undefined)).toBe(false);
    });
  });

  describe("staff session tokens", () => {
    const secret = "test-session-secret-0123456789";

    it("signs and verifies a valid token", async () => {
      const token = await createStaffSessionToken(secret);
      expect(await verifyStaffSessionToken(token, secret)).toBe(true);
    });

    it("fails closed when secret or token is missing or tampered", async () => {
      const token = await createStaffSessionToken(secret);
      expect(await verifyStaffSessionToken(token, undefined)).toBe(false);
      expect(await verifyStaffSessionToken(undefined, secret)).toBe(false);
      expect(await verifyStaffSessionToken(token, "wrong-secret")).toBe(false);

      const [payload, sig] = token.split(".");
      const tampered = `${payload}.${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;
      expect(await verifyStaffSessionToken(tampered, secret)).toBe(false);
    });
  });

  describe("rate limiter (local file DB)", () => {
    let tmpDir: string;
    let client: Client;

    beforeAll(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-auth-test-"));
      const dbPath = path.join(tmpDir, "test.db").replace(/\\/g, "/");
      client = createClient({ url: `file:${dbPath}` });
      await migrate(client);
    });

    beforeEach(async () => {
      await client.execute("DELETE FROM pin_attempts;");
    });

    afterAll(async () => {
      client.close();
      await new Promise((r) => setTimeout(r, 100));
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Windows may hold SQLite file handle until worker exits
      }
    });

    it("locks out an IP after 5 failed attempts and clears on successful login", async () => {
      const ip = "192.168.1.10";

      for (let i = 1; i < MAX_PIN_ATTEMPTS; i++) {
        const res = await recordFailedAttempt(ip, client);
        expect(res.locked).toBe(false);
        expect(res.remainingAttempts).toBe(MAX_PIN_ATTEMPTS - i);
      }

      const fifth = await recordFailedAttempt(ip, client);
      expect(fifth.locked).toBe(true);
      expect(fifth.remainingAttempts).toBe(0);

      const check = await checkRateLimit(ip, client);
      expect(check.allowed).toBe(false);
      expect(check.retryAfterSeconds).toBeGreaterThan(0);

      await recordSuccessfulLogin(ip, client);
      const afterReset = await checkRateLimit(ip, client);
      expect(afterReset.allowed).toBe(true);
      expect(afterReset.remainingAttempts).toBe(MAX_PIN_ATTEMPTS);
    });
  });
});
