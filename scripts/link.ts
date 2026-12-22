// Prints the address that unlocks the web interface on another device.
import { renderUnicodeCompact } from "uqr";

const host = Bun.env.AC_API_HOST ?? "127.0.0.1";
const port = Bun.env.AC_API_PORT ?? 3000;
const key = Bun.env.AC_API_KEY;
const url = `http://${host}:${port}/${key ? "#key=" + key : ""}`;
if (key) console.log(renderUnicodeCompact(url));
console.log(url);
if (key)
  console.log("\nAnyone with this link on your network can control the AC.");
