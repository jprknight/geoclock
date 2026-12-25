import type { Page } from '@playwright/test';

export const blueMarbleTiles = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/BlueMarble_NextGeneration/default/500m/**';
export const nightLightTiles = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/VIIRS_Night_Lights/default/2016-01-01/500m/**';

export const issFeed = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
export const issElements = `ISS (ZARYA)
1 25544U 98067A   26356.22095566  .00004199  00000+0  81655-4 0  9998
2 25544  51.6325  89.4313 0006828 155.0755 205.0565 15.49947863600908`;

export async function mockIss(page: Page) {
  await page.route(issFeed, (route) => route.fulfill({ contentType: 'text/plain', body: issElements }));
}

export async function openSettings(page: Page) {
  if (await page.locator('#about').isHidden()) await page.locator('#about-toggle').click();
}

export async function closeSettings(page: Page) {
  if (await page.locator('#about').isVisible()) await page.locator('#about-close').click();
}
