// Asks for the launch code before this device may control another device's session.
import { postJson } from '../lib/async.js';

async function login(code) {
  const response = await postJson('/api/auth/login', { code }).catch(() => { throw new Error('The server is not reachable.'); });
  if (response.ok) return;
  const { attemptsLeft, retryAfterMs = 1000 } = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error(`Wrong launch code${Number.isFinite(attemptsLeft) ? `, ${attemptsLeft} attempts left` : ''}.`);
  if (response.status === 429) throw new Error(`Too many attempts. Try again in ${Math.max(1, Math.ceil(retryAfterMs / 1000))} s.`);
  throw new Error('The code cannot be checked right now.');
}

/** Resolves to true when this device may send commands. */
export async function authorizeDevice() {
  const status = await fetch('/api/auth/status').then(response => response.json()).catch(() => ({}));
  if (!status.codeRequired || status.authenticated) return true;

  const dialog = document.createElement('dialog');
  dialog.className = 'ask';
  dialog.innerHTML = `<form class="join-form">
    <h2>Enter the launch code</h2>
    <p class="soft">Another device is connected to the controller. With the code stored on the controller you can take part.</p>
    <input class="text mono" required autofocus inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" aria-label="Launch code" placeholder="••••••">
    <div class="form-error" role="alert"></div>
    <div class="row"><button class="btn" type="button">Cancel</button><button class="btn primary" type="submit">Continue</button></div>
  </form>`;
  const [input, error, cancel, submit] = ['input', '.form-error', '[type=button]', '[type=submit]'].map(s => dialog.querySelector(s));
  document.body.append(dialog);
  dialog.showModal();
  return new Promise(resolve => {
    let accepted = false;
    dialog.addEventListener('close', () => { dialog.remove(); resolve(accepted); });
    cancel.addEventListener('click', () => dialog.close());
    dialog.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      input.disabled = submit.disabled = true;
      error.textContent = '';
      try {
        await login(input.value);
        accepted = true;
        dialog.close();
      } catch (problem) {
        error.textContent = problem.message;
        input.value = '';
        input.disabled = submit.disabled = false;
        input.focus();
      }
    });
  });
}
