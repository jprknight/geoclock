import { element } from './dom';
import { localEdition, requestLocalService, scheduleStorageRefresh } from './local-storage';

const catalog = { terrain: 'NASA terrain', night: 'NASA observed lights', modeled: 'SUPR-NTL 2025' };
type PackID = keyof typeof catalog;
type PackStatus = { state: string; bytes: number; saved: number; count: number; error?: string };

export function initLocalPacks() {
  if (!localEdition) return;
  const root = element('local-packs');
  const message = element('local-packs-message');
  const controls = new Map<PackID, { status: HTMLParagraphElement; button: HTMLButtonElement; remove: HTMLButtonElement }>();
  let busy = false;
  let pending = false;
  let lastSaved = -1;
  root.hidden = false;

  for (const id of Object.keys(catalog) as PackID[]) {
    const label = catalog[id];
    const section = document.createElement('section');
    const heading = document.createElement('h4');
    heading.textContent = label;
    const status = document.createElement('p');
    status.textContent = 'Checking saved tiles...';
    const button = document.createElement('button');
    button.type = 'button';
    button.hidden = true;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.hidden = true;
    remove.textContent = `Remove ${label} pack`;
    remove.onclick = () => {
      if (confirm(`Remove the saved ${label} pack? Other cached imagery stays on disk.`)) void perform(id, '', 'DELETE');
    };
    section.append(heading, status, button, remove);
    root.append(section);
    controls.set(id, { status, button, remove });
  }

  async function refresh() {
    if (pending) return;
    pending = true;
    try {
      const response = await requestLocalService('/packs');
      if (!response.ok) throw new Error(`Overview status returned HTTP ${response.status}.`);
      const packs: Record<PackID, PackStatus> = await response.json();
      const saved = Object.values(packs).reduce((total, pack) => total + pack.saved, 0);
      if (lastSaved >= 0 && saved !== lastSaved) scheduleStorageRefresh();
      lastSaved = saved;
      for (const [id, { status, button, remove }] of controls) {
        const pack = packs[id];
        if (!pack) continue;
        const waiting = pack.state === 'measuring' || pack.state === 'downloading';
        const ready = pack.state === 'ready';
        const complete = pack.state === 'complete';
        const bytes = `${pack.bytes.toLocaleString()} bytes`;
        const unit = id === 'modeled' ? 'objects' : 'tiles';
        const count = pack.count || (id === 'modeled' ? 0 : 50);
        status.textContent = `${pack.saved}${count ? ` of ${count}` : ''} ${unit} saved. ` +
          (ready ? `${bytes} to download.` : pack.state === 'downloading' ? `${bytes} remaining.` :
            pack.state === 'measuring' ? 'Measuring missing tiles...' : pack.error ?? '');
        remove.hidden = !pack.saved || waiting;
        button.hidden = complete;
        button.textContent = waiting ? `Pause ${catalog[id]}` : ready ? `Download ${catalog[id]}` :
          `Measure ${catalog[id]} ${pack.saved ? 'remaining data' : id === 'modeled' ? 'worldwide pack' : 'overview'}`;
        button.onclick = () => {
          if (ready && !confirm(`Download ${bytes} of ${catalog[id]} data?`)) return;
          void perform(id, waiting ? '/pause' : ready ? '/download' : '/measure');
        };
      }
    } catch (cause) {
      console.warn('Could not read overview packs.', cause);
      message.textContent = 'Overview pack status is unavailable.';
    } finally {
      pending = false;
    }
  }

  async function perform(id: PackID, action: string, method = 'POST') {
    if (busy) return;
    busy = true;
    message.textContent = '';
    try {
      const response = await requestLocalService(`/packs/${id}${action}`, { method });
      if (!response.ok) throw new Error((await response.text()).trim() || `Overview request returned HTTP ${response.status}.`);
    } catch (cause) {
      console.warn('Could not change the overview pack.', cause);
      message.textContent = cause instanceof Error ? cause.message : 'Overview pack operation failed.';
    } finally {
      busy = false;
      void refresh();
    }
  }

  element('about-toggle').addEventListener('click', () => { void refresh(); });
  setInterval(() => { if (!document.hidden && !element('about').hidden) void refresh(); }, 1500);
  void refresh();
}
