// Opens the camera and the microphone with the settings that were chosen.
const ULTRAWIDE_LABEL = /ultra|wide.?angle|0[.,][5-8]\s*x?/i;

/** Resolves to { stream, applied, detail }. applied is false when the lens could not be chosen. */
export async function openCamera({ width, height, fps, facingMode, lens }) {
  const constraints = {
    facingMode: { ideal: facingMode }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps }, zoom: { ideal: lens }
  };
  const stream = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
  const [track] = stream.getVideoTracks();
  const { zoom } = track.getCapabilities?.() ?? {};
  if (zoom && lens >= zoom.min && lens <= zoom.max) {
    try {
      await track.applyConstraints({ advanced: [{ zoom: lens }] });
      return { stream, applied: true, detail: `${lens}× lens. The preview shows what is recorded.` };
    } catch { /* try the next way */ }
  }
  if (lens === 1) return { stream, applied: true, detail: '1× lens. The preview shows what is recorded.' };

  // Phones often list the ultrawide lens as its own camera. Its name is known only after
  // the permission was given, so this comes second.
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const ultrawide = devices.find(device => device.kind === 'videoinput' && ULTRAWIDE_LABEL.test(device.label));
  if (ultrawide?.deviceId && ultrawide.deviceId !== track.getSettings().deviceId) {
    try {
      const { facingMode: _, ...rest } = constraints;
      const replacement = await navigator.mediaDevices.getUserMedia({ video: { ...rest, deviceId: { exact: ultrawide.deviceId } }, audio: false });
      stopStream(stream);
      return { stream: replacement, applied: true, detail: 'Ultrawide lens. The preview shows what is recorded.' };
    } catch { /* keep the standard lens */ }
  }
  return { stream, applied: false, detail: 'This browser offers no ultrawide lens, so the standard one is used.' };
}

/** The raw sound of a launch: no filters. Null if it was refused. */
export const openMicrophone = () => navigator.mediaDevices.getUserMedia({
  video: false, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
}).catch(() => null);

export const stopStream = stream => stream?.getTracks().forEach(track => track.stop());
