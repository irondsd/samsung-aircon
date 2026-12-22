# AR18KSWDAWKN capability record

Observed over the home LAN on 22 December 2026. The indoor unit identifies as
`TP6X_RAC_15K`, device 0, sensor 0. The same paired token worked before and
after the module briefly stopped answering. The reported software changed
from `01704A151216` to `01704A210121` while firmware stayed at `060105`.
No update was requested by the client. The reason for the change is unknown.

## What the client can read

GET /devices returns a complete working snapshot. The table records separate
GETs under /devices/0/ that were also checked directly. The client only needs
the aggregate for routine polling. Inspect adds information and configuration.

| Resource | Observed on this AC | Interpretation for the browser |
| --- | --- | --- |
| operation | On | Boolean power, separate from mode |
| mode | Cool, advertised Cool/Dry/Wind/Auto | Wind means fan only. Heat was verified separately |
| temperatures | 25–26 °C room, 25 °C desired, bounds 16–30 °C | Read the current bounds with every snapshot |
| wind | speedLevel 3, maxSpeedLevel 4, direction All | Exact motor direction and level names need physical verification |
| alarms | FilterAlarm, trigger timestamp changes between reads | Show the raw reminder. Do not count each timestamp as a new alarm |
| diagnosis | Ready initially, subsequently absent and HTTP 404 | Hide when absent. No diagnostic cycle started |
| energyconsumption | saveLocation /files/usage.db | Separate download, no live watts reported |
| configuration | region 000 | No HVAC scheduling data here |
| information | Samsung Electronics, Room_Air_Conditioner | Model and two separate version fields |

GET /files/usage.db returns base64 SQLite. The first row in power_usage_table
was date 2026122212, power_usage 23566, running_time 45190. Date resembles
YYYYMMDDHH. Counter scale, time zone, reset behavior and whether the values
are cumulative still need confirmation. Do not sum these rows or label them
as kWh or hours yet.

## Options and control evidence

The client keeps the original option strings and separates names from values.
Use names, since order can vary. The table below records the settings verified through live writes.

- Comode_Off, Sleep_0 and Autoclean_Off describe the current settings. They do
  not enumerate all allowed presets. Sleep timing and interaction with presets
  are unverified. No standalone on/off schedule resource was advertised.
- Volume changed from 100 to NotSupported and back to 100. Recheck before any
  beep command. The client rejects a missing or explicitly unsupported option.
- WarmCapa_60 and CoolCapa_50 are present. [LocalThings' heating check](https://github.com/mbillow/localthings/blob/da8f18655d3902e1c0c2b4d06a778661384d2098/custom_components/localthings/registry/capabilities/airconditioner.py#L353-L364)
  documents a TP6X mode-list omission. The client allows an explicit Heat
  request on this board with positive WarmCapa but preserves the advertised list.
- OutdoorTemp_86, FilterTime_10000, FilterAlarmTime_500, FilterCleanAlarm_0,
  OptionCode_54456, Function_15, UsagesDB_254 and UpdateAllow are retained as
  raw data. No assumptions about units, bit flags or filter condition are required.
- [Climate IP's command mappings](https://github.com/atxbyea/samsungrac/blob/c066fde47a9ef27a39c59b7ab468d3143d5f8039/custom_components/climate_ip/samsungrac.yaml)
  inform the typed commands. The request paths, payloads, validation and
  read-back logic are covered offline. Unsupported modes and out-of-range
  settings can also be rejected by the unit depending on its current mode.

## Live controls verified on 22 December 2026

The first round sent 14 PUTs while the AC was on in Cool mode. Each test started
from the same baseline. Separate GET /devices reads confirmed every change and
restoration. Paths are relative to /devices/0.

| Setting | PUT path and field | Verified values in order |
| --- | --- | --- |
| Fan | /wind speedLevel | 3 → 2 → 3 |
| Setpoint | /temperatures/0 desired | 25 → 24 → 25 °C |
| Swing | /wind direction | All → Fix → All → Up_And_Low → All → Left_And_Right → All |
| Quiet | /mode options | Comode_Off → Comode_Quiet → Comode_Off |
| Auto-clean | /mode options | Autoclean_Off → Autoclean_On → Autoclean_Off |

Each options write used a single-element array. Quiet left the reported fan
level at 3 and direction at All. Sleep remained 0. No other monitored control
changed. These checks confirm protocol state only. They do not measure noise
or physical louver movement. The AC stayed on, so no cleaning cycle was tested.

## Second live round, 22 December 2026

| Control | Confirmed by the device | Side effects and limits |
| --- | --- | --- |
| Beep | Volume_100 → Volume_Mute → Volume_100 | Read-back verified. Sound was not measured |
| Fan | 3 → 0 → 1 → 4 → 3 | Together with the first round, all five levels worked in Cool |
| Fast | Comode_Speed → Comode_Off | Fan read 0, then returned to 3 |
| Comfort | Comode_Comfort → Comode_Off | Fan still read 3 |
| 2-Step | Comode_2Step → Comode_Off | Fan read 0, then returned to 3 |
| Single User | Comode_Smart → Comode_Off | Minimum changed from 16 to 24 °C, then returned to 16 |
| Mode | Cool → Auto → Dry → Wind → Heat → Cool | Auto and Dry reported fan 0. Wind changed to 1, which persisted through Heat and Cool. Restored fan 3 separately |
| Good Sleep | Comode_Sleep with Sleep_4, then Sleep_2 | See cancellation details below |

Heat was selectable via the regular mode command even though it was absent
from supportedModes. The short test verified mode selection only. There was
no measurement of heating output or compressor operation.

Reported bounds were 18–30 °C in Dry and 16–30 °C in Auto, Cool and Heat.
Wind also reported 16–30 °C even though the manual disables temperature in
fan-only mode. These were read directly in each mode without moving the
setpoint to the extremes. The client combines reported limits with the manual
(pp. 15 and 20–23) in targetRangeC and fanLevels. The original advertised
bounds and mode list remain available.

### Sleep cancellation

The initial cancellation combined Comode_Off with Sleep_0. The unit first
reported Comode_Sleep with Sleep_0 and then went into standby around the
follow-up Comode_Off request. It stayed reachable and restarted with the
normal power command after three minutes. A second test activated Sleep_4,
then sent **only Comode_Off**. The AC stayed on and returned to Comode_Off
with Sleep_0. Never echo the zero token back to the unit.

The client converts sleepMinutes using half-hour ticks as described in
[additional research](additional-capabilities.md). The activation and timer
read-backs were tested, not elapsed duration or automatic expiry.

### Dedicated power test

PUT /devices/0 with Operation.power Off put the AC into standby. Local
authenticated reads worked during the three-minute wait. Operation.power On
restarted the unit with the same token. Final reads confirmed Cool, 25 °C,
fan 3, swing All, preset Off, Sleep 0, Volume 100 and auto-clean Off.
No mains power was disconnected.
