# ADR 0027 — A live WebGL scene as the home hero

**Status:** accepted (2026-12-26).

## Context

The home had almost no movement left, and its opening said in words what the
site's owner does: keep transport infrastructure running, because a failure
there is a stopped system with people waiting. That is easier to show. Porto's
Luís I bridge carries the metro on top and the road below, the two halves of
the career the page describes.

Options considered: a background video (megabytes for every visitor, cannot
be interacted with), a CSS/SVG illustration (light, but flat), or a real-time
scene with Three.js, which the site already ships for the globe and the
homelab.

## Decision

1. **The scene is modelled in code**, in `static/src/components/hero/`:
   no 3D files, no textures, no other licences to track. It is a likeness,
   not a survey: the main dimensions of the bridge are the real ones, the
   city around it is generated.
2. **The page never depends on it.** The hero's text is HTML. Under it is a
   poster (`static/public/img/bridge-{wide,tall}.webp`) that is the scene's
   first frame in the same framing, so going live is a cross-fade. The poster
   is all there is with no JavaScript, `prefers-reduced-motion`, data saver,
   no WebGL 2, or a browser that says its WebGL is slow.
3. **It loads after the page**, when the browser is idle, as its own chunks.
4. **It keeps to what the machine can draw.** `frame-governor.js` lowers the
   resolution when frames are slow and goes back to the poster when that is
   not enough. Nothing is drawn off screen or in a hidden tab, and there is a
   pause button (WCAG 2.2.2).
5. **What happens in it is one pure simulation** (`bridge-sim.js`), tested in
   Node and shared with the film in `media-src/`. The attack is started by
   the visitor and labelled as simulated: nothing in it is measured data.
6. **Page motion** (`public/js/motion.js`) hides a block only while it is just
   below the screen. An earlier scroll-driven CSS version was removed because
   the CSS minifier merged `animation-timeline` into the `animation`
   shorthand, which browsers reject, so it had never run.

## Consequences

- **No CSP change** (ADR 0025): no workers, no WebAssembly, no inline styles.
- About 160 KB of compressed JavaScript more on the home, most of it Three.js,
  for browsers that get the scene; none for the ones that do not.
- **A visual change to the scene needs new posters**
  (`media-src/README.md`), or the cross-fade shows a jump.
