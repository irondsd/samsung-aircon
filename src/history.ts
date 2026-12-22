import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { State } from "./state";
import type { Usage } from "./usage";

/** What a kWh costs from `since` (a local YYYY-MM-DD day) onwards. */
export interface Price {
  since: string;
  perKwh: number;
}

/** One hour of readings. Outdoor values are the AC's raw numbers. */
export interface ClimateHour {
  /** Start of the hour in Unix seconds. */
  at: number;
  readings: number;
  room: number;
  roomMin: number;
  roomMax: number;
  outdoorReadings: number;
  outdoor: number | null;
  outdoorMin: number | null;
  outdoorMax: number | null;
  /** Share of readings with the AC on, 0 to 1. */
  on: number;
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
    // outdoorRaw stays as the AC sent it, since its scale isn't confirmed. The
    // other columns are there to tell apart what may have skewed it.
    this.db.run(
      `CREATE TABLE IF NOT EXISTS reading(
        at INTEGER PRIMARY KEY, room REAL NOT NULL, outdoorRaw INTEGER,
        target REAL NOT NULL, power INTEGER NOT NULL, mode TEXT NOT NULL,
        fan INTEGER NOT NULL, preset TEXT)`,
    );
  }

  record(s: State, at = new Date()) {
    const raw = s.options.OutdoorTemp ?? "";
    this.db
      .query(
        "INSERT OR REPLACE INTO reading VALUES($at, $room, $outdoorRaw, $target, $power, $mode, $fan, $preset)",
      )
      .run({
        at: Math.floor(at.getTime() / 1000),
        room: s.roomC,
        outdoorRaw: /^-?\d+$/.test(raw) ? Number(raw) : null,
        target: s.targetC,
        power: Number(s.power),
        mode: s.mode,
        fan: s.fanSpeed,
        preset: s.options.Comode ?? null,
      });
  }

  climate(since: Date) {
    return this.db
      .query<ClimateHour, { since: number }>(
        `SELECT at / 3600 * 3600 AS at, COUNT(*) AS readings,
          AVG(room) AS room, MIN(room) AS roomMin, MAX(room) AS roomMax,
          COUNT(outdoorRaw) AS outdoorReadings, AVG(outdoorRaw) AS outdoor,
          MIN(outdoorRaw) AS outdoorMin, MAX(outdoorRaw) AS outdoorMax,
          AVG(power) AS "on"
        FROM reading WHERE at >= $since GROUP BY at / 3600 ORDER BY 1`,
      )
      .all({ since: Math.floor(since.getTime() / 1000) });
  }

  /** When the first reading was taken, in Unix seconds. */
  climateSince() {
    return this.db
      .query<{ at: number | null }, []>("SELECT MIN(at) AS at FROM reading")
      .get()!.at;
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
