import { element } from './dom';
import { mapFractionAtLongitude } from './solar';
import type { TimezoneCity } from './world-clock';

interface MajorCity extends TimezoneCity {
  compact: boolean;
}

const majorCities: MajorCity[] = [
  { city: 'New York', latitude: 40.714167, longitude: -74.006389, timeZone: 'America/New_York', compact: false },
  { city: 'São Paulo', latitude: -23.533333, longitude: -46.616667, timeZone: 'America/Sao_Paulo', compact: false },
  { city: 'London', latitude: 51.508333, longitude: -0.125278, timeZone: 'Europe/London', compact: false },
  { city: 'Cairo', latitude: 30.05, longitude: 31.25, timeZone: 'Africa/Cairo', compact: false },
  { city: 'Mumbai', latitude: 19.076, longitude: 72.8777, timeZone: 'Asia/Kolkata', compact: true },
  { city: 'Bangkok', latitude: 13.75, longitude: 100.516667, timeZone: 'Asia/Bangkok', compact: false },
  { city: 'Tokyo', latitude: 35.654444, longitude: 139.744722, timeZone: 'Asia/Tokyo', compact: false },
  { city: 'Sydney', latitude: -33.866667, longitude: 151.216667, timeZone: 'Australia/Sydney', compact: false },
  { city: 'Cape Town', latitude: -33.9249, longitude: 18.4241, timeZone: 'Africa/Johannesburg', compact: true },
];

export function initCityLayer(
  map: HTMLElement,
  showCity: (city: TimezoneCity, x: number, y: number) => void,
) {
  const overlay = element('city-markers');
  const markers = majorCities.map((city) => {
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'city-marker';
    const dot = document.createElement('span');
    dot.className = 'city-dot';
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'city-label';
    label.textContent = city.city;
    marker.append(dot, label);
    marker.title = `Show local time in ${city.city}`;
    marker.setAttribute('aria-label', `Local time in ${city.city}`);
    marker.setAttribute('aria-controls', 'city-tooltip');
    if (city.compact) marker.dataset.compact = 'true';
    const display = () => {
      const mapBounds = map.getBoundingClientRect();
      const markerBounds = marker.getBoundingClientRect();
      showCity(
        city,
        markerBounds.left + markerBounds.width / 2 - mapBounds.left,
        markerBounds.top + markerBounds.height / 2 - mapBounds.top,
      );
    };
    marker.addEventListener('pointerenter', display);
    marker.addEventListener('focus', display);
    marker.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') display();
    });
    overlay.append(marker);
    return { marker, dot, label, city };
  });
  overlay.hidden = true;

  function reposition(centerLongitude: number) {
    for (const { marker, city } of markers) {
      const fraction = mapFractionAtLongitude(city.longitude, centerLongitude);
      marker.style.left = `${fraction * 100}%`;
      marker.style.top = `${(90 - city.latitude) / 180 * 100}%`;
      marker.classList.toggle('label-left', fraction > 0.75);
    }
  }

  return {
    setEnabled(enabled: boolean) {
      overlay.hidden = !enabled;
    },
    updateCenterLongitude(longitude: number) {
      reposition(longitude);
    },
    visibleMarkers() {
      return markers.filter(({ marker }) => marker.getClientRects().length > 0);
    },
  };
}
