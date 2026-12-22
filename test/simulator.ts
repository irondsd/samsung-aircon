import type { Transport } from "../src/transport";
import { AcError } from "../src/transport";

/** A stand-in for the AC, with the side effects recorded in
 * docs/capabilities.md. Nothing here touches the network. */
export function simulate({ power = true, delay = 0 } = {}) {
  let on = power,
    mode = "Cool",
    target = 25,
    fan = 3,
    direction = "All";
  const options: Record<string, string> = {
    Comode: "Off",
    Sleep: "0",
    Autoclean: "Off",
    FilterCleanAlarm: "0",
    OutdoorTemp: "89",
    WarmCapa: "60",
    FilterTime: "10000",
    FilterAlarmTime: "500",
    Volume: "100",
  };
  const writes: object[] = [];
  const control = { writes, down: false };

  function write(body: any) {
    writes.push(body);
    if (body.Operation) on = body.Operation.power === "On";
    if (body.desired) target = body.desired;
    if (body.speedLevel !== undefined) fan = body.speedLevel;
    if (body.direction) direction = body.direction;
    if (body.modes) {
      mode = body.modes[0];
      if (mode === "Dry" || mode === "Auto") fan = 0;
      if (mode === "Wind") fan = 1;
    }
    for (const token of body.options ?? []) {
      const [key, value] = token.split("_");
      if (token === "Sleep_0") on = false;
      options[key] = value;
      if (token === "Comode_Off") options.Sleep = "0";
      if (["Comode_Speed", "Comode_2Step"].includes(token)) fan = 0;
      if (token === "Comode_Smart") target = Math.max(target, 24);
    }
  }

  const request: Transport = async (path, body) => {
    await Bun.sleep(delay);
    if (control.down) throw new AcError("Timed out");
    if (body) return (write(body), "");
    if (path === "/devices/0/information")
      return JSON.stringify({
        Information: {
          modelID: "TP6X_RAC_15K",
          manufacturer: "Simulator",
          deviceSubType: "Room_Air_Conditioner",
          Versions: [{ type: "Software", number: "SIMULATED" }],
        },
      });
    if (path === "/devices/0/configuration")
      return JSON.stringify({ Configuration: { region: "000" } });
    if (path !== "/devices") throw new AcError("HTTP 404", 404);
    return JSON.stringify({
      Devices: [
        {
          id: "0",
          type: "Air_Conditioner",
          description: "TP6X_RAC_15K",
          connected: true,
          resources: ["Alarms", "Mode", "Operation", "Temperatures", "Wind"],
          Operation: { power: on ? "On" : "Off" },
          Mode: {
            modes: [mode],
            supportedModes: ["Cool", "Dry", "Wind", "Auto"],
            options: Object.entries(options).map((o) => o.join("_")),
          },
          Wind: { speedLevel: fan, maxSpeedLevel: 4, direction },
          Temperatures: [
            {
              id: "0",
              unit: "Celsius",
              current: 27,
              desired: target,
              minimum: options.Comode === "Smart" ? 24 : 16,
              maximum: 30,
            },
          ],
          Alarms: [{ alarmType: "Device", code: "FilterAlarm" }],
        },
      ],
    });
  };
  return Object.assign(control, { request });
}
