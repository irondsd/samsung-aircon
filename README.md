# Samsung AirCon

Control an older Samsung Wi-Fi air conditioner from your browser, on your own
network. No Samsung account, app or cloud.

Samsung's current app no longer works with these units, but their Wi-Fi module
still answers a local API. This project pairs with it and serves a web page and
a small REST API.

<img src="docs/screenshot.png" width="300" alt="The web page: cooling to 25 degrees, with mode, fan speed, swing and program controls" />

## Will it work with mine?

| | Tested on |
| --- | --- |
| Air conditioner | Samsung **AR18KSWDAWKN** (manual DB68-05648A, which also covers AR12KSWDAWK) |
| Wi-Fi module | Samsung **SWL-CQ51** |
| Reports itself as | `TP6X_RAC_15K` |
| Setup network | `DIRECT-SAMSUNGAIRCON`, password `1111122222` |

That is the only unit it has been tested on. Others with the same setup network
probably speak the same protocol. Once yours is on a network you can reach, check
that port 8888 is open:

```sh
nc -zv <AC address> 8888
```

If 8888 is closed and 2878 is open, you have an older generation. Try
[samsung_ac_dplug](https://github.com/porech/samsung_ac_dplug) instead.

## What you can control

- Power, target temperature, and Cool, Heat, Dry, Fan and Auto modes
- Fan speed and swing
- Quiet, Fast, 2-Step, Comfort, Single User and Good Sleep
- Auto-clean and the beep

It also shows room temperature, alarms such as the filter reminder, estimated outdoor
temperature, charts of room and outdoor temperature, and charts of energy use by week,
month and year. Enter your electricity
price to see them as costs. The AC only logs usage once it is on a network, so the
charts start from that day. The remote keeps working,
and its changes appear on the page within about 10 seconds.

## Setup

You need a computer with Wi-Fi, [Bun](https://bun.sh), Docker, Python 3.11 or
newer, OpenSSL, the remote, and about 15 minutes. Setup happens on the AC's own
network, which has no internet, so download everything first.

### 1. Download

```sh
git clone https://github.com/irondsd/samsung-aircon
cd samsung-aircon
bun install
cp .env.example .env

mkdir -p -m 700 ~/.config/samsungaircon
curl -fL -o ~/.config/samsungaircon/client.pem \
  https://raw.githubusercontent.com/atxbyea/samsungrac/c066fde47a9ef27a39c59b7ab468d3143d5f8039/custom_components/climate_ip/ac14k_m.pem
chmod 600 ~/.config/samsungaircon/client.pem

git clone https://github.com/HomeOps/HASS-Samsung-Dongle-Local ../pairing
git -C ../pairing checkout 84f473a1443788ecf7569a372eaa3ffebed977f5
```

`client.pem` is a certificate Samsung shipped in its apps. Every AC of this kind
expects it, so it proves nothing about you. The token from step 3 is the secret.

### 2. Join the AC's network

Hold **Timer** on the remote for 4 seconds, until the AC beeps. Connect the
computer to `DIRECT-SAMSUNGAIRCON` with password `1111122222`. The AC is at
`192.168.2.1`. The network switches itself off after a while, so hold Timer again
if it disappears.

Read the AC's key fingerprint:

```sh
bun run fingerprint 192.168.2.1
```

In `.env`, set `AC_HOST=192.168.2.1` and paste in the `AC_PUBLIC_KEY` line.

### 3. Pair

Turn the AC **off** with the remote, but leave it plugged in. Allow incoming
connections on port 8889, since the AC connects back to deliver the token. Then run:

```sh
python3 ../pairing/tools/get_token.py --host 192.168.2.1 \
  --cert ~/.config/samsungaircon/client.pem
```

Within about 30 seconds, turn the AC **on** with the remote. Save the token it
prints, then check that it works:

```sh
(umask 077; cat > ~/.config/samsungaircon/token)   # paste, Enter, Ctrl+D
bun index.ts state
```

### 4. Move the AC to your Wi-Fi

The AC needs a 2.4 GHz network.

```sh
bun run wifi
```

Pick your network and enter its password. The AC then leaves its setup network and
joins yours. Reconnect the computer, find the AC in your router, reserve its
address, and set that address as `AC_HOST` in `.env`. The token stays valid.

### 5. Start it

In `.env`, set `AC_BIND` to this computer's address on your network, and
`AC_CURRENCY` to your currency. Then:

```sh
docker compose up -d
```

Open `http://<this computer>:4780`.

```sh
docker compose stop        # stop, and stay stopped after a reboot
docker compose start       # start again
docker compose up -d --build   # after an update
docker compose logs -f
```

Usage history, prices and temperature readings are kept in `data/aircon.sqlite`. Back it up to keep them.

### Optional: a name instead of an address

[deploy/Caddyfile](deploy/Caddyfile) serves the page at `http://ac.home` through
[Caddy](https://caddyserver.com). Point that name at this computer in your
router's DNS, and list it in `AC_ALLOWED_HOSTS`.

## Security

**There is no login.** Anyone on your network can control the AC. Don't forward the
port or publish the page to the internet. Other websites can't reach it through your
browser, because the server rejects unknown host names and origins.

The AC itself only supports TLS 1.0. The server checks its key fingerprint on every
request, and never sends the token to the browser.

## API

```sh
curl http://<this computer>:4780/api/state
curl -X PATCH http://<this computer>:4780/api/state \
  -H 'Content-Type: application/json' \
  -d '{"power":true,"mode":"Cool","targetC":24}'
```

See the [REST API guide](docs/rest-api.md), or `/openapi.json` on a running server.
There is a command line too:

```sh
bun index.ts state
bun index.ts set targetC 24
```

| Setting | Values |
| --- | --- |
| power | true, false |
| mode | Cool, Heat, Dry, Wind (fan only), Auto |
| targetC | Whole °C within `capabilities.targetRangeC` |
| fanSpeed | 0 Auto, 1 Low, 2 Medium, 3 High, 4 Turbo, limited to `capabilities.fanLevels` |
| direction | Fix, Up_And_Low, Left_And_Right, All |
| preset | Off, Quiet, Speed (Fast), 2Step, Comfort, Smart (Single User) |
| sleepMinutes | 0 cancels, 30 to 180 in steps of 30, 240 to 720 in steps of 60 |
| autoClean, beep | true, false |

## Development

```sh
bun run demo   # the page on a simulated AC, at http://127.0.0.1:3100
bun test       # never contacts a real AC
bun check
```

- `src/` is the protocol client and REST API.
- `web/` is the page. `web/controller.ts` holds its behaviour.
- `test/simulator.ts` copies side effects observed on the real unit.

What we learned about the hardware:
[protocol and pairing](docs/samsung-wifi.md),
[tested controls](docs/capabilities.md),
[sensors, energy and filter](docs/additional-capabilities.md).
**Never send `Sleep_0`.** It can switch the AC off.

## Credits

Built on work by
[Climate IP](https://github.com/atxbyea/samsungrac),
[HASS-Samsung-Dongle-Local](https://github.com/HomeOps/HASS-Samsung-Dongle-Local),
[samsung-aircon-8888-get-token](https://github.com/hmmferreira/samsung-aircon-8888-get-token),
[homebridge-samsung-rac](https://github.com/Dean151/homebridge-samsung-rac) and
[LocalThings](https://github.com/mbillow/localthings).

[MIT licensed](LICENSE). Not affiliated with Samsung.
