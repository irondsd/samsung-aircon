import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../src/api";
import { SamsungAC } from "../src/client";
import { History } from "../src/history";
import {
  axisTop,
  buckets,
  parsePrice,
  priceOn,
  rowTime,
  span,
  sum,
} from "../web/usage";
import { simulate } from "./simulator";

/** A row stamped for a local time, the way the AC would stamp it. */
function row(local: Date, power_usage: number, running_time: number) {
  const date = Number(local.toISOString().replace(/\D/g, "").slice(0, 10));
  return { date, power_usage, running_time };
}

test("rows are UTC hours", () => {
  expect(rowTime(2026122213).toISOString()).toBe("2026-12-22T13:00:00.000Z");
});

test("weeks start on Monday, months and years cross boundaries", () => {
  const sunday = new Date(2027, 0, 3, 23);
  expect(span("week", 0, sunday).start).toEqual(new Date(2026, 11, 28));
  expect(span("week", -1, sunday).start).toEqual(new Date(2026, 11, 21));
  expect(span("month", -1, sunday)).toEqual({
    start: new Date(2026, 11, 1),
    end: new Date(2027, 0, 1),
  });
  expect(span("year", -1, sunday).start).toEqual(new Date(2026, 0, 1));
});

test("usage is the step between totals, priced by day", () => {
  const rows = [
    row(new Date(2026, 11, 22, 9), 23566, 45190),
    row(new Date(2026, 11, 22, 10), 23568, 45195),
    row(new Date(2026, 11, 23, 23), 23588, 45215),
    // A reset counter must not produce negative usage.
    row(new Date(2026, 11, 24, 12), 10, 10),
  ];
  const prices = [
    { since: "2026-12-22", perKwh: 100 },
    { since: "2026-12-23", perKwh: 200 },
  ];
  const week = span("week", 0, new Date(2026, 11, 22));
  const days = buckets(rows, prices, "week", week);
  expect(days).toHaveLength(7);
  expect(days[1]).toMatchObject({ kwh: 0.2, hours: 0.5, cost: 20 });
  expect(days[2]).toMatchObject({ kwh: 2, hours: 2, cost: 400 });
  expect(sum(days)).toEqual({ kwh: 2.2, hours: 2.5, cost: 420 });
  expect(priceOn("2020-01-01", prices)).toBe(100);
  const year = span("year", 0, new Date(2026, 11, 22));
  expect(buckets(rows, prices, "year", year)[11]!.kwh).toBeCloseTo(2.2);
});

test("prices in either decimal style, and round axes", () => {
  expect(parsePrice("123.45")).toBe(123.45);
  expect(parsePrice("$ 1.234,56")).toBe(1234.56);
  for (const bad of ["", "0", "-5", "abc"]) expect(parsePrice(bad)).toBeNull();
  expect([0, 0.2, 7, 11, 95].map(axisTop)).toEqual([1, 0.2, 8, 20, 100]);
});

test("history and prices survive restarts and an unreachable AC", async () => {
  const folder = mkdtempSync(join(tmpdir(), "aircon-"));
  const file = join(folder, "aircon.sqlite");
  try {
    const ac = simulate();
    const start = () =>
      createApi(new SamsungAC(ac.request), [], new History(file), "ARS");
    const call = (api: ReturnType<typeof start>, path: string, body?: object) =>
      api(
        new Request("http://127.0.0.1" + path, {
          method: body ? "PUT" : "GET",
          headers: { "Content-Type": "application/json" },
          body: body && JSON.stringify(body),
        }),
      );
    const api = start();
    const { rows } = await (await call(api, "/api/energy")).json();
    expect(rows.length).toBeGreaterThan(100);
    const price = { since: "2026-12-22", perKwh: 120.5 };
    expect((await call(api, "/api/energy/price", price)).status).toBe(200);
    for (const bad of [
      { ...price, perKwh: 0 },
      { ...price, since: "today" },
    ])
      expect((await call(api, "/api/energy/price", bad)).status).toBe(422);

    ac.down = true;
    const later = await (await call(start(), "/api/energy")).json();
    expect(later).toEqual({ rows, prices: [price], currency: "ARS" });
  } finally {
    rmSync(folder, { recursive: true });
  }
});
