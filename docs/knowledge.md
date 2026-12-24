# GeoClock session knowledge

This is the project handoff through December 23, 2026. It records current behavior, decisions that changed during the session, and lessons worth carrying into future work. See the [README](../README.md) for setup and attribution.

## Product direction

- [GeoClock](https://jprknight.github.io/geoclock/) is a fullscreen world clock for an all-day display. The Earth is the main interface; controls and explanations should stay out of its way until needed.
- The project started as Earth Sunlight Map and was renamed to `jprknight/geoclock`. Use `/geoclock/` for the published site. It is a static TypeScript/Vite app on GitHub Pages: no application server, accounts, API keys, or analytics. Some enabled layers fetch public feeds directly from the browser.
- Fit the **whole 2:1 map** into the largest available rectangle by default. Do not crop or stretch it to fill a differently shaped screen. Keep the daylit side centered by rolling the **map** with the subsolar longitude. Scroll up, spread two fingers, or Ctrl+double-click land to snap to its region, country, then first-level subdivision. Scroll down, pinch inward, or click to step out; press Esc to reset. Sunlight keeps updating in each view.
- The local and UTC clocks use the same size as the date; UTC stays gold. The local clock follows the browser's time zone and daylight saving rules, rather than being hard-coded to Eastern time. On wide maps the controls are centered in the bottom clock row; on narrow maps they sit above it. Status and credits belong in **About**.
- **Storms**, **Wind**, **Precipitation**, and **None** are mutually exclusive. Storms is the default because the cyclone should appear without clicks. Respect saved choices. **ISS**, **Lights**, and **Cities** are independent and on by default. Display preferences are local to the browser.

## Earth, civil time, and ISS

| Layer | What it shows | What to keep in mind |
| --- | --- | --- |
| Sunlight | Calculated day, night, and twilight for the current UTC instant. A map click reports coordinates, geometric solar altitude, and the light condition. | Approximate solar geometry, not an observation or navigation tool. A click must use the longitude of the last rendered map, not a fixed map or a newer clock tick. |
| Surface and lights | NASA Blue Marble Next Generation monthly composites from 2004 and NASA Black Marble city lights from 2016. Monthly textures blend between the fifteenth of each month, including December to January. | Static source imagery. The seasonal blend is interpolation, not daily satellite imagery. Night brightness affects the terrain without extinguishing the lights; lights should not brighten the day side. |
| Ocean-floor relief | Static blue depth shading and subtle relief from NOAA ETOPO 2022, sampled at 0.25 degrees. | Not ocean weather. The accepted experiment is enabled by default; uncheck **Ocean-floor relief (experimental)** in About to compare with the original. The baseline is tagged [`pre-ocean-style-experiment-2026-12-21`](https://github.com/jprknight/geoclock/tree/pre-ocean-style-experiment-2026-12-21). |
| Civil time | Hover or tap uses the bundled, approximate IANA time-zone raster from Timezone Boundary Builder 2026f, based on OpenStreetMap. | Civil zones are not 24 straight solar bands. The 0.125-degree raster can miss small islands and be imprecise near boundaries. Do not use the visual Date Line to infer a zone. |
| Date Line | Illustrative Natural Earth geometry drawn as round white dots. | Kept as a visual reference after the other time-zone lines were removed. The Date Line and the rolling map's left/right seam are different things. |
| Cities | 47 geographic locations with dots, collision-aware labels, and ticking local clocks on hover, focus, or tap. | Anchor the **dot**, not the label, to the coordinates. Hide a crowded or clipped label without dropping its dot. Riyadh prefers a left-side label. Paris, Rio de Janeiro, Pune, and Hyderabad were removed after clipping; Cape Town was restored alongside Johannesburg. |
| ISS | Estimated position and yellow dotted ground track from SGP4 propagation of orbital elements. | The track shows 30 minutes behind and 60 ahead. Shorter windows could appear to stop near the Date Line; 60 minutes in both directions made overlapping passes. Wrap at the map seam, but do not join the endpoints or present the estimate as a live observation. |

ISS orbital elements refresh every 30 minutes. Try [CelesTrak](https://celestrak.org/NORAD/elements/) first and [Where the ISS at?](https://wheretheiss.at/w/developer) before showing a refresh warning. A real HTTP 403 motivated the fallback. Cached elements are marked old after one day; positions are hidden if the epoch is more than three days away.

### Rendering invariants

- [The renderer](../src/renderer.ts) uses WebGL 2 profiles from 1440 to 3840 pixels wide, selected using available graphics limits, display size and pixel density, and measured GPU time. The maximum is 3840 x 1920, not stretched 3840 x 2160. Canvas 2D is capped at 1440 x 720. Both use the same underlying 2048 x 1024 Earth textures, so 4K output does not create extra surface detail.
- Earth, overlays, tooltips, and geographic inspection share the [map view](../src/map-view.ts) and [wrapped map paths](../src/map-path.ts). Draw overlays against the view and canvas dimensions of the Earth frame that actually rendered. The view determines the visible region, not the Sun's position.
- Geographic snapping uses offline, simplified Natural Earth boundaries, with approximate regional frames and country/subdivision extents. Country framing focuses on the selected landmass and nearby islands, omitting distant territories. Small areas can be missing; do not treat these as authoritative boundaries.
- Region views draw solid white country outlines and non-overlapping names over visible land. In country and subdivision views, draw only the selected country's solid outline and dotted internal borders. Skip the white lines for Bermuda and other mapped islands under 1,000 km² without land borders at region and country depth, not subdivision depth. Use Natural Earth country codes to find a subdivision's parent and omit artificial antimeridian edges. The world view stays free of political borders; the illustrative International Date Line is separate.
- The first WebGL deployment exposed an upside-down texture mapping and separately lost city lights on the night side. Check north-up orientation, dark terrain versus light emission, visible twilight, and seam behavior in both renderers. Report context loss and reconstruct resources when the browser restores the context.
- At every zoomed view, [map detail](../src/map-detail.ts) requests only the visible NASA GIBS `BlueMarble_NextGeneration` EPSG:4326 tiles (500m matrix, levels 3-7). Draw the tiles directly in the map projection at the Earth canvas size, wrapping tile columns at the antimeridian. Night terrain uses the brightness setting with a perceptual lift for visibility. When lights are enabled and some of the view is dark, load the 2016 `VIIRS_Night_Lights` tiles and composite them over the dimmed terrain; fall back to bundled global lights if unavailable. Both tile sources have separate bounded caches. Bermuda uses its bundled 10 m Sentinel-2 crop at all three depths; only the region view feathers the crop into surrounding ocean. Keep static imagery distinct from the monthly blend and live observations.

## Weather data

| Data | Current use | Do not imply |
| --- | --- | --- |
| [NASA EONET](https://eonet.gsfc.nasa.gov/) event reports | Named and numbered tropical cyclones, tropical storms, hurricanes, and typhoons; recent positions and source links. | Complete global coverage, exact motion between reports, a footprint, or a forecast. |
| NOAA GOES-East and GOES-West Band 13 infrared | Recent images of the cloud structure around an EONET cyclone within either usable disk. | Rainfall radar, wind speed, a storm warning, exact storm boundaries, or worldwide coverage. |
| [NOAA GFS zero-hour analysis](https://www.nco.ncep.noaa.gov/pmb/products/gfs/nomads/) | Global modeled surface winds and a limited selection of compact extratropical lows in **Wind** mode. | Satellite imagery, precipitation intensity, gusts, or an official storm inventory. |
| [NASA IMERG](https://gpm.nasa.gov/data/imerg) via GIBS | Satellite-estimated half-hourly rain and snow rates over land and ocean. | Live radar, a forecast, or a storm warning; transparent areas can also mean missing data. |
| [NOAA MRMS base reflectivity](https://radar.weather.gov/) | Recent radar echoes in US country and state views when Precipitation is on. | Surface rain rate, precipitation type, proof of dry conditions, or a warning. |

### Storm reports and animation

- [The EONET parser](../src/storm-feed.ts) validates timestamps and coordinates, deduplicates positions by timestamp, and retains up to 48 hours of reported history. The track is a line between those reports; a single point does not make a track. A blank layer can mean there are no recent usable reports, a feed problem, or imagery coverage limits. It does not prove there are no storms.
- The name filter originally rejected `Tropical Cyclone 08P` (Zita), despite usable EONET positions. Numbered cyclone designations are now accepted; unrelated events and non-cyclone labels such as Invests remain excluded. Zita was used for live verification during this session, not as a permanent feature or always-available test case.
- [Storms](../src/storms.ts) checks EONET every 15 minutes while enabled and visible, and retries on reconnect. By default it plays the most recently reported storm within either GOES disk. For overlapping coverage it uses the more direct view, not both feeds. Select its imagery for the report or use **About > Storm reports**. A report's **Show on map** can switch to another storm's available imagery and track.
- **Play on the map automatically, without a location dot.** Earlier builds played inside a report inset, then put a rectangular crop on the map, then left a dot visible while loading or playing. None met the intended experience. The deployed result is masked imagery beneath the track, not an inset or a pasted square. The report's map click target shows no dot and only becomes available when imagery is displayed.
- [Satellite playback](../src/storm-satellite.ts) requests at most seven 678 x 678 JPEGs at 20-minute intervals with a 20-minute publication buffer, and needs at least two usable scans. It generates timestamped filenames rather than downloading the large NOAA directory listing. The player labels the UTC **scan** time, supports Pause and Stop, and distinguishes missing scans from a failed refresh. It can keep prior frames on screen when an update fails. Disabling Storms stops its feed and imagery requests.
- [The GOES projection](../src/goes.ts) maps the [ABI fixed grid](https://www.star.nesdis.noaa.gov/atmospheric-composition-training/satellite_data_goes_imager_projection.php) into a bounded equirectangular region around the last reported position, avoiding source annotation pixels. GOES-18 (West) is centered at 137 W and GOES-19 (East) at 75.2 W. Playback draws wrapped copies at the rolling seam. Do not substitute a rectangular crop or assume a different satellite uses the same center, grid, or image margins.
- The transparency mask uses brightness and color saturation to suppress ocean/background, with a circular fade near the region edge. It is an approximation from an enhanced infrared JPEG: it can include nearby clouds or miss storm features. A satellite cloud mask would distinguish cloudy from clear pixels, but that still would not assign every cloud to a particular storm.

### Wind and other weather ideas

- The browser uses NOAA's public GFS archive, requesting four one-degree GRIB2 fields by byte range: mean sea-level pressure, east and north 10 m wind, and surface height. [Feed selection](../src/gfs-feed.ts) and [decoding](../src/gfs-grib.ts) are separate from [map presentation and cache](../src/weather-systems.ts).
- Green is **20-33 kt**, yellow **34-47 kt**, orange **48-63 kt**, red **64+ kt**. Winds below 20 kt are unshaded. Blue `L` labels show selected modeled lows and their central pressure. The low selector excludes tropical and polar regions and high terrain and can miss broad or weak systems.
- GFS publishes analyses in six-hour cycles. Use the analysis UTC time, not fetch time. Keep the last processed result when offline; mark it stale after 12 hours or when offline or a refresh failed.
- Global NASA GIBS cloud fraction and a colder-cloud variant were tried and removed. Layers of clouds looked like a blanket and did not identify distinct storms or fronts. Cold clouds alone are not evidence of a severe storm. Wind-speed shading with no wind-flow lines was the chosen visualization; pressure outlines were not the final design.
- [Precipitation](../src/precipitation.ts) is a separate, opt-in mode using NASA GIBS half-hourly IMERG imagery. The compact WMTS Domains endpoint discovers published UTC intervals; every tile in a frame uses the same timestamp. At zoom 2 the EPSG:4326 matrix has 5 by 3 tiles spanning 81 degrees each, so crop its padded east and south edges before wrapping the global raster. On-demand playback fetches at most two older hourly snapshots and returns to the latest. Only the latest complete frame is saved as one timestamped PNG in Cache Storage for offline reloads; the display limit remains 24 hours after observation.
- [US radar](../src/precipitation-radar.ts) queries NOAA's CONUS, Alaska, or Hawaii scan catalog, then locks the geographic PNG export to that raster ID so the UTC label matches the pixels. It is opt-in with Precipitation and only requested at US country or subdivision depth. Refresh every five minutes while visible, reject scans at least 30 minutes old, and fall back to IMERG when radar cannot be shown. NOAA reflectivity gets its own legend and is not cached offline.

## Offline, deployment, and regression lessons

- `npm run build` type-checks, builds with Vite, and generates a versioned service worker from `dist`. The first successful HTTPS or localhost **production** visit precaches the app, all 12 Earth textures, night lights, relief, and the time-zone raster. Development mode does not exercise that cache. Storage eviction and private browsing can limit offline use.
- Preferences, the processed Wind analysis, and ISS elements are held locally. Storm reports and the live satellite loop are not an offline archive. Network loss must not stop calculated sunlight or the bundled map from working. Distinguish stale observed or modeled data from current calculated time.
- [The Pages workflow](../.github/workflows/pages.yml) runs on pushes to `main` and offers `workflow_dispatch`. It installs dependencies, runs Vitest and Playwright, builds the app, and publishes `dist` only after checks pass. Use relative asset URLs and a scope-relative service worker so the `/geoclock/` project path works.
- A push is not proof of deployment. Check the Actions run for the commit, confirm Pages serves the new asset bundle, then use a fresh browser context to verify the affected interaction. New builds check for updates periodically while visible and online. A ready worker shows **Update available** and applies only on request; only the accepting tab reloads. Tabs predating the notice may need to be closed and reopened once.
- `npm test` covers logic; `npm run test:e2e -- storms.spec.ts` targets the storm flow. Run `npm run build` before browser tests, which use the production preview. `npm run test:e2e -- --workers=2` runs the full browser suite locally.
- In map click tests, pick an unobstructed canvas hit point. A city label can move over the center with the Sun and intercept the click. For tests of satellite placement and wrapping, use fixed UTC times and a known location. When testing scan refresh while paused, use non-overlapping scan ranges: a reused UTC scan is valid and does not prove the refresh failed.
- A later Pages attempt failed on a separate texture-recovery test once; an unchanged retry passed. Do not bypass the deployment gate. When changing network or offline tests, account for service-worker caching and assert the behavior the user actually sees.

### Selected milestones

| Revision | Milestone |
| --- | --- |
| `3c6bf0e`, `a64ff58`, `4bfd74b` | Adaptive WebGL, north-up texture correction, and night-light recovery. |
| `b5cad14`, `819d1c8` | Right-side layer controls; removal of global Clouds and Save Image; dotted white Date Line. |
| `8ed86fe`, `e198efe` | Reported cyclone tracks and recognition of numbered storms. |
| `c51d31c`, `6265909` | NOAA loop moved from the report inset to a geographically aligned map overlay. |
| `cf4ba51`, `c990c91` | Automatic masked playback and removal of the location dot, even while imagery is loading. |
| `fb42cc0`, `a778d42` | Deterministic storm refresh test and successful no-dot Pages rollout. |

## What to do next

**Recommended next: an opt-in Keep screen awake setting.** It was proposed for all-day monitor use and remains unimplemented. Use the browser's Screen Wake Lock API where available, request it only while enabled and visible, and handle denial or loss without stopping the map. This adds no feed or map clutter.

An explicit stale-age policy for cyclone imagery would complement the UTC scan label and existing failure messages. Additional natural events were discussed as a possible separate, opt-in feature, not a commitment to add map markers.

**Out of scope unless explicitly reopened:** Time Travel and seasonal fast-forward; Sun or Moon overhead markers; a redundant `LIVE` badge; a visible analog dial or solar-hour grid; drawn civil time-zone boundaries and country outlines; global Clouds; Save Image; wind-flow lines; and cyclone location dots. Keep the underlying live sunlight, civil-time lookup, seasonal blending, and reported storm tracks.
