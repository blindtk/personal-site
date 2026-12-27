# media-src — source of the site's explainer videos

Offline tool (ADR 0026): HTML + CSS + GSAP compositions rendered to MP4 with
[HyperFrames](https://github.com/heygen-com/hyperframes). Nothing here runs
in CI or is imported by `static/`; the output files are committed to
`static/public/video/`.

| Film | Where it plays | Length |
| --- | --- | --- |
| `films/honeypot-pipeline/` | `/projetos/threat-intel/` (+EN) | 48 s |
| `films/ci-pipeline/` | `/este-site/provas/#h-workflows` (+EN), muted loop | 18 s |

`films/bridge-posters/` is not a film: it draws the posters of the home's
WebGL scene (`static/src/components/bridge/`, ADR 0027). See
[Render the bridge's posters](#render-the-bridges-posters).

Captions (PT/EN) are content: `content/video/{pt,en}/<film>.vtt`. Keep the
cue timings identical in both languages (`static/test/vtt.test.mjs` checks)
and in step with the film's timeline.

## Render

Needs Node 22+, FFmpeg with libx264 and libwebp, and Chrome (set `HF_BROWSER`
if it isn't at `/usr/bin/google-chrome`).

```bash
cd media-src
npm ci --ignore-scripts
npm run check        # prepare + hyperframes check (lint, runtime, layout)
npm run render       # prepare + render → static/public/video/<film>.{mp4,webp}
node scripts/render.mjs ci-pipeline   # one film only
```

`scripts/prepare.mjs` runs first every time: it copies the site's colour
tokens and GSAP into each film's `assets/` (git-ignored) and regenerates the
CI film's workflow lanes from `.github/workflows`. Commit the regenerated
`films/ci-pipeline/index.html` together with the new MP4.

**Telemetry:** the HyperFrames CLI sends usage counters by default.
`scripts/env.mjs` sets `HYPERFRAMES_NO_TELEMETRY=1` and `DO_NOT_TRACK=1` for
every call; if you run `npx hyperframes` by hand, set them yourself.

## Render the bridge's posters

```bash
(cd ../static && npm ci --ignore-scripts)      # its Three.js and Vite are used
node scripts/render-bridge.mjs                 # → static/public/img/bridge-*.webp
node scripts/render-bridge.mjs --attack 6,9    # PNGs in out/, seconds into the attack
```

Without a GPU, add `HF_SOFTWARE_GL=1`.
**After any change to the look of the scene, render the posters again**: the
home shows them until the scene is ready, and they are its first frame.

## Rules for a film

- Silent: no audio track.
- On-screen text is technical names only; the narrative goes in the captions.
- Every claim must already be stated on the site (the project page, the
  README or the workflows).
- Colours come from `assets/tokens.css` (the site's `:root`), never literals.
