// Edge-compatible session token signer and verifier using Web Crypto API.
// Works seamlessly in Next.js Edge middleware and Node.js runtimes.

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToUint8Array(str: string): Uint8Array {
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export const STAFF_SESSION_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 hours

export async function createStaffSessionToken(secret: string | undefined): Promise<string> {
  if (!secret || !secret.trim()) {
    throw new Error("STAFF_SESSION_SECRET is not configured");
  }

  const enc = new TextEncoder();
  const exp = Date.now() + STAFF_SESSION_EXPIRY_MS;
  const payload = JSON.stringify({ role: "staff", exp });
  const payloadB64 = uint8ArrayToBase64Url(enc.encode(payload));

  const key = await getHmacKey(secret.trim());
  const sigBuffer = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const sigB64 = uint8ArrayToBase64Url(new Uint8Array(sigBuffer));

  return `${payloadB64}.${sigB64}`;
}

export async function verifyStaffSessionToken(
  token: string | undefined | null,
  secret: string | undefined | null
): Promise<boolean> {
  // Fail closed if token or secret is unset
  if (!token || !secret || !secret.trim()) {
    return false;
  }

  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;

  try {
    const dec = new TextDecoder();
    const payloadJson = dec.decode(base64UrlToUint8Array(payloadB64));
    const payload = JSON.parse(payloadJson);

    // Verify expiry (12 hours)
    if (!payload.exp || typeof payload.exp !== "number" || Date.now() > payload.exp) {
      return false;
    }

    const key = await getHmacKey(secret.trim());
    const enc = new TextEncoder();
    const sigBytes = base64UrlToUint8Array(sigB64);

    return await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(payloadB64));
  } catch {
    return false;
  }
}
