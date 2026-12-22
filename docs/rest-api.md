# Local REST API

Run `bun run start` in the project directory. The Bun process listens on
`http://127.0.0.1:3000` by default. It uses the paired account's files in
`~/.config/samsungaircon/` and connects to the AC at `AC_HOST`. No other
process needs the AC credentials. Stopping the server leaves the AC as it is.

## Resources

| Method and path | Result |
| --- | --- |
| GET /api/health | Server liveness only, even if the AC is unreachable |
| GET /api/state | Fresh settings, sensors, alarms, raw options and current capabilities |
| PATCH /api/state | Apply one or more settings and return the verified state |
| GET /api/capabilities | Current ranges, available and advertised modes, resource list |
| GET /api/device | Model, versions and region |
| GET /api/diagnostics | Alarm list and diagnostic status, without starting a diagnostic cycle |
| GET /api/energy | Raw usage log in `rows`. Avoid frequent requests because each downloads a database |
| GET /openapi.json | OpenAPI 3.1 operations and PATCH request schema |

```sh
curl -sS http://127.0.0.1:3000/api/state
```

The state includes `observedAt` in UTC, `power`, `mode`, `roomC`, `targetC`,
`fanSpeed`, `direction`, `preset`, `sleepMinutes`, `autoClean` and `beep`.
Missing or unsupported option values can be null. The raw Samsung values
remain in `options` and `rawOptions`. Poll state to pick up physical remote
changes. Simultaneous state, diagnostics and capability requests share one
in-flight state read. Later requests read the appliance again.

## Change settings

Use the [client setting names and values](../README.md#controls) as JSON keys
and values. Use JSON booleans and numbers. The following example **turns on
the AC** if needed and sets cooling to 25 °C.

```sh
curl -sS -X PATCH http://127.0.0.1:3000/api/state \
  -H 'Content-Type: application/json' \
  -d '{"power":true,"mode":"Cool","targetC":25,"fanSpeed":3}'
```

To switch off, send only `{"power":false}`. Without explicit power-on, the
server rejects control changes in standby. Sleep and presets share one
control. Choose one per request. Use `{"sleepMinutes":0}` to cancel Good Sleep.

The server validates the entire JSON body before contacting the AC. It then
checks device-dependent limits against fresh state. Fields are applied in this
order regardless of JSON key order.

1. Power, then mode
2. Preset or sleep duration
3. Target temperature, fan level and swing direction
4. Auto-clean and beep

An update holds the device queue until complete. Unchanged fields skip writes.
Every write requires a matching read-back. A later setting can affect earlier
fields, so the server checks the final state too. Updates are **not atomic**.
On error, `confirmed` lists writes confirmed before the failure. An unconfirmed
write may have taken effect. Fetch state before retrying. No automatic rollback
or automatic PUT retry occurs.

| HTTP status | Meaning |
| --- | --- |
| 400, 413, 415, 422 | Malformed JSON, body over 4096 bytes, wrong media type or invalid settings |
| 401, 403 | Missing or incorrect API key, or disallowed host or browser origin |
| 404, 405 | Unknown path or unsupported method |
| 409 | Another update is running or a setting conflicts with current device state |
| 502, 503, 504 | Appliance error, service unavailable or timeout |

## Network settings

The default listener is for local programs. Any local process can control the AC.
Set `AC_API_KEY` to require authentication even on loopback. For optional LAN
access, set `AC_API_HOST` to this computer's LAN address, not the AC's address.
`AC_API_PORT` defaults to 3000. A non-default bind requires a separate random key
of at least 32 printable non-space ASCII characters. Store it in a private
ignored `.env.local` or supply it through the process environment. Never reuse
the Samsung device token.

```sh
export AC_API_KEY="$(openssl rand -hex 32)"
AC_API_HOST=192.168.1.20 bun run start
```

Authenticated clients send `Authorization: Bearer <API key>` on every request.
The example generates a new key at each launch. Plain HTTP exposes the key
to anyone able to observe that traffic. Use a trusted network or terminate TLS
at a reverse proxy. Do not expose the server directly to the internet. The
server does not enable cross-origin requests. The web interface at `/` is
served from the same origin. The page itself loads without a key, and every API
call it makes needs one.
