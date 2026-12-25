# Build, test, and release GeoClock

[Knowledge base](knowledge.md) | [Local edition](local-edition.md) | [Imagery and storage](data-and-storage.md)

## Source layout

| Area | Where to look |
| --- | --- |
| Shared UI and rendering | [`index.html`](../index.html), [`main.ts`](../src/main.ts), [`renderer.ts`](../src/renderer.ts), [`map-view.ts`](../src/map-view.ts), [`map-detail.ts`](../src/map-detail.ts) |
| Geography and sharp imagery | [`geographic-snap.ts`](../src/geographic-snap.ts), [`sentinel-mosaic.ts`](../src/sentinel-mosaic.ts), [`sentinel-io.ts`](../src/sentinel-io.ts), [`estimated-night.ts`](../src/estimated-night.ts), [`public/geography`](../public/geography) |
| Browser-side local service | [`local-storage.ts`](../src/local-storage.ts), [`local-packs.ts`](../src/local-packs.ts), [`local-regions.ts`](../src/local-regions.ts), [`local-updates.ts`](../src/local-updates.ts) |
| Launcher, cache, and update service | [`cmd/geoclock`](../cmd/geoclock): `main.go` handles lifecycle and same-origin access; the cache and pack files manage disk writes, ranges, and quota; `release.go` stages and serves application versions. |
| Assets and native packaging | [`public/textures`](../public/textures), [`build-sw.mjs`](../scripts/build-sw.mjs), [`build-local.mjs`](../scripts/build-local.mjs), [`packaging`](../packaging), [`package-launcher.py`](../scripts/package-launcher.py) |

The local server listens only on IPv4 loopback and checks the exact host, origin when present, and browser fetch metadata for storage and update requests. It uses a session token for these requests and a separate CLI shutdown token. Provider routes are constrained to known datasets; the launcher is neither a shared network service nor a general-purpose proxy.

## Development and verification

Use Node.js 24 and npm. Local launcher builds also need Go 1.23 or newer. Run commands from the repository root:

```shell
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e -- --workers=2
```

`npm run dev` is for interactive frontend work. Playwright uses the production build under `/geoclock/`; use it to test the service worker, offline behavior, and relative URLs. Check results under a clean browser profile when testing an actual deployment. Use fixed UTC time and stub providers in repeatable map tests. If zoom tests miss a frame under concurrent rendering load, reproduce with fewer workers before assuming a product regression; do not bypass the Pages checks.

```shell
npm run build:local
go test ./cmd/geoclock
go vet ./cmd/geoclock
node scripts/test-local-launcher.mjs
```

`build:local` runs the Vite build, copies it to the ignored `cmd/geoclock/web` embed directory, adds the local-edition marker, and outputs `build/geoclock` (Windows: `build/geoclock.exe`) and `build/THIRD-PARTY-NOTICES.txt`. Run it before Go tests on a fresh checkout, or set `GO_BIN` to the Go executable for a custom install. Avoid concurrent builds that rewrite `cmd/geoclock/web`. The native smoke script uses a temporary profile and needs port 47781 to be free; quit any running GeoClock first. It checks launch, embedded app and assets, storage status, and explicit quit.

Use [`tests/sentinel.spec.ts`](../tests/sentinel.spec.ts) for managed ranges and cache-only imagery fallback, [`tests/map-detail.spec.ts`](../tests/map-detail.spec.ts) for NASA overview and night-light behavior, and [`tests/app-update.spec.ts`](../tests/app-update.spec.ts) for hosted and local browser update behavior. For a real-provider regional test, measure and save one cell, reload the local app with external requests blocked, and verify the rendered map reports the saved pack and uses cache-only reads. A successful download alone is not proof of offline rendering. To rebuild the Sentinel index, use `python scripts/build-sentinel-index.py` with DuckDB; ordinary builds use the checked-in index. See the [README](../README.md#imagery-and-attribution) for regenerating other assets.

## Three independent release paths

1. **Hosted site.** Create a release branch and merge its PR to `main`. [Deploy GeoClock](../.github/workflows/pages.yml) runs the frontend tests and publishes `dist` to GitHub Pages only after the build and browser tests pass. Verify the run is for the merged commit and open [the deployed page](https://jprknight.github.io/geoclock/) in a fresh browser context. No launcher release is created by merging.
2. **Native launcher.** Run [Build local launcher candidates](../.github/workflows/launcher-build.yml) on the merged commit. It builds Windows Inno Setup EXEs, macOS DMGs, and Debian DEBs on x64 and ARM64 runners. Each job launches the installed or copied app, checks the loopback service, and quits; Windows and Debian also check uninstall. Download only successful run artifacts, verify they correspond to the merge commit, and publish them under a `launcher-*` tag targeting that commit. Keep launcher releases from replacing the latest signed app release. Mark unsigned test builds as prereleases and state that macOS builds are not notarized.
3. **Signed web update.** [Publish local web application](../.github/workflows/web-release.yml) packages a reviewed `web-<sequence>` tag and publishes `geoclock-web.zip`, `geoclock-web.json`, and `geoclock-web.sig` as the latest regular release. [`package-web.py`](../scripts/package-web.py) prepares the archive and manifest; it does not sign or deploy the launcher. `web-*` tags require a monotonically increasing positive integer sequence. The manifest binds sequence, launcher protocol, archive length, and SHA-256.

### Launcher preview

[GeoClock Local 0.1.0 Preview 1](https://github.com/jprknight/geoclock/releases/tag/launcher-v0.1.0-preview.1) was built from [`2452223`](https://github.com/jprknight/geoclock/commit/24522234dbfb7406976a1747e9f12eecddf21957) after [PR #13](https://github.com/jprknight/geoclock/pull/13). These are the published asset sizes, not the on-disk app footprint:

| Installer | Bytes |
| --- | ---: |
| `GeoClock-windows-x64.exe` | 13,176,388 |
| `GeoClock-windows-arm64.exe` | 12,793,165 |
| `GeoClock-macos-amd64.dmg` | 15,707,073 |
| `GeoClock-macos-arm64.dmg` | 15,493,348 |
| `geoclock_0.1.0_amd64.deb` | 11,690,842 |
| `geoclock_0.1.0_arm64.deb` | 11,309,806 |

The preview is unsigned, does not include a trusted update publisher, and requires manually downloading a newer installer when needed. Installer smoke tests are not a replacement for testing signed packages under normal OS trust policies.

### Enabling signed updates

- Protect the `app-release` GitHub environment with required reviewers and restrict release tags to reviewed commits. Configure the PKCS#8 Ed25519 private key as the environment secret `GEOCLOCK_RELEASE_PRIVATE_KEY`; configure the matching base64-encoded raw 32-byte public key as the repository variable `GEOCLOCK_RELEASE_PUBLIC_KEY`. Do not commit private key material. Only launchers built with the matching trusted key can receive those updates.
- The launcher reads GitHub's latest regular release and accepts only a matching `web-*` tag and signed manifest. It rejects updates that are incompatible, untrusted, not newer than the highest previously accepted sequence, or exceed its archive limits (64 MiB compressed or expanded, at most 1,000 files).
- A verified update is staged but not activated automatically. **Switch to verified update** changes which build opens for new tabs and reloads the accepting tab; existing tabs keep their current version's asset URLs. Downloaded active and previous builds survive a restart; other old builds can be cleaned up on restart. The previous version can be selected explicitly without reducing the highest accepted sequence.
- The local app does not register the hosted worker and attempts to unregister an older worker at its scope. Keep hosted and local update paths separate. Verify staging, bad-signature rejection, activation, multiple tabs, offline restart, and rollback with a trusted test publisher before offering signed production updates.
- Stable native distribution also requires Windows code signing and macOS Developer ID signing and notarization. To rotate the web update publisher key, distribute a newly signed launcher with the replacement public key. A fresh launcher carries its own bundled app for offline recovery.
