import { Database } from "bun:sqlite";
import { AcError } from "./transport";

export interface Usage {
  date: number;
  power_usage: number;
  running_time: number;
}

export function parseUsage(raw: string): Usage[] {
  const bytes = Buffer.from(raw, "base64");
  if (
    bytes.length > 1024 * 1024 ||
    bytes.toString("ascii", 0, 16) !== "SQLite format 3\0"
  )
    throw new AcError("Invalid usage database");
  let db: Database | undefined;
  try {
    db = Database.deserialize(bytes, true);
    db.run("PRAGMA trusted_schema = OFF");
    if (
      !db
        .query(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='power_usage_table'",
        )
        .get()
    )
      throw new Error();
    const rows = db
      .query<Usage, []>(
        "SELECT date, power_usage, running_time FROM power_usage_table ORDER BY date",
      )
      .all();
    if (!rows.every((row) => Object.values(row).every(Number.isFinite)))
      throw new Error();
    return rows;
  } catch {
    throw new AcError("Invalid usage database");
  } finally {
    db?.close();
  }
}
