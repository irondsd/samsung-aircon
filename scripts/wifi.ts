// Moves a paired AC from its own setup network onto the home Wi-Fi.
import { z } from "zod";
import { decode } from "../src/state";
import { connect } from "../src/transport";

const network = "/devices/0/configuration/networks/0";
const accessPoints = z.object({
  AccessPoints: z.array(
    z.object({
      ssid: z.string(),
      securityType: z.string(),
      encryptionType: z.string(),
    }),
  ),
});

const request = connect();
const { AccessPoints } = decode(
  await request(network + "/wifi/accesspoints"),
  accessPoints,
);
console.log("Networks the AC can see (2.4 GHz only):\n");
AccessPoints.forEach((ap, i) =>
  console.log(`${i + 1}. ${ap.ssid}  ${ap.securityType} ${ap.encryptionType}`),
);
const target = AccessPoints[Number(prompt("\nNetwork number:")) - 1];
if (!target) throw new Error("No such network");
const securityKey = prompt(`Password for ${target.ssid} (shown as you type):`);
if (!securityKey) throw new Error("No password given");
if (prompt(`Move the AC to ${target.ssid}? Type yes:`) !== "yes")
  process.exit();
await request(network, { Network: { WiFi: { ...target, securityKey } } });
console.log(
  "\nSent. The setup network will disappear. Find the AC's new address in your router and put it in .env as AC_HOST.",
);
