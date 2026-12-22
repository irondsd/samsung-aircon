import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { SamsungAC, AcError } from "../index";
import { parseState } from "../src/state";
import { parseUsage } from "../src/usage";
import { plan } from "../src/commands";

import { snapshot } from "./fixture";

test("state retains new options and alarms without assuming diagnosis support", () => {
  const s = parseState(snapshot());
  expect(s.options.Unknown).toBe("A_B");
  expect(s.alarms?.[0]?.code).toBe("FilterAlarm");
  expect(s.diagnosis).toBeUndefined();
  expect(s.capabilities.usageLog).toBeTrue();
  expect(s.capabilities.advertisedModes).not.toContain("Heat");
  expect(s.targetC).toBe(25);
});
test("unexpected input is rejected without exposing its contents", () => {
  for (const raw of [
    "bad JSON",
    "{}",
    snapshot().replace("Celsius", "Fahrenheit"),
  ])
    expect(() => parseState(raw)).toThrow("Unexpected Samsung response");
});
test("control formatting and live capability guards", () => {
  const s = parseState(snapshot());
  expect(plan({ set: "power", value: false }, s).body).toEqual({
    Operation: { power: "Off" },
  });
  expect(plan({ set: "fanSpeed", value: 0 }, s).body).toEqual({
    speedLevel: 0,
  });
  expect(plan({ set: "direction", value: "Fix" }, s).body).toEqual({
    direction: "Fix",
  });
  expect(plan({ set: "mode", value: "Heat" }, s).body).toEqual({
    modes: ["Heat"],
  });
  expect(plan({ set: "autoClean", value: true }, s).body).toEqual({
    options: ["Autoclean_On"],
  });
  expect(plan({ set: "preset", value: "Quiet" }, s).body).toEqual({
    options: ["Comode_Quiet"],
  });
  expect(() => plan({ set: "beep", value: false }, s)).toThrow(AcError);
  expect(() => plan({ set: "targetC", value: 31 }, s)).toThrow(AcError);
  expect(() => plan({ set: "targetC", value: 24.5 }, s)).toThrow();
  expect(() => plan({ set: "fanSpeed", value: 5 }, s)).toThrow();
  const coolOnly = parseState(snapshot().replace("WarmCapa_60", "WarmCapa_0"));
  expect(() => plan({ set: "mode", value: "Heat" }, coolOnly)).toThrow(AcError);
  s.capabilities.resources = [];
  expect(() => plan({ set: "fanSpeed", value: 2 }, s)).toThrow(AcError);
});
test("one write, read-back, then queued state read", async () => {
  const calls: unknown[] = [];
  const ac = new SamsungAC(async (path, body) => {
    calls.push(body ? [path, body] : path);
    return body ? "" : snapshot(calls.length === 1 ? 25 : 24);
  });
  const [changed, read] = await Promise.all([
    ac.set({ set: "targetC", value: 24 }),
    ac.state(),
  ]);
  expect(changed.targetC).toBe(24);
  expect(read.targetC).toBe(24);
  expect(calls).toEqual([
    "/devices",
    ["/devices/0/temperatures/0", { desired: 24 }],
    "/devices",
    "/devices",
  ]);
});
test("no-op skips PUT and failed writes are never replayed or left blocking the queue", async () => {
  let puts = 0;
  const ac = new SamsungAC(async (_, body) => {
    if (body) {
      puts++;
      throw new AcError("Timed out");
    }
    return snapshot();
  });
  await ac.set({ set: "targetC", value: 25 });
  expect(puts).toBe(0);
  await expect(ac.set({ set: "targetC", value: 24 })).rejects.toThrow(
    "Timed out",
  );
  expect((await ac.state()).targetC).toBe(25);
  expect(puts).toBe(1);
});
test("usage parser accepts base64 SQLite counters and rejects unrelated files", () => {
  const db = new Database(":memory:");
  db.run(
    "CREATE TABLE power_usage_table(date INTEGER,power_usage INTEGER,running_time INTEGER)",
  );
  db.run("INSERT INTO power_usage_table VALUES(2026122212,23566,45190)");
  expect(parseUsage(db.serialize().toString("base64"))).toEqual([
    { date: 2026122212, power_usage: 23566, running_time: 45190 },
  ]);
  db.run("DROP TABLE power_usage_table");
  expect(() => parseUsage(db.serialize().toString("base64"))).toThrow(AcError);
  db.close();
  expect(() => parseUsage("bad")).toThrow(AcError);
});

test("a successful HTTP write alone is not a confirmed change", async () => {
  let puts = 0;
  const ac = new SamsungAC(async (_, body) => {
    if (body) puts++;
    return body ? "" : snapshot();
  });
  await expect(ac.set({ set: "fanSpeed", value: 2 })).rejects.toThrow(
    "not confirmed",
  );
  expect(puts).toBe(1);
});

test("inspection reads only known device resources", async () => {
  const ac = new SamsungAC(async (path, body) => {
    expect(body).toBeUndefined();
    switch (path) {
      case "/devices":
        return snapshot();
      case "/devices/0/information":
        return JSON.stringify({
          Information: {
            modelID: "TP6X_RAC_15K",
            manufacturer: "Samsung",
            deviceSubType: "Room_Air_Conditioner",
            Versions: [{ type: "Firmware", number: "060105" }],
          },
        });
      case "/devices/0/configuration":
        return '{"Configuration":{"region":"000"}}';
      default:
        throw new Error("Unexpected request");
    }
  });
  const report = await ac.inspect();
  expect(report.configuration.region).toBe("000");
  expect(report.information.Versions[0]?.number).toBe("060105");
});

test("live control payloads and read-back predicates match the AC", () => {
  const s = parseState(snapshot());
  const changes = [
    [
      { set: "fanSpeed", value: 2 },
      "wind",
      { speedLevel: 2 },
      { ...s, fanSpeed: 2 },
    ],
    [
      { set: "targetC", value: 24 },
      "temperatures/0",
      { desired: 24 },
      { ...s, targetC: 24 },
    ],
    [
      { set: "preset", value: "Quiet" },
      "mode",
      { options: ["Comode_Quiet"] },
      { ...s, rawOptions: ["Comode_Quiet"] },
    ],
    [
      { set: "autoClean", value: true },
      "mode",
      { options: ["Autoclean_On"] },
      { ...s, rawOptions: ["Autoclean_On"] },
    ],
  ] as const;
  for (const [input, path, body, after] of changes) {
    const change = plan(input, s);
    expect(change.path).toBe("/devices/0/" + path);
    expect(change.body).toEqual(body);
    expect(change.matches(s)).toBeFalse();
    expect(
      change.matches({ ...after, rawOptions: [...after.rawOptions] }),
    ).toBeTrue();
  }
  for (const direction of [
    "Fix",
    "Up_And_Low",
    "Left_And_Right",
    "All",
  ] as const) {
    const change = plan({ set: "direction", value: direction }, s);
    expect(change.path).toBe("/devices/0/wind");
    expect(change.body).toEqual({ direction });
    expect(change.matches({ ...s, direction })).toBeTrue();
  }
});

test("manual restrictions narrow live temperature and fan controls", () => {
  const mode = (name: string) =>
    parseState(snapshot().replace('"Cool"', JSON.stringify(name)));
  const dry = mode("Dry");
  expect(dry.capabilities.targetRangeC).toEqual({ min: 18, max: 30 });
  expect(() => plan({ set: "targetC", value: 17 }, dry)).toThrow(AcError);
  expect(() => plan({ set: "fanSpeed", value: 3 }, mode("Auto"))).toThrow(
    AcError,
  );
  expect(mode("Wind").capabilities.fanLevels).toEqual([1, 2, 3, 4]);
  expect(mode("Wind").capabilities.targetRangeC).toBeNull();
  expect(() => plan({ set: "preset", value: "2Step" }, mode("Heat"))).toThrow(
    AcError,
  );
  const single = parseState(snapshot().replace("Comode_Off", "Comode_Smart"));
  expect(single.capabilities.targetRangeC?.min).toBe(24);
  const fast = parseState(snapshot().replace("Comode_Off", "Comode_Speed"));
  expect(fast.capabilities.targetRangeC).toBeNull();
  expect(fast.capabilities.fanLevels).toEqual([]);
});
test("standby still allows power on and blocks other commands", () => {
  const standby = parseState(snapshot().replace('"On"', '"Off"'));
  expect(standby.capabilities.fanLevels).toEqual([]);
  expect(standby.capabilities.targetRangeC).toBeNull();
  expect(plan({ set: "power", value: true }, standby).body).toEqual({
    Operation: { power: "On" },
  });
  expect(() => plan({ set: "targetC", value: 25 }, standby)).toThrow(AcError);
});

test("Good Sleep uses half hours and cancellation never writes Sleep_0", () => {
  const s = parseState(snapshot());
  s.options.Sleep = "0";
  const start = plan({ set: "sleepMinutes", value: 120 }, s);
  expect(start.body).toEqual({ options: ["Comode_Sleep", "Sleep_4"] });
  s.options.Sleep = "4";
  s.options.Comode = "Sleep";
  expect(start.matches(s)).toBeTrue();
  const cancel = plan({ set: "sleepMinutes", value: 0 }, s);
  expect(cancel.body).toEqual({ options: ["Comode_Off"] });
  expect(cancel.matches(s)).toBeFalse();
  s.options.Sleep = "0";
  s.options.Comode = "Off";
  expect(cancel.matches(s)).toBeTrue();
  expect(cancel.matches({ ...s, power: false })).toBeFalse();
  for (const value of [-30, 15, 210, 780])
    expect(() => plan({ set: "sleepMinutes", value }, s)).toThrow();
});

test("verified operating modes retain the original advertised list", () => {
  const s = parseState(snapshot());
  expect(s.capabilities.advertisedModes).toEqual([
    "Cool",
    "Dry",
    "Wind",
    "Auto",
  ]);
  expect(s.capabilities.availableModes).toEqual([
    "Cool",
    "Dry",
    "Wind",
    "Auto",
    "Heat",
  ]);
  for (const value of ["Auto", "Dry", "Wind", "Heat", "Cool"] as const) {
    const change = plan({ set: "mode", value }, s);
    expect(change.body).toEqual({ modes: [value] });
    expect(change.matches({ ...s, mode: value })).toBeTrue();
  }
  const other = parseState(snapshot().replace("TP6X_RAC_15K", "Other"));
  expect(other.capabilities.availableModes).not.toContain("Heat");
});

test("fan levels, presets and beep match live tokens", () => {
  const s = parseState(snapshot().replace("Volume_NotSupported", "Volume_100"));
  for (const value of [0, 1, 2, 3, 4]) {
    expect(plan({ set: "fanSpeed", value }, s).body).toEqual({
      speedLevel: value,
    });
  }
  for (const value of [
    "Speed",
    "Comfort",
    "Smart",
    "Quiet",
    "2Step",
    "Off",
  ] as const) {
    expect(plan({ set: "preset", value }, s).body).toEqual({
      options: ["Comode_" + value],
    });
  }
  expect(plan({ set: "beep", value: false }, s).body).toEqual({
    options: ["Volume_Mute"],
  });
  expect(plan({ set: "beep", value: true }, s).body).toEqual({
    options: ["Volume_100"],
  });
});
