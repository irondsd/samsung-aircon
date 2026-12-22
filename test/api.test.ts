import { test, expect } from "bun:test";
import { createApi } from "../src/api";
import { SamsungAC, AcError } from "../index";
import { snapshot } from "./fixture";

function request(path = "/api/state", init: RequestInit = {}) {
  return new Request("http://127.0.0.1:3000" + path, init);
}
function patch(body: unknown) {
  return request("/api/state", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("schema rejects malformed, unknown or conflicting fields before any AC request", async () => {
  let calls = 0;
  const api = createApi(
    new SamsungAC(async () => {
      calls++;
      return snapshot();
    }),
  );
  for (const input of [
    {},
    null,
    [],
    { power: false, fanSpeed: 3 },
    { power: true, targetC: 31 },
    { sleepMinutes: 15 },
    { mode: "Wind", targetC: 25 },
    { mode: "Dry", fanSpeed: 2 },
    { preset: "Speed", targetC: 23 },
    { sleepMinutes: 60, preset: "Off" },
    { beep: "true" },
    { power: true, token: "bad" },
  ])
    expect((await api(patch(input))).status).toBe(422);
  expect(
    (await api(request("/api/state", { method: "PATCH", body: "bad" }))).status,
  ).toBe(415);
  expect(
    (
      await api(
        request("/api/state", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: "bad",
        }),
      )
    ).status,
  ).toBe(400);
  expect(calls).toBe(0);
});

test("concurrent state reads share one fetch, later reads refresh", async () => {
  let calls = 0;
  const api = createApi(
    new SamsungAC(async () => {
      calls++;
      return snapshot();
    }),
  );
  const [s, c, d] = await Promise.all(
    ["state", "capabilities", "diagnostics"].map((name) =>
      api(request("/api/" + name)),
    ),
  );
  expect(calls).toBe(1);
  expect(await s!.json()).toMatchObject({
    targetC: 25,
    beep: null,
    preset: "Off",
    autoClean: false,
  });
  expect(await c!.json()).toMatchObject({ fanLevels: [0, 1, 2, 3, 4] });
  expect(await d!.json()).toMatchObject({ diagnosis: null });
  await api(request());
  expect(calls).toBe(2);
});

test("standby prevents implicit power on, duplicate off skips write", async () => {
  const api = createApi(
    new SamsungAC(async (_, body) => {
      if (body) throw Error("Unexpected write");
      return snapshot().replace('"On"', '"Off"');
    }),
  );
  expect((await api(patch({ targetC: 24 }))).status).toBe(409);
  expect((await api(patch({ power: false }))).status).toBe(200);
});

test("batch powers on before setpoint and verifies both writes", async () => {
  let on = false,
    target = 25;
  const writes: string[] = [];
  const api = createApi(
    new SamsungAC(async (path, body) => {
      if (body) {
        writes.push(path);
        if ("Operation" in body) on = true;
        if ("desired" in body) target = Number(body.desired);
        return "";
      }
      return on ? snapshot(target) : snapshot(target).replace('"On"', '"Off"');
    }),
  );
  const pending = api(patch({ targetC: 23, power: true }));
  await Bun.sleep(10);
  expect((await api(patch({ power: false }))).status).toBe(409);
  const result = await pending;
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ targetC: 23, power: true });
  expect(writes).toEqual(["/devices/0", "/devices/0/temperatures/0"]);
});

test("timeouts report earlier confirmed changes and never repeat a write", async () => {
  let writes = 0;
  const api = createApi(
    new SamsungAC(async (_, body) => {
      if (body && ++writes === 2) throw new AcError("Timed out");
      return snapshot(writes ? 24 : 25);
    }),
  );
  const response = await api(patch({ fanSpeed: 2, targetC: 24 }));
  expect(response.status).toBe(504);
  expect(await response.json()).toMatchObject({ confirmed: ["targetC"] });
  expect(writes).toBe(2);
});

test("origin, host, methods and redacted failures", async () => {
  const ac = new SamsungAC(async () => {
    throw Error("private details");
  });
  const api = createApi(ac, ["ac.home"]);
  expect(
    (await api(new Request("http://outside.example/api/state"))).status,
  ).toBe(403);
  expect(
    (
      await api(
        request("/api/state", {
          headers: { origin: "https://outside.example" },
        }),
      )
    ).status,
  ).toBe(403);
  const health = (url: string, origin?: string) =>
    api(
      new Request(url + "/api/health", { headers: origin ? { origin } : {} }),
    ).then((r) => r.status);
  expect(await health("http://ac.home", "http://ac.home")).toBe(200);
  expect(await health("http://ac.home", "https://ac.home")).toBe(200);
  expect(await health("http://192.168.1.20:4780")).toBe(200);
  expect(await health("http://ac.home", "null")).toBe(403);
  expect(await health("http://ac.home", "http://ac.home.evil.example")).toBe(
    403,
  );
  expect((await api(request("/api/missing"))).status).toBe(404);
  expect((await api(request("/api/state", { method: "POST" }))).status).toBe(
    405,
  );
  const response = await api(request());
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private details");
  expect(await (await api(request("/openapi.json"))).json()).toMatchObject({
    openapi: "3.1.0",
  });
});
