// Question before a risky step. Unlike window.confirm it does not freeze the page:
// a frozen page answers no Bluetooth messages, and the link would be taken for dead.
import { escapeHtml } from './dom.js';

/** Resolves to true only when the action button was pressed. */
export function askConfirm({ title, text, items = [], action, danger = true }) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ask';
    dialog.innerHTML = `<form method="dialog">
      <h2>${escapeHtml(title)}</h2>
      <p class="soft">${escapeHtml(text)}</p>
      ${items.length ? `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
      <div class="row"><button class="btn" value="no" autofocus>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" value="yes">${escapeHtml(action)}</button></div>
    </form>`;
    dialog.addEventListener('close', () => { dialog.remove(); resolve(dialog.returnValue === 'yes'); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
