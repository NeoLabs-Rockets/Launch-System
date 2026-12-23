/*
  Turns a flight into a video file inside the browser. The recorder works in real time,
  so it takes about as long as the flight divided by the render speed. Browsers that
  cannot write MP4 write WebM.
*/
import { sleep } from '../lib/async.js';
import { drawFlightOverlay } from './overlay.js';

const TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/** Resolves to { blob, extension }, or null when it was cancelled through the signal. */
export async function exportFlightVideo(flight, { overlay, rate, signal, onProgress }) {
  const { frames } = flight.video;
  if (!frames.length) throw new Error('This flight has no video.');
  const mimeType = window.MediaRecorder && TYPES.find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser cannot record videos.');

  const first = await createImageBitmap(frames[0].blob).catch(() => { throw new Error('The first picture is damaged.'); });
  const canvas = Object.assign(document.createElement('canvas'), { width: first.width, height: first.height });
  first.close();
  const ctx = canvas.getContext('2d');
  const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType, videoBitsPerSecond: 4_000_000 });
  const chunks = [];
  recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start();
  try {
    for (const [i, frame] of frames.entries()) {
      if (signal.aborted) break;
      const bitmap = await createImageBitmap(frame.blob).catch(() => null);
      if (bitmap) {
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        if (overlay) drawFlightOverlay(ctx, canvas.width, canvas.height, flight, flight.toMs(frame.monoUs));
      }
      onProgress((i + 1) / frames.length, `Picture ${i + 1} of ${frames.length}`);
      // A damaged picture must not shorten the video, so its time passes too.
      if (frames[i + 1]) await sleep(Math.max(1, (frames[i + 1].monoUs - frame.monoUs) / 1000 / rate));
    }
  } finally {
    recorder.stop();
    await stopped;
  }
  if (signal.aborted) return null;
  return { blob: new Blob(chunks, { type: mimeType }), extension: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm' };
}
