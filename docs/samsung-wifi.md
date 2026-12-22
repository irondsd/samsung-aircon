# Samsung AR18KSWDAWKN local control research

Research snapshot, 22 December 2026. The setup network confirmed the HTTPS branch below. The first milestone is a repeatable local state read with the Samsung cloud unavailable. Establish which protocol the unit speaks before choosing a Bun implementation.

## Evidence for this unit

- Owner reports an indoor unit marked AR18KSWDAWKN with a Samsung SWL-CQ51 and setup SSID `DIRECT-SAMSUNGAIRCON`. The setup password is Samsung's published default, 1111122222. It is separate from the device token, which must stay out of source control.
- The Spanish user manual is Samsung DB68-05648A-02ES (not included here). PDF page 59 explicitly lists **AR18KSWDAWK** and AR12KSWDAWK. This covers the base model. The final N suffix is absent. Page 11 locates the Wi-Fi indicator and module. Page 26 says to **hold Timer for 4 seconds** to start Wi-Fi. The function is hidden and the remote indication is brief. Page 37 lists a separate Wi-Fi manual. Smart Install on pages 54–55 is an installer diagnostic.
- A [regional owner report](https://community.smartthings.com/t/aire-ar18kswdawknad-modulo-swl-cq51-no-conecta/311879) for AR18KSWDAWKNAD + SWL-CQ51 describes previous Samsung Smart Home use, the identical SSID and a SmartThings setup flow expecting ROOM A/C. [Samsung Members](https://r1.community.samsung.com/t5/living/conectar-mi-aire-wifi/td-p/8619667/page/2) also discusses the KSW family. These are user reports. They establish a setup mismatch but leave local API support unresolved.
- Samsung Electro-Mechanics' [SWL-CQ51 hardware manual, FCC ID A3LSWL-CQ51](https://fcc.report/FCC-ID/A3LSWL-CQ51/2483115.pdf#page=4) describes a Linux-based QCA4531 module with 2.4 GHz 802.11b/g/n and AP and station roles. The module model alone cannot identify the appliance firmware or whether both roles operate simultaneously.

## First connection

1. Have the remote ready. Activate Wi-Fi once and note when the SSID appears, the indicator pattern and the current power state. Stay in setup mode for observation. Avoid a reset, WPS, power cycling or sending router credentials at this stage.
2. Record the computer's current Wi-Fi selection, routes and DNS so they can be restored. Use a temporary association, keep Ethernet for internet traffic, and avoid installing a default route or DNS from the AC's network.
3. Record the actual Wi-Fi lease, DHCP server, router, prefix and neighbor on that interface. Check `ip -4 addr show dev <wifi>`, `ip -4 route`, `ip neigh show dev <wifi>` and `ip route get <peer> oif <wifi>`. If the subnet overlaps, isolate the Wi-Fi traffic or bind the client to the interface and verify egress before contacting the peer. A duplicate local address needs isolation too. Never assume the home gateway is the unit.
4. Identify the module from its own AP traffic and DHCP information. Check the documented application protocols below on that peer only. Record AP and home-LAN observations separately. Save sanitized greetings, certificate metadata, status codes and field names. Distinguish timeout, refusal, TLS negotiation failure and authentication failure.
5. If setup mode only accepts provisioning, decide on a 2.4 GHz network with local client reachability before changing anything. After joining, find the station lease on the router and repeat identification. AP BSSID and station MAC may differ. Restore the computer's normal Wi-Fi selection and confirm Ethernet routing.

## Protocol candidates

No source reviewed confirmed a particular protocol for this exact pair. Start with the two legacy AC interfaces. A setup SSID alone cannot select one.

### HTTPS and JSON on TCP 8888

[Climate IP](https://github.com/atxbyea/samsungrac/tree/c066fde47a9ef27a39c59b7ab468d3143d5f8039) supports both generations. Its [room AC configuration](https://github.com/atxbyea/samsungrac/blob/c066fde47a9ef27a39c59b7ab468d3143d5f8039/custom_components/climate_ip/samsungrac.yaml) is the useful reference for this branch. [HomeOps](https://github.com/HomeOps/HASS-Samsung-Dongle-Local/tree/84f473a1443788ecf7569a372eaa3ffebed977f5) reports a Samsung DA_SET certificate and legacy TLS on other appliances. Treat the certificate as a clue only.

- The [AC pairing example](https://github.com/hmmferreira/samsung-aircon-8888-get-token/tree/b787f0513bb2ac07a58d2271829f66ae1333799e) uses a client certificate, POST /devicetoken/request with the AC off, then physical power-on. The device delivers DeviceToken to /devicetoken/response on the requesting machine's TCP 8889. Prepare the local listener first, limited to the AC peer, and close it after pairing. A blocked callback can look like pairing failed.
- For normal reads, GET /devices with bearer authorization. Inspect Devices and the returned links before assuming index 0. Read Operation.power, Mode.modes, Temperatures[0].current, desired and unit, Wind.speedLevel and direction.
- For later writes, Climate IP uses PUT /devices/0 for Operation.power, /devices/0/mode for modes, /devices/0/temperatures/0 for desired and /devices/0/wind for airflow. Check supported values on this unit. A mode change can involve a separate power command.
- Those examples cover control after networking. The setup procedure for DIRECT-SAMSUNGAIRCON remains unknown.

### DPLUG over TLS on TCP 2878

[Home Assistant integration](https://github.com/porech/samsung_ac_dplug/tree/2d3d31c4a457b4e0c15daa7cae0aedf53cad7b9b) targets older HSFS / SWL-Bxxx units. It wraps [pysamsung-dplug on PyPI](https://pypi.org/project/pysamsung-dplug/1.1.0/). These two references share one implementation. See the [protocol notes and source](https://github.com/porech/pysamsung-dplug/tree/557b5aa7c11f7dfe97f42746acfbe263b859384a/docs).

- Recognition comes from a DPLUG-1.x greeting followed by InvalidateAccount after mutual TLS. The reference uses AC14K_M client identity, TLS 1.0 and CRLF-delimited UTF-8 XML. Serialize connections and buffer partial lines. Updates may arrive between responses.
- The [provisioning notes](https://github.com/porech/pysamsung-dplug/blob/557b5aa7c11f7dfe97f42746acfbe263b859384a/docs/provisioning.md) and [another adapter report](https://github.com/ChrisK-au/samsung-ac-local-control/blob/d07d9acc409d0ad1b1313f2483376eecaa0ba488/Provisioning/provisioning.md) describe **SMARTAIRCON** at 192.168.1.254. Both details are unverified here. On those units the AP accepts APConnectionConfig while ignoring normal reads and token requests. The reported Settings shortcut for WPS is also unverified on this remote.
- On the LAN, the reference requests GetToken while off, waits for Ready and requires physical power-on within about 30 seconds. The Completed update carries the token. Use AuthToken each session, DeviceList for DUID, DeviceState to read and DeviceControl to change values. Confirm the device ID using the response.
- Map AC_FUN_POWER, AC_FUN_OPMODE, AC_FUN_TEMPNOW, AC_FUN_TEMPSET, AC_FUN_WINDLEVEL and AC_FUN_DIRECTION. Check AC_ADD2_OPTIONCODE before exposing optional features. Preserve unknown values. Wind means fan-only in the mode field.

### OCF / CoAP over UDP

[SmartThings-Local compatibility](https://github.com/QuiteYellow/SmartThings-Local/blob/adc47d62b1f7b27db3a0e5eaabdb4df1e0fe0ba9/docs/appliance-compatibility.md) and [firmware families](https://github.com/QuiteYellow/SmartThings-Local/blob/adc47d62b1f7b27db3a0e5eaabdb4df1e0fe0ba9/docs/firmware-families.md) describe a different stack. A public CoAP directory at /oic/res on UDP 5683 can advertise a secure DTLS endpoint on 5684 or a dynamic port. Replies can originate from another port. Record advertised resources and firmware family first. A directory response alone does not establish that the client identity is accepted. This branch uses CBOR and may support Observe notifications. No confirmed KSW match found.

## Bun API after identification

- Keep the transport behind readState, capabilities and applyChanges. Begin with a local-only GET /state returning power, mode, room and target temperatures with units, fan, swing and time last observed. Represent unavailable readings explicitly.
- Compare two reads around one manual remote change. Save redacted fixtures and test parsing, partial responses, timeouts and unsupported fields. Once validated, add PATCH /state with capability checks, one change at a time and read-back confirmation. Avoid automatic retries of writes after ambiguous timeouts.
- Keep pairing separate from ordinary startup. Store credentials outside tracked files and redact tokens, network keys and identifiers from logs. Keep any legacy TLS compatibility isolated to this appliance. Verify runtime support before choosing native Bun TLS or a small local helper. Avoid changing system-wide TLS settings.
- For home automation, expose only verified features. Confirm local reads survive a reconnect and loss of WAN before claiming cloud independence. MQTT discovery can follow once state and command behavior are reliable.

## Live observations, 22 December 2026

- DIRECT-SAMSUNGAIRCON advertised WPA2-PSK / CCMP on channel 1. DHCP assigned 192.168.2.10/24. The router, DNS and DHCP server were 192.168.2.1. Its neighbor address matched the AP BSSID. Ethernet remained the preferred internet route. No subnet overlap occurred.
- TCP 2878 refused the connection in AP mode. TCP 8888 negotiated TLS 1.0 with ECDHE-RSA-AES256-SHA and presented Samsung DA_SET issued by DeviceCA. The host default TLS policy rejected this version. Compatibility settings applied only to this client process.
- GET /devices without a client certificate returned HTTP 400. Using the Climate IP client identity returned HTTP 401, X-API-Version v1.0.0, Bearer invalid_token and a JSON error. This confirms the Samsung HTTPS API is reachable directly in setup mode. The device reported a 1970 date, so use host timestamps.
- After the owner switched the AC off by remote, the same AP association and lease remained active. GET /devices still returned HTTP 401 invalid_token. Standby reachability confirmed at this check.

### Successful pairing in setup mode

With the unit off by remote, the HomeOps client issued POST /devicetoken/request with the callback address 192.168.2.10:8889 in Host. HTTP 200 opened the pairing window. Switching on via the remote triggered the TLS callback from the AC. The token is in ~/.config/samsungaircon/token (mode 0600) outside the project. Do not print it or include it in fixtures.

A separate authenticated GET /devices immediately returned HTTP 200. Devices[0] reported Operation.power On, Mode.modes [Cool], current and desired 25 °C, range 16–30 °C. Mode.supportedModes listed Cool, Dry, Wind and Auto. Heat was absent in this snapshot. Check again before drawing conclusions about heating. Wind, Diagnosis, EnergyConsumption, Alarms, ConfigurationLink and InformationLink were also present.

The computer returned to its previous Wi-Fi shortly after that read. The reason is unknown. No home network credentials or control writes were sent.

### Token reuse confirmed, 22 December 2026

After the owner held Timer for four seconds until the beep, the same AP reappeared. Reassociating <wifi> restored the previous lease and Ethernet remained the internet route. Two independent GET /devices requests using the saved token and client certificate both returned HTTP 200 without pairing again.

Device 0 reported On, Cool, 26 °C room, 25 °C target, Wind.speedLevel 3, Wind.maxSpeedLevel 4 and Wind.direction All. The advertised modes were unchanged. No control commands were sent. Reuse the stored token first on reconnect. This confirms persistence across a setup AP restart. Mains power loss remains untested. Home Wi-Fi migration was subsequently verified below.

### Home LAN provisioning verified, 22 December 2026

The AC identifies as TP6X_RAC_15K, software 01704A151216, firmware 060105. It joined a dual-band home network on 2.4 GHz and took an address by DHCP. Use TCP 8888. Reserve the address on the router, since it may change.

The [Samsung KSW companion manual, page 8](https://s3.amazonaws.com/samsung-files/Tech_Files/RAC/Smart_Pearl_AR_KSWDHWK/Installation_Manual/Smart%20Whisper%20Pearl_APP%20Manual_DB68-05638A-00_English.pdf#page=8) describes the original app workflow. Samsung Smart Home for Android (com.samsung.smarthome 3.1072.19.220, EasySetupManager.sendHomeAPDetails) provided the Network and WiFi field names. These steps were verified on this unit using the already paired HTTPS client.

1. In setup mode, GET /devices/0/configuration/networks/0/wifi/accesspoints. Match the desired SSID in AccessPoints and take securityType and encryptionType from the AC's own results. The parent configuration only reports region. GET on the individual network returned 400 even though PUT worked.
2. PUT /devices/0/configuration/networks/0 with a JSON object shaped as below. The outer Network object is required. Use an in-memory serializer, never log this body, and never send the placeholders literally.

    ```json
    {"Network":{"WiFi":{"ssid":"<target>","securityType":"WPA2-PSK","encryptionType":"AES","securityKey":"<passphrase>"}}}
    ```

3. HTTP 204 was followed by the setup AP disconnecting. The LAN MAC matched the setup BSSID on this unit. Find the lease on the router or observe the module's ARP announcement. Verify the peer before sending the token.
4. The original token worked over Ethernet to the home LAN address. GET /devices and GET /devices/0/information both returned 200 twice, including after removing the temporary AC Wi-Fi profile. The AC reported cooling at 25 °C with a 25 °C target and fan level 3. No HVAC settings changed. No Samsung account was used. WAN isolation and control writes remain untested.

See the [LAN protocol client verification record](capabilities.md) for later software and capability changes.
