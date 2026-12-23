# GeoClock

**Beautiful when nobody is interacting. Informative when someone explores.**

A fullscreen world clock that keeps the daylit hemisphere centered as the map rolls. The static GitHub Pages app needs no application server, accounts, API keys, or analytics. It contacts NASA EONET for storms and CelesTrak for ISS orbital elements when the respective layers are enabled.

## Available now

- Current solar illumination and an illustrative twilight boundary, refreshed every ten seconds.
- A moving, sun-centered map with generalized standard-time-zone boundaries over land, a prominent orange International Date Line, and local and UTC clocks.
- Hover or tap the map for the approximate time zone's local civil time, DST, and date.
- The estimated ISS position and a dotted yellow ground track for the preceding and following 45 minutes, switchable in About.
- Smooth blending between twelve NASA monthly Earth textures according to the current date.
- Optional city lights, adjustable nighttime brightness, locally remembered settings.
- Experimental ocean-floor relief, sampled from NOAA ETOPO 2022 and switchable in About to compare with the original colors.
- Dots for 46 locations, on by default, with names where they fit and ticking local time on hover or tap.
- Named tropical cyclone markers, on by default, with reported positions, UTC timestamps, and source links.
- Compact controls with connection status, data credits, and storm-report status inside About.
- Auto-hiding controls, keyboard shortcuts, fullscreen, and PNG export with the visible clock, map overlays, and source attribution.
- Recovery when browser connectivity or the Canvas graphics context returns.
- Select a location for coordinates, solar altitude, and daylight/twilight/night classification.
- Offline operation after the offline-ready indicator appears, including all twelve seasonal textures, night lights, and ocean relief.
- Responsive layouts, keyboard-operable controls, reduced-motion-friendly interface transitions, and visible download/storage errors.

The map uses a 2:1 equirectangular projection, not a 3D globe. It rolls westward to keep the subsolar longitude centered. The visible time-zone lines are generalized Natural Earth standard-offset regions, drawn over land only. They are not country outlines; no ocean bands are drawn. Boundaries do not change with daylight saving, though current clocks and hover times do. Hover uses a separate, more detailed 0.125-degree IANA-zone raster derived from Timezone Boundary Builder 2026f; it may be out of date and cannot reliably identify small islands or locations near boundaries. The orange date line is illustrative. The framed display fills the largest 2:1 rectangle that fits without cropping or stretching, and polar regions are stretched. Rendering uses Canvas 2D with a bounded 1440 x 720 internal resolution and a small decoded-texture cache; it does not depend on WebGL.

## What you are actually seeing

| Information | Time represented | Important limit |
| --- | --- | --- |
| Sunlight and day/night boundary | Current UTC instant | Low-order solar ephemeris for visualization, not navigation |
| Seasonal surface colors | Monthly 2004 Blue Marble composites blended for the current calendar month | Repeats each year; not daily satellite observations |
| Night lights | NASA Black Marble 2016 composite | Not live lights, outages, or historical reconstruction |
| Ocean-floor shading | Sampled NOAA NCEI ETOPO 2022 global relief | Static 0.25-degree bathymetry; shading is illustrative, not live ocean conditions |
| Time-zone lines | Generalized Natural Earth standard-offset regions | Static, land-only overview; not country borders and does not change for daylight saving |
| Tropical cyclone markers | Latest reported position for each open, named event listed by NASA EONET | Coverage can be incomplete or delayed; markers are not storm footprints, forecasts, or warnings |
| ISS marker and ground track | SGP4 estimate for the current time, with 45 minutes of past and future track | Calculated from CelesTrak orbital elements, not a live observation; uncertainty increases as elements age |

Monthly textures are anchored on the fifteenth and blended between adjacent anchors, including across New Year. The smoothing is an artistic interpolation between observations, not daily satellite data. The visible twilight transition is softened approximately from solar altitude -6 degrees to +3 degrees; point inspection uses geometric solar altitude without refraction or terrain. Sunlight and textures always follow the current UTC time.

The equations follow [NOAA's solar calculation reference](https://gml.noaa.gov/grad/solcalc/calcdetails.html), with UTC approximating UT1 and without a full high-precision ephemeris. Solar positions are approximate.

## Storms

The **Storms** layer starts enabled and checks for named tropical storms, hurricanes, typhoons, and cyclones from [NASA EONET](https://eonet.gsfc.nasa.gov/). Select **Storms** to disable the layer and its feed requests. Open a marker or **About > Storm reports** for the UTC position time and source links. The layer uses open Severe Storms records with tropical cyclone names and plottable positions; it excludes numbered systems and positions older than 48 hours. That cutoff controls what the map displays, not whether a storm is active. An empty or unavailable feed does not mean there are no storms worldwide.

Reports refresh every 15 minutes while the layer is enabled and the page is visible, and when the browser reconnects. Storm reports aren't cached for offline use. PNG exports include visible storm markers with NASA EONET attribution, but not the report panel. Use the [WMO regional advisory centers](https://community.wmo.int/site/knowledge-hub/programmes-and-initiatives/tropical-cyclone-programme-tcp/latest-advisories-rsmcs-and-tcwcs) and your local weather service for official guidance.

## Scope and roadmap

The priority is an uncluttered Earth display with clear data provenance and offline continuity. Storms are limited to named tropical systems; cloud imagery, weather animation, severe-weather alerts, and non-tropical storms are outside the current scope. Any future event categories would need clear source-specific timestamps and coverage limits.

## ISS

The ISS layer starts enabled and can be turned off in **About**. It fetches orbital elements from CelesTrak every 30 minutes and uses satellite.js to estimate the ground track and position. About shows the element epoch and approximate coordinates. The last elements are stored locally for offline use; elements over one day old are flagged and positions more than three days from their epoch are hidden. The estimate is not suitable for navigation or satellite operations.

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

## World-clock references

The detailed hover raster is derived from the [2026f timezones-with-oceans-1970 GeoJSON](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f). The visible generalized regions are from Natural Earth [10m time zones](https://github.com/martynafford/natural-earth-geojson/blob/master/10m/cultural/ne_10m_time_zones.json), clipped to Natural Earth [10m land](https://github.com/martynafford/natural-earth-geojson/blob/master/10m/physical/ne_10m_land.json). To regenerate, install Pillow and run `python scripts/build-timezone-raster.py path-to-timezones-with-oceans-1970.geojson.zip path-to-ne_10m_land.json path-to-ne_10m_time_zones.json`. Ordinary builds use the checked-in rasters and work offline.

## Publish

In the repository's **Settings > Pages**, choose **GitHub Actions** as the source. Pushing `main` runs the checks and deploys the static `dist` artifact. Relative asset URLs and a scope-relative service worker support the `/geoclock/` project path. Expected site: <https://jprknight.github.io/geoclock/>.

HTTPS (or localhost) is required for offline support. The first successful production visit downloads the application, imagery, and time-zone rasters. The indicator changes to **Offline ready** only after service worker installation completes. Browser storage eviction or private browsing restrictions can remove cached content. Updates wait until existing app tabs are closed; reopen online to install a new version. Preferences are stored locally, not synchronized.

## Imagery and attribution

Bundled imagery is resized NASA material, separate from the application source. NASA imagery is generally not copyrighted in the United States; individual third-party credits and NASA's [media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) still apply. No NASA or NOAA endorsement is implied, and no agency logos are used.

- **Blue Marble Next Generation, with topography:** NASA Earth Observatory, monthly 2004 composites. [Source and full-resolution downloads](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/). Bundled filenames `public/textures/01.jpg` through `12.jpg`.
- **Black Marble 2016:** NASA Earth Observatory, Suomi NPP VIIRS imagery. [Source and downloads](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/). Bundled filename `public/textures/night.jpg`.
- **Ocean-floor relief:** NOAA NCEI [ETOPO 2022 global relief model](https://www.ncei.noaa.gov/products/etopo-global-relief-model), sampled at 0.25-degree intervals. Bundled filename `public/textures/ocean-relief.png`; regenerate with `node scripts/build-ocean-relief.mjs`.
- **Generalized time-zone regions:** public-domain [Natural Earth 10m time zones](https://github.com/martynafford/natural-earth-geojson/blob/master/10m/cultural/ne_10m_time_zones.json), bundled in `public/textures/timezone-regions.png`.
- **Detailed time-zone lookup:** [Timezone Boundary Builder 2026f](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f), based on [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The raster and IDs are `public/textures/timezone-zones.png` and `src/timezone-zones.json`.
- **Land mask and International Date Line:** public-domain Natural Earth [land](https://github.com/martynafford/natural-earth-geojson/blob/master/10m/physical/ne_10m_land.json) and [geographic lines](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-geographic-lines/), bundled in `public/textures/timezone-regions.png` and `src/international-date-line.json`.
- **ISS orbital elements:** [CelesTrak](https://celestrak.org/NORAD/elements/), propagated with [satellite.js](https://github.com/shashwatak/satellite-js).
- Exact resized download URLs are recorded in `scripts/download-textures.mjs`.
