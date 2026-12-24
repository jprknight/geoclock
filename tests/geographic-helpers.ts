import { expect, type Page } from '@playwright/test';
import { mapPosition, regionView, type MapView } from '../src/map-view';

export const northAmerica = regionView(-100, 45, 1.8);
export const unitedStates = regionView(-127.746, 45.186, 0.9 * 360 / 120.518);

export async function snap(page: Page, view: MapView, longitude: number, latitude: number, name: string) {
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the world map');
  const position = mapPosition(view, longitude, latitude);
  await page.keyboard.down('Control');
  await page.mouse.dblclick(box.x + box.width * position.x, box.y + box.height * position.y);
  await page.keyboard.up('Control');
  await expect(page.locator('#notice')).toHaveText(name);
}
