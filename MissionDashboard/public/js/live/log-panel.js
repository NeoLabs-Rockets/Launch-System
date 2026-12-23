// The saved launch log, one block per launch, newest first.
import { el, escapeHtml, icon, on, setText } from '../lib/dom.js';
import { downloadJson } from '../lib/download.js';
import { fileStamp } from '../lib/format.js';
import { groupLaunches } from '../launch/launch-log.js';

const TONE = {
  armed: 'warn', override_on: 'warn', check_ignored: 'warn', warning_confirmed: 'warn', hold: 'warn', countdown_start: 'warn',
  abort: 'bad', link_lost: 'bad', ignition_sent: 'ok', fired: 'ok'
};
const SHOWN_LAUNCHES = 20;

const time = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function details({ data = {} }) {
  const parts = [];
  if (data.problems?.length) parts.push(data.problems.join(', '));
  if (data.ignored?.length) parts.push(`Ignored: ${data.ignored.join(', ')}`);
  return parts.length ? `<small>${escapeHtml(parts.join(' · '))}</small>` : '';
}

const line = entry => `<li class="${TONE[entry.type] || ''}"><time class="mono">${time(entry.at)}</time>
  <div>${escapeHtml(entry.text)}${details(entry)}</div><span class="muted">${escapeHtml(entry.device)}</span></li>`;

function title(entries) {
  const has = type => entries.some(entry => entry.type === type);
  const outcome = has('fired') || has('ignition_sent') ? 'Launched' : has('abort') ? 'Aborted' : has('hold') ? 'On hold' : 'Not launched';
  return `${new Date(entries[0].at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${outcome}`;
}

export function createLogView(log) {
  let shown = '';
  function render() {
    const launches = groupLaunches(log.entries);
    setText('log-status', log.waiting ? `${log.waiting} not saved on the server yet` : launches.length ? 'Saved on the server' : 'Nothing logged yet');
    el('log-download').disabled = !launches.length;
    const html = launches.slice(-SHOWN_LAUNCHES).reverse().map((entries, i) => `<details class="adv"${i ? '' : ' open'}>
      <summary>${icon('chevron')}<span>${escapeHtml(title(entries))}</span></summary><ol class="log">${entries.map(line).join('')}</ol></details>`).join('');
    if (html !== shown) el('log-list').innerHTML = shown = html;
  }
  on('log-download', 'click', () => downloadJson(log.entries, `neolabs-launch-log-${fileStamp()}.json`));
  log.on('change', render);
  render();
}
