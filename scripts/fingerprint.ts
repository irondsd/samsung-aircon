// Prints the AC_PUBLIC_KEY value for the AC at AC_HOST.
import { createHash, X509Certificate } from "node:crypto";
import { isIPv4 } from "node:net";

const host = Bun.argv[2] ?? Bun.env.AC_HOST ?? "";
if (!isIPv4(host)) {
  console.error("Usage: bun run fingerprint <AC IPv4 address>");
  process.exit(1);
}
const proc = Bun.spawn(
  [
    "openssl",
    "s_client",
    "-tls1",
    "-cipher",
    "DEFAULT:@SECLEVEL=0",
    "-connect",
    host + ":8888",
  ],
  { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 10_000 },
);
const pem = (await new Response(proc.stdout).text()).match(
  /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/,
)?.[0];
if (!pem) {
  console.error(`No certificate from ${host}:8888. Is this the AC's address?`);
  process.exit(1);
}
const cert = new X509Certificate(pem);
const spki = cert.publicKey.export({ type: "spki", format: "der" });
console.error(cert.subject.replaceAll("\n", ", "));
if (!cert.subject.includes("Samsung"))
  console.error("Warning: this doesn't look like a Samsung appliance.");
console.log(
  "AC_PUBLIC_KEY=" + createHash("sha256").update(spki).digest("base64"),
);
