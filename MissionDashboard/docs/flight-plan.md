# Flight plan format (`*.neoflight-plan.json`)

NeoLabs Sim exports a flight plan, NeoLabs Launch imports it: in **Your rocket → Flight plan** for the GO check, and in **Flights** to compare the plan with a recorded flight.

> Version 1. NeoLabs Sim exports it, NeoLabs Launch reads it. A real export is in [`test/fixtures`](../test/fixtures/nl-1-pioneer.neoflight-plan.json).

All values are SI units. `t = 0` is liftoff. Read by [`flight-plan.js`](../public/js/rocket/flight-plan.js).

```json
{
  "schema": "neolabs.flight-plan",
  "version": 1,
  "createdAt": "2026-12-23T12:00:00Z",
  "simulator": { "name": "NeoLabs Sim", "version": "1.0" },
  "validated": false,
  "rocket": { "name": "Example", "massKg": 0.08, "diameterM": 0.035 },
  "motor": { "designation": "B4-4", "impulseNs": 5.0 },
  "railM": 1.0,
  "byWind": [
    { "windMps": 0, "railExitMps": 8.5, "apogeeM": 95, "driftM": { "p90": 5 } },
    { "windMps": 4, "railExitMps": 8.4, "apogeeM": 90, "driftM": { "p90": 70 } }
  ],
  "limits": { "maxWindMps": 5, "maxGustMps": 7 },
  "launchLimits": {
    "verified": { "flights": 1000, "passed": 994, "usable": true },
    "joint": {
      "windMps": { "min": 0, "max": 5.2 },
      "temperatureC": { "min": -5, "max": 32 },
      "pressureHpa": { "min": 950, "max": 1040 },
      "turbulencePct": { "min": 0, "max": 56 },
      "tiltDeg": { "min": 0, "max": 4 }
    },
    "failures": [
      { "type": "CHUTE_CLOSED", "landingSpeedMps": { "max": 31 }, "landingDistanceM": { "max": 140 } }
    ]
  },
  "events": [{ "type": "LIFTOFF", "tS": 0 }, { "type": "APOGEE", "tS": 4.1 }],
  "curve": {
    "tS": [0, 0.05], "altM": [0, 0.04], "vzMps": [0, 1.6],
    "accMps2": [32, 32], "accIncludesGravity": false
  }
}
```

| Field | Required | Meaning |
|---|---|---|
| `validated` | no | `true` only if the simulation was confirmed by real flights. Anything else counts as `false`. |
| `rocket`, `motor.impulseNs`, `railM` | yes | Used to check that the plan is for the selected rocket. |
| `byWind` | yes | At least one wind speed. Values in between are interpolated, never extended beyond the highest wind. `driftM.p90`: 90 % of the simulated landings are closer than this. |
| `limits` | no | Extra wind limits from the simulation. |
| `launchLimits` | no | The range in which the simulated flights worked, see below. |
| `events` | no | `LIFTOFF`, `BURNOUT`, `APOGEE`, `EJECTION`, `LANDING`. Others are ignored. |
| `curve` | no | Needed for the comparison. All columns have the same length and `tS` always increases. `accMps2` is optional. The rocket's sensor feels gravity, so set `accIncludesGravity` correctly. |

## Launch limits

`joint` is one range for all values together: it only holds while **every** value is inside. `windMps` is the mean wind at 10 m over open terrain, as in the forecast, `pressureHpa` the real pressure at the site (not reduced to sea level).

| Value | Use in NeoLabs Launch |
|---|---|
| `windMps.max` | Lowers the wind limit. |
| `windMps.min`, `temperatureC`, `pressureHpa` | Compared with the weather data in the check "Matches the simulation". Outside means HOLD: the simulated wind limit no longer applies. |
| `turbulencePct` | Part of the same check. The strongest simulated gust for the current mean wind is `mean × (1 + 3 × turbulencePct / 100)`. The mean counts as at least 0.3 m/s, because the formula has no meaning in a calm. `limits.maxGustMps` alone is not enough: that gust was only simulated together with the strongest wind. |
| `tiltDeg` | Not checked. The app cannot measure how straight the rocket stands. |
| `failures`, `CHUTE_CLOSED` | Shown next to the safe distance in the checklist. Other types are ignored. |

If `usable` is not `true`, or the range for wind, gustiness, temperature or pressure is missing, the whole block is ignored and the app says so. The rest of the plan still counts.

## How the plan is used

- The plan must match the selected rocket: impulse within 10 %, weight and diameter within 5 %, rail within 5 cm. Otherwise the app uses its own estimate and says so.
- While `validated` is not `true`, the stricter value of plan and own estimate counts. A plan can then only lower the limits, never raise them.
- Additional fields are ignored. A change that breaks older readers needs a new `version`.
