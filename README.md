# Samsung AirCon

A local Bun client for the AR18KSWDAWKN with a Samsung SWL-CQ51 module.
It talks to the AC directly over HTTPS on port 8888. The CLI and REST server share the same protocol client.
See [device research and pairing](docs/samsung-wifi.md) and [live control results](docs/capabilities.md) and [additional research](docs/additional-capabilities.md).

## Web interface

`bun run start` serves the page at `/` next to the API. `bun run link` prints
the address and a QR code that unlock it on another device. Keep both private,
since the link contains the access key. `bun run demo` serves the same page on
a simulated AC at http://127.0.0.1:3100, which is the safe place to try changes.

Settings live in `.env.local`, which Git ignores:

```sh
AC_API_HOST=192.168.1.20   # this computer's LAN address
AC_API_KEY=...              # openssl rand -hex 32
```

The server runs as the user service `samsung-aircon`:

```sh
systemctl --user restart samsung-aircon   # after changing code or .env.local
systemctl --user enable samsung-aircon    # start at boot
journalctl --user -u samsung-aircon       # logs
```

- `web/controller.ts` holds all behaviour: polling every 10 seconds while the
  page is visible, queued changes, and reverting on failure.
- `web/app.tsx` and `web/labels.ts` render it. `web/unit.tsx` draws the AC.
- `test/simulator.ts` copies the side effects seen on the real unit.

The browser keeps the key in its local storage. To revoke every device, change
`AC_API_KEY` and restart. Traffic is plain HTTP, so use it on a trusted network.

## REST server

Run `bun run start` and open [live state](http://127.0.0.1:3000/api/state) or
[OpenAPI](http://127.0.0.1:3000/openapi.json) on this computer. Without
`.env.local` the listener is loopback only. See [REST API usage](docs/rest-api.md) for PATCH
requests, authentication, LAN access and error handling.

## CLI on the paired computer

```sh
bun install
bun index.ts state
bun index.ts inspect
bun index.ts usage
```

- `state` reads the controls, readings, options, alarms and advertised limits.
- `inspect` also reads model, version information and configuration.
- `usage` decodes the AC's base64 SQLite log in memory and prints the raw counters.
  It downloads the complete log. Keep it out of frequent state polling.

This machine already has the required files in `~/.config/samsungaircon/`.
Keep the directory private (0700) and the following files owner-only (0600).

- `token` contains the device's bearer token, issued during physical pairing.
- `client.pem` is the combined client identity used by
  [Climate IP](https://github.com/atxbyea/samsungrac/tree/c066fde47a9ef27a39c59b7ab468d3143d5f8039/custom_components/climate_ip).

The transport uses system curl with OpenSSL (tested with curl 8.14.1).
TLS 1.0 compatibility applies only to the AC subprocess. A pinned SHA-256 public
key authenticates the connection in place of normal CA and hostname checks.
The token travels via stdin. A key mismatch stops the request. Check the device
identity independently before changing the pin. Never put credentials in browser code.

## Library

```ts
import { SamsungAC } from "./index";

const ac = new SamsungAC();
const { roomC, targetC, capabilities } = await ac.state();
console.log({ roomC, targetC, capabilities });

// This would change the setting and return the read-back state.
// await ac.set({ set: "targetC", value: 24 });
```

Share one instance in the future API process. It queues requests, checks each
setting against a fresh snapshot, skips unchanged settings and polls for confirmation.
A timed-out write can still take effect. Read state again before trying another write.
GETs can retry once on temporary failures. PUTs are never retried automatically.
For a different address or credential directory use
`new SamsungAC(connect({ host, directory, publicKey }))` with `connect` imported from
the same module. The key is the base64 SHA-256 digest of the server's DER SPKI.

## Controls

`bun index.ts set <setting> <value>` sends a real command. Values are case sensitive.
The list below describes client encodings. The [verification record](docs/capabilities.md)
tracks which settings are known to work on this particular AC.

| Setting | Input |
| --- | --- |
| power | true, false |
| targetC | whole °C within capabilities.targetRangeC |
| mode | Cool, Dry, Wind (fan only), Auto, Heat |
| fanSpeed | 0 Auto, 1 Low, 2 Medium, 3 High, 4 Turbo, subject to capabilities.fanLevels |
| direction | Fix, Up_And_Low, Left_And_Right, All |
| preset | Off, Quiet, Speed, 2Step, Comfort, Smart |
| sleepMinutes | 0 cancels, 30–180 in 30-minute steps, then 240–720 in 60-minute steps |
| autoClean | true, false |
| beep | true, false, blocked when Volume is NotSupported |

Use `capabilities.availableModes` for the mode selector. It includes Heat on
this AC even though the firmware omits it from `advertisedModes`. A null
`targetRangeC` or empty `fanLevels` disables the corresponding control.
Re-read these fields after changes. Fast is `Speed`, and Single User is `Smart`.

Good Sleep shares the preset slot. Start from Off in Cool or Heat.
`bun index.ts set sleepMinutes 120` requests two hours.
`bun index.ts set sleepMinutes 0` cancels using `Comode_Off` alone.
The half-hour conversion follows related Samsung implementations. This AC
confirmed timer values and cancellation in Cool. Elapsed time was not measured.

Power on separately before changing other settings. The client does not auto-start
the AC or reset alarms. Changes may beep or affect other settings.

## Development

```sh
bun check
bun test
```

Tests use simulated responses and a synthetic SQLite file. They never contact the AC.
