import type { ApiState, Program, Settings } from "./controller";

export const modes: Record<Settings["mode"], { label: string; doing: string }> =
  {
    Cool: { label: "Cool", doing: "Cooling" },
    Heat: { label: "Heat", doing: "Heating" },
    Dry: { label: "Dry", doing: "Drying" },
    Wind: { label: "Fan", doing: "Fan only" },
    Auto: { label: "Auto", doing: "Auto" },
  };
export const modeOrder = Object.keys(modes) as Settings["mode"][];

export const fanNames = ["Auto", "Low", "Medium", "High", "Turbo"];

export const swings: { value: Settings["direction"]; label: string }[] = [
  { value: "Fix", label: "Still" },
  { value: "Up_And_Low", label: "Up and down" },
  { value: "Left_And_Right", label: "Side to side" },
  { value: "All", label: "Both" },
];

export const programs: { value: Program; label: string; note: string }[] = [
  { value: "Off", label: "None", note: "Runs on the settings you choose." },
  {
    value: "Quiet",
    label: "Quiet",
    note: "Runs with less noise. The AC picks the fan speed.",
  },
  {
    value: "Speed",
    label: "Fast",
    note: "Full power. The AC picks temperature and fan speed.",
  },
  {
    value: "2Step",
    label: "2-Step",
    note: "Cools quickly to the target, then switches to drying.",
  },
  {
    value: "Comfort",
    label: "Comfort",
    note: "Gentle cooling or heating. The AC picks the fan speed.",
  },
  {
    value: "Smart",
    label: "Single User",
    note: "Uses less energy. Cooling goes no lower than 24°.",
  },
  {
    value: "Sleep",
    label: "Good Sleep",
    note: "Varies temperature and airflow as you fall asleep, sleep and wake.",
  },
];

export function programsFor(mode: string) {
  if (mode !== "Cool" && mode !== "Heat") return [];
  return programs.filter((p) => p.value !== "2Step" || mode === "Cool");
}

export const sleepSteps = [
  30, 60, 90, 120, 150, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720,
];

export function hours(minutes: number) {
  const h = minutes / 60;
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}

const modeLabel = (mode: string) =>
  modes[mode as Settings["mode"]]?.label ?? mode;

/** Who has taken over a control the AC has locked. */
export function lockedBy(s: ApiState, control: "target" | "fan" | "swing") {
  if (control === "target" && s.mode === "Wind")
    return "Fan mode has no target temperature.";
  if (s.preset && s.preset !== "Off" && ["Cool", "Heat"].includes(s.mode)) {
    const name = programs.find((p) => p.value === s.preset)?.label ?? s.preset;
    return `Set by ${name}.`;
  }
  return `Set by the AC in ${modeLabel(s.mode)} mode.`;
}

/** Every outdoor reading is stored raw and converted here, so calibrating this
 * corrects old ones too. For now it's the community's guess that the AC sends
 * whole degrees Fahrenheit. */
export const outdoorScale = (raw: number) => ((raw - 32) * 5) / 9;

export function outdoorC(raw: string | undefined) {
  if (!raw || !/^\d+$/.test(raw)) return null;
  return Math.round(outdoorScale(Number(raw)));
}
