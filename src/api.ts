import { isIP } from "node:net";
import { z } from "zod";
import { SamsungAC, UpdateFailure } from "./client";
import { settings, command, SettingConflict, type Command } from "./commands";
import { History } from "./history";
import { AcError } from "./transport";
import type { State } from "./state";

const patch = settings.extend({ targetC: z.int().min(16).max(30) }).partial();
const order = [
  "power",
  "mode",
  "preset",
  "sleepMinutes",
  "targetC",
  "fanSpeed",
  "direction",
  "autoClean",
  "beep",
] as const satisfies readonly Command["set"][];

const price = z.strictObject({
  since: z.iso.date().describe("Local day this price starts on"),
  perKwh: z.number().positive().max(1e6),
});

function parsePatch(data: unknown): Command[] {
  const result = patch.safeParse(data);
  if (!result.success) throw new HttpError(422, "Invalid setting or value");
  const p = result.data;
  const keys = order.filter((key) => Object.hasOwn(p, key));
  if (!keys.length || (p.power === false && keys.length > 1))
    throw new HttpError(422, "Supply settings or power off by itself");
  if (p.preset !== undefined && p.sleepMinutes !== undefined)
    throw new HttpError(422, "Sleep and presets share one control");
  if (
    (p.mode === "Wind" && p.targetC !== undefined) ||
    (p.mode === "Dry" && p.targetC !== undefined && p.targetC < 18) ||
    (p.mode === "Wind" && p.fanSpeed === 0) ||
    ((p.mode === "Dry" || p.mode === "Auto") && p.fanSpeed !== undefined) ||
    (p.preset === "Speed" && p.targetC !== undefined) ||
    (p.mode === "Cool" &&
      p.preset === "Smart" &&
      p.targetC !== undefined &&
      p.targetC < 24) ||
    (p.fanSpeed !== undefined &&
      (["Quiet", "Speed", "Comfort"].includes(p.preset ?? "") ||
        (p.sleepMinutes ?? 0) > 0)) ||
    (p.mode !== undefined &&
      !["Cool", "Heat"].includes(p.mode) &&
      ((p.preset !== undefined && p.preset !== "Off") ||
        (p.sleepMinutes ?? 0) > 0)) ||
    (p.mode === "Heat" && p.preset === "2Step")
  )
    throw new HttpError(422, "Incompatible settings");
  return keys.map((set) => command.parse({ set, value: p[set] }));
}

function present(s: State) {
  const o = s.options;
  return {
    ...s,
    preset: o.Comode ?? null,
    sleepMinutes: /^\d+$/.test(o.Sleep ?? "") ? Number(o.Sleep) * 30 : null,
    autoClean:
      o.Autoclean === "On" ? true : o.Autoclean === "Off" ? false : null,
    beep: o.Volume === "100" ? true : o.Volume === "Mute" ? false : null,
  };
}
export type ApiState = ReturnType<typeof present>;

const endpoints = {
  "/api/health": "Server liveness without contacting the AC",
  "/api/state": "Current settings, room temperature and controls",
  "/api/capabilities": "Current limits and modes",
  "/api/device": "Model, versions and region",
  "/api/diagnostics": "Reported alarms and diagnostic status",
  "/api/climate":
    "Room and raw outdoor temperatures, and when the AC ran, over 31 days",
  "/api/energy": "Usage log kept by this server, and electricity prices",
};

function openapi() {
  const responses = {
    "200": { description: "Success" },
    default: { description: "JSON error" },
  };
  return {
    openapi: "3.1.0",
    info: { title: "Samsung AirCon", version: "1.0.0" },
    paths: {
      "/api/energy/price": {
        put: {
          summary: "Set the price per kWh from a day onwards",
          requestBody: {
            required: true,
            content: { "application/json": { schema: z.toJSONSchema(price) } },
          },
          responses,
        },
      },
      ...Object.fromEntries(
        Object.entries(endpoints).map(([path, summary]) => [
          path,
          {
            get: { summary, responses },
            ...(path === "/api/state"
              ? {
                  patch: {
                    summary:
                      "Apply settings in order and return confirmed state",
                    description:
                      "Power off alone. Sleep and preset are exclusive. Changes are not atomic.",
                    requestBody: {
                      required: true,
                      content: {
                        "application/json": {
                          schema: {
                            ...z.toJSONSchema(patch),
                            minProperties: 1,
                          },
                          example: { power: true, mode: "Cool", targetC: 25 },
                        },
                      },
                    },
                    responses,
                  },
                }
              : {}),
          },
        ]),
      ),
    },
  };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function body(req: Request): Promise<unknown> {
  const type = req.headers.get("content-type")?.split(";")[0];
  if (type?.trim().toLowerCase() !== "application/json")
    throw new HttpError(415, "Expected application/json");
  return req.json().catch(() => {
    throw new HttpError(400, "Malformed JSON");
  });
}

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function failure(error: unknown) {
  const confirmed = error instanceof UpdateFailure ? error.confirmed : [];
  const cause = error instanceof UpdateFailure ? error.cause : error;
  if (cause instanceof HttpError)
    return json({ error: cause.message }, cause.status);
  if (cause instanceof SettingConflict)
    return json({ error: cause.message, confirmed }, 409);
  if (cause instanceof AcError)
    return json(
      { error: cause.message, confirmed },
      cause.message === "Timed out" ? 504 : 502,
    );
  return json({ error: "AC service unavailable", confirmed }, 503);
}

/** The API is open to the network, so other websites must be kept out. A page
 * cannot fake its Origin, and a hostile domain pointed at this server (DNS
 * rebinding) shows up as a name that isn't on the list. */
function trusted(req: Request, url: URL, hosts: readonly string[]) {
  const name = url.hostname.replace(/^\[|\]$/g, "");
  if (!isIP(name) && name !== "localhost" && !hosts.includes(name))
    return false;
  const origin = req.headers.get("origin");
  // Compare hosts only, since a proxy may add HTTPS in front.
  return !origin || (URL.canParse(origin) && new URL(origin).host === url.host);
}

/** `hosts` are the names, besides IP addresses, that this server answers to. */
export function createApi(
  ac = new SamsungAC(),
  hosts: readonly string[] = [],
  history = new History(),
  currency = "USD",
) {
  const spec = openapi();
  let reading: Promise<State> | undefined;
  function read() {
    if (!reading) {
      const pending = ac.state().finally(() => {
        if (reading === pending) reading = undefined;
      });
      reading = pending;
    }
    return reading;
  }
  const energy = () => ({
    rows: history.rows(),
    prices: history.prices(),
    currency,
  });
  let writing = false;
  return async (req: Request): Promise<Response> => {
    try {
      const url = new URL(req.url);
      if (!trusted(req, url, hosts))
        return json({ error: "Forbidden origin or host" }, 403);
      const path = url.pathname;
      if (
        !Object.hasOwn(endpoints, path) &&
        path !== "/openapi.json" &&
        path !== "/api/energy/price"
      )
        return json({ error: "Not found" }, 404);
      if (req.method === "PUT" && path === "/api/energy/price") {
        const result = price.safeParse(await body(req));
        if (!result.success) throw new HttpError(422, "Invalid price or date");
        history.setPrice(result.data);
        return json(energy());
      }
      if (req.method === "PATCH" && path === "/api/state") {
        const data = await body(req);
        const changes = parsePatch(data);
        if (writing)
          return json({ error: "Another update is in progress" }, 409);
        writing = true;
        reading = undefined;
        try {
          return json(present(await ac.apply(changes)));
        } finally {
          writing = false;
        }
      }
      if (req.method !== "GET" || path === "/api/energy/price")
        return json({ error: "Method not allowed" }, 405, {
          Allow:
            path === "/api/state"
              ? "GET, PATCH"
              : path === "/api/energy/price"
                ? "PUT"
                : "GET",
        });
      switch (path) {
        case "/openapi.json":
          return json(spec);
        case "/api/health":
          return json({ ok: true });
        case "/api/state":
          return json(present(await read()));
        case "/api/capabilities":
          return json((await read()).capabilities);
        case "/api/device": {
          const { information, configuration } = await ac.inspect();
          return json({ information, configuration });
        }
        case "/api/diagnostics": {
          const s = await read();
          return json({
            observedAt: s.observedAt,
            alarms: s.alarms ?? null,
            diagnosis: s.diagnosis ?? null,
          });
        }
        case "/api/climate": {
          const ago = (days: number) =>
            new Date(Date.now() - days * 86_400_000);
          return json({
            since: history.climateSince(),
            quarters: history.climate(ago(1.1), 900),
            hours: history.climate(ago(31), 3600),
            runs: history.runs(ago(31)),
          });
        }
        case "/api/energy":
          try {
            history.merge(await ac.usage());
          } catch (error) {
            // Our copy still answers when the AC can't.
            if (!history.rows().length) throw error;
          }
          return json(energy());
        default:
          return json({ error: "Not found" }, 404);
      }
    } catch (error) {
      return failure(error);
    }
  };
}
