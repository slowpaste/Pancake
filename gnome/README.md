# Pancake on GNOME (X1 Nano base)

Pancake's stages as a GNOME Shell extension on a slightly patched mutter.
Fedora 45, GNOME 51. Step 1 (feasibility) done; step 2 (the shared core)
under way: the extension runs driftwm's own Pancake logic, compiled to
WebAssembly.

## Shared core

`pancake-core` is a dependency-free Rust crate in the driftwm fork
(`../driftwm/pancake-core`, a workspace member there; driftwm re-exports
its modules as `driftwm::layout::{pancake, shot_nav, aim_assist, framing,
tabletop, frame_zones, selection, tile_memory}`). It holds what both bases
must agree on: shot selection, the pile-aware tiler, framing
(`least_motion_frame`: the screen-sized frame where tiling moves a set
least), stage settling, swipe targets, aim assist, tabletop snapping.

`core-wasm/` wraps it for GJS: a `cdylib` for `wasm32-unknown-unknown`
with one JSON call (`pancake_alloc` / `pancake_call` / `pancake_answer`).
`core-wasm/build.sh` builds it in the Fedora container (needs the driftwm
checkout beside Pancake) into `extension/pancake@pancake.dev/pancake_core.wasm`
(~105 KB, not in git). GNOME Shell's GJS runs WebAssembly, so no native
library, typelib or helper process is needed; `core.js` loads it
synchronously at import.

In use so far: `select_shot` (which windows are in the picture),
`least_motion_frame` + `tile_in_view` (zoom-in frames the set where tiling
moves it least, then tiles it: the stand-in tiler is gone),
`settle_stage` / `freeform_zoom` / `map_below` / `rescale` (the stage
rules; `stages.js` is gone), `swipe_next` + `reverses` (shot-to-shot
swipes over a locked shot: back along the trail, else the best shot that
way, else the empty screen next door; driftwm uses the same function),
clients' minimum sizes (`meta_window_get_min_size`, client → frame size)
in tiling and framing, and the viewfinder's aim assist (`assist` toward
`landing::shot_near_where`, pans 1.75× the fingers) with
`landing::release_landing` on release (fingers stopped = stays put; a
fling lands on the shot it heads for; a pan that left a shot never falls
back on it; driftwm uses the same functions), remembered tilings and twins
(`tile_memory` held in the wasm module by window id: a twin's moved tiles
become its homes on letting go; any other set's tiling comes back next
time), and tabletop snapping, live while a window is dragged (`livesnap.js`;
stops are neighbours a gap off or aligned, screen cells inset, and preset
sizes when resizing). Setting `drag-snapping` (Settings: "Window edges while
dragging"): `resist` (default) is GNOME's edge resistance put on those
stops, an edge halts where it meets one until the pointer is 16 screen px
past (32 for screen cells, as GNOME's screen edges), never held moving away,
no pull; `magnet` is driftwm's (within 24 px it jumps on and holds until
pulled 32 px past). Both run in mutter's
moves/resizes through patch 0005's `drag-snap` and in Overview drags; with
a mutter lacking 0005 a window snaps when put down instead (`_snapDown`,
pancake-core's `snap_move`, `nearest_preset`); the screen grid kept
in step with re-bases (`_origin`), and windows joining a locked shot (a
window opened over it splits the last focused tile with `split`; a closed
one gives its space back), and saved frames in place of workspaces
(`nearest_empty_frame`, `free_spot`; saved frames are units for swipes
and landing, and a set that is exactly one is shot in its saved frame).
Rings round the windows the viewfinder's frame takes (`rings.js`, the
geometry of driftwm's `ring_outlines`: windows side by side or overlapping
get one outline round the group, nothing in the seams; drawn with Cairo
over the windows, under the dimming, fading with the frame). Saved frames
in the top bar (`frames-indicator.js`, after Activities): the numbers then
"+", the frame the view is on lit; click = go, right-click = forget, "+" =
save under the lowest free number (dimmed when saved already; a click
flashes the number); hidden while the screen is locked.
Saved frames are kept across logins (`saved-frames`: centres in screens from
the table's grid origin, which moves with re-bases and the work area's corner),
as driftwm keeps them with its bookmarks; windows themselves open where GNOME
puts them. `test/scenario-frames.sh` restarts the extension to check.

## Parity with driftwm's Pancake

Goal (2026-12-08): the GNOME version behaves like the driftwm version; only
the plumbing differs. GNOME's own top bar, dash, quick settings, launcher,
lock screen and notifications stand in for driftwm's bar, dock and the rest.
Decision logic goes into pancake-core so both bases share it.

Done:
- Activation goes to the window's shot (`_focusChanged` / `raised` →
  `_goTo`, pancake-core `landing::shot_of_window`); a window of the locked
  shot only takes focus; a click on a window never moves the view (mutter
  hands window clicks past Clutter, so `_clickOnWindow` checks the button
  state); focus handed on by a close or minimize stays in the shot, and with
  no shot never moves the view. `test/scenario-goto.sh`.
- Mouse viewfinder (`_vfStep`, pancake-core `steering`): Super+Z, Super+wheel
  anywhere, the plain wheel and right/middle click on the wallpaper; while it
  steers, the blocker takes the pointer (cursor `NONE` on it: the cursor
  tracker's inhibit stops mutter sending motion), the top bar stays usable.
  `test/scenario-mouse.sh`.
- Tiled preview stage (`_preview`, zoom √vf, left-out windows faded to 15%,
  frame and rings shown). `test/scenario-mouse.sh`.
- Pinch in lands on its shot (pancake-core `pinch`, `landing::aimed_frame`,
  `snapped_frame`): converges to arrive exactly at full size, locks the set
  the frame was left on; a release in the viewfinder stage snaps onto the
  shot. `test/scenario-pinch.sh`.
- Rings, saved frames in the top bar (see above).
- Window rules (`_windowCreated`, `_putBack`): minimize puts a tile back on
  the table, the rest re-tile; a new window in Freeform/Overview stays where
  it opens; windows within 1.5 s of another (login, restore) stay out of the
  shot. `test/scenario-rules.sh`.
- Solo (`_maximized`, `_toggleSolo`): maximize or a title-bar double-click
  = the window alone, full screen, home untouched; again = back to the shot
  it came from. `test/scenario-solo.sh`.
- Sway's operations on a tiled shot (pancake-core `pancake::neighbor`,
  `resize_by`, `insert_beside`, `toggle_split`; wasm `tile_op`). Keys
  are Sway's on plain Super (user, 2026-12-09): focus Super+arrows/hjkl,
  swap +Shift, resize Super+Ctrl+arrows, split Super+B/V, toggle split
  Super+E, float Super+Shift+Space, focus tiles/floating Super+Space,
  fullscreen Super+F. Frame keys stay on Super+Alt. Off a tiled
  shot (floating window, or none) they act on the focused window as
  driftwm's fallbacks do: focus the nearest window that way, move to the
  next snap stop (neighbour edge, a gap off it, or a screen cell; else a
  nudge), grow/shrink by 40 px. Sway's
  resize mode: Super+R, then bare h/j/k/l or arrows resize the focused
  tile, Return/Escape leaves; "Resize" shows in the top bar. The bare keys
  are global accelerators while the mode is on (`grab_accelerator`), not a
  grab, so the pointer keeps working; letting go of the shot leaves it.
  Frames: Super+Alt+Shift+= saves under the lowest free number,
  Super+Alt+Shift+- forgets the current one; in the top bar a middle-click
  on a number puts the current frame under it. Tested with real keystrokes
  (a virtual keyboard). `test/scenario-keys.sh`, `test/scenario-indicator.sh`.
- Tile drags (`_grabOpBegan`): resizing a tile by its border moves its
  split lines live (`resize_toward_clamped`, 120 px minimum). Dragging it by
  its title bar (or Super+drag) doesn't move it: it is held in its tile
  (`_tileMove`, pinned through `drag-snap`, else `position-changed`), the
  tile under the pointer is highlighted, and dropping it there swaps the
  two (user, 2026-12-09: tiled mode behaves like a tiling WM). Super+Shift+
  Space floats a tile out. `test/scenario-keys.sh`.
- Momentum (`momentum.js`, driftwm's `MomentumState` ported as is): a
  released pan coasts with speed-dependent drift (0.5, stops under 15
  table px/s) in Freeform and the Overview; in the viewfinder a fling toward
  a shot is re-aimed so its coast stops on it, then glides the last px.
  Any new pan, pinch or flight stops a coast. `test/scenario-landing.sh`.
- Grabbing the table (driftwm's on-canvas `pan-viewport`): a left drag on
  empty table pans it 1:1 under the pointer in Freeform, at full size with
  nothing tiled, in the touchpad's viewfinder stage (the release lands the
  frame, as after a three-finger pan) and in the Overview; a two-finger
  scroll over empty table pans too (over windows it stays the app's). Not
  over a tiled shot, nor while the mouse viewfinder steers. While the table
  is dragged the blocker covers the windows, so the motion keeps reaching
  the stage. `test/scenario-tabledrag.sh`.
- Overview: a drag within 10 screen px inside an edge or corner resizes
  (pancake-core `tabletop::grip_edges`, resize cursors on hover), the middle
  moves, a click frames the window's shot. `test/scenario-overview.sh`.
- Overview selection (pancake-core `selection::in_band`, `flush_cluster`):
  Shift + drag on empty table = band, Shift + click = toggle, a drag on a
  selected window moves the selection (snapped as one), a Shift drag on an
  unselected window moves it with its flush neighbours; plain click clears;
  rings round the selection; gone with the Overview.
  `test/scenario-select.sh`.
- Frame snapping zones (pancake-core `frame_zones`): a window dragged while
  the frame is up previews the zone of the mark nearest the pointer (the
  marks themselves aren't drawn); dropped there it takes the zone (corner
  quarter, edge half, centre full, beyond an edge the next screen).
  `test/scenario-zones.sh`.
- Carry in the mouse viewfinder (`_carryBegin`, pancake-core `steer` with
  carry, `step_preset`): hold left to pick up the window under the frame's
  centre, the wheel steps preset sizes, let go = put down snapped.
  `test/scenario-carry.sh`.
- Ring inside corners (rings.js `insideCorners`, driftwm's
  `inside_corners`): concentric arcs, the pocket shaded; Cairo clips each
  notch to its square. `test/scenario-rings.sh`.
- Top bar: the stage (drawn icon + name; click = viewfinder toggle, scroll =
  in/out) before the numbers, and the minimap on hover (minimap.js): live
  `Clutter.Clone`s of every window at home (no screenshots needed, unlike
  driftwm's bar), frames tinted with badges, the view dashed, the hovered
  number's frame lit; click a window = its shot, a frame = go there.
  `test/scenario-minimap.sh`.
- Settings (prefs.js, GNOME's Extensions app): viewfinder zoom, three-finger
  pan speed (`viewfinder-pan`), where the Overview starts; shortcuts listed.
  All follow live (an open viewfinder re-zooms). `test/scenario-settings.sh`.
- Display scale changes (`_rescaleTable`): the table scales with the
  logical screen, from the homes as they were at `monitors-changing` (mutter
  moves windows into the changed monitor before `monitors-changed`); saved
  frames, remembered tilings (`tm_rescale`) and the view too; a locked shot
  locks again. `test/scenario-scale.sh` (uses `test/set-scale`).

- Show everything (`_everything`, driftwm's mod tap): fits every window in
  view, or in Freeform/Overview locks the shot nearest the pointer; a second
  tap with nothing in between (pointer within 48 px) goes back exactly
  where the first left. Super+Alt+A; with the `super-tap` setting ("Super
  shows everything" in the prefs, off by default) Super tapped alone does
  it: GNOME's `overlay-key` handlers are blocked while on and unblocked on
  disable, Activities stays on its button, hot corner and Super+S.
  `test/scenario-everything.sh`.

- Touchpad gestures through the real event path
  (`test/scenario-gestures.sh`): mutter's touchpad event constructors are
  private, so event-shaped objects are fed to `_onCaptured` a frame apart;
  pinch out/in, swipe to the next shot, four fingers left to GNOME, the
  stage grab taken and let go, the grab timeout. Only reading the fields
  off a real `Clutter.Event` is left to a native try.

GNOME fitted to the table (2026-12-08, user: "integrate GNOME more tightly
with Pancake so it feels like it was supposed to be natively like that"):
- No Activities button: Pancake's stage button stands first in the top bar.
  GNOME's hot corners are gone (rebuilt ones are dropped on
  `hot-corners-changed`); the top-left corner (the bar from the screen edge
  to the "+") opens the frame map instead, switched by GNOME's own
  `enable-hot-corners` (Settings → Multitasking → Hot Corner). desktop.js
  `TopLeft`, frames-indicator.js.
- The dock: GNOME's own `Dash` (desktop.js `Dock`), at the overview Dash's
  place, sliding in whenever the stage is the viewfinder, Freeform or the
  Overview and out when tiled; it steps aside while GNOME's overview shows
  its own. Over it the viewfinder lets go of the pointer, as over the bar.
- GNOME's overview without workspaces (desktop.js `Overview`): the table is
  never hidden or shrunk into a workspace; the search, app grid and Dash come
  in over the live table, blurred and dimmed (`Shell.BlurEffect`, background
  mode) as far as the overview has come in; a click on empty space goes
  back. No overview at login.
- Backdrops (backdrop.js): endless shaders drawn in table coordinates, so
  they pan and zoom with the windows (Pastel from config/wallpapers, Drift
  and Dot Grid after driftwm's, Contours), each with a light and a dark
  style crossfading with GNOME's style. They are chosen in Settings →
  Appearance like any wallpaper: each is listed there
  (`~/.local/share/gnome-background-properties/pancake.xml`) by its stills
  (`backdrops/<id>-{light,dark}.jpg`, copied to
  `~/.local/share/backgrounds/pancake/`, rendered from the shaders by
  `render-backdrops.sh`); while GNOME's wallpaper is one of those stills,
  the shader is drawn instead. Any other picture shows as GNOME shows it.
  The stills keep working as plain wallpapers (and on the lock screen)
  without Pancake. Pastel is made the wallpaper once, at the first start
  (`backdrop-chosen`).
- Windows glide (morph.js): tiling on zoom-in, going home on letting go,
  swaps, splits, joining or leaving a shot, snapping. A resize lands on the
  client's commit, so each frame the actor is transformed from where the
  window really is onto the eased rect, committed or not.
- Settings (`control-center/`, a patched gnome-control-center built like
  mutter's, `control-center/build-rpm.sh`; only while Pancake is enabled):
  Multitasking without the Workspaces, Multi-Monitor and App Switching
  groups, the Hot Corner described as the frame map; Appearance lists
  Pancake's backdrops in place of the stock wallpapers (pictures you add
  stay). `install-native.sh` installs it when built.
`test/scenario-desktop.sh`.

Still missing: a native try with the real touchpad (only a native login
can drive one).
Neither base yet: intent prediction, multiple monitors.

## Pieces

- `control-center/0001-pancake-multitasking-and-backdrops.patch`: Settings
  for Pancake (see above), `control-center/build-rpm.sh` →
  `control-center/rpms/`.
- `mutter/0001-display-allow-offscreen-windows.patch`:
  `meta_display_set_allow_offscreen_windows()`, off by default. While on,
  the constraints that keep normal windows on a monitor / the work area /
  with the titlebar visible are skipped, so the table can be larger than
  the screen. Maximized, tiled and fullscreen windows still fill their
  monitor.
- `mutter/0002-window-group-cull-unobscured-in-group-coordinates.patch`:
  the occlusion culling took the stage-space region straight into a
  transformed window group, so a zoomed view culled windows and the
  wallpaper where they would be untransformed (the wallpaper was cut to the
  frame, garbage showed at windows' real positions). Now it is taken into
  the group's coordinates first, as the paint already does for the redraw
  clip.
- `mutter/0003-window-drag-follow-zoomed-window-group.patch`: mutter's
  own window moves and resizes (title-bar drags, border resizes, keyboard
  moves) took pointer motion in screen pixels and applied it to real
  geometry, so zoomed out a window moved by the pointer's travel × zoom
  and fell behind the pointer (user, 2026-12-08: "my mouse moves further
  than the windows do"). The drag now takes the pointer in the window
  group's coordinates (the camera's scale and translation inverted; not
  `clutter_actor_transform_stage_point`, which goes by the allocation box
  and the window group has none) and skips screen-edge tiling while the
  group is transformed. `test/scenario-zoomdrag.sh`.
- `mutter/0004-no-screen-snapping-on-offscreen-table.patch`: while
  off-screen windows are allowed (Pancake on), mutter's own snapping is
  skipped: edge resistance (windows sticking to monitor, work area and
  window edges while dragged) and edge tiling (drag to a side or the top).
  On the table a monitor edge is just somewhere; Pancake snaps its own way.
- `mutter/0005-drag-snap-signal.patch`: in place of that edge resistance,
  each step of a pointer move or resize emits `MetaDisplay::drag-snap`
  (window, frame rect from the pointer, grab op); a handler calling
  `meta_display_snap_drag_to()` puts the window there instead (for a
  resize only the size counts). So Pancake's snapping shows while dragging.
  `test/scenario-zoomdrag.sh` checks it with the button still down;
  `extension/tests/livesnap.test.js` the hold and break logic.
  The extension also unbinds GNOME's shortcuts it replaces
  (`GNOME_KEYS_REPLACED` in extension.js, old values in
  `saved-tiling-keys`): Super+Left/Right half tiling, and the workspace
  and overview-shift keys on Super+Alt(+Shift)+arrows (one workspace).
  GNOME's keys on Pancake's plain-Super tile keys move to Super+Alt:
  maximize/unmaximize Super+Alt+Up/Down, minimize Super+Alt+H, lock
  screen Super+Alt+L, move to monitor Super+Alt+Shift+arrows, input
  source Super+Alt+Space; Super+V for notifications goes (Super+M stays). The patched Settings hides Multitasking → Active
  Screen Edges.
- `mutter/build-rpm.sh`: Fedora's own mutter source package plus the
  patches, built in a Fedora container → `mutter/rpms/`
  (`mutter-51.1-1.pancake.fc45`).
- `extension/pancake@pancake.dev`: the camera is a scale + translation on
  `global.window_group` (wallpaper counter-transformed so it stays still);
  windows keep their real mutter positions as table coordinates. At full
  size the table is re-based so real = screen positions (popups, outputs and
  fractional scaling go by real positions). `core.js` is pancake-core (see
  Shared core).
  3-finger pinch (zoom + pan together) settles into Tiled / Viewfinder /
  Freeform / Overview; 3-finger swipe pans; Super+Z toggles, Super+= / −
  step. Overview: windows take no input, drag moves, click frames. D-Bus
  `dev.pancake.Shell` (State, GoStage, Pinch, Swipe; test-only Click,
  Screenshot, Eval with `PANCAKE_TEST=1`).

## Results (headless GNOME Shell 51, patched mutter)

- Windows sit fully off every monitor at full size (x = −1890), and come
  back into view through the camera.
- Clicks on windows zoomed to 60% and really 1700 px off-screen reach the
  exact buttons drawn (calculator keys), through mutter's actor transforms.
- Viewfinder frame, dimming, Freeform settle (0.387), Overview wash, and
  pinch-in tiling (both windows side by side, real = screen positions) work.
- Without patch 0002 the wallpaper is cut to the frame; without 0001 windows
  are pushed back on screen.

- Step 2: a frame aimed ~660 px off a pair of windows pinches in to the
  frame that moves them least; both tile edge to edge in the work area
  (`test/scenario-frame.sh`).

Not covered yet: real touchpad feel (headless has no touchpad), popups of
windows while zoomed (mutter places them by real positions), GNOME's own
Activities overview / workspaces / window switching interplay, multiple
monitors, aim assist and shot snapping. Shot-to-shot swipes:
`test/scenario-swipe.sh` (next shot, back, empty screen below, short swipe
stays); minimum sizes: `test/scenario-minsize.sh`; viewfinder landing:
`test/scenario-landing.sh` (D-Bus `Fling dx dy ms` is a swipe lifted while
moving; `Swipe` one whose fingers stopped); tile memory:
`test/scenario-memory.sh`; snapping: `test/scenario-snap.sh` (calls
`_snapDown` directly: a real grab op isn't driven headless); joining/leaving a shot: `test/scenario-join.sh`;
saved frames and one workspace: `test/scenario-frames.sh`; rings:
`test/scenario-rings.sh`; the top bar's frames: `test/scenario-indicator.sh`.

## Test without touching the session

```sh
gnome/mutter/build-rpm.sh                       # once (≈10 min)
gnome/core-wasm/build.sh                        # pancake-core → the extension
mkdir -p /tmp/mroot && for r in gnome/mutter/rpms/mutter-51*.x86_64.rpm \
    gnome/mutter/rpms/mutter-common-*.rpm; do (cd /tmp/mroot && rpm2cpio "$OLDPWD/$r" | cpio -idm); done
gnome/test/headless.sh start /tmp/mroot         # private bus/settings/runtime dir
gnome/test/scenario-click.sh /tmp               # off-screen + zoomed clicks
gnome/test/headless.sh start /tmp/mroot         # fresh session (no windows)
gnome/test/scenario-frame.sh /tmp               # zoom-in framing + tiling
gnome/test/pc Pinch 0.6 0 0; gnome/test/state   # poke it
gnome/test/headless.sh stop
gnome/test/all.sh /tmp/out                      # every scenario (30), fresh session each
MUTTER_ROOT=/tmp/mroot gnome/test/all.sh /tmp/out  # the same on unpacked RPMs
gjs -m gnome/extension/tests/core.test.js       # the core through wasm
gjs -m gnome/extension/tests/rings.test.js      # ring outline geometry
```

The headless shell runs the patched mutter in a private mount namespace;
nothing on the system changes. It does register with logind/GDM as part of
your current session (harmless messages in its log).

## Try it for real (native GNOME session)

```sh
gnome/install-native.sh      # patched mutter (sudo dnf install) + dnf excludepkgs,
                             # extension linked from this checkout and enabled
# log out, pick "GNOME" at the login screen
gnome/uninstall-native.sh    # Fedora's mutter back (distro-sync), extension off
```

`--user` on either does only the extension part (no sudo). If the graphical
login ever fails, from a text console (Ctrl+Alt+F3):
`sudo sed -i '/^excludepkgs=mutter,mutter-common$/d' /etc/dnf/dnf.conf &&
sudo dnf distro-sync -y mutter mutter-common`.

Safe for daily use (checked headless, `test/scenario-session.sh`):
the camera timer only runs while the view moves (no idle redraws); the
extension stays on over the lock screen (`session-modes`) and takes no
input there, so a lock keeps the table and the shot; disabling it brings
every window back onto its monitor (plain GNOME can't reach one off it)
and resets the camera; plain GNOME on the patched mutter still keeps
windows on the monitor. GDM's greeter (`--mode=gdm`) runs the same on the
patched mutter as on Fedora's. GNOME's Activities overview and apps'
popup menus work while zoomed out. Pancake takes exactly three-finger
gestures; four-finger swipes stay GNOME's (workspaces, Activities).

Keys: Super+Z tiled ↔ viewfinder, Super+= / Super+− step the stages;
three-finger pinch zooms (and pans), three-finger swipe pans, and over a
tiled shot goes to the next shot that way (the view follows the fingers on
a leash, then jumps; straight back returns where it came from; nothing that
way = the empty screen next door).

Workspaces are replaced by saved frames on the one table (user,
2026-12-07: Pancake is always on). While Pancake is on GNOME has one
workspace (every window moved onto it, dynamic workspaces off; the old
settings are kept in Pancake's settings and put back when it is turned
off). Super+1…9 stay GNOME's dock shortcuts. Saved frames:
Super+Alt+N go to frame N (a number not saved yet is made in the nearest
empty screen), Super+Alt+Shift+N move the focused window there (its home
moves into the frame's free part; the shot it left closes up),
Super+Alt+Ctrl+N save the current frame as N; 0 = 10. GNOME's magnifier toggle
(`org.gnome.settings-daemon.plugins.media-keys magnifier`, Super+Alt+8) moves
to Super+Alt+M while Pancake runs and comes back on disable. Frames live in memory only for now.
