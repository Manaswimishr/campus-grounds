import { NextResponse } from "next/server";
import { seating } from "@/lib/store";
import { requireStaff } from "@/lib/auth";

export async function POST(req: Request) {
  if (!(await requireStaff(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await seating.findNearestFreeSeat();
  if (!result.found) {
    return NextResponse.json({ found: false });
  }
  return NextResponse.json({
    found: true,
    row: result.row,
    col: result.col,
    distance: result.distance,
  });
}
