# GALA

A bright arcade galactic-defense game (a Galaga-style homage) for the browser — no build step, no dependencies, no assets. Everything is drawn on a canvas and synthesized with Web Audio.

Open `index.html` (or serve this folder) and play. The only network request is the Google Fonts "Press Start 2P" font, and the page falls back to a monospace font without it.

**Play:** move with ← → (or A/D), fire with SPACE (or J/Z). On touch screens, drag horizontally to steer — the ship auto-fires while your finger is down. P or ESC pauses.

Blast the invasion fleets as they swoop in from above: blue **Zako** bees, red **Goei** butterflies, and the big multi-hit **Boscons** with their escorts. Bombs fall — dodge them. Every so often a **Boscon dives with a tractor beam**: survive it and it steals one of your fighters; destroy the carrying boss before it docks and you **rescue your ship as a dual fighter** (two shots per volley). Bosses take multiple hits and flash when hurt. Clear a challenge stage without a single miss for the **PERFECT** bonus, grab an extra life at 20,000 points, and chase the high score (saved locally).

## Structure

| File | Role |
| --- | --- |
| `index.html` | Markup: canvas, overlays (title / game over / pause), sound & restart controls |
| `style.css` | Arcade cabinet look: neon frame, glowing title, overlays, footer bar |
| `engine.js` | Pure simulation: formation, dive patterns, tractor beams, capture/rescue, bombs, scoring. No DOM, UMD module. |
| `audio.js` | Web Audio synthesis: chip-style SFX + looping bassline music. No assets. |
| `sprites.js` | Pixel-art sprite grids + palettes (player, zako, goei, boscon, captured fighter) |
| `script.js` | Renderer, input (keyboard + touch), starfield, particles, HUD, and DOM glue |
| `sw.js` | Service worker for offline play (network-first pages, cache-first assets) |
| `manifest.webmanifest` | PWA manifest |
| `dev/make-icons.py` | Pillow script that regenerates the PWA icons + og-image |
| `dev/splash.jpeg` | Source art for the og-image (center-cropped to 1200×630 by the script) |

## Dev notes

- The logical canvas is 224×288 (Galaga's native resolution) scaled up with nearest-neighbor rendering.
- Bumping any app-shell file? Bump the `?v=` tag in `index.html` and `CACHE_NAME` in `sw.js` together so clients refresh.
- Engine is DOM-free: `GalaEngine.create({ best })` then drive it with `update(dt)`, `consumeEvents()`, and the `input` object.