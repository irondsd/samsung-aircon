import { createRoot } from "react-dom/client";
import { App } from "./app";
import { Controller } from "./controller";

createRoot(document.getElementById("root")!).render(
  <App controller={new Controller()} />,
);
