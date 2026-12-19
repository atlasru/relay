# Relay's orca

The profile geometry in orca-shape.mjs and the rendered Windows icon are original to Relay. The tall dorsal fin, blunt head, post-ocular patch, saddle, pectoral fin and flukes use [NOAA Fisheries' killer whale description](https://www.fisheries.noaa.gov/species/killer-whale) as anatomical reference; no NOAA photographs or illustrations are embedded.

[ASCII Wall](https://github.com/kesakuuta/asciiwall) inspired the idea of deriving animation from a text grid. Its public repository did not list a license at review time, so none of its code, artwork or media is bundled. Relay samples its own geometry at build time into 88 × 27 cells and animates that small local text grid. The brightest sampled cells become a separate light glyph layer for the characteristic white markings. The startup entry is non-blocking, has a 1.43-second limit and at most 33 sampled frames at 23 fps, finishes on its own, and does not run in a hidden window or with reduced motion. No video decoder, canvas, network asset, third-party font or idle animation loop is used.

R10's single provider menu takes a material cue from [Liquid Glass UI's Popover and Sweep](https://liquidglass.onemorethink.dev/docs/popover). [SmoothUI](https://github.com/educlopez/smoothui), [UI Layouts](https://github.com/ui-layouts/uilayouts), and [morphicons](https://github.com/guillermolg00/morphicons) were reviewed for bounded entrance motion and icon restraint. Relay doesn't import those libraries. Only the open model picker can use a small native CSS backdrop blur; the app retains its graphite/blue palette with an opaque fallback and no WebGL.

The Windows launcher icon has nine 32-bit variants from 16 to 256 px. Its original SVG, PNG and ICO are in the native app's icons directory. To regenerate them and the text grid from the same shape file:

    node tests-r10/build-orca-assets.mjs <installed Sharp dist/index.mjs>

Sharp is used offline at authoring time and is not bundled or loaded by Relay.

