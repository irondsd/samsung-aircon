import { z } from "zod";
import type { State } from "./state";
import { AcError } from "./transport";

export const settings = z.strictObject({
  power: z.boolean(),
  mode: z.enum(["Cool", "Heat", "Wind", "Auto", "Dry"]),
  targetC: z.int(),
  fanSpeed: z.int().min(0).max(4),
  direction: z.enum(["All", "Fix", "Up_And_Low", "Left_And_Right"]),
  sleepMinutes: z
    .int()
    .min(0)
    .max(720)
    .refine((n) => n % (n <= 180 ? 30 : 60) === 0)
    .describe("0 cancels. Steps of 30 through 180 minutes, then steps of 60."),
  autoClean: z.boolean(),
  beep: z.boolean(),
  preset: z.enum(["Off", "Quiet", "Speed", "2Step", "Comfort", "Smart"]),
});

function setting<K extends keyof typeof settings.shape>(key: K) {
  return z.strictObject({ set: z.literal(key), value: settings.shape[key] });
}
export const command = z.discriminatedUnion("set", [
  setting("power"),
  setting("mode"),
  setting("targetC"),
  setting("fanSpeed"),
  setting("direction"),
  setting("sleepMinutes"),
  setting("autoClean"),
  setting("beep"),
  setting("preset"),
]);
export type Command = z.infer<typeof command>;

export class SettingConflict extends AcError {}

export function plan(input: Command, state: State) {
  const c = command.parse(input);
  const cap = state.capabilities;
  const unsupported = () => {
    throw new SettingConflict("Unsupported setting for current device state");
  };
  const make = (
    suffix: string,
    body: object,
    matches: (s: State) => boolean,
  ) => ({ path: "/devices/0" + suffix, body, matches });
  const option = (key: string, value: string) => {
    if (
      !Object.hasOwn(state.options, key) ||
      state.options[key] === "NotSupported"
    )
      unsupported();
    const token = key + "_" + value;
    return make("/mode", { options: [token] }, (s) =>
      s.rawOptions.includes(token),
    );
  };
  if (!state.connected || (!state.power && c.set !== "power")) unsupported();
  const resource = {
    power: "Operation",
    targetC: "Temperatures",
    mode: "Mode",
    fanSpeed: "Wind",
    direction: "Wind",
    autoClean: "Mode",
    beep: "Mode",
    sleepMinutes: "Mode",
    preset: "Mode",
  }[c.set];
  if (!cap.resources.includes(resource)) unsupported();
  switch (c.set) {
    case "power":
      return make(
        "",
        { Operation: { power: c.value ? "On" : "Off" } },
        (s) => s.power === c.value,
      );
    case "targetC":
      if (
        !cap.targetRangeC ||
        c.value < cap.targetRangeC.min ||
        c.value > cap.targetRangeC.max
      )
        unsupported();
      return make(
        "/temperatures/0",
        { desired: c.value },
        (s) => s.targetC === c.value,
      );
    case "mode":
      if (!cap.availableModes.includes(c.value)) unsupported();
      return make("/mode", { modes: [c.value] }, (s) => s.mode === c.value);
    case "fanSpeed":
      if (!cap.fanLevels.includes(c.value)) unsupported();
      return make(
        "/wind",
        { speedLevel: c.value },
        (s) => s.fanSpeed === c.value,
      );
    case "direction":
      return make(
        "/wind",
        { direction: c.value },
        (s) => s.direction === c.value,
      );
    case "sleepMinutes": {
      if (
        !/^\d+$/.test(state.options.Sleep ?? "") ||
        !["Off", "Sleep"].includes(state.options.Comode ?? "")
      )
        unsupported();
      // Sleep_0 is a status value. Writing it can switch the unit off.
      if (c.value === 0)
        return make(
          "/mode",
          { options: ["Comode_Off"] },
          (s) =>
            s.power && s.options.Comode === "Off" && s.options.Sleep === "0",
        );
      if (state.mode !== "Cool" && state.mode !== "Heat") unsupported();
      const ticks = String(c.value / 30);
      return make(
        "/mode",
        { options: ["Comode_Sleep", "Sleep_" + ticks] },
        (s) =>
          s.power && s.options.Comode === "Sleep" && s.options.Sleep === ticks,
      );
    }
    case "autoClean":
      return option("Autoclean", c.value ? "On" : "Off");
    case "beep":
      return option("Volume", c.value ? "100" : "Mute");
    case "preset":
      if (
        c.value !== "Off" &&
        ((state.mode !== "Cool" && state.mode !== "Heat") ||
          (c.value === "2Step" && state.mode !== "Cool"))
      )
        unsupported();
      return option("Comode", c.value);
  }
}
