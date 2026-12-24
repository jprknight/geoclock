import { element } from './dom';
import { DISK_SIZE, goesRegion, projectGoesFrame, REGION_DEGREES, selectGoesSatellite, type GoesSatellite } from './goes';
import { mapPosition, WORLD_VIEW, type MapView } from './map-view';
import type { Storm } from './storm-feed';

const NOAA = 'https://cdn.star.nesdis.noaa.gov';
const FRAME_INTERVAL = 20 * 60_000;
const SCAN_INTERVAL = 10 * 60_000;
const FRAME_COUNT = 7;
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });

function frameUrl(time: number, { id }: GoesSatellite) {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const ordinal = Math.floor((time - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  const hhmm = date.toISOString().slice(11, 16).replace(':', '');
  return `${NOAA}/${id}/ABI/FD/13/${year}${String(ordinal).padStart(3, '0')}${hhmm}_${id}-ABI-FD-13-678x678.jpg`;
}

export function initStormSatellite(showOnMap: () => void, closeLoop: () => void) {
  const player = element('storm-satellite');
  const toggle = element<HTMLButtonElement>('storm-satellite-toggle');
  const status = element('storm-satellite-status');
  const image = element<HTMLCanvasElement>('storm-satellite-image');
  const controls = element('storm-satellite-controls');
  const playback = element<HTMLButtonElement>('storm-satellite-playback');
  const frameStatus = element('storm-satellite-frame-status');
  const sourceLabel = element('storm-satellite-source');
  const timestamp = element<HTMLTimeElement>('storm-satellite-time');
  const ctx = image.getContext('2d');
  if (!ctx) throw new Error('A canvas is unavailable for cyclone satellite imagery.');
  const context = ctx;
  type Frame = { time: number; image: ImageBitmap };
  let storm: Storm | undefined;
  let satellite: GoesSatellite | undefined;
  let frames: Frame[] = [];
  let index = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let request: AbortController | undefined;
  let region: { north: number; west: number } | undefined;
  let view = WORLD_VIEW;
  let mapWidth = 0;
  let userPaused = false;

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
    const { x, y } = mapPosition(view, region.west, region.north);
    const top = y * height;
    const worldWidth = width * view.zoom;
    const patchWidth = REGION_DEGREES * worldWidth / 360;
    const patchHeight = REGION_DEGREES * height * view.zoom / 180;
    context.clearRect(0, 0, width, height);
    for (const left of [x * width - worldWidth, x * width, x * width + worldWidth]) {
      if (left + patchWidth > 0 && left < width) context.drawImage(frames[index].image, left, top, patchWidth, patchHeight);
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
    if (!storm || !satellite || request) return;
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const selected = satellite;
    sourceLabel.textContent = `NOAA ${selected.name} infrared · approximate cloud mask`;
    status.textContent = `Loading NOAA ${selected.name} infrared frames...`;
    frameStatus.textContent = frames.length ? 'Updating NOAA scans...' : 'Loading NOAA scans...';
    controls.hidden = false;
    toggle.disabled = true;
    const loaded: Frame[] = [];
    try {
      const projection = goesRegion(storm.latitude, storm.longitude, selected);
      const diskCanvas = document.createElement('canvas');
      diskCanvas.width = diskCanvas.height = DISK_SIZE;
      const source = diskCanvas.getContext('2d', { willReadFrequently: true });
      if (!source) throw new Error('A canvas is unavailable for projecting NOAA frames.');
      // Allow for NOAA publishing latency and keep the number of full-disk downloads bounded.
      const end = Math.floor((Date.now() - FRAME_INTERVAL) / SCAN_INTERVAL) * SCAN_INTERVAL;
      for (let offset = FRAME_COUNT - 1; offset >= 0; offset--) {
        const time = end - offset * FRAME_INTERVAL;
        const response = await fetch(frameUrl(time, selected), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (response.status === 404) continue;
        if (!response.ok) throw new Error(`NOAA returned HTTP ${response.status}`);
        const disk = await createImageBitmap(await response.blob());
        try {
          if (disk.width !== DISK_SIZE || disk.height !== DISK_SIZE) throw new Error('NOAA frame dimensions changed.');
          signal.throwIfAborted();
          source.drawImage(disk, 0, 0);
          loaded.push({ time, image: await projectGoesFrame(source.getImageData(0, 0, DISK_SIZE, DISK_SIZE).data, projection) });
        } finally { disk.close(); }
      }
      signal.throwIfAborted();
      if (loaded.length < 2) throw new Error('NOAA returned fewer than two recent frames.');
      const previous = frames;
      frames = loaded;
      previous.forEach((frame) => frame.image.close());
      region = { north: projection.north, west: projection.west };
      index = 0;
      image.hidden = controls.hidden = false;
      playback.disabled = false;
      toggle.textContent = 'Return to satellite loop';
      status.textContent = '';
      frameStatus.textContent = loaded.length < FRAME_COUNT ? `${loaded.length} of ${FRAME_COUNT} scans available.` : '';
      if (document.hidden || userPaused) showFrame();
      else play();
    } catch (cause) {
      if (!controller.signal.aborted) {
        console.warn('NOAA cyclone imagery could not be loaded.', cause);
        status.textContent = 'NOAA satellite loop unavailable. Try again later.';
        frameStatus.textContent = frames.length ? 'Update failed; showing older scans.' : 'NOAA scans unavailable; retrying.';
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
  playback.onclick = () => {
    userPaused = Boolean(timer);
    if (userPaused) pause(); else play();
  };
  element('storm-satellite-close').onclick = closeLoop;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else if (!userPaused && frames.length) play();
  });

  return {
    get active() { return !controls.hidden; },
    refresh() {
      if (storm && !document.hidden && (!frames.length || Date.now() - frames[frames.length - 1].time >= 40 * 60_000)) void load();
    },
    draw(next: MapView, width: number) {
      view = next;
      mapWidth = width;
      drawFrame();
    },
    select(next: Storm | undefined, slot?: HTMLElement) {
      const nextSatellite = next && selectGoesSatellite(next.latitude, next.longitude);
      const changed = storm?.id !== next?.id || nextSatellite !== satellite
        || storm?.latitude !== next?.latitude || storm?.longitude !== next?.longitude;
      storm = next;
      satellite = nextSatellite;
      if (changed) {
        request?.abort();
        request = undefined;
        pause();
        frames.forEach((frame) => frame.image.close());
        frames = [];
        region = undefined;
        userPaused = false;
        image.hidden = controls.hidden = true;
        image.width = image.height = 1;
        playback.disabled = true;
        timestamp.textContent = '';
        timestamp.removeAttribute('datetime');
        frameStatus.textContent = '';
        toggle.disabled = false;
        toggle.textContent = 'Play satellite loop';
        toggle.hidden = !satellite;
        status.textContent = next && !satellite ? 'This storm is outside the GOES-East and GOES-West satellite loop coverage.' : '';
      }
      if (slot && player.parentElement !== slot) slot.append(player);
      player.hidden = !next || !slot;
      if (changed && satellite && !document.hidden) void load();
    },
  };
}
