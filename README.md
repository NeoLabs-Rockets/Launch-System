<div align="center">

# NeoLabs-Rockets Launch System

<img src="https://github.com/user-attachments/assets/205f69a8-6dde-4ae3-9347-e46cbaf7c3ac" width="180" alt="NeoLabs Rockets Logo">

**Launch model rockets from your laptop, with our launch controller and the NeoLabs Launch app.**

[![Join the NeoLabs Discord](https://img.shields.io/badge/Join%20NeoLabs-Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/f59rg2RwUT)

---

[🚀 NeoLabs Launch](#neolabs-launch) · [🛰️ Launch System](#launch-system)

[Compatible with NeoLabs-Rockets launch platform](https://github.com/NeoLabs-Rockets/Launch-Platform)

---

</div>

## NeoLabs Launch

The app for launch day. Open it on your laptop and it guides you from the first weather check to the landing. It connects wirelessly to the launch controller and to the [NL-1 PCB](https://github.com/NeoLabs-Rockets/NL-1-Pioneer/tree/main/electronics/onboard-systems), the flight computer inside our [NL-1 Pioneer](https://github.com/NeoLabs-Rockets/NL-1-Pioneer) rocket.

![Dashboard with the GO check, weather, airspace and connected devices](MissionDashboard/docs/images/dashboard.png)

| Launch console | Live view |
|---|---|
| ![Launch console during the countdown](MissionDashboard/docs/images/launch-console.png) | ![Live view with mission clock, gauges and charts after liftoff](MissionDashboard/docs/images/live.png) |

<sub>Screenshots with demo data.</sub>

### What it does

- **Tells you if you can launch.** It checks wind, weather, daylight and nearby aircraft, then shows GO, HOLD or NO-GO.
- **Guides you through the launch.** Connect, go through the checklist, arm, count down. You can hold or abort at any time during the countdown.
- **Shows the flight live.** Mission clock, speed, height and charts on one screen.
- **Remembers every launch.** Checks, warnings and the countdown are saved in a launch log.
- **Compares plan and flight.** Load a flight plan from NeoLabs Sim and see how close the real flight came.
- **Helps you find a launch site.** It searches the map for open fields away from roads, houses, power lines and airports.
- **Films the launch.** Use your phone as a camera, with the countdown shown in the video.

### Get started

You need [Node.js](https://nodejs.org) 22 or newer, and Chrome or Edge.

```bash
cd MissionDashboard
npm install
npm start
```

Then open http://localhost:3456.

<details>
<summary>For developers</summary>

<br>

Run the tests with `npm test`. They include a simulated launch controller, so you don't need any hardware. The flight plan file is described in [flight-plan.md](MissionDashboard/docs/flight-plan.md).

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

</details>

---

## Launch System

The launch controller is the box at the launch pad. It ignites the motor when the countdown in NeoLabs Launch reaches zero. The 3D-printable case and the controller software are in [`LaunchSystem`](LaunchSystem/).

<img width="1110" alt="3D model of the launch controller case" src="https://github.com/user-attachments/assets/a219eb75-a8fe-44fa-bbb5-2142d9208d50" />

<img width="1190" alt="Circuit board of the launch controller" src="https://github.com/user-attachments/assets/dde6c9c8-00ce-4adf-b244-e6070d29d0a6" />

The circuit board has a single layer and needs no wire bridges.

---

<div align="center">

*Made with ❤️ by [Neo](https://github.com/neooriginal) · [NeoLabs Systems](https://github.com/NeoLabs-Systems)*

</div>
