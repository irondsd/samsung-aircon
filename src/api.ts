import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SamsungAC, UpdateFailure } from "./client";
import { settings, command, SettingConflict, type Command } from "./commands";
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
  "/api/energy": "Raw usage log without inferred units",
};

function openapi(secured: boolean) {
  const responses = {
    "200": { description: "Success" },
    default: { description: "JSON error" },
  };
  return {
    openapi: "3.1.0",
    info: { title: "Samsung AirCon", version: "1.0.0" },
    ...(secured
      ? {
          security: [{ bearer: [] }],
          components: {
            securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
          },
        }
      : {}),
    paths: Object.fromEntries(
      Object.entries(endpoints).map(([path, summary]) => [
        path,
        {
          get: { summary, responses },
          ...(path === "/api/state"
            ? {
                patch: {
                  summary: "Apply settings in order and return confirmed state",
                  description:
                    "Power off alone. Sleep and preset are exclusive. Changes are not atomic.",
                  requestBody: {
                    required: true,
                    content: {
                      "application/json": {
                        schema: { ...z.toJSONSchema(patch), minProperties: 1 },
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

export function createApi(ac = new SamsungAC(), key?: string) {
  const spec = openapi(!!key);
  const auth = key ? Buffer.from("Bearer " + key) : null;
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
  let writing = false;
  return async (req: Request): Promise<Response> => {
    try {
      const url = new URL(req.url);
      const origin = req.headers.get("origin");
      if (
        (origin && origin !== url.origin) ||
        (!auth && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
      )
        return json({ error: "Forbidden origin or host" }, 403);
      if (auth) {
        const supplied = Buffer.from(req.headers.get("authorization") ?? "");
        if (supplied.length !== auth.length || !timingSafeEqual(auth, supplied))
          return json({ error: "API key required" }, 401, {
            "WWW-Authenticate": "Bearer",
          });
      }
      const path = url.pathname;
      if (!Object.hasOwn(endpoints, path) && path !== "/openapi.json")
        return json({ error: "Not found" }, 404);
      if (req.method === "PATCH" && path === "/api/state") {
        if (
          req.headers
            .get("content-type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== "application/json"
        )
          return json({ error: "Expected application/json" }, 415);
        const data = await req.json().catch(() => {
          throw new HttpError(400, "Malformed JSON");
        });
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
      if (req.method !== "GET")
        return json({ error: "Method not allowed" }, 405, {
          Allow: path === "/api/state" ? "GET, PATCH" : "GET",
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
        case "/api/energy":
          return json({ rows: await ac.usage() });
        default:
          return json({ error: "Not found" }, 404);
      }
    } catch (error) {
      return failure(error);
    }
  };
}
