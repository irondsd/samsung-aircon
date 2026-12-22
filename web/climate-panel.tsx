import {
  useEffect,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { Climate, Controller } from "./controller";
import {
  degreeTicks,
  merge,
  points,
  smoothPath,
  type Point,
  type Range,
  type Window,
} from "./climate";

const windows: { value: Window; label: string; title: string }[] = [
  { value: "day", label: "Day", title: "Last 24 hours" },
  { value: "week", label: "Week", title: "Last 7 days" },
  { value: "month", label: "Month", title: "Last 30 days" },
];
const series = [
  { key: "room", label: "Room", line: "room-line" },
  { key: "outdoor", label: "Outdoors", line: "outdoor-line" },
] as const;

const REFRESH = 5 * 60_000;
// Drawing units. The chart scales to its column, so text stays near 1:1.
const W = 360;
const H = 190;
const LEFT = 26;
const RIGHT = 4;
const TOP = 8;
const BOTTOM = 24;

const format = (d: Date, options: Intl.DateTimeFormatOptions) =>
  d.toLocaleString("en-GB", options);
const clock = (d: Date) => format(d, { hour: "2-digit", minute: "2-digit" });
const degrees = (n: number) =>
  `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}°`;
const spread = (r: Range) =>
  Math.round(r.min) === Math.round(r.max)
    ? `${Math.round(r.min)}°`
    : `${Math.round(r.min)}° to ${Math.round(r.max)}°`;

export function ClimatePanel({ controller }: { controller: Controller }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="details"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Temperature</summary>
      {open && <Loaded controller={controller} />}
    </details>
  );
}

function Loaded({ controller }: { controller: Controller }) {
  const [climate, setClimate] = useState<Climate>();
  const [failed, setFailed] = useState(false);
  const [window, setWindow] = useState<Window>("day");
  useEffect(() => {
    let gone = false;
    const load = () =>
      controller.climate().then(
        (data) => {
          if (gone) return;
          setClimate(data);
          setFailed(false);
        },
        () => !gone && setFailed(true),
      );
    void load();
    const timer = setInterval(load, REFRESH);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [controller]);

  if (!climate)
    return (
      <p className="note" role="status">
        {failed
          ? "Couldn't read the temperature history. Close and reopen this section to try again."
          : "Reading the temperature history…"}
      </p>
    );
  if (climate.since === null)
    return (
      <p className="note">
        No readings yet. The first one arrives within 5 minutes.
      </p>
    );
  return (
    <div className="usage">
      <div className="segments" role="group" aria-label="Period">
        {windows.map(({ value, label }) => (
          <button
            key={value}
            className="choice"
            aria-pressed={window === value}
            onClick={() => setWindow(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <Lines
        key={window}
        window={window}
        data={points(climate.hours, window)}
      />
      <p className="note">
        {window === "month" ? "" : "Shaded while the AC was on. "}
        Recorded since{" "}
        {format(new Date(climate.since * 1000), {
          day: "numeric",
          month: "long",
          year: "numeric",
        })}
        . Outdoor values aren't calibrated yet, and direct sun on the outdoor
        unit raises them.
      </p>
    </div>
  );
}

function Lines({ window, data }: { window: Window; data: Point[] }) {
  const [picked, setPicked] = useState<number>();
  const from = data[0]!.start.getTime();
  const to = data.at(-1)!.end.getTime();
  const ticks = degreeTicks(
    data
      .flatMap((p) => [p.room?.mean, p.outdoor?.mean])
      .filter((n) => n !== undefined),
  );
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const x = (t: number) =>
    LEFT + ((t - from) / (to - from)) * (W - LEFT - RIGHT);
  const y = (c: number) =>
    TOP + ((high - c) / (high - low)) * (H - TOP - BOTTOM);
  const middle = (p: Point) => x((p.start.getTime() + p.end.getTime()) / 2);

  const title = windows.find((w) => w.value === window)!.title;
  const name = (p: Point) =>
    window === "month"
      ? format(p.start, { weekday: "short", day: "numeric", month: "short" })
      : `${format(p.start, { weekday: "short" })} ${clock(p.start)} to ${clock(p.end)}`;
  const label = (p: Point, i: number) =>
    window === "day"
      ? p.start.getHours() % 6 === 0 && clock(p.start)
      : window === "week"
        ? p.start.getHours() === 12 && format(p.start, { weekday: "short" })
        : i % 7 === 1 &&
          i < 27 &&
          format(p.start, { day: "numeric", month: "short" });

  const selected = picked === undefined ? undefined : data[picked];
  const read = (key: "room" | "outdoor") => {
    if (selected) return selected[key] ? degrees(selected[key].mean) : "–";
    const all = merge(
      data.flatMap((p) => (p[key] ? [{ ...p[key], n: 1 }] : [])),
    );
    return all ? spread(all) : "–";
  };
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const i = Math.floor(((at - LEFT) / (W - LEFT - RIGHT)) * data.length);
    setPicked(Math.min(data.length - 1, Math.max(0, i)));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move) {
      e.preventDefault();
      setPicked((i) =>
        Math.min(
          data.length - 1,
          Math.max(0, i === undefined ? data.length - 1 : i + move),
        ),
      );
    } else if (e.key === "Escape") setPicked(undefined);
  };

  return (
    <figure className="chart climate">
      <figcaption aria-live="polite">
        <p>{selected ? name(selected) : title}</p>
        <div className="legend">
          {series.map(({ key, label, line }) => (
            <span key={key}>
              <svg viewBox="0 0 28 12" aria-hidden="true">
                <path className={`line ${line}`} d="M3 6H25" />
                <circle className={`dot ${line}`} cx="14" cy="6" r="3" />
              </svg>
              {label}
              <b>{read(key)}</b>
            </span>
          ))}
        </div>
      </figcaption>
      <svg
        className="lines"
        viewBox={`0 0 ${W} ${H}`}
        tabIndex={0}
        role="group"
        aria-label={`${title}. Use the left and right arrow keys to read each point.`}
        onKeyDown={onKeyDown}
        onBlur={() => setPicked(undefined)}
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(e) =>
          e.pointerType === "mouse" && setPicked(undefined)
        }
      >
        {window !== "month" &&
          data.map(
            (p) =>
              p.on > 0 && (
                <rect
                  key={p.start.getTime()}
                  className="on"
                  x={x(p.start.getTime())}
                  y={TOP}
                  // The part of this slot the AC ran for.
                  width={
                    x(
                      p.start.getTime() +
                        Math.min(
                          p.on * 3_600_000,
                          p.end.getTime() - p.start.getTime(),
                        ),
                    ) - x(p.start.getTime())
                  }
                  height={H - TOP - BOTTOM}
                />
              ),
          )}
        {ticks.map((t) => (
          <g key={t}>
            <path className="rule" d={`M${LEFT} ${y(t)}H${W - RIGHT}`} />
            <text x={LEFT - 6} y={y(t) + 4} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {data.map((p, i) => {
          const text = label(p, i);
          return (
            text && (
              <text
                key={i}
                x={window === "day" ? x(p.start.getTime()) : middle(p)}
                y={H - 5}
                textAnchor="middle"
              >
                {text}
              </text>
            )
          );
        })}
        {selected && (
          <path
            className="cursor"
            d={`M${middle(selected)} ${TOP}V${H - BOTTOM}`}
          />
        )}
        {series.toReversed().map(({ key, line }) => (
          <g key={key}>
            <path
              className={`line ${line}`}
              d={smoothPath(
                data.map((p) => p[key] && [middle(p), y(p[key].mean)]),
              )}
            />
            {data.map(
              (p, i) =>
                p[key] && (
                  <circle
                    key={i}
                    className={`dot ${line}`}
                    cx={middle(p)}
                    cy={y(p[key].mean)}
                    r={picked === i ? 4.5 : 2.6}
                  />
                ),
            )}
          </g>
        ))}
      </svg>
      <table className="sr-only">
        <caption>{title}, average temperatures</caption>
        <tbody>
          {data.map((p) => (
            <tr key={p.start.getTime()}>
              <th scope="row">{name(p)}</th>
              {series.map(({ key, label }) => (
                <td key={key}>
                  {label} {p[key] ? degrees(p[key].mean) : "no reading"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
