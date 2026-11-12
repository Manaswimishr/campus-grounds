import { createTestDb } from "../db";
import { SeatingManager } from "../seating";

describe("SeatingManager BFS", () => {
  async function freshSeating() {
    const db = await createTestDb();
    return new SeatingManager(db);
  }

  it("finds the nearest free table from the entrance", async () => {
    const seating = await freshSeating();
    const result = await seating.findNearestFreeSeat();

    expect(result.found).toBe(true);
    // Entrance is (3,0); first reachable table cell is (3,1) at distance 1.
    expect(result).toMatchObject({ row: 3, col: 1, distance: 1 });
  });

  it("skips occupied seats and returns the next-nearest free table", async () => {
    const seating = await freshSeating();
    const first = await seating.findNearestFreeSeat();
    const second = await seating.findNearestFreeSeat();

    expect(first).toMatchObject({ row: 3, col: 1, distance: 1 });
    // Neighbor order is up/down/left/right, so (2,1) is the next free seat.
    expect(second).toMatchObject({ row: 2, col: 1, distance: 2 });
  });

  it("marks found seats as occupied in the grid", async () => {
    const seating = await freshSeating();
    const { row, col } = await seating.findNearestFreeSeat();
    const grid = await seating.getGridState();

    expect(grid[row!][col!]).toBe("table_occupied");
  });

  it("freeSeat makes a table available again for BFS", async () => {
    const seating = await freshSeating();
    const first = await seating.findNearestFreeSeat();
    expect(await seating.freeSeat(first.row!, first.col!)).toBe(true);

    const again = await seating.findNearestFreeSeat();
    expect(again).toMatchObject({
      row: first.row,
      col: first.col,
      distance: first.distance,
    });
  });

  it("returns found:false when every table is occupied", async () => {
    const seating = await freshSeating();
    // Layout has tables in rows 1–4, cols 1–6 → 24 seats.
    for (let i = 0; i < 24; i++) {
      expect((await seating.findNearestFreeSeat()).found).toBe(true);
    }
    expect(await seating.findNearestFreeSeat()).toEqual({ found: false });
  });

  it("occupySeat rejects walls and already-occupied tables", async () => {
    const seating = await freshSeating();
    expect(await seating.occupySeat(0, 0)).toBe(false); // wall
    expect(await seating.occupySeat(3, 1)).toBe(true);
    expect(await seating.occupySeat(3, 1)).toBe(false);
  });

  it("retries with the next-nearest table when a concurrent claim takes the first one", async () => {
    const db = await createTestDb();
    const seating = new SeatingManager(db);
    // Occupy table (3,1) in the DB
    await db.execute({
      sql: `INSERT INTO seats (row, col, occupied) VALUES (?, ?, 1)`,
      args: [3, 1],
    });

    const result = await seating.findNearestFreeSeat();
    expect(result.found).toBe(true);
    expect(result.row).toBe(2);
    expect(result.col).toBe(1);
    expect(result.distance).toBe(2);
  });
});
