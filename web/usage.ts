import type { Price } from "../src/history";
import type { Usage } from "../src/usage";

export type Period = "week" | "month" | "year";
export type Amount = { kwh: number; hours: number; cost: number };
export type Bucket = Amount & { start: Date; end: Date };

export const dayKey = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");

/** The AC stamps each row YYYYMMDDHH in UTC. */
export function rowTime(date: number) {
  const part = (divisor: number, size: number) =>
    Math.floor(date / divisor) % size;
  return new Date(
    Date.UTC(part(1e6, 1e4), part(1e4, 100) - 1, part(100, 100), part(1, 100)),
  );
}

/** The price on a day. Days before the first known price use that one. */
export function priceOn(day: string, prices: readonly Price[]) {
  return (prices.findLast((p) => p.since <= day) ?? prices[0])?.perKwh ?? 0;
}

/** The first and last moment of the period containing today, moved `offset`
 * periods. Weeks start on Monday. */
export function span(period: Period, offset: number, now = new Date()) {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (period === "year")
    return { start: new Date(y + offset, 0), end: new Date(y + offset + 1, 0) };
  if (period === "month")
    return { start: new Date(y, m + offset), end: new Date(y, m + offset + 1) };
  const monday = d - ((now.getDay() + 6) % 7) + offset * 7;
  return { start: new Date(y, m, monday), end: new Date(y, m, monday + 7) };
}

/** Rows hold running totals in tenths, so usage is the step between two. The
 * first row has nothing before it, and a counter that went back was reset. */
export function buckets(
  rows: readonly Usage[],
  prices: readonly Price[],
  period: Period,
  { start, end }: { start: Date; end: Date },
): Bucket[] {
  const out: Bucket[] = [];
  const step = (d: Date) =>
    period === "year"
      ? new Date(d.getFullYear(), d.getMonth() + 1)
      : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  for (let at = start; at < end; at = step(at))
    out.push({ start: at, end: step(at), kwh: 0, hours: 0, cost: 0 });
  rows.forEach((row, i) => {
    const before = rows[i - 1];
    if (!before) return;
    const at = rowTime(row.date);
    const bucket = out.find((b) => at >= b.start && at < b.end);
    if (!bucket) return;
    const kwh = Math.max(0, row.power_usage - before.power_usage) / 10;
    bucket.kwh += kwh;
    bucket.hours += Math.max(0, row.running_time - before.running_time) / 10;
    bucket.cost += kwh * priceOn(dayKey(at), prices);
  });
  return out;
}

export function sum(items: readonly Amount[]): Amount {
  const total = { kwh: 0, hours: 0, cost: 0 };
  for (const { kwh, hours, cost } of items) {
    total.kwh += kwh;
    total.hours += hours;
    total.cost += cost;
  }
  return total;
}

/** A round axis top at or above the largest value, split in two. */
export function axisTop(max: number) {
  if (max <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return (
    [1, 2, 3, 4, 5, 6, 8, 10].find((n) => n * unit >= max * 0.9999)! * unit
  );
}

/** Accepts both 123.45 and 1.234,56. */
export function parsePrice(text: string) {
  const clean = text.replace(/[\s$]/g, "");
  const n = Number(
    clean.includes(",") ? clean.replaceAll(".", "").replace(",", ".") : clean,
  );
  return clean && Number.isFinite(n) && n > 0 && n <= 1e6 ? n : null;
}
