# Earth Sunlight Map

**Beautiful when nobody is interacting. Informative when someone explores.**

A quiet, fullscreen-friendly world map with calculated sunlight, blended NASA seasonal imagery, and night lights. A static application for GitHub Pages: no application server, accounts, API keys, analytics, or runtime third-party requests.

## Available now

- Current solar illumination and an illustrative twilight boundary, refreshed every ten seconds.
- UTC time travel between 1900 and 2100, with calculated equinox and solstice presets.
- A year slider and an optional one-year-in-60-seconds seasonal journey.
- Smooth blending between twelve NASA monthly Earth textures.
- Optional city lights, adjustable nighttime brightness, locally remembered settings.
- Auto-hiding controls, keyboard shortcuts, fullscreen, and PNG export with time and imagery attribution.
- Recovery when browser connectivity or the Canvas graphics context returns.
- Select a location for coordinates, solar altitude, and daylight/twilight/night classification.
- Offline operation after the offline-ready indicator appears, including all twelve seasonal textures and night lights.
- Responsive layouts, keyboard-operable controls, reduced-motion-friendly interface transitions, and visible download/storage errors.

The map uses a 2:1 equirectangular projection, not a 3D globe. It fills the largest 2:1 rectangle that fits the viewport, with header and controls overlaid; narrower or taller displays retain proportional empty space rather than stretching or cropping the map. Polar regions are stretched. Rendering uses Canvas 2D with a bounded 1440 x 720 internal resolution and a small decoded-texture cache; it does not depend on WebGL.

## What you are actually seeing

| Information | Time represented | Important limit |
| --- | --- | --- |
| Sunlight and subsolar marker | Displayed UTC instant | Low-order solar ephemeris for visualization, not navigation |
| Seasonal surface colors | Monthly 2004 Blue Marble composites | A repeating seasonal atlas, not historical conditions for the selected year |
| Night lights | NASA Black Marble 2016 composite | Not live lights, outages, or historical reconstruction |
| Weather, clouds, and natural events | Not included in this release | No weather freshness or severity claims |

Monthly textures are anchored on the fifteenth and blended between adjacent anchors, including across New Year. The smoothing is an artistic interpolation between observations, not daily satellite data. The visible twilight transition is softened approximately from solar altitude -6 degrees to +3 degrees; point inspection uses geometric solar altitude without refraction or terrain. Date inputs are UTC even if the device uses another timezone.

Equinoxes and solstices are found numerically from the model's apparent solar longitude. Presets use hemisphere-neutral names; June is not summer everywhere. The equations follow [NOAA's solar calculation reference](https://gml.noaa.gov/grad/solcalc/calcdetails.html), with UTC approximating UT1 and without a full high-precision ephemeris. These are approximate event times.

## Refined feature proposal and release roadmap

The original proposal's strongest direction is **time, understanding, and discovery without clutter**. Treat freshness and provenance as prerequisites, not finishing touches. Ship offline continuity before adding network-heavy animation.

| Release | Scope | Acceptance gate |
| --- | --- | --- |
| 1: A useful ambient Earth (implemented here) | Seasonal time travel, explicit data provenance, night lights, offline atlas, accessible controls, export, settings | UTC correctness, seasonal/polar behavior, production build, browser interaction and offline reload checks |
| 2: Trustworthy weather (planned) | Optional observed cloud layer, observation timestamps, stale/unavailable states, bounded recent animation, automatic return to latest frame | Complete NASA/NOAA provider integration tests for CORS, projection, coverage, cadence, timestamp meaning, attribution, missing frames, and request limits before enabling |
| 3: Quiet discovery (planned) | Opt-in NASA EONET event markers, click-to-inspect details, January/July comparison, richer timeline annotations | Source-specific categories and timestamps, no inference of severity from cloud appearance, keyboard-accessible event list, offline/stale disclosure |

### Weather design decisions

An image's capture time is not its download time. A daily composite may span an interval and must be labeled as a composite rather than assigned a fictional instantaneous observation time. Staleness thresholds must follow the selected product's documented cadence; a single universal threshold is misleading.

Historical sunlight is computable without satellite archives. Weather time travel is available only within the chosen provider's coverage. Unsupported dates must show "imagery unavailable," not today's weather silently overlaid on an older sunlight calculation. Animation should show its observation range, skip missing observations explicitly, use a small bounded frame buffer, pause when the tab is hidden, and remain off by default.

The global extent, resolution, access method, and actual temporal frequency of a NOAA product must be verified: regional geostationary imagery is not automatically a seamless global cloud layer. NASA Worldview is a useful interaction precedent, not itself a guarantee that every underlying product is real-time, browser-accessible, or suitable for this application.

References: [NASA Worldview](https://worldview.earthdata.nasa.gov/), [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-and-software/earthdata-developer-portal/gibs), [NOAA satellite imagery](https://www.star.nesdis.noaa.gov/GOES/), [NASA EONET](https://eonet.gsfc.nasa.gov/), [MDN service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers).

### Deliberately outside the initial experience

No dense weather dashboard, automatic severe-storm classifications, alerts presented as safety guidance, social features, accounts, compulsory animation, or automatic location tracking. Event coverage and reporting are incomplete; no event layer should imply a comprehensive warning system.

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
