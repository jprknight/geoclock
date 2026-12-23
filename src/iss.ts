import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec, type SatRec } from 'satellite.js';
import { element } from './dom';
import { mapFractionAtLongitude } from './solar';

export const ISS_FEED = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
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
    const timeout = setTimeout(() => active.abort(), 15_000);
    try {
      const response = await fetch(ISS_FEED, { signal: active.signal });
      if (!response.ok) throw new Error(`CelesTrak returned HTTP ${response.status}.`);
      const text = await response.text();
      const next = parseElements(text);
      if (Math.abs(Date.now() - (next.jdsatepoch - 2440587.5) * 86_400_000) > MAX_AGE_MS) {
        throw new Error('CelesTrak orbital elements are too old or have a future epoch.');
      }
      if (!enabled || request !== active) return;
      record = next;
      fetchError = '';
      lastSecond = NaN;
      try { localStorage.setItem('geoclock-iss-elements', text); }
      catch (cause) { console.warn('ISS orbital elements could not be cached.', cause); }
    } catch (cause) {
      if (!enabled || request !== active) return;
      fetchError = 'Unable to refresh ISS orbital elements.';
      console.warn(fetchError, cause);
      setStatus(`${fetchError} ${record ? 'Using cached elements if recent enough.' : 'ISS position unavailable.'}`);
      notify(fetchError);
    } finally {
      clearTimeout(timeout);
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
    setStatus('Loading ISS orbital elements from CelesTrak.');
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
        ctx.beginPath();
        let previousX: number | undefined;
        for (let minute = -45; minute <= 45; minute++) {
          const point = position(record, new Date(date.getTime() + minute * 60_000));
          const x = mapFractionAtLongitude(point.longitude, centerLongitude) * canvas.width;
          const y = (90 - point.latitude) / 180 * canvas.height;
          if (previousX === undefined || Math.abs(x - previousX) > canvas.width / 2) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          previousX = x;
        }
        ctx.stroke();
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
        setStatus(`ISS estimated position: ${coords}. Orbital elements epoch ${new Date(epoch).toISOString()}. ${age > 86_400_000 ? 'Elements are over one day old. ' : ''}${fetchError}`.trim());
      } catch (cause) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        setStatus('ISS position could not be calculated from the current orbital elements.');
        console.warn('ISS propagation failed.', cause);
      }
    },
  };
}
