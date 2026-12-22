import type { ClimateHour } from "../src/history";
import { outdoorScale } from "./labels";

export type Window = "day" | "week" | "month";
export type Range = { mean: number; min: number; max: number };
export type Point = {
  start: Date;
  end: Date;
  room?: Range;
  outdoor?: Range;
  /** Hours the AC was on, as far as readings show. */
  on: number;
};

/** The last 24 hours by hour, 7 days by quarter day, or 30 days by day. Longer
 * averages keep the longer views readable. */
export function points(
  hours: readonly ClimateHour[],
  window: Window,
  now = new Date(),
): Point[] {
  const [y, m, d, h] = [
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    now.getHours(),
  ];
  const [count, size] = { day: [24, 1], week: [28, 6], month: [30, 24] }[
    window
  ] as [number, number];
  const last = Math.floor(h / size) * size;
  const all = Array.from({ length: count }, (_, i) => {
    const at = last - (count - 1 - i) * size;
    const start = new Date(y, m, d, at);
    const end = new Date(y, m, d, at + size);
    const inside = hours.filter(
      (row) =>
        row.at * 1000 >= start.getTime() && row.at * 1000 < end.getTime(),
    );
    return {
      start,
      end,
      room: merge(
        inside.map((r) => ({
          n: r.readings,
          mean: r.room,
          min: r.roomMin,
          max: r.roomMax,
        })),
      ),
      outdoor: merge(
        inside
          .filter((r) => r.outdoor !== null)
          .map((r) => ({
            n: r.outdoorReadings,
            mean: outdoorScale(r.outdoor!),
            min: outdoorScale(r.outdoorMin!),
            max: outdoorScale(r.outdoorMax!),
          })),
      ),
      on: inside.reduce((sum, r) => sum + r.on, 0),
    };
  });
  // Half a day averages far from a whole one, so today waits for tomorrow
  // unless there is nothing else to show.
  return window === "month" && all.slice(0, -1).some((p) => p.room)
    ? all.slice(0, -1)
    : all;
}

export function merge(parts: readonly (Range & { n: number })[]) {
  const n = parts.reduce((sum, p) => sum + p.n, 0);
  if (!n) return undefined;
  return {
    mean: parts.reduce((sum, p) => sum + p.mean * p.n, 0) / n,
    min: Math.min(...parts.map((p) => p.min)),
    max: Math.max(...parts.map((p) => p.max)),
  };
}

/** Axis lines every 5 degrees, at least three of them. */
export function degreeTicks(values: readonly number[]) {
  let low = Math.floor(Math.min(...values) / 5) * 5;
  let high = Math.ceil(Math.max(...values) / 5) * 5;
  if (!values.length) [low, high] = [20, 30];
  while (high - low < 10) {
    if (high - Math.max(...values) <= Math.min(...values) - low) high += 5;
    else low -= 5;
  }
  const step = high - low > 25 ? 10 : 5;
  if (step === 10) low = Math.floor(low / 10) * 10;
  const ticks = [];
  for (let t = low; t < high + step; t += step) ticks.push(t);
  return ticks;
}

type XY = [x: number, y: number];

/** A smooth path that never swings past the points it joins (monotone cubic).
 * Missing points break the line. */
export function smoothPath(points: readonly (XY | undefined)[]) {
  const runs: XY[][] = [[]];
  for (const p of points) {
    if (p) runs.at(-1)!.push(p);
    else if (runs.at(-1)!.length) runs.push([]);
  }
  return runs.map(curve).join("");
}

function curve(p: readonly XY[]) {
  if (p.length < 2) return "";
  const slope = p.slice(1).map(([x, y], i) => (y - p[i]![1]) / (x - p[i]![0]));
  const tangent = p.map((_, i) => {
    const before = slope[i - 1];
    const after = slope[i];
    if (before === undefined) return after!;
    if (after === undefined) return before;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  const f = (n: number) => n.toFixed(1);
  return p.reduce((path, [x, y], i) => {
    if (!i) return `M${f(x)} ${f(y)}`;
    const [x0, y0] = p[i - 1]!;
    const third = (x - x0) / 3;
    return (
      path +
      `C${f(x0 + third)} ${f(y0 + tangent[i - 1]! * third)} ${f(x - third)} ${f(y - tangent[i]! * third)} ${f(x)} ${f(y)}`
    );
  }, "");
}
