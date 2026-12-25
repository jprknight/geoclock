# GeoClock

**Beautiful when nobody is interacting. Informative when someone explores.**

A fullscreen world clock that keeps the daylit hemisphere centered as the map rolls. The static GitHub Pages app needs no application server, accounts, API keys, or analytics. Enabled layers contact NOAA GFS for modeled winds, NASA EONET and NOAA GOES-East/West for tropical cyclones, NASA GIBS, NOAA MRMS and Environment and Climate Change Canada for precipitation, and CelesTrak or Where the ISS at? for ISS orbital elements.

## Download GeoClock Local

The first unsigned preview for Windows, macOS, and Linux is available from [GeoClock Local 0.1.0 Preview 1](https://github.com/jprknight/geoclock/releases/tag/launcher-v0.1.0-preview.1). Choose the installer or package for your operating system and CPU from the **Assets** section.

These previews are unsigned. macOS is not notarized, and Windows or Linux security tools may warn before installation.

## Available now

- Current solar illumination and an illustrative twilight boundary, refreshed every ten seconds.
- WebGL 2 Earth rendering that adapts its quality profile to the display and measured GPU time, up to 3840 x 1920; Canvas 2D remains available as a 1440 x 720 fallback.
- A moving, sun-centered map with a dotted white International Date Line and local and UTC clocks.
- Hover or tap the map for the approximate time zone's local civil time, DST, and date.
- The estimated ISS position and a dotted yellow ground track for the preceding 30 and following 60 minutes.
- Smooth blending between twelve NASA monthly Earth textures according to the current date.
- Night lights and adjustable nighttime terrain brightness. Zoomed terrain is brightened for visibility.
- Optional high-detail modeled 2025 night lights in zoomed views, with NASA 2016 lights as a fallback where estimates are unavailable. Enable **Estimated high-detail night lights** in Settings.
- Blue ocean-floor relief at every zoom level, sampled from NOAA ETOPO 2022.
- Dots for 47 locations, on by default, with names where they fit and ticking local time on hover or tap.
- Reported tropical cyclone tracks and automatic, masked infrared animation within NOAA GOES-East or GOES-West coverage.
- Optional global modeled wind speeds with selected low-pressure centers and UTC analysis time.
- Optional satellite-estimated rain and snow with a short on-demand playback and one offline frame.
- Settings contains one weather layer at a time (Storms by default) and independent ISS, Lights, and Cities toggles (all on by default). Choices are saved in the browser; Settings shows connection status, data credits, and storm-report status.
- Auto-hiding controls, keyboard shortcuts, and fullscreen.
- Recovery when browser connectivity or the Canvas graphics context returns.
- Select a location for coordinates, solar altitude, and daylight/twilight/night classification.
- Scroll up or spread two fingers to snap to a region, then the selected country, then its state or other first-level subdivision. Scroll down or pinch two fingers together to step out. Drag with the left mouse button to pan in country and subdivision views; press **Esc** to return to the rolling world view. Country framing focuses on the selected landmass and nearby islands, so distant territories may be omitted. Simplified boundaries are approximate; some small places or subdivisions may not be represented. NASA GIBS provides higher-resolution Blue Marble terrain and Black Marble night-light tiles for zoomed views; tiles are loaded on demand, cached locally, and blended with calculated sunlight. The static regional basemap is not the seasonal blend, a current satellite image, or street-level mapping. The lower-resolution global textures remain the offline fallback.
- Central America and the Caribbean have separate regional views. Zoom near Bermuda or on the **Hamilton** marker to open its local region, then zoom again for the territory and a parish or municipality.
- Region views show solid white country outlines and country names where they fit. Country and subdivision views show only the selected country's solid white outline and dotted state or province borders. The world view omits political borders.
- Bermuda and other mapped islands under 1,000 km² without land borders omit white lines in region and country views. Regional names and subdivision-view borders remain available.
- Bermuda's regional, territory, and parish views use a bundled 10 m Sentinel-2 true-color image blended with calculated daylight. The regional view fades the image into the surrounding ocean; NASA Blue Marble is the fallback.
- Offline operation after the offline-ready indicator appears, including all twelve seasonal textures, night lights, and ocean relief.
- A new version waits in the background and shows **Update available** once ready. **Reload to update** refreshes only the tab where you accept it.
- Responsive layouts, keyboard-operable controls, reduced-motion-friendly interface transitions, and visible download/storage errors.

The map uses a 2:1 equirectangular projection, not a 3D globe. It rolls westward to keep the subsolar longitude centered. Hover uses a 0.125-degree IANA-zone raster derived from Timezone Boundary Builder 2026f; it may be out of date and cannot reliably identify small islands or locations near boundaries. The dotted white date line is illustrative. The framed display fills the largest 2:1 rectangle that fits without cropping or stretching, and polar regions are stretched. WebGL 2 selects a resolution profile up to 3840 x 1920 based on display pixel size, GPU limits, and measured render time. If WebGL 2 is unavailable, Canvas 2D renders at 1440 x 720. Bundled NASA seasonal and night textures are 2048 x 1024, so 4K output upscales the source imagery rather than adding native 4K surface detail.

## What you are actually seeing

| Information | Time represented | Important limit |
| --- | --- | --- |
| Sunlight and day/night boundary | Current UTC instant | Low-order solar ephemeris for visualization, not navigation |
| Seasonal surface colors | Monthly 2004 Blue Marble composites blended for the current calendar month | Repeats each year; not daily satellite observations |
| Zoomed-region map detail | Native equirectangular NASA GIBS Blue Marble tiles at every zoomed view; 10 m Sentinel-2 at all three Bermuda zoom levels (March 5, 2026) | Static daylight basemaps, not the seasonal blend; offline views use cached tiles or the bundled global textures |
| Night lights | NASA Black Marble 2016 composite; higher-resolution NASA GIBS tiles in zoomed night views | Not live lights, outages, or historical reconstruction; offline zoom uses cached tiles or bundled global lights |
| Estimated night-light detail (optional) | MindEarth SUPR-NTL 2025, modeled from NASA Black Marble and Copernicus Sentinel-2, on a roughly 137 m grid at the equator | Inferred, not directly observed or current; finer details may be wrong. No offshore data, Antarctica, or areas with missing input; NASA lights fill gaps where available. |
| Ocean-floor shading | Sampled NOAA NCEI ETOPO 2022 global relief; water tint applied to zoomed imagery before daylight shading | Static 0.25-degree bathymetry; zooming does not add depth detail, and uncertain coastal pixels retain their original colors |
| Rendering resolution | WebGL 2 adaptive profile up to 3840 x 1920 | Canvas 2D fallback is 1440 x 720; bundled surface textures are 2048 x 1024 |
| Tropical cyclones | Latest reported position and, on selection, reported positions from the last 48 hours | NASA EONET can be incomplete or delayed; tracks are not storm footprints, forecasts, or warnings |
| Weather systems (off by default) | Latest usable NOAA GFS zero-hour analysis | Global modeled 10 m winds and selected lows, not gusts, official storm identifications, fronts, or warnings |
| ISS marker and ground track | SGP4 estimate for the current time, with 30 minutes of past and 60 minutes of future track | Calculated from CelesTrak or Where the ISS at? orbital elements, not a live observation; uncertainty increases as elements age |

Monthly textures are anchored on the fifteenth and blended between adjacent anchors, including across New Year. The smoothing is an artistic interpolation between observations, not daily satellite data. The visible twilight transition is softened approximately from solar altitude -6 degrees to +3 degrees; point inspection uses geometric solar altitude without refraction or terrain. Sunlight and textures always follow the current UTC time.

The equations follow [NOAA's solar calculation reference](https://gml.noaa.gov/grad/solcalc/calcdetails.html), with UTC approximating UT1 and without a full high-precision ephemeris. Solar positions are approximate.

## Storms

**Storms** starts enabled unless another weather setting was saved. It checks for named and numbered tropical storms, hurricanes, typhoons, and cyclones from [NASA EONET](https://eonet.gsfc.nasa.gov/). Select the storm imagery or open **Settings > Storm reports** to see UTC positions and source links. Use **Show on map** in a report to display that storm's available imagery and track. If only one position is available, no track is drawn. The line connects reports without estimating the exact path between them or extending it into the future. Select **None** or another weather layer to disable the layer and its feed requests. Positions older than 48 hours are excluded. That cutoff controls what the map displays, not whether a storm is active. An empty or unavailable feed does not mean there are no storms worldwide.

Reports refresh every 15 minutes while the layer is enabled and the page is visible, and when the browser reconnects. Storm reports aren't cached for offline use. Use the [WMO regional advisory centers](https://community.wmo.int/site/knowledge-hub/programmes-and-initiatives/tropical-cyclone-programme-tcp/latest-advisories-rsmcs-and-tcwcs) and your local weather service for official guidance.

The most recently reported storm within GOES coverage automatically loads up to seven recent NOAA Band 13 infrared frames sampled 20 minutes apart. GeoClock chooses the better view from [GOES-East](https://www.star.nesdis.noaa.gov/GOES/fulldisk_band.php?sat=G19&band=13&length=12) or [GOES-West](https://www.star.nesdis.noaa.gov/GOES/fulldisk_band.php?sat=G18&band=13&length=12). East adds Atlantic and Caribbean coverage, but the two satellites do not cover every storm worldwide. Frames play beneath the track without a location dot, refresh with the reports, and show each scan's UTC time with Pause and Stop controls. The approximate transparency mask suppresses warmer background pixels; it can omit cloud features or include unrelated clouds and is not an authoritative storm outline. Infrared colors depict cloud-top temperatures, not rainfall, winds, or forecasts.

## Weather systems

Select **Wind** in Settings or press **W**. The experimental layer is off by default and makes no weather-model requests while off. Global modeled 10 m wind speeds are colored green (20–33 knots), yellow (34–47), orange (48–63), and red (64+); winds below 20 knots are unshaded. The colors are a visualization of speed, not an official warning scale or storm classification. Strong winds can occur outside a selected low. The blue **L** marks a selected modeled low's center and central pressure in hPa.

The browser fetches mean sea-level pressure, 10 m wind components, and surface height from the [NOAA GFS one-degree analysis](https://www.nco.ncep.noaa.gov/pmb/products/gfs/nomads/) via the [NOAA Open Data archive](https://registry.opendata.aws/noaa-gfs-bdp-pds/). It requests only the four needed GRIB2 fields. The global analysis covers land and ocean; the display looks for compact closed lows with cyclonic near-surface winds between 20 and 78 degrees latitude in each hemisphere. It excludes high-terrain centers, merges nearby candidates, and limits the display to six lows per hemisphere. A broad, tropical, frontal, weak, or small system can be missed; a modeled low is not necessarily a storm.

The badge shows the model's UTC analysis time. GFS cycles are six hours apart and take time to publish. These are modeled winds on a one-degree grid, not observations or gusts; small-scale and peak winds can be missed. GeoClock checks for newer analyses every 15 minutes while enabled and visible, and keeps one processed analysis for offline use. Analyses at least 12 hours old, offline data, and failed refreshes are marked stale. A previous cached pressure-only analysis cannot supply wind colors; the first wind analysis requires a connection.

## Precipitation

Select **Precipitation** to see NASA IMERG satellite-estimated rain and snow rates over land and oceans. The basemap dims while a precipitation frame is visible so rain (green through red) and snow (cyan through purple) stand out. The map shows the latest available half-hour interval and labels its UTC observation time, typically several hours behind the live clock. Separate rain and snow color bars share a scale in liquid-equivalent mm/h. Dry areas, rates below 0.1 mm/h, and missing observations are uncolored. This is not live radar, a forecast, or a warning.

The layer fetches data only when selected. **Play recent rain and snow** loads up to two earlier hourly snapshots on demand and then returns to the latest frame. Only the latest successful frame is saved for offline reloads. It is marked stale if a refresh fails or the tab goes offline, and is hidden when it reaches 24 hours old.

Zoom into the United States or a US state with **Precipitation** on to switch to [NOAA MRMS weather radar](https://radar.weather.gov/) when a recent scan is available. GeoClock checks for a new scan every five minutes in those views and labels it with its own UTC scan time. The radar legend shows echo strength (dBZ), not rain rate or rain versus snow. Clear areas may be dry or may lack coverage. Radar older than 30 minutes is not used; NASA IMERG remains the fallback if radar is unavailable, including offline when an IMERG frame is cached. Recent playback is for IMERG, not radar.

In supported Canadian country and province views, [Environment and Climate Change Canada's North American radar](https://eccc-msc.github.io/open-data/en/msc-data/obs_radar/readme_radar_geomet/) supplies a precipitation-type estimate derived from radar and a temperature model. Expand its legend for colors and intensity. Uncolored areas may be dry or outside radar coverage. The badge shows the radar product time, not the current time; scans older than 30 minutes fall back to IMERG. Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).

## Scope and roadmap

The priority is an uncluttered Earth display with clear data provenance and offline continuity. The Storms control is limited to reported tropical cyclones; the experimental Weather systems layer shows selected modeled lows instead. See the [project knowledge base](docs/knowledge.md) for decisions, deployment lessons, and remaining improvements.

## ISS

The ISS layer starts enabled and can be turned off using **ISS** in Settings. It fetches orbital elements from CelesTrak every 30 minutes, trying the [Where the ISS at? TLE API](https://wheretheiss.at/w/developer) if the primary feed fails, and uses satellite.js to estimate the ground track and position. Settings shows the source, element epoch, and approximate coordinates. A refresh warning appears only if both feeds fail. The last elements are stored locally for offline use; elements over one day old are flagged and positions more than three days from their epoch are hidden. The estimate is not suitable for navigation or satellite operations.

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

### Experimental local launcher

With Go 1.23 or newer installed, `npm run build:local` embeds the production app in `build/geoclock` (`build/geoclock.exe` on Windows). Run it to start a loopback-only server and open the default browser. Use `geoclock --no-browser` to start without opening a browser, and `geoclock quit` to stop the server. It uses port 47781 and reports an error if another service owns that port.

Open **Settings > Local imagery storage** to choose a budget (10 GiB suggested, or no configured limit) and which visited NASA terrain, NASA observed night-light, rendered SUPR-NTL tiles, and Sentinel-2 byte ranges to save. The panel reports the exact saved file bytes and lets you clear each dataset. When the limit is reached, saving pauses until you choose how to proceed; existing data is not evicted automatically. Turning off new caching does not remove saved tiles. Unvisited or incomplete Sentinel-2 areas may fall back to NASA offline.

The bundled app remains available without internet while the launcher is running. No service worker is registered for local app versions; the hosted edition retains its own worker. In Settings, two optional NASA GIBS overview packs cover the world at the coarsest zoomed level. The optional [MindEarth SUPR-NTL 2025](https://doi.org/10.5281/zenodo.24776933) pack includes the native 137 m modeled data and all pyramid levels; it is measured from the provider's public inventory, not from an estimate based on rendered tiles. It is licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and uses NASA Black Marble VNP46A2 and Copernicus Sentinel-2 inputs.

For high-resolution terrain, save a regional Sentinel-2 pack per MGRS grid cell, 2025 quarter, and resolution. GeoClock measures and stores the selected overview's cloud-optimized TIFF blocks for the three visible bands, rather than the full files, and keeps blocks shared with other packs. A saved overview can be coarser than the requested map detail; there may be gaps beyond the saved cells. Contains modified Copernicus Sentinel data 2025 from the Taylor Geospatial Source Cooperative [mosaic mirror](https://s2.source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics). All packs are opt-in. Pause a download and measure again to reuse completed data; failed or interrupted downloads are not marked complete.

**Application updates.** Launchers built with `GEOCLOCK_RELEASE_PUBLIC_KEY` (base64 of the raw 32-byte Ed25519 public key) check the latest GeoClock GitHub release for signed `web-<sequence>` builds. A verified update waits for confirmation in Settings. Switching opens the selected version in the current tab; other open tabs keep their versioned assets. Settings can also roll back to the previous version. Developer builds without a trusted publisher do not download app updates.

**Packaging.** The **Build local launcher candidates** workflow creates an Inno Setup EXE (per-user install), a macOS DMG containing `GeoClock.app`, and a Debian package for x64 and ARM64. These are unsigned development candidates, not public releases. Debian users need a graphical desktop, a default browser and `xdg-utils`. Windows and Debian provide a Quit shortcut/action; on macOS, run `GeoClock.app/Contents/MacOS/geoclock quit` from Terminal. Quit before uninstalling. Uninstalling keeps local data by default. To remove it, use the individual clear buttons in Settings or, after quitting, remove the GeoClock data folder: `%APPDATA%\GeoClock` on Windows, `~/Library/Application Support/GeoClock` on macOS, or `$XDG_CONFIG_HOME/GeoClock` (default `~/.config/GeoClock`) on Linux. Browser preferences are separate; clear site data for `http://127.0.0.1:47781` only if you also want to reset them.

**Release prerequisites.** Protect the `app-release` GitHub environment with required reviewers and restrict release tags to reviewed commits. Keep the Ed25519 PKCS#8 PEM private key in its `GEOCLOCK_RELEASE_PRIVATE_KEY` secret and the matching raw public key in the repository variable `GEOCLOCK_RELEASE_PUBLIC_KEY`. The `web-*` workflow signs the manifest, publishes the archive separately from Pages, and marks it latest. Publish launcher releases without changing the latest app tag. Rotate a compromised or retired key by distributing a newly signed launcher containing the replacement key; old launchers do not trust the new key. A fresh launcher is also the offline recovery path if a key is lost. Public launcher distribution still requires Windows signing and macOS Developer ID signing/notarization, plus install/uninstall tests on each target.

## World-clock references

The hover raster is derived from the [2026f timezones-with-oceans-1970 GeoJSON](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f). To regenerate, install Pillow and run `python scripts/build-timezone-raster.py path-to-timezones-with-oceans-1970.geojson.zip`. Ordinary builds use the checked-in raster and work offline.

Snapping uses simplified Natural Earth 50m country and 10m first-level subdivision polygons, with the 10m country outline and finer simplification for Bermuda. The overlay uses the country polygons for the solid outline and the separate 10m `ne_10m_admin_1_states_provinces_lines.json` dataset for dotted internal borders. Natural Earth country codes link the datasets independently of display names. All three assets are bundled for offline use. To regenerate, download the GeoJSON files from the [2024-01-24 Natural Earth GeoJSON snapshot](https://github.com/martynafford/natural-earth-geojson/tree/0b9a6ceb0a7032713abd9460ac1e995a9c60cd1e), then run `node scripts/build-boundaries.mjs path-to-countries-50m.json path-to-subdivisions.json path-to-subdivision-lines.json path-to-countries-10m.json`. Simplification, source age, disputed areas, and coverage limit precision; these are not authoritative boundaries.

## Publish

In the repository's **Settings > Pages**, choose **GitHub Actions** as the source. Pushing `main` runs the checks and deploys the static `dist` artifact. Relative asset URLs and a scope-relative service worker support the `/geoclock/` project path. Expected site: <https://jprknight.github.io/geoclock/>.

HTTPS (or localhost) is required for offline support. The first successful production visit downloads the application, imagery, and time-zone raster. The indicator changes to **Offline ready** only after service worker installation completes. Browser storage eviction or private browsing restrictions can remove cached content. A ready update shows a notice; accepting it reloads that tab. Preferences are stored locally, not synchronized.

## Imagery and attribution

Bundled imagery is resized NASA material, separate from the application source. NASA imagery is generally not copyrighted in the United States; individual third-party credits and NASA's [media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) still apply. No NASA or NOAA endorsement is implied, and no agency logos are used.

- **Blue Marble Next Generation, with topography:** NASA Earth Observatory, monthly 2004 composites. [Source and full-resolution downloads](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/). Bundled filenames `public/textures/01.jpg` through `12.jpg`.
- **Zoomed-region Blue Marble:** NASA EOSDIS [Global Imagery Browse Services (GIBS)](https://earthdata.nasa.gov/gibs), BlueMarble_NextGeneration Web Map Tile Service. Zoom tiles use a static Blue Marble basemap and are cached locally with a bounded tile cache.
- **Bermuda detail:** Contains modified [Copernicus Sentinel data](https://mcr.copernicus-climate.eu/licences/ec-sentinel) 2026. The [Sentinel-2 Level-2A scene](https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/S2C_20SLA_20260305_0_L2A) is cropped and reprojected to match the map. To regenerate the bundled WebP, install Rasterio and Pillow, then run `python scripts/build-bermuda-detail.py`. Ordinary builds use the committed image and don't contact the imagery archive.
- **Black Marble 2016:** NASA Earth Observatory, Suomi NPP VIIRS imagery. [Source and downloads](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/). The bundled `public/textures/night.jpg` is the global fallback; zoomed night views use NASA GIBS `VIIRS_Night_Lights` tiles where available.
- **SUPR-NTL 2025:** MindEarth (2026), [World Super-Resolution Nighttime Lights](https://doi.org/10.5281/zenodo.24776933), distributed by [Source Cooperative](https://source.coop/mindearth/supr-ntl) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). GeoClock colors and resizes the modeled radiance; zoomed-out views use the source's max-aggregated preview levels. Input data: NASA Black Marble VNP46A2 (Román et al., 2018, *Remote Sensing of Environment* 210, 113–143) and Copernicus Sentinel-2 (2025). The model omits dim background and offshore lights, has gaps at high latitudes, and may not match conditions on the ground.
- **Ocean-floor relief:** NOAA NCEI [ETOPO 2022 global relief model](https://www.ncei.noaa.gov/products/etopo-global-relief-model), sampled at 0.25-degree intervals. Bundled filename `public/textures/ocean-relief.png`; regenerate with `node scripts/build-ocean-relief.mjs`.
- **Detailed time-zone lookup:** [Timezone Boundary Builder 2026f](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f), based on [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The raster and IDs are `public/textures/timezone-zones.png` and `src/timezone-zones.json`.
- **International Date Line:** public-domain Natural Earth [geographic lines](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-geographic-lines/), bundled in `src/international-date-line.json`.
- **Geographic snapping:** public-domain Natural Earth [countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/) and [states and provinces](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/), simplified from the linked GeoJSON snapshot.
- **ISS orbital elements:** [CelesTrak](https://celestrak.org/NORAD/elements/), propagated with [satellite.js](https://github.com/shashwatak/satellite-js).
- Exact resized download URLs are recorded in `scripts/download-textures.mjs`.

## Sentinel-2 sharper imagery

For small areas (or larger ones on high-resolution displays), GeoClock automatically overlays the [2025 Sentinel-2 quarterly cloudless mosaic](https://source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics), matched to the displayed season where available. The mosaic is not live and requires a connection (about 30-40 MB per deep-zoom view). NASA imagery remains the fallback, including offline. Quarterly composites can show seams or color steps where coverage ends, especially along coasts. Contains modified Copernicus Sentinel data 2025, via Taylor Geospatial on Source Cooperative.

Regenerate `public/geography/sentinel-2025-tiles.bin` with `python scripts/build-sentinel-index.py` (requires DuckDB for Python). The index is excluded from the offline precache.
