/*
  What happens when someone presses a launch button: check, ask, act, report. The GO
  checks run when arming and again when the countdown starts, because wind and aircraft
  change in between.
*/
import { VERDICT_LABEL } from '../conditions/checks.js';
import { interlocksPass } from './controller-status.js';

const describe = check => `${check.name}: ${check.value}`;

/**
 * session: LaunchSession, conditions: { recheck() }, rocket: { connected },
 * checklistDone(): boolean, authorize(): asks for the launch code, confirm: askConfirm, wakeLock,
 * speech, log(type, text, data)
 */
export function createLaunchActions({ session, conditions, rocket, checklistDone, authorize, confirm, wakeLock, speech, log }) {
  let busy = false;

  /** Runs one action at a time and shows its error. Stopping must never wait for another action. */
  async function run(label, action, { urgent = false } = {}) {
    if (busy && !urgent) return;
    if (!urgent) busy = true;
    try {
      await action();
    } catch (error) {
      session.say(`${label}: ${error.message}`, 'bad');
    } finally {
      if (!urgent) busy = false;
      wakeLock.release();
      session.emit('change');
    }
  }

  /** The current GO state, written to the log. Resolves to true if it is GO or was confirmed. */
  async function conditionsAccepted(step, action) {
    // Without the code, a second device gets no aircraft data and could not check anything.
    if (session.foreignOwner && !await authorize()) throw new Error('the launch code is needed for this');
    session.say('Checking the conditions again…', 'warn');
    const { verdict, problems, ignored } = await conditions.recheck();
    const label = VERDICT_LABEL[verdict];
    const text = ignored.length ? `, ${ignored.length} ${ignored.length === 1 ? 'check' : 'checks'} ignored` : '';
    log('go_check', `${step}: ${label}${text}`, { verdict, problems: problems.map(describe), ignored: ignored.map(describe) });
    if (verdict === 'go') return true;
    const accepted = await confirm({
      title: `The conditions say ${label}`,
      text: verdict === 'nogo' ? 'Launch conditions are not met:' : 'These points need a closer look:',
      items: problems.map(describe),
      action
    });
    log(accepted ? 'warning_confirmed' : 'cancelled', `${step}: ${label} ${accepted ? 'confirmed, continued anyway' : 'not accepted, cancelled'}`);
    return accepted;
  }

  async function withoutRocketAccepted(step, action) {
    if (rocket.connected) return true;
    const accepted = await confirm({
      title: 'The rocket computer is not connected',
      text: 'If your rocket has one, it will not record video or telemetry.',
      action,
      danger: false
    });
    if (!accepted) log('cancelled', `${step}: cancelled, rocket computer not connected`);
    return accepted;
  }

  const requireReady = needsArmed => {
    if (!session.linked || session.reconnecting) throw new Error('the controller is not connected');
    if (!interlocksPass(session.status)) throw new Error('the igniter circuit is open or the controller is too hot');
    if (needsArmed && !session.status.armed) throw new Error('the controller is no longer armed');
  };

  return {
    arm: () => run('Not armed', async () => {
      requireReady(false);
      if (!checklistDone()) throw new Error('tick every item of the checklist first');
      wakeLock.request();
      if (!await withoutRocketAccepted('Arming', 'Arm without recording')) return session.say('Arming cancelled', 'warn');
      if (!await conditionsAccepted('Arming', 'Arm anyway')) return session.say('Arming cancelled', 'warn');
      // The dialogs took time, so look again.
      requireReady(false);
      await session.arm();
      session.say('Arm command sent', 'warn');
    }),

    startCountdown: seconds => run('Countdown not started', async () => {
      requireReady(true);
      wakeLock.request();
      speech.prime();
      if (!await conditionsAccepted('Countdown', 'Start anyway')) return session.say('Countdown cancelled. The controller is still armed', 'warn');
      requireReady(true);
      await session.startCountdown(session.held ? session.resumeSeconds : seconds);
      session.say('Countdown running', 'bad');
    }),

    disarm: () => run('Could not disarm', () => session.disarm(), { urgent: true }),
    hold: () => run('Hold', () => session.hold(), { urgent: true }),
    abort: () => run('Abort', () => session.abort(), { urgent: true }),

    toggleOverride: kind => run('Could not change the check', async () => {
      const enabled = !session.status[`${kind}Override`];
      if (enabled && !await confirm({
        title: kind === 'continuity' ? 'Ignore the igniter check?' : 'Ignore the temperature limit?',
        text: `${kind === 'continuity' ? 'The controller will arm without a closed igniter circuit.' : 'The controller will arm at 40 °C or more.'} Disarming, holding, aborting, launching or losing the connection turns the check on again.`,
        action: 'Ignore'
      })) return;
      await session.setOverride(kind, enabled);
    })
  };
}
