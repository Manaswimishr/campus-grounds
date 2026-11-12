import { NextResponse } from "next/server";
import { delivery } from "@/lib/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const locations = delivery.getLocations().map((loc) => ({
    id: loc.id,
    name: loc.name,
    department: loc.department,
    floor: loc.floor,
  }));
  return NextResponse.json(
    { locations },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
