# Additional capabilities: research findings

Researched 22 December 2026 for AR18KSWDAWKN / `TP6X_RAC_15K`. No live requests
were made for this document. Local evidence is an earlier captured snapshot and
`usage.db`. Live control results are in [capabilities.md](capabilities.md).

Confidence labels: **confirmed** means seen on this unit or stated in its manual,
**likely** means measured on related Samsung hardware and consistent with our
data, **unknown** means no usable evidence was found.

## Do not send `Sleep_0`

The [homebridge-samsung-rac README][hb] says `Sleep_0` switches its tested
TP6X_RAC units **off**, and that cancelling Good Sleep should use `Comode_Off`.
Subsequent [15K tests](capabilities.md#sleep-cancellation) also observed standby
during cancellation with a zero token. Using only `Comode_Off` cleared the
timer and left the unit running.

## Summary

| Area | Finding | Confidence | Suggested use |
| --- | --- | --- | --- |
| `power_usage` | Lifetime counter, 0.1 kWh | Likely | Label as estimated until calibrated |
| `running_time` | Lifetime counter, 0.1 h | Likely, weaker | Same |
| `OutdoorTemp_86` | About 30 or 31 °C, encoding disputed | Likely | Show as approximate |
| `FilterTime_10000` | 1000.0 h since reset, may be capped | Likely | Show "1000+ h" |
| `FilterAlarmTime_500` | Reminder threshold, 500 h | Likely | Show |
| Filter reset | `FilterCleanAlarm_Clear` | Confirmed live | Send only after cleaning |
| On/off timers | On the remote, not in the API snapshot | Confirmed absent from snapshot | Schedule in our app |
| Good Sleep | `Sleep_N`, N half-hours, with `Comode_Sleep` | Timer values verified, scaling likely | Use sleepMinutes |
| Display light | On the remote, no `Light_` token here | Confirmed absent from snapshot | Do not expose |
| Diagnosis | Only `diagnosisStart: Ready` seen | Purpose unknown | Do not trigger |
| `OptionCode_54456` | 16-bit feature map, partly decoded | Partial | Keep raw |
| `Function_15` | No meaning found | Unknown | Keep raw |

## Energy database

The captured file is base64 SQLite, 3072 bytes decoded, with one row:

```text
power_usage_table(date, power_usage, running_time)
2026122212, 23566, 45190
```

[LocalThings issue #1085][i1085] documents the same schema on a TP6X dishwasher:
one row per active hour, `date` as local `YYYYMMDDHH`, and `power_usage` as a
lifetime counter in 0.1 kWh. There the counter's growth over the log, divided by
ten, matched the appliance's own `EnergyKW` value.

Applied here, this gives **2356.6 kWh**. Reading `running_time` as 0.1 h gives
**4519.0 h**, an average of about 521 W, which is plausible for this inverter.
Wh for energy, or minutes for runtime, gives about 31 W or 3.1 kW, neither
plausible as a lifetime average. This is a consistency check, not calibration.

Seen later the same day on this unit:

- **`date` is UTC.** The row for hour 13 existed when it was 10:43 at UTC-3.
- The log started on the day the module first joined a network. The earlier lifetime
  use appears only in the running totals.
- A second row, 2026122213, read 23568 and 45195. That is 0.2 kWh and 0.5 h more,
  after roughly half an hour of running, which fits both scales.
- An hour's row did not change once written, so usage late in an hour can be counted
  in the next row. Daily totals are more reliable than hourly ones.

Limitations:

- LocalThings deliberately enables this scale [only for dishwashers][transport].
  Its [ARTIK051 AC notes][usage] record plain Wh in a different, binary format,
  so Samsung's scale does vary by family.
- Reset behavior and how long the AC keeps the log are unknown.
- Values are cumulative. Subtract readings; never sum rows.

To calibrate: record both counters, run the AC for several hours, then compare
the change with a meter and the clock. The manual (page 25) offers a second check:
the remote's Usage function shows kWh since power-on, from 0.1 to 99, and resets
when the unit is switched off.

`UsagesDB_254` is undocumented. It also appears on 16K/17K-type captures, so it is
not a reading specific to this unit. LocalThings mentions a `UsagesDB_reset`
command that destroys the history. Never send it.

## Outdoor temperature

Public sources disagree on the encoding, and both fit this one reading:

| Rule | 86 becomes | Evidence |
| --- | --- | --- |
| Fahrenheit | 30.0 °C | [homebridge-samsung-rac][hb], port 8888: raw 71 at a real 21 °C |
| raw − 55 | 31 °C | [LocalThings][ac]: 48 h against a weather feed, r = 0.92. [DPLUG issue #30][d30]: raw 52 at about −3 °C |

The rules nearly agree in warm weather, and the 71 reading (21.7 against 16 °C)
favors Fahrenheit on port 8888. The −3 °C case is strong evidence for the offset,
but on the older port 2878 protocol. A cold day would settle it: at a real 5 °C,
expect raw 41 for Fahrenheit or 60 for the offset.

The server records the raw value every 5 minutes with the AC's state, to settle this
against real weather data. Direct sun heats the outdoor unit on the tested
installation, so nights and overcast days should count most.

The homebridge project also warns that some units drift toward room temperature
when the compressor stops. Prefer readings taken while the AC is running.

## Filter counters and maintenance

- `FilterTime` counts **up** in 0.1 h since the last reset. LocalThings matched raw
  1710 to "171 hours" in Samsung's app ([investigation][filter]).
- `FilterAlarmTime` is in whole hours: 180, 300, 500 or 700. The two adjacent
  tokens therefore use different units.
- Our unit reads 1000.0 h against a 500 h threshold, which explains the active
  `FilterAlarm`. An [unrelated capture][climate] also holds exactly 10000, so this
  is probably a ceiling and the true time may be longer.
- `FilterCleanAlarm_0` appears both here with an active alarm and on a 17K with
  `FilterAlarm_OFF`, so it is not the alarm state. Use the Alarms resource.

**Reset, verified on this unit.** After the filter had been cleaned,
`PUT /devices/0/mode` with `{"options":["FilterCleanAlarm_Clear"]}` was sent once
while the AC was in standby. Between 2 and 7 seconds later `FilterTime` went from
10000 to 0 and the alarm changed to `FilterAlarm_OFF`. The AC stayed in standby and
no other option changed. The first read-back, 1.5 s after the write, still showed
the old values. A reset cannot be undone, so send it only after cleaning. The remote
offers the same: Settings, Filter Reset, SET (manual page 26).

The manual recommends cleaning the filter every two weeks (page 28), far more often
than the 500 h reminder.

## Timers and scheduling

The remote supports On and Off timers of 0.5 to 24 h (manual pages 17 and 18), but
the snapshot has no timer resource, option or remaining time. Nothing found shows
port 8888 reading or setting them. Remote timers may be invisible to our client,
and could change power unexpectedly.

For schedules, run them in this project's Bun server with ordinary power, mode
and temperature writes. They only work while that host and the network are up.

**Good Sleep** is the only unit-side countdown found. The manual (page 19) gives
0.5 to 12 h, default 8 h, in Cool or Heat. `Sleep_N` counts half-hours. Homebridge
[confirmed starting it][hb] on a 17K in Cool, for 1 or 2 h only, using three writes:
`Sleep_N`, `Comode_Sleep`, `Sleep_N`. Nobody there watched a full cycle end. It also
changes temperature and airflow, so it is not a plain off timer.

## Display light

The manual (page 25) confirms the remote can turn the display off while the AC is
running. This unit publishes no `Light_On` or `Light_Off` token. Boards that do use
**inverted** names: LocalThings found `Light_Off` means the panel is lit. A blind
write here is a guess, and an accepted response would not prove an effect.
Beep control is separate and uses the `Volume` token.

## Diagnostics

- `diagnosisStart: Ready` suggests a trigger, but no accepted value, result format
  or effect was found for an AC. The resource later returned 404 on this unit.
- Smart Install (manual pages 54 and 55) is an installer test that takes 7 to 13
  minutes, started from the remote in standby. No link to the Diagnosis resource
  was found.
- Faults appear as indoor display codes or LED patterns (page 55). How they map to
  the `Alarms` resource is undocumented. Show unknown alarm codes unchanged.

## OptionCode 54456

LocalThings, following Samsung's app, reads this as 16 bits with index 0 as the
**most significant** bit ([decoder][ac], [rules][presets]):

```text
54456 = 0xD4B8 = 1101 0100 1011 1000
set indices: 0, 1, 3, 5, 8, 10, 11, 12
```

| Index | Value | Published meaning |
| --- | --- | --- |
| 2 | 0 | d'light Cool not offered |
| 3, 11 | 1, 1 | Used by the app to gate Single User |
| 10 | 1 | Quiet offered |
| 12 | 1 | Fast Turbo and Comfort also offered in Heat |
| 0, 1, 5, 8 | 1 | Unknown |

Quiet works live on this unit, and the manual documents Quiet, Fast and Single
User, which agrees with the map. Index 12 is a further hint of heating support.

These rules were confirmed on an ARTIK051 18K, not TP6X. LocalThings applies them
only when `ExtendOptionCode` is also present, and this unit lacks it. Use the map
as a hint, never to enable or block a control.

## Function 15

No definition was found in the manual, the local projects or web searches. The
same value appears on a TP6X_RAC_17K and in the Climate IP sample, despite their
different option codes. Binary `1111` could be four flags, but that is speculation.

## Suggested next steps

1. Show filter hours, threshold and approximate outdoor temperature, read-only.
2. Log `usage.db` counters and calibrate them before labelling kWh as exact.
3. Build scheduling in the server.
4. Leave Diagnosis, `UsagesDB_reset`, `Sleep_0` and `Light_` writes out.

## Sources and limits

Samsung manual DB68-05648A-02ES, supplied in this project. No official Samsung
documentation for the port 8888 fields was found, so protocol meanings come from
community reverse engineering. LocalThings code was read at commit `da8f186`,
homebridge-samsung-rac at `ea3e17d`. General web searches added nothing on
`usage.db` for air conditioners.

[hb]: https://github.com/Dean151/homebridge-samsung-rac/blob/ea3e17df711bcfedb19f81161790eb0567b5c8ae/README.md
[i1085]: https://github.com/mbillow/localthings/issues/1085
[transport]: https://github.com/mbillow/localthings/blob/da8f18655d3902e1c0c2b4d06a778661384d2098/custom_components/localthings/legacy_http_transport.py#L175-L179
[usage]: https://github.com/mbillow/localthings/blob/da8f18655d3902e1c0c2b4d06a778661384d2098/docs/investigations/file-transfer-usage-db.md
[ac]: https://github.com/mbillow/localthings/blob/da8f18655d3902e1c0c2b4d06a778661384d2098/custom_components/localthings/registry/capabilities/airconditioner.py
[presets]: https://github.com/mbillow/localthings/blob/da8f18655d3902e1c0c2b4d06a778661384d2098/custom_components/localthings/climate.py#L336-L427
[filter]: https://github.com/mbillow/localthings/blob/da8f18655d3902e1c0c2b4d06a778661384d2098/docs/investigations/ac-filter-reset.md
[climate]: https://github.com/atxbyea/samsungrac/blob/c066fde47a9ef27a39c59b7ab468d3143d5f8039/custom_components/climate_ip/connection_request.py#L220-L239
[d30]: https://github.com/porech/samsung_ac_dplug/issues/30
