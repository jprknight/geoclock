import './style.css';
import { element } from './dom';
import { solarElevation, solarPosition } from './solar';
import { mapCoordinates, WORLD_VIEW, type MapView } from './map-view';
import { snapAt, type SnapTarget } from './geographic-snap';
import { initCountryBorders } from './country-borders';
import { initCountryLabels } from './country-labels';
import { initZoomGestures } from './zoom-gestures';
import { EarthRenderer } from './renderer';
import { initCityLayer } from './cities';
import { initStormLayer } from './storms';
import { initWorldClock } from './world-clock';
import { loadTimezones } from './timezones';
import { initIssLayer } from './iss';
import { initWeatherSystems } from './weather-systems';
import { initPrecipitation } from './precipitation';
import { initMapDetail } from './map-detail';

type WeatherOverlay = 'none' | 'wind' | 'storms' | 'precipitation';
interface Settings { lights: boolean; estimatedLights: boolean; cities: boolean; iss: boolean; brightness: number; autoHide: boolean; oceanRelief: boolean; weatherOverlay: WeatherOverlay }
const defaults: Settings = { lights: true, estimatedLights: false, cities: true, iss: true, brightness: 0.1, autoHide: true, oceanRelief: true, weatherOverlay: 'storms' };
const error = element('error');
const notice = element('notice');
const canvas = element<HTMLCanvasElement>('earth');
const map = element('map-stage');
const brightness = element<HTMLInputElement>('brightness');
const autoHide = element<HTMLInputElement>('auto-hide');
const oceanRelief = element<HTMLInputElement>('ocean-relief');
const lightsToggle = element<HTMLInputElement>('lights-toggle');
const estimatedLights = element<HTMLInputElement>('estimated-lights');
const citiesToggle = element<HTMLInputElement>('cities-toggle');
const issToggle = element<HTMLInputElement>('iss-toggle');
const weatherOptions = {
  none: element<HTMLInputElement>('weather-none'),
  wind: element<HTMLInputElement>('weather-toggle'),
  storms: element<HTMLInputElement>('storms-toggle'),
  precipitation: element<HTMLInputElement>('precipitation-toggle'),
};
const about = element('about');
const stormPanel = element('storm-panel');
let timezones: Awaited<ReturnType<typeof loadTimezones>> | undefined;
let timezoneReady: Promise<void> | undefined;
function ensureTimezones() {
  if (!timezoneReady) {
    timezoneReady = loadTimezones(element<HTMLCanvasElement>('date-line'))
      .then((loaded) => { timezones = loaded; })
      .catch((cause: unknown) => { timezoneReady = undefined; throw cause; });
  }
  return timezoneReady;
}
const worldClock = initWorldClock(map, (latitude, longitude) => timezones?.lookup(latitude, longitude));
const cities = initCityLayer(map, (city, x, y) => worldClock.showCity(city, x, y));
let settings = { ...defaults };
let displayed = new Date();
let lastDraw = 0;
let pendingDraws = 0;
let renderedFrame: { date: Date; view: MapView } | undefined;
const regionHistory: SnapTarget[] = [];
let navigationVersion = 0;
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
      || ('cities' in stored && typeof stored.cities !== 'boolean')
      || ('estimatedLights' in stored && typeof stored.estimatedLights !== 'boolean')
      || ('iss' in stored && typeof stored.iss !== 'boolean')
      || ('oceanRelief' in stored && typeof stored.oceanRelief !== 'boolean')
      || ('weather' in stored && typeof stored.weather !== 'boolean')
      || stored.brightness < 0.02 || stored.brightness > 0.3) {
      throw new Error('Invalid saved settings');
    }
    const savedOverlay = 'weatherOverlay' in stored ? stored.weatherOverlay
      : 'weather' in stored && stored.weather ? 'wind' : defaults.weatherOverlay;
    const weatherOverlay = savedOverlay === 'clouds' ? 'none' : savedOverlay;
    if (weatherOverlay !== 'none' && weatherOverlay !== 'wind' && weatherOverlay !== 'storms' && weatherOverlay !== 'precipitation') {
      throw new Error('Invalid saved weather overlay');
    }
    settings = {
      lights: stored.lights,
      estimatedLights: 'estimatedLights' in stored ? stored.estimatedLights === true : defaults.estimatedLights,
      cities: 'cities' in stored ? stored.cities === true : defaults.cities,
      iss: 'iss' in stored ? stored.iss === true : defaults.iss,
      autoHide: stored.autoHide,
      brightness: stored.brightness,
      oceanRelief: 'oceanRelief' in stored ? stored.oceanRelief === true : defaults.oceanRelief,
      weatherOverlay,
    };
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
  worldClock.update(displayed);
}

async function draw() {
  pendingDraws++;
  const date = new Date(displayed);
  const target = regionHistory.at(-1);
  const view = target?.view ?? { ...WORLD_VIEW, longitude: solarPosition(date).longitude };
  try {
    await ensureTimezones();
    if (await renderer.draw(date, view, settings.lights, settings.brightness, settings.oceanRelief)) {
      renderedFrame = { date, view };
      map.classList.toggle('region-view', view.zoom > 1);
      mapDetail.draw(view, canvas.width, date, target, settings.brightness, settings.lights, settings.estimatedLights);
      weatherSystems.draw(view, canvas.width);
      precipitation.draw(view, canvas.width, target?.country?.code);
      timezones?.draw(view, canvas.width, canvas.height);
      countryBorders.draw(target, canvas.width, canvas.height);
      countryLabels.draw(target?.kind === 'region' ? target : undefined);
      worldClock.setMapView(view);
      cities.setMapView(view);
      storms.draw(view, canvas.width, canvas.height);
      iss.update(displayed, view, canvas.width, canvas.height);
      element('render-quality').textContent = renderer.qualityLabel;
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
const iss = initIssLayer(notify);
const weatherSystems = initWeatherSystems();
const precipitation = initPrecipitation();
const mapDetail = initMapDetail(element<HTMLCanvasElement>('map-detail-layer'));
const countryBorders = initCountryBorders(element<HTMLCanvasElement>('country-borders'), notify);
const countryLabels = initCountryLabels(element('country-labels'));
element('about-toggle').onclick = () => {
  const opening = about.hidden;
  if (opening) storms.closePanel(false);
  panel(opening);
};
element('about-close').onclick = () => { panel(false); element('about-toggle').focus(); };
function updateSettingsUI() {
  lightsToggle.checked = settings.lights;
  estimatedLights.checked = settings.estimatedLights;
  citiesToggle.checked = settings.cities;
  issToggle.checked = settings.iss;
  brightness.value = String(settings.brightness);
  element('brightness-value').textContent = `${Math.round(settings.brightness * 100)}%`;
  autoHide.checked = settings.autoHide;
  oceanRelief.checked = settings.oceanRelief;
  weatherOptions[settings.weatherOverlay].checked = true;
}

lightsToggle.onchange = () => {
  settings.lights = lightsToggle.checked;
  saveSettings();
  void draw();
};
estimatedLights.onchange = () => {
  settings.estimatedLights = estimatedLights.checked;
  saveSettings();
  void draw();
};
oceanRelief.onchange = () => {
  settings.oceanRelief = oceanRelief.checked;
  saveSettings();
  void draw();
};
function enableWeather(overlay: WeatherOverlay, enabled: boolean) {
  if (overlay === 'wind') weatherSystems.setEnabled(enabled);
  if (overlay === 'storms') storms.setEnabled(enabled);
  if (overlay === 'precipitation') precipitation.setEnabled(enabled);
}

for (const overlay of ['none', 'wind', 'storms', 'precipitation'] as const) {
  const radio = weatherOptions[overlay];
  radio.onchange = () => {
    if (!radio.checked || settings.weatherOverlay === overlay) return;
    enableWeather(settings.weatherOverlay, false);
    settings.weatherOverlay = overlay;
    enableWeather(overlay, true);
    saveSettings();
  };
}

citiesToggle.onchange = () => {
  settings.cities = citiesToggle.checked;
  cities.setEnabled(settings.cities);
  if (!settings.cities) worldClock.hideTooltip();
  saveSettings();
};
issToggle.onchange = () => {
  settings.iss = issToggle.checked;
  iss.setEnabled(settings.iss);
  saveSettings();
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
function positionAt(event: { clientX: number; clientY: number }, view: MapView) {
  const rect = canvas.getBoundingClientRect();
  return mapCoordinates(view, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
}

function viewChanged() {
  worldClock.hideTooltip();
  element('location').textContent = '';
  updateTime();
  void draw();
}

function isMapHit(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('#earth, .city-marker, #storm-image-details'));
}

map.addEventListener('click', (event) => {
  if (event.ctrlKey && isMapHit(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  }
}, { capture: true });

map.addEventListener('dblclick', (event) => {
  if (!event.ctrlKey || !isMapHit(event.target)) return;
  event.preventDefault();
  void zoomIn(event);
});

async function zoomIn(point: { clientX: number; clientY: number }) {
  if (!renderedFrame) return;
  const level = regionHistory.length;
  if (level >= 3) { notify('Already at the subdivision level.'); return; }
  if (level ? renderedFrame.view !== regionHistory.at(-1)?.view : renderedFrame.view.zoom !== 1) return;
  const { latitude, longitude } = cities.cityAt(document.elementFromPoint(point.clientX, point.clientY))
    ?? positionAt(point, renderedFrame.view);
  const version = ++navigationVersion;
  try {
    const target = await snapAt(longitude, latitude, level);
    if (version !== navigationVersion) return;
    if (!target) {
      notify(level === 2 ? 'No subdivision boundary found here. Try another location.' : 'No land boundary found here. Try another location.');
      return;
    }
    regionHistory.push(target);
    notify(target.name);
    viewChanged();
  } catch (cause) {
    if (version !== navigationVersion) return;
    console.warn('Geographic boundaries could not be loaded.', cause);
    notify('Geographic boundaries are unavailable. Try again when online.');
  }
}

function zoomOut() {
  navigationVersion++;
  if (!regionHistory.pop()) return false;
  viewChanged();
  return true;
}

initZoomGestures(map, isMapHit, zoomIn, zoomOut);

canvas.onclick = (event) => {
  if (!renderedFrame || zoomOut()) return;
  const { latitude, longitude } = positionAt(event, renderedFrame.view);
  const sun = solarPosition(renderedFrame.date);
  const elevation = solarElevation(latitude, longitude, sun);
  const condition = elevation >= 0 ? 'Daylight' : elevation >= -6 ? 'Civil twilight' : elevation >= -18 ? 'Twilight' : 'Night';
  element('location').textContent = `${Math.abs(latitude).toFixed(1)}°${latitude >= 0 ? 'N' : 'S'}, ${Math.abs(longitude).toFixed(1)}°${longitude >= 0 ? 'E' : 'W'} · ${condition} · Sun altitude ${elevation.toFixed(1)}°`;
};
canvas.addEventListener('contextlost', (event) => {
  event.preventDefault();
  renderedFrame = undefined;
  report('Graphics context was lost. Waiting for the browser to restore it.');
});
canvas.addEventListener('contextrestored', () => { void draw(); });
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  renderedFrame = undefined;
  report('Graphics context was lost. Waiting for the browser to restore it.');
});
canvas.addEventListener('webglcontextrestored', () => {
  try {
    renderer.restore();
    void draw();
  } catch (cause) {
    report(cause instanceof Error ? cause.message : 'Graphics could not be restored.', cause);
  }
});
document.addEventListener('keydown', (event) => {
  wake();
  if (event.key === 'Escape') {
    navigationVersion++;
    if (storms.closePanel()) return;
    const wasOpen = !about.hidden;
    panel(false);
    if (wasOpen) element('about-toggle').focus();
    else if (regionHistory.length) {
      regionHistory.length = 0;
      viewChanged();
    }
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat
    || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    || (event.target instanceof HTMLElement && event.target.isContentEditable)) return;
  const shortcut: Record<string, string> = { l: 'lights-toggle', f: 'fullscreen', '?': 'about-toggle' };
  const key = event.key.toLowerCase();
  if (key === 'w') {
    event.preventDefault();
    weatherOptions[settings.weatherOverlay === 'wind' ? 'none' : 'wind'].click();
    return;
  }
  const id = shortcut[key] ?? (event.code === 'Slash' && event.shiftKey ? 'about-toggle' : undefined);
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
  const serviceWorker = navigator.serviceWorker;
  const update = element('app-update');
  const apply = element<HTMLButtonElement>('app-update-apply');
  serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' }).then(async (registration) => {
    let applying = false;
    let checking = false;
    let lastCheck = Date.now();
    const showUpdate = () => {
      update.hidden = !registration.waiting || !serviceWorker.controller;
    };
    const watchInstall = () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        showUpdate();
        if (worker.state === 'redundant' && !serviceWorker.controller) {
          notify('Offline setup failed. Reconnect and reload to try again.');
        }
      });
    };
    registration.addEventListener('updatefound', watchInstall);
    serviceWorker.addEventListener('controllerchange', () => {
      if (applying && serviceWorker.controller) location.reload();
      else showUpdate();
    });
    apply.onclick = () => {
      const waiting = registration.waiting;
      if (!waiting) { showUpdate(); return; }
      applying = true;
      apply.disabled = true;
      waiting.postMessage('ACTIVATE_UPDATE');
      setTimeout(() => {
        if (!applying) return;
        applying = false;
        apply.disabled = false;
        showUpdate();
        notify('The update could not be applied. Reload when ready.');
      }, 15_000);
    };
    async function checkForUpdate() {
      if (checking || document.hidden || !navigator.onLine || Date.now() - lastCheck < 30 * 60_000) return;
      lastCheck = Date.now();
      checking = true;
      try { await registration.update(); }
      catch (cause) { console.warn('Could not check for a GeoClock update.', cause); }
      finally { checking = false; }
    }
    setInterval(() => { void checkForUpdate(); }, 60_000);
    document.addEventListener('visibilitychange', () => { void checkForUpdate(); });
    window.addEventListener('online', () => { void checkForUpdate(); });
    watchInstall();
    showUpdate();
    await serviceWorker.ready;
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
cities.setEnabled(settings.cities);
iss.setEnabled(settings.iss);
enableWeather(settings.weatherOverlay, true);
wake();
void draw();
setInterval(() => {
  if (document.hidden) return;
  const now = performance.now();
  updateTime();
  if (renderedFrame) iss.update(displayed, renderedFrame.view, canvas.width, canvas.height);
  if (pendingDraws === 0 && now - lastDraw > 10000) {
    lastDraw = now;
    void draw();
  }
}, 250);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { updateTime(); void draw(); }
});
let resizeTimer: ReturnType<typeof setTimeout>;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { void draw(); }, 150);
});
