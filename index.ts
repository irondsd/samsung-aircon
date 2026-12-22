import { SamsungAC } from "./src/client";
import { command } from "./src/commands";

export { SamsungAC };
export {
  connect,
  AcError,
  type Connection,
  type Transport,
} from "./src/transport";
export type { Command } from "./src/commands";
export type { State } from "./src/state";
export type { Usage } from "./src/usage";

if (import.meta.main) {
  const ac = new SamsungAC();
  const [action = "state", key, value, ...extra] = Bun.argv.slice(2);
  try {
    let result;
    if (action === "set" && value !== undefined && !extra.length) {
      const input = command.safeParse({
        set: key,
        value:
          value === "true" || value === "false"
            ? value === "true"
            : /^-?\d+$/.test(value)
              ? Number(value)
              : value,
      });
      if (!input.success)
        throw new Error("Invalid setting or value. See README.md.");
      result = await ac.set(input.data);
    } else if (
      !key &&
      (action === "state" || action === "inspect" || action === "usage")
    ) {
      result = await ac[action]();
    } else
      throw new Error(
        "Usage: bun index.ts [state|inspect|usage|set <setting> <value>]",
      );
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "AC request failed");
    process.exitCode = 1;
  }
}
