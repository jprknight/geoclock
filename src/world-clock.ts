import { element } from './dom';
import timezoneCities from './timezone-cities.json';
import { longitudeAtMapFraction, solarElevation, solarPosition } from './solar';

interface TimezoneCity {
  latitude: number;
  longitude: number;
  timeZone: string;
  city: string;
}

const cities = timezoneCities as TimezoneCity[];
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localFormat = new Intl.DateTimeFormat(undefined, {
  timeZone: localZone, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZoneName: 'short',
});
const localDateFormat = new Intl.DateTimeFormat(undefined, {
  timeZone: localZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
});
const localMinuteFormat = new Intl.DateTimeFormat(undefined, {
  timeZone: localZone, minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});
function nearestCity(latitude: number, longitude: number): TimezoneCity {
  const radians = Math.PI / 180;
  let closest = cities[0];
  let smallest = Infinity;
  for (const city of cities) {
    const lat1 = latitude * radians;
    const lat2 = city.latitude * radians;
    const deltaLat = lat2 - lat1;
    let deltaLon = (city.longitude - longitude) * radians;
    deltaLon = Math.atan2(Math.sin(deltaLon), Math.cos(deltaLon));
    const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
    if (a < smallest) {
      smallest = a;
      closest = city;
    }
  }
  return closest;
}

export function initWorldClock(map: HTMLElement) {
  const localTime = element('local-time');
  const utcTime = element('utc-time');
  const localDate = element<HTMLTimeElement>('local-date');
  const hand = document.querySelector('#minute-hand');
  const tooltip = element('city-tooltip');
  const cityTime = element<HTMLTimeElement>('city-time');
  const cityDate = element<HTMLTimeElement>('city-date');
  const cityZone = element('city-zone');
  const cityName = element('city-name');
  const cityOffset = element('city-offset');
  if (!hand) throw new Error('Missing world clock minute hand');
  const ticks = Array.from({ length: 24 }, (_, hour) => {
    const tick = document.createElement('span');
    tick.className = hour % 6 === 0 ? 'major' : '';
    return tick;
  });
  element('hour-ticks').replaceChildren(...ticks);
  let lastSecond = NaN;

  let date = new Date();
  let sun = solarPosition(date);
  const showTooltip = (event: PointerEvent) => {
    const bounds = map.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const latitude = 90 - y / bounds.height * 180;
    const longitude = longitudeAtMapFraction(x / bounds.width, sun.longitude);
    const city = nearestCity(latitude, longitude);
    const timezone = city.timeZone;
    const cityClock = new Intl.DateTimeFormat(undefined, {
      timeZone: timezone, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
    });
    const cityDateFormat = new Intl.DateTimeFormat(undefined, {
      timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric',
    });
    cityTime.dateTime = date.toISOString();
    cityDate.dateTime = date.toISOString();
    cityTime.textContent = cityClock.format(date);
    cityDate.textContent = cityDateFormat.format(date);
    cityZone.textContent = new Intl.DateTimeFormat(undefined, { timeZone: timezone, timeZoneName: 'long' })
      .formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? timezone;
    cityName.textContent = city.city;
    const offset = new Intl.DateTimeFormat(undefined, { timeZone: timezone, timeZoneName: 'longOffset' })
      .formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
    cityOffset.textContent = `${offset.replace(/^GMT/u, 'UTC')} · ${timezone}`;
    tooltip.hidden = false;
    tooltip.style.left = `${Math.max(8, Math.min(bounds.width - tooltip.offsetWidth - 8, x + 12))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(bounds.height - tooltip.offsetHeight - 8, y + 12))}px`;
  };
  map.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'touch') showTooltip(event);
  });
  map.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') showTooltip(event);
  });
  map.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'touch') tooltip.hidden = true;
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' && !map.contains(event.target as Node)) tooltip.hidden = true;
  });

  return (date: Date) => {
    const second = Math.floor(date.getTime() / 1000);
    if (second === lastSecond) return;
    lastSecond = second;
    date = new Date(date);
    sun = solarPosition(date);
    localTime.textContent = localFormat.format(date);
    utcTime.textContent = `${date.toISOString().slice(11, 19)} UTC`;
    localDate.dateTime = date.toISOString();
    localDate.textContent = localDateFormat.format(date);
    const localClock = localMinuteFormat.formatToParts(date);
    const minute = Number(localClock.find((part) => part.type === 'minute')?.value);
    const seconds = Number(localClock.find((part) => part.type === 'second')?.value);
    hand.setAttribute('transform', `rotate(${minute * 6 + seconds / 10} 24 24)`);

    ticks.forEach((tick, index) => {
      const fraction = (index + 0.5) / ticks.length;
      const longitude = longitudeAtMapFraction(fraction, 0);
      const hour = Math.floor((index + 0.5) % 12) || 12;
      tick.textContent = String(hour);
      tick.classList.toggle('day', solarElevation(0, longitude, sun) >= 0);
      tick.classList.toggle('night', solarElevation(0, longitude, sun) < 0);
    });
  };
}
