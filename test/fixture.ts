export function snapshot(target = 25) {
  return JSON.stringify({
    Devices: [
      {
        id: "0",
        type: "Air_Conditioner",
        description: "TP6X_RAC_15K",
        connected: true,
        resources: [
          "Operation",
          "Mode",
          "Temperatures",
          "Wind",
          "EnergyConsumption",
        ],
        Mode: {
          modes: ["Cool"],
          supportedModes: ["Cool", "Dry", "Wind", "Auto"],
          options: [
            "WarmCapa_60",
            "Comode_Off",
            "Volume_NotSupported",
            "Autoclean_Off",
            "Unknown_A_B",
          ],
        },
        Operation: { power: "On" },
        Wind: { speedLevel: 3, maxSpeedLevel: 4, direction: "All" },
        Temperatures: [
          {
            id: "0",
            unit: "Celsius",
            current: 26,
            desired: target,
            minimum: 16,
            maximum: 30,
          },
        ],
        Alarms: [{ alarmType: "Device", code: "FilterAlarm" }],
        EnergyConsumption: { saveLocation: "/files/usage.db" },
      },
    ],
  });
}
