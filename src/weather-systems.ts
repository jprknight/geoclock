import { element } from './dom';
import { GFS_CYCLE_MS, loadGfsAnalysis } from './gfs-feed';
import { mapFractionAtLongitude } from './solar';
import { MAX_SYSTEMS_PER_HEMISPHERE, type Offset, type WeatherAnalysis, type WeatherLow } from './weather-analysis';

const CACHE = 'geoclock-gfs-weather-v1';
const REFRESH_MS = 15 * 60_000;
const STALE_MS = 2 * GFS_CYCLE_MS;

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
    || !Array.isArray(frame.lows) || frame.lows.length > 2 * MAX_SYSTEMS_PER_HEMISPHERE || !frame.lows.every(isLow)) {
    throw new Error('Invalid saved NOAA GFS analysis.');
  }
  return { time: frame.time, lows: frame.lows };
}

function paint(context: CanvasRenderingContext2D, analysis: WeatherAnalysis, longitude: number, width: number, height: number, scale: number) {
  context.save();
  context.lineJoin = 'round';
  context.textBaseline = 'middle';
  for (const low of analysis.lows) {
    const center = mapFractionAtLongitude(low.longitude, longitude) * width;
    const y = (90 - low.latitude) * height / 180;
    for (const offset of [-width, 0, width]) {
      const x = center + offset;
      for (const [i, ring] of low.contours.entries()) {
        context.beginPath();
        ring.forEach(([lon, lat], index) => {
          const pointX = x + lon * width / 360;
          const pointY = y - lat * height / 180;
          if (index === 0) context.moveTo(pointX, pointY);
          else context.lineTo(pointX, pointY);
        });
        context.closePath();
        context.strokeStyle = '#091523b8';
        context.lineWidth = 2.4 * scale;
        context.stroke();
        context.strokeStyle = i === 0 ? '#99e5f6d4' : '#99e5f699';
        context.lineWidth = 1.1 * scale;
        context.stroke();
      }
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
  const status = element('weather-status');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is unavailable for weather systems.');
  const context = ctx;
  let enabled = false;
  let current: WeatherAnalysis | undefined;
  let refreshError = false;
  let cacheError = '';
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let longitude = 0;
  let renderWidth = 0;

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
    badge.dataset.stale = String(Boolean(stale));
    canvas.hidden = !enabled || !current?.lows.length;
    const label = `${description}. L marks a modeled low; numbers are hPa.`;
    if (!canvas.hidden && canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label);
  }

  function render() {
    if (!enabled || !current?.lows.length || !renderWidth) return;
    const width = Math.min(1440, renderWidth);
    const height = width / 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    const cssWidth = canvas.clientWidth || width;
    paint(context, current, longitude, width, height, width / cssWidth);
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
        try { current = readCache(); }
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
      if (enabled && current?.lows.length) paint(ctx, current, longitude, width, height, scale);
    },
    get caption(): string[] {
      return enabled && current ? [status.textContent ?? '',
        'NOAA GFS modeled pressure and wind: selected low centers (hPa), not storm warnings.'] : [];
    },
  };
}
