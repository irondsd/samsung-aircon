import type { ClimateSlot, Run } from "../src/history";
import type { Climate, Settings } from "./controller";
import { fanNames, modes, outdoorScale, programs } from "./labels";

export type Window = "day" | "week" | "month";
export type Range = { mean: number; min: number; max: number };
export type Point = {
  start: Date;
  end: Date;
  room?: Range;
  outdoor?: Range;
  /** Hours the AC was on, as far as readings show. */
  on: number;
  /** The settings it ran with for most of that time. */
  run?: Run;
};

/** The last 24 hours by quarter hour, 7 days by quarter day, or 30 days by day. Longer
 * averages keep the longer views readable. */
export function points(
  { quarters, hours, runs }: Pick<Climate, "quarters" | "hours" | "runs">,
  window: Window,
  now = new Date(),
): Point[] {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  // Slot size in minutes.
  const [count, size] = { day: [96, 15], week: [28, 360], month: [30, 1440] }[
    window
  ] as [number, number];
  const rows = window === "day" ? quarters : hours;
  const minute = now.getHours() * 60 + now.getMinutes();
  const last = Math.floor(minute / size) * size;
  const all = Array.from({ length: count }, (_, i): Point => {
    const at = last - (count - 1 - i) * size;
    const start = new Date(y, m, d, 0, at);
    const end = new Date(y, m, d, 0, at + size);
    const [from, to] = [start.getTime() / 1000, end.getTime() / 1000];
    const inside = rows.filter((row) => row.at >= from && row.at < to);
    const ran = runs
      .map((run) => ({
        run,
        seconds: Math.min(run.to, to) - Math.max(run.from, from),
      }))
      .filter((r) => r.seconds > 0)
      .sort((a, b) => b.seconds - a.seconds);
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
      on: ran.reduce((sum, r) => sum + r.seconds, 0) / 3600,
      run: ran[0]?.run,
    };
  });
  // Half a day averages far from a whole one, so today waits for tomorrow
  // unless there is nothing else to show.
  return window === "month" && all.slice(0, -1).some((p) => p.room)
    ? all.slice(0, -1)
    : all;
}

/** Stretches in one mode, whatever else changed. */
export function bands(runs: readonly Run[]) {
  const out: Pick<Run, "from" | "to" | "mode">[] = [];
  for (const { from, to, mode } of runs) {
    const last = out.at(-1);
    if (last?.to === from && last.mode === mode) last.to = to;
    else out.push({ from, to, mode });
  }
  return out;
}

/** Fan mode has no target, and Fast ignores it. */
export const hasTarget = (run: Run) =>
  run.mode !== "Wind" && run.preset !== "Speed";

/** Such as "Cooling to 24°, fan Medium". */
export function describe(run: Run) {
  const doing = modes[run.mode as Settings["mode"]]?.doing ?? run.mode;
  const program =
    run.preset && run.preset !== "Off"
      ? (programs.find((p) => p.value === run.preset)?.label ?? run.preset)
      : undefined;
  return [
    hasTarget(run) ? `${doing} to ${run.target}°` : doing,
    program,
    `fan ${fanNames[run.fan] ?? run.fan}`,
  ]
    .filter(Boolean)
    .join(", ");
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
