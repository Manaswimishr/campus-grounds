import { NextResponse } from "next/server";
import { seating } from "@/lib/store";
import { requireStaff } from "@/lib/auth";

export async function POST(req: Request) {
  if (!(await requireStaff(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { row, col } = body ?? {};
  if (typeof row !== "number" || typeof col !== "number") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const success = await seating.freeSeat(row, col);
  if (!success) {
    return NextResponse.json({ error: "Invalid table cell" }, { status: 400 });
  }

  return NextResponse.json({ success: true });
}
