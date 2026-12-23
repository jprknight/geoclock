import { element } from './dom';
import { GFS_CYCLE_MS, loadGfsAnalysis } from './gfs-feed';
import { mapFractionAtLongitude } from './solar';
import { MAX_SYSTEMS_PER_HEMISPHERE, type Offset, type WeatherAnalysis, type WeatherLow } from './weather-analysis';
import { GRID_HEIGHT, GRID_WIDTH } from './gfs-grib';
import { decodeWind, WIND_LEGEND, windColor } from './weather-wind';

const CACHE = 'geoclock-gfs-weather-v2';
const REFRESH_MS = 15 * 60_000;
const STALE_MS = 2 * GFS_CYCLE_MS;
const WIND_SCALE = 3;

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isRing(value: unknown): value is Offset[] {
  return Array.isArray(value) && value.length >= 4 && value.length <= 512
    && value.every((point: unknown) => Array.isArray(point) && point.length === 2
      && inRange(point[0], -90, 90) && inRange(point[1], -10, 10));
}

function isLow(value: unknown): value is WeatherLow {
  return value !== null && typeof value === 'object'
    && 'latitude' in value && inRange(value.latitude, -78, 78)
    && 'longitude' in value && inRange(value.longitude, -180, 180)
    && 'pressure' in value && inRange(value.pressure, 800, 1150)
    && 'contours' in value && Array.isArray(value.contours) && value.contours.length >= 1
    && value.contours.length <= 2 && value.contours.every(isRing);
}

function readCache(): WeatherAnalysis | undefined {
  const saved = localStorage.getItem(CACHE);
  if (!saved) return;
  const frame: unknown = JSON.parse(saved);
  if (frame === null || typeof frame !== 'object' || !('time' in frame)
    || !inRange(frame.time, 0, Date.now()) || frame.time % GFS_CYCLE_MS !== 0 || !('lows' in frame)
    || !Array.isArray(frame.lows) || frame.lows.length > 2 * MAX_SYSTEMS_PER_HEMISPHERE || !frame.lows.every(isLow)
    || !('wind' in frame) || typeof frame.wind !== 'string'
    || frame.wind.length !== Math.ceil(GRID_WIDTH * GRID_HEIGHT / 3) * 4) {
    throw new Error('Invalid saved NOAA GFS analysis.');
  }
  return { time: frame.time, lows: frame.lows, wind: frame.wind };
}

function paint(context: CanvasRenderingContext2D, analysis: WeatherAnalysis, wind: HTMLCanvasElement,
  longitude: number, width: number, height: number, scale: number) {
  context.save();
  const origin = mapFractionAtLongitude(0, longitude) * width;
  for (const offset of [-width, 0, width]) {
    const left = origin + offset;
    context.save();
    context.beginPath();
    context.rect(left, 0, width, height);
    context.clip();
    context.drawImage(wind, left - width / GRID_WIDTH / WIND_SCALE / 2, -height / 180 / WIND_SCALE / 2,
      width + width / GRID_WIDTH / WIND_SCALE, height + height / 180 / WIND_SCALE);
    context.restore();
  }
  context.textBaseline = 'middle';
  for (const low of analysis.lows) {
    const center = mapFractionAtLongitude(low.longitude, longitude) * width;
    const y = (90 - low.latitude) * height / 180;
    for (const offset of [-width, 0, width]) {
      const x = center + offset;
      context.font = `700 ${12 * scale}px sans-serif`;
      context.fillStyle = '#c9f3ff';
      context.strokeStyle = '#091523';
      context.lineWidth = 2.5 * scale;
      context.textAlign = 'center';
      context.strokeText('L', x, y);
      context.fillText('L', x, y);
      context.textAlign = 'left';
      context.font = `600 ${10 * scale}px sans-serif`;
      context.strokeText(String(low.pressure), x + 6 * scale, y);
      context.fillText(String(low.pressure), x + 6 * scale, y);
    }
  }
  context.restore();
}

export function initWeatherSystems() {
  const canvas = element<HTMLCanvasElement>('weather-layer');
  const badge = element('weather-observation');
  const legend = element('weather-legend');
  const status = element('weather-status');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is unavailable for weather systems.');
  const context = ctx;
  const windCanvas = document.createElement('canvas');
  windCanvas.width = GRID_WIDTH * WIND_SCALE + 1;
  windCanvas.height = (GRID_HEIGHT - 1) * WIND_SCALE + 1;
  const windCtx = windCanvas.getContext('2d');
  if (!windCtx) throw new Error('A canvas is unavailable for NOAA wind speeds.');
  const windContext = windCtx;
  let enabled = false;
  let current: WeatherAnalysis | undefined;
  let refreshError = false;
  let cacheError = '';
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let longitude = 0;
  let renderWidth = 0;

  function prepareWind(encoded: string) {
    const speeds = decodeWind(encoded);
    const pixels = windContext.createImageData(windCanvas.width, windCanvas.height);
    for (let y = 0; y < windCanvas.height; y++) {
      const row = Math.floor(y / WIND_SCALE), next = Math.min(row + 1, GRID_HEIGHT - 1), ty = y / WIND_SCALE - row;
      for (let x = 0; x < windCanvas.width; x++) {
        const col = Math.floor(x / WIND_SCALE), tx = x / WIND_SCALE - col;
        const left = col % GRID_WIDTH, right = (col + 1) % GRID_WIDTH;
        const speed = (speeds[row * GRID_WIDTH + left] * (1 - tx) + speeds[row * GRID_WIDTH + right] * tx) * (1 - ty)
          + (speeds[next * GRID_WIDTH + left] * (1 - tx) + speeds[next * GRID_WIDTH + right] * tx) * ty;
        pixels.data.set(windColor(speed), (y * windCanvas.width + x) * 4);
      }
    }
    windContext.putImageData(pixels, 0, 0);
  }

  function updateStatus() {
    const offline = !navigator.onLine;
    const stale = current && (offline || refreshError || Date.now() >= current.time + STALE_MS);
    const timestamp = current ? new Date(current.time).toISOString().slice(0, 16).replace('T', ' ') : '';
    const analysisStatus = current
      ? `${timestamp} UTC${current.lows.length === 0 ? ' · No qualifying lows' : ''}${stale ? ' · Stale' : ''}${offline ? ' · Offline' : ''}${refreshError ? ' · Refresh failed' : ''}` : '';
    const message = !enabled ? 'Weather systems are off.'
      : current ? `NOAA GFS analysis: ${analysisStatus}`
        : offline ? 'Weather systems unavailable offline; no saved analysis.'
          : refreshError ? 'NOAA GFS analysis unavailable; retrying.' : 'Checking NOAA GFS analysis…';
    const badgeText = enabled && current ? `GFS: ${analysisStatus}` : message;
    const details = enabled && current?.lows.length
      ? ` · ${current.lows.length} selected ${current.lows.length === 1 ? 'low' : 'lows'}` : '';
    const description = message + details + (enabled && cacheError ? ` · ${cacheError}` : '');
    if (status.textContent !== description) status.textContent = description;
    if (badge.textContent !== badgeText) badge.textContent = badgeText;
    badge.hidden = !enabled;
    legend.hidden = !enabled || !current;
    badge.dataset.stale = String(Boolean(stale));
    canvas.hidden = !enabled || !current;
    const label = `${description}. ${WIND_LEGEND}. L marks a modeled low; numbers are hPa.`;
    if (!canvas.hidden && canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label);
  }

  function render() {
    if (!enabled || !current || !renderWidth) return;
    const width = Math.min(1440, renderWidth);
    const height = width / 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    const cssWidth = canvas.clientWidth || width;
    paint(context, current, windCanvas, longitude, width, height, width / cssWidth);
  }

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  async function refresh() {
    if (!enabled || request || document.hidden || !navigator.onLine) return;
    clearTimeout(timer);
    const controller = new AbortController();
    request = controller;
    try {
      const next = await loadGfsAnalysis(Date.now(), current?.time,
        AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]));
      if (request !== controller) return;
      if (next) {
        prepareWind(next.wind);
        current = next;
        try {
          localStorage.setItem(CACHE, JSON.stringify(next));
          cacheError = '';
        } catch (cause) {
          console.warn('NOAA GFS analysis could not be saved.', cause);
          cacheError = 'Could not save this analysis for offline use';
        }
      }
      refreshError = false;
      updateStatus();
      if (next) render();
    } catch (cause) {
      if (request !== controller) return;
      console.warn('NOAA GFS analysis could not be loaded.', cause);
      refreshError = true;
      updateStatus();
    } finally {
      if (request === controller) {
        request = undefined;
        controller.abort();
        if (!document.hidden) timer = setTimeout(() => { void refresh(); }, REFRESH_MS);
      }
    }
  }

  window.addEventListener('online', () => { void refresh(); });
  window.addEventListener('offline', () => { cancel(); updateStatus(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else { updateStatus(); void refresh(); }
  });

  return {
    setEnabled(value: boolean) {
      enabled = value;
      if (!value) {
        cancel();
        refreshError = false;
      } else if (!current) {
        try {
          const restored = readCache();
          if (restored) { prepareWind(restored.wind); current = restored; }
        }
        catch (cause) {
          console.warn('Saved NOAA GFS analysis could not be restored.', cause);
          cacheError = 'Saved analysis could not be restored';
        }
      }
      updateStatus();
      if (value) { render(); void refresh(); }
    },
    draw(centerLongitude: number, earthWidth: number) {
      longitude = centerLongitude;
      renderWidth = earthWidth;
      updateStatus();
      render();
    },
    drawExport(ctx: CanvasRenderingContext2D, width: number, height: number, scale: number) {
      if (enabled && current) paint(ctx, current, windCanvas, longitude, width, height, scale);
    },
    get caption(): string[] {
      return enabled && current ? [status.textContent ?? '',
        'NOAA GFS modeled 10 m wind, not gusts or storm warnings; selected low centers in hPa.',
        WIND_LEGEND] : [];
    },
  };
}
