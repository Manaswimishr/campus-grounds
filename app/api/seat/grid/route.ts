import { NextResponse } from "next/server";
import { seating } from "@/lib/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const grid = await seating.getGridState();
  return NextResponse.json(
    { grid },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
