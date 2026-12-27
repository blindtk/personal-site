# ADR 0027 — A live WebGL scene on the home

**Status:** accepted (2026-12-26), revised (2026-12-27): see "Where it goes".

## Context

The home had almost no movement left, and it said in words what the
site's owner does: keep transport infrastructure running, because a failure
there is a stopped system with people waiting. That is easier to show. Porto's
Luís I bridge carries the metro on top and the road below, the two halves of
the career the page describes.

Options considered: a background video (megabytes for every visitor, cannot
be interacted with), a CSS/SVG illustration (light, but flat), or a real-time
scene with Three.js, which the site already ships for the globe and the
homelab.

## Where it goes

It was first built as the hero, full width behind the name. That was wrong
twice: a visitor met a picture before learning whose site it is and what it
proves, and nothing there explained the bridge. The hero is again the network
drawing (`NetworkTopology.astro`, SVG and WAAPI) with the text, certifications
and live proof on the first screen. The bridge is a section after the career
line, in a box as wide as the text, under a title that says why it is there.

## Decision

1. **The scene is modelled in code**, in `static/src/components/bridge/`:
   no 3D files, no textures, no other licences to track. It is a likeness,
   not a survey: the main dimensions of the bridge are the real ones, the
   city around it is generated.
2. **The page never depends on it.** What it says is also HTML. Under it is a
   poster (`static/public/img/bridge-{wide,tall}.webp`) that is the scene's
   first frame in the same framing, so going live is a cross-fade. The poster
   is all there is with no JavaScript, `prefers-reduced-motion`, data saver,
   no WebGL 2, or a browser that says its WebGL is slow.
3. **It loads when the visitor gets near it**, as its own chunks.
4. **It keeps to what the machine can draw.** `frame-governor.js` lowers the
   resolution when frames are slow and goes back to the poster when that is
   not enough. Nothing is drawn off screen or in a hidden tab, and there is a
   pause button (WCAG 2.2.2).
5. **What happens in it is one pure simulation** (`bridge-sim.js`), tested in
   Node. The attack runs once by itself when the box has been in view for a
   few seconds, then by the button, and is labelled as simulated: nothing in
   it is measured data.
6. **Page motion** (`public/js/motion.js`) hides a block only while it is just
   below the screen. An earlier scroll-driven CSS version was removed because
   the CSS minifier merged `animation-timeline` into the `animation`
   shorthand, which browsers reject, so it had never run.

## Consequences

- **No CSP change** (ADR 0025): no workers, no WebAssembly, no inline styles.
- About 160 KB of compressed JavaScript more on the home, most of it Three.js,
  for visitors who scroll to it in a browser that gets the scene; none for
  the others.
- **A visual change to the scene needs new posters**
  (`media-src/README.md`), or the cross-fade shows a jump.
