import { homedir } from "node:os";
import { join } from "node:path";
import { isIPv4 } from "node:net";

export type Transport = (path: string, body?: object) => Promise<string>;

export class AcError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface Connection {
  host?: string;
  directory?: string;
  /** Base64 SHA-256 hash of the appliance's public key. */
  publicKey?: string;
}

export function connect({
  host = Bun.env.AC_HOST,
  directory = Bun.env.AC_CREDENTIALS ||
    join(homedir(), ".config", "samsungaircon"),
  publicKey = Bun.env.AC_PUBLIC_KEY,
}: Connection = {}): Transport {
  if (!isIPv4(host ?? ""))
    throw new AcError("Set AC_HOST to the AC's IPv4 address");
  if (!publicKey || !/^[A-Za-z0-9+/]{43}=$/.test(publicKey))
    throw new AcError("Set AC_PUBLIC_KEY using `bun run fingerprint`");

  return async (path, body) => {
    const token = (await Bun.file(join(directory, "token")).text()).trim();
    if (!/^[\w.~+/-]+=*$/.test(token)) throw new AcError("Invalid token file");

    // This firmware requires TLS 1.0. Restrict compatibility settings to one
    // connection and require the known SPKI instead of trusting its private CA.
    const args = [
      "curl",
      "-q",
      "--silent",
      "--noproxy",
      "*",
      "--proto",
      "=https",
      "--connect-timeout",
      "3",
      "--max-time",
      "8",
      "--max-filesize",
      "2097152",
      "--tlsv1.0",
      "--tls-max",
      "1.0",
      "--ciphers",
      "DEFAULT:@SECLEVEL=0",
      "--insecure",
      "--pinnedpubkey",
      "sha256//" + publicKey,
      "--cert",
      join(directory, "client.pem"),
      "--header",
      "@-",
      "--header",
      "Content-Type: application/json",
      "--write-out",
      "%{http_code}",
    ];
    if (body) args.push("--request", "PUT", "--data-raw", JSON.stringify(body));
    else args.push("--retry", "1", "--retry-delay", "1", "--retry-connrefused");
    args.push(`https://${host}:8888${path}`);
    const proc = Bun.spawn(args, {
      stdin: new Blob([`Authorization: Bearer ${token}\n`]),
      stdout: "pipe",
      stderr: "ignore",
    });
    const [out, code] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    if (code) {
      const errors: Record<number, string> = {
        7: "Cannot connect",
        28: "Timed out",
        35: "TLS handshake failed",
        58: "Cannot load client.pem",
        63: "Response too large",
        90: "Appliance key mismatch",
      };
      throw new AcError(errors[code] ?? `curl failed (${code})`);
    }
    const status = Number(out.slice(-3));
    if (status < 200 || status >= 300 || !Number.isInteger(status))
      throw new AcError(
        status === 401 ? "Device token rejected" : `HTTP ${status} on ${path}`,
        status,
      );
    return out.slice(0, -3);
  };
}
