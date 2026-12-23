// Sound of a recording: the microphone plus beeps for the last ten seconds. The beeps go
// only into the recording, not to the speaker.
import { sleep } from '../lib/async.js';

export function createCountdownCues() {
  let context = null, output = null, last = null, microphone = null;

  return {
    /**
     * One track with everything mixed. A recorder keeps only the first of several audio
     * tracks, and it writes nothing at all while a track is silent for lack of a source.
     * Falls back to the plain microphone, or null. Call it from a click.
     */
    async track(microphoneTrack = null) {
      try {
        context ??= new AudioContext();
        // Without permission to play, resume() waits forever.
        await Promise.race([context.resume(), sleep(500)]);
        if (context.state !== 'running') return microphoneTrack;
        if (!output) {
          output = context.createMediaStreamDestination();
          const silence = context.createConstantSource();
          silence.offset.value = 0;
          silence.connect(output);
          silence.start();
        }
        microphone?.disconnect();
        microphone = microphoneTrack && context.createMediaStreamSource(new MediaStream([microphoneTrack]));
        microphone?.connect(output);
        return output.stream.getAudioTracks()[0];
      } catch { return microphoneTrack; }
    },

    reset() { last = null; },

    play(leftMs) {
      const second = Math.max(0, Math.ceil(leftMs / 1000));
      if (!output || second > 10 || second === last) return;
      last = second;
      const ignition = second === 0, length = ignition ? 0.42 : 0.12;
      const tone = context.createOscillator(), gain = context.createGain();
      tone.type = ignition ? 'sawtooth' : 'sine';
      tone.frequency.value = ignition ? 440 : 880;
      gain.gain.value = ignition ? 0.12 : 0.055;
      tone.connect(gain).connect(output);
      tone.start();
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + length);
      tone.stop(context.currentTime + length);
    }
  };
}
