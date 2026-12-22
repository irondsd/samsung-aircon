import index from "./web/index.html";
import { createApi } from "./src/api";

const hostname = Bun.env.AC_API_HOST ?? "127.0.0.1";
const port = Number(Bun.env.AC_API_PORT ?? 3000);
const key = Bun.env.AC_API_KEY;
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid AC_API_PORT");
if (
  (hostname !== "127.0.0.1" || key !== undefined) &&
  (!key || !/^[!-~]{32,}$/.test(key))
)
  throw new Error(
    "Set AC_API_KEY to at least 32 non-space ASCII characters for LAN access",
  );
const server = Bun.serve({
  hostname,
  port,
  // The page holds no secrets, so it loads without the key. Its API calls don't.
  routes: { "/": index },
  fetch: createApi(undefined, key),
  maxRequestBodySize: 4096,
  idleTimeout: 120,
  development: false,
});
console.log("AirCon listening at", server.url.href);
