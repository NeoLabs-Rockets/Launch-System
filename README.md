<div align="center">

# NeoLabs-Rockets Launch System

<img src="https://github.com/user-attachments/assets/205f69a8-6dde-4ae3-9347-e46cbaf7c3ac" width="180" alt="NeoLabs Rockets Logo">

**Rocket systems by NeoLabs — ESP32 launch controller + NeoLabs Launch, the Node.js launch app.**

[![Join the NeoLabs Discord](https://img.shields.io/badge/Join%20NeoLabs-Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/f59rg2RwUT)

---

[🚀 NeoLabs Launch](#neolabs-launch) · [🛰️ Launch System](#launch-system)

[Compatible with NeoLabs-Rockets launch platform](https://github.com/NeoLabs-Rockets/Launch-Platform)

---

</div>

## NeoLabs Launch

A single-page web app that runs on a laptop at the launch site and connects to a custom PCB over Bluetooth (BLE).

![Dashboard with the GO check, weather, airspace and connected devices](MissionDashboard/docs/images/dashboard.png)

| Launch console | Live view |
|---|---|
| ![Launch console during the countdown](MissionDashboard/docs/images/launch-console.png) | ![Live view with mission clock, gauges and charts after liftoff](MissionDashboard/docs/images/live.png) |

<sub>Screenshots with demo data.</sub>

### Features

| Feature | Description |
|---------|-------------|
| **Launch Console** | Guided 4-step wizard: Connect → Checklist → Arm → Countdown. BLE connects once and drives every view. The GO check runs again when arming and when the countdown starts. |
| **Hold & resume** | Hold stops the countdown and disarms the controller. To continue, redo the checklist and arm again. |
| **Live view** | Mission clock, event timeline, gauges and charts. Missing radio data stays a gap. |
| **Launch log** | Checks, confirmed warnings, arming, countdown, hold, abort and ignition, saved on the server. |
| **Flight plan** | Import a plan from NeoLabs Sim for the GO check and compare it with the recorded flight ([format](MissionDashboard/docs/flight-plan.md)). |
| **Live BLE keepalive** | Active ping every 2 s detects silent drops; heartbeat during countdown proves the link every 700 ms. |
| **Weather & airspace** | Live wind, temperature, precipitation, and ADS-B aircraft corridor check with GO / HOLD / NO-GO badge. |
| **Location Finder** | OSM-based candidate scorer — rates grid points against roads, highways (big exclusion), settlements, power lines, water, trees, airports, and open fields. Green-only results on the map; links open Google Earth satellite view. |
| **Camera overlay** | Cinematic broadcast HUD with live T−countdown ring (bottom-right), T+ elapsed after ignition, BLE and weather telemetry. |
| **Cross-device camera** | Phone subscribes to the laptop's SSE stream and receives the countdown + BLE state in real time — no BLE on the phone needed. |

### Run it

Needs Node.js 22 or newer. Bluetooth needs Chrome or Edge, on `localhost` or over HTTPS.

```bash
cd MissionDashboard
npm install
npm start      # http://localhost:3456
npm test       # automated tests, including a simulated launch controller
```

### Code structure

| Folder | Contents |
|---|---|
| `server/` | Express server: shared launch state, launch log, aircraft, site finder, recordings, firmware |
| `public/js/lib/` | Small helpers without knowledge of rockets |
| `public/js/ble/` | Bluetooth links to the launch controller and the rocket computer |
| `public/js/conditions/` | Weather, aircraft and the GO check |
| `public/js/rocket/` | Rocket profiles, flight model, flight plans |
| `public/js/launch/` | Arming, countdown, hold, abort, sharing with other devices |
| `public/js/live/`, `replay/`, `camera/`, `finder/` | One folder per view |
| `test/` | Tests (`node --test`) |


---

## Launch System

BLE launch controller — see [`/LaunchSystem`](LaunchSystem/).

<img width="1110" height="647" alt="image" src="https://github.com/user-attachments/assets/a219eb75-a8fe-44fa-bbb5-2142d9208d50" />

<img width="1190" height="485" alt="image" src="https://github.com/user-attachments/assets/dde6c9c8-00ce-4adf-b244-e6070d29d0a6" />
One-layer PCB - no bridges

---

<div align="center">

*Made with ❤️ by [Neo](https://github.com/neooriginal) · [NeoLabs Systems](https://github.com/NeoLabs-Systems)*

</div>
