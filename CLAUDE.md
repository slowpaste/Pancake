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
- **Twins vs remembered tilings** (user, 2026-12-07): if tiling leaves every
  window where it is (homes already a tiling, each tile within 6 px of its
  home: a *twin* shot; an empty locked screen counts too), table and tiles
  stay one arrangement, and letting go writes the tiles as they are now
  (resized, swapped, windows added/closed) back into the homes. Any other
  shot (a pile) goes back to its homes, and its tiling as left is remembered
  for exactly that window set; tiling the set again brings it back until a
  home has moved > 10% of the screen (after the set's common move: a set
  carried together keeps it) or been resized > ~16%, which drops it.
  driftwm: `layout/tile_memory.rs` (pure, unit-tested), used in
  `tile_windows` and `release_shot`; `DriftWm::tile_memory`, in memory only
  (not across sessions), scaled by `rescale_table`.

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
- **Goal for the GNOME base (user, 2026-12-08):** the GNOME version
  behaves like the driftwm version; only the plumbing differs. Where GNOME
  already provides something (top bar, dock, quick settings, launcher, lock
  screen, notifications), use GNOME's and don't port driftwm's. driftwm
  imitated GNOME from the start, so on GNOME the real thing replaces the
  imitation, and parity work is only Pancake's own behaviour.
- **Two bases (user, 2026-12-07):** the X1 Nano moves to plain Fedora
  Workstation with full GNOME (Pancake as a Shell extension + a small mutter
  patch letting windows sit off-screen, shipped from COPR as
  `dnf install pancake`; not Atomic, not laptop-specific). The MNT Reform
  Next keeps MNT Debian + this driftwm fork (lighter on its GPU). To keep
  the two behaving alike, the pure logic is to move into one
  compositor-free Rust crate that both use. Step 1 done (2026-12-07,
  `gnome/`, see `gnome/README.md`): two mutter patches (off-screen windows
  switch; window-group occlusion culling in group coordinates, without
  which a zoomed view culls the wallpaper and windows at their untransformed
  places), RPM build from Fedora's SRPM, and an extension with the four
  stages (camera = transform on `global.window_group`, wallpaper
  counter-transformed, re-based to real = screen at full size; re-base
  before tiling, since Wayland applies a resize only on the client's
  commit). Verified headless (GNOME Shell 51 in a private bus + mount
  namespace, `gnome/test/headless.sh`): windows fully off-screen, clicks on
  60%-zoomed off-screen windows hit the drawn buttons, settle/tiling work.
  mutter clone: `~/Projects/mutter` (tag 51.1, branch `pancake`,
  uncommitted); gnome-shell 51.1 source for reference:
  `~/Projects/gnome-shell`. Not yet tried natively or with a touchpad.
  Step 2 started (2026-12-07): **`pancake-core`**, a dependency-free crate
  in the driftwm fork (`~/Projects/driftwm/pancake-core`, workspace member;
  driftwm keeps its paths via `pub use pancake_core::{…}` in
  `src/layout/mod.rs`, and `layout::snap::SnapRect` is re-exported from
  it). Holds pancake.rs, shot_nav, aim_assist, tabletop, frame_zones,
  selection, tile_memory, and new `framing.rs` (`least_motion_frame`, the
  pure search of driftwm's `least_motion_view`, which now calls it with a
  closure over `plan_tile_view`; `tile_in_view`). Test it with
  `cargo test --workspace` (or `-p pancake-core`). The GNOME extension uses
  it as WebAssembly: `gnome/core-wasm` (cdylib, JSON calls,
  `build.sh` → `pancake_core.wasm`, not in git; the build container now has
  `rust-std-static-wasm32-unknown-unknown`), loaded by the extension's
  `core.js` (GJS runs wasm natively). Extension zoom-in now selects with
  `select_shot`, frames with `least_motion_frame`, tiles with
  `tile_in_view`; settle rules come from the core (stages.js and the
  stand-in tiler.js are gone). Headless: `gnome/test/scenario-frame.sh`.
  Daily-use safety (2026-12-07, before the native install; user: install
  once log in/out is known to work): camera timeline only while flying;
  `session-modes: user, unlock-dialog` (a lock keeps the table, no input
  while locked); disable() brings off-monitor windows back
  (`_bringOnScreen`) and turns off-screen windows off; enable() turns
  them on last; only exactly-3-finger gestures (4 stay GNOME's).
  Shot-to-shot swipes on GNOME (2026-12-07): the decision after the
  trail is pancake-core's `shot_nav::swipe_next` (ranked shot → empty
  neighbour; `reverses` and `SWIPE_MIN` moved there too, driftwm's
  touch_stages uses them); the extension does the leash, trail and empty
  locks (`_swipeLead`, `_swipeEnd`, `_lockWindows`, `_lockEmpty`).
  `_place` / `_rectOf`: a rect sent to a client stands in for its own
  until committed (≤ 600 ms), else a re-base right after a release moved
  windows from their stale tiled rects. `gnome/test/scenario-swipe.sh`.
  Viewfinder landing shared too (2026-12-07): pancake-core `landing.rs`
  (`shot_near_where` with a `framed` closure, `release_landing` →
  Stay / Onto{target, coast} / Free; FLING_MIN, SETTLE_REACH, STOPPED,
  LEAVE_AFTER, ON_SHOT live there), used by driftwm's aim.rs and
  touch_stages and by the extension (`_viewfinderPan` with `assist`,
  `_viewfinderRelease`; coasting is driftwm's momentum ported as is,
  `momentum.js`: speed-dependent drift 0.5, stop < 15 u/s, a fling onto a
  target re-aimed with `velocityToRest`; Freeform/Overview pans coast too,
  `_panRelease`). Client min sizes on GNOME: `_minOf`. Scenarios
  `scenario-minsize.sh`, `scenario-landing.sh`.
  Tile memory + twins on GNOME: the wasm module keeps a
  `TileMemory<u64>` (mutter window ids; `tm_*` ops), `_lockWindows` checks
  `is_twin` / recalls, `_releaseLock` keeps a twin's tiles as homes or
  remembers the tiling. Tabletop snapping: `_snapDown` on `grab-op-end`
  and Overview drops, now live (user, 2026-12-09: "snap before I let go
  so I know more easily where it will end up"): mutter patch 0005 emits
  `drag-snap` per drag step, `livesnap.js` answers with `snap_drag_to`.
  Default style `resist` (user, same day: "the same style of edge
  resistance as Gnome but applied to where the windows edges are"):
  mutter's edge-resistance rule (stop on reaching, pass 16 screen px past,
  32 for cells, free moving away, no pull) on Pancake's stops; setting
  `drag-snapping` = `magnet` gives driftwm's update_axis hold/break; `_snapDown` only without 0005 / for cluster drops; grid origin `_origin` follows re-bases and the work
  area's corner. Scenarios `scenario-memory.sh`, `scenario-snap.sh`.
  Windows joining a locked shot on GNOME: `_windowOpenedInLock` (split the
  last focused tile, `pancake::split`), `_windowLeftLock` on `unmanaging`
  (re-tile the rest over the frame). `scenario-join.sh`.
  **Workspaces → saved frames on GNOME** (user, 2026-12-07: Pancake is
  always on; workspaces are replaced by frames on the single desktop;
  keep GNOME's Super+N dock shortcuts): one workspace while on
  (`_oneWorkspace` / `_workspacesBack`, old values in the
  `saved-*-workspaces` keys), Super+Alt+N `_frameGo`, +Shift
  `_moveToFrame`, +Ctrl `_frameSave`, kept across logins in
  `saved-frames` relative to `_origin` (0 = 10; GNOME's magnifier toggle
  moves from Super+Alt+8 to Super+Alt+M while Pancake runs). Frames (`_frames`, shifted by
  re-bases), units for swipes/aim/landing and `_frameFor`.
  `scenario-frames.sh`; `scenario-session.sh` checks the workspace
  restore.
  Rings + frames in the top bar on GNOME (2026-12-08): `rings.js` is
  driftwm's `ring_outlines` geometry in JS (no inside-corner fillets or
  shade yet), drawn by Cairo in the overlay, ringing `_shotIn(_frameRect())`
  while the viewfinder is up. `frames-indicator.js` (PanelMenu.Button after
  Activities, hidden while locked): saved numbers + "+", lit = `_currentNumber`
  (only when tiled/full). `scenario-rings.sh`, `scenario-indicator.sh`.
  Parity work (2026-12-08, all headless-tested, `gnome/test/all.sh` runs
  the 30 scenarios; README "Parity with driftwm's Pancake" lists them):
  activation → shot, mouse viewfinder + preview, pinch landing, window
  rules, solo, Sway tile ops + tile border drags, Overview resize and
  Shift-selection, frame zones, carry, ring fillets, stage + live minimap
  (`Clutter.Clone`s) in the top bar, prefs.js, display-scale rescale
  (snapshot at `monitors-changing`: mutter moves windows before
  `monitors-changed`). Moved into pancake-core for it: `steering.rs`,
  `pinch.rs`, `landing::{shot_of_window, aimed_frame, snapped_frame}`,
  `tabletop::grip_edges`, `selection::flush_cluster`,
  `pancake::{RESIZE_STEP, MIN_TILE}`. GNOME tile keys are Sway's on plain
  Super (user, 2026-12-09; frame numbers stay Super+Alt+N); GNOME's keys
  there move to Super+Alt (`GNOME_KEYS_REPLACED` `{from, to}`; lock =
  Super+Alt+L, minimize Super+Alt+H, Super+V dropped). Show everything (mod tap) is
  Super+Alt+A; setting `super-tap` (off by default, a switch in prefs)
  gives it the Super tap by blocking GNOME's `overlay-key` handlers.
  Gestures: `scenario-gestures.sh` feeds event-shaped objects through
  `_onCaptured` (real touchpad events can't be built: private
  constructors). Open: a native touchpad try.
  `gnome/test/scenario-session.sh` checks it; GDM greeter compared stock
  vs patched headless (same). Install/undo: `gnome/install-native.sh`,
  `gnome/uninstall-native.sh` (`--user` = extension only; the user part is
  done: linked + in enabled-extensions).
  **GNOME fitted to the table** (user, 2026-12-08: "feels like it was
  supposed to be natively like that"): Activities button hidden, with its workspace-dots pill (Pancake's
  stage button first; kept hidden when the panel re-shows items on
  lock/unlock); GNOME's hot corners dropped, the top-left corner
  opens the frame map, switched by GNOME's `enable-hot-corners`; GNOME's
  own `Dash` as the dock, shown from the viewfinder outwards
  (`desktop.js` `Dock`); GNOME's overview without workspaces (window group
  stays shown, workspacesDisplay/thumbnails hidden, `#overviewGroup`
  background off, background-mode blur shade; click on empty = back; no
  overview at login; `desktop.js` `Overview`); endless shader backdrops in
  table coordinates (`backdrop.js`, Pastel/Drift/Dot Grid/Contours, light +
  dark crossfade), chosen in Settings → Appearance through their stills
  (`backdrops/*.jpg`, `render-backdrops.sh`; one GObject subclass per
  shader since Clutter caches the static snippet per class); windows glide
  on tiling/untiling (`morph.js`: actor transformed each frame from its
  real rect to the eased one, as resizes land on client commit); patched
  gnome-control-center (`gnome/control-center/`, only while Pancake is
  enabled): Multitasking without workspace groups, Appearance lists only
  Pancake's backdrops (+ user pictures). `scenario-desktop.sh`.
  **Zoomed drags** (user, 2026-12-08: "my mouse moves further than the
  windows do"): mutter's own move/resize applied stage-pixel motion to real
  geometry; mutter patch 0003 takes the pointer in the window group's
  coordinates during a drag (inverts the camera from two transformed
  points: `clutter_actor_transform_stage_point` fails, the group has no
  allocation) and skips edge tiling while zoomed. Needs the rebuilt mutter
  installed. `scenario-zoomdrag.sh`; `MUTTER_ROOT=… test/all.sh`.
  **No GNOME screen snapping** (user, 2026-12-08: "incompatible with
  pancake"): mutter patch 0004 skips edge resistance and edge tiling while
  off-screen windows are on; patched Settings hides Active Screen Edges.
  The extension unbinds GNOME's shortcuts it replaces
  (`GNOME_KEYS_REPLACED`, old values in `saved-tiling-keys`): half tiling
  Super+Left/Right, and switch/move-to-workspace-left/right +
  shift-overview-up/down, which sit on Pancake's Super+Alt(+Shift)+arrow
  tile keys (user, 2026-12-08: "the tiled shortcuts don't seem to work";
  GNOME won the clash in the live session, Pancake headless). An entry
  can move a key instead (`{from, to}`): the magnifier toggle goes to
  Super+Alt+M, so Super+Alt+8 is frame 8.
  Rings follow windows (user, 2026-12-08: "trouble keeping up"): drawn at
  `Morph.shown(w)` (where the window appears, not the rect sent), laid out
  again once per frame (`_queueRings`, a BEFORE_REDRAW later) on
  `position-changed` / `size-changed` and each Morph tick.
  Packages: each build's release is `pancake.<timestamp>` and the
  installer passes `--setopt=disable_excludes='*'` (its own dnf.conf
  excludepkgs hid the rebuilt mutter, so the 0003 fix was never
  installed) and checks the installed NEVRAs.
  **Parity pass** (user, 2026-12-08: "fully fledged sway-style tiling",
  "fully fledged freeform & viewfinder"): Sway resize mode on GNOME
  (Super+R, bare hjkl/arrows via `grab_accelerator`, Return/Esc,
  "Resize" pill in the top bar), fullscreen Super+F, frame-save-new /
  frame-forget (Super+Alt+Shift+=/-), middle-click a number = save here;
  grabbing the table (left drag / two-finger scroll on empty table pans, as
  driftwm's on-canvas pan-viewport; `_tableDrag*`, `_fingerScroll`).
  `scenario-keys.sh` presses real keys; `scenario-tabledrag.sh`.
  **Focused Mic on GNOME, overhauled** (same day; the mic stays its own
  extension, `~/Projects/mic-array/extension/focused-mic@local`, not
  Pancake): the bar's SoundField ported to GJS (`soundfield.js`, keep in
  step with `bar/pancake-bar` `SoundField`): laptop in perspective, one
  hyperbola line per sound, DirectionMap glow eased per frame while the
  menu is open, click a line = Select, elsewhere = SetDirection, drag aims
  (snaps to 0 within 7°). Tested by mic-array's `checks/shell_test.sh`
  (real engine in a private bus; clicks, drag, glow). Installed by copying
  the extension dir (install.sh also restarts the engine).
  **First native try froze input** (2026-12-07): the gesture's stage grab
  was on a non-reactive actor; under a grab Clutter starts events at the
  grabbed actor (`clutter_sprite_propagate_event`: topmost = grab actor,
  so the stage's captured-event never fires) and picks only reactive
  actors in it, so every later event, the gesture's end included, went
  nowhere. Fix: the grab is on `_catcher` (reactive, whole stage, shown
  only during a gesture) whose own captured-event feeds `_onCaptured`;
  valves: any button/key press ends the gesture, and 1.5 s without a
  gesture event lets go (`GRAB_TIMEOUT_MS`). The grab is needed: mutter
  forwards gestures to clients unless the stage holds one. Real touchpad
  events can't be injected headless (constructors are private), so
  `scenario-session.sh` checks that a real click still reaches Pancake
  during the grab. Code changes need a fresh login: GNOME Shell keeps the
  extension's modules cached across disable/enable.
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
    **Sway's default keys** (user, 2026-12-07: like stock Sway, not MNT's
    rebinds; no tabbed/stacked wanted) in `config/driftwm.toml`:
    hjkl/arrows focus, shift = swap, mod+b/v `tile-split horizontal|vertical`
    (Sway splith/splitv: the first window opened beside the tile halves it,
    later ones opened from that container share it equally;
    `LockedShot::split_groups`, `pancake::insert_beside`), mod+e
    `tile-split toggle` (the split holding the tile turns; tree read back from
    the tile rects, `pancake::toggle_split`), mod+r `tile-resize-mode`
    (bare h/j/k/l/arrows = `tile-resize shrink|grow width|height`,
    Return/Esc leaves; intercepted in `input/keyboard.rs`; IPC `state.mode`
    = `resize`, shown as a pill in the bar). Pointer resizes of a tile (SSD
    border, mod+drag, a CSD client's own border) drag the tile's split
    lines live (`TileDragGrab`, `start_tile_drag` / `tile_drag_to`;
    `pancake::resize_toward_clamped` stops at the 120 px minimum) instead
    of resizing freely: that cleared the fill and `reconcile_locked_tiles`
    floated the window out (user, 2026-12-07: "they break off from their
    tiling"). Dragging a tile by its title bar (SSD, CSD move request,
    move binding) doesn't move it (user, 2026-12-09: "I should not be able
    to move around a window in tiled mode", tiled mode = a real tiling
    WM): `TileMoveGrab` (`start_tile_move`) keeps it in its tile, the tile
    under the pointer is outlined (`tile_swap_preview`), and a drop there
    swaps the two. Touch and gesture moves of a tile don't start.
    mod+shift+space floats a tile out. GNOME: `_tileMove`, same rules.
    mod+space `tile-focus-toggle`,
    mod+shift+space float, mod+f fullscreen, mod+shift+q close, mod+d
    launcher (mod+a too), mod+shift+c reload, mod+shift+e the bar's power
    page. Viewfinder toggle moved to mod+z (mod+v is splitv).
    Workspaces = saved frames: mod+N `frame-go N`, mod+shift+N
    `move-to-frame N` (the window's home moves into the frame's largest
    free part, `shot_nav::free_spot`; the shot closes up behind it and the
    view stays), mod+0 = 10. A number not saved yet is made in the
    **nearest empty screen** (`shot_nav::nearest_empty_frame`: grid of
    screens edge to edge with the current frame, nothing reaching in, not
    over another saved frame; distance counted in screens, ties right →
    down → left → up), for both go and move. Saving moved to mod+ctrl+N.
  - Touchpad stages (`src/state/touch_stages.rs`, pure logic in
    `src/layout/shot_nav.rs`): a 3-finger pinch zooms freely and settles on
    release (`settle_stage`, biased to stay): Tiled (zoom 1, shot locked),
    Viewfinder (0.6, a *free* frame on the view centre: no steering grab, the
    pointer stays usable for clicks/2-finger scroll), Freeform (between 0.5
    and `interact_min`: settles at their log midpoint, ~0.39 with
    interact_min 0.3, anchored at the pointer; `shot_nav::freeform_zoom`;
    user, 2026-12-07: a second detent before the Overview), Map = Overview
    (below `interact_min`, any zoom; no Freeform range when interact_min is
    off or ≥ 0.5).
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
    mark → corner = quarter, edge = half, centre = full; only the zone
    previews (rounded, tinted), no dots on the marks or centre ring (user,
    2026-12-09: the dots didn't fit the style, cleaner without; GNOME
    too); release
    resizes/moves the window there. Each edge/corner mark has an inside
    and an outside half (`frame_zones::Target`, `target_at`): the pointer
    beyond the frame's edge → the window fills the whole neighbouring
    screen in the mark's direction (`neighbour_frame`, diagonal for
    corners). User, 2026-12-06.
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
  - **Freeform and Overview** (user, 2026-12-07, replacing the one
    "map"): zoomed out past the viewfinder, no frame. Freeform = above
    driftwm's pick-mode threshold, windows take input as usual; Overview =
    below it (`pick_mode()`, `DriftWm::in_overview`): windows take no
    input, a click frames the window's shot, a drag moves it, a drag within
    `OVERVIEW_GRIP` (10 screen px) inside an edge/corner resizes it
    (`overview_resize_edge`, resize cursor on hover), Shift selects.
    The Overview gets a faint black wash over table and windows (peak
    alpha 0.16, eased in over the first 15% of zoom below `interact_min`;
    `OVERVIEW_WASH` in `map_select.rs`; user, 2026-12-07: a subtle cue to
    tell it from Freeform).
    Threshold: `[zoom] interact_min = 0.3` in Pancake's config, moved with
    the viewfinder zoom under shots (`DriftWm::interact_min`, via
    `shot_nav::rescale`), so Freeform is ~30–50% and Overview below.
    IPC `state.stage` = `tiled|full|preview|viewfinder|freeform|overview`
    (`stage_name`); the bar shows it (Freeform: outlined windows, Overview:
    small solid ones). User-facing "Overview" now means this stage; the
    viewfinder's level 0 (called Overview in the prototype and in code,
    `ViewfinderLevel::Overview`, IPC `viewfinder overview`) is shown as
    "Viewfinder".
  - Map selection (`src/state/map_select.rs`, grab
    `src/grabs/map_select_grab.rs`, geometry `src/layout/selection.rs`,
    tests `src/tests/map_select.rs`). User, 2026-12-06: the **map** is for
    overview and mass reorganizing; the viewfinder only for moving among
    things / to new space, so this works only in the **Overview** stage
    (`in_overview`; not Freeform, where Shift+click belongs to apps). **Shift** + left (user, 2026-12-07: was
    mod; Shift has no other use in the map), taken ahead of pick mode:
    drag on empty table = rectangle, adds windows ≥50% inside; click a
    window = add/remove it; click empty table = clear; drag
    a selected window = move the whole selection (stacking kept), put down
    with `tabletop::snap_move` on the set's bounding box; drag an
    unselected window = it plus its flush snap cluster. With a selection
    no key is needed: a plain drag on a selected window moves it, a plain
    click clears it, and a plain press anywhere else clears it and goes on
    as usual (`MapSelectGrab::plain`). Accent ring
    beside selected windows (nothing over their content), see-through
    tinted band, drawn from `viewfinder_overlay` when no viewfinder is up. The selection is not a
    group: `map_select_refresh` (each refresh) drops it once the map goes.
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
    mod+ctrl+N / mod+N (mod+shift+N moves the focused window there); mod+shift+= saves to the lowest free number,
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
    (`pancake_follow_focus`; last window closed = empty shot). With no
    tiled shot, a close's follow target (parent, or a snapped/overlapping
    neighbour) that is not fully on screen is dropped
    (`pancake_follow_would_move`), so the fallback focuses a visible window
    or nothing and the view stays: going to it locked its shot (user,
    2026-12-07: closing a window must not zoom into another). Minimize puts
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
    **Two taps = there and back** (user, 2026-12-07): a second tap with
    nothing done in between goes back exactly where the first left (a
    locked shot, the mouse viewfinder or its preview, the touchpad's
    viewfinder stage, or a Freeform/Overview view), in both directions
    (`mod_tap_back`, `ModTapBack`). Anything in between drops it: a
    non-modifier key, button, scroll, swipe/pinch, touch or pen
    (`interrupts_mod_tap` in `process_input_event`), a window opening, or
    the pointer moved > 48 screen px since the first tap (pointing at
    another shot; then the tap zooms into that one as above).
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
    **Live** (user, 2026-12-07: "clones of the actual windows instead of
    empty icon frames"): while the popover is mapped, `Frames` is polled
    every 33 ms (the view and windows move as you pan or drag), and every
    250 ms a worker thread captures each window with the existing IPC
    `Screenshot` `Window` target (≈1–2 ms each, at ~1.25× the map scale ×
    HiDPI) into `$XDG_RUNTIME_DIR/pancake/minimap/<id>.png`; the pictures
    are drawn fitted into the windows' home rects (a tiled window's picture
    has its tile's shape). App icons only until a window's first picture.
    No compositor change needed.
    Hover (user, 2026-12-07): the whole top-left corner opens it, from the
    screen corner to the "+", bar margins included (decided by pointer x in
    `Bar.add_edge_clicks` → `Frames.hover_at`). Over the mode button nothing
    is highlighted; over a number / "+" its frame is; gaps keep the last.
    The mode label is a homogeneous `Gtk.Stack` of every mode name, so
    Map/Viewfinder/Tiled all take the same width and a mode change never
    moves the numbers out from under the pointer.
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
    a second click, via logind / `action quit`; arming changes the row in
    place, same height: rebuilding the list resized the popover under the
    pointer and the confirming click was lost, so logging out took three
    clicks, user 2026-12-07); volume slider (wpctl,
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
    **Microphone tile** (2026-12-07, user: "implement ../mic-array in the
    quick menu"): the Focused Mic engine (`~/Projects/mic-array`, systemd
    user service, D-Bus `local.FocusedMic` /local/FocusedMic
    `local.FocusedMic1`) gets the GNOME extension's tile in the bar:
    `FocusedMic` (name watched, so engine restarts are followed), tile click
    = SetMode wide ↔ voices, arrow = page `mic` with `SoundMap` (`SoundField`:
    the laptop in faint perspective from the seat; each sound is one line, the
    row's cone of confusion cut by a plane LIFT·cos d above the top edge, a
    hyperbola that bends beside the mic row and opens toward the sound's side,
    one arm in front, one behind (arms a fixed length along the two
    directions, so at ±90 they close into one line along the row; glow too), so sounds read )))|((( (user, 2026-12-07:
    dots hid that a sound may be in front or behind; one line per sound, the
    further right the further right it bends); behind the lines a glow
    sheet from the engine's `DirectionMap(ad)` signal (SRP-PHAT score per 2°,
    10 Hz, sent only while Monitor is on; published even when the activity
    gate is shut so steady sounds show; added to ~/Projects/mic-array
    2026-12-07): strips between neighbouring lines, floor 0.22, full at 0.72,
    eased per frame; mic dots at the engine's MIC_X on a 293 mm lid. Click a
    line = Select, else SetDirection; Monitor every 2 s while the page
    shows), Follow you / Follow voices / Noise cleanup / Listen / Replay;
    howl and track-lost events become notifications. Tile only while the
    engine runs. Settings + voice enrolment: `bar/pancake-mic-settings`
    (libadwaita port of the extension's prefs.js/enrolment.js, a separate
    process so Adw never styles the bar; `--enrol` goes straight to
    teaching). Not packaged for Nix (no mic array there).
    Seen 2026-12-07: over a locked shot the settings window opens beside
    the shot instead of joining it (gnome-calculator joins); not looked into.
    **Presence** (2026-12-07): the X1 Nano's Intel Sensor Hub has five
    custom sensors (`HID-SENSOR-2000e1.*`), unbound because Fedora's kernel
    lacks `CONFIG_HID_SENSOR_CUSTOM_SENSOR`. `presence/` holds the upstream
    `hid-sensor-custom.c` (v7.3.4) as a DKMS package and
    `install-presence-driver.sh` (sudo; kernel-devel from koji once the
    running kernel leaves the repos; udev rule
    `/etc/udev/rules.d/70-pancake-presence.rules` writes `enable_sensor=1`
    on bind, since the sensors start switched off). With the driver
    (2026-12-07) the five identify as: .2 "Vendor 300 / XtMin Sensor" (LUID
    80E8012C014D0002; standard human presence 0x2004b1 + proximity 0x2004b2
    fields), .3 INTEL_GPIO, .4 "Novelda AS / X4C007" (the UWB **radar**
    chip; custom values 0x200544–6), .5/.6 "Lenovo user approach / leave
    detection". None matches upstream's LISS table (that is the ST VL53L1
    ToF on other ThinkPads), so no IIO "prox" appears. `session/pancake-presence`
    therefore reads the hub sensor with field 0x2004b1 directly from
    hid-sensor-custom sysfs (`input-N-2004b1/…-value`, world-readable), the
    IIO "prox" device as fallback. Which field really follows the user is
    not yet confirmed: `--watch` prints every custom input for a walk-away
    test. **Checked 2026-12-07: 0x2004b1 does not follow the user** (0, and
    distance 0, for 30 s with the user sitting in front); it goes non-zero
    now and then, which arms the walk-away lock, so the screen locked
    spontaneously. Keep auto-lock off until a field that tracks the user is
    found. A separate `radar-presence.service` (~/.config/systemd/user,
    `~/.local/share/radar-presence/presenced.py`, XeThru via /dev/hidraw1)
    also exists; it currently can't open the hidraw device, so it does
    nothing. Polls 0.5 s: away 20 s → `loginctl lock-session`, +20 s → `wlopm
    --off`; back → `wlopm --on`; never locks before it has seen someone;
    status in `$XDG_RUNTIME_DIR/pancake-presence.json`, auto-lock switch in
    `$XDG_STATE_HOME/pancake/presence` (bar tile "Walk-Away Lock").
    `pancake-idle` stretches its timers to 30/31 min when a sensor is there.
    `PANCAKE_PRESENCE_SENSOR=<dir>` fakes the sensor for tests.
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
  - Opening windows (`pancake_window_opened`): in Freeform/Overview
    (`in_map`) a new window stays where placed and only takes focus, and an
    activation within 1.5 s of an open only focuses too (user, 2026-12-07:
    opening a window in Freeform zoomed into a tiled shot); otherwise the
    first goes to its shot;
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
    corner radius, never a fill over their content. **Silhouettes**
    (user, 2026-12-07: overlapping rings hid what was being done; then:
    only for groups of *selected* windows): `overlay::ring_outlines` takes
    just the ringed windows (in the shot, or the map selection); those that
    overlap or sit within `RING_MERGE` side by side get one outline round
    the group's outer edge, nothing in seams or over the group's windows.
    Unselected windows never group and never hide a ring, so a lone
    selected window's ring shows whole, over its neighbours too. How: each
    ring is left out inside the group's shape (windows grown by RING_GAP,
    a bridge per seam with its own outline so the line runs straight across,
    and the square where seams cross if windows lie all round it, not an
    L's inside corner). Inside corners of the silhouette (a step between
    offset windows, edges of overlapping windows crossing, an L) are round
    (user, 2026-12-07): `inside_corners` finds grid points of the group's
    union with three of four cells covered; a quarter-circle line joins
    the two lines (radius window radius + gap + width, less on short
    edges, none with square windows; the straight lines are left out in the
    square between corner and arc centre). The pocket between the arc and
    the windows gets a **shade** (`OverlayShape::shade`, `Shade`,
    `overlay.glsl` `u_shade`): drawn in the shadow colour only as dark as it
    takes for the windows' real drop shadows there (erf edge model; windows
    passed as occluders with a negative radius) to look as deep as at the
    ring gap's distance from a straight edge, so the gap's grey rounds the
    corner with the line and fades to nothing where the shadow is already
    that dark. User, 2026-12-07: the bare arc left a light sharp-cornered
    patch; filling it solid blue was wrong too ("filling in the drop shadow
    looking stuff", "more seamless"). `ring_outlines` takes the shadows on
    screen (`Shade::windows(zoom, decorations.shadow)`, none when shadows
    are off); pixel test `inside_corners_over_real_shadows` draws real
    shadows. `OverlayShape::with_occluders` (8 rounded rects,
    per-rect radius) → `overlay.glsl` `u_occ0..7`, `u_occ_r0/1`. Rings are
    opaque so band pieces drawn twice don't show. Very large snapped grids
    can exceed 8 occluders per ring (the smallest drop out). Pixel tests in
    `overlay_pixels.rs` (pile, seam, quarters, L, lone window, offset
    step, overlap fillets; run them with `podman run -e OVERLAY_PNG=…`
    directly, as `dev/cargo-fedora.sh` passes no environment). Elements are cached per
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
