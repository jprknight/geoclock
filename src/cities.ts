import { element } from './dom';
import { mapPosition, type MapView } from './map-view';
import type { TimezoneCity } from './world-clock';

const majorCities: TimezoneCity[] = [
  { city: 'New York', latitude: 40.714167, longitude: -74.006389, timeZone: 'America/New_York' },
  { city: 'São Paulo', latitude: -23.533333, longitude: -46.616667, timeZone: 'America/Sao_Paulo' },
  { city: 'London', latitude: 51.508333, longitude: -0.125278, timeZone: 'Europe/London' },
  { city: 'Cairo', latitude: 30.05, longitude: 31.25, timeZone: 'Africa/Cairo' },
  { city: 'Mumbai', latitude: 19.076, longitude: 72.8777, timeZone: 'Asia/Kolkata' },
  { city: 'Bangkok', latitude: 13.75, longitude: 100.516667, timeZone: 'Asia/Bangkok' },
  { city: 'Tokyo', latitude: 35.654444, longitude: 139.744722, timeZone: 'Asia/Tokyo' },
  { city: 'Sydney', latitude: -33.866667, longitude: 151.216667, timeZone: 'Australia/Sydney' },
  { city: 'Johannesburg', latitude: -26.25, longitude: 28, timeZone: 'Africa/Johannesburg' },
  { city: 'Cape Town', latitude: -33.9249, longitude: 18.4241, timeZone: 'Africa/Johannesburg' },
  { city: 'Los Angeles', latitude: 34.052222, longitude: -118.242778, timeZone: 'America/Los_Angeles' },
  { city: 'Seattle', latitude: 47.6062, longitude: -122.3321, timeZone: 'America/Los_Angeles' },
  { city: 'Miami', latitude: 25.7617, longitude: -80.1918, timeZone: 'America/New_York' },
  { city: 'Hong Kong', latitude: 22.283333, longitude: 114.15, timeZone: 'Asia/Hong_Kong' },
  { city: 'Dubai', latitude: 25.3, longitude: 55.3, timeZone: 'Asia/Dubai' },
  { city: 'Riyadh', latitude: 24.7136, longitude: 46.6753, timeZone: 'Asia/Riyadh' },
  { city: 'Baghdad', latitude: 33.3152, longitude: 44.3661, timeZone: 'Asia/Baghdad' },
  { city: 'Casablanca', latitude: 33.65, longitude: -7.583333, timeZone: 'Africa/Casablanca' },
  { city: 'Buenos Aires', latitude: -34.6, longitude: -58.45, timeZone: 'America/Argentina/Buenos_Aires' },
  { city: 'Santiago', latitude: -33.45, longitude: -70.666667, timeZone: 'America/Santiago' },
  { city: 'Lima', latitude: -12.05, longitude: -77.05, timeZone: 'America/Lima' },
  { city: 'Bogotá', latitude: 4.6, longitude: -74.083333, timeZone: 'America/Bogota' },
  { city: 'Lagos', latitude: 6.45, longitude: 3.4, timeZone: 'Africa/Lagos' },
  { city: 'Nairobi', latitude: -1.283333, longitude: 36.816667, timeZone: 'Africa/Nairobi' },
  { city: 'Perth', latitude: -31.95, longitude: 115.85, timeZone: 'Australia/Perth' },
  { city: 'Darwin', latitude: -12.466667, longitude: 130.833333, timeZone: 'Australia/Darwin' },
  { city: 'Auckland', latitude: -36.866667, longitude: 174.766667, timeZone: 'Pacific/Auckland' },
  { city: 'Singapore', latitude: 1.283333, longitude: 103.85, timeZone: 'Asia/Singapore' },
  { city: 'Shanghai', latitude: 31.233333, longitude: 121.466667, timeZone: 'Asia/Shanghai' },
  { city: 'Beijing', latitude: 39.9042, longitude: 116.4074, timeZone: 'Asia/Shanghai' },
  { city: 'Taipei', latitude: 25.05, longitude: 121.5, timeZone: 'Asia/Taipei' },
  { city: 'Berlin', latitude: 52.5, longitude: 13.366667, timeZone: 'Europe/Berlin' },
  { city: 'Madrid', latitude: 40.4, longitude: -3.683333, timeZone: 'Europe/Madrid' },
  { city: 'Rome', latitude: 41.9, longitude: 12.483333, timeZone: 'Europe/Rome' },
  { city: 'Istanbul', latitude: 41.016667, longitude: 28.966667, timeZone: 'Europe/Istanbul' },
  { city: 'Nuuk', latitude: 64.183333, longitude: -51.733333, timeZone: 'America/Nuuk' },
  { city: 'Reykjavík', latitude: 64.15, longitude: -21.85, timeZone: 'Atlantic/Reykjavik' },
  { city: 'Kolkata', latitude: 22.533333, longitude: 88.366667, timeZone: 'Asia/Kolkata' },
  { city: 'Timbuktu', latitude: 16.77583, longitude: -3.00944, timeZone: 'Africa/Bamako' },
  { city: 'Montréal', latitude: 45.5017, longitude: -73.5673, timeZone: 'America/Toronto' },
  { city: 'Hamilton', latitude: 32.2949, longitude: -64.78303, timeZone: 'Atlantic/Bermuda' },
  { city: 'Honolulu', latitude: 21.306944, longitude: -157.858333, timeZone: 'Pacific/Honolulu' },
  { city: 'Easter Island', latitude: -27.15, longitude: -109.433333, timeZone: 'Pacific/Easter' },
  { city: 'Oslo', latitude: 59.9139, longitude: 10.7522, timeZone: 'Europe/Oslo' },
  { city: 'Helsinki', latitude: 60.166667, longitude: 24.966667, timeZone: 'Europe/Helsinki' },
  { city: 'New Delhi', latitude: 28.6139, longitude: 77.209, timeZone: 'Asia/Kolkata' },
  { city: 'Chennai', latitude: 13.0827, longitude: 80.2707, timeZone: 'Asia/Kolkata' },
];

function overlaps(a: DOMRect, b: DOMRect, gap: number): boolean {
  return a.left < b.right + gap && a.right + gap > b.left
    && a.top < b.bottom + gap && a.bottom + gap > b.top;
}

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

  function layoutLabels() {
    if (overlay.hidden) return;
    const mapBounds = map.getBoundingClientRect();
    const visible = markers.filter(({ marker }) => !marker.hidden);
    const occupied = visible.map(({ dot }) => dot.getBoundingClientRect());
    const gap = 2;
    const fits = (box: DOMRect) => box.left >= mapBounds.left + gap && box.right <= mapBounds.right - gap
      && box.top >= mapBounds.top + gap && box.bottom <= mapBounds.bottom - gap
      && !occupied.some((other) => overlaps(box, other, gap));
    const placements = visible.map(({ marker, label, city }) => {
      const anchor = marker.getBoundingClientRect();
      const { width, height } = label.getBoundingClientRect();
      const top = anchor.top + (anchor.height - height) / 2;
      return {
        marker,
        preferLeft: city.city === 'Riyadh',
        left: new DOMRect(anchor.left - width, top, width, height),
        right: new DOMRect(anchor.right, top, width, height),
      };
    }).sort((a, b) => Number(b.preferLeft) - Number(a.preferLeft));
    for (const { marker, preferLeft, left, right } of placements) {
      const placed = (preferLeft ? [left, right] : [right, left]).find(fits);
      marker.classList.toggle('label-left', placed === left);
      marker.classList.toggle('dot-only', placed === undefined);
      if (placed) occupied.push(placed);
    }
  }

  new ResizeObserver(layoutLabels).observe(map);

  function reposition(view: MapView) {
    for (const { marker, city } of markers) {
      const { x, y } = mapPosition(view, city.longitude, city.latitude);
      marker.hidden = x < 0 || x > 1 || y < 0 || y > 1;
      if (marker.hidden) continue;
      marker.style.left = `${x * 100}%`;
      marker.style.top = `${y * 100}%`;
    }
    layoutLabels();
  }

  return {
    setEnabled(enabled: boolean) {
      overlay.hidden = !enabled;
      if (enabled) layoutLabels();
    },
    setMapView: reposition,
    cityAt(target: Element | null) {
      const button = target?.closest('.city-marker');
      return button ? markers.find(({ marker }) => marker === button)?.city : undefined;
    },
  };
}
