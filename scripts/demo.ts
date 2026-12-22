// The web interface on a simulated AC, for working on the page safely.
import index from "../web/index.html";
import { createApi } from "../src/api";
import { SamsungAC } from "../src/client";
import { History } from "../src/history";
import { simulate } from "../test/simulator";

const ac = new SamsungAC(simulate({ delay: 150 }).request);

// A month of made-up weather, with the AC on in the evening.
const history = new History();
const state = await ac.state();
for (let ago = 30 * 24 * 12; ago >= 0; ago--) {
  const at = new Date(Date.now() - ago * 300_000);
  const hour = at.getHours() + at.getMinutes() / 60;
  const sun = Math.cos(((hour - 15) / 12) * Math.PI);
  const spell = 3 * Math.sin(ago / 900) + Math.sin(ago / 210);
  const outdoor = 25 + 6 * sun + spell;
  const power = hour >= 18 && hour < 23;
  const warm = 26 + 1.6 * sun + spell / 2;
  // Falls towards the target once the AC starts, and recovers afterwards.
  const pull = power
    ? 1 - Math.exp(-(hour - 18) * 1.5)
    : hour >= 23
      ? Math.exp(-(hour - 23))
      : hour < 6
        ? Math.exp(-(hour + 1))
        : 0;
  history.record(
    {
      ...state,
      power,
      targetC: 24,
      fanSpeed: hour < 20 ? 3 : 1,
      roomC: Math.round(warm + (Math.min(24, warm) - warm) * pull),
      options: {
        ...state.options,
        OutdoorTemp: String(Math.round(outdoor * 1.8 + 32)),
      },
    },
    at,
  );
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.DEMO_PORT ?? 3100),
  routes: { "/": index },
  fetch: createApi(ac, [], history, "ARS"),
  development: { hmr: true },
});
console.log("Simulated AC at", server.url.href);
