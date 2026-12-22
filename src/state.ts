import { z } from "zod";
import { AcError } from "./transport";

const text = z.string();
const number = z.number();
const list = z.array(text);
const device = z.object({
  id: z.literal("0"),
  type: z.literal("Air_Conditioner"),
  description: text,
  connected: z.boolean(),
  resources: list,
  Operation: z.object({ power: z.enum(["On", "Off"]) }),
  Mode: z.object({
    modes: list.nonempty(),
    supportedModes: list,
    options: list,
  }),
  Temperatures: z.array(
    z.object({
      id: text,
      current: number,
      desired: number,
      minimum: number,
      maximum: number,
      unit: z.literal("Celsius"),
    }),
  ),
  Wind: z.object({
    direction: text,
    speedLevel: number,
    maxSpeedLevel: number,
  }),
  Alarms: z
    .array(
      z.object({ code: text, alarmType: text, triggeredTime: text.optional() }),
    )
    .optional(),
  Diagnosis: z.object({ diagnosisStart: text }).optional(),
  EnergyConsumption: z.object({ saveLocation: text }).optional(),
});

export function decode<T>(raw: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new AcError("Unexpected Samsung response");
  }
}

export const information = z.object({
  Information: z.object({
    modelID: text,
    manufacturer: text,
    deviceSubType: text,
    Versions: z.array(z.object({ type: text, number: text })),
  }),
});
export const configuration = z.object({
  Configuration: z.object({ region: text }),
});

export function parseState(raw: string) {
  const {
    Devices: [d],
  } = decode(raw, z.object({ Devices: z.tuple([device]) }));
  const t = d.Temperatures.find((t) => t.id === "0");
  if (!t || t.minimum > t.maximum)
    throw new AcError("Missing or invalid temperature sensor");
  const options = Object.fromEntries(
    d.Mode.options.map((entry) => {
      const split = entry.indexOf("_");
      return split < 0
        ? [entry, ""]
        : [entry.slice(0, split), entry.slice(split + 1)];
    }),
  ) as Record<string, string>;
  const mode = d.Mode.modes[0]!;
  const preset = options.Comode;
  // Verified on our TP6X_RAC_15K despite Heat being omitted from supportedModes.
  const availableModes = [...d.Mode.supportedModes];
  if (
    d.description === "TP6X_RAC_15K" &&
    Number(options.WarmCapa) > 0 &&
    !availableModes.includes("Heat")
  )
    availableModes.push("Heat");
  // Samsung DB68-05648A-02ES pp. 15 and 20–23. Report the device's raw
  // limits separately since a locked setting may still have numeric bounds.
  const adjustable = d.connected && d.Operation.power === "On";
  const targetEnabled = adjustable && mode !== "Wind" && preset !== "Speed";
  const minimum =
    mode === "Dry" ? 18 : mode === "Cool" && preset === "Smart" ? 24 : 16;
  const fanEnabled =
    adjustable &&
    !["Dry", "Auto"].includes(mode) &&
    !["Speed", "Comfort", "Quiet", "Sleep"].includes(preset ?? "");
  const fanLevels = fanEnabled
    ? [0, 1, 2, 3, 4].filter(
        (level) =>
          level <= d.Wind.maxSpeedLevel && !(mode === "Wind" && level === 0),
      )
    : [];
  return {
    observedAt: new Date().toISOString(),
    model: d.description,
    connected: d.connected,
    power: d.Operation.power === "On",
    mode,
    roomC: t.current,
    targetC: t.desired,
    fanSpeed: d.Wind.speedLevel,
    direction: d.Wind.direction,
    options,
    rawOptions: d.Mode.options,
    alarms: d.Alarms,
    diagnosis: d.Diagnosis?.diagnosisStart,
    capabilities: {
      targetRangeC: targetEnabled
        ? { min: Math.max(t.minimum, minimum), max: Math.min(t.maximum, 30) }
        : null,
      fanLevels,
      resources: d.resources,
      advertisedModes: d.Mode.supportedModes,
      availableModes,
      minC: t.minimum,
      maxC: t.maximum,
      maxFanSpeed: d.Wind.maxSpeedLevel,
      usageLog: d.EnergyConsumption?.saveLocation === "/files/usage.db",
    },
  };
}
export type State = ReturnType<typeof parseState>;
