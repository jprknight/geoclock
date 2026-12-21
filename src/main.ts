import './style.css';
import { dayOfYear, daysInYear, parseUTC, seasonalEvent, solarElevation, solarPosition, type Season } from './solar';
import { EarthRenderer } from './renderer';

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing interface element: ${id}`);
  return found as T;
}

interface Settings { lights: boolean; brightness: number; autoHide: boolean }
const defaults: Settings = { lights: true, brightness: 0.1, autoHide: true };
const error = element('error');
const notice = element('notice');
const canvas = element<HTMLCanvasElement>('earth');
const dateInput = element<HTMLInputElement>('datetime');
const yearSlider = element<HTMLInputElement>('year-day');
const brightness = element<HTMLInputElement>('brightness');
const autoHide = element<HTMLInputElement>('auto-hide');
const timeline = element('timeline');
const about = element('about');
const mode = element('mode');
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
let settings = { ...defaults };
let live = true;
let displayed = new Date();
let playing = false;
let playbackStart = 0;
let playbackOrigin = 0;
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
  element('clock').textContent = `${dateFormat.format(displayed)} UTC`;
  mode.textContent = live ? 'LIVE' : playing ? 'SEASONAL JOURNEY' : 'TIME TRAVEL';
  if (document.activeElement !== dateInput) dateInput.value = displayed.toISOString().slice(0, 16);
  yearSlider.max = String(daysInYear(displayed.getUTCFullYear()) - 1);
  yearSlider.value = String(dayOfYear(displayed));
  element('day-label').textContent = displayed.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
}

function stopPlayback() {
  playing = false;
  element('play').textContent = 'Play a year';
  element('play').setAttribute('aria-pressed', 'false');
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
      const sun = solarPosition(date);
      element('solar-summary').textContent = `Sun overhead: ${Math.abs(sun.latitude).toFixed(1)}°${sun.latitude >= 0 ? 'N' : 'S'} / ${Math.abs(sun.longitude).toFixed(1)}°${sun.longitude >= 0 ? 'E' : 'W'}`;
    }
  } catch (cause) {
    element('loading').hidden = true;
    stopPlayback();
    report(cause instanceof Error ? cause.message : 'The map could not be rendered.', cause);
  } finally { pendingDraws--; }
}

function selectTime(date: Date) {
  stopPlayback();
  live = false;
  displayed = date;
  dateInput.setCustomValidity('');
  element('location').textContent = '';
  updateTime();
  void draw();
}

function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  if (settings.autoHide && timeline.hidden && about.hidden) {
    idleTimer = setTimeout(() => {
      if (!document.querySelector(':focus-visible') && timeline.hidden && about.hidden) document.body.classList.add('idle');
    }, 6500);
  }
}

function panel(target: HTMLElement, open: boolean) {
  timeline.hidden = true;
  about.hidden = true;
  target.hidden = !open;
  element('timeline-toggle').setAttribute('aria-expanded', String(!timeline.hidden));
  element('about-toggle').setAttribute('aria-expanded', String(!about.hidden));
  wake();
  if (open) target.querySelector<HTMLButtonElement>('button')?.focus();
}

element('timeline-toggle').onclick = () => panel(timeline, timeline.hidden);
element('about-toggle').onclick = () => panel(about, about.hidden);
element('timeline-close').onclick = () => { panel(timeline, false); element('timeline-toggle').focus(); };
element('about-close').onclick = () => { panel(about, false); element('about-toggle').focus(); };
element('now').onclick = () => {
  stopPlayback();
  live = true;
  displayed = new Date();
  dateInput.setCustomValidity('');
  element('location').textContent = '';
  updateTime();
  void draw();
};
dateInput.onchange = () => {
  const date = parseUTC(dateInput.value);
  if (date) {
    dateInput.setCustomValidity('');
    selectTime(date);
  } else {
    dateInput.setCustomValidity('Choose a valid UTC date between 1900 and 2100.');
    dateInput.reportValidity();
  }
};
document.querySelectorAll<HTMLButtonElement>('[data-season]').forEach((button) => {
  button.onclick = () => selectTime(seasonalEvent(displayed.getUTCFullYear(), button.dataset.season as Season));
});
yearSlider.oninput = () => {
  const date = new Date(displayed);
  date.setUTCMonth(0, 1 + Number(yearSlider.value));
  selectTime(date);
};
element('play').onclick = () => {
  if (playing) {
    stopPlayback();
    updateTime();
    return;
  }
  live = false;
  playing = true;
  playbackStart = performance.now();
  playbackOrigin = displayed.getTime();
  element('location').textContent = '';
  element('play').textContent = 'Pause journey';
  element('play').setAttribute('aria-pressed', 'true');
  updateTime();
};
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
  stopPlayback();
  report('Graphics context was lost. Waiting for the browser to restore it.');
});
canvas.addEventListener('contextrestored', () => { void draw(); });
document.addEventListener('keydown', (event) => {
  wake();
  if (event.key === 'Escape') {
    const wasOpen = !timeline.hidden || !about.hidden;
    const toggle = timeline.hidden ? 'about-toggle' : 'timeline-toggle';
    panel(timeline, false);
    if (wasOpen) element(toggle).focus();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat
    || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    || (event.target instanceof HTMLElement && event.target.isContentEditable)) return;
  const shortcut: Record<string, string> = { t: 'timeline-toggle', l: 'lights-toggle', f: 'fullscreen', s: 'screenshot', '?': 'about-toggle' };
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
  if (live) displayed = new Date();
  else if (playing) {
    const duration = daysInYear(new Date(playbackOrigin).getUTCFullYear()) * 86_400_000;
    displayed = new Date(playbackOrigin + ((now - playbackStart) % 60000) / 60000 * duration);
    if (displayed.getUTCFullYear() > 2100) { displayed = new Date('2100-12-31T23:59:00Z'); stopPlayback(); }
  }
  updateTime();
  if (pendingDraws === 0 && (playing || (live && now - lastDraw > 10000))) {
    lastDraw = now;
    void draw();
  }
}, 250);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && live) { displayed = new Date(); updateTime(); void draw(); }
});
