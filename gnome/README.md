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
time), and tabletop snapping (`snap_move`, `nearest_preset`) when a mutter
move/resize (`grab-op-end`) or an Overview drag ends, the screen grid kept
in step with re-bases (`_origin`), and windows joining a locked shot (a
window opened over it splits the last focused tile with `split`; a closed
one gives its space back), and saved frames in place of workspaces
(`nearest_empty_frame`, `free_spot`; saved frames are units for swipes
and landing, and a set that is exactly one is shot in its saved frame).
Not yet: rings, saved frames across sessions, a frame indicator.

## Pieces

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
saved frames and one workspace: `test/scenario-frames.sh`.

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
gjs -m gnome/extension/tests/core.test.js       # the core through wasm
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
Super+Alt+Ctrl+N save the current frame as N; 0 = 10. Super+Alt+8 is also
GNOME's magnifier toggle (`org.gnome.settings-daemon.plugins.media-keys
magnifier`). Frames live in memory only for now.
