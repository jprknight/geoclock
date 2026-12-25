# Imagery, offline behavior, and storage

[Knowledge base](knowledge.md) | [Local edition](local-edition.md) | [Build and release](build-and-release.md)

## What is included and what is optional

The launcher includes the app, twelve 2004 NASA Blue Marble monthly textures, 2016 NASA Black Marble night lights, NOAA ETOPO 2022 ocean relief, the 10 m Bermuda Sentinel-2 crop, boundaries, civil time-zone data, and the Sentinel-2 coverage index. No large worldwide detail pack is included. Solar position and civil time continue to be calculated without an internet connection. See the [source credits](../README.md#imagery-and-attribution) and [layer behavior](knowledge.md#earth-civil-time-and-iss) for dates, attribution, and interpretation.

| Dataset | What the local edition can save | Offline behavior |
| --- | --- | --- |
| NASA GIBS terrain | Visited `BlueMarble_NextGeneration` tiles and an optional worldwide level-3 overview (50 tiles). | Uses saved detail, the saved overview, or bundled imagery. The overview is not a complete download of levels 3-7. |
| NASA GIBS observed lights | Visited `VIIRS_Night_Lights` tiles from the 2016 composite and an optional worldwide level-3 overview (50 tiles). | Uses saved imagery or bundled global lights. These are not current lights or outage reports. |
| MindEarth SUPR-NTL 2025 | Rendered modeled light tiles from visited views; the optional worldwide pack saves native Zarr shards and metadata for all eight pyramid levels (0-7). | The native pack is read from disk when needed. No-data pixels can fall back to NASA lights; modeled darkness is not treated as missing. The model starts at roughly 137 m near the equator and is not a direct observation. |
| Sentinel-2 quarterly mosaic | Visited RGB Cloud Optimized GeoTIFF (COG) byte ranges or a pack for one Military Grid Reference System (MGRS) cell, one 2025 quarter, and one resolution: 10, 20, 40, 80, 160, or 320 m. | Saved imagery can be used at a different requested zoom or quarter. The map labels the saved-pack fallback; uncovered areas or missing detail use NASA. Packs do not remove the normal limits on where the mosaic can be rendered. |

[NASA GIBS](https://earthdata.nasa.gov/gibs) supplies the zoomed NASA tiles. [SUPR-NTL](https://doi.org/10.5281/zenodo.24776933) is a [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) MindEarth model based on NASA Black Marble VNP46A2 and Copernicus Sentinel-2. The [Taylor Geospatial mosaic on Source Cooperative](https://source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics) contains modified Copernicus Sentinel data 2025. Verify provider terms, attribution, and rate limits before distributing bulk source imagery or expanding the packs.

## How storage is measured

- Choose a budget in **Settings > Local imagery storage** before saving imagery. The suggested **10 GiB** is a limit, not an allocation or a predownload. The retention switches apply to new data from visited areas. They do not delete existing files or prevent an explicitly requested pack.
- The launcher reports logical bytes of recognized saved imagery files, including the per-block headers for Sentinel ranges, not filesystem blocks. It reports the bundled launcher and available disk space separately, and **Application updates** reports downloaded app bytes, including staged bytes. These totals exclude browser storage, settings files, pack inventory files, and filesystem overhead.
- Measure and confirm a pack before downloading. The number is the remaining data needed for the current measurement, not a fixed published size. Only one pack operation runs at a time. The launcher checks budget and free disk space before starting and reserves the remaining pack bytes against the imagery budget. Complete files can be reused after pausing or restarting. A pause is not a completed pack.
- Use **Download regional Sentinel-2 detail** to enter a cell ID such as `31UGR` or select **Use map center** in a zoomed view. Choose a quarter and resolution, measure, and save. Removing a region preserves blocks referenced by other regional packs; a dataset-wide clear removes the corresponding saved packs and visited imagery. Pack removal may remove the same cached objects used in visited views.

[NASA pack measurement](../cmd/geoclock/packs.go) checks the provider's reported size of each missing overview tile. The [SUPR-NTL inventory](../cmd/geoclock/modeled_pack.go) uses the source's S3 object listing and metadata lengths and pins fresh downloads to provider ETags; already saved raw objects are matched by path and size during remeasurement, so a same-size provider replacement is not detected by that check. Regional [preflight](../src/sentinel-io.ts) enumerates the selected overview's compressed tile offsets in the red (`B04`), green (`B03`), and blue (`B02`) bands. It saves 256 KiB aligned ranges (the final range can be shorter), plus required TIFF metadata. The [launcher](../cmd/geoclock/region_pack.go) validates the plan and source revisions. Saved-pack reads are cache-only: a missing block does not cause an upstream request.

## Measured sizes

These are measurements from the local-edition work, not permanent provider guarantees. One GiB is 1,073,741,824 bytes. See [release assets](build-and-release.md#launcher-preview) for actual installer sizes.

| Item | Bytes | How it was measured |
| --- | ---: | --- |
| Local web-update ZIP | 7,840,065 | Built application archive without the hosted service worker. Measured locally; not a published signed update. |
| NASA GIBS observed night-light overview | 1,520,433 | All 50 level-3 tiles downloaded into an empty cache. |
| Worldwide SUPR-NTL 2025 pack | 4,610,895,130 | Preflight of 601 objects, including metadata; the full pack was not downloaded in that check. |
| Sentinel-2 `31UGR`, Q3 2025, 320 m | 1,573,380 | Six saved blocks from an empty cache. Rendered near Luxembourg after reload using only cached Sentinel ranges. |
| Full Sentinel-2 2025 RGB `_0_0` source inventory | 52,282,571,008,125 | Sum of 352,623 COG file lengths across four quarters, about 52.28 TB. This is source data, **not** a regional pack or a GeoClock download. |

A separate inventory of NASA's downloadable 500 m products found **432,492,862 bytes** for [January Blue Marble](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) and **215,639,828 bytes** for [2016 Black Marble](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/). Of 96 linked monthly Blue Marble files, 20 returned HTTP 404 during the inventory. These JPEGs are not equivalent to the GIBS overview packs or evidence of a complete higher-resolution GIBS download.

## Live feeds and offline fallback

The local imagery budget does not govern browser-managed weather and ISS storage. Wind can retain one processed GFS analysis and label it stale; precipitation can retain one recent IMERG frame, which is hidden after 24 hours. US and Canadian radar, storm reports, and the GOES loop are not persistent offline archives. ISS estimates can use cached orbital elements, subject to their age limits. Each data source's timestamp describes its observation, analysis, or orbital epoch, not current live conditions. See [weather behavior](knowledge.md#weather-data) and [ISS age limits](knowledge.md#earth-civil-time-and-iss).
