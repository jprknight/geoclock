import { element } from './dom';
import type { Storm } from './storm-feed';

const NOAA = 'https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/13/';
const FRAME_INTERVAL = 20 * 60_000;
const SCAN_INTERVAL = 10 * 60_000;
const FRAME_COUNT = 7;
const FRAME_SIZE = 678;
const CROP_SIZE = 160;
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });

function stormCrop({ latitude, longitude }: Storm) {
  const radians = Math.PI / 180;
  const lat = latitude * radians;
  const lon = (longitude + 137) * radians;
  if (Math.cos(lat) * Math.cos(lon) < 0.5) return;

  // GOES-18 ABI fixed-grid scan angles, used here to center a regional crop, not to georeference a map overlay.
  const equatorial = 6378137, polar = 6356752.31414, satellite = 42164160;
  const geocentric = Math.atan((polar / equatorial) ** 2 * Math.tan(lat));
  const radius = equatorial / Math.hypot(Math.cos(geocentric), equatorial / polar * Math.sin(geocentric));
  const sx = satellite - radius * Math.cos(geocentric) * Math.cos(lon);
  const sy = radius * Math.cos(geocentric) * Math.sin(lon);
  const sz = radius * Math.sin(geocentric);
  const x = Math.asin(sy / Math.hypot(sx, sy, sz));
  const y = Math.atan2(sz, sx);
  const left = Math.round((0.5 + x / 0.303744) * FRAME_SIZE - CROP_SIZE / 2);
  const top = Math.round((0.5 - y / 0.303744) * FRAME_SIZE - CROP_SIZE / 2);
  if (left < 0 || top < 0 || left + CROP_SIZE > FRAME_SIZE || top + CROP_SIZE > FRAME_SIZE - 16) return;
  return { left, top };
}

function frameUrl(time: number) {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const ordinal = Math.floor((time - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  const hhmm = date.toISOString().slice(11, 16).replace(':', '');
  return `${NOAA}${year}${String(ordinal).padStart(3, '0')}${hhmm}_GOES18-ABI-FD-13-678x678.jpg`;
}

export function initStormSatellite() {
  const player = element('storm-satellite');
  const toggle = element<HTMLButtonElement>('storm-satellite-toggle');
  const status = element('storm-satellite-status');
  const image = element<HTMLCanvasElement>('storm-satellite-image');
  const figure = element('storm-satellite-figure');
  const timestamp = element<HTMLTimeElement>('storm-satellite-time');
  const ctx = image.getContext('2d');
  if (!ctx) throw new Error('A canvas is unavailable for cyclone satellite imagery.');
  const context = ctx;
  type Frame = { time: number; image: ImageBitmap };
  let storm: Storm | undefined;
  let frames: Frame[] = [];
  let index = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let request: AbortController | undefined;

  function pause() {
    clearInterval(timer);
    timer = undefined;
    toggle.textContent = 'Play satellite loop';
  }

  function showFrame() {
    const frame = frames[index];
    context.drawImage(frame.image, 0, 0);
    timestamp.dateTime = new Date(frame.time).toISOString();
    timestamp.textContent = `${utc.format(frame.time)} UTC`;
  }

  function play() {
    showFrame();
    toggle.textContent = 'Pause satellite loop';
    timer = setInterval(() => {
      index = (index + 1) % frames.length;
      showFrame();
    }, 500);
  }

  async function load() {
    const crop = storm && stormCrop(storm);
    if (!crop || request) return;
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    status.textContent = 'Loading NOAA GOES-West infrared frames...';
    toggle.disabled = true;
    const loaded: Frame[] = [];
    try {
      // Allow for NOAA publishing latency and keep the number of full-disk downloads bounded.
      const end = Math.floor((Date.now() - FRAME_INTERVAL) / SCAN_INTERVAL) * SCAN_INTERVAL;
      for (let offset = FRAME_COUNT - 1; offset >= 0; offset--) {
        const time = end - offset * FRAME_INTERVAL;
        const response = await fetch(frameUrl(time), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (response.status === 404) continue;
        if (!response.ok) throw new Error(`NOAA returned HTTP ${response.status}`);
        const disk = await createImageBitmap(await response.blob());
        try {
          if (disk.width !== FRAME_SIZE || disk.height !== FRAME_SIZE) throw new Error('NOAA frame dimensions changed.');
          signal.throwIfAborted();
          loaded.push({ time, image: await createImageBitmap(disk, crop.left, crop.top, CROP_SIZE, CROP_SIZE) });
        } finally { disk.close(); }
      }
      signal.throwIfAborted();
      if (loaded.length < 2) throw new Error('NOAA returned fewer than two recent frames.');
      frames = loaded;
      index = 0;
      image.width = CROP_SIZE;
      image.height = CROP_SIZE;
      figure.hidden = false;
      status.textContent = loaded.length < FRAME_COUNT ? `${loaded.length} frames available; some NOAA scans are missing.` : '';
      if (document.hidden) showFrame();
      else play();
    } catch (cause) {
      if (!controller.signal.aborted) {
        console.warn('NOAA cyclone imagery could not be loaded.', cause);
        status.textContent = 'NOAA satellite loop unavailable. Try again later.';
      }
    } finally {
      if (frames !== loaded) loaded.forEach((frame) => frame.image.close());
      if (request === controller) {
        request = undefined;
        toggle.disabled = false;
        if (!timer) toggle.textContent = 'Play satellite loop';
      }
    }
  }

  toggle.onclick = () => {
    if (timer) pause();
    else if (frames.length) play();
    else void load();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  return {
    select(next: Storm | undefined, slot?: HTMLElement) {
      const supported = next !== undefined && stormCrop(next) !== undefined;
      const wasSupported = storm !== undefined && stormCrop(storm) !== undefined;
      const changed = storm?.id !== next?.id || supported !== wasSupported;
      storm = next;
      if (changed) {
        request?.abort();
        request = undefined;
        pause();
        frames.forEach((frame) => frame.image.close());
        frames = [];
        figure.hidden = true;
        toggle.disabled = false;
        context.clearRect(0, 0, image.width, image.height);
        toggle.hidden = !supported;
        status.textContent = next && !supported ? 'This storm is outside the GOES-West satellite loop coverage.' : '';
      }
      if (slot && player.parentElement !== slot) slot.append(player);
      player.hidden = !next || !slot;
    },
  };
}
