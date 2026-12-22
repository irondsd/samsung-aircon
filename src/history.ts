import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Usage } from "./usage";

/** What a kWh costs from `since` (a local YYYY-MM-DD day) onwards. */
export interface Price {
  since: string;
  perKwh: number;
}

/** Our own copy of the AC's usage log, since how long the AC keeps it is
 * unknown, plus the electricity prices entered on the page. */
export class History {
  private readonly db: Database;

  constructor(path = ":memory:") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.run(
      "CREATE TABLE IF NOT EXISTS usage(date INTEGER PRIMARY KEY, power_usage INTEGER NOT NULL, running_time INTEGER NOT NULL)",
    );
    this.db.run(
      "CREATE TABLE IF NOT EXISTS price(since TEXT PRIMARY KEY, perKwh REAL NOT NULL)",
    );
  }

  merge(rows: readonly Usage[]) {
    const insert = this.db.query(
      "INSERT OR REPLACE INTO usage VALUES($date, $power_usage, $running_time)",
    );
    this.db.transaction(() => {
      for (const { date, power_usage, running_time } of rows)
        insert.run({ date, power_usage, running_time });
    })();
  }

  rows() {
    return this.db.query<Usage, []>("SELECT * FROM usage ORDER BY date").all();
  }

  setPrice({ since, perKwh }: Price) {
    this.db
      .query("INSERT OR REPLACE INTO price VALUES($since, $perKwh)")
      .run({ since, perKwh });
  }

  prices() {
    return this.db.query<Price, []>("SELECT * FROM price ORDER BY since").all();
  }
}
