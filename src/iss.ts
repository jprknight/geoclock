import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec, type SatRec } from 'satellite.js';
import { element } from './dom';
import { strokeWrappedMapPath } from './map-path';
import { mapFractionAtLongitude } from './solar';

export const ISS_FEED = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
const ISS_FALLBACK_FEED = 'https://api.wheretheiss.at/v1/satellites/25544/tles?format=text';
const REFRESH_MS = 30 * 60_000;
const MAX_AGE_MS = 3 * 86_400_000;

function parseElements(text: string): SatRec {
  const lines = text.split(/\r?\n/u).map((line) => line.trimEnd());
  const first = lines.find((line) => line.startsWith('1 25544'));
  const second = lines.find((line) => line.startsWith('2 25544'));
  if (!first || !second || first.length < 69 || second.length < 69) throw new Error('Invalid ISS orbital elements.');
  const record = twoline2satrec(first, second);
  if (!Number.isFinite(record.jdsatepoch) || !Number.isFinite(record.no) || record.no <= 0) {
    throw new Error('Invalid ISS orbital elements.');
  }
  return record;
}

function position(record: SatRec, date: Date) {
  const result = propagate(record, date);
  if (!result?.position) throw new Error('ISS position could not be calculated.');
  const point = eciToGeodetic(result.position, gstime(date));
  const latitude = degreesLat(point.latitude);
  const longitude = degreesLong(point.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('ISS position is invalid.');
  return { latitude, longitude };
}

export function initIssLayer(notify: (message: string) => void) {
  const canvas = element<HTMLCanvasElement>('iss-track');
  const status = element('iss-status');
  const toggle = element<HTMLInputElement>('iss-toggle');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for ISS tracking.');
  const ctx = context;
  canvas.width = 1440;
  canvas.height = 720;
  let enabled = false;
  let record: SatRec | undefined;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fetchError = '';
  let source = 'cached orbital elements';
  let lastSecond = NaN;
  let lastCenter = NaN;

  function setStatus(message: string) {
    status.textContent = message;
    canvas.setAttribute('aria-label', message);
  }

  async function refresh() {
    if (!enabled) return;
    request = new AbortController();
    const active = request;
    try {
      const failures: unknown[] = [];
      for (const [url, provider] of [[ISS_FEED, 'CelesTrak'], [ISS_FALLBACK_FEED, 'Where the ISS at?']]) {
        try {
          const response = await fetch(url, {
            signal: AbortSignal.any([active.signal, AbortSignal.timeout(15_000)]),
          });
          if (!response.ok) throw new Error(`${provider} returned HTTP ${response.status}.`);
          const text = await response.text();
          const next = parseElements(text);
          if (Math.abs(Date.now() - (next.jdsatepoch - 2440587.5) * 86_400_000) > MAX_AGE_MS) {
            throw new Error(`${provider} orbital elements are too old or have a future epoch.`);
          }
          if (!enabled || request !== active) return;
          record = next;
          source = provider;
          fetchError = '';
          lastSecond = NaN;
          try { localStorage.setItem('geoclock-iss-elements', text); }
          catch (cause) { console.warn('ISS orbital elements could not be cached.', cause); }
          return;
        } catch (cause) {
          if (!enabled || request !== active) return;
          console.warn(`${provider} ISS feed unavailable.`, cause);
          failures.push(cause);
        }
      }
      throw new AggregateError(failures, 'All ISS orbital-element feeds failed.');
    } catch (cause) {
      if (!enabled || request !== active) return;
      fetchError = 'Unable to refresh ISS orbital elements.';
      console.warn(fetchError, cause);
      setStatus(`${fetchError} ${record ? 'Using cached elements if recent enough.' : 'ISS position unavailable.'}`);
      notify(fetchError);
    } finally {
      if (enabled && request === active) timer = setTimeout(() => { void refresh(); }, REFRESH_MS);
    }
  }

  function setEnabled(value: boolean) {
    enabled = value;
    toggle.checked = value;
    canvas.hidden = !value;
    if (!value) {
      request?.abort();
      request = undefined;
      clearTimeout(timer);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setStatus('ISS tracking is off.');
      return;
    }
    try {
      const saved = localStorage.getItem('geoclock-iss-elements');
      if (saved) record = parseElements(saved);
    } catch (cause) {
      console.warn('Cached ISS elements could not be restored.', cause);
    }
    lastSecond = NaN;
    setStatus('Loading ISS orbital elements.');
    void refresh();
  }

  toggle.onchange = () => setEnabled(toggle.checked);
  return {
    setEnabled,
    update(date: Date, centerLongitude: number, width = 1440, height = 720) {
      if (!enabled || !record) return;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        lastSecond = NaN;
      }
      const second = Math.floor(date.getTime() / 1000);
      if (second === lastSecond && centerLongitude === lastCenter) return;
      lastSecond = second;
      lastCenter = centerLongitude;
      const scale = width / 1440;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const epoch = (record.jdsatepoch - 2440587.5) * 86_400_000;
      const age = Math.abs(date.getTime() - epoch);
      if (age > MAX_AGE_MS) {
        setStatus('ISS orbital elements are more than three days from their epoch; position hidden.');
        return;
      }
      try {
        ctx.strokeStyle = '#ffdf55';
        ctx.lineWidth = 2.5 * scale;
        ctx.lineCap = 'round';
        ctx.setLineDash([scale, 7 * scale]);
        const track: [longitude: number, latitude: number][] = [];
        for (let minute = -30; minute <= 60; minute++) {
          const point = position(record, new Date(date.getTime() + minute * 60_000));
          track.push([point.longitude, point.latitude]);
        }
        strokeWrappedMapPath(ctx, track, centerLongitude);
        ctx.setLineDash([]);
        const point = position(record, date);
        const x = mapFractionAtLongitude(point.longitude, centerLongitude) * canvas.width;
        const y = (90 - point.latitude) / 180 * canvas.height;
        ctx.fillStyle = '#ffdf55';
        ctx.strokeStyle = '#101113';
        ctx.lineWidth = 2 * scale;
        ctx.beginPath();
        ctx.arc(x, y, 5 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = `bold ${14 * scale}px sans-serif`;
        ctx.lineWidth = 3 * scale;
        ctx.strokeText('ISS', x + (x > canvas.width - 35 * scale ? -31 : 9) * scale, y - 6 * scale);
        ctx.fillText('ISS', x + (x > canvas.width - 35 * scale ? -31 : 9) * scale, y - 6 * scale);
        const coords = `${Math.abs(point.latitude).toFixed(1)}°${point.latitude >= 0 ? 'N' : 'S'}, ${Math.abs(point.longitude).toFixed(1)}°${point.longitude >= 0 ? 'E' : 'W'}`;
        setStatus(`ISS estimated position: ${coords}. Orbital elements epoch ${new Date(epoch).toISOString()}. Source: ${source}. ${age > 86_400_000 ? 'Elements are over one day old. ' : ''}${fetchError}`.trim());
      } catch (cause) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        setStatus('ISS position could not be calculated from the current orbital elements.');
        console.warn('ISS propagation failed.', cause);
      }
    },
  };
}
