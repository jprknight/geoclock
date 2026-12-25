import { element } from './dom';
import { mapPosition, WORLD_VIEW, type MapView } from './map-view';
import { initPrecipitationRadar, radarSector } from './precipitation-radar';
import { canadaRadarAvailable, initCanadaRadar } from './precipitation-canada';

const SERVICE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const LAYER = 'IMERG_Precipitation_Rate_30min/default';
const HOUR = 60 * 60_000;
const INTERVAL = HOUR / 2;
const MAX_AGE = 24 * HOUR;
const STALE_AGE = 8 * HOUR;
const REFRESH = 15 * 60_000;
const TILE = 512;
// The GIBS 2km matrix at zoom 2 pads its last row and column; each tile spans 81 degrees.
const COLUMNS = 5, ROWS = 3;
const WORLD_WIDTH = 360 / 81 * TILE;
const FRAME_WIDTH = Math.ceil(WORLD_WIDTH / 2) * 2;
const utc = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');
const cacheName = `geoclock-precipitation-v1-${import.meta.env.BASE_URL}`;
const cacheKey = new URL(`${import.meta.env.BASE_URL}precipitation-frame`, location.origin);
type Frame = { time: number; image: CanvasImageSource };
const recent = (time: number, now: number) => time <= now && now - time < MAX_AGE;

async function get(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`NASA GIBS returned HTTP ${response.status}`);
  return response;
}

async function latestObservation(now: number, signal: AbortSignal) {
  const end = Math.floor(now / INTERVAL) * INTERVAL;
  const url = `${SERVICE}/1.0.0/${LAYER}/2km/all/${utc(end - MAX_AGE)}--${utc(end)}.xml`;
  const xml = new DOMParser().parseFromString(await (await get(url, signal)).text(), 'application/xml');
  if (xml.documentElement.localName !== 'Domains') throw new Error('Invalid NASA GIBS time domain.');
  const times = new Set<number>();
  for (const domain of xml.querySelectorAll('DimensionDomain > Domain')) {
    for (const entry of (domain.textContent ?? '').trim().split(/[\s,]+/)) {
      const [start, stop, step] = entry.split('/');
      const last = Date.parse(stop ?? start);
      if (!recent(last, now)) continue;
      times.add(last);
      if (step === 'PT30M') {
        const earliest = Math.max(Date.parse(start), now - MAX_AGE + 1);
        for (let time = last - INTERVAL; time >= earliest; time -= INTERVAL) times.add(time);
      }
    }
  }
  const latest = Math.max(...times);
  if (!Number.isFinite(latest)) throw new Error('NASA GIBS has no precipitation observation in the past 24 hours.');
  return { latest, history: [latest - 2 * HOUR, latest - HOUR].filter((time) => times.has(time)) };
}

async function loadFrame(time: number, signal: AbortSignal) {
  const frame = document.createElement('canvas');
  frame.width = FRAME_WIDTH;
  frame.height = frame.width / 2;
  const context = frame.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for precipitation imagery.');
  await Promise.all(Array.from({ length: ROWS * COLUMNS }, async (_, index) => {
    const row = Math.floor(index / COLUMNS), col = index % COLUMNS;
    const url = `${SERVICE}/${LAYER}/${utc(time)}/2km/2/${row}/${col}.png`;
    const tile = await createImageBitmap(await (await get(url, signal)).blob());
    try {
      signal.throwIfAborted();
      if (tile.width !== TILE || tile.height !== TILE) throw new Error('NASA GIBS tile dimensions changed.');
      context.drawImage(tile, col * TILE, row * TILE);
    } finally { tile.close(); }
  }));
  return frame;
}

async function restoreFrame() {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(cacheKey.href);
  if (!saved) return;
  const time = Date.parse(saved.headers.get('X-Observation-Time') ?? '');
  if (!recent(time, Date.now())) {
    await cache.delete(cacheKey.href);
    return;
  }
  const image = await createImageBitmap(await saved.blob());
  if (image.width !== FRAME_WIDTH || image.height !== FRAME_WIDTH / 2) {
    image.close();
    await cache.delete(cacheKey.href);
    throw new Error('Cached precipitation has invalid dimensions.');
  }
  return { time, image };
}

async function saveFrame(time: number, image: HTMLCanvasElement) {
  const blob = await new Promise<Blob>((resolve, reject) =>
    image.toBlob((result) => result ? resolve(result) : reject(new Error('Could not encode precipitation.')), 'image/png'));
  const cache = await caches.open(cacheName);
  await cache.put(cacheKey.href, new Response(blob, {
    headers: { 'Content-Type': 'image/png', 'X-Observation-Time': utc(time) },
  }));
}

export function initPrecipitation() {
  const canvas = element<HTMLCanvasElement>('precipitation-layer');
  const badge = element('precipitation-observation');
  const legend = element('precipitation-legend');
  const radarLegend = element('radar-legend');
  const canadaLegend = element('canada-radar-legend');
  const canadaLegendImage = element<HTMLImageElement>('canada-radar-legend-image');
  const loopButton = element<HTMLButtonElement>('precipitation-loop');
  const loopStatus = element('precipitation-loop-status');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for precipitation.');
  const ctx = context;
  let enabled = false, failed = false, restoring = false;
  let restored = false;
  let current: Frame | undefined;
  let history: number[] = [];
  let loop: AbortController | undefined;
  let loopTimer: ReturnType<typeof setTimeout> | undefined;
  let playbackFrame: Frame | undefined;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let view = WORLD_VIEW, renderWidth = 0;
  let radarView: MapView | undefined;
  let canadaView: MapView | undefined;
  const radar = initPrecipitationRadar(() => {
    if (loop && (radar.current() || canadaRadar.current())) stopLoop();
    else render();
  });
  const canadaRadar = initCanadaRadar(() => {
    if (loop && (radar.current() || canadaRadar.current())) stopLoop();
    else render();
  });

  function setCurrent(next?: Frame) {
    if (current?.image instanceof ImageBitmap) current.image.close();
    current = next;
  }

  function render() {
    if (current && !recent(current.time, Date.now())) {
      setCurrent();
      history = [];
    }
    const offline = !navigator.onLine;
    const noaaRadar = enabled && radar.current();
    const ecccRadar = enabled && canadaRadar.current();
    const localRadar = noaaRadar || ecccRadar;
    const visible = enabled && !localRadar && (playbackFrame ?? current);
    const stale = Boolean(visible && (offline || failed || Date.now() - visible.time >= STALE_AGE));
    const imergText = visible
      ? `NASA IMERG estimate: ${utc(visible.time).slice(0, 16).replace('T', ' ')} UTC${stale ? ' · Stale' : ''}${offline ? ' · Offline' : failed ? ' · Refresh failed' : ''}`
      : restoring ? 'Checking saved precipitation...' : offline ? 'Precipitation unavailable offline.' : failed ? 'NASA IMERG unavailable; retrying.' : 'Loading NASA IMERG precipitation...';
    const fallback = !localRadar && (radar.fallback() || canadaRadar.fallback());
    const text = localRadar ? `${ecccRadar ? 'ECCC radar + model' : 'NOAA radar scan'}: ${utc(localRadar.time).slice(0, 16).replace('T', ' ')} UTC`
      : fallback ? `${fallback} · ${imergText}` : imergText;
    if (enabled && badge.textContent !== text) badge.textContent = text;
    badge.hidden = !enabled;
    badge.dataset.stale = String(stale);
    legend.hidden = !visible;
    radarLegend.hidden = !noaaRadar;
    canadaLegend.hidden = !ecccRadar;
    if (ecccRadar && !canadaLegendImage.src) canadaLegendImage.src = 'https://geo.weather.gc.ca/geomet?version=1.3.0&service=WMS&request=GetLegendGraphic&sld_version=1.1.0&layer=Radar_1km_SfcPrecipType&format=image%2Fpng&STYLE=SfcPrecipType_Dis';
    canvas.hidden = !localRadar && !visible;
    const canvasLabel = ecccRadar ? 'ECCC radar and model estimated precipitation type; gaps may be outside coverage'
      : noaaRadar ? 'NOAA weather radar reflectivity' : 'NASA IMERG satellite-estimated precipitation over land and oceans';
    if (canvas.getAttribute('aria-label') !== canvasLabel) canvas.setAttribute('aria-label', canvasLabel);
    loopButton.hidden = !visible || offline || (!loop && !history.length);
    loopStatus.hidden = !enabled || Boolean(localRadar) || !loopStatus.textContent;
    if (canvas.hidden || !renderWidth) return;
    const width = Math.min(2560, renderWidth);
    const height = width / 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    if (localRadar) {
      ctx.drawImage(localRadar.image, 0, 0, width, height);
      return;
    }
    if (!visible) return;
    const origin = mapPosition(view, -180, 90);
    const x = Math.round(origin.x * width);
    const y = origin.y * height;
    const worldWidth = width * view.zoom;
    const worldHeight = height * view.zoom;
    for (const left of [x - worldWidth, x, x + worldWidth]) {
      if (left >= width || left + worldWidth <= 0) continue;
      ctx.drawImage(visible.image, 0, 0, WORLD_WIDTH, WORLD_WIDTH / 2, left, y, worldWidth, worldHeight);
    }
  }

  function stopLoop(message = '') {
    loop?.abort();
    loop = undefined;
    clearTimeout(loopTimer);
    playbackFrame = undefined;
    loopButton.textContent = 'Play recent rain and snow';
    loopStatus.textContent = message;
    render();
  }

  async function startLoop() {
    if (!enabled || document.hidden || !navigator.onLine || !current || !history.length || radar.current() || canadaRadar.current()) return;
    const controller = new AbortController();
    loop = controller;
    loopButton.textContent = 'Stop precipitation playback';
    loopStatus.textContent = 'Loading earlier precipitation...';
    render();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    try {
      const frames: Frame[] = [];
      for (const time of history) frames.push({ time, image: await loadFrame(time, signal) });
      signal.throwIfAborted();
      loopStatus.textContent = 'Recent precipitation playback';
      function next() {
        const frame = frames.shift();
        if (!frame) { stopLoop(); return; }
        playbackFrame = frame;
        render();
        loopTimer = setTimeout(next, 900);
      }
      next();
    } catch (cause) {
      if (loop !== controller) return;
      console.warn('NASA IMERG precipitation playback could not be loaded.', cause);
      stopLoop('Earlier precipitation unavailable; showing the latest frame.');
    }
  }

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
    stopLoop();
  }

  async function refresh() {
    if (!enabled || restoring || request || document.hidden || !navigator.onLine) return;
    clearTimeout(timer);
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    try {
      const observation = await latestObservation(Date.now(), signal);
      const time = observation.latest;
      if (!current || time > current.time) {
        const image = await loadFrame(time, signal);
        signal.throwIfAborted();
        setCurrent({ time, image });
        history = observation.history;
        failed = false;
        render();
        if ('caches' in window) {
          try { await saveFrame(time, image); }
          catch (cause) { console.warn('Precipitation could not be saved for offline use.', cause); }
        }
      }
      if (request !== controller) return;
      if (current?.time === time) history = observation.history;
      failed = false;
    } catch (cause) {
      if (request !== controller) return;
      console.warn('NASA IMERG precipitation could not be loaded.', cause);
      failed = true;
    } finally {
      if (request === controller) {
        request = undefined;
        controller.abort();
        render();
        if (!document.hidden) timer = setTimeout(() => { void refresh(); }, REFRESH);
      }
    }
  }

  async function enable() {
    if (!restored && !restoring && 'caches' in window) {
      restoring = true;
      render();
      try {
        const saved = await restoreFrame();
        if (saved) setCurrent(saved);
      } catch (cause) {
        console.warn('Saved precipitation could not be restored.', cause);
      } finally {
        restoring = false;
        restored = true;
        render();
      }
    }
    void refresh();
  }

  loopButton.onclick = () => { if (loop) stopLoop(); else void startLoop(); };
  window.addEventListener('online', () => { render(); void refresh(); });
  window.addEventListener('offline', cancel);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
    else { render(); void refresh(); }
  });

  return {
    setEnabled(value: boolean) {
      enabled = value;
      radar.setView(enabled ? radarView : undefined);
      canadaRadar.setView(enabled ? canadaView : undefined);
      if (!value) cancel();
      else { render(); void enable(); }
    },
    draw(next: MapView, earthWidth: number, countryCode?: string) {
      view = next;
      renderWidth = earthWidth;
      radarView = countryCode === 'USA' && radarSector(view) ? view : undefined;
      canadaView = countryCode === 'CAN' && canadaRadarAvailable(view) ? view : undefined;
      radar.setView(enabled ? radarView : undefined);
      canadaRadar.setView(enabled ? canadaView : undefined);
      if (enabled) render();
    },
  };
}
