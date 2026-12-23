// Which steps of the launch are behind us. Pure function.
const FLIGHT_STEPS = [
  ['Liftoff', ['LIFTOFF', 'POWERED_ASCENT', 'COAST', 'APOGEE', 'DESCENT', 'IMPACT', 'LANDED'], 'LIFTOFF'],
  ['Apogee', ['APOGEE', 'DESCENT', 'IMPACT', 'LANDED'], 'APOGEE'],
  ['Landing', ['LANDED'], 'LANDING']
];

/**
 * clockPhase: idle, counting, held or flight. rocketPhase: reported by the rocket, or null.
 * planned: events of a flight plan [{ type, tS }].
 * Returns [{ label, done, note }]; the first one that is not done comes next.
 */
export function launchTimeline({ armed, clockPhase, rocketPhase = null, planned = [] }) {
  const flying = clockPhase === 'flight';
  // A phase reported before ignition belongs to the last flight or to a ground test.
  const reached = phases => flying && phases.includes(rocketPhase);
  const plannedAt = type => {
    const event = planned.find(item => item.type === type);
    return event ? `planned T+${event.tS.toFixed(1)} s` : '';
  };
  return [
    { label: 'Armed', done: armed || clockPhase === 'counting' || flying, note: '' },
    { label: 'Countdown', done: clockPhase === 'counting' || flying, note: clockPhase === 'held' ? 'on hold' : '' },
    { label: 'Ignition', done: flying, note: '' },
    ...FLIGHT_STEPS.map(([label, phases, type]) => ({ label, done: reached(phases), note: plannedAt(type) }))
  ];
}
