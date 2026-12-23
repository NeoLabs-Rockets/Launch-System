// Finds flight files in a ZIP, a chosen folder or dropped files.
const FILES = ['video.mjpg', 'telemetry.bin', 'events.jsonl', 'metadata.json'];

const fromFile = (path, file) => ({ path, read: () => file.arrayBuffer() });

async function fromZip(file) {
  if (!window.JSZip) throw new Error('The ZIP reader did not load. Check your internet connection, or unpack the ZIP and choose the folder.');
  const zip = await JSZip.loadAsync(file);
  return Object.values(zip.files).filter(entry => !entry.dir).map(entry => ({ path: entry.name, read: () => entry.async('arraybuffer') }));
}

/** Goes through dropped folders. Browsers list them in batches until an empty one comes. */
async function fromEntry(entry, folder = '') {
  if (entry.isFile) return [fromFile(folder + entry.name, await new Promise((resolve, reject) => entry.file(resolve, reject)))];
  const reader = entry.createReader(), found = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return found;
    for (const child of batch) found.push(...await fromEntry(child, `${folder}${entry.name}/`));
  }
}

/** Groups by folder: one flight folder and a whole card with many flights both work. */
export function groupByFlight(files) {
  const flights = new Map();
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    const name = parts.pop()?.toLowerCase();
    if (!FILES.includes(name)) continue;
    const flight = parts.pop() || 'Selected files';
    if (!flights.has(flight)) flights.set(flight, {});
    flights.get(flight)[name] = file;
  }
  return flights;
}

/** list: File objects from a file input. */
export async function readFiles(list) {
  const files = [...list];
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) return groupByFlight(await fromZip(files[0]));
  return groupByFlight(files.map(file => fromFile(file.webkitRelativePath || file.name, file)));
}

export async function readDrop(transfer) {
  // Entries must be taken before the first await, the browser clears the list afterwards.
  const entries = [...transfer.items].map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some(entry => entry.isDirectory)) return readFiles(transfer.files);
  return groupByFlight((await Promise.all(entries.map(entry => fromEntry(entry)))).flat());
}

export async function loadFiles(flight) {
  return Object.fromEntries(await Promise.all(Object.entries(flight).map(async ([name, file]) => [name, await file.read()])));
}
