// Speaks the last ten seconds of the countdown.
export function createSpeech() {
  const synth = window.speechSynthesis;
  let lastSecond = null;
  let speaking = null;

  const reset = () => {
    lastSecond = null;
    if (speaking) synth.cancel();
    speaking = null;
  };

  return {
    /** Browsers allow speech only after a click, so the start button calls this. */
    prime() { synth?.cancel(); synth?.getVoices(); },

    announce({ type, leftMs }) {
      if (['abort', 'sync_lost', 'hold'].includes(type)) return reset();
      if (type === 'countdown_start') reset();
      const second = type === 'ignition' ? 0 : Math.ceil(leftMs / 1000);
      if (!synth || !(second <= 10) || second === lastSecond) return;
      lastSecond = second;
      const utterance = new SpeechSynthesisUtterance(second > 0 ? String(second) : 'Ignition');
      const voices = synth.getVoices();
      utterance.voice = voices.find(voice => /^en[-_]/i.test(voice.lang)) || null;
      utterance.lang = utterance.voice?.lang || 'en-US';
      utterance.rate = 1.3;
      utterance.pitch = second <= 3 ? 1.16 : 1;
      if (speaking) synth.cancel(); // never lag behind the clock
      speaking = utterance;
      utterance.onend = utterance.onerror = () => { if (speaking === utterance) speaking = null; };
      synth.speak(utterance);
    }
  };
}
