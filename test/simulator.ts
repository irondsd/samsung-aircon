import { Database } from "bun:sqlite";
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

  const usage = usageLog(new Date());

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
    if (path === "/files/usage.db") return usage;
    if (path !== "/devices") throw new AcError("HTTP 404", 404);
    return JSON.stringify({
      Devices: [
        {
          id: "0",
          type: "Air_Conditioner",
          description: "TP6X_RAC_15K",
          connected: true,
          resources: [
            "Alarms",
            "EnergyConsumption",
            "Mode",
            "Operation",
            "Temperatures",
            "Wind",
          ],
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
          EnergyConsumption: { saveLocation: "/files/usage.db" },
          Alarms: [{ alarmType: "Device", code: "FilterAlarm" }],
        },
      ],
    });
  };
  return Object.assign(control, { request });
}

/** Fourteen months of made-up evenings, heaviest in January. */
function usageLog(now: Date) {
  const db = new Database(":memory:");
  db.run(
    "CREATE TABLE power_usage_table(date INTEGER,power_usage INTEGER,running_time INTEGER)",
  );
  const insert = db.query("INSERT INTO power_usage_table VALUES(?,?,?)");
  let power = 20000,
    running = 40000;
  const day = new Date(now.getFullYear(), now.getMonth() - 14, 1);
  for (let n = 0; day < now; n++) {
    const heat = 1 + Math.cos((day.getMonth() / 6) * Math.PI);
    const hours = Math.round(heat * 3 + ((n * 7) % 5) - 1.5);
    for (let h = 0; h < hours; h++) {
      const at = new Date(day);
      at.setHours(14 + h);
      if (at > now) break;
      power += 5 + ((n + h) % 4);
      running += 10;
      insert.run(
        Number(at.toISOString().replace(/\D/g, "").slice(0, 10)),
        power,
        running,
      );
    }
    day.setDate(day.getDate() + 1);
  }
  return Buffer.from(db.serialize()).toString("base64");
}
