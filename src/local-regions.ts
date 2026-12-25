import { element } from './dom';
import { localEdition, requestLocalService, scheduleStorageRefresh, setLocalRegionalCells } from './local-storage';
import type { MapView } from './map-view';
import { LEVELS, mosaicQuarter, parseIndex, type TileRecord } from './sentinel-mosaic';

type Region = { id: string; state: string; bytes: number; count: number; saved: number; error?: string };
const base = '/region-packs';
const label = (id: string) => {
  const [quarter, tile, level] = id.split('-');
  return `${tile.slice(0, 5)} · ${quarter} 2025 · ${LEVELS[Number(level)]} m`;
};

export function initLocalRegions(currentView: () => MapView | undefined) {
  if (!localEdition) return;
  const section = element('local-regions');
  const form = element<HTMLFormElement>('region-pack-form');
  const cell = element<HTMLInputElement>('region-pack-cell');
  const season = element<HTMLSelectElement>('region-pack-quarter');
  const resolution = element<HTMLSelectElement>('region-pack-level');
  const status = element('region-pack-status');
  const list = element('region-pack-list');
  const measure = element<HTMLButtonElement>('region-pack-measure');
  const cancel = element<HTMLButtonElement>('region-pack-cancel');
  let lookup: Promise<TileRecord[]> | undefined;
  let measuring: AbortController | undefined;
  let polling = false;
  let previous = '';
  section.hidden = false;
  season.value = String(mosaicQuarter(new Date()));

  function coverage() {
    return lookup ??= fetch(`${import.meta.env.BASE_URL}geography/sentinel-2025-tiles.bin`)
      .then(async (r) => {
        if (!r.ok) throw new Error('Sentinel-2 coverage index is unavailable.');
        return parseIndex(await r.arrayBuffer());
      }).catch((cause: unknown) => { lookup = undefined; throw cause; });
  }

  function report(cause: unknown) {
    console.warn('Regional imagery pack operation failed.', cause);
    status.textContent = cause instanceof Error ? cause.message : 'Regional imagery pack operation failed.';
  }

  async function action(path: string, init: RequestInit) {
    const response = await requestLocalService(`${base}${path}`, init);
    if (!response.ok) throw new Error((await response.text()).trim() || `Regional pack returned HTTP ${response.status}.`);
  }

  async function refresh() {
    if (polling) return;
    polling = true;
    try {
      const response = await requestLocalService(base);
      if (!response.ok) throw new Error(`Regional pack status returned HTTP ${response.status}.`);
      const rows: Region[] = await response.json();
      const snapshot = JSON.stringify(rows);
      if (previous === snapshot) return;
      previous = snapshot;
      scheduleStorageRefresh();
      setLocalRegionalCells(rows.filter((row) => row.state === 'complete').map(({ id }) => {
        const [quarter, tile, level] = id.split('-');
        return { id: tile, quarter: Number(quarter.slice(1)), level: Number(level) };
      }));
      const current = new Map(rows.map((row) => [row.id, row]));
      for (const child of [...list.children]) {
        if (child instanceof HTMLElement && child.dataset.id && !current.has(child.dataset.id)) child.remove();
      }
      for (const row of rows) {
        let item = [...list.children].find((child): child is HTMLElement => child instanceof HTMLElement && child.dataset.id === row.id);
        if (!item) {
          item = document.createElement('li');
          item.dataset.id = row.id;
          item.append(document.createElement('span'), document.createElement('button'), document.createElement('button'));
          list.append(item);
        }
        const title = item.querySelector('span')!;
        const [button, remove] = item.querySelectorAll('button');
        const bytes = `${row.bytes.toLocaleString()} bytes`;
        title.textContent = `${label(row.id)}: ${row.saved} of ${row.count} blocks saved. ` +
          (row.state === 'ready' ? `${bytes} to save.` : row.state === 'downloading' ? `${bytes} remaining.` : row.error ?? '');
        button.hidden = row.state === 'complete';
        button.textContent = row.state === 'downloading' ? 'Pause' : row.state === 'ready' ? 'Save pack' : 'Measure again';
        button.onclick = () => {
          if (row.state === 'paused') {
            const [q, tile, level] = row.id.split('-');
            cell.value = tile.slice(0, 5);
            season.value = q.slice(1);
            resolution.value = level;
            form.requestSubmit();
            return;
          }
          if (row.state === 'ready' && !confirm(`Save ${bytes} of Sentinel-2 (${label(row.id)})?`)) return;
          void action(`/${row.id}/${row.state === 'ready' ? 'download' : 'pause'}`, { method: 'POST' }).then(refresh).catch(report);
        };
        remove.hidden = row.state === 'downloading';
        remove.textContent = 'Remove';
        remove.onclick = () => {
          if (confirm(`Remove ${label(row.id)} and any cached blocks not shared with another regional pack?`)) {
            void action(`/${row.id}`, { method: 'DELETE' }).then(refresh).catch(report);
          }
        };
      }
    } catch (cause) {
      if (!status.textContent) report(cause);
    } finally {
      polling = false;
    }
  }

  element<HTMLButtonElement>('region-pack-center').onclick = async () => {
    try {
      const view = currentView();
      if (!view || view.zoom <= 1) throw new Error('Zoom in to select the grid cell at the map center.');
      const matches = (await coverage()).filter(({ bounds, mask }) =>
        view.longitude >= bounds.west && view.longitude < bounds.east && view.latitude >= bounds.south
        && view.latitude < bounds.north && mask & (1 << (Number(season.value) - 1)));
      if (!matches.length) throw new Error('No indexed Sentinel-2 cell covers the map center in that quarter.');
      const score = ({ bounds }: TileRecord) =>
        Math.abs((bounds.west + bounds.east) / 2 - view.longitude) + Math.abs((bounds.south + bounds.north) / 2 - view.latitude);
      matches.sort((a, b) => score(a) - score(b));
      cell.value = matches[0].id.slice(0, 5);
      status.textContent = `Selected map-center cell ${cell.value}. Measure it to check coverage and size.`;
    } catch (cause) {
      report(cause);
    }
  };

  cancel.onclick = () => measuring?.abort();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (measuring) return;
    const controller = new AbortController();
    measuring = controller;
    measure.disabled = true;
    cancel.hidden = false;
    try {
      const tile = `${cell.value.toUpperCase()}_0_0`;
      const quarter = Number(season.value), level = Number(resolution.value);
      const record = (await coverage()).find((entry) => entry.id === tile);
      if (!record || !(record.mask & 1 << (quarter - 1))) throw new Error('The selected grid cell has no indexed coverage for that quarter.');
      status.textContent = 'Reading GeoTIFF metadata to measure the selected resolution...';
      const { measureRegionalBlocks } = await import('./sentinel-io');
      const blocks = await measureRegionalBlocks(tile, quarter, level, controller.signal);
      await action(`/Q${quarter}-${tile}-${level}/measure`, {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(blocks),
      });
      status.textContent = '';
      await refresh();
    } catch (cause) {
      if (controller.signal.aborted) status.textContent = 'Measurement canceled.';
      else report(cause);
    } finally {
      measuring = undefined;
      measure.disabled = false;
      cancel.hidden = true;
    }
  };
  section.addEventListener('toggle', () => { void refresh(); });
  setInterval(() => { if (!document.hidden && !element('about').hidden && section.hasAttribute('open')) void refresh(); }, 1500);
  void refresh();
}
