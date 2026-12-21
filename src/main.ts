import './style.css';
import { element } from './dom';
import { solarElevation, solarPosition } from './solar';
import { EarthRenderer } from './renderer';
import { initStormLayer } from './storms';
import { initWorldClock } from './world-clock';

interface Settings { lights: boolean; brightness: number; autoHide: boolean }
const defaults: Settings = { lights: true, brightness: 0.1, autoHide: true };
const error = element('error');
const notice = element('notice');
const canvas = element<HTMLCanvasElement>('earth');
const brightness = element<HTMLInputElement>('brightness');
const autoHide = element<HTMLInputElement>('auto-hide');
const about = element('about');
const stormPanel = element('storm-panel');
const updateWorldClock = initWorldClock(element('map-stage'));
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
let settings = { ...defaults };
let displayed = new Date();
let lastDraw = 0;
let pendingDraws = 0;
let renderedDate: Date | null = null;
let idleTimer: ReturnType<typeof setTimeout>;
let noticeTimer: ReturnType<typeof setTimeout>;
let lastError = '';

function report(message: string, cause?: unknown) {
  if (message !== lastError) console.error(message, cause ?? '');
  lastError = message;
  error.textContent = message;
  error.hidden = false;
}

function notify(message: string) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 6000);
}

try {
  const stored: unknown = JSON.parse(localStorage.getItem('earth-settings') ?? 'null');
  if (stored !== null) {
    if (typeof stored !== 'object'
      || !('lights' in stored) || typeof stored.lights !== 'boolean'
      || !('autoHide' in stored) || typeof stored.autoHide !== 'boolean'
      || !('brightness' in stored) || typeof stored.brightness !== 'number'
      || stored.brightness < 0.02 || stored.brightness > 0.3) {
      throw new Error('Invalid saved settings');
    }
    settings = { lights: stored.lights, autoHide: stored.autoHide, brightness: stored.brightness };
  }
} catch (cause) {
  console.warn('Saved settings could not be restored.', cause);
  notify('Saved preferences are unavailable. Using default display settings.');
}

function saveSettings() {
  try { localStorage.setItem('earth-settings', JSON.stringify(settings)); }
  catch (cause) {
    console.warn('Preferences could not be saved.', cause);
    notify('Preferences could not be saved in this browser.');
  }
}

const renderer = (() => {
  try { return new EarthRenderer(canvas); }
  catch (cause) {
    element('loading').hidden = true;
    report(cause instanceof Error ? cause.message : 'Browser graphics are unavailable.', cause);
    throw cause;
  }
})();

function updateTime() {
  displayed = new Date();
  updateWorldClock(displayed);
  storms.updateCenterLongitude(solarPosition(displayed).longitude);
}

async function draw() {
  pendingDraws++;
  const date = new Date(displayed);
  try {
    if (await renderer.draw(date, settings.lights, settings.brightness)) {
      renderedDate = date;
      element('loading').hidden = true;
      error.hidden = true;
      lastError = '';
    }
  } catch (cause) {
    element('loading').hidden = true;
    report(cause instanceof Error ? cause.message : 'The map could not be rendered.', cause);
  } finally { pendingDraws--; }
}

function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  if (settings.autoHide && about.hidden && stormPanel.hidden) {
    idleTimer = setTimeout(() => {
      if (!document.querySelector(':focus-visible') && about.hidden && stormPanel.hidden) document.body.classList.add('idle');
    }, 6500);
  }
}

function panel(open: boolean) {
  about.hidden = !open;
  element('about-toggle').setAttribute('aria-expanded', String(open));
  wake();
  if (open) about.querySelector<HTMLButtonElement>('button')?.focus();
}

const storms = initStormLayer(() => panel(false), wake);
element('about-toggle').onclick = () => {
  const opening = about.hidden;
  if (opening) storms.closePanel(false);
  panel(opening);
};
element('about-close').onclick = () => { panel(false); element('about-toggle').focus(); };
function updateSettingsUI() {
  element('lights-toggle').setAttribute('aria-pressed', String(settings.lights));
  brightness.value = String(settings.brightness);
  element('brightness-value').textContent = `${Math.round(settings.brightness * 100)}%`;
  autoHide.checked = settings.autoHide;
}
element('lights-toggle').onclick = () => {
  settings.lights = !settings.lights;
  updateSettingsUI();
  saveSettings();
  void draw();
};
brightness.oninput = () => {
  settings.brightness = Number(brightness.value);
  updateSettingsUI();
  saveSettings();
  void draw();
};
autoHide.onchange = () => { settings.autoHide = autoHide.checked; saveSettings(); wake(); };
element('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else notify('Fullscreen is not supported by this browser.');
  } catch (cause) {
    console.warn('Fullscreen request failed.', cause);
    notify('Fullscreen was not allowed by this browser.');
  }
};
document.addEventListener('fullscreenchange', () => {
  element('fullscreen').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});
element('screenshot').onclick = () => {
  if (!renderer.ready || pendingDraws > 0 || !renderedDate) { notify('Wait for the map to finish rendering before saving.'); return; }
  const imageDate = new Date(renderedDate);
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = canvas.width;
  exportCanvas.height = canvas.height + 52;
  const ctx = exportCanvas.getContext('2d');
  if (!ctx) { report('A canvas is unavailable for exporting the image.'); return; }
  ctx.fillStyle = '#080e18';
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  ctx.drawImage(canvas, 0, 0);
  ctx.fillStyle = '#d7e4ea';
  ctx.font = '12px sans-serif';
  ctx.fillText(`Earth Sunlight Map | ${dateFormat.format(imageDate)} UTC | Calculated sunlight`, 15, canvas.height + 20);
  ctx.fillStyle = '#8b9fac';
  ctx.fillText('NASA Blue Marble seasonal atlas (2004) / Black Marble night lights (2016). Not live weather.', 15, canvas.height + 39);
  exportCanvas.toBlob((blob) => {
    if (!blob) { report('The image could not be exported.'); return; }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `earth-${imageDate.toISOString().replaceAll(':', '-')}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
};
canvas.onclick = (event) => {
  if (!renderedDate) return;
  const rect = canvas.getBoundingClientRect();
  const latitude = 90 - (event.clientY - rect.top) / rect.height * 180;
  const longitude = (event.clientX - rect.left) / rect.width * 360 - 180;
  const elevation = solarElevation(latitude, longitude, solarPosition(renderedDate));
  const condition = elevation >= 0 ? 'Daylight' : elevation >= -6 ? 'Civil twilight' : elevation >= -18 ? 'Twilight' : 'Night';
  element('location').textContent = `${Math.abs(latitude).toFixed(1)}°${latitude >= 0 ? 'N' : 'S'}, ${Math.abs(longitude).toFixed(1)}°${longitude >= 0 ? 'E' : 'W'} · ${condition} · Sun altitude ${elevation.toFixed(1)}°`;
};
canvas.addEventListener('contextlost', (event) => {
  event.preventDefault();
  renderer.ready = false;
  renderedDate = null;
  report('Graphics context was lost. Waiting for the browser to restore it.');
});
canvas.addEventListener('contextrestored', () => { void draw(); });
document.addEventListener('keydown', (event) => {
  wake();
  if (event.key === 'Escape') {
    if (storms.closePanel()) return;
    const wasOpen = !about.hidden;
    panel(false);
    if (wasOpen) element('about-toggle').focus();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat
    || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    || (event.target instanceof HTMLElement && event.target.isContentEditable)) return;
  const shortcut: Record<string, string> = { l: 'lights-toggle', f: 'fullscreen', s: 'screenshot', '?': 'about-toggle' };
  const id = shortcut[event.key.toLowerCase()];
  if (id) { event.preventDefault(); element(id).click(); }
});
document.addEventListener('pointermove', wake, { passive: true });
document.addEventListener('pointerdown', wake, { passive: true });
document.addEventListener('focusin', wake);
document.addEventListener('focusout', wake);

let offlineReady = false;
function connectionStatus() {
  element('connection').textContent = `${navigator.onLine ? 'Online' : 'Offline'} · ${offlineReady ? 'Offline ready' : import.meta.env.DEV ? 'Offline cache in production build only' : 'Offline cache not ready'}`;
}
window.addEventListener('online', () => { connectionStatus(); void draw(); });
window.addEventListener('offline', connectionStatus);
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(async (registration) => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'redundant' && !navigator.serviceWorker.controller) {
        notify('Offline setup failed. Reconnect and reload to try again.');
      }
    });
    await navigator.serviceWorker.ready;
    offlineReady = true;
    connectionStatus();
  }).catch((cause) => {
    console.warn('Offline cache setup failed.', cause);
    notify('Offline setup is unavailable. The map will still work while connected.');
  });
}
connectionStatus();
updateSettingsUI();
updateTime();
wake();
void draw();
setInterval(() => {
  if (document.hidden) return;
  const now = performance.now();
  updateTime();
  if (pendingDraws === 0 && now - lastDraw > 10000) {
    lastDraw = now;
    void draw();
  }
}, 250);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { updateTime(); void draw(); }
});
