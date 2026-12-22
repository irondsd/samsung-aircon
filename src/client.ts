import { connect, AcError, type Transport } from "./transport";
import {
  type State,
  configuration,
  decode,
  information,
  parseState,
} from "./state";
import { plan, command, type Command } from "./commands";
import { parseUsage } from "./usage";

export class SamsungAC {
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly request: Transport = connect()) {}

  // Serialize whole operations, including read-back, on this one appliance.
  private enqueue<T>(fn: () => Promise<T>) {
    const result = this.pending.then(fn);
    this.pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private async read() {
    return parseState(await this.request("/devices"));
  }

  state() {
    return this.enqueue(() => this.read());
  }

  inspect() {
    return this.enqueue(async () => ({
      state: await this.read(),
      information: decode(
        await this.request("/devices/0/information"),
        information,
      ).Information,
      configuration: decode(
        await this.request("/devices/0/configuration"),
        configuration,
      ).Configuration,
    }));
  }

  usage() {
    return this.enqueue(async () => {
      if (!(await this.read()).capabilities.usageLog)
        throw new AcError("No usage log advertised");
      return parseUsage(await this.request("/files/usage.db"));
    });
  }

  set(input: Command) {
    return this.apply([input]);
  }

  // Hold the queue across the entire change. Mode and preset writes can
  // change which later settings the module accepts.
  apply(inputs: readonly Command[]) {
    return this.enqueue(async () => {
      const changes = inputs.map((input) => command.parse(input));
      let current = await this.read();
      const confirmed: Command["set"][] = [];
      const checks: Array<(state: State) => boolean> = [];
      try {
        for (const input of changes) {
          const change = plan(input, current);
          checks.push(change.matches);
          if (change.matches(current)) continue;
          await this.request(change.path, change.body);
          current = await this.confirm(change.matches);
          confirmed.push(input.set);
        }
        if (!checks.every((matches) => matches(current)))
          throw new AcError(
            "A later change affected an earlier setting. Read current state.",
          );
        return current;
      } catch (cause) {
        if (changes.length === 1) throw cause;
        throw new UpdateFailure(confirmed, cause);
      }
    });
  }

  private async confirm(matches: (s: State) => boolean) {
    // Never replay a write. The AC may acknowledge it before applying it.
    for (const delay of [300, 800, 1500]) {
      await Bun.sleep(delay);
      const after = await this.read();
      if (matches(after)) return after;
    }
    throw new AcError(
      "Setting not confirmed. Read current state before retrying.",
    );
  }
}

export class UpdateFailure extends Error {
  constructor(
    readonly confirmed: Command["set"][],
    cause: unknown,
  ) {
    super("Update interrupted", { cause });
  }
}
