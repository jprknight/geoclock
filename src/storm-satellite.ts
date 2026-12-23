import { element } from './dom';
import { coversGoesWestRegion, DISK_SIZE, goesWestRegion, projectGoesWestFrame, REGION_DEGREES } from './goes-west';
import { mapFractionAtLongitude } from './solar';
import type { Storm } from './storm-feed';

const NOAA = 'https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/13/';
const FRAME_INTERVAL = 20 * 60_000;
const SCAN_INTERVAL = 10 * 60_000;
const FRAME_COUNT = 7;
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });

function frameUrl(time: number) {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const ordinal = Math.floor((time - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  const hhmm = date.toISOString().slice(11, 16).replace(':', '');
  return `${NOAA}${year}${String(ordinal).padStart(3, '0')}${hhmm}_GOES18-ABI-FD-13-678x678.jpg`;
}

export function initStormSatellite(showOnMap: () => void, closeLoop: () => void) {
  const player = element('storm-satellite');
  const toggle = element<HTMLButtonElement>('storm-satellite-toggle');
  const status = element('storm-satellite-status');
  const image = element<HTMLCanvasElement>('storm-satellite-image');
  const controls = element('storm-satellite-controls');
  const playback = element<HTMLButtonElement>('storm-satellite-playback');
  const frameStatus = element('storm-satellite-frame-status');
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
  let region: { north: number; west: number } | undefined;
  let centerLongitude = 0;
  let mapWidth = 0;

  function setPlaybackLabel(label: 'Pause' | 'Resume') {
    playback.textContent = label;
    playback.setAttribute('aria-label', `${label} satellite loop`);
  }

  function pause() {
    clearInterval(timer);
    timer = undefined;
    setPlaybackLabel('Resume');
  }

  function drawFrame() {
    if (!region || !mapWidth) return;
    const size = Math.min(mapWidth, 1440);
    if (image.width !== size) {
      image.width = size;
      image.height = size / 2;
    }
    const { width, height } = image;
    const left = mapFractionAtLongitude(region.west, centerLongitude) * width;
    const top = (90 - region.north) * height / 180;
    const patchWidth = REGION_DEGREES * width / 360;
    const patchHeight = REGION_DEGREES * height / 180;
    context.clearRect(0, 0, width, height);
    for (const x of [left - width, left]) {
      if (x + patchWidth > 0) context.drawImage(frames[index].image, x, top, patchWidth, patchHeight);
    }
  }

  function showFrame() {
    const frame = frames[index];
    drawFrame();
    timestamp.dateTime = new Date(frame.time).toISOString();
    timestamp.textContent = `${utc.format(frame.time)} UTC`;
  }

  function play() {
    if (!frames.length || timer) return;
    showFrame();
    setPlaybackLabel('Pause');
    timer = setInterval(() => {
      index = (index + 1) % frames.length;
      showFrame();
    }, 500);
  }

  async function load() {
    if (!storm || !coversGoesWestRegion(storm.latitude, storm.longitude) || request) return;
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    status.textContent = 'Loading NOAA GOES-West infrared frames...';
    toggle.disabled = true;
    const loaded: Frame[] = [];
    try {
      const projection = goesWestRegion(storm.latitude, storm.longitude);
      const diskCanvas = document.createElement('canvas');
      diskCanvas.width = diskCanvas.height = DISK_SIZE;
      const source = diskCanvas.getContext('2d', { willReadFrequently: true });
      if (!source) throw new Error('A canvas is unavailable for projecting NOAA frames.');
      // Allow for NOAA publishing latency and keep the number of full-disk downloads bounded.
      const end = Math.floor((Date.now() - FRAME_INTERVAL) / SCAN_INTERVAL) * SCAN_INTERVAL;
      for (let offset = FRAME_COUNT - 1; offset >= 0; offset--) {
        const time = end - offset * FRAME_INTERVAL;
        const response = await fetch(frameUrl(time), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (response.status === 404) continue;
        if (!response.ok) throw new Error(`NOAA returned HTTP ${response.status}`);
        const disk = await createImageBitmap(await response.blob());
        try {
          if (disk.width !== DISK_SIZE || disk.height !== DISK_SIZE) throw new Error('NOAA frame dimensions changed.');
          signal.throwIfAborted();
          source.drawImage(disk, 0, 0);
          loaded.push({ time, image: await projectGoesWestFrame(source.getImageData(0, 0, DISK_SIZE, DISK_SIZE).data, projection) });
        } finally { disk.close(); }
      }
      signal.throwIfAborted();
      if (loaded.length < 2) throw new Error('NOAA returned fewer than two recent frames.');
      frames = loaded;
      region = { north: projection.north, west: projection.west };
      index = 0;
      image.hidden = controls.hidden = false;
      toggle.textContent = 'Return to satellite loop';
      status.textContent = '';
      frameStatus.textContent = loaded.length < FRAME_COUNT ? `${loaded.length} of ${FRAME_COUNT} scans available.` : '';
      if (document.hidden) showFrame();
      else play();
      showOnMap();
      playback.focus();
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
      }
    }
  }

  toggle.onclick = () => {
    if (!frames.length) { void load(); return; }
    showOnMap();
    playback.focus();
  };
  playback.onclick = () => { if (timer) pause(); else play(); };
  element('storm-satellite-close').onclick = closeLoop;
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  return {
    get active() { return !controls.hidden; },
    draw(longitude: number, width: number) {
      centerLongitude = longitude;
      mapWidth = width;
      drawFrame();
    },
    select(next: Storm | undefined, slot?: HTMLElement) {
      const supported = next !== undefined && coversGoesWestRegion(next.latitude, next.longitude);
      const wasSupported = storm !== undefined && coversGoesWestRegion(storm.latitude, storm.longitude);
      const changed = storm?.id !== next?.id || supported !== wasSupported;
      storm = next;
      if (changed) {
        request?.abort();
        request = undefined;
        pause();
        frames.forEach((frame) => frame.image.close());
        frames = [];
        region = undefined;
        image.hidden = controls.hidden = true;
        image.width = image.height = 1;
        toggle.disabled = false;
        toggle.textContent = 'Play satellite loop';
        toggle.hidden = !supported;
        status.textContent = next && !supported ? 'This storm is outside the GOES-West satellite loop coverage.' : '';
      }
      if (slot && player.parentElement !== slot) slot.append(player);
      player.hidden = !next || !slot;
    },
  };
}
