import {
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ApiState, Controller, Snapshot, Usage } from "./controller";
import {
  fanNames,
  hours,
  lockedBy,
  modeOrder,
  modes,
  outdoorC,
  programsFor,
  sleepSteps,
  swings,
} from "./labels";
import { ModeIcon, PowerIcon, Unit } from "./unit";

const POLL = 10_000;

export function App({ controller }: { controller: Controller }) {
  const snap = useSyncExternalStore(controller.subscribe, controller.get);

  const locked = snap.phase === "locked";
  useEffect(() => {
    if (locked) return;
    const poll = () => {
      if (document.visibilityState === "visible") void controller.refresh();
    };
    poll();
    const timer = setInterval(poll, POLL);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [controller, locked]);

  const air = snap.view?.power ? snap.view.mode : "Off";
  useEffect(() => {
    document.documentElement.dataset.air = air;
  }, [air]);

  if (locked) return <Unlock controller={controller} error={snap.error} />;
  if (!snap.view)
    return (
      <main className="notice-page">
        <h1>Air conditioner</h1>
        {snap.offline ? (
          <>
            <p role="alert">
              {snap.offline}. Check that it has power and is on the home Wi-Fi.
            </p>
            <button className="solid" onClick={() => void controller.refresh()}>
              Try again
            </button>
          </>
        ) : (
          <p role="status">Reading the AC…</p>
        )}
      </main>
    );
  return <Panel controller={controller} snap={snap} s={snap.view} />;
}

function Unlock({
  controller,
  error,
}: {
  controller: Controller;
  error?: string;
}) {
  const [key, setKey] = useState("");
  return (
    <main className="notice-page">
      <h1>Unlock the air conditioner</h1>
      <p>
        Run <code>bun run link</code> on the computer that hosts this page. Open
        the link it prints, or paste the access key here.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void controller.unlock(key);
        }}
      >
        <label htmlFor="access-key">Access key</label>
        <input
          id="access-key"
          type="password"
          autoComplete="current-password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        {error && (
          <p role="alert">{error}. Paste the whole key and try again.</p>
        )}
        <button className="solid" disabled={!key.trim()}>
          Unlock
        </button>
      </form>
    </main>
  );
}

function Panel({
  controller,
  snap,
  s,
}: {
  controller: Controller;
  snap: Snapshot;
  s: ApiState;
}) {
  const mode = modes[s.mode as keyof typeof modes];
  return (
    <main className="panel">
      <header>
        <h1>Air conditioner</h1>
        <p
          className="status"
          role="status"
          data-status={
            snap.offline ? "offline" : snap.sending ? "sending" : "live"
          }
        >
          {snap.offline ? "Offline" : snap.sending ? "Sending…" : "Live"}
        </p>
      </header>

      {snap.offline && (
        <div className="banner" role="alert">
          <p>
            {snap.offline}. These are the settings from{" "}
            {new Date(s.observedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
            .
          </p>
          <button onClick={() => void controller.refresh()}>Try again</button>
        </div>
      )}
      {snap.error && (
        <div className="banner" role="alert">
          <p>{snap.error}</p>
          <button onClick={controller.dismiss}>Dismiss</button>
        </div>
      )}

      <section className="stage" aria-label="Temperature">
        <Unit on={s.power} fan={s.fanSpeed} direction={s.direction} />
        {s.power ? (
          <Target
            controller={controller}
            snap={snap}
            s={s}
            doing={mode?.doing ?? s.mode}
          />
        ) : (
          <div className="readout">
            <p className="doing">Off</p>
            <Degrees value={s.roomC} />
            <p className="room">Room temperature</p>
          </div>
        )}
        <button
          className={s.power ? "power" : "power solid"}
          onClick={() => controller.set({ power: !s.power })}
        >
          <PowerIcon />
          {s.power
            ? "Turn off"
            : `Turn on in ${mode?.label ?? s.mode}${s.mode === "Wind" ? "" : ` at ${s.targetC}°`}`}
        </button>
      </section>

      <div className="controls">
        <Group title={s.power ? "Mode" : "Or turn on in"}>
          <div className="modes">
            {modeOrder
              .filter((m) => s.capabilities.availableModes.includes(m))
              .map((m) => (
                <button
                  key={m}
                  className="choice"
                  aria-pressed={s.power && s.mode === m}
                  disabled={snap.settling}
                  onClick={() => {
                    if (!s.power) controller.set({ power: true, mode: m });
                    else if (s.mode !== m) controller.set({ mode: m });
                  }}
                >
                  <ModeIcon mode={m} />
                  {modes[m].label}
                </button>
              ))}
          </div>
        </Group>
        {s.power && <Running controller={controller} snap={snap} s={s} />}
        <Details controller={controller} s={s} />
      </div>
    </main>
  );
}

function Degrees({ value }: { value: number }) {
  return (
    <p className="degrees">
      {value}
      <span>°</span>
    </p>
  );
}

function Target({
  controller,
  snap,
  s,
  doing,
}: {
  controller: Controller;
  snap: Snapshot;
  s: ApiState;
  doing: string;
}) {
  const { minC, maxC, targetRangeC: range } = s.capabilities;
  const fan = s.mode === "Wind";
  const set = (value: number) => {
    if (!range) return;
    const next = Math.min(range.max, Math.max(range.min, value));
    if (next !== s.targetC) controller.setTarget(next);
  };
  const at = (value: number) => ({
    left: `calc(14px + (100% - 28px) * ${(value - minC) / (maxC - minC)})`,
  });
  const off = !range || snap.settling;
  return (
    <>
      <div className="readout">
        <p className="doing">{fan ? doing : `${doing} to`}</p>
        <div className="stepper">
          {!fan && (
            <button
              aria-label="One degree cooler"
              disabled={off || s.targetC <= range.min}
              onClick={() => set(s.targetC - 1)}
            >
              −
            </button>
          )}
          <Degrees value={fan ? s.roomC : s.targetC} />
          {!fan && (
            <button
              aria-label="One degree warmer"
              disabled={off || s.targetC >= range.max}
              onClick={() => set(s.targetC + 1)}
            >
              +
            </button>
          )}
        </div>
        <p className="room">
          {fan ? "Room temperature" : `Room is ${s.roomC}°`}
        </p>
      </div>
      {range ? (
        <div className="scale">
          <input
            type="range"
            aria-label="Target temperature"
            aria-valuetext={`${s.targetC} degrees`}
            min={minC}
            max={maxC}
            step={1}
            value={s.targetC}
            disabled={off}
            onChange={(e) => set(Number(e.target.value))}
          />
          <div className="ticks" aria-hidden="true">
            {Array.from({ length: maxC - minC + 1 }, (_, i) => minC + i).map(
              (c) => (
                <span
                  key={c}
                  style={at(c)}
                  data-out={c < range.min || c > range.max || undefined}
                >
                  {(c - minC) % 2 === 0 ? c : ""}
                </span>
              ),
            )}
          </div>
          {s.roomC >= minC && s.roomC <= maxC && (
            <i
              className="room-mark"
              style={at(s.roomC)}
              title={`Room ${s.roomC}°`}
            />
          )}
        </div>
      ) : (
        !snap.settling &&
        !fan && <p className="note">{lockedBy(s, "target")}</p>
      )}
    </>
  );
}

function Running({
  controller,
  snap,
  s,
}: {
  controller: Controller;
  snap: Snapshot;
  s: ApiState;
}) {
  const levels = s.capabilities.fanLevels;
  const available = programsFor(s.mode);
  const program = available.find((p) => p.value === s.preset);
  const sleepId = useId();
  return (
    <>
      <Group title="Fan speed">
        {levels.length ? (
          <div className="row">
            {fanNames.map(
              (name, level) =>
                levels.includes(level) && (
                  <button
                    key={name}
                    className="choice"
                    aria-pressed={s.fanSpeed === level}
                    disabled={snap.settling}
                    onClick={() =>
                      s.fanSpeed !== level &&
                      controller.set({ fanSpeed: level })
                    }
                  >
                    {name}
                  </button>
                ),
            )}
          </div>
        ) : (
          <p className="note">{lockedBy(s, "fan")}</p>
        )}
      </Group>

      <Group title="Swing">
        {s.preset === "Sleep" && s.mode === "Cool" ? (
          <p className="note">{lockedBy(s, "swing")}</p>
        ) : (
          <div className="row">
            {swings.map(({ value, label }) => (
              <button
                key={value}
                className="choice"
                aria-pressed={s.direction === value}
                disabled={snap.settling}
                onClick={() =>
                  s.direction !== value && controller.set({ direction: value })
                }
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </Group>

      <Group title="Program">
        {available.length ? (
          <>
            <div className="chips">
              {available.map(({ value, label }) => (
                <button
                  key={value}
                  className="choice"
                  aria-pressed={s.preset === value}
                  disabled={snap.settling}
                  onClick={() =>
                    s.preset !== value && controller.setProgram(value)
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {program && <p className="note">{program.note}</p>}
            {s.preset === "Sleep" && !!s.sleepMinutes && (
              <p className="sleep">
                <label htmlFor={sleepId}>Sleep timer</label>
                <select
                  id={sleepId}
                  value={s.sleepMinutes}
                  disabled={snap.settling}
                  onChange={(e) =>
                    controller.setProgram("Sleep", Number(e.target.value))
                  }
                >
                  {[...new Set([...sleepSteps, s.sleepMinutes])]
                    .sort((a, b) => a - b)
                    .map((m) => (
                      <option key={m} value={m}>
                        {hours(m)}
                      </option>
                    ))}
                </select>
              </p>
            )}
          </>
        ) : (
          <p className="note">Programs work in Cool and Heat.</p>
        )}
      </Group>

      <Group title="Options">
        {s.autoClean !== null && (
          <Switch
            label="Auto-clean"
            note="The fan runs up to 30 minutes after you turn the AC off"
            on={s.autoClean}
            disabled={snap.settling}
            change={(autoClean) => controller.set({ autoClean })}
          />
        )}
        {s.beep !== null && (
          <Switch
            label="Beep"
            note="Sounds when a setting changes"
            on={s.beep}
            disabled={snap.settling}
            change={(beep) => controller.set({ beep })}
          />
        )}
      </Group>
    </>
  );
}

type Extra = { usage?: Usage; version?: string; failed?: boolean };

function Details({ controller, s }: { controller: Controller; s: ApiState }) {
  const [extra, setExtra] = useState<Extra>();
  // The usage log is a file download from the AC, so fetch it only on request.
  const load = async () => {
    setExtra({});
    try {
      const rows = await controller.usage();
      const { information } = await controller.device();
      setExtra({
        usage: rows.toSorted((a, b) => b.date - a.date)[0],
        version: information.Versions.map((v) => v.number).join(" / "),
      });
    } catch {
      setExtra({ failed: true });
    }
  };
  const alarms = s.alarms ?? [];
  const filter = alarms.some((a) => a.code === "FilterAlarm");
  const others = alarms.filter(
    (a) => a.code !== "FilterAlarm" && !a.code.endsWith("_OFF"),
  );
  const used = Number(s.options.FilterTime) / 10;
  const limit = Number(s.options.FilterAlarmTime);
  const outdoor = outdoorC(s.options.OutdoorTemp);
  const later = extra?.failed ? "Unavailable" : "Reading…";
  const total = (n: number | undefined, unit: string) =>
    n === undefined
      ? later
      : `About ${Math.round(n / 10).toLocaleString()} ${unit}`;
  return (
    <>
      {others.map((a) => (
        <div className="banner" role="alert" key={a.code}>
          <p>The AC reports an alarm: {a.code}</p>
        </div>
      ))}
      {filter && (
        <section className="filter">
          <h2>Clean the filter</h2>
          <p>
            {used > 0 && limit > 0
              ? `It has run ${used >= 1000 ? "at least " : ""}${Math.round(used).toLocaleString()} hours since the last reset. The reminder comes at ${limit}. `
              : ""}
            After cleaning, clear the reminder on the remote: Settings, Filter
            Reset, SET.
          </p>
        </section>
      )}
      <details
        className="details"
        onToggle={(e) => {
          if (e.currentTarget.open && (!extra || extra.failed)) void load();
        }}
      >
        <summary>Usage and device</summary>
        <dl>
          {outdoor !== null && (
            <div>
              <dt>Outdoors</dt>
              <dd>About {outdoor}°</dd>
            </div>
          )}
          <div>
            <dt>Energy, lifetime</dt>
            <dd>{total(extra?.usage?.power_usage, "kWh")}</dd>
          </div>
          <div>
            <dt>Running time, lifetime</dt>
            <dd>{total(extra?.usage?.running_time, "hours")}</dd>
          </div>
          <div>
            <dt>Wi-Fi module</dt>
            <dd>{s.model}</dd>
          </div>
          <div>
            <dt>Software</dt>
            <dd>{extra?.version ?? later}</dd>
          </div>
        </dl>
        <p className="note">
          Outdoor temperature, energy and running time are estimates. Samsung
          doesn't document their units.
        </p>
      </details>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="group" role="group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

function Switch({
  label,
  note,
  on,
  disabled,
  change,
}: {
  label: string;
  note: string;
  on: boolean;
  disabled: boolean;
  change: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="switch" htmlFor={id}>
      <span>
        {label}
        <small>{note}</small>
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={on}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}
