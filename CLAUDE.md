# Magnetic desktop — viewfinder + tiling concept

A desktop UI concept: the desktop is larger than the screen (a multiple K of
screen size), and you navigate it like a camera. A viewfinder frame marks the
"shot" that will become your screen; scrolling in tiles whatever is in the shot
and zooms it to full size.

`prototype.html` is the current working prototype (single file, canvas, no
dependencies). Open it in a browser. Treat it as the reference for behavior.

`fullscreen.html` is the same logic in a full-window layout: clicking Start
requests fullscreen + Pointer Lock on the canvas. While locked, the mouse
position is a virtual cursor accumulated from `movementX/Y` and clamped to the
screen, so it can never leave the desktop; a drawn arrow cursor appears in
tiled/full-size/touchpad modes. Esc releases the lock and shows the settings
panel. Keep both files in sync when changing behavior (the script is shared;
only the markup/CSS and the input/cursor glue differ).

## Core concept (the user's framing: keep this intact)
- **Tabletop:** a big surface where windows are scattered freely like
  traditional floating windows: any position, overlapping allowed, piles
  allowed. The only organizing help is light **snapping to predefined sizes**
  (and positions) when placing/resizing. The tabletop layout is the user's,
  and tiling never rewrites it.
- **Tiling happens only on zoom-in.** Whatever is in the frame gets auto-tiled
  as you zoom in. A pile of windows stacked on each other tiles too.
- **Venn-diagram zoom:** windows belong to no group. A window placed between two
  sets (e.g. chat between app A and app B) can be zoomed into with A
  (A + chat), with B (chat + B), or with both, just by where the frame sits.
  Shot scoring and aim assist must offer these overlapping shots as targets,
  and the tiler keeps spatial order (chat lands on the right with A and on the
  left with B).
- In Sway terms: tabletop windows are floating with Pancake-owned home
  positions. A zoomed shot becomes a real tiled workspace built on demand, and a
  shared window (the chat) moves into whichever shot is active. Saved/recent shots
  therefore re-take shared windows when recalled; they don't own them.

## Interaction model

### Levels (one scroll axis, three detents)
| Level | Zoom | What happens |
|---|---|---|
| 0 Overview | ZO (default 60%, the max zoom-out) | Pan the frame across the desktop. Magnet + intent prediction active. Windows sit at their home positions (no fudging). |
| 1 Tiled preview | sqrt(ZO) (~77%) | Windows in the shot are tiled to fill the frame. Panning paused. |
| 2 Full size | 100% | The frame becomes the screen. Windows usable. |

- Zoom is interpolated in log space: `zoom = ZO^(1 - level/2)` so the rate is
  constant across both halves and a full scroll never pauses at the midpoint.
- One continuous critically-damped spring drives the level (`Ld` chases target `L`).
- Scroll in works anywhere. Scroll out from Full size works only on a title bar.
  Scroll out from Tiled preview works anywhere.
- Home positions are never modified by tiling; scrolling out restores them.

### Zoom toggle (three-finger click)
- Intended gesture: a three-finger click on the touchpad toggles all the way in
  (tiled, full size) and all the way out (max zoom-out). In the demo, right-click
  and middle-click both trigger it (Windows precision touchpads map three-finger
  click to middle-click by default). The context menu and middle-click
  autoscroll are suppressed.
- Viewfinder mode: target level jumps 0 ↔ 2 (from 1 it goes to 2); the same
  continuous spring animates through tiling with no midway stop. Works from
  anywhere, no title-bar requirement.
- Touchpad map mode: target zoom toggles ZO ↔ 100% around the current frame
  center; the smoothed camera and progressive tiling animate it.

### Three-finger pan/zoom (native target; supersedes two-finger map mode there)
Goal: desktop navigation must never steal the gestures apps already use.
Two-finger scroll and two-finger pinch always go to the app under the cursor,
untouched. Desktop navigation uses three fingers only.
- 3-finger swipe → pan the camera (map mode). Deltas divided by zoom, then aim
  assist on position, as for two-finger pan in the prototype.
- 3-finger pinch → zoom anchored at the cursor, **plus pan from the same
  gesture**: libinput pinch updates carry dx/dy and scale together, so pan and
  zoom are truly simultaneous (no target-camera blending needed, though keeping
  the smoothing is harmless). libinput decides swipe vs pinch when the gesture
  begins: fingers moving together = swipe, spreading/closing = pinch.
- 3-finger tap/click → zoom toggle (all the way in/out). Caveat: libinput maps
  three-finger tap/clickfinger to the middle button, which Linux apps use for
  primary-selection paste. Do not take over middle-click globally. Handle the
  toggle only while the Pancake overlay has pointer focus, or use a
  3-finger pinch-out-and-release as the "go full size" gesture instead.
- Progressive tiling by zoom level works as in map mode.
- Sway wiring: in Sway, gestures without a `bindgesture` binding are passed to
  the focused client via the pointer-gestures protocol. At full size, a
  `bindgesture pinch:3:inward` (and swipe:3) binding raises the overlay, a
  fullscreen layer-shell surface. While it is up, it receives the continuous
  3-finger swipe/pinch events itself. Still to check on real Sway: whether
  `bindgesture` fires at gesture begin or end, and whether the rest of that
  first gesture can carry over into the overlay.
- Browser prototypes cannot see three-finger gestures (the OS/compositor consumes
  them), so `prototype.html`/`fullscreen.html` keep two-finger scroll/pinch as a
  stand-in for 3-finger swipe/pinch.
- Testing in the VM: QEMU/Boxes don't forward touchpad gestures, and host GNOME
  uses 3-finger swipes for workspaces. Pass the real touchpad through as evdev
  (libvirt `<input type='evdev'>` with `grab='all'`), which hides it from the
  host while the VM holds it (Left Ctrl + Right Ctrl toggles). The guest then
  runs its own libinput on the raw multitouch device.
  Status: blocked by SELinux (session libvirt cannot relabel /dev/input for
  sVirt-confined QEMU). Decision 2026-12-05: develop with the mouse for now;
  revisit (unconfined VM, local policy module, or system libvirt) or test
  gestures on real Reform hardware.

### Scroll input (this was buggy, keep it robust)
- Count clicks, not pixels. Mouse wheel event = N clicks, where N is derived from
  `deltaMode` (lines/3, pages), `wheelDeltaY/120`, or `|deltaY| / smallest-delta-seen`
  (wheels report 53/100/120/125 per click).
- Never debounce close-together events — fast flicks must register every click,
  and browsers may coalesce a flick into one multi-click event.
- Touchpad detection (`isTouchpad`): ctrlKey (pinch) → touchpad; deltaMode ≠ 0 →
  mouse; any deltaX → touchpad; fractional deltaY → touchpad (Windows precision
  touchpads); `wheelDeltaY === -3*deltaY` with small deltas → touchpad (macOS);
  |deltaY| < 40 → touchpad. Otherwise "wheel-like" (|deltaY| ≥ 50 and wheelDeltaY a
  multiple of 120) → mouse. Detection is sticky: once in map mode, only a
  wheel-like event that starts a new gesture (>220 ms since the previous wheel
  event) exits, so a fast two-finger stream can't bounce back to the viewfinder.
- Only pinch zooms in map mode; every two-finger slide (vertical included) pans.
- Simultaneous pan + zoom: browsers don't deliver pinch translation (Chrome/Edge
  pinch = ctrl+wheel with deltaY only; drivers usually suppress scroll during a
  pinch). So: pan/zoom input updates a *target* camera (center + zoom), and the
  rendered camera smooths toward it (center linear, zoom in log space, 0.3/frame),
  which blends rapidly alternating pan/zoom events into one motion. Pinch zoom
  is anchored at the cursor (`zoomAt`). Any deltaX on a pinch event is applied as
  pan. Safari pinch comes through `gesturestart/gesturechange` (e.scale) and uses
  the same `zoomAt`. In a native compositor, libinput pinch events carry dx/dy and
  scale together — use both for true simultaneous pan + zoom.
- Map mode uses the same input-driven aim assist on two-finger pan deltas.
  Position only; zoom is never assisted.
- Map mode keeps the viewfinder look (brackets, crosshair, dimming, zoom label,
  in-shot outlines, fit readout). The frame is centered and is one screen in world
  units; the camera is clamped so the frame stays inside the desktop.
- Progressive tiling in map mode: tile progress = smoothstep((zoom − 0.70) / 0.27),
  so windows in the frame start easing into their tiles at 70% and are fully tiled
  at ~97–100%. Selection and tile layout are recomputed every frame from the
  current frame (no lock); each window's displayed rect is smoothed (0.3/frame)
  so selection changes glide instead of jump. Non-selected windows fade, grid and
  framelines fade with tile progress. Panning at full zoom therefore slides the
  tiled set between window groups.
- Touchpad = **map mode**, a separate navigation mode that never locks:
  two-finger scroll pans (deltaX/deltaY divided by zoom), pinch (wheel events
  with ctrlKey) zooms anchored at the cursor, zoom range 15–100%. No viewfinder,
  no magnet, no intent lock, no tiling; mouse movement doesn't pan. The camera can
  go until the screen center reaches a desktop edge.
- Switching: any touchpad or pinch event enters map mode, carrying over the
  current camera (zoom + position) and releasing any tiled selection. A
  mouse-wheel click exits to the viewfinder: the frame is centered on the map
  camera's center, zoom animates from the map zoom, and a pan offset prevents a
  jump.
- Mouse wheel: click steps with hysteresis snapping (enter Full above 1.3,
  leave below 1.7) and a damped spring for the animation.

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

### Aim assist (Halo-style, input-driven)
No autonomous magnet while panning: aim assist only reshapes the user's own
motion. (Zooming in to tile is different: the frame moves to where tiling moves
the windows least; see Tiling.) `assist(input, frame)` modifies each input delta:
- Friction: input is scaled by `g = 1 - 0.6·S·exp(-(dist/0.12W)²)`, where dist is
  the distance from the frame to the best snug shot — movement slows near it.
- Magnetism: up to `0.45·S·|input|` (never more than dist) is added toward the
  target, so the pull is a fraction of the user's own motion.
- Mouse (absolute mapping): the difference between assisted and raw motion is
  stored in `panOff`; it slowly decays while moving far from any target and is
  re-synced at desktop edges. Touchpad: deltas are assisted directly.
- Intent prediction now only weights which windows matter for target scoring
  (no lock state).
- Map-mode zoom range is ZO–100%; map tiling ramps from (ZO+1)/2 to 97%.

### Shot scoring (used to pick the assist target)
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
- The best candidate is the assist target (amber dashed outline).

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
- Selection: windows ≥50% inside the frame, or whose visible part fills ≥⅕
  of the frame, plus the window under the crosshair. User, 2026-12-06: "a
  rule that is intuitive and physically plausible": a window is in the
  picture if most of it is in, or if it is a real piece of the picture;
  slivers and corners peeking in stay out. Before, a terminal filling a
  quarter of a frame left between snug shots dropped out by a few px
  (50.9% in). driftwm: `pancake::SHOT_FRAME_SHARE` in `select_shot`, so
  rings, zoom-in, aim scoring and swipes all share it. The browser
  prototypes still use the 50% rule only.
- Framing on zoom-in: the selected set is tiled in the screen-sized frame that
  moves its windows least, and the viewfinder moves there as it zooms in (so the
  tiles grow out of where the windows are, and no stray windows show through
  the gaps of a frame aimed off to one side). A set already laid out in a frame
  (e.g. snapped to its zones) tiles without moving at all.
- Zooming out never undoes snapping: a window snapped to a size keeps that size
  as its home, and tiling restores homes.

### Tabletop arranging (drag/resize with gentle snapping)
- Overview (mouse/viewfinder): hold the left button to **pick up the window under
  the crosshair** and carry it: the frame pans as usual and the window rides along
  under the crosshair; release to drop. Aim assist is off while carrying. The
  wheel while holding steps through preset sizes (⅓×½, ½×½, ⅓×1, ½×1, ⅔×1, 1×1 of
  a screen; the first step goes to the next preset bigger/smaller than now),
  resizing around the grab point instead of zooming.
- Touchpad map mode (zoomed out, before tiling starts): direct manipulation at
  the cursor. Drag a window body/title to move, within 7 px of an edge/corner
  to resize. Hover cursor shows grab/resize. Dragging is dropped if tiling starts
  (zoom past the tiling threshold).
- Snapping is magnetic, never forced: within `max(12px/zoom, 2% of W)` an edge
  snaps to neighbour edges (aligned, or abutting with the 8 px gap), to
  screen-cell boundaries (multiples of W/H, inset by the gap), and when
  resizing to preset sizes. Neighbours = windows within ¼ screen on the other axis.
  Preset size for fraction f = `f·(T−8) − 8`, so n windows of 1/n plus gaps fill
  one screen exactly, which makes snapped windows tile snugly.
- The held window is brought to the top (z-order = position in `wins`; `w.z`),
  outlined amber, and labels its size when it matches a preset ("½ wide · 1 tall").
- In `fullscreen.html` dragging only works while the pointer is locked.

### Pile-aware tiling
- `tile()` still sorts by center and splits at the widest gap, so non-overlapping
  layouts tile exactly as before (verified identical on 2000 random layouts).
- Overlap `ov = clamp(overlap / smaller group's extent, 0, 1)`. When groups overlap,
  splits are penalized by count imbalance (`0.04·|nA−nB|/n·ov`), and the size ratio
  moves from extent-based toward count-based (`r = re + (nA/n − re)·ov`). Exact ties
  (a perfect pile) are ordered by z, top window first (left/top tile).
- Result: a pile of 4 → 2×2 grid, 3 → three equal tiles, 5 → five ≈20% tiles
  (previously 1/2, 1/4, 1/8…).
- Test layout has a "Pile" zone (top right: four cascaded windows) to try this.
  The Venn case can be set up by dragging e.g. Team chat between two zones.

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

## Compositor base (decided 2026-12-05): driftwm fork
- Survey of new compositors (niri, Umbriel, driftwm, Nourish, scroll, canvas-wm,
  mono, river 0.4) picked **driftwm**: Rust/Smithay infinite-canvas compositor,
  GPL-3.0, camera model (screen = viewport onto a 2D canvas), already has pan/zoom
  with live windows, 3-finger swipe pan + 3-finger pinch zoom anywhere (2-finger
  left to apps), edge snapping + clusters, zoom-to-fit overview, fit-window,
  IPC socket, nested winit backend. Caveat: "primarily built with AI", fast-moving.
- Fork: `~/Projects/driftwm`, branch `pancake`, remote `upstream`. Follow its
  AGENTS.md / dev/docs (never touch `Space` window APIs directly; go via `stage/`).
- Pancake adds: zoom-in auto-tiling of what is in view (pile-aware tiler, Venn
  shots), mouse viewfinder + aim assist + intent prediction, wheel detents
  (overview / tiled preview / full size), preset-size snapping.
- Dev loop: `dev/run-driftwm-nested.sh [--build]` (builds in a Fedora 45 podman
  container via `dev/cargo-fedora.sh`, runs nested with `dev/driftwm-dev.toml`
  derived from `config/driftwm.toml`, mod = Alt because GNOME keeps Super). libseat comes from `dev/hostlibs/`.
- The Sway-based plans below (overlay/IPC, patched Sway, niri fork) are superseded.
- Progress (2026-12-05, uncommitted on `pancake`; git has no author identity set):
  - `src/layout/pancake.rs`: shot selection + pile-aware tiler (matches the
    prototype on 3000 random layouts). The tiler honours client minimum sizes
    (`TileItem::min`, from `tile_min_size`): splits are chosen as before, then
    each ratio moves just enough for both sides' minimums (proportional when
    they can't all fit). Without this a small tile under a window's minimum
    (e.g. Discord, ~940 px) spilled under the next tile. Note `Stage::map`
    raises a window, so tiling already lifts shot windows above left-out ones.
  - `src/state/tile_view.rs`: `tile_shot` (tiles stored as fills, so they restore)
    and the one-shot `tile-view` action (mod+z). The user found mod+z alone NOT
    the prototype: the viewfinder is the core interaction.
  - `src/state/viewfinder.rs` + `src/grabs/viewfinder_grab.rs`: action
    `viewfinder in|out|toggle`. Overview (zoom 0.6) draws a screen-sized frame
    (dimmed surround, corner brackets, crosshair, rings round in-shot
    windows) via overlay shapes (see Overlay look below); the mouse steers it with the
    prototype's absolute screen→desk mapping (desk = window bbox), cursor
    hidden, buttons/wheel routed to it ahead of bindings. Wheel up → tiled
    preview (zoom sqrt 0.6, others faded to 15%) → full size; back out restores.
    Right/middle click = all the way. Bound in `dev/driftwm-dev.toml`.
  - `src/state/locked_tiling.rs`: a shot at full size is *locked*: sway-style
    `tile-focus|tile-swap|tile-resize <dir>` and `tile-float` (fall back to
    focus-nearest / move-to-snap / grow-window when unlocked); new windows split
    the focused tile, closed ones give space back (`reconcile_locked_tiles`,
    run each refresh); the camera stays on the shot.
  - Touchpad stages (`src/state/touch_stages.rs`, pure logic in
    `src/layout/shot_nav.rs`): a 3-finger pinch zooms freely and settles on
    release (`settle_stage`, biased to stay): Tiled (zoom 1, shot locked),
    Viewfinder (0.6, a *free* frame on the view centre: no steering grab, the
    pointer stays usable for clicks/2-finger scroll), Map (< 0.5, any zoom).
    Thresholds: out of Tiled below 0.9, into Tiled from Viewfinder at 0.68 and
    from Map at 0.85. Over a locked shot a 3-finger swipe follows the fingers
    on a stiff leash (no momentum), then jumps to `snug_shot_toward` (nearest
    good shot within 45° of the swipe, any angle; frame edges aligned to window
    edges).
    **One ranking** (2026-12-06 rework, `snug_shot_within`; user: fix
    the model, not edge cases): every candidate is a *set of windows*,
    judged only by the windows at home: "that way" and distance are
    measured from the current set's box centre to the candidate's, and fit
    is `set_fit` (the set tiled into a screen centred on it: stretch from
    home sizes, coverage, any window that screen cuts), never the frame
    that found it. Score `fit · e^(−dist/screen) · cos²`. Candidates:
    sets that aligned frames take (with a window new to the shot), saved
    frames, and narrowed subsets of the current shot when they fit better
    than the whole shot (a full window squeezed beside a half one stands
    alone, so C+R ← swipe → C → L even with no trail); a narrowing that
    fits worse is only the last resort, as below. Bug it fixed: C+R locked
    from the viewfinder skipped C, since subsets were never candidates.
    Past the end of a row (no new shot that way) the swipe narrows instead:
    `narrow_toward` drops the trailing group of the current set (the first
    windows a line across the swipe's main axis separates off, overlap
    ≤ 20% allowed; a column for a sideways swipe over a grid) and locks the
    rest, so swiping on thins a row to its last window tiled full screen.
    Swiping back widens again via the normal search. **Swipe back =
    go back** (2026-12-06): each locked shot keeps a `trail` of the
    swipes that led to it (`SwipeStep`: windows and frame left, direction);
    a swipe within 45° of straight back against the last one returns to
    that shot (its surviving windows, or its frame if it was empty and
    still is) ahead of any search. Without it, A → A+B then back went to
    a window above A: the search skips shots that only take part of the
    current one, so A alone was never a candidate, and anything within the
    45° cone beat narrowing. Any other lock starts a fresh trail. When nothing
    separates (one window, a pile) the swipe goes to the **empty
    neighbouring screen** instead (user, 2026-12-05: GNOME workspaces in 2D,
    no borders): the swipe is quantized to one of 8 sectors
    (`shot_nav::sector`), and the frame next door edge to edge
    (`neighbour_frame`) is taken if empty (`is_empty_frame`: nothing under
    its centre, no window more than 5% inside). Order: ranked shot (incl. better-fitting subsets) → last-resort narrowing
    (straight swipes only) → empty neighbour → fall back. Diagonal swipes
    search snug shots within 30° (`DIAGONAL_ANGLE_DEG`) instead of 45°, so
    they reach the diagonal slot. An empty frame locks as an empty shot
    (`lock_empty`; `lock_at` does this whenever the frame takes nothing, so
    pinch-in / frame-go on empty space too): new windows fill it, swipes
    continue from it (`locked_frame` = its `view_bounds`). The viewfinder's
    `shot_near` (aim target and fling landing) also offers the empty 8
    neighbours of nearby shots (probe one screen back, frame that shot as it
    tiles, step over); nearest target wins. driftwm's pinch-end `snap_zoom` is replaced by this.
    Swipes depend only on home positions: the current shot is exactly the
    locked windows (not `select_shot` of the aimed frame), framed by
    `least_motion_view` (`src/state/tile_view.rs`: the screen-sized frame
    where tiling moves the set's home rects least; candidates centre the set
    or put a frame edge an outer inset beyond a window edge on each axis);
    the chosen candidate's set is locked via `lock_windows`, which frames the
    same way. Frames are also charged for windows left out of the set that
    they would show (`pancake::stray_cost`, at home), with extra candidates
    whose edges sit flush against those neighbours: a small window fits
    every frame around it at the same motion cost, and the centred one let
    its tile cover the neighbours. Ties go to the frame nearest the centred one. `lock_at` (pinch-in, frame-go), the mouse wheel's preview
    (`tile_shot`) and mod+z do too, so a set always tiles in one frame
    wherever it was aimed from, and the viewfinder moves onto it.
  - Aim assist in the viewfinder stage (`src/layout/aim_assist.rs`, compositor
    glue `src/state/aim.rs`): prototype friction `1 − 0.6·S·exp(−(d/0.12W)²)`
    + magnetism `≤ 0.45·S·|input|` toward `assist_target` (9×9 grid within
    0.5·W·S plus edge-aligned frames, scored by `shot_fit` less a stray cost),
    S = 0.7. Target cached until the frame moves W/40 or the window count
    changes; not drawn (user, 2026-12-05: the outline hopping from shot
    to shot was distracting; the pull is felt, not shown). Mouse steering: assisted motion
    goes into `steer_offset`, which decays (1/e per 0.5 W of travel) when more
    than 0.25 W from a target. Touchpad viewfinder stage: 3-finger pans are
    assisted and bank momentum like the map; on release
    (`pancake_viewfinder_release`) the coast's rest point is predicted
    (`MomentumState::rest_offset`), the best shot near it is found and framed
    as it would tile (`least_motion_view`), and the fling is re-aimed
    (`velocity_to_rest`) so the ordinary coast stops exactly there, then glides
    the last px (`coast_to`). Slow release (< 300 u/s) settles onto a shot
    within 0.35 W; no shot near → free coast. Fingers brought to a stop
    before lifting (< 100 u/s, `STOPPED`; samples older than 80 ms at the
    release's time are dropped, so a pause counts) leave the frame exactly
    where it was put (user, 2026-12-06: careful placement must not snap). A pan that started on a shot
    (frame within 0.05 W of one) and carried the frame ≥ 0.15 W
    (`LEAVE_AFTER`) never lands back on that shot (`shot_near_where`
    filters its window set out): the perfectly fitting shot it left used
    to outscore the shots it headed for, so a quarter-screen drag snapped
    back (user, 2026-12-06: "very reluctant to move"). No intent prediction yet.
    Touchpad pans in the viewfinder stage move `[zoom] viewfinder_pan`
    × the finger travel (default 1.75, 0.25–5; user, 2026-12-06: 1:1 was
    not sensitive enough), applied before the aim assist, so flings coast
    further too. The map and tiled swipes are unchanged.
    Panning is lighter than the target search (user, 2026-12-05: "too locked
    in"): `assist` runs at `PAN_STRENGTH` 0.35 (search radius and landing
    still use `STRENGTH` 0.7), and magnetism is weighted by heading
    ((1+cos)/2: none when moving away), so leaving a shot is never pulled
    back; release landing does the snapping. Tiled-stage swipes unchanged.
  - Pinch anchor (`pancake_pinch_camera`): about the cursor in the map,
    about the frame centre in the viewfinder, sliding smoothly between them
    over zoom 0.4–0.6 (smoothstep). Zooming in converges on a target found
    once per pinch: each step covers its share of the log-zoom left to 1.0,
    so it lands exactly there at full size. From the map the target is the
    shot the frame snaps to (`snapped_center`). From the viewfinder stage
    (the frame was put there) it is `aimed_shot`: the shot the frame sits
    on (within `ON_SHOT` 0.05 W of the best shot near), else the windows
    it shows, framed as they tile, and the release locks exactly that set
    (`TouchNav::zoom_set`). User, 2026-12-06: a frame left between Discord
    and a terminal pinched into Discord alone (the snug shot nearby) while
    the mouse wheel took both. A pinch released in the viewfinder stage settles on
    that shot too. The pointer keeps its screen position.
  - A click on a window in the map (driftwm's pick mode, zoom < 0.5) steps
    into the viewfinder stage framing that window's shot
    (`pancake_pick_window`) instead of flying to it at 100%.
    Empty frames are targets too when flush beside a set laid out in a
    neighbouring frame (`flush_fit`: windows `inset` outside a side, level
    with both its ends; capped at 0.35 so real shots win), so the next set
    lands perfectly adjacent. `aligned_lows` includes those outside positions.
  - Frame snapping (`src/layout/frame_zones.rs`, `src/state/frame_snap.rs`,
    `[snap] viewfinder = true`): the frame has corner and edge-midpoint marks
    (no centre cross). Dragging a window (any MoveGrab) while the frame is up
    at the viewfinder stage: pointer within 12% of the frame's short side of a
    mark → corner = quarter, edge = half, centre (a small ring shown while
    dragging) = full; the mark gets an accent dot and the zone previews (rounded, tinted); release
    resizes/moves the window there. Each edge/corner mark has an inside
    and an outside half (`frame_zones::Target`, `target_at`): the pointer
    beyond the frame's edge → the window fills the whole neighbouring
    screen in the mark's direction (`neighbour_frame`, diagonal for
    corners; the dot is drawn outside the edge). User, 2026-12-06.
    Zone rects = frame less the tiler's outer
    inset, split by `snap_gap`, so a zoned set is already its own tiling.
    The frame is sized as a tiled shot (`shot_area_on`: usable area with the
    dock hidden, since tiling hides it) even while the dock shows, and a
    zone's outer inset uses the dragged window's own border as the tiler
    does, so half/quarter zones equal the half/quarter tiles exactly.
    The drop also sets the window's `restore_size`: tiling records that as
    the size to restore, so zooming out keeps the window snapped (it used
    to go back to its pre-snap size). Every recorded home size is clamped
    to the client's min/max (`clamp_to_client`; `apply_tile` also heals an
    old one): Discord (min 800) dropped in a 705 px half zone got a home it
    refused, each restore recentred it for the size it took, and the home
    drifted ~48 px per round trip (user, 2026-12-06: a gap appeared between
    snapped windows after swiping back and forth).
    Clusters dragged together are left alone.
  - Mouse overview carry (`src/state/carry.rs`): hold left over the window
    under the crosshair to pick it up; it rides along (grip kept as a
    fraction of its frame), aim assist off; release puts it down with
    `tabletop::snap_move` (neighbour edges aligned/abutting with the gap,
    screen cells inset; neighbours within ¼ screen; threshold
    max(12px/zoom, 2% W)). Wheel while holding steps preset sizes
    (`tabletop::step_preset`, by area; first step goes to the next preset
    past the current size), resized around the grip, and sets
    `restore_size`. Put down on leaving the overview or moving onto the bar.
    Live frame rects, not `snap_rect_for` (its stable rect lags a moving
    window).
  - Map selection (`src/state/map_select.rs`, grab
    `src/grabs/map_select_grab.rs`, geometry `src/layout/selection.rs`,
    tests `src/tests/map_select.rs`). User, 2026-12-06: the **map** is for
    overview and mass reorganizing; the viewfinder only for moving among
    things / to new space, so this works only in the map (`in_map`: shots
    on, no viewfinder, zoom < 1). Mod + left, taken ahead of pick mode:
    drag on empty table = rectangle, selects windows ≥50% inside (Shift
    adds); click a window = add/remove it; click empty table = clear; drag
    a selected window = move the whole selection (stacking kept), put down
    with `tabletop::snap_move` on the set's bounding box; drag an
    unselected window = it plus its flush snap cluster. Accent ring
    beside selected windows (nothing over their content), see-through
    tinted band, drawn from `viewfinder_overlay` when no viewfinder is up. The selection is not a
    group: `map_select_refresh` (each refresh) drops it once the map goes.
    A press taints the mod tap, so Super+click never fires zoom-to-fit.
  - Preset-size snapping (`src/layout/tabletop.rs`): preset extent
    `f·(T − 2·inset + gap) − gap` (the tiler's split). A ResizeGrab edge no
    neighbour caught snaps to ⅓/½/⅔/1 across or ½/1 down within the same
    threshold (gated on `[navigation] shots`).
  - Dock hidden while a shot is tiled (`Viewfinder::hides_chrome`, set before
    tiling): `HIDDEN_WHEN_TILED` (pancake-dock) is filtered out of
    `layers_on_sorted` (render, input, focus) and its exclusive zone is handed
    back in `usable_area_on`, so tiles fill the screen in one step.
  - `output-scale up|down|next|reset|<1.5|150%>` (`src/output_scale.rs`):
    presets 100–200% only (user, 2026-12-05); `next` steps up and wraps
    round (the bar's click). Over a bar/dock the pointer is put back at the
    same offset from the screen edges after the change
    (`pointer_bar_anchor`), so the scale button can be clicked over and
    over. With `[navigation] shots` and one output the whole table scales
    with the screen (`rescale_table`: homes, remembered snap sizes, saved
    frames, view centre, by old/new scale) and the locked shot relocks, so
    windows keep their share of the screen and shots still fit. Applies
    through the wlr-output-management path, remembered per output in
    `$XDG_STATE_HOME/driftwm/output-scales` (outranks `[[outputs]] scale`;
    reset forgets). IPC `state` reports `scale`; bar quick settings stepper;
    mod+ctrl+=/-/0.
  - **One big table, no workspaces** (user, 2026-12-05): no preset bookmarks;
    frames are saved by number. `frame-save [N]` / `frame-go N` /
    `frame-forget [N]` (`src/state/saved_frames.rs`, stored as bookmarks) —
    mod+shift+N / mod+N; mod+shift+= saves to the lowest free number,
    mod+shift+- forgets the current frame's number. A frame keeps one number
    (saving under another drops the old). Bar (ext/workspaces, `sort-by-id`):
    the numbers then a "+" (`NEW_WORKSPACE`, id 999999, advertised by
    `refresh_ext_workspaces`); click = go (+ = save new), middle-click
    (`deactivate`) = put the current frame under that number, right-click
    (`close` → remove) = forget.
    Saved frames are **navigation units** (`saved_units`, `shot_nav::Unit`):
    `least_motion_view` returns the saved frame for exactly its window set
    (so locking/landing on it uses the saved frame), `snug_shot_within`
    offers each saved frame as a perfect-fit candidate and skips candidates
    that take only part of one (`splits_a_unit`), narrowing never splits
    one, and the viewfinder's `shot_near` offers them as targets and drops
    partial shots of them.
  - IPC `state` has `viewfinder off|overview|preview|full|locked`.
    IPC `frames` (`driftwm msg frames`, `frames_info`): saved frames (shot
    size), every window at home, the current frame; plain-text form is what
    the bar's minimap parses.
  - **Navigation by shots** (`[navigation] shots = true` in Pancake's config;
    off by default so upstream driftwm tests keep their meaning;
    `src/state/window_shots.rs`, tests `src/tests/window_shots.rs`). User,
    2026-12-05: old driftwm behaviours must not clash with shots.
    `pancake_go_to` is hooked into `navigate_to_window_on` and
    `reveal_element`: activation, the dock, alt-tab, center-window, touch
    taps lock the window's shot (`shot_of_window`: saved frame that takes it,
    else `shot_near`, else the centred frame); a window already in the
    locked shot, or new and about to join it, only takes focus.
    **Solo** (`pancake_toggle_solo`): title-bar double-click (CSD
    set_maximized, SSD bar), maximize, fit-window(-snapped), fill-window =
    the window as a shot by itself, full screen, home untouched;
    `LockedShot::solo_from` remembers the shot it came from and the same
    gesture goes back (no shot to go back to: viewfinder toggles out).
    Maximize is a toggle since clients never see the maximized state. A
    window opening over a locked shot joins it even if it asks to start
    maximized. A close's focus follow never leaves the locked shot
    (`pancake_follow_focus`; last window closed = empty shot). Minimize puts
    a tile back on the table (`pancake_put_back` → `float_out_of_lock`).
    Keyboard zoom in/out steps the viewfinder when it is up. zoom-to-fit
    (bound to the mod key tapped alone, user 2026-12-05) =
    `pancake_show_everything`, a toggle out and in. From a shot or any
    viewfinder: let go, fit every window at home. In the map (`in_map`):
    `pancake_zoom_into_nearest` locks the shot nearest the **pointer**
    (`snapped_center` of a frame centred on it: best shot near, an empty
    neighbour of one, else what it takes; empty table = empty shot), as a
    pinch in settles. User, 2026-12-06, after testing: the tap in the map
    should "simply zoom into the nearest fit/frame". This replaced the
    `EverythingReturn` way back (second tap returned to the mode and place
    the first left, kept across map panning, dropped on focus change, also
    left by a pinch out), which kept landing in old or empty places.
  - Session restore: `[session] restore_windows = "relaunch"` in
    `config/driftwm.toml` (user, 2026-12-05). driftwm's default (`true`) brought
    windows open at logout back as blank stand-ins that only relaunch when
    their name is clicked; the user found those "white, unusable windows".
  - Background: `config/wallpapers/pastel.glsl`, a static pastel shader in
    canvas coords (endless, pans/zooms with the table), installed to
    `/usr/local/share/pancake/wallpapers/` (native installer, VM overlay);
    the nested runner rewrites the path to the repo copy. Keep it static:
    driftwm redraws every frame for any shader whose source text contains
    the `u_time` uniform declaration (even in a comment), which freezes the
    nested session when hidden.
  - Config: `config/driftwm.toml` is canonical (mod = Super, autostart
    `pancake-autostart`); the nested runner derives `dev/driftwm-dev.toml`
    (mod = Alt) and puts `dev/bin/pancake-autostart` on PATH.
  - Bar (2026-12-06, replaced waybar; user: the waybar bar was
    "half-baked"): `bar/pancake-bar`, Python GTK4 + gtk4-layer-shell like
    the dock, single instance `org.pancake.Bar`, namespace `pancake-bar`,
    Top layer, exclusive zone, keyboard mode NONE except while one of its
    popovers is open (ON_DEMAND, for the Wi-Fi password entry). Talks to
    driftwm over the IPC socket directly (JSON line per request, `State` +
    `Frames` polled each second, `subscribe` for instant mode changes).
    Accent = driftwm's `overlay::ACCENT` blue.
    Left: mode button (drawn icon: scattered windows / brackets / tiles +
    Map/Viewfinder/Tiled; click = viewfinder toggle, scroll = in/out), then
    saved-frame numbers + "+" (click go / save new, middle = save here,
    right = forget) with **one** shared minimap popover on hover (user,
    2026-12-05: not a popup per number): windows at home, frames numbered,
    current view dashed; sliding along the numbers moves the highlight;
    closes 350 ms after the pointer leaves both; inside it every frame
    gets a badge, click a window = focus (goes to its shot), a frame's
    empty part = frame-go. Polish pass (user, 2026-12-06: the minimap
    "looked very prototyped", "+" did nothing): windows as cards with
    their app icon (a `Gtk.Fixed` of `Gtk.Image`s over the drawing;
    app_id → desktop entry via `Apps`), frame tint under and outline over
    the windows, dot-grid table, map height follows the table's shape.
    The minimap is just the map, no text but the frame badges (user,
    2026-12-06: header, status line and key hints removed as excess).
    "+" is dimmed when the view is saved already (a click then flashes
    its number); a new number flashes on save.
    IPC gotcha (it was why clicking a window did nothing): the `Focus`
    request's `WindowSelector` is untagged, so it is `{"Focus": 5}`;
    `{"Focus": {"Id": 5}}` is rejected as invalid.
    GTK gotcha (it was the "+" bug, and tray left-clicks too): an extra
    `GestureClick` on a `Gtk.Button` never sees a left release (the
    button claims the sequence on release). Use `clicked` for left and a
    gesture's `pressed` for middle/right, as the dock does.
    Centre: clock → calendar + dunst history (org.dunstproject.cmd0 over
    D-Bus: list, remove, clear) + Do Not Disturb (`paused`); a dot on the
    clock while history is non-empty.
    Right: StatusNotifierItem tray (owns org.kde.StatusNotifierWatcher,
    else hosts the existing one; dbusmenu menus drawn as a popover with
    submenu pages), then status icons (Wi-Fi, Bluetooth when a device is
    connected, volume, battery %) → GNOME-style quick settings: battery +
    Settings (gnome-control-center with XDG_CURRENT_DESKTOP=GNOME), Lock
    (only if swaylock/gtklock/hyprlock is installed: none is on the
    user's machine), Power page (Suspend; Restart/Power Off/Log Out ask
    a second click, via logind / `action quit`); volume slider (wpctl,
    `pactl subscribe`; output picker page), brightness slider (sysfs read,
    logind `SetBrightness`, no root); tiles Wi-Fi (nmcli, `nmcli monitor`;
    list page shows cached networks then rescans; secured unknown network
    = inline password sent on nmcli's stdin), Bluetooth (BlueZ object
    manager; paired devices connect/disconnect), Power Mode (UPower
    PowerProfiles, cycles), Do Not Disturb; "Pancake" steppers for display
    scale and viewfinder zoom (− / + / click value = reset). Scroll on the
    status icons = volume ±5%.
    Also in the bar process (2026-12-06, "until a reasonably complete
    desktop"): **polkit agent** (`PolkitPrompt`: speaks
    org.freedesktop.PolicyKit1.AuthenticationAgent over D-Bus itself and
    registers for the logind session found via `GetUser`→`Display`; a
    PyGObject `PolkitAgent.Listener` subclass segfaults because the async
    vfunc loses its user_data; `PolkitAgent.Session` runs the helper, and
    on this machine PAM may pass by face (pam_gaze), so info text is shown
    neutrally; never cancel a session from its own `completed`). **OSD**
    (layer `pancake-osd`, no input region) for the bar actions `volume`,
    `mic`, `brightness` (`+N`/`-N`/`mute`), bound to the XF86 keys in
    `config/driftwm.toml` via `gapplication action org.pancake.Bar …`
    (wpctl fallback). The OSD's exclusive zone is -1 (with 0, layer-shell
    stacked its margin on top of the dock's zone, even with the dock hidden);
    it sits 86 px up over the dock, 40 px while a tiled shot hides it.
    Bar buttons light up (`edgehover`) when the pointer is in the bar margin
    above/below them, matching the edge clicks; bar popovers hang 6 px
    below the bar (`POPOVER_GAP`). Brightness goes through logind, so brightnessctl is
    not needed. Mic slider; amber mic icon on the bar while an app records
    (`pactl list source-outputs`, monitors skipped). Tiles: Night Light
    (wlsunset at 4000/4001 K = always warm, remembered in
    `$XDG_STATE_HOME/pancake/night-light`), Dark Style (gsettings
    color-scheme), Airplane Mode (`rfkill block all`). Media card (MPRIS)
    in the clock popover. USB/SD automount (`Gio.VolumeMonitor`) with an
    Open/Eject notification; battery warnings at 10%/5%; notifications go
    out as `Gio.Notification` (fdo backend → dunst, buttons → app actions
    `open-uri`, `eject`). Keyboard layout pill when the config lists more
    than one layout (click = `switch-layout next`). Power key: when the
    compositor binds XF86PowerOff to the bar, the bar holds logind's
    `handle-power-key` inhibitor and the key opens the power page.
    Session helpers in `session/`: `pancake-lock` (swaylock with
    `swaylock.conf`), `pancake-idle` (swayidle: lock 5 min, `wlopm --off`
    10 min, lock before sleep / on lock-session; env overrides),
    `pancake-screenshot screen|region|window` (Pictures/Screenshots +
    clipboard + notification; Print / Shift+Print / Alt+Print), `dunstrc`
    (used unless ~/.config/dunst/dunstrc exists). gnome-keyring secrets
    are started by the autostart. mod+Escape locks. The native installer
    dnf-installs swaylock swayidle wlopm wlsunset grim slurp wl-clipboard
    gnome-keyring libnotify python3-cairo. Not run live here (the auto-mode
    classifier refused unpacked gamma/DPMS tools): swaylock, swayidle,
    wlsunset, wlopm.
    Known gaps: the bar and dock only appear on one monitor; no screen
    recording; no display-arrangement UI beyond the scale stepper.
    Test hook: `gapplication action org.pancake.Bar open "'qs'"` (qs, wifi,
    bt, audio, power, clock, frames, notify-test, close) opens a popover
    without a click.
    Screenshots: `grim` (driftwm has wlr-screencopy; on this machine it is
    unpacked from Fedora's RPM into `~/.local/bin`).
    nm-applet / blueman-applet / lxpolkit are no longer autostarted (quick
    settings and the bar's polkit agent cover them). Running apps live in the dock, so the bar has no taskbar.
    Log out also: mod+ctrl+shift+q (driftwm default).
  - Dock: `dock/pancake-dock` (Python, GTK4 + gtk4-layer-shell, single instance
    `org.pancake.Dock`). GNOME-style pill on the bottom (Top layer, exclusive
    zone): pinned apps, then running unpinned apps, then Show Apps. Windows come
    from `driftwm msg --json subscribe`; click focuses (cycles an app's windows)
    via `focus --id`, launches via `action exec` so the compositor spawns it
    with the session env. Middle-click = new window; right-click = window list,
    desktop actions, pin/unpin, quit (menus in the bar's dark menu look).
    Show Apps / `pancake-dock --apps` = full-screen app grid (Overlay layer,
    exclusive zone 0 so the dock stays visible and droppable): type to
    search (ranked, best match first and highlighted), Enter opens it,
    Down/arrows move the flowbox cursor, Up from the top row returns to the
    search. mod+a = the **launcher** (user, 2026-12-06: wanted it like
    wofi): `Launcher`, a 560 px panel near the top, the dock's
    `launcher` action (`gapplication action org.pancake.Dock launcher`, so
    no Python starts per press; `pancake-dock --launcher` as fallback).
    Results follow every key (`rank`: name exact > prefix > word start >
    initials > substring > other fields > letters in order, one-letter
    queries word starts only, results under 40% of the best dropped, plus
    frecency from `$XDG_STATE_HOME/pancake/launches.json`, which every
    dock/grid/launcher launch records). Empty query = recent apps, filled
    up with pins. Up/Down, Tab, Ctrl+N/P/J/K, Enter, Esc (clears, then
    closes), click outside closes; a command on PATH no app is named after
    is offered as "Run …" (first when no app name matched). No
    select-on-hover: the window opens under the pointer.
    GNOME-only entries (Settings, Help: `OnlyShowIn=GNOME`) are listed and
    launched with `XDG_CURRENT_DESKTOP=GNOME` (gnome-control-center exits
    otherwise, so the default Settings pin used to do nothing).
    The pill is `halign` centre and the window is shrunk after each rebuild
    (`set_default_size(1, 1)`): a layer surface grows with its content but
    never shrinks, which left empty space in the pill after an unpinned
    app closed. Show Apps is an icon-sized tile like the apps; focus dot
    in the bar's accent blue.
    Drag from the grid, a running icon or a `.desktop` file onto the dock to pin
    at the drop spot; drag a pin along to reorder, off the dock to unpin.
    Pins: `~/.config/pancake/dock.json`. Nested it runs on the host with
    `dev/hostlibs/` libgtk4-layer-shell + typelib (GI_TYPELIB_PATH set by the
    runner), not in the bar container, so it sees the host's apps. Nested caveat:
    single-instance GNOME apps (Nautilus, Text Editor) may open on the host
    GNOME instead, since they share the session bus.
  - Viewfinder vs layer shells: the viewfinder is drawn under Top/Overlay
    layers, and in the overview the steering grab lets go over a Top/Overlay
    surface (`Viewfinder::over_layer`: cursor shows, input goes to the bar or
    dock, steering resumes off it without a jump). A popup grab that replaces
    the steering grab is re-armed on the next motion
    (`resume_viewfinder_grab`).
  - Tab tear-off (`src/handlers/root_drop.rs`): GTK reports a Wayland
    `cancelled` as CANCEL_ERROR and libadwaita only detaches a tab on
    NO_TARGET, so on plain smithay/Sway a tab dropped on empty space snaps
    back. Like mutter, a drag released over no surface whose source offers
    `application/x-rootwindow-drop` gets `dnd_drop_performed` + `dnd_finished`
    instead of `cancelled` (the source is wrapped in `DeferredCancel`, which
    holds smithay's cancel until `dropped`/`cancelled` settle it).
  - Real touchpad gestures need a native session: `dev/install-native-session.sh`
    (sudo; adds "Pancake" to GDM). The VM gets no touchpad (passthrough declined).
  - VM image: `vm/build-driftwm.sh` (Debian trixie + rustup) →
    `vm/pancake/assemble.sh` overlay → `vm/build-x86.sh`; greetd autologins into
    driftwm-session, `sway` still available from the tty login.
  - Venn case covered by tests (`src/tests/window_shots.rs`): chat between A
    and B tiles right of A / left of B, swipes go A+chat ↔ chat+B, go-to
    takes it with a neighbour, the aim assist offers both shots.
  - Opening windows (`pancake_window_opened`): the first goes to its shot;
    windows within 1.5 s of another (autostart, restore) and relaunched
    windows (`adopt_relaunched`) stay where placed and are kept out of the
    locked shot (`LockedShot::leave_out`), so a login doesn't pile every app
    into one screen. Pancake's map pick override is gated on `shots` too, so
    the whole driftwm suite passes with no known failures.
  - Viewfinder zoom is a setting: `[zoom] viewfinder = 60` (percent,
    20–95, `Config::viewfinder_zoom`, read via `DriftWm::overview_zoom`).
    The preview is its square root; the touchpad stage thresholds and the
    pinch anchor blend were tuned for 0.6 and are moved to the same place
    in log zoom by `shot_nav::rescale`.
    UI (user, 2026-12-05: wanted a UI, not just config): action
    `viewfinder-zoom up|down|next|reset|45%` (`src/viewfinder_zoom.rs`),
    5% steps, remembered in `$XDG_STATE_HOME/driftwm/viewfinder-zoom`
    (outranks the config; reset forgets; tests ignore the file). An open
    overview re-zooms live. Stepper in the bar's quick settings (− / +,
    click the value to reset). IPC `state` reports
    `viewfinder-zoom`.
  - Overlay look (user, 2026-12-06: amber outlines looked bad, the band hid
    what it selected, snapping looked hacked): every overlay piece is an
    `OverlayShape` (`src/state/overlay.rs`: rounded rect, fill + inside
    stroke, straight RGBA), drawn by `src/shaders/overlay.glsl` (antialiased
    SDF, colours premultiplied in `render::overlay_uniforms`). smithay blends
    premultiplied, so a straight `[1,1,1,0.08]` came out near-solid white;
    that was the band bug. One accent, a calm blue (`overlay::ACCENT`).
    Windows get a 2 px ring 3 px outside them that follows the decoration
    corner radius, never a fill over their content. Elements are cached per
    slot (`RenderCache::overlay_elements`) so a still overlay adds no
    damage; flat `Solid` strips remain as the fallback without the shader.
    Pixel test: `src/tests/overlay_pixels.rs` (ignored lane,
    `OVERLAY_PNG=` saves the scene).
  - Not yet: intent prediction, the "½ wide · 1 tall" size label while
    carrying (`tabletop::preset_of` is there for it).
- Nix (2026-12-06, for the user's roommate on NixOS; the user has no Nix):
  `flake.nix` + `nix/package.nix` (bar, dock, frames module, config with
  store paths, `pancake-autostart`, `pancake-session` → `driftwm-session`
  with `DRIFTWM_CONFIG` = `~/.config/pancake/driftwm.toml` if present, else
  the store copy) + `nix/nixos-module.nix` (`programs.pancake.enable`, on
  top of driftwm's own module; the fork is built with the system nixpkgs).
  Input `driftwm` is source only (`flake = false`), default URL is this
  machine's clone; the roommate overrides it with `path:` URLs (root can't
  read a user-owned git repo via git+file). Instructions: `NIX.md`. Handoff:
  git bundles of both repos (`dev/make-nix-handoff.sh`). Tested in the
  `docker.io/nixos/nix` container (packages build, NixOS system evaluates,
  sessions = pancake + driftwm); never booted on real NixOS.
  Keep `nix/package.nix`'s autostart in step with `vm/pancake/pancake-autostart`.
  The roommate's config is NIXLAB (github.com/NAXLAB/NIXLAB: niri + DMS,
  desktop PC with an AMD GPU and a mouse, no touchpad). It autologins
  with greetd straight into niri (no session menu), so NIX.md suggests
  `initial_session` = niri + `default_session` = tuigreet. It sets
  `xdg.portal.extraPortals` itself, which drops driftwm's mkDefault
  portals, so the Pancake module adds wlr/gtk and `xdg.portal.config.driftwm`
  at normal priority (merges). Tested against a stand-in config
  (niri, GNOME services without GDM, greetd, their portal settings).
- Nested-dev caveat: driftwm's winit backend blocks in eglSwapBuffers while
  GNOME withholds frame callbacks (window hidden/covered), so any animation
  freezes the nested compositor (IPC included) until the window is shown.

## Path to a real desktop
The browser prototype simulates windows. A real implementation needs control over
window placement and compositing:
- Linux/Wayland: a compositor plugin or custom compositor (e.g. Hyprland plugin,
  KWin script/effect, or a Smithay-based compositor) is the realistic route.
- Windows/macOS: limited to moving/resizing real windows via OS APIs; zooming the
  whole desktop smoothly is not practical without a compositor.
- VM entry point: `vm/run.sh` (builds what is missing, defines, starts, opens Boxes;
  `--rebuild`, `--arm`, `--stop`). Default is the x86 VM (`vm/build-x86.sh`):
  Debian trixie + the arch-independent Reform packages + Sway, KVM + virgl.
- Target (user, 2026-12-06): Pancake on driftwm, eventually on the **MNT
  Reform Next**. A GNOME Shell extension base was considered (mutter maps
  input through window actor transforms, so zoomed windows could stay live)
  and parked: driftwm stays. Keep aarch64 builds working and rendering cheap.
- Earlier route (superseded by driftwm): MNT Reform (Sway) simulated in a VM. `vm/build-image.sh` builds
  `reform-system-any` with upstream `reform-system-image/mkimage.sh` in a Debian
  podman container (patched copy uses mmdebstrap `--mode=root`, because rootless
  podman lacks the subuids for nested unshare). Pancake on Sway = a layer-shell
  overlay for overview/tiled preview + Sway IPC to make the shot a real tiled
  workspace (the guillotine tiler maps directly onto Sway splith/splitv).
- Suggested next step: port the prototype to TypeScript modules (input, magnet,
  prediction, tiler, renderer) with unit tests for the scroll-click counting,
  tiler, and shot scoring, so the core logic can later move into a compositor.
