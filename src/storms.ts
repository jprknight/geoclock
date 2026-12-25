import { element } from './dom';
import { strokeWrappedMapPath } from './map-path';
import { mapPosition, WORLD_VIEW, type MapView } from './map-view';
import { readStormReports, STORM_FEED, type Storm, type StormReports } from './storm-feed';
import { initStormSatellite } from './storm-satellite';
import { selectGoesSatellite } from './goes';

const REFRESH_MS = 15 * 60_000;
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });

function reportStatus({ storms, older, unplottable }: StormReports): string {
  if (storms.length === 0) {
    if (older) return 'No recent storm positions in NASA EONET; older reports are hidden.';
    if (unplottable) return 'NASA EONET has tropical cyclone reports but no usable recent positions.';
    return 'No open tropical cyclones listed by NASA EONET.';
  }
  const count = `${storms.length} tropical cyclone${storms.length === 1 ? '' : 's'} listed by NASA EONET.`;
  return older || unplottable ? `${count} Older or unusable positions are hidden.` : count;
}

function sourceLink(label: string, url: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.textContent = label;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function reportTime(reportedAt: number): HTMLTimeElement {
  const time = document.createElement('time');
  time.dateTime = new Date(reportedAt).toISOString();
  time.textContent = `${utc.format(reportedAt)} UTC`;
  return time;
}

export function initStormLayer(beforeOpen: () => void, onPanelChange: () => void) {
  const toggle = element<HTMLInputElement>('storms-toggle');
  const imageDetails = element<HTMLButtonElement>('storm-image-details');
  const track = element<HTMLCanvasElement>('storm-track');
  const context = track.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for tropical cyclone tracks.');
  const ctx = context;
  const footer = element('storm-footer');
  const status = element('storm-status');
  const reportsButton = element<HTMLButtonElement>('storm-reports-button');
  const panel = element('storm-panel');
  const close = element<HTMLButtonElement>('storm-close');
  const panelStatus = element('storm-panel-status');
  const list = element('storm-reports');
  const satellite = initStormSatellite(hideReport, stopSatellite);
  const satellitePlayer = element('storm-satellite');
  const satelliteControls = element('storm-satellite-controls');
  let enabled = false;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let returnFocus: HTMLButtonElement = reportsButton;
  let rendered = '';
  let visibleStorms: Storm[] = [];
  let view = WORLD_VIEW;
  let selectedStormId: string | undefined;
  let satelliteStopped = false;

  function drawTrack() {
    const selected = visibleStorms.find(({ id }) => id === selectedStormId);
    track.hidden = !selected || selected.track.length < 2;
    if (track.hidden || !selected) return;
    const { width, height } = track;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = '#ffd09b';
    ctx.lineWidth = 1.5 * width / (track.clientWidth || width);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    strokeWrappedMapPath(ctx, selected.track.map(({ longitude, latitude }) => [longitude, latitude]), view);
  }

  function selectStorm(id?: string) {
    selectedStormId = id;
    const selected = visibleStorms.find((storm) => storm.id === id);
    satellite.select(selected, selected ? element(`storm-satellite-${selected.id}`) : undefined);
    if (selected) {
      imageDetails.setAttribute('aria-label', `Open report for ${selected.title}`);
    }
    reposition(selected);
    for (const button of list.querySelectorAll<HTMLButtonElement>('button[data-show-storm]')) {
      if (button.dataset.showStorm === id) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    drawTrack();
  }

  function reposition(storm = visibleStorms.find(({ id }) => id === selectedStormId)) {
    if (!storm) { imageDetails.hidden = true; return; }
    const { x, y } = mapPosition(view, storm.longitude, storm.latitude);
    imageDetails.hidden = x < 0 || x > 1 || y < 0 || y > 1;
    imageDetails.style.left = `${x * 100}%`;
    imageDetails.style.top = `${y * 100}%`;
  }

  function hideReport() {
    panel.hidden = true;
    reportsButton.setAttribute('aria-expanded', 'false');
    onPanelChange();
  }

  function closePanel(restoreFocus = true): boolean {
    if (panel.hidden) return false;
    if (!satellite.active) selectStorm();
    hideReport();
    if (restoreFocus) (returnFocus.getClientRects().length > 0 ? returnFocus : element('about-toggle')).focus();
    return true;
  }

  function selectFromReport(stormId: string) {
    satelliteStopped = false;
    selectStorm(stormId);
    const history = element(`storm-report-${stormId}`).querySelector('details');
    if (history) history.open = true;
  }

  function openPanel(trigger: HTMLButtonElement, stormId?: string) {
    beforeOpen();
    returnFocus = trigger;
    panel.hidden = false;
    if (stormId) selectFromReport(stormId);
    reportsButton.setAttribute('aria-expanded', 'true');
    (stormId ? element(`storm-report-title-${stormId}`) : close).focus();
    onPanelChange();
  }

  function stopSatellite() {
    satelliteStopped = true;
    selectStorm();
    (returnFocus.getClientRects().length > 0 ? returnFocus : element('about-toggle')).focus();
  }

  function setStatus(message: string) {
    if (status.textContent === message) return;
    status.textContent = message;
    panelStatus.textContent = message;
  }

  function render(storms: Storm[]) {
    const version = JSON.stringify(storms);
    if (rendered === version) return;
    rendered = version;
    visibleStorms = storms;
    const active = document.activeElement;
    const reportHadFocus = list.contains(active);
    const playbackHadFocus = satelliteControls.contains(active);
    list.replaceChildren();
    for (const storm of storms) {
      const item = document.createElement('li');
      item.id = `storm-report-${storm.id}`;
      const heading = document.createElement('h3');
      heading.id = `storm-report-title-${storm.id}`;
      heading.textContent = storm.title;
      heading.tabIndex = -1;
      const details = document.createElement('p');
      details.append('Latest reported position: ', reportTime(storm.reportedAt), document.createElement('br'),
        `Latitude ${storm.latitude.toFixed(1)}\u00b0, longitude ${storm.longitude.toFixed(1)}\u00b0`);
      const links = document.createElement('p');
      links.className = 'storm-sources';
      links.append(sourceLink('NASA EONET record', `https://eonet.gsfc.nasa.gov/api/v3/events/${storm.id}`));
      for (const { label, url } of storm.sources) links.append(sourceLink(label, url));
      const satelliteSlot = document.createElement('div');
      satelliteSlot.id = `storm-satellite-${storm.id}`;
      item.append(heading, details);
      if (storm.track.length > 1 || selectGoesSatellite(storm.latitude, storm.longitude)) {
        const show = document.createElement('button');
        show.type = 'button';
        show.textContent = 'Show on map';
        show.dataset.showStorm = storm.id;
        show.setAttribute('aria-label', `Show on map: ${storm.title}`);
        show.onclick = () => selectFromReport(storm.id);
        item.append(show);
      }
      item.append(satelliteSlot, links);
      if (storm.track.length > 1) {
        const history = document.createElement('details');
        history.open = storm.id === selectedStormId;
        const summary = document.createElement('summary');
        summary.textContent = 'Earlier reported positions';
        const positions = document.createElement('ol');
        for (const point of storm.track.slice(0, -1).reverse()) {
          const row = document.createElement('li');
          row.append(reportTime(point.reportedAt), `: ${point.latitude.toFixed(1)}\u00b0 latitude, ${point.longitude.toFixed(1)}\u00b0 longitude`);
          positions.append(row);
        }
        history.append(summary, positions);
        item.append(history);
      }
      list.append(item);
    }
    const selected = storms.find(({ id }) => id === selectedStormId);
    const automatic = !satelliteStopped && !selected
      ? storms.find(({ latitude, longitude }) => selectGoesSatellite(latitude, longitude)) : undefined;
    selectStorm(selected?.id ?? automatic?.id);
    if (reportHadFocus) {
      if (active instanceof HTMLElement && satellitePlayer.contains(active) && !satellitePlayer.hidden) active.focus();
      else close.focus();
    }
    if ((active === imageDetails && !imageDetails.getClientRects().length) || (playbackHadFocus && !satellite.active)) {
      (panel.hidden ? element('about-toggle') : close).focus();
    }
  }

  function cancelRefresh() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  async function refresh() {
    if (!enabled || request || document.hidden) return;
    clearTimeout(timer);
    if (!navigator.onLine) {
      setStatus('Storm reports unavailable offline.');
      render([]);
      return;
    }
    const controller = new AbortController();
    request = controller;
    try {
      const response = await fetch(STORM_FEED, {
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(`NASA EONET returned HTTP ${response.status}`);
      const reports = readStormReports(await response.json(), Date.now());
      if (controller.signal.aborted) return;
      setStatus(reportStatus(reports));
      render(reports.storms);
      if (!satelliteStopped) satellite.refresh();
    } catch (cause) {
      if (controller.signal.aborted) return;
      console.warn('Storm reports could not be loaded.', cause);
      setStatus('Storm reports unavailable from NASA EONET.');
      render([]);
    } finally {
      if (request === controller) {
        request = undefined;
        if (!document.hidden) timer = setTimeout(() => { void refresh(); }, REFRESH_MS);
      }
    }
  }

  function setEnabled(value: boolean) {
    enabled = value;
    footer.hidden = !enabled;
    if (enabled) {
      satelliteStopped = false;
      setStatus('Checking NASA EONET for storm reports...');
      void refresh();
    } else {
      cancelRefresh();
      closePanel(false);
      render([]);
    }
  }
  reportsButton.onclick = () => openPanel(reportsButton);
  imageDetails.onclick = () => {
    if (selectedStormId) openPanel(imageDetails, selectedStormId);
  };
  close.onclick = () => closePanel();
  window.addEventListener('online', () => { void refresh(); });
  window.addEventListener('offline', () => {
    if (!enabled) return;
    cancelRefresh();
    setStatus('Storm reports unavailable offline.');
    render([]);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else void refresh();
  });
  return {
    closePanel,
    setEnabled,
    draw(next: MapView, width: number, height: number) {
      view = next;
      satellite.draw(view, width);
      if (track.width !== width || track.height !== height) {
        track.width = width;
        track.height = height;
      }
      reposition();
      drawTrack();
    },
  };
}
