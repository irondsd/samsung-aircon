import { test, expect } from "bun:test";
import { createApi } from "../src/api";
import { SamsungAC } from "../src/client";
import { History } from "../src/history";
import { parseState } from "../src/state";
import {
  bands,
  degreeTicks,
  describe,
  points,
  smoothPath,
} from "../web/climate";
import { simulate } from "./simulator";

const base = parseState(await simulate().request("/devices"));
const reading = (roomC: number, raw: string | undefined, power = true) => {
  const { OutdoorTemp: _, ...options } = base.options;
  return {
    ...base,
    roomC,
    power,
    options: raw === undefined ? options : { ...options, OutdoorTemp: raw },
  };
};

test("readings keep the raw outdoor value and average by hour", async () => {
  const history = new History();
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000;
  const at = (minutes: number) => new Date(hour + minutes * 60_000);
  history.record(reading(26, "86"), at(0));
  history.record(reading(28, "90", false), at(5));
  history.record(reading(27, undefined), at(10));
  history.record(reading(20, "50"), new Date(hour - 40 * 86_400_000));

  const api = createApi(new SamsungAC(simulate().request), [], history);
  const body = await (
    await api(new Request("http://127.0.0.1/api/climate"))
  ).json();
  expect(body.since).toBe(hour / 1000 - 40 * 86_400);
  expect(body.hours).toEqual([
    {
      at: hour / 1000,
      readings: 3,
      room: 27,
      roomMin: 26,
      roomMax: 28,
      outdoorReadings: 2,
      outdoor: 88,
      outdoorMin: 86,
      outdoorMax: 90,
    },
  ]);
  expect(body.runs).toMatchObject([
    { from: hour / 1000, to: hour / 1000 + 300, mode: "Cool", target: 25 },
    { from: hour / 1000 + 600, to: hour / 1000 + 900 },
  ]);
});

test("windows end now, weigh by reading count and leave gaps empty", () => {
  const now = new Date(2026, 11, 22, 14, 30);
  const row = (h: number, readings: number, room: number) => ({
    at: new Date(2026, 11, 22, h).getTime() / 1000,
    readings,
    room,
    roomMin: room,
    roomMax: room,
    outdoorReadings: 0,
    outdoor: null,
    outdoorMin: null,
    outdoorMax: null,
  });
  const slots = [row(12, 1, 20), row(13, 3, 24)];
  const time = (h: number) => new Date(2026, 11, 22, h).getTime() / 1000;
  const run = { mode: "Cool", target: 24, fan: 2, preset: "Off" };
  const rows = {
    quarters: slots,
    hours: slots,
    runs: [
      { ...run, from: time(11), to: time(13) },
      { ...run, from: time(13), to: time(13) + 1800, fan: 1 },
    ],
  };
  const day = points(rows, "day", now);
  expect(day).toHaveLength(96);
  expect(day.at(-1)!.start).toEqual(new Date(2026, 11, 22, 14, 30));
  expect(day.at(-1)).toMatchObject({ room: undefined, on: 0, run: undefined });
  expect(day.at(-7)).toMatchObject({ room: { mean: 24 }, on: 0.25 });
  expect(day.at(-7)!.run!.fan).toBe(1);
  const week = points(rows, "week", now);
  expect(week).toHaveLength(28);
  expect(week.at(-1)).toMatchObject({
    start: new Date(2026, 11, 22, 12),
    room: { mean: 23, min: 20, max: 24 },
    outdoor: undefined,
    on: 1.5,
    run: { fan: 2 },
  });
  const month = points(rows, "month", now);
  expect(month[0]!.start).toEqual(new Date(2026, 10, 23));
  expect(month.at(-1)!.room!.mean).toBe(23);
  // Today is left out once an earlier day exists.
  const later = points(rows, "month", new Date(2026, 11, 23, 8));
  expect(later.at(-1)!.start).toEqual(new Date(2026, 11, 22));
});

test("curves break at gaps and stay level at peaks, axes stay round", () => {
  expect(smoothPath([[0, 0], undefined, [2, 0]])).toBe("");
  expect(
    smoothPath([
      [0, 0],
      [3, 3],
      [6, 0],
    ]),
  ).toBe("M0.0 0.0C1.0 1.0 2.0 3.0 3.0 3.0C4.0 3.0 5.0 1.0 6.0 0.0");
  expect(degreeTicks([26, 32])).toEqual([25, 30, 35]);
  expect(degreeTicks([25, 25])).toEqual([20, 25, 30]);
  expect(degreeTicks([3, 38])).toEqual([0, 10, 20, 30, 40]);
  expect(degreeTicks([])).toEqual([20, 25, 30]);
});

test("runs split on settings and silence, bands only on mode", () => {
  const history = new History();
  const start = Date.UTC(2026, 11, 22);
  const at = (minutes: number) => new Date(start + minutes * 60_000);
  const cool = reading(26, "86");
  history.record(cool, at(0));
  history.record(cool, at(5));
  history.record({ ...cool, targetC: 24 }, at(10));
  // One missed reading is bridged, a longer silence is not.
  history.record({ ...cool, targetC: 24 }, at(20));
  history.record({ ...cool, targetC: 24 }, at(60));
  history.record(reading(26, "86", false), at(65));
  history.record({ ...cool, mode: "Wind" }, at(70));
  const runs = history.runs(at(0), at(72));
  const minutes = (t: number) => t / 60 - start / 60_000;
  expect(
    runs.map((r) => [minutes(r.from), minutes(r.to), r.mode, r.target]),
  ).toEqual([
    [0, 10, "Cool", 25],
    [10, 25, "Cool", 24],
    [60, 65, "Cool", 24],
    [70, 72, "Wind", 25],
  ]);
  expect(bands(runs).map((b) => [minutes(b.from), minutes(b.to)])).toEqual([
    [0, 25],
    [60, 65],
    [70, 72],
  ]);
  const run = { ...runs[0]!, target: 24, fan: 2 };
  expect(describe(run)).toBe("Cooling to 24°, fan Medium");
  expect(describe({ ...run, preset: "Quiet", fan: 0 })).toBe(
    "Cooling to 24°, Quiet, fan Auto",
  );
  expect(describe({ ...run, mode: "Wind", fan: 1 })).toBe("Fan only, fan Low");
});
