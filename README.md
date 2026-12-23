# GeoClock

**Beautiful when nobody is interacting. Informative when someone explores.**

A fullscreen world clock that keeps the daylit hemisphere centered as the map rolls. The static GitHub Pages app needs no application server, accounts, API keys, or analytics. Enabled layers contact NOAA GFS for modeled weather systems, NASA SatCORPS for clouds, NASA EONET for tropical cyclone reports, and CelesTrak or Where the ISS at? for ISS orbital elements.

## Available now

- Current solar illumination and an illustrative twilight boundary, refreshed every ten seconds.
- WebGL 2 Earth rendering that adapts its quality profile to the display and measured GPU time, up to 3840 x 1920; Canvas 2D remains available as a 1440 x 720 fallback.
- A moving, sun-centered map with a dashed white International Date Line and local and UTC clocks.
- Hover or tap the map for the approximate time zone's local civil time, DST, and date.
- The estimated ISS position and a dotted yellow ground track for the preceding 30 and following 60 minutes, switchable in About.
- Smooth blending between twelve NASA monthly Earth textures according to the current date.
- Optional city lights, adjustable nighttime brightness, locally remembered settings.
- Experimental ocean-floor relief, sampled from NOAA ETOPO 2022 and switchable in About to compare with the original colors.
- Dots for 46 locations, on by default, with names where they fit and ticking local time on hover or tap.
- Named tropical cyclone markers, on by default, with reported positions, UTC timestamps, and source links.
- Optional global modeled wind speeds with selected low-pressure centers and UTC analysis time.
- Optional satellite cloud imagery with a UTC composite hour, visible stale/offline states, and a cached last image.
- Compact controls with connection status, data credits, and storm-report status inside About.
- Auto-hiding controls, keyboard shortcuts, fullscreen, and PNG export with the visible clock, map overlays, and source attribution.
- Recovery when browser connectivity or the Canvas graphics context returns.
- Select a location for coordinates, solar altitude, and daylight/twilight/night classification.
- Offline operation after the offline-ready indicator appears, including all twelve seasonal textures, night lights, and ocean relief.
- Responsive layouts, keyboard-operable controls, reduced-motion-friendly interface transitions, and visible download/storage errors.

The map uses a 2:1 equirectangular projection, not a 3D globe. It rolls westward to keep the subsolar longitude centered. Hover uses a 0.125-degree IANA-zone raster derived from Timezone Boundary Builder 2026f; it may be out of date and cannot reliably identify small islands or locations near boundaries. The dashed white date line is illustrative. The framed display fills the largest 2:1 rectangle that fits without cropping or stretching, and polar regions are stretched. WebGL 2 selects a resolution profile up to 3840 x 1920 based on display pixel size, GPU limits, and measured render time. If WebGL 2 is unavailable, Canvas 2D renders at 1440 x 720. Bundled NASA seasonal and night textures are 2048 x 1024, so 4K output upscales the source imagery rather than adding native 4K surface detail.

## What you are actually seeing

| Information | Time represented | Important limit |
| --- | --- | --- |
| Sunlight and day/night boundary | Current UTC instant | Low-order solar ephemeris for visualization, not navigation |
| Seasonal surface colors | Monthly 2004 Blue Marble composites blended for the current calendar month | Repeats each year; not daily satellite observations |
| Night lights | NASA Black Marble 2016 composite | Not live lights, outages, or historical reconstruction |
| Ocean-floor shading | Sampled NOAA NCEI ETOPO 2022 global relief | Static 0.25-degree bathymetry; shading is illustrative, not live ocean conditions |
| Rendering resolution | WebGL 2 adaptive profile up to 3840 x 1920 | Canvas 2D fallback is 1440 x 720; bundled surface textures are 2048 x 1024 |
| Tropical cyclone markers | Latest reported position for each open, named event listed by NASA EONET | Coverage can be incomplete or delayed; markers are not storm footprints, forecasts, or warnings |
| Weather systems (off by default) | Latest usable NOAA GFS zero-hour analysis | Global modeled 10 m winds and selected lows, not gusts, official storm identifications, fronts, or warnings |
| Satellite clouds (off by default) | Latest available NASA SatCORPS global composite hour | Enhanced cold clouds from the cloud mask and 10.8 µm infrared, not a photograph or storm classification; observation times vary and missing clouds do not mean clear sky |
| ISS marker and ground track | SGP4 estimate for the current time, with 30 minutes of past and 60 minutes of future track | Calculated from CelesTrak or Where the ISS at? orbital elements, not a live observation; uncertainty increases as elements age |

Monthly textures are anchored on the fifteenth and blended between adjacent anchors, including across New Year. The smoothing is an artistic interpolation between observations, not daily satellite data. The visible twilight transition is softened approximately from solar altitude -6 degrees to +3 degrees; point inspection uses geometric solar altitude without refraction or terrain. Sunlight and textures always follow the current UTC time.

The equations follow [NOAA's solar calculation reference](https://gml.noaa.gov/grad/solcalc/calcdetails.html), with UTC approximating UT1 and without a full high-precision ephemeris. Solar positions are approximate.

## Storms

The **Storms** layer starts enabled and checks for named tropical storms, hurricanes, typhoons, and cyclones from [NASA EONET](https://eonet.gsfc.nasa.gov/). Select **Storms** to disable the layer and its feed requests. Open a marker or **About > Storm reports** for the UTC position time and source links. The layer uses open Severe Storms records with tropical cyclone names and plottable positions; it excludes numbered systems and positions older than 48 hours. That cutoff controls what the map displays, not whether a storm is active. An empty or unavailable feed does not mean there are no storms worldwide.

Reports refresh every 15 minutes while the layer is enabled and the page is visible, and when the browser reconnects. Storm reports aren't cached for offline use. PNG exports include visible storm markers with NASA EONET attribution, but not the report panel. Use the [WMO regional advisory centers](https://community.wmo.int/site/knowledge-hub/programmes-and-initiatives/tropical-cyclone-programme-tcp/latest-advisories-rsmcs-and-tcwcs) and your local weather service for official guidance.

## Weather systems

Enable **About > Weather systems** or press **W**. The experimental layer is off by default, makes no weather-model requests while off, and remembers the setting. Global modeled 10 m wind speeds are colored green (20–33 knots), yellow (34–47), orange (48–63), and red (64+); winds below 20 knots are unshaded. The colors are a visualization of speed, not an official warning scale or storm classification. Strong winds can occur outside a selected low. The blue **L** marks a selected modeled low's center and central pressure in hPa. The existing named tropical cyclone reports and satellite cloud options are separate.

The browser fetches mean sea-level pressure, 10 m wind components, and surface height from the [NOAA GFS one-degree analysis](https://www.nco.ncep.noaa.gov/pmb/products/gfs/nomads/) via the [NOAA Open Data archive](https://registry.opendata.aws/noaa-gfs-bdp-pds/). It requests only the four needed GRIB2 fields. The global analysis covers land and ocean; the display looks for compact closed lows with cyclonic near-surface winds between 20 and 78 degrees latitude in each hemisphere. It excludes high-terrain centers, merges nearby candidates, and limits the display to six lows per hemisphere. A broad, tropical, frontal, weak, or small system can be missed; a modeled low is not necessarily a storm.

The badge shows the model's UTC analysis time. GFS cycles are six hours apart and take time to publish. These are modeled winds on a one-degree grid, not observations or gusts; small-scale and peak winds can be missed. GeoClock checks for newer analyses every 15 minutes while enabled and visible, and keeps one processed analysis for offline use. Analyses at least 12 hours old, offline data, and failed refreshes are marked stale. PNG exports include the visible wind colors, low centers, color key, and attribution. A previous cached pressure-only analysis cannot supply wind colors; the first wind analysis requires a connection.

## Satellite clouds

Enable **About > Satellite clouds** or press **C**. No cloud requests are made while the layer is off. The setting is remembered. The layer uses NASA SatCORPS Global Cloud Composite v2, combining its categorical cloud mask with 10.8 µm infrared brightness-temperature imagery. Clear and missing data are transparent; colder detected clouds are emphasized in white and warm clouds may be filtered out. This is an enhanced visualization, not photographic imagery, a storm identification, or a severe-weather warning.

The on-map label reports the **UTC composite hour**, never the download time. The composite combines geostationary and polar satellite inputs whose observation times and coverage vary across the map; it is not a simultaneous global observation. Missing coverage, warm clouds, or retrieval limitations can leave features invisible, especially at high latitudes. Transparent areas do not imply clear sky.

Availability is checked every 15 minutes while enabled and visible, and on reconnect or return to the tab. The two 1024 x 512 images are fetched only when the available composite hour changes. Clouds are rendered above the Earth and below storm markers, with illustrative day/night shading and a nighttime visibility floor. The hourly NASA service is an early-access research product and may be delayed or temporarily unavailable.

One last good processed PNG and its composite hour are stored atomically in Cache Storage, separately from application updates. Offline operation and failed refreshes retain it with a **Stale** label. Images are also marked stale four hours after their composite hour. A failed or empty image never replaces the last good one; unavailable data and storage failures are explicit. PNG exports include visible clouds, their composite hour, stale state, and attribution. Browser storage eviction may remove the saved cloud image independently of the app shell.

Source: [NASA SatCORPS Global Cloud Composite](https://satcorps.larc.nasa.gov/new/products/global-cloud-composite/index.html), [cloud mask](https://satcorps.larc.nasa.gov/product-explorer/products/gcc-geo-leo/cloud-mask/) and [10.8 µm infrared](https://satcorps.larc.nasa.gov/product-explorer/products/gcc-geo-leo/bt-10-8um/).

## Scope and roadmap

The priority is an uncluttered Earth display with clear data provenance and offline continuity. The Storms control is limited to reported named tropical systems; the experimental Weather systems layer shows selected modeled lows instead. Weather animation and additional event types remain future work.

## ISS

The ISS layer starts enabled and can be turned off in **About**. It fetches orbital elements from CelesTrak every 30 minutes, trying the [Where the ISS at? TLE API](https://wheretheiss.at/w/developer) if the primary feed fails, and uses satellite.js to estimate the ground track and position. About shows the source, element epoch, and approximate coordinates. A refresh warning appears only if both feeds fail. The last elements are stored locally for offline use; elements over one day old are flagged and positions more than three days from their epoch are hidden. The estimate is not suitable for navigation or satellite operations.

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

The hover raster is derived from the [2026f timezones-with-oceans-1970 GeoJSON](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f). To regenerate, install Pillow and run `python scripts/build-timezone-raster.py path-to-timezones-with-oceans-1970.geojson.zip`. Ordinary builds use the checked-in raster and work offline.

## Publish

In the repository's **Settings > Pages**, choose **GitHub Actions** as the source. Pushing `main` runs the checks and deploys the static `dist` artifact. Relative asset URLs and a scope-relative service worker support the `/geoclock/` project path. Expected site: <https://jprknight.github.io/geoclock/>.

HTTPS (or localhost) is required for offline support. The first successful production visit downloads the application, imagery, and time-zone raster. The indicator changes to **Offline ready** only after service worker installation completes. Browser storage eviction or private browsing restrictions can remove cached content. Updates wait until existing app tabs are closed; reopen online to install a new version. Preferences are stored locally, not synchronized.

## Imagery and attribution

Bundled imagery is resized NASA material, separate from the application source. NASA imagery is generally not copyrighted in the United States; individual third-party credits and NASA's [media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) still apply. No NASA or NOAA endorsement is implied, and no agency logos are used.

- **Blue Marble Next Generation, with topography:** NASA Earth Observatory, monthly 2004 composites. [Source and full-resolution downloads](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/). Bundled filenames `public/textures/01.jpg` through `12.jpg`.
- **Black Marble 2016:** NASA Earth Observatory, Suomi NPP VIIRS imagery. [Source and downloads](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/). Bundled filename `public/textures/night.jpg`.
- **Ocean-floor relief:** NOAA NCEI [ETOPO 2022 global relief model](https://www.ncei.noaa.gov/products/etopo-global-relief-model), sampled at 0.25-degree intervals. Bundled filename `public/textures/ocean-relief.png`; regenerate with `node scripts/build-ocean-relief.mjs`.
- **Detailed time-zone lookup:** [Timezone Boundary Builder 2026f](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f), based on [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The raster and IDs are `public/textures/timezone-zones.png` and `src/timezone-zones.json`.
- **International Date Line:** public-domain Natural Earth [geographic lines](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-geographic-lines/), bundled in `src/international-date-line.json`.
- **ISS orbital elements:** [CelesTrak](https://celestrak.org/NORAD/elements/), propagated with [satellite.js](https://github.com/shashwatak/satellite-js).
- Exact resized download URLs are recorded in `scripts/download-textures.mjs`.
