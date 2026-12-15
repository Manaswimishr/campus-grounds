import { NextResponse } from "next/server";
import { seating } from "@/lib/store";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request) {
  if (!(await requireStaff(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const grid = await seating.getGridState();
  return NextResponse.json(
    { grid },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
