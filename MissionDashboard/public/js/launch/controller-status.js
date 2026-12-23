// Meaning of the launch controller's status message. Pure functions.
export const MAX_TEMPERATURE_C = 40;

/** Turns the short keys of the Bluetooth message into readable names. */
export function parseControllerStatus(raw) {
  return {
    armed: !!raw.a,
    firing: !!raw.f,
    countdown: !!raw.c,
    locked: !!raw.l,
    continuity: !!raw.q,
    continuityOverride: !!raw.b,
    temperatureC: Number.isFinite(raw.t) ? raw.t : null,
    temperatureOverride: !!raw.p,
    error: raw.e || '',
    firmwareVersion: raw.v || ''
  };
}

export const isTooHot = status => status.temperatureC != null && status.temperatureC >= MAX_TEMPERATURE_C;

/** The hardware checks. The controller enforces them too; here they explain why a button is off. */
export function interlocks(status) {
  return {
    igniter: status.continuity ? 'ok' : status.continuityOverride ? 'ignored' : 'bad',
    temperature: !isTooHot(status) ? 'ok' : status.temperatureOverride ? 'ignored' : 'bad'
  };
}

export function interlocksPass(status) {
  return Object.values(interlocks(status)).every(state => state !== 'bad');
}

const ERRORS = {
  hold: 'Countdown on hold, controller disarmed',
  heartbeat_lost: 'Countdown stopped: the controller lost contact with this app',
  owner_lost: 'Controller disarmed: the Bluetooth connection was lost',
  no_continuity: 'Not armed: the igniter circuit is open',
  continuity_lost: 'Controller disarmed: the igniter circuit opened',
  over_temperature: 'Controller stopped: it reached 40 °C',
  not_owner: 'The controller is armed by another session. Abort or disarm first',
  not_armed: 'The controller is not armed',
  trigger_active: 'The ignition output is already on',
  update_active: 'A firmware update is running',
  locked: 'The controller is locked until it restarts',
  unknown_cmd: 'The controller does not know this command'
};
/** Answers that are not faults. */
export const isControllerFault = error => !!error && !['hold', 'auth_ok', 'auth_failed'].includes(error);
export const describeControllerError = error => ERRORS[error] || `Controller reported: ${String(error).replaceAll('_', ' ')}`;
