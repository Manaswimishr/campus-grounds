import { NextResponse } from "next/server";
import { orderQueue, seating } from "@/lib/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const grid = await seating.getGridState();
  let freeTables = 0;
  let totalTables = 0;
  for (const row of grid) {
    for (const cell of row) {
      if (cell === "table_free") {
        freeTables++;
        totalTables++;
      } else if (cell === "table_occupied") {
        totalTables++;
      }
    }
  }

  const queueSize = await orderQueue.queueSize();

  return NextResponse.json(
    {
      queue_size: queueSize,
      free_tables: freeTables,
      total_tables: totalTables,
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
