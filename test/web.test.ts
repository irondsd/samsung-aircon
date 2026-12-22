import { test, expect } from "bun:test";
import { createApi } from "../src/api";
import { SamsungAC } from "../src/client";
import { Controller, programPatches, type KeyStore } from "../web/controller";
import { simulate } from "./simulator";

const KEY = "k".repeat(32);

function setup(options: { power?: boolean; key?: string } = {}) {
  const ac = simulate(options);
  const api = createApi(new SamsungAC(ac.request), options.key);
  let stored: string | null = null;
  const keys: KeyStore = { get: () => stored, set: (k) => void (stored = k) };
  const web = new Controller(
    keys,
    (path, init) => api(new Request("http://127.0.0.1:3000" + path, init)),
    { draft: 20, busy: 50 },
  );
  return { ac, api, web };
}
async function idle(web: Controller) {
  while (web.get().sending) await Bun.sleep(10);
}

test("repeated temperature taps send one command and show at once", async () => {
  const { ac, web } = setup();
  await web.refresh();
  for (const t of [24, 23, 22]) web.setTarget(t);
  expect(web.get()).toMatchObject({ sending: true, view: { targetC: 22 } });
  await idle(web);
  expect(ac.writes).toEqual([{ desired: 22 }]);
  expect(web.get().view?.targetC).toBe(22);
});

test("changes made during a write are queued, latest value wins", async () => {
  const { ac, web } = setup();
  await web.refresh();
  web.set({ direction: "Fix" });
  web.set({ fanSpeed: 1 });
  web.set({ fanSpeed: 2 });
  expect(web.get().view).toMatchObject({ direction: "Fix", fanSpeed: 2 });
  await idle(web);
  expect(ac.writes).toEqual([{ direction: "Fix" }, { speedLevel: 2 }]);
});

test("turning off drops changes that haven't been sent", async () => {
  const { ac, web } = setup();
  await web.refresh();
  web.set({ direction: "Fix" });
  web.set({ fanSpeed: 1 });
  web.setTarget(20);
  web.set({ power: false });
  await idle(web);
  expect(ac.writes).toEqual([
    { direction: "Fix" },
    { Operation: { power: "Off" } },
  ]);
});

test("a read that began before a change cannot undo it on screen", async () => {
  const { web } = setup();
  await web.refresh();
  const stale = web.refresh();
  web.set({ fanSpeed: 1 });
  await stale;
  expect(web.get().view?.fanSpeed).toBe(1);
  await idle(web);
});

test("Good Sleep starts from Off and never sends Sleep_0", async () => {
  expect(programPatches("Off", "Sleep", 60)).toEqual([{ sleepMinutes: 60 }]);
  expect(programPatches("Sleep", "Off")).toEqual([{ sleepMinutes: 0 }]);
  const { ac, web } = setup();
  await web.refresh();
  web.setProgram("Quiet");
  await idle(web);
  web.setProgram("Sleep", 120);
  expect(web.get()).toMatchObject({
    settling: true,
    view: { preset: "Sleep" },
  });
  await idle(web);
  expect(web.get().view).toMatchObject({ preset: "Sleep", sleepMinutes: 120 });
  web.setProgram("Comfort");
  await idle(web);
  expect(web.get().view).toMatchObject({ power: true, preset: "Comfort" });
  expect(ac.writes).toEqual([
    { options: ["Comode_Quiet"] },
    { options: ["Comode_Off"] },
    { options: ["Comode_Sleep", "Sleep_4"] },
    { options: ["Comode_Off"] },
    { options: ["Comode_Comfort"] },
  ]);
});

test("a failed change reverts, explains itself and recovers", async () => {
  const { ac, web } = setup();
  await web.refresh();
  ac.down = true;
  web.set({ fanSpeed: 1 });
  web.set({ direction: "Fix" });
  await idle(web);
  expect(web.get().error).toContain("didn't confirm");
  expect(web.get().view).toMatchObject({ fanSpeed: 3, direction: "All" });
  await web.refresh();
  expect(web.get().offline).toBe("Can't reach the AC");
  ac.down = false;
  await web.refresh();
  expect(web.get().offline).toBeUndefined();
  expect(ac.writes).toEqual([]);
});

test("reports a longer change made on another device", async () => {
  const { api, web } = setup();
  await web.refresh();
  const other = api(
    new Request("http://127.0.0.1:3000/api/state", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: '{"fanSpeed":1}',
    }),
  );
  await Bun.sleep(5);
  web.set({ direction: "Fix" });
  await Promise.all([other, idle(web)]);
  // 3 retries of 50 ms fall inside the other write, so this reports busy.
  expect(web.get().error).toContain("Another device");
});

test("locks without a key and unlocks with the right one", async () => {
  const { web } = setup({ key: KEY });
  await web.refresh();
  expect(web.get()).toMatchObject({ phase: "locked", error: undefined });
  await web.unlock("wrong");
  expect(web.get()).toMatchObject({ phase: "locked" });
  expect(web.get().error).toContain("wasn't accepted");
  await web.unlock(` ${KEY}\n`);
  expect(web.get()).toMatchObject({ phase: "ready", view: { power: true } });
});
