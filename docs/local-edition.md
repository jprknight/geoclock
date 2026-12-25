# GeoClock local edition

[Knowledge base](knowledge.md) | [Imagery and storage](data-and-storage.md) | [Build and release](build-and-release.md)

## What runs on your computer

GeoClock is a **local-first web app with a native Go launcher**. The launcher embeds the same TypeScript/Vite interface used by the hosted site, starts a web server on `127.0.0.1:47781`, and opens it in your default browser. The browser renders the map with WebGL 2 or Canvas 2D. The Go process manages the on-disk cache, optional imagery packs, and application updates. End users do not need Go, Node.js, Electron, or a bundled browser.

| | Hosted on GitHub Pages | Local launcher |
| --- | --- | --- |
| Open | [GeoClock on the web](https://jprknight.github.io/geoclock/) | [Loopback address](http://127.0.0.1:47781/) while the launcher is running |
| Base map offline | Hosted service worker after **Offline ready** | Embedded at installation, including the Sentinel-2 coverage index; detailed imagery is separate |
| Image storage | Browser-managed caches and limits | Selectable datasets, local disk usage, quotas, and downloadable packs |
| App updates | **Reload to update** accepts a ready service worker in that tab | If a trusted publisher is configured, **Switch to verified update** selects a staged web build; rollback is available |

Both editions still use the internet for current feeds and imagery not already available offline. Browser preferences are saved per origin and profile. The hosted and local sites do not share settings.

## Download and run

Use [GeoClock Local 0.1.0 Preview 1](https://github.com/jprknight/geoclock/releases/tag/launcher-v0.1.0-preview.1). It is an **unsigned prerelease**, the macOS app is **not notarized**, and signed in-app updates are not configured. Your OS or organization may block unsigned software. Use only assets from the project release.

| Platform | File to choose | Start and quit |
| --- | --- | --- |
| Windows | `GeoClock-windows-x64.exe` for Intel/AMD or `GeoClock-windows-arm64.exe` for ARM64 | Run the per-user installer and use **GeoClock** from the Start menu. Use **Quit GeoClock** or run the installed `geoclock.exe quit`. |
| macOS | `GeoClock-macos-amd64.dmg` for Intel or `GeoClock-macos-arm64.dmg` for Apple Silicon | Mount the disk image, copy **GeoClock.app** to Applications, and open it. To quit from Terminal: `/Applications/GeoClock.app/Contents/MacOS/geoclock quit`. |
| Debian-based Linux | `geoclock_0.1.0_amd64.deb` or `geoclock_0.1.0_arm64.deb` | Install from the download directory, for example with `sudo apt install ./geoclock_0.1.0_amd64.deb`. Use the desktop launcher, its Quit action, or `geoclock quit`. Opening the browser requires a graphical session, default browser, and `xdg-utils`. |

If a development launcher is already running, quit it using its own executable before trying the installed one. Closing the browser tab does not stop the launcher. It does not start automatically at login. If the browser does not open, visit `http://127.0.0.1:47781/` manually. Use `--no-browser` to start the server without opening a tab.

The address is intentionally fixed so browser preferences survive upgrades. Starting a second copy reopens the existing GeoClock instance if it can authenticate to it. If another program owns the port, GeoClock reports a conflict rather than choosing a new port or stopping that program. The local server is not intended for access from other devices.

## Settings and data

- Use the top-right cog (or `?`) for weather, ISS, lights, cities, appearance, sources, storage, and app-update status. Use the button below the cog (or `F`) for fullscreen. `L` toggles night lights; `W` switches Wind on or off.
- In **Local imagery storage**, choose the suggested 10 GiB budget, another limit, or no configured limit, and select what to retain from visited views. Packs are separate opt-in downloads. The app reports what is saved, what remains to download, and how much disk space is free when available.
- If a budget is reached, change it, free space by clearing a dataset or removing a pack, or choose **Continue without saving** in the current tab. If the limit warning remains after removing a pack, save the storage settings again. Use **Resume saving** to end a tab's pause. Nothing is silently evicted. To resume a paused pack, measure it again; existing valid data can be reused.
- A fresh launch shows **Local app available offline**. That refers to bundled files, not current satellite feeds or the availability of sharp detail at every zoom.

To uninstall, quit first and use the OS uninstall method (on macOS, remove the app bundle). App data stays on disk. Prefer selective deletion in Settings. If you deliberately want to remove all managed imagery, storage preferences, and downloaded app versions, quit and remove only the platform's **GeoClock** data folder:

| Platform | Data folder |
| --- | --- |
| Windows | `%APPDATA%\GeoClock` |
| macOS | `~/Library/Application Support/GeoClock` |
| Linux | `$XDG_CONFIG_HOME/GeoClock` (default: `~/.config/GeoClock`) |

The folder contains `imagery-v1` and `app-releases`. Browser preferences and browser-managed weather data are separate: clear site data for `http://127.0.0.1:47781` only if you want to reset those too.
