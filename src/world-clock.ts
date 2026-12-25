import { element } from './dom';
import { mapCoordinates, WORLD_VIEW, type MapView } from './map-view';

export interface TimezoneCity {
  latitude: number;
  longitude: number;
  timeZone: string;
  city: string;
}

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localFormat = new Intl.DateTimeFormat(undefined, {
  timeZone: localZone, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZoneName: 'short',
});
const localDateFormat = new Intl.DateTimeFormat(undefined, {
  timeZone: localZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
});

function cityFormats(timeZone: string) {
  return {
    time: new Intl.DateTimeFormat(undefined, {
      timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
    }),
    date: new Intl.DateTimeFormat(undefined, {
      timeZone, weekday: 'short', month: 'short', day: 'numeric',
    }),
    zone: new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'long' }),
    offset: new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'longOffset' }),
  };
}

export function initWorldClock(map: HTMLElement, lookupZone: (latitude: number, longitude: number) => string | undefined) {
  const localTime = element('local-time');
  const utcTime = element('utc-time');
  const localDate = element<HTMLTimeElement>('local-date');
  const tooltip = element('city-tooltip');
  const cityTime = element<HTMLTimeElement>('city-time');
  const cityDate = element<HTMLTimeElement>('city-date');
  const cityZone = element('city-zone');
  const cityName = element('city-name');
  const cityOffset = element('city-offset');
  let lastSecond = NaN;

  let currentTime = new Date();
  let view = WORLD_VIEW;
  let activeCity: { city: TimezoneCity; formats: ReturnType<typeof cityFormats> } | undefined;
  const refreshTooltip = () => {
    if (!activeCity) return;
    const { city, formats } = activeCity;
    cityTime.dateTime = currentTime.toISOString();
    cityDate.dateTime = cityTime.dateTime;
    cityTime.textContent = formats.time.format(currentTime);
    cityDate.textContent = formats.date.format(currentTime);
    cityZone.textContent = formats.zone.formatToParts(currentTime)
      .find((part) => part.type === 'timeZoneName')?.value ?? city.timeZone;
    const offset = formats.offset.formatToParts(currentTime)
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
    cityOffset.textContent = `${offset.replace(/^GMT/u, 'UTC')} · ${city.timeZone}`;
  };
  const hideTooltip = () => {
    tooltip.hidden = true;
    activeCity = undefined;
  };
  const displayCity = (city: TimezoneCity, x: number, y: number) => {
    const bounds = map.getBoundingClientRect();
    if (activeCity?.city.city !== city.city || activeCity.city.timeZone !== city.timeZone) {
      activeCity = { city, formats: cityFormats(city.timeZone) };
      cityName.textContent = city.city;
      refreshTooltip();
    }
    tooltip.hidden = false;
    tooltip.style.left = `${Math.max(8, Math.min(bounds.width - tooltip.offsetWidth - 8, x + 12))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(bounds.height - tooltip.offsetHeight - 8, y + 12))}px`;
  };
  const showTooltip = (event: PointerEvent) => {
    const bounds = map.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const { latitude, longitude } = mapCoordinates(view, x / bounds.width, y / bounds.height);
    const timeZone = lookupZone(latitude, longitude);
    if (!timeZone) {
      hideTooltip();
      cityTime.textContent = '';
      cityDate.textContent = '';
      cityZone.textContent = 'Time zone unavailable at this location';
      cityName.textContent = '';
      cityOffset.textContent = '';
      tooltip.hidden = false;
      tooltip.style.left = `${Math.max(8, Math.min(bounds.width - tooltip.offsetWidth - 8, x + 12))}px`;
      tooltip.style.top = `${Math.max(8, Math.min(bounds.height - tooltip.offsetHeight - 8, y + 12))}px`;
      return;
    }
    try {
      new Intl.DateTimeFormat(undefined, { timeZone });
    } catch (cause) {
      console.warn('The browser cannot display the selected time zone.', cause);
      hideTooltip();
      cityTime.textContent = '';
      cityDate.textContent = '';
      cityZone.textContent = 'Time zone unavailable in this browser';
      cityName.textContent = timeZone;
      cityOffset.textContent = '';
      tooltip.hidden = false;
      tooltip.style.left = `${Math.max(8, Math.min(bounds.width - tooltip.offsetWidth - 8, x + 12))}px`;
      tooltip.style.top = `${Math.max(8, Math.min(bounds.height - tooltip.offsetHeight - 8, y + 12))}px`;
      return;
    }
    displayCity({ latitude, longitude, timeZone, city: 'Approximate time zone' }, x, y);
  };
  map.addEventListener('pointermove', (event) => {
    if (event.buttons) { hideTooltip(); return; }
    if (event.target instanceof Element && event.target.closest('.chrome, .layer-controls, #storm-satellite-controls')) {
      hideTooltip();
      return;
    }
    if (event.pointerType !== 'touch'
      && !(event.target instanceof Element && event.target.closest('.city-marker'))) showTooltip(event);
  });
  map.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Element && event.target.closest('.chrome, .layer-controls, #storm-satellite-controls')) {
      hideTooltip();
      return;
    }
    if (event.pointerType === 'touch'
      && !(event.target instanceof Element && event.target.closest('.city-marker'))) showTooltip(event);
  });
  map.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'touch') hideTooltip();
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' && !map.contains(event.target as Node)) hideTooltip();
  });

  return {
    showCity: displayCity,
    hideTooltip,
    setMapView(next: MapView) { view = next; },
    update(date: Date) {
      const second = Math.floor(date.getTime() / 1000);
      if (second === lastSecond) return;
      lastSecond = second;
      currentTime = date;
      localTime.textContent = localFormat.format(date);
      utcTime.textContent = `${date.toISOString().slice(11, 19)} UTC`;
      localDate.dateTime = date.toISOString();
      localDate.textContent = localDateFormat.format(date);
      refreshTooltip();
    },
  };
}
