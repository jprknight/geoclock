import { rectsOverlap } from './dom';
import type { Country, SnapTarget } from './geographic-snap';
import { mapPosition, type MapView } from './map-view';

function labelAnchor(country: Country, view: MapView) {
  const west = view.longitude - 180 / view.zoom, east = view.longitude + 180 / view.zoom;
  const south = view.latitude - 90 / view.zoom, north = view.latitude + 90 / view.zoom;
  let best: { longitude: number; latitude: number; size: number } | undefined;
  for (const polygon of country.polygons) {
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
    for (const [lon, lat] of polygon[0]) {
      left = Math.min(left, lon); right = Math.max(right, lon);
      bottom = Math.min(bottom, lat); top = Math.max(top, lat);
    }
    const low = Math.max(bottom, south), high = Math.min(top, north);
    const firstCopy = Math.ceil((west - right) / 360), lastCopy = Math.floor((east - left) / 360);
    if (low >= high || firstCopy > lastCopy) continue;
    // Find an interior span of the visible land, even if the mainland or a polygon's center is offscreen.
    for (const fraction of [0.5, 0.375, 0.625, 0.25, 0.75, 0.125, 0.875]) {
      const latitude = low + (high - low) * fraction;
      const crossings: number[] = [];
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) {
          const [x0, y0] = ring[i - 1], [x1, y1] = ring[i];
          if ((y0 > latitude) !== (y1 > latitude)) {
            crossings.push(x0 + (x1 - x0) * (latitude - y0) / (y1 - y0));
          }
        }
      }
      crossings.sort((a, b) => a - b);
      for (let copy = firstCopy; copy <= lastCopy; copy++) {
        for (let i = 1; i < crossings.length; i += 2) {
          const start = Math.max(west, crossings[i - 1] + 360 * copy);
          const end = Math.min(east, crossings[i] + 360 * copy);
          const size = (end - start) * (high - low);
          if (size > (best?.size ?? 0)) best = { longitude: (start + end) / 2, latitude, size };
        }
      }
    }
  }
  return best && { ...mapPosition(view, best.longitude, best.latitude), size: best.size };
}

type RegionTarget = Extract<SnapTarget, { kind: 'region' }>;

export function initCountryLabels(layer: HTMLElement) {
  let previous: RegionTarget | undefined;
  let labels: { element: HTMLElement; x: number; y: number; size: number }[] = [];
  function layout() {
    if (layer.hidden) return;
    const { clientWidth: width, clientHeight: height } = layer;
    const occupied: DOMRect[] = [];
    const sizes = labels.map(({ element }) => ({ width: element.offsetWidth, height: element.offsetHeight }));
    labels.forEach(({ element, x, y }, index) => {
      const size = sizes[index];
      const step = size.height + 2;
      const placements = [0, -1, 1, -2, 2].map((offset) => new DOMRect(
        Math.max(2, Math.min(width - size.width - 2, x * width - size.width / 2)),
        y * height - size.height / 2 + step * offset,
        size.width, size.height,
      ));
      const fits = placements.find((box) => box.right <= width - 2 && box.top >= 2 && box.bottom <= height - 2
        && !occupied.some((other) => rectsOverlap(box, other, 2)));
      element.style.visibility = fits ? 'visible' : 'hidden';
      if (fits) {
        element.style.left = `${fits.x}px`;
        element.style.top = `${fits.y}px`;
        occupied.push(fits);
      }
    });
  }
  new ResizeObserver(layout).observe(layer);

  return {
    draw(target: RegionTarget | undefined) {
      if (target === previous) return;
      previous = target;
      labels = [];
      if (!target) {
        layer.hidden = true;
        layer.replaceChildren();
        return;
      }
      for (const country of target.countries) {
        const position = labelAnchor(country, target.view);
        if (!position) continue;
        const element = document.createElement('span');
        element.className = 'country-label';
        element.textContent = country.label ?? country.name;
        labels.push({ element, ...position });
      }
      labels.sort((a, b) => b.size - a.size);
      layer.replaceChildren(...labels.map(({ element }) => element));
      layer.hidden = false;
      layout();
    },
  };
}
