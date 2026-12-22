// The web interface on a simulated AC, for working on the page safely.
import index from "../web/index.html";
import { createApi } from "../src/api";
import { SamsungAC } from "../src/client";
import { simulate } from "../test/simulator";

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.DEMO_PORT ?? 3100),
  routes: { "/": index },
  // Ignores AC_API_KEY, since there is nothing real to protect.
  fetch: createApi(new SamsungAC(simulate({ delay: 150 }).request)),
  development: { hmr: true },
});
console.log("Simulated AC at", server.url.href);
