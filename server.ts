import index from "./web/index.html";
import { createApi } from "./src/api";

const port = Number(Bun.env.PORT ?? 4780);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid PORT");
const hosts = (Bun.env.AC_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((name) => name.trim().toLowerCase())
  .filter(Boolean);
const server = Bun.serve({
  hostname: Bun.env.HOST ?? "127.0.0.1",
  port,
  routes: { "/": index },
  fetch: createApi(undefined, hosts),
  maxRequestBodySize: 4096,
  idleTimeout: 120,
  development: false,
});
console.log("AirCon listening at", server.url.href);
