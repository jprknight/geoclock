# Earth Sunlight Map

**Beautiful when nobody is interacting. Informative when someone explores.**

A quiet, fullscreen-friendly world map with calculated sunlight, blended NASA seasonal imagery, and night lights. The static GitHub Pages app needs no application server, accounts, API keys, or analytics. It contacts NASA EONET only when the optional Storms layer is enabled.

## Available now

- Current solar illumination and an illustrative twilight boundary, refreshed every ten seconds.
- Smooth blending between twelve NASA monthly Earth textures according to the current date.
- Optional city lights, adjustable nighttime brightness, locally remembered settings.
- Optional named tropical cyclone markers with reported positions, UTC timestamps, and source links.
- Auto-hiding controls, keyboard shortcuts, fullscreen, and PNG export with time and imagery attribution.
- Recovery when browser connectivity or the Canvas graphics context returns.
- Select a location for coordinates, solar altitude, and daylight/twilight/night classification.
- Offline operation after the offline-ready indicator appears, including all twelve seasonal textures and night lights.
- Responsive layouts, keyboard-operable controls, reduced-motion-friendly interface transitions, and visible download/storage errors.

The map uses a 2:1 equirectangular projection, not a 3D globe. It fills the largest 2:1 rectangle that fits the viewport, with header and controls overlaid; narrower or taller displays retain proportional empty space rather than stretching or cropping the map. Polar regions are stretched. Rendering uses Canvas 2D with a bounded 1440 x 720 internal resolution and a small decoded-texture cache; it does not depend on WebGL.

## What you are actually seeing

| Information | Time represented | Important limit |
| --- | --- | --- |
| Sunlight and day/night boundary | Current UTC instant | Low-order solar ephemeris for visualization, not navigation |
| Seasonal surface colors | Monthly 2004 Blue Marble composites blended for the current calendar month | Repeats each year; not daily satellite observations |
| Night lights | NASA Black Marble 2016 composite | Not live lights, outages, or historical reconstruction |
| Tropical cyclone markers | Latest reported position for each open, named event listed by NASA EONET | Coverage can be incomplete or delayed; markers are not storm footprints, forecasts, or warnings |

Monthly textures are anchored on the fifteenth and blended between adjacent anchors, including across New Year. The smoothing is an artistic interpolation between observations, not daily satellite data. The visible twilight transition is softened approximately from solar altitude -6 degrees to +3 degrees; point inspection uses geometric solar altitude without refraction or terrain. Sunlight and textures always follow the current UTC time.

The equations follow [NOAA's solar calculation reference](https://gml.noaa.gov/grad/solcalc/calcdetails.html), with UTC approximating UT1 and without a full high-precision ephemeris. Solar positions are approximate.

## Storms

Select **Storms** to show named tropical storms, hurricanes, typhoons, and cyclones from [NASA EONET](https://eonet.gsfc.nasa.gov/). Open a marker or **Storm reports** for the UTC position time and source links. The layer uses open Severe Storms records with tropical cyclone names and plottable positions; it excludes numbered systems and positions older than 48 hours. That cutoff controls what the map displays, not whether a storm is active. An empty or unavailable feed does not mean there are no storms worldwide.

Reports refresh every 15 minutes while the layer is enabled and the page is visible, and when the browser reconnects. Storm markers aren't cached for offline use or included in PNG exports. Use the [WMO regional advisory centers](https://community.wmo.int/site/knowledge-hub/programmes-and-initiatives/tropical-cyclone-programme-tcp/latest-advisories-rsmcs-and-tcwcs) and your local weather service for official guidance.

## Scope and roadmap

The priority is an uncluttered Earth display with clear data provenance and offline continuity. Storms are limited to named tropical systems; cloud imagery, weather animation, severe-weather alerts, and non-tropical storms are outside the current scope. Any future event categories would need clear source-specific timestamps and coverage limits.

## Develop

Requires Node.js 24 and npm.

```shell
npm ci
npm run dev
```

```shell
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm run preview
```

The build includes TypeScript checking and generates a versioned offline cache. Offline operation is tested against the production preview, not the development server. To reproduce the bundled NASA texture downloads, run `node scripts/download-textures.mjs`; normal builds use the committed images and do not contact NASA.

## Publish

In the repository's **Settings > Pages**, choose **GitHub Actions** as the source. Pushing `main` runs the checks and deploys the static `dist` artifact. Relative asset URLs and a scope-relative service worker support the `/earth-sunlight-map/` project path. Expected site: <https://jprknight.github.io/earth-sunlight-map/>.

HTTPS (or localhost) is required for offline support. The first successful production visit downloads the application and all thirteen textures. The indicator changes to **Offline ready** only after service worker installation completes. Browser storage eviction or private browsing restrictions can remove cached content. Updates wait until existing app tabs are closed; reopen online to install a new version. Preferences are stored locally, not synchronized.

## Imagery and attribution

Bundled imagery is resized NASA material, separate from the application source. NASA imagery is generally not copyrighted in the United States; individual third-party credits and NASA's [media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) still apply. No NASA or NOAA endorsement is implied, and no agency logos are used.

- **Blue Marble Next Generation, with topography:** NASA Earth Observatory, monthly 2004 composites. [Source and full-resolution downloads](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/). Bundled filenames `public/textures/01.jpg` through `12.jpg`.
- **Black Marble 2016:** NASA Earth Observatory, Suomi NPP VIIRS imagery. [Source and downloads](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/). Bundled filename `public/textures/night.jpg`.
- Exact resized download URLs are recorded in `scripts/download-textures.mjs`.
