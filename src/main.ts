import './style.css';
import { element } from './dom';
import { longitudeAtMapFraction, solarElevation, solarPosition } from './solar';
import { EarthRenderer } from './renderer';
import { initCityLayer } from './cities';
import { initStormLayer } from './storms';
import { initWorldClock } from './world-clock';
import { loadTimezones } from './timezones';
import { initIssLayer } from './iss';
import { initCloudLayer } from './clouds';
import { initWeatherSystems } from './weather-systems';

type WeatherOverlay = 'none' | 'wind' | 'clouds' | 'storms';
interface Settings { lights: boolean; cities: boolean; iss: boolean; brightness: number; autoHide: boolean; oceanRelief: boolean; weatherOverlay: WeatherOverlay }
const defaults: Settings = { lights: true, cities: true, iss: true, brightness: 0.1, autoHide: true, oceanRelief: true, weatherOverlay: 'none' };
const error = element('error');
const notice = element('notice');
const canvas = element<HTMLCanvasElement>('earth');
const brightness = element<HTMLInputElement>('brightness');
const autoHide = element<HTMLInputElement>('auto-hide');
const oceanRelief = element<HTMLInputElement>('ocean-relief');
const lightsToggle = element<HTMLInputElement>('lights-toggle');
const citiesToggle = element<HTMLInputElement>('cities-toggle');
const issToggle = element<HTMLInputElement>('iss-toggle');
const weatherOptions = {
  none: element<HTMLInputElement>('weather-none'),
  wind: element<HTMLInputElement>('weather-toggle'),
  clouds: element<HTMLInputElement>('clouds-toggle'),
  storms: element<HTMLInputElement>('storms-toggle'),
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
const worldClock = initWorldClock(element('map-stage'), (latitude, longitude) => timezones?.lookup(latitude, longitude));
const cities = initCityLayer(element('map-stage'), (city, x, y) => worldClock.showCity(city, x, y));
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
      || ('cities' in stored && typeof stored.cities !== 'boolean')
      || ('iss' in stored && typeof stored.iss !== 'boolean')
      || ('oceanRelief' in stored && typeof stored.oceanRelief !== 'boolean')
      || ('clouds' in stored && typeof stored.clouds !== 'boolean')
      || ('weather' in stored && typeof stored.weather !== 'boolean')
      || stored.brightness < 0.02 || stored.brightness > 0.3) {
      throw new Error('Invalid saved settings');
    }
    const weatherOverlay = 'weatherOverlay' in stored ? stored.weatherOverlay
      : 'weather' in stored && stored.weather ? 'wind'
        : 'clouds' in stored && stored.clouds ? 'clouds' : defaults.weatherOverlay;
    if (weatherOverlay !== 'none' && weatherOverlay !== 'wind' && weatherOverlay !== 'clouds' && weatherOverlay !== 'storms') {
      throw new Error('Invalid saved weather overlay');
    }
    settings = {
      lights: stored.lights,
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
  storms.updateCenterLongitude(solarPosition(displayed).longitude);
}

async function draw() {
  pendingDraws++;
  const date = new Date(displayed);
  try {
    await ensureTimezones();
    if (await renderer.draw(date, settings.lights, settings.brightness, settings.oceanRelief)) {
      renderedDate = date;
      const centerLongitude = solarPosition(date).longitude;
      clouds.draw(centerLongitude, canvas.width, canvas.height, solarPosition(date).latitude, settings.brightness);
      weatherSystems.draw(centerLongitude, canvas.width);
      timezones?.draw(centerLongitude, canvas.width, canvas.height);
      worldClock.setCenterLongitude(centerLongitude);
      cities.updateCenterLongitude(centerLongitude);
      iss.update(displayed, centerLongitude, canvas.width, canvas.height);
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
const clouds = initCloudLayer(notify);
const weatherSystems = initWeatherSystems();
element('about-toggle').onclick = () => {
  const opening = about.hidden;
  if (opening) storms.closePanel(false);
  panel(opening);
};
element('about-close').onclick = () => { panel(false); element('about-toggle').focus(); };
function updateSettingsUI() {
  lightsToggle.checked = settings.lights;
  citiesToggle.checked = settings.cities;
  issToggle.checked = settings.iss;
  brightness.value = String(settings.brightness);
  element('brightness-value').textContent = `${Math.round(settings.brightness * 100)}%`;
  autoHide.checked = settings.autoHide;
  oceanRelief.checked = settings.oceanRelief;
  weatherOptions[settings.weatherOverlay].checked = true;
}

function drawTextElement(
  context: CanvasRenderingContext2D,
  textElement: HTMLElement,
  reference: DOMRect,
  scale: number,
  top: number,
  shadow: boolean,
) {
  const bounds = textElement.getBoundingClientRect();
  const style = getComputedStyle(textElement);
  context.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize) * scale}px ${style.fontFamily}`;
  context.fillStyle = style.color;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.shadowColor = shadow ? '#000' : 'transparent';
  context.shadowBlur = shadow ? 5 * scale : 0;
  context.shadowOffsetY = shadow ? scale : 0;
  context.fillText(
    textElement.textContent ?? '',
    (bounds.left - reference.left) * scale,
    top + (bounds.top - reference.top + bounds.height / 2) * scale,
  );
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
}

lightsToggle.onchange = () => {
  settings.lights = lightsToggle.checked;
  saveSettings();
  void draw();
};
oceanRelief.onchange = () => {
  settings.oceanRelief = oceanRelief.checked;
  saveSettings();
  void draw();
};
function enableWeather(overlay: WeatherOverlay, enabled: boolean) {
  if (overlay === 'clouds') clouds.setEnabled(enabled);
  if (overlay === 'wind') weatherSystems.setEnabled(enabled);
  if (overlay === 'storms') storms.setEnabled(enabled);
}

for (const overlay of ['none', 'wind', 'clouds', 'storms'] as const) {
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
element('screenshot').onclick = () => {
  if (!renderer.ready || !renderedDate) { notify('Wait for the map to finish rendering before saving.'); return; }
  const imageDate = new Date(renderedDate);
  const mapBounds = canvas.getBoundingClientRect();
  const scale = canvas.width / mapBounds.width;
  const stripHeight = 0;
  const markers = element('storm-markers').querySelectorAll<HTMLButtonElement>('.storm-marker');
  const cityMarkers = cities.visibleMarkers();
  const captionLines = [
    `GeoClock | ${element('local-time').textContent} | ${element('utc-time').textContent} | ${dateFormat.format(imageDate)} UTC`,
    'NASA Blue Marble seasonal atlas (2004) / Black Marble night lights (2016). Not live weather.',
    ...clouds.caption,
    ...weatherSystems.caption,
    'Date Line: Natural Earth. Time-zone lookup: Timezone Boundary Builder / OpenStreetMap contributors (ODbL).',
    ...(element('iss-status').textContent?.startsWith('ISS estimated position:')
      ? ['ISS estimated ground track: CelesTrak / Where the ISS at? orbital elements / satellite.js.'] : []),
    ...(settings.oceanRelief ? ['Ocean-floor relief: NOAA NCEI ETOPO 2022.'] : []),
    ...(markers.length ? ['Storm markers: NASA EONET reported positions, not storm footprints or forecasts.'] : []),
    ...(cityMarkers.length ? ["City clocks use each city's IANA time zone."] : []),
  ];
  const captionLineHeight = 18;
  const captionHeight = 24 + captionLines.length * captionLineHeight;
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = canvas.width;
  exportCanvas.height = canvas.height + stripHeight + captionHeight;
  const ctx = exportCanvas.getContext('2d');
  if (!ctx) { report('A canvas is unavailable for exporting the image.'); return; }
  ctx.fillStyle = '#080e18';
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  ctx.drawImage(canvas, 0, stripHeight);
  if (!element<HTMLCanvasElement>('cloud-layer').hidden) {
    ctx.drawImage(element<HTMLCanvasElement>('cloud-layer'), 0, stripHeight);
  }
  weatherSystems.drawExport(ctx, canvas.width, canvas.height, scale);
  ctx.drawImage(element<HTMLCanvasElement>('date-line'), 0, stripHeight);
  if (!element<HTMLCanvasElement>('iss-track').hidden) {
    ctx.drawImage(element<HTMLCanvasElement>('iss-track'), 0, stripHeight);
  }
  ctx.fillStyle = '#080e18';
  ctx.strokeStyle = '#fff1cc';
  ctx.lineWidth = scale;
  for (const marker of markers) {
    const bounds = marker.getBoundingClientRect();
    const x = (bounds.left + bounds.width / 2 - mapBounds.left) * scale;
    const y = stripHeight + (bounds.top + bounds.height / 2 - mapBounds.top) * scale;
    ctx.beginPath();
    ctx.arc(x, y, 7 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8a657';
    ctx.beginPath();
    ctx.arc(x, y, 5 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#080e18';
  }
  for (const { dot, label } of cityMarkers) {
    const style = getComputedStyle(label);
    if (style.visibility === 'visible') {
      const bounds = label.getBoundingClientRect();
      const x = (bounds.left - mapBounds.left) * scale;
      const y = stripHeight + (bounds.top - mapBounds.top) * scale;
      const width = bounds.width * scale;
      const height = bounds.height * scale;
      ctx.fillStyle = style.backgroundColor;
      ctx.strokeStyle = style.borderTopColor;
      ctx.lineWidth = Number.parseFloat(style.borderTopWidth) * scale;
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, Number.parseFloat(style.borderTopLeftRadius) * scale);
      ctx.fill();
      ctx.stroke();
      ctx.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize) * scale}px ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label.textContent ?? '',
        x + (Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft)) * scale,
        y + height / 2);
    }

    const dotBounds = dot.getBoundingClientRect();
    const dotStyle = getComputedStyle(dot);
    ctx.fillStyle = dotStyle.backgroundColor;
    ctx.strokeStyle = dotStyle.borderTopColor;
    ctx.lineWidth = Number.parseFloat(dotStyle.borderTopWidth) * scale;
    ctx.beginPath();
    ctx.arc((dotBounds.left + dotBounds.width / 2 - mapBounds.left) * scale,
      stripHeight + (dotBounds.top + dotBounds.height / 2 - mapBounds.top) * scale,
      (dotBounds.width * scale - ctx.lineWidth) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  const clockOverlay = element('map-clock-overlay');
  const clockBounds = clockOverlay.getBoundingClientRect();
  const clockTop = stripHeight + (clockBounds.top - mapBounds.top) * scale;
  const gradient = ctx.createLinearGradient(0, clockTop, 0, stripHeight + canvas.height);
  gradient.addColorStop(0, 'rgba(5, 8, 11, 0)');
  gradient.addColorStop(1, 'rgba(5, 8, 11, 0.79)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, clockTop, exportCanvas.width, stripHeight + canvas.height - clockTop);
  for (const id of ['local-time', 'utc-time', 'local-date']) {
    drawTextElement(ctx, element(id), mapBounds, scale, stripHeight, true);
  }

  const location = element('location');
  if (location.textContent) {
    const bounds = location.getBoundingClientRect();
    const x = (bounds.left - mapBounds.left) * scale;
    const y = stripHeight + (bounds.top - mapBounds.top) * scale;
    const width = bounds.width * scale;
    const height = bounds.height * scale;
    ctx.fillStyle = '#080e18df';
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 5 * scale);
    ctx.fill();
    const style = getComputedStyle(location);
    ctx.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize) * scale}px ${style.fontFamily}`;
    ctx.fillStyle = style.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(location.textContent, x + Number.parseFloat(style.paddingLeft) * scale, y + height / 2);
  }

  ctx.fillStyle = '#d7e4ea';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const captionTop = stripHeight + canvas.height;
  captionLines.forEach((line, index) => {
    ctx.fillStyle = index === 0 ? '#d7e4ea' : '#8b9fac';
    ctx.fillText(line, 15, captionTop + 12 + index * captionLineHeight);
  });
  exportCanvas.toBlob((blob) => {
    if (!blob) { report('The image could not be exported.'); return; }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `geoclock-${imageDate.toISOString().replaceAll(':', '-')}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
};
canvas.onclick = (event) => {
  if (!renderedDate) return;
  const rect = canvas.getBoundingClientRect();
  const latitude = 90 - (event.clientY - rect.top) / rect.height * 180;
  const sun = solarPosition(renderedDate);
  const longitude = longitudeAtMapFraction((event.clientX - rect.left) / rect.width, sun.longitude);
  const elevation = solarElevation(latitude, longitude, sun);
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
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  renderer.ready = false;
  renderedDate = null;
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
  const key = event.key.toLowerCase();
  const weather = key === 'w' ? 'wind' : key === 'c' ? 'clouds' : undefined;
  if (weather) {
    event.preventDefault();
    weatherOptions[settings.weatherOverlay === weather ? 'none' : weather].click();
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
cities.setEnabled(settings.cities);
iss.setEnabled(settings.iss);
enableWeather(settings.weatherOverlay, true);
wake();
void draw();
setInterval(() => {
  if (document.hidden) return;
  const now = performance.now();
  updateTime();
  if (renderedDate) iss.update(displayed, solarPosition(renderedDate).longitude, canvas.width, canvas.height);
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
