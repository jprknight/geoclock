import { element } from './dom';
import { localEdition, requestLocalService } from './local-storage';

type UpdateStatus = {
  active: number; previous: number; staged: number; enabled: boolean; checking: boolean; error: string;
  releaseBytes: number; stagedBytes: number;
};

const version = (id: number) => id ? `release ${id}` : 'the bundled app';

export function initLocalUpdates(notify: (text: string) => void) {
  if (!localEdition) return;
  const panel = element('local-updates');
  const status = element('local-update-status');
  const apply = element<HTMLButtonElement>('local-update-apply');
  const rollback = element<HTMLButtonElement>('local-update-rollback');
  let checking = false;
  let changing = false;
  let announced = 0;
  panel.hidden = false;

  async function change(action: 'activate' | 'rollback', release: number) {
    if (changing || !confirm(`Open ${version(release)} in this tab? Other open tabs will keep their current version.`)) return;
    changing = apply.disabled = rollback.disabled = true;
    try {
      const response = await requestLocalService(`/updates/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(release),
      });
      if (!response.ok) throw new Error(`Local update switch returned HTTP ${response.status}.`);
      location.assign('/');
    } catch (cause) {
      console.warn('Could not switch the local app release.', cause);
      notify('Could not switch releases. This tab is still running its current version.');
    } finally {
      changing = apply.disabled = rollback.disabled = false;
    }
  }

  async function refresh() {
    if (checking || changing || document.hidden) return;
    checking = true;
    try {
      const response = await requestLocalService('/updates');
      if (!response.ok) throw new Error(`Local update status returned HTTP ${response.status}.`);
      const current: UpdateStatus = await response.json();
      status.textContent = `New tabs open ${version(current.active)}. ` +
        (!current.enabled ? 'This launcher has no trusted update publisher.' :
          current.error || (current.staged ? `Verified ${version(current.staged)} is ready.` :
            current.checking ? 'Checking for a verified update...' : 'No update is waiting.'));
      apply.hidden = !current.staged;
      apply.onclick = () => { void change('activate', current.staged); };
      element('local-update-size').textContent = current.releaseBytes >= 0
        ? `Downloaded app versions: ${current.releaseBytes.toLocaleString()} bytes (${current.stagedBytes.toLocaleString()} staged).`
        : 'Downloaded app size unavailable.';
      rollback.hidden = current.previous === current.active;
      rollback.onclick = () => { void change('rollback', current.previous); };
      if (current.staged && current.staged !== announced) {
        announced = current.staged;
        notify('A verified local app update is ready. Open Settings to switch.');
      }
    } catch (cause) {
      console.warn('Could not check local app release status.', cause);
      status.textContent = 'Local application update status is unavailable.';
    } finally {
      checking = false;
    }
  }

  element('about-toggle').addEventListener('click', () => { void refresh(); });
  document.addEventListener('visibilitychange', () => { void refresh(); });
  setInterval(() => { void refresh(); }, 15_000);
  void refresh();
}
