// Meaning of the rocket computer's status message. Pure functions.
// The short keys (m, ph, r, sd, cam, …) come from its firmware, NL-1-Pioneer.
const FLYING_MISSIONS = new Set(['ASCENT', 'COAST', 'APOGEE', 'DESCENT']);
const FLYING_PHASES = new Set(['LIFTOFF', 'POWERED_ASCENT', 'COAST', 'APOGEE', 'DESCENT', 'IMPACT']);
const MEMORY = ['unknown', 'missing', 'ready', 'full', 'faulty', 'writing'];
const CAMERA = ['not started', 'ready', 'recording', 'failed', 'ready (reduced quality)'];
const POST_LANDING = 3;

export function isInFlight(status) {
  if (!status || status.m === 'LANDED' || status.ph === 'LANDED') return false;
  return FLYING_MISSIONS.has(status.m) || FLYING_PHASES.has(status.ph) || (status.lo != null && Number(status.lo) >= 0);
}

export const isRecording = status => !!status && (Number(status.rec) === 1 || [2, POST_LANDING].includes(Number(status.r)));

/** False until the state of the memory card was reported. Unknown is not the same as broken. */
export const isStatusKnown = status => status?.sd != null;

export const isRecorderReady = status => [2, 5].includes(status?.sd) && [1, 2, 4].includes(status?.cam);

const sensor = (name, code) => `${name} ${code === 0 ? 'ok' : code == null ? 'unknown' : 'faulty'}`;
export const describeHealth = status => [
  `Memory card ${MEMORY[status.sd] ?? status.sd}`, `camera ${CAMERA[status.cam] ?? 'unknown'}`,
  sensor('motion sensor', status.imu), sensor('pressure sensor', status.baro)
].join(' · ');

export const describeCamera = status => {
  const text = CAMERA[status?.cam] ?? '—';
  return text[0].toUpperCase() + text.slice(1);
};
export const describeRecording = status => !isRecording(status) ? 'Idle' : Number(status.r) === POST_LANDING ? 'After landing' : 'Recording';
