// Direct port of SeatingManager from seating.cpp.
// The floor is a 6x8 grid: 2 = wall, 0 = open aisle, 1 = table.
// findNearestFreeSeat runs a breadth-first search from the door, so
// the first table it reaches is guaranteed to be the closest one by
// number of steps — BFS explores the grid one ring of distance at a
// time, so whichever free table it pops first is provably nearest.
// Occupancy is persisted in the database (single source of truth).

import type { Client } from "@libsql/client";
import { getDb } from "./db";
import type { GridCell, SeatResult } from "./types";

const ROWS = 6;
const COLS = 8;
const ENTRANCE: [number, number] = [3, 0];

const LAYOUT: number[][] = [
  [2, 2, 2, 2, 2, 2, 2, 2],
  [2, 1, 1, 1, 1, 1, 1, 2],
  [2, 1, 1, 1, 1, 1, 1, 2],
  [2, 1, 1, 1, 1, 1, 1, 2],
  [2, 1, 1, 1, 1, 1, 1, 2],
  [2, 2, 2, 2, 2, 2, 2, 2],
];

export class SeatingManager {
  private dbPromise?: Promise<Client>;
  private db?: Client;

  constructor(db?: Client) {
    if (db) {
      this.db = db;
    }
  }

  private async getDbClient(): Promise<Client> {
    if (this.db) return this.db;
    if (!this.dbPromise) {
      this.dbPromise = getDb();
    }
    return this.dbPromise;
  }

  private async loadOccupiedGrid(): Promise<boolean[][]> {
    const db = await this.getDbClient();
    const occupied: boolean[][] = Array.from({ length: ROWS }, () =>
      Array.from({ length: COLS }, () => false)
    );

    const result = await db.execute(
      `SELECT row, col, occupied FROM seats WHERE occupied = 1`
    );

    for (const row of result.rows) {
      const r = Number(row.row);
      const c = Number(row.col);
      if (this.isWithinBounds(r, c)) {
        occupied[r][c] = true;
      }
    }
    return occupied;
  }

  private isWithinBounds(row: number, col: number): boolean {
    return row >= 0 && row < ROWS && col >= 0 && col < COLS;
  }

  private isTableCell(row: number, col: number): boolean {
    return this.isWithinBounds(row, col) && LAYOUT[row][col] === 1;
  }

  private isTraversable(row: number, col: number): boolean {
    if (!this.isWithinBounds(row, col)) return false;
    return LAYOUT[row][col] === 0 || LAYOUT[row][col] === 1;
  }

  async findNearestFreeSeat(): Promise<SeatResult> {
    const db = await this.getDbClient();
    const occupied = await this.loadOccupiedGrid();

    const [startRow, startCol] = ENTRANCE;
    const visited: boolean[][] = Array.from({ length: ROWS }, () =>
      Array.from({ length: COLS }, () => false)
    );
    const distance: number[][] = Array.from({ length: ROWS }, () =>
      Array.from({ length: COLS }, () => -1)
    );

    const queue: Array<[number, number]> = [[startRow, startCol]];
    visited[startRow][startCol] = true;
    distance[startRow][startCol] = 0;

    const dr = [-1, 1, 0, 0];
    const dc = [0, 0, -1, 1];

    while (queue.length > 0) {
      const [row, col] = queue.shift()!;

      if (this.isTableCell(row, col) && !occupied[row][col]) {
        // Atomic conditional claim: only claim if table is still free
        const claim = await db.execute({
          sql: `INSERT INTO seats (row, col, occupied) VALUES (?, ?, 1)
                ON CONFLICT(row, col) DO UPDATE SET occupied = 1 WHERE occupied = 0`,
          args: [row, col],
        });

        if (claim.rowsAffected > 0) {
          return { found: true, row, col, distance: distance[row][col] };
        } else {
          // Concurrent request claimed this seat first; update local occupied and keep searching
          occupied[row][col] = true;
        }
      }

      for (let i = 0; i < 4; i++) {
        const nr = row + dr[i];
        const nc = col + dc[i];
        if (!this.isWithinBounds(nr, nc) || visited[nr][nc]) continue;
        if (!this.isTraversable(nr, nc)) continue;
        visited[nr][nc] = true;
        distance[nr][nc] = distance[row][col] + 1;
        queue.push([nr, nc]);
      }
    }

    return { found: false };
  }

  async occupySeat(row: number, col: number): Promise<boolean> {
    if (!this.isTableCell(row, col)) return false;
    const db = await this.getDbClient();
    const result = await db.execute({
      sql: `INSERT INTO seats (row, col, occupied) VALUES (?, ?, 1)
            ON CONFLICT(row, col) DO UPDATE SET occupied = 1 WHERE occupied = 0`,
      args: [row, col],
    });
    return result.rowsAffected > 0;
  }

  async freeSeat(row: number, col: number): Promise<boolean> {
    if (!this.isTableCell(row, col)) return false;
    const db = await this.getDbClient();
    const result = await db.execute({
      sql: `UPDATE seats SET occupied = 0 WHERE row = ? AND col = ? AND occupied = 1`,
      args: [row, col],
    });
    return result.rowsAffected > 0;
  }

  async getGridState(): Promise<GridCell[][]> {
    const occupied = await this.loadOccupiedGrid();
    const grid: GridCell[][] = [];
    for (let r = 0; r < ROWS; r++) {
      const row: GridCell[] = [];
      for (let c = 0; c < COLS; c++) {
        if (LAYOUT[r][c] === 2) row.push("wall");
        else if (LAYOUT[r][c] === 0) row.push("aisle");
        else row.push(occupied[r][c] ? "table_occupied" : "table_free");
      }
      grid.push(row);
    }
    return grid;
  }
}
