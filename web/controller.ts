import type { ApiState } from "../src/api";
import type { settings } from "../src/commands";
import type { z } from "zod";

export type { ApiState };
export type Settings = z.infer<typeof settings>;
export type Patch = Partial<Settings>;
export type Program = Settings["preset"] | "Sleep";
export type Usage = { date: number; power_usage: number; running_time: number };

/** One user action. Its patches go out in order, one request each. */
type Change = { patches: Patch[]; shows: Partial<ApiState> };

export type Snapshot = {
  phase: "loading" | "locked" | "ready";
  /** Confirmed state with unsent and unconfirmed changes laid over it. */
  view?: ApiState;
  sending: boolean;
  /** A pending change will alter which other controls the AC accepts. */
  settling: boolean;
  /** Why the latest read failed. Cleared by the next good one. */
  offline?: string;
  /** Why a change failed. Stays until dismissed or the next change. */
  error?: string;
};

export type KeyStore = { get(): string | null; set(key: string): void };

const UNLOCK = "The server needs its access key";
const SERVER_DOWN = "The AirCon server isn't responding";

class Failure extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The commands needed to change program. Sleep must start from Off, and is
 * only ever left through sleepMinutes 0. */
export function programPatches(
  from: string | null,
  to: Program,
  minutes = 480,
): Patch[] {
  if (to === "Sleep")
    return from === "Off" || from === "Sleep"
      ? [{ sleepMinutes: minutes }]
      : [{ preset: "Off" }, { sleepMinutes: minutes }];
  if (from !== "Sleep") return [{ preset: to }];
  return to === "Off"
    ? [{ sleepMinutes: 0 }]
    : [{ sleepMinutes: 0 }, { preset: to }];
}

export class Controller {
  private state?: ApiState;
  private queue: Change[] = [];
  private active?: Change;
  private draft?: { targetC: number; timer: ReturnType<typeof setTimeout> };
  private reading?: Promise<void>;
  private epoch = 0;
  private listeners = new Set<() => void>();
  private snapshot: Snapshot = {
    phase: "loading",
    sending: false,
    settling: false,
  };

  constructor(
    private readonly keys: KeyStore,
    private readonly request: (
      path: string,
      init: RequestInit,
    ) => Promise<Response> = (path, init) => fetch(path, init),
    private readonly delays = { draft: 600, busy: 1500 },
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = () => this.snapshot;

  private publish(change: Partial<Snapshot> = {}) {
    const pending = [...(this.active ? [this.active] : []), ...this.queue];
    this.snapshot = {
      ...this.snapshot,
      ...change,
      view: this.state && {
        ...Object.assign({}, this.state, ...pending.map((c) => c.shows)),
        ...(this.draft ? { targetC: this.draft.targetC } : {}),
      },
      sending: pending.length > 0 || !!this.draft,
      settling: pending.some((c) =>
        ["power", "mode", "preset"].some((key) => key in c.shows),
      ),
    };
    for (const listener of this.listeners) listener();
  }

  private async call<T>(path: string, patch?: Patch): Promise<T> {
    const key = this.keys.get();
    let response: Response;
    try {
      response = await this.request(path, {
        method: patch ? "PATCH" : "GET",
        headers: {
          ...(key ? { Authorization: "Bearer " + key } : {}),
          ...(patch ? { "Content-Type": "application/json" } : {}),
        },
        body: patch && JSON.stringify(patch),
        signal: AbortSignal.timeout(patch ? 90_000 : 45_000),
      });
    } catch {
      throw new Failure(SERVER_DOWN);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body) return body as T;
    throw new Failure(String(body?.error ?? "Unknown error"), response.status);
  }

  /** Read the AC. Skipped while a change is going out, since that answers
   * with fresher state. */
  refresh = (): Promise<void> => {
    if (this.active || this.queue.length) return Promise.resolve();
    return (this.reading ??= this.read().finally(() => {
      this.reading = undefined;
    }));
  };

  private async read() {
    const epoch = this.epoch;
    try {
      const state = await this.call<ApiState>("/api/state");
      // A change started after this read, so its answer is already stale.
      if (epoch !== this.epoch) return;
      this.state = state;
      this.publish({ phase: "ready", offline: undefined });
    } catch (error) {
      if (epoch === this.epoch) this.readFailed(error as Failure);
    }
  }

  private readFailed(error: Failure) {
    if (error.status === 401)
      this.publish({
        phase: "locked",
        error: this.keys.get() ? "That key wasn't accepted" : undefined,
      });
    else
      this.publish({
        offline: error.status ? "Can't reach the AC" : error.message,
      });
  }

  unlock(key: string) {
    this.keys.set(key.trim());
    this.publish({ phase: "loading", error: undefined });
    return this.refresh();
  }

  usage = async () => (await this.call<{ rows: Usage[] }>("/api/energy")).rows;
  device = () =>
    this.call<{
      information: {
        modelID: string;
        Versions: { type: string; number: string }[];
      };
    }>("/api/device");

  dismiss = () => this.publish({ error: undefined });

  /** Repeated taps settle before a single command goes out. */
  setTarget(targetC: number) {
    clearTimeout(this.draft?.timer);
    this.draft = {
      targetC,
      timer: setTimeout(() => this.flush(), this.delays.draft),
    };
    this.publish({ error: undefined });
  }

  private flush() {
    if (!this.draft) return;
    const { targetC, timer } = this.draft;
    clearTimeout(timer);
    this.draft = undefined;
    this.push({ patches: [{ targetC }], shows: { targetC } });
  }

  set(patch: Patch) {
    if (patch.power === false) {
      // Off wins over anything still waiting.
      clearTimeout(this.draft?.timer);
      this.draft = undefined;
      this.queue = [];
    } else this.flush();
    this.push({ patches: [patch], shows: patch });
  }

  setProgram(to: Program, minutes?: number) {
    const from = this.snapshot.view?.preset ?? null;
    this.flush();
    this.push({
      patches: programPatches(from, to, minutes),
      shows: {
        preset: to,
        sleepMinutes: to === "Sleep" ? (minutes ?? 480) : 0,
      },
    });
  }

  private push(change: Change) {
    const keys = Object.keys(change.shows).join();
    // The latest value for a setting replaces one that hasn't been sent.
    this.queue = this.queue.filter((c) => Object.keys(c.shows).join() !== keys);
    this.queue.push(change);
    this.epoch++;
    this.publish({ error: undefined });
    if (!this.active) void this.drain();
  }

  private async drain() {
    while ((this.active = this.queue.shift())) {
      try {
        for (const patch of this.active.patches)
          this.state = await this.send(patch);
        this.active = undefined;
        this.publish({ offline: undefined });
      } catch (error) {
        const failure = error as Failure;
        clearTimeout(this.draft?.timer);
        this.draft = this.active = undefined;
        this.queue = [];
        this.epoch++;
        if (failure.status === 401) return this.readFailed(failure);
        this.publish({ error: explain(failure) });
        // The change may have landed anyway. Show what the AC says now, even
        // if an older read is still finishing.
        await this.reading;
        return this.refresh();
      }
    }
  }

  private async send(patch: Patch) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.call<ApiState>("/api/state", patch);
      } catch (error) {
        // Rejected before reaching the AC, so repeating it is safe.
        const busy =
          (error as Failure).message === "Another update is in progress";
        if (!busy || attempt === 3) throw error;
        await new Promise((done) => setTimeout(done, this.delays.busy));
      }
    }
  }
}

function explain({ message, status }: Failure) {
  if (message === "Another update is in progress")
    return "Another device is changing the AC. Try again in a moment.";
  if (status === 409 || status === 422)
    return "The AC doesn't allow that with its current settings.";
  if (!status) return `${SERVER_DOWN}. The change may not have gone through.`;
  return "The AC didn't confirm that change. Check the settings before trying again.";
}
