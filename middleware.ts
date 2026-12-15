import { NextResponse, type NextRequest } from "next/server";
import { verifyStaffSessionToken } from "@/lib/token";

export const config = {
  matcher: [
    "/counter",
    "/counter/:path*",
    "/api/order/add",
    "/api/order/serve",
    "/api/order/queue",
    "/api/seat/:path*",
    "/api/delivery/route",
  ],
};

export async function middleware(req: NextRequest) {
  const secret = process.env.STAFF_SESSION_SECRET;
  const pin = process.env.STAFF_PIN;

  // Fail closed if either STAFF_PIN or STAFF_SESSION_SECRET is unset
  if (!secret?.trim() || !pin?.trim()) {
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/staff-login", req.url);
    loginUrl.searchParams.set("from", req.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  const token = req.cookies.get("staff_session")?.value;
  const isValid = await verifyStaffSessionToken(token, secret);

  if (!isValid) {
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/staff-login", req.url);
    loginUrl.searchParams.set("from", req.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}
