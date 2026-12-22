import { createRoot } from "react-dom/client";
import { App } from "./app";
import { Controller } from "./controller";

const NAME = "aircon-key";

// `bun run link` puts the key after #, which browsers never send anywhere.
const shared = new URLSearchParams(location.hash.slice(1)).get("key");
if (shared) {
  localStorage.setItem(NAME, shared);
  history.replaceState(null, "", location.pathname);
}

const controller = new Controller({
  get: () => localStorage.getItem(NAME),
  set: (key) => localStorage.setItem(NAME, key),
});
createRoot(document.getElementById("root")!).render(
  <App controller={controller} />,
);
