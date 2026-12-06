# Magnetic desktop — viewfinder + tiling concept

A desktop UI concept: the desktop is larger than the screen (a multiple K of
screen size), and you navigate it like a camera. A viewfinder frame marks the
"shot" that will become your screen; scrolling in tiles whatever is in the shot
and zooms it to full size.

`prototype.html` is the current working prototype (single file, canvas, no
dependencies). Open it in a browser. Treat it as the reference for behavior.

## Interaction model

### Levels (one scroll axis, three detents)
| Level | Zoom | What happens |
|---|---|---|
| 0 Overview | ZO (default 40%) | Pan the frame across the desktop. Magnet + intent prediction active. Windows sit at their home positions (no fudging). |
| 1 Tiled preview | sqrt(ZO) (~63%) | Windows in the shot are tiled to fill the frame. Panning paused. |
| 2 Full size | 100% | The frame becomes the screen. Windows usable. |

- Zoom is interpolated in log space: `zoom = ZO^(1 - level/2)` so the rate is
  constant across both halves and a full scroll never pauses at the midpoint.
- One continuous critically-damped spring drives the level (`Ld` chases target `L`).
- Scroll in works anywhere. Scroll out from Full size works only on a title bar.
  Scroll out from Tiled preview works anywhere.
- Home positions are never modified by tiling; scrolling out restores them.

### Scroll input (this was buggy, keep it robust)
- Count clicks, not pixels. Mouse wheel event = N clicks, where N is derived from
  `deltaMode` (lines/3, pages), `wheelDeltaY/120`, or `|deltaY| / smallest-delta-seen`
  (wheels report 53/100/120/125 per click).
- Never debounce close-together events — fast flicks must register every click,
  and browsers may coalesce a flick into one multi-click event.
- Trackpad detection: `wheelDeltaY === -3*deltaY` with small deltas, or
  `|deltaY| < 40` when wheelDeltaY is absent. Trackpads accumulate continuously
  (deltaY/150 per level) and snap to the nearest level after 180 ms idle, with
  hysteresis (enter Full above 1.3, leave below 1.7).

### Viewfinder
- Frame is fixed at the center of the view and is exactly one screen in world units.
- Moving the mouse pans the desktop under the frame. Absolute mapping with 6%
  dead margins at the edges so extremes are reachable.
- The view extends past the desktop edges into black space so the frame can sit
  flush against any edge or corner.
- Camera-style corner brackets, thin outline, center crosshair, dimmed area
  outside the frame, zoom % label. Framelines fade out during the last zoom stage.
- System cursor is hidden in Overview (crosshair stands in); visible once captured.
- Windows ≥50% inside the frame get a colored outline = "will be tiled".
- When leaving tiled mode, an offset between mouse mapping and frame position is
  kept and decays as the mouse moves, so the frame never jumps.

### Magnet (frame snapping)
Scores candidate frame positions only by shape and fit — **no zone/grouping logic**:
- Each window fully inside the frame: positive, weighted by proximity to cursor.
- Each window cut by the frame edge: penalty proportional to `min(v, 1-v)` —
  worst when cut in half, mild for slivers or near-fits.
- Coverage: fraction of the frame filled by whole windows.
- Snugness: run the tiler on the set of whole windows and measure average
  `|ln(tile_w/w)| + |ln(tile_h/h)|`; `snug = exp(-1.6 * avg)`. Cached per window set.
- Combined: `prox * (1 + 3U) * coverage * (0.4 + 1.6 snug) + 1.5U * prox * coverage² * snug`
  where U = "snug-fit pull" (0.7).
- Candidates: a 17×17 grid within radius R = 0.5·W·strength around the raw mouse
  position, plus positions that align frame edges to window edges (8 px margin).
  Deviation cost `0.55 * d²/R²`.
- The frame springs toward the best candidate.

### Intent prediction
- Track smoothed mouse velocity and peak speed. Ballistic phase = speed ≥ 65% of
  recent peak; corrective phase = slower.
- Predict target window from heading angle (with angular half-width tolerance) and
  distance; softmax-ish normalization into probabilities.
- In corrective phase, if top probability > 0.5, lock: freeze the magnet offset so
  the mapping becomes linear and nothing moves under the user.
- Unlock on a new ballistic move away from the locked window, or ~1.5 s idle off it.
- Principle: rearrange during the ballistic phase, hold still during correction.

### Tiling
- Guillotine split that preserves spatial arrangement: recursively split along the
  axis/position with the widest gap between the windows' current (frame-clipped)
  rects, size ratio from the groups' current extents (clamped 25–75%), slight bias
  to split along the longer axis. 8 px gaps/margins.
- Selection: windows ≥50% inside the frame, plus the window under the crosshair.

### Test layout
Six task zones (each ~one screen) arranged on a grid: Coding (center), Research
(right), Communication (left), Planning (top), Design and Utilities (bottom).
Zones are only for a realistic test layout; the magnet ignores them.

## History / rejected ideas
- Per-window "fudging" (windows drifting toward the view, remembering home
  positions) was tried and removed from Overview; the magnet on the frame plus
  real tiling replaced it.
- An intermediate "arrange without resizing" step was replaced by real tiling at
  the preview level.
- A mixed-zone penalty was removed; the magnet is purely about fit.

## Ideas not yet built
- Remember split ratios per window set when the user resizes tiles.
- Edit the selection during preview (click faded window to add, highlighted to remove).
- Recall recent tiled sets from a switcher (auto-generated workspaces).
- Precision cursor gain reduction near a locked target (needs raw relative mouse input).
- Gaze input for intent prediction.
- Undo / freeze-layout modifier when a prediction is wrong.

## Path to a real desktop
The browser prototype simulates windows. A real implementation needs control over
window placement and compositing:
- Linux/Wayland: a compositor plugin or custom compositor (e.g. Hyprland plugin,
  KWin script/effect, or a Smithay-based compositor) is the realistic route.
- Windows/macOS: limited to moving/resizing real windows via OS APIs; zooming the
  whole desktop smoothly is not practical without a compositor.
- Suggested next step: port the prototype to TypeScript modules (input, magnet,
  prediction, tiler, renderer) with unit tests for the scroll-click counting,
  tiler, and shot scoring, so the core logic can later move into a compositor.
