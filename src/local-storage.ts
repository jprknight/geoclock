import { element } from './dom';

export const localEdition = typeof document !== 'undefined'
  && document.querySelector('meta[name="geoclock-edition"]')?.getAttribute('content') === 'local';

const labels = { terrain: 'NASA terrain', night: 'NASA observed lights', modeled: 'SUPR-NTL modeled lights', sentinel: 'Sentinel-2 detail' };
type Dataset = keyof typeof labels;
const datasets = Object.keys(labels) as Dataset[];
const base = '/_geoclock/storage';
const gib = 1024 ** 3;
type Policy = { limit: number | null; keep: Record<Dataset, boolean> };
type StorageStatus = Policy & { used: Record<Dataset, number>; total: number; configured: boolean; appBytes: number; available: number | null };

let session: Promise<string> | undefined;
let paused = false;
let full = false;
let failed = false;
let state: StorageStatus | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let notifyStorage: (text: string) => void;

export type SavedRegionalCell = { id: string; quarter: number; level: number };
let savedRegionalCells: SavedRegionalCell[] = [];
export const localRegionalCells = () => savedRegionalCells;
export function setLocalRegionalCells(cells: SavedRegionalCell[]) {
  if (JSON.stringify(savedRegionalCells) === JSON.stringify(cells)) return;
  savedRegionalCells = cells;
  window.dispatchEvent(new Event('geoclock-regional-coverage'));
}

function getSession() {
  return session ??= fetch(`${base}/session`, { cache: 'no-store', headers: { 'X-GeoClock-Client': 'storage' } })
    .then((response) => {
      if (!response.ok) throw new Error(`Local storage session returned HTTP ${response.status}.`);
      return response.text();
    }).catch((cause: unknown) => {
      session = undefined;
      throw cause;
    });
}

export async function requestLocalService(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const token = await getSession();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${base}${path}`, { ...init, headers, cache: 'no-store' });
  if (response.status === 401 && retry) {
    session = undefined;
    return requestLocalService(path, init, false);
  }

  return response;
}

function reportFailure(cause: unknown) {
  if (!failed) console.warn('Managed imagery storage is unavailable.', cause);
  failed = true;
  showStatus();
}

function reportFull() {
  if (!full) notifyStorage('Imagery storage limit reached. Open Settings to choose how to continue.');
  full = true;
  showStatus();
  scheduleStorageRefresh();
}

export async function readSentinelRange(path: string, options: RequestInit, measure = false) {
  const headers = new Headers(options.headers);
  if (measure || headers.has('X-GeoClock-Cache-Only') || paused || full || !state?.configured || !state.keep.sentinel) {
    headers.set('X-GeoClock-No-Retain', '1');
  }
  const response = await requestLocalService(`/sentinel/${path}`, { ...options, headers });
  const storage = response.headers.get('X-GeoClock-Storage');
  if (storage === 'full') reportFull();
  else if (storage === 'failed') reportFailure(new Error('Sentinel range could not be saved.'));
  else if (!headers.has('X-GeoClock-No-Retain')) scheduleStorageRefresh();
  return response;
}

export async function readLocalTile(dataset: Dataset, key: string, signal: AbortSignal): Promise<Response | undefined> {
  if (!localEdition) return;
  try {
    const response = await requestLocalService(`/${dataset}/${key}`, { signal });
    if (response.status === 404) return;
    if (!response.ok) throw new Error(`Local imagery read returned HTTP ${response.status}.`);
    return response;
  } catch (cause) {
    if (signal.aborted) throw cause;
    reportFailure(cause);
  }
}

export async function retainLocalTile(dataset: Dataset, key: string, blob: Blob, signal: AbortSignal) {
  if (!localEdition || paused || full || !state?.configured || !state.keep[dataset]) return;
  try {
    const response = await requestLocalService(`/${dataset}/${key}`, { method: 'PUT', body: blob, signal });
    if (response.status === 507) {
      reportFull();
      return;
    }
    if (!response.ok) throw new Error(`Local imagery write returned HTTP ${response.status}.`);
    scheduleStorageRefresh();
  } catch (cause) {
    if (!signal.aborted) reportFailure(cause);
  }
}

function size(bytes: number) {
  return `${bytes.toLocaleString()} bytes`;
}

function showStatus() {
  const status = element('storage-status');
  const select = element<HTMLButtonElement>('storage-pause');
  const over = state?.limit != null && state.total > state.limit;
  status.textContent = failed ? 'Managed storage could not be accessed. Imagery may still render without being saved.'
    : paused ? 'New imagery will not be saved in this tab until you resume.'
    : full || over ? 'Storage limit reached. Increase the budget, clear a dataset, or continue without saving. Existing imagery was not deleted.'
    : state?.configured ? '' : 'Choose a storage budget to start saving visited imagery. Suggested: 10 GiB.';
  select.hidden = !paused && !full && !over;
  select.textContent = paused ? 'Resume saving' : 'Continue without saving';
}

function renderStatus(next: StorageStatus, syncForm: boolean) {
  state = next;
  failed = false;
  const totals = element('storage-totals');
  totals.textContent = `Managed imagery: ${size(next.total)}. ${datasets.map((d) => `${labels[d]}: ${size(next.used[d])}`).join(' · ')}`;
  element('storage-app-size').textContent = next.appBytes < 0 ? 'Launcher and bundled app: size unavailable.'
    : `Launcher and bundled app: ${size(next.appBytes)}. Launcher and managed imagery combined: ${size(next.appBytes + next.total)}.`;
  element('storage-disk-size').textContent = next.available == null ? 'Free disk space unavailable.'
    : `Free disk space: ${size(next.available)}.`;
  for (const dataset of datasets) {
    const remove = element<HTMLButtonElement>(`storage-clear-${dataset}`);
    remove.disabled = next.used[dataset] === 0;
    if (syncForm) element<HTMLInputElement>(`storage-keep-${dataset}`).checked = next.keep[dataset];
  }
  if (syncForm) {
    element<HTMLInputElement>('storage-unlimited').checked = next.limit === null;
    const limit = element<HTMLInputElement>('storage-limit');
    limit.disabled = next.limit === null;
    limit.value = next.limit === null ? '10' : String(next.limit / gib);
  }
  showStatus();
}

async function configure(init: RequestInit = {}, syncForm = true) {
  try {
    const response = await requestLocalService('', init);
    if (!response.ok) throw new Error(`Local storage settings returned HTTP ${response.status}.`);
    const next: StorageStatus = await response.json();
    if (init.method === 'PUT') full = false;
    renderStatus(next, syncForm);
  } catch (cause) {
    reportFailure(cause);
  }
}

export function scheduleStorageRefresh() {
  refreshTimer ??= setTimeout(() => {
    refreshTimer = undefined;
    void configure({}, false);
  }, 500);
}

export function initLocalStorage(notify: (text: string) => void) {
  if (!localEdition) return;
  notifyStorage = notify;
  element('local-storage').hidden = false;
  const form = element<HTMLFormElement>('storage-form');
  const unlimited = element<HTMLInputElement>('storage-unlimited');
  const limit = element<HTMLInputElement>('storage-limit');
  unlimited.onchange = () => { limit.disabled = unlimited.checked; };
  form.onsubmit = (event) => {
    event.preventDefault();
    const keep = { terrain: false, night: false, modeled: false, sentinel: false };
    for (const dataset of datasets) keep[dataset] = element<HTMLInputElement>(`storage-keep-${dataset}`).checked;
    const policy: Policy = { keep, limit: unlimited.checked ? null : Math.round(limit.valueAsNumber * gib) };
    if (policy.limit !== null && !Number.isSafeInteger(policy.limit)) {
      notify('Enter a valid imagery budget or select No configured limit.');
      return;
    }
    void configure({ method: 'PUT', body: JSON.stringify(policy), headers: { 'Content-Type': 'application/json' } });
  };
  for (const dataset of datasets) element<HTMLButtonElement>(`storage-clear-${dataset}`).onclick = async () => {
    if (!confirm(`Delete saved ${labels[dataset]} imagery (${size(state?.used[dataset] ?? 0)})?`)) return;
    try {
      const response = await requestLocalService(`/${dataset}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Local imagery deletion returned HTTP ${response.status}.`);
      full = false;
      await configure({}, false);
    } catch (cause) {
      reportFailure(cause);
    }
  };
  element<HTMLButtonElement>('storage-pause').onclick = () => {
    paused = !paused;
    if (!paused) full = false;
    showStatus();
  };
  element('about-toggle').addEventListener('click', () => {
    if (state) void configure({}, false);
  });
  void configure().then(() => {
    if (state && !state.configured) notify('To save imagery for offline use, choose a storage budget in Settings.');
  });
}
