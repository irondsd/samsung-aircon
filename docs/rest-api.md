# Local REST API

The server listens on port 4780, in Docker or with `bun run start`. It uses the
paired credentials in `~/.config/samsungaircon/` and connects to the AC at
`AC_HOST`. Clients never see those credentials. Stopping the server leaves the AC
as it is.

## Resources

| Method and path | Result |
| --- | --- |
| GET /api/health | Server liveness only, even if the AC is unreachable |
| GET /api/state | Fresh settings, sensors, alarms, raw options and current capabilities |
| PATCH /api/state | Apply one or more settings and return the verified state |
| GET /api/capabilities | Current ranges, available and advertised modes, resource list |
| GET /api/device | Model, versions and region |
| GET /api/diagnostics | Alarm list and diagnostic status, without starting a diagnostic cycle |
| GET /api/energy | Usage log in `rows`, plus `prices` and `currency`. Avoid frequent requests because each downloads a database |
| GET /api/climate | `hours` averages over 31 days, `quarters` 15-minute averages over the last day, and `runs`, when the AC was on and how. `outdoor` values are raw |
| PUT /api/energy/price | Set the price per kWh from a day onwards, such as `{"since":"2026-12-22","perKwh":120.5}` |
| GET /openapi.json | OpenAPI 3.1 operations and PATCH request schema |

```sh
curl -sS http://127.0.0.1:4780/api/state
```

The state includes `observedAt` in UTC, `power`, `mode`, `roomC`, `targetC`,
`fanSpeed`, `direction`, `preset`, `sleepMinutes`, `autoClean` and `beep`.
Missing or unsupported option values can be null. The raw Samsung values
remain in `options` and `rawOptions`. Poll state to pick up physical remote
changes. Simultaneous state, diagnostics and capability requests share one
in-flight state read. Later requests read the appliance again.

## Usage history

The server copies the AC's log into `aircon.sqlite` at startup, every 6 hours and on
each `/api/energy` request. If the AC can't be reached, the response uses that copy.
Rows hold running totals, in what appear to be tenths of a kWh and of an hour, so
usage is the difference between two rows. `date` is `YYYYMMDDHH` in UTC.

A price applies until the next one starts. Days before the first price use the first.

## Temperature readings

Every 5 minutes the server stores one row in the `reading` table of `aircon.sqlite`.
The AC keeps no temperature history itself. A gap means the AC or server was
unreachable.

| Column | Meaning |
| --- | --- |
| at | Unix seconds |
| room, target | °C |
| outdoorRaw | `OutdoorTemp` exactly as sent, with no conversion |
| power | 1 when on |
| mode, fan, preset | The AC's own values |

The page converts `outdoorRaw` in one function, `outdoorScale` in `web/labels.ts`.
Calibrating it there corrects old readings too.

## Change settings

Use the [client setting names and values](../README.md#api) as JSON keys
and values. Use JSON booleans and numbers. The following example **turns on
the AC** if needed and sets cooling to 25 °C.

```sh
curl -sS -X PATCH http://127.0.0.1:4780/api/state \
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
| 403 | Disallowed host or browser origin |
| 404, 405 | Unknown path or unsupported method |
| 409 | Another update is running or a setting conflicts with current device state |
| 502, 503, 504 | Appliance error, service unavailable or timeout |

## Network settings

The API has no login, so anyone who can reach the port can control the AC. Keep it
on a trusted network and never expose it to the internet.

| Variable | Purpose |
| --- | --- |
| AC_HOST, AC_PUBLIC_KEY | The AC's address and pinned key fingerprint |
| AC_ALLOWED_HOSTS | Comma-separated names the server answers to. IP addresses and localhost always work |
| AC_CREDENTIALS | Folder with `client.pem` and `token` |
| AC_CURRENCY | Three-letter code for electricity costs, USD by default |
| AC_DATA | Without Docker. Folder for `aircon.sqlite`, `./data` by default |
| AC_BIND | Docker only. Host address that publishes port 4780, 127.0.0.1 by default |
| HOST, PORT | Without Docker. Listen address and port, 127.0.0.1:4780 by default |

Requests with an unknown host name, or from another site's page, get 403. That
blocks cross-site requests and DNS rebinding. The server does not enable CORS.
