import { useId, useState, type KeyboardEvent } from "react";
import type { Controller, Energy } from "./controller";
import {
  axisTop,
  buckets,
  dayKey,
  parsePrice,
  rowTime,
  span,
  sum,
  type Amount,
  type Bucket,
  type Period,
} from "./usage";

const periods: { value: Period; label: string; now: string }[] = [
  { value: "week", label: "Week", now: "This week" },
  { value: "month", label: "Month", now: "This month" },
  { value: "year", label: "Year", now: "This year" },
];

const date = (d: Date, options: Intl.DateTimeFormatOptions) =>
  d.toLocaleDateString("en-GB", options);
const number = (n: number, digits = 1) =>
  n.toLocaleString(undefined, { maximumFractionDigits: digits });
const hours = (n: number) => `${number(n)} ${n === 1 ? "hour" : "hours"}`;

export function UsagePanel({ controller }: { controller: Controller }) {
  const [energy, setEnergy] = useState<Energy>();
  const [failed, setFailed] = useState(false);
  // The AC sends its whole log each time, so read it only when asked.
  const load = async () => {
    setFailed(false);
    try {
      setEnergy(await controller.energy());
    } catch {
      setFailed(true);
    }
  };
  return (
    <details
      className="details"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>Usage</summary>
      {energy ? (
        <Usage
          energy={energy}
          save={async (perKwh) =>
            setEnergy(
              await controller.setPrice({ since: dayKey(new Date()), perKwh }),
            )
          }
        />
      ) : failed ? (
        <p className="note">
          Couldn't read the usage log.{" "}
          <button className="link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : (
        <p className="note" role="status">
          Reading the usage log…
        </p>
      )}
    </details>
  );
}

function Usage({
  energy: { rows, prices, currency },
  save,
}: {
  energy: Energy;
  save: (perKwh: number) => Promise<void>;
}) {
  const [period, setPeriod] = useState<Period>("week");
  const [offset, setOffset] = useState(0);
  const [measure, setMeasure] = useState<"kwh" | "cost">("kwh");

  const money = (n: number, digits = n < 100 ? 2 : 0) =>
    n.toLocaleString(undefined, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  const range = span(period, offset);
  const bars = buckets(rows, prices, period, range);
  const last = rows.at(-1);
  const first = rows[0] && rowTime(rows[0].date);
  const price = prices.at(-1)?.perKwh;
  const costs = measure === "cost";
  const lastDay = new Date(range.end.getTime() - 1);
  const title =
    offset === 0
      ? periods.find((p) => p.value === period)!.now
      : period === "year"
        ? String(range.start.getFullYear())
        : period === "month"
          ? date(range.start, { month: "long", year: "numeric" })
          : `${date(range.start, { day: "numeric", month: "short" })} to ${date(lastDay, { day: "numeric", month: "short" })}`;

  return (
    <div className="usage">
      <div className="usage-filters">
        <div className="segments" role="group" aria-label="Period">
          {periods.map(({ value, label }) => (
            <button
              key={value}
              className="choice"
              aria-pressed={period === value}
              onClick={() => {
                setPeriod(value);
                setOffset(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="segments" role="group" aria-label="Show">
          <button
            className="choice"
            aria-pressed={!costs}
            onClick={() => setMeasure("kwh")}
          >
            kWh
          </button>
          <button
            className="choice"
            aria-pressed={costs}
            onClick={() => setMeasure("cost")}
          >
            {currency}
          </button>
        </div>
      </div>

      {costs && price === undefined ? (
        <PriceForm currency={currency} save={save} />
      ) : (
        <>
          <Chart
            key={`${period} ${offset}`}
            title={title}
            period={period}
            bars={bars}
            value={(b) => (costs ? b.cost : b.kwh)}
            format={(a) => (costs ? money(a.cost) : `${number(a.kwh)} kWh`)}
            tick={(n) =>
              costs ? money(n, n < 10 && n % 1 ? 2 : 0) : number(n, 2)
            }
            back={
              first && first < range.start
                ? () => setOffset(offset - 1)
                : undefined
            }
            forward={offset < 0 ? () => setOffset(offset + 1) : undefined}
          />
          {costs && <PriceForm currency={currency} price={price} save={save} />}
        </>
      )}

      {last && first && (
        <>
          <dl>
            <div>
              <dt>Lifetime energy</dt>
              <dd>{Math.round(last.power_usage / 10).toLocaleString()} kWh</dd>
            </div>
            <div>
              <dt>Lifetime running time</dt>
              <dd>{hours(Math.round(last.running_time / 10))}</dd>
            </div>
          </dl>
          <p className="note">
            Charts begin on{" "}
            {date(first, { day: "numeric", month: "long", year: "numeric" })},
            when the AC started its log. All figures are estimates.
          </p>
        </>
      )}
    </div>
  );
}

function Chart({
  title,
  period,
  bars,
  value,
  format,
  tick,
  back,
  forward,
}: {
  title: string;
  period: Period;
  bars: Bucket[];
  value: (b: Bucket) => number;
  format: (a: Amount) => string;
  tick: (n: number) => string;
  back?: () => void;
  forward?: () => void;
}) {
  const [picked, setPicked] = useState<number>();
  const top = axisTop(Math.max(...bars.map(value)));
  const selected = picked === undefined ? undefined : bars[picked];
  const shown = selected ?? sum(bars);
  const name = (b: Bucket) =>
    period === "year"
      ? date(b.start, { month: "long" })
      : date(b.start, { weekday: "short", day: "numeric", month: "short" });
  const label = (b: Bucket, i: number) =>
    period === "year"
      ? date(b.start, { month: "narrow" })
      : period === "week"
        ? date(b.start, { weekday: "short" })
        : i % 7 === 0
          ? String(i + 1)
          : "";
  const onKeyDown = (e: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move) {
      e.preventDefault();
      setPicked((i) =>
        i === undefined
          ? move > 0
            ? 0
            : bars.length - 1
          : Math.min(bars.length - 1, Math.max(0, i + move)),
      );
    } else if (e.key === "Escape") setPicked(undefined);
  };
  return (
    <figure className="chart">
      <figcaption>
        <button
          className="step"
          aria-label="Earlier"
          disabled={!back}
          onClick={back}
        >
          ‹
        </button>
        <div aria-live="polite">
          <p>{selected ? name(selected) : title}</p>
          <p className="figure">{format(shown)}</p>
          <p>{hours(shown.hours)} running</p>
        </div>
        <button
          className="step"
          aria-label="Later"
          disabled={!forward}
          onClick={forward}
        >
          ›
        </button>
      </figcaption>
      <div
        className="plot"
        tabIndex={0}
        role="group"
        aria-label={`${title}. Use the left and right arrow keys to read each bar.`}
        onKeyDown={onKeyDown}
        onBlur={() => setPicked(undefined)}
        onPointerLeave={(e) =>
          e.pointerType === "mouse" && setPicked(undefined)
        }
      >
        <div className="grid" aria-hidden="true">
          {[top, top / 2, 0].map((n) => (
            <span key={n}>{tick(n)}</span>
          ))}
        </div>
        <div className="bars" aria-hidden="true">
          {bars.map((b, i) => (
            <div
              key={b.start.getTime()}
              className="slot"
              data-picked={picked === i || undefined}
              onPointerEnter={(e) => e.pointerType === "mouse" && setPicked(i)}
              onClick={(e) =>
                setPicked((old) =>
                  old === i &&
                  (e.nativeEvent as PointerEvent).pointerType !== "mouse"
                    ? undefined
                    : i,
                )
              }
            >
              <i
                style={{ height: `${(value(b) / top) * 100}%` }}
                data-some={value(b) > 0 || undefined}
              />
              <span>{label(b, i)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <tbody>
            {bars.map((b) => (
              <tr key={b.start.getTime()}>
                <th scope="row">{name(b)}</th>
                <td>{format(b)}</td>
                <td>{hours(b.hours)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function PriceForm({
  currency,
  price,
  save,
}: {
  currency: string;
  price?: number;
  save: (perKwh: number) => Promise<void>;
}) {
  const id = useId();
  const [text, setText] = useState(price === undefined ? "" : number(price, 4));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const unchanged = price !== undefined && text === number(price, 4);
  return (
    <form
      className="price"
      onSubmit={async (e) => {
        e.preventDefault();
        const perKwh = parsePrice(text);
        if (perKwh === null) return setError("Enter a price above zero.");
        setSaving(true);
        setError(undefined);
        try {
          await save(perKwh);
          setText(number(perKwh, 4));
        } catch {
          setError("The price wasn't saved. Try again.");
        }
        setSaving(false);
      }}
    >
      <label htmlFor={id}>{currency} per kWh</label>
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="choice" disabled={saving || !text.trim() || unchanged}>
        Save
      </button>
      {error && <p role="alert">{error}</p>}
      <p className="note">
        {price === undefined
          ? "Set your price to see costs. It's shared by every device."
          : "A new price counts from today. Earlier days keep the old one."}
      </p>
    </form>
  );
}
