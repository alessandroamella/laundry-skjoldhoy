# Android widget (KWGT)

## Native widget (recommended)

1. On your phone, open https://laundry-skjoldhoy.vercel.app and tap **📲 Android widget (APK)** at the bottom (or grab `skjoldhoy-laundry.apk` from the latest [GitHub release](https://github.com/alessandroamella/laundry-skjoldhoy/releases/latest)). Android 12 or newer.
2. Open the downloaded file and install it (allow "install unknown apps" for your browser when asked).
3. Long-press the home screen → **Widgets** → **Skjoldhøj Laundry** → drag it out, then pick your block.

Wide, it shows a row of tiles; resize it taller and it becomes a list. Free machines are highlighted in your theme color; busy ones count down on their own.

It doesn't poll in the background. It loads when you add it and when you tap ↻ (top right). Tapping anywhere else opens the website. When a countdown ends the machine shows "done?" until you refresh.

The source is in `android/`. GitHub Actions builds and signs the APK on every push that touches it (`.github/workflows/android.yml`), and the version number goes up each time, so a new APK installs over the old one.

## KWGT (old)

The KWGT preset in `widget/build-kwgt.ts` is no longer linked from the site.

## Manual: build your own

Long-press the home screen → Widgets → KWGT → pick a size, tap it to open the editor.

Base URL: `https://laundry-skjoldhoy.vercel.app`

| Block | `laundry=` |
|---|---|
| Blok 1 | 9528 |
| Blok 3 | 9529 |
| Blok 5 | 9530 |
| Blok 11 | 9531 |
| Blok 17 | 9532 |
| **Blok 23** | **9533** |

## 1. Global for the block (lets you switch block by tapping)

Globals tab → **+** → type **List**, name it `url`, and add one entry per block, e.g.

- `https://laundry-skjoldhoy.vercel.app/api/widget?laundry=9533` (first = default)
- `https://laundry-skjoldhoy.vercel.app/api/widget?laundry=9531`
- …

On the block title text: Touch → **Switch Global** → `url`. Each tap cycles to the next block.

## 2. Text formulas

| What | Formula |
|---|---|
| Block name | `$wg(gv(url), json, ".name")$` |
| Free summary | `$wg(gv(url), json, ".washersFree")$/$wg(gv(url), json, ".washersTotal")$ wash · $wg(gv(url), json, ".dryersFree")$/$wg(gv(url), json, ".dryersTotal")$ dry` |
| All machines in one line | `$wg(gv(url), json, ".line")$` → `38 39m · 39 14m · … · 44 ✓` |
| Machine #1 of the block (number) | `$wg(gv(url), json, ".machines[0].n")$` |
| Machine #1 status (`✓`, `14m`, `busy`) | `$wg(gv(url), json, ".machines[0].s")$` |
| Machine #1 label (`free`, `14m`, `busy`) | `$wg(gv(url), json, ".machines[0].t")$` |
| Machine #1 state (`free` / `soon` / `busy`) | `$wg(gv(url), json, ".machines[0].c")$` |
| Summary (`2/5 wash · 1/2 dry`) | `$wg(gv(url), json, ".summary")$` |
| Update time (`11:42`, Copenhagen) | `$wg(gv(url), json, ".updated")$` |
| Next washer free in (0 = free now) | `$wg(gv(url), json, ".nextWasherIn")$` |
| Last update | `$wg(gv(url), json, ".fetchedAt")$` |

For Blok 23, machines 38–42 are `.machines[0]`–`.machines[4]` (washers), 43–44 are `[5]`–`[6]` (dryers).

## 3. Color per machine (green free / red busy)

Text or shape color → formula:

```
$if(wg(gv(url), json, ".machines[0].free")=true, #2f9e6b, #c8553d)$
```

## 4. Dark theme

Use the system dark mode in color formulas, e.g. background shape:

```
$if(si(darkmode)=1, #171a20, #fffdf8)$
```

and text: `$if(si(darkmode)=1, #ece9e2, #1c1b19)$`. Free/busy colors that work on both: green `#4fd197` / red `#ff7a5c` in dark, `#2f9e6b` / `#c8553d` in light.

## 5. Icons

Add a **Font Icon** module → icon set **Material Icons** → `local_laundry_service` for washers. For dryers, `dry_cleaning` or `mode_fan` work well. Color them with the same free/busy formula.

## 6. Refresh

The API refreshes every ~60 s. KWGT's web download interval is set in KWGT → Settings (the update/refresh interval). For a manual refresh, add a touch action on the widget background: **Kustom Action → Update/Refresh**. Option names differ a bit between KWGT versions.

## Tap to open the full page

Touch action → **Open Link** → `https://laundry-skjoldhoy.vercel.app` (or "Add to Home screen" from Chrome for an app-like icon).
