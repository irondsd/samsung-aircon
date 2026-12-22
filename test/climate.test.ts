import { test, expect } from "bun:test";
import { createApi } from "../src/api";
import { SamsungAC } from "../src/client";
import { History } from "../src/history";
import { parseState } from "../src/state";
import { degreeTicks, points, smoothPath } from "../web/climate";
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
      on: 2 / 3,
    },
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
    on: 1,
  });
  const rows = [row(12, 1, 20), row(13, 3, 24)];
  const day = points(rows, "day", now);
  expect(day).toHaveLength(24);
  expect(day.at(-1)!.start).toEqual(new Date(2026, 11, 22, 14));
  expect(day.at(-1)!.room).toBeUndefined();
  expect(day.at(-2)!.room!.mean).toBe(24);
  const week = points(rows, "week", now);
  expect(week).toHaveLength(28);
  expect(week.at(-1)).toMatchObject({
    start: new Date(2026, 11, 22, 12),
    room: { mean: 23, min: 20, max: 24 },
    outdoor: undefined,
    on: 2,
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
