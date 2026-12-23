// The GO / HOLD / NO-GO card: result, reasons, and the buttons to ignore a check.
import { el, escapeHtml, icon, setText } from '../lib/dom.js';
import { VERDICT_LABEL } from './checks.js';

const LOOK = { go: ['check', 'GO'], marginal: ['warn', 'HOLD'], nogo: ['bad', 'NO-GO'], ignored: ['off', 'Ignored'] };
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function row(check, ignored) {
  const state = ignored ? 'ignored' : check.status;
  const [symbol, label] = LOOK[state];
  const name = escapeHtml(check.name);
  return `<div class="factor ${state}">
    ${icon(symbol)}
    <div class="t"><b class="factor-name">${name}</b><span class="factor-val">${escapeHtml(check.value)}</span></div>
    <span class="chip ${state}">${label}</span>
    ${check.locked ? '' : `<button class="factor-toggle" type="button" data-check="${escapeHtml(check.id)}" aria-label="${ignored ? 'Use this check again' : 'Ignore this check for now'}: ${name}">${ignored ? 'Undo' : 'Ignore'}</button>`}
  </div>`;
}

function describe({ verdict, problems, activeCount }) {
  if (!activeCount) return 'Every check is being ignored.';
  if (verdict === 'go') return `All ${activeCount} active checks passed.`;
  const failed = problems.filter(check => check.status === 'nogo').length;
  const unclear = problems.length - failed;
  return `${[failed && plural(failed, 'check fails', 'checks fail'), unclear && `${plural(unclear, 'needs', 'need')} a closer look`].filter(Boolean).join(', ')}.`;
}

export function createVerdictView({ conditions, onToggle }) {
  const list = el('factors-list');
  // Only the button may drop a safety check, never a stray click on the row.
  list.addEventListener('click', event => {
    const id = event.target.closest('.factor-toggle')?.dataset.check;
    if (id) onToggle(id);
  });

  let shown = '';
  return function render() {
    const result = conditions.summary();
    el('go-badge').className = `go-badge ${result.verdict}`;
    setText('go-label', result.activeCount ? VERDICT_LABEL[result.verdict] : 'OVERRIDE');
    setText('go-summary', describe(result));

    // Problems first, then ignored checks. Passed ones fold away, so the reasons for a
    // HOLD or NO-GO are not buried in green rows.
    const failed = [...result.problems].sort((a, b) => (b.status === 'nogo') - (a.status === 'nogo'));
    const passed = result.checks.filter(check => !failed.includes(check) && !result.ignored.includes(check));
    const open = list.querySelector('details')?.open ? ' open' : '';
    const html = failed.map(check => row(check, false)).join('') + result.ignored.map(check => row(check, true)).join('')
      + (passed.length ? `<details class="adv"${open}><summary>${icon('chevron')}<span>${plural(passed.length, 'check', 'checks')} passed</span></summary>${passed.map(check => row(check, false)).join('')}</details>` : '');
    // Replacing unchanged rows would drop the keyboard focus on every update.
    if (html !== shown) list.innerHTML = shown = html;
  };
}
