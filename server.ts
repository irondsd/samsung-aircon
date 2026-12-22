import index from "./web/index.html";
import { join } from "node:path";
import { createApi } from "./src/api";
import { SamsungAC } from "./src/client";
import { History, READING_EVERY } from "./src/history";

const port = Number(Bun.env.PORT ?? 4780);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid PORT");
const hosts = (Bun.env.AC_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((name) => name.trim().toLowerCase())
  .filter(Boolean);
const currency = Bun.env.AC_CURRENCY || "USD";
if (!/^[A-Z]{3}$/.test(currency))
  throw new Error("Set AC_CURRENCY to a three-letter code such as USD");

const ac = new SamsungAC();
const history = new History(join(Bun.env.AC_DATA || "data", "aircon.sqlite"));
// Copy the AC's log even if nobody opens the page. A missed run is fine, since
// the next one gets the same rows.
const keep = () =>
  ac.usage().then(
    (rows) => history.merge(rows),
    () => {},
  );
void keep();
setInterval(keep, 6 * 60 * 60 * 1000);

// Temperatures, for the charts and for calibrating the outdoor sensor. An
// unreachable AC leaves a gap.
const record = () =>
  ac.state().then(
    (state) => {
      if (state.connected) history.record(state);
    },
    () => {},
  );
void record();
setInterval(record, READING_EVERY * 1000);

const server = Bun.serve({
  hostname: Bun.env.HOST ?? "127.0.0.1",
  port,
  routes: { "/": index },
  fetch: createApi(ac, hosts, history, currency),
  maxRequestBodySize: 4096,
  idleTimeout: 120,
  development: false,
});
console.log("AirCon listening at", server.url.href);
