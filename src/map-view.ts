import { longitudeAtMapFraction, mapFractionAtLongitude } from './solar';

export interface MapView {
  longitude: number;
  latitude: number;
  zoom: number;
}

export const WORLD_VIEW: MapView = { longitude: 0, latitude: 0, zoom: 1 };

export function regionView(longitude: number, latitude: number, zoom: number): MapView {
  const limit = 90 * (1 - 1 / zoom);
  return { longitude, latitude: Math.max(-limit, Math.min(limit, latitude)), zoom };
}

export function panView(view: MapView, dx: number, dy: number): MapView {
  const longitude = ((view.longitude - dx * 360 / view.zoom + 540) % 360 + 360) % 360 - 180;
  return regionView(longitude, view.latitude + dy * 180 / view.zoom, view.zoom);
}

export function mapCoordinates(view: MapView, x: number, y: number) {
  return {
    longitude: longitudeAtMapFraction(0.5 + (x - 0.5) / view.zoom, view.longitude),
    latitude: view.latitude + (0.5 - y) * 180 / view.zoom,
  };
}

export function mapPosition(view: MapView, longitude: number, latitude: number) {
  return {
    x: 0.5 + (mapFractionAtLongitude(longitude, view.longitude) - 0.5) * view.zoom,
    y: 0.5 + (view.latitude - latitude) * view.zoom / 180,
  };
}
