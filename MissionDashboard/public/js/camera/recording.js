/*
  One recording: the video and a copy on green. Pieces go to the server every second, so
  a crash or an empty battery does not lose the launch. They also stay in this page.
*/
import { postJson, sleep } from '../lib/async.js';
import { makeId } from '../lib/id.js';

const TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
const BITS_PER_SECOND = 6_000_000;
const PIECE_MS = 1000;
const UPLOAD_ATTEMPTS = 15;

async function upload(url, blob) {
  for (let attempt = 0; attempt < UPLOAD_ATTEMPTS; attempt++) {
    const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }).catch(() => null);
    if (response?.ok) return true;
    // Refused for good. 408 and 429 only mean "later".
    if (response && response.status < 500 && ![408, 429].includes(response.status)) return false;
    await sleep(Math.min(5000, 400 * 2 ** Math.min(attempt, 4)));
  }
  return false;
}

export class Recording {
  #recorders = {};
  #pieces = {};
  #uploads = [];

  /** streams: { main, green } */
  constructor(streams) {
    this.id = makeId();
    this.startedAt = Date.now();
    this.active = true;
    const mimeType = TYPES.find(type => MediaRecorder.isTypeSupported(type));
    this.stopped = Promise.all(Object.entries(streams).map(([variant, stream]) => new Promise(resolve => {
      const recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), videoBitsPerSecond: BITS_PER_SECOND });
      const pieces = this.#pieces[variant] = [];
      recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        this.#uploads.push(upload(this.#url(variant, `chunks/${pieces.length}`), data));
        pieces.push(data);
      };
      recorder.onstop = resolve;
      recorder.start(PIECE_MS);
      this.#recorders[variant] = recorder;
    })));
  }

  get mimeType() { return this.#recorders.main.mimeType || 'video/webm'; }
  get extension() { return this.mimeType.startsWith('video/mp4') ? 'mp4' : 'webm'; }
  get seconds() { return Math.floor((Date.now() - this.startedAt) / 1000); }

  #url(variant, rest = '') { return `/api/recordings/${this.id}/${variant}${rest && `/${rest}`}`; }

  /** Resolves to { main, green, cached } once everything is stored. */
  async stop() {
    this.active = false;
    for (const recorder of Object.values(this.#recorders)) if (recorder.state !== 'inactive') recorder.stop();
    await this.stopped;
    const cached = await this.#complete();
    const file = async variant => (cached && await this.#download(variant)) || new Blob(this.#pieces[variant], { type: this.mimeType });
    return { main: await file('main'), green: await file('green'), cached };
  }

  async #complete() {
    if (!(await Promise.all(this.#uploads)).every(Boolean)) {
      const again = Object.entries(this.#pieces).flatMap(([variant, pieces]) =>
        pieces.map((piece, i) => upload(this.#url(variant, `chunks/${i}`), piece)));
      if (!(await Promise.all(again)).every(Boolean)) return false;
    }
    const { main, green } = this.#pieces;
    const response = await postJson(`/api/recordings/${this.id}/complete`, {
      chunks: { main: main.length, green: green.length }, mimeType: this.mimeType
    }).catch(() => null);
    return !!response?.ok;
  }

  async #download(variant) {
    const response = await fetch(this.#url(variant), { cache: 'no-store' }).catch(() => null);
    return response?.ok ? response.blob().catch(() => null) : null;
  }

  /** The file is on this device, so the server can delete its copy. */
  forget(variant) { fetch(this.#url(variant), { method: 'DELETE' }).catch(() => {}); }
}
