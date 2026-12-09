// Pancake on GNOME Shell: feasibility test (step 1).
//
// The table is GNOME's window group seen through a camera: windows keep
// their real (mutter) positions as table coordinates, and the camera is a
// scale + translation on `global.window_group`. Mutter maps pointer input
// through actor transforms, so zoomed windows stay usable. The patched
// mutter (gnome/mutter/*.patch) lets windows sit off every monitor; at full
// size the table is re-based so real positions equal screen positions
// again (popups, outputs and fractional scaling all use real positions).
//
// Stages as on driftwm: Tiled (1.0, the shot tiled), Viewfinder (0.6, a
// frame marks the next shot), Freeform (its own settle zoom, windows
// usable), Overview (below interact-min: windows take no input, drag to
// move, click to frame). A three-finger pinch zooms and pans together and
// settles on release; three-finger swipes pan. Super+Z toggles, Super+=/-
// step the stages.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Stage, mapBelow, freeformZoom, rescale, settleStage, smoothstep, selectShot, tileInView,
    leastMotionFrame, swipeNext, reverses, SWIPE_MIN, shotNear, assist, releaseLanding, isTwin,
    tmRemember, tmRecall, tmForget, tmRetain, tmRescale, snapMove, nearestPreset, split, nearestEmptyFrame,
    freeSpot, shotOfWindow, steerDesk, steer, aimedFrame, snappedFrame, anchorWeight, convergeShare,
    ANCHOR_BLEND_FROM, tileOp, gripEdges, stepPreset, frameMarks, frameTarget, inBand, flushCluster,
    boundsOf as rectBounds} from './core.js';
import {ringShapes, boundsOf, RING_WIDTH} from './rings.js';
import {FramesIndicator} from './frames-indicator.js';
import {Backdrop, BACKDROPS, DEFAULT_BACKDROP} from './backdrop.js';
import {Dock, Overview, TopLeft} from './desktop.js';
import {Morph} from './morph.js';
import {DragSnap} from './livesnap.js';
import {Coast, STOP as COAST_STOP, launchVelocity, restOffset, velocityToRest} from './momentum.js';

/** Tiles' gap and the inset from the frame's edge, as driftwm's defaults. */
const GAP = 8;
/** pancake-core's `pancake::RESIZE_STEP`: one resize key press, in table px. */
const RESIZE_STEP = 40;
const INSET = 8;

const MIN_ZOOM = 0.1;
/** Share of the remaining distance the camera covers per 1/60 s. */
const EASE = 0.22;
const DIM = 0.32;
/** driftwm's `overlay::ACCENT`: rings round the windows a shot takes. */
const ACCENT = [0.40, 0.64, 1.0];
/** Corner radius of GNOME's (libadwaita) windows, table px. */
const WINDOW_RADIUS = 12;
const OVERVIEW_WASH = 0.16;
const OVERVIEW_WASH_SPAN = 0.85;
/** Screen px a press in the Overview moves before it is a drag. */
const DRAG_START = 6;
/** A gesture with no event for this long has lost its end: let go. */
const GRAB_TIMEOUT_MS = 1500;
/** Share of the finger travel the view follows at first, swiping over a shot. */
const SWIPE_FOLLOW = 0.45;
/** Finger travel, as a share of the screen's short side, where that lead has halved. */
const SWIPE_LEASH = 0.6;
/** Most swipes a locked shot remembers having come by, to go back along. */
const MAX_TRAIL = 32;
/** Viewfinder pans move this many times the finger travel (driftwm's `[zoom] viewfinder_pan`). */
/** Pan samples this recent give a released pan its speed. */
const VELOCITY_WINDOW_MS = 80;
/** The frame moves this share of its width before the aim target is looked for again. */
const REAIM = 1 / 40;
/** How long a rect sent to a client stands in for its own (see `_rectOf`). */
const PLACED_MS = 600;
/** Saved frames by number: Super+Alt+N goes, +Shift moves the focused window, +Ctrl saves (0 = 10). */
/** A window this new is placed by `_windowCreated`, not brought to by its focus. */
const OPEN_BURST_MS = 1500;
/** Screen px the pointer may move between two show-everything taps for the second to go back. */
const MOD_TAP_STILL = 48;
/** Darkest shade in an inside corner's pocket (where window shadows meet). */
const RING_SHADE = 0.22;
/** Resize cursors by `grip_edges` bits (1 left, 2 right, 4 top, 8 bottom). */
const EDGE_CURSORS = {
    1: Clutter.CursorType.W_RESIZE, 2: Clutter.CursorType.E_RESIZE,
    4: Clutter.CursorType.N_RESIZE, 8: Clutter.CursorType.S_RESIZE,
    5: Clutter.CursorType.NW_RESIZE, 6: Clutter.CursorType.NE_RESIZE,
    9: Clutter.CursorType.SW_RESIZE, 10: Clutter.CursorType.SE_RESIZE,
};
/** Opacity of windows left out of the shot, in the tiled preview. */
const LEFT_OUT_ALPHA = 0.15;
const FRAME_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
/** Saved frame centres closer than this (px) are the same frame. */
const SAME_FRAME = 2;

const DBUS_XML = `
<node>
  <interface name="dev.pancake.Shell">
    <method name="State"><arg type="s" name="json" direction="out"/></method>
    <method name="GoStage"><arg type="s" name="stage" direction="in"/></method>
    <method name="Pinch">
      <arg type="d" name="scale" direction="in"/>
      <arg type="d" name="dx" direction="in"/>
      <arg type="d" name="dy" direction="in"/>
    </method>
    <method name="Swipe">
      <arg type="d" name="dx" direction="in"/>
      <arg type="d" name="dy" direction="in"/>
    </method>
    <method name="Fling">
      <arg type="d" name="dx" direction="in"/>
      <arg type="d" name="dy" direction="in"/>
      <arg type="d" name="ms" direction="in"/>
    </method>
    <method name="Click">
      <arg type="d" name="x" direction="in"/>
      <arg type="d" name="y" direction="in"/>
    </method>
    <method name="Move">
      <arg type="d" name="x" direction="in"/>
      <arg type="d" name="y" direction="in"/>
    </method>
    <method name="Wheel"><arg type="i" name="clicks" direction="in"/></method>
    <method name="Shift"><arg type="b" name="down" direction="in"/></method>
    <method name="Drag">
      <arg type="d" name="x0" direction="in"/>
      <arg type="d" name="y0" direction="in"/>
      <arg type="d" name="x1" direction="in"/>
      <arg type="d" name="y1" direction="in"/>
    </method>
    <method name="Button"><arg type="i" name="button" direction="in"/></method>
    <method name="Screenshot"><arg type="s" name="path" direction="in"/></method>
    <method name="HideOverview"/>
    <method name="Eval">
      <arg type="s" name="code" direction="in"/>
      <arg type="s" name="result" direction="out"/>
    </method>
  </interface>
</node>`;

/** The box round `rects` ({x, y, w, h}). */
function boundsOfRects(rects) {
    const x0 = Math.min(...rects.map(r => r.x)), y0 = Math.min(...rects.map(r => r.y));
    const x1 = Math.max(...rects.map(r => r.x + r.w)), y1 = Math.max(...rects.map(r => r.y + r.h));
    return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}

/** GNOME's shortcuts that Pancake replaces while it is on: [schema, key]. */
const GNOME_KEYS_REPLACED = [
    ['org.gnome.mutter.keybindings', 'toggle-tiled-left'],
    ['org.gnome.mutter.keybindings', 'toggle-tiled-right'],
    ['org.gnome.desktop.wm.keybindings', 'switch-to-workspace-left'],
    ['org.gnome.desktop.wm.keybindings', 'switch-to-workspace-right'],
    ['org.gnome.desktop.wm.keybindings', 'move-to-workspace-left'],
    ['org.gnome.desktop.wm.keybindings', 'move-to-workspace-right'],
    ['org.gnome.shell.keybindings', 'shift-overview-up'],
    ['org.gnome.shell.keybindings', 'shift-overview-down'],
    // Super+Alt+8 is frame 8; the magnifier toggle (an accessibility key,
    // so moved rather than dropped) goes to Super+Alt+M meanwhile.
    ['org.gnome.settings-daemon.plugins.media-keys', 'magnifier', {from: '<Super><Alt>8', to: '<Super><Alt>m'}],
    // Pancake's Sway keys are on plain Super (user, 2026-12-09); GNOME's
    // keys there move to Super+Alt (to: null = only that binding goes).
    ['org.gnome.desktop.wm.keybindings', 'maximize', {from: '<Super>Up', to: '<Super><Alt>Up'}],
    ['org.gnome.desktop.wm.keybindings', 'unmaximize', {from: '<Super>Down', to: '<Super><Alt>Down'}],
    ['org.gnome.desktop.wm.keybindings', 'minimize', {from: '<Super>h', to: '<Super><Alt>h'}],
    ['org.gnome.desktop.wm.keybindings', 'move-to-monitor-left', {from: '<Super><Shift>Left', to: '<Super><Alt><Shift>Left'}],
    ['org.gnome.desktop.wm.keybindings', 'move-to-monitor-right', {from: '<Super><Shift>Right', to: '<Super><Alt><Shift>Right'}],
    ['org.gnome.desktop.wm.keybindings', 'move-to-monitor-up', {from: '<Super><Shift>Up', to: '<Super><Alt><Shift>Up'}],
    ['org.gnome.desktop.wm.keybindings', 'move-to-monitor-down', {from: '<Super><Shift>Down', to: '<Super><Alt><Shift>Down'}],
    ['org.gnome.desktop.wm.keybindings', 'switch-input-source', {from: '<Super>space', to: '<Super><Alt>space'}],
    ['org.gnome.desktop.wm.keybindings', 'switch-input-source-backward', {from: '<Super><Shift>space', to: '<Super><Alt><Shift>space'}],
    ['org.gnome.shell.keybindings', 'toggle-message-tray', {from: '<Super>v', to: null}], // Super+M stays
    ['org.gnome.settings-daemon.plugins.media-keys', 'screensaver', {from: '<Super>l', to: '<Super><Alt>l'}],
];

/** An accelerator compared regardless of modifier order and case. */
function accelKey(a) {
    const mods = (a.match(/<[^>]+>/g) ?? []).map(m => m.toLowerCase()).sort();
    return mods.join('') + a.replace(/<[^>]+>/g, '').toLowerCase();
}

function gnomeKeys(schema) {
    const src = Gio.SettingsSchemaSource.get_default();
    return src.lookup(schema, true) ? new Gio.Settings({schema_id: schema}) : null;
}

export default class PancakeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._vf = this._settings.get_int('viewfinder-zoom') / 100;
        this._interactMin = this._settings.get_double('interact-min');
        this._panGain = this._settings.get_double('viewfinder-pan');
        // Settings follow live (the preferences window, gsettings).
        this._settings.connectObject(
            'changed::viewfinder-zoom', () => this._viewfinderZoomChanged(),
            'changed::interact-min', () => {
                this._interactMin = this._settings.get_double('interact-min');
                this._layoutOverlay();
            },
            'changed::viewfinder-pan', () => (this._panGain = this._settings.get_double('viewfinder-pan')),
            'changed::super-tap', () => this._superTap(this._settings.get_boolean('super-tap')),
            this);
        this._tapBack = null;
        this._superTapId = 0;
        this._superTap(this._settings.get_boolean('super-tap'));
        global.display.connectObject('window-created', () => (this._tapBack = null), this);
        const wa = this._workArea();
        const mon0 = Main.layoutManager.primaryMonitor;
        this._monSize = mon0 ? {w: mon0.width, h: mon0.height} : null;
        this._center = {x: wa.x + wa.w / 2, y: wa.y + wa.h / 2};
        // Where the table's screen grid starts, in real coordinates: re-basing
        // moves every window, and the grid with them (see `_snapDown`).
        this._origin = {x: wa.x, y: wa.y};
        this._waCorner = {x: wa.x, y: wa.y};
        this._zoom = 1;
        this._target = null; // {center, zoom, anchor?}
        this._frameUp = false;
        // The mouse steers the frame (driftwm's steering grab): {desk, last}.
        this._steer = null;
        this._carry = null; // {w, grip: {x, y}} carried in the mouse viewfinder
        this._zoneDrag = null; // {w, target}: a window dragged over the frame's marks
        this._selected = new Set(); // the Overview selection: not a group, gone with the Overview
        this._tileDrag = null;
        this._tileMove = null; // {w, pin, target}: a tile dragged by its title bar, held in place
        // The locked shot is shown in the tiled preview (zoom √vf), not full size.
        this._preview = false;
        this._faded = new Set(); // window actors faded as left out of the shot
        this._cursorHidden = false;
        // {windows: Set<MetaWindow>, center, frame, trail: [{from: [MetaWindow], frame, dir}]}
        this._lock = null;
        this._swipe = null; // finger travel of a swipe over a locked shot
        this._vpan = null; // a pan of the viewfinder's frame: {from, samples}
        this._aim = null; // the aim target last found: {at, n, target}
        this._homes = new Map(); // MetaWindow -> {x, y, w, h}
        // Saved frames: number -> centre on the table (frames are screen-sized,
        // as tiled shots are); kept in `saved-frames` across logins.
        this._frames = new Map();
        this._loadFrames();
        this._placed = new Map(); // MetaWindow -> {r, until}: sent, not yet committed
        this._pinch = null;
        this._grab = null;
        this._grabTimeout = 0;

        this._morph = new Morph(() => this._queueRings());
        // GNOME's own shell parts fitted to the table (desktop.js), and the
        // endless backdrop (backdrop.js), chosen once as the wallpaper.
        this._topLeft = new TopLeft();
        this._shellOverview = new Overview();
        this._dock = new Dock();
        if (!this._settings.get_boolean('backdrop-chosen')) {
            this._settings.set_boolean('backdrop-chosen', true);
            this._backdropStills();
            if (!Backdrop.chosen())
                Backdrop.choose(DEFAULT_BACKDROP);
        }
        this._backdrop = new Backdrop(this._backdropStills());
        this._buildOverlay();
        // Runs only while the camera is flying (see `_flyTo`), so a still
        // desktop costs no redraws.
        this._timeline = new Clutter.Timeline({actor: global.stage, duration: 1000, repeat_count: -1});
        this._lastFrame = 0;
        this._timeline.connect('new-frame', () => this._tick());

        global.stage.connectObject('captured-event', (_a, e) => this._onCaptured(e), this);
        global.display.connectObject('window-created', (_d, w) => this._windowCreated(w), this);
        // Focus handed on by a close or minimize (see `_focusChanged`).
        this._watcher = {};
        this._handingOn = false;
        this._opened = new Map(); // MetaWindow -> ms it was created
        this._navigating = false;
        for (const a of global.get_window_actors())
            this._watchWindow(a.meta_window);
        global.display.connectObject('notify::focus-window', () => this._focusChanged(), this);
        global.display.connectObject('grab-op-end', (_d, w, op) => this._grabOpEnded(w, op), this);
        global.display.connectObject('grab-op-begin', (_d, w, op) => this._grabOpBegan(w, op), this);
        // Live snapping during mutter's own drags (mutter patch 0005); without
        // it a window snaps when put down (`_snapDown`).
        this._liveSnapping = GObject.signal_lookup('drag-snap', Meta.Display) !== 0;
        this._liveSnap = null;
        if (this._liveSnapping)
            global.display.connectObject('drag-snap', (_d, w, rect, op) => this._dragSnap(w, rect, op), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._workAreaChanged(), this);
        // Before mutter fits windows into changed monitors: the table as it
        // was, for a display scale change to scale from.
        global.backend.get_monitor_manager().connectObject('monitors-changing', () => {
            this._tableBefore = new Map(this._table().map(({w, r}) => [w, {...r}]));
        }, this);
        global.display.connectObject('workareas-changed', () => this._workAreaChanged(), this);

        this._oneWorkspace();
        this._noGnomeKeys();
        this._indicator = new FramesIndicator({
            frames: () => this._framesShown(),
            go: n => this._frameGo(n),
            forget: n => this._frameForget(n),
            save: n => {
                this._frameSave(n);
                return n;
            },
            saveNew: () => this._frameSaveNew(),
            mode: () => (this._resizeMode ? 'resize' : null),
            stage: () => this._stage(),
            step: dir => this._vfStep(dir),
            table: () => this._minimapTable(),
            focus: w => w.activate(global.get_current_time()),
            hotCorner: () => this._topLeft.hotCorner,
        });
        // Where Activities was (hidden by TopLeft).
        Main.panel.addToStatusArea('pancake-frames', this._indicator, 0, 'left');
        // Pancake stays on over the lock screen; its frames don't show there.
        const lockShown = () => {
            this._indicator.container.visible = !Main.sessionMode.isLocked;
            if (Main.sessionMode.isLocked)
                this._indicator._hideMinimap();
        };
        Main.sessionMode.connectObject('updated', lockShown, this);
        lockShown();
        this._keys = [
            ['pancake-toggle', () => this._toggle()],
            ['pancake-zoom-in', () => this._step(+1)],
            ['pancake-zoom-out', () => this._step(-1)],
            ...FRAME_NUMBERS.flatMap(n => [
                [`frame-go-${n}`, () => this._frameGo(n)],
                [`frame-move-${n}`, () => this._moveToFrame(n)],
                [`frame-save-${n}`, () => this._frameSave(n)],
            ]),
        ];
        for (const side of ['left', 'right', 'up', 'down']) {
            this._keys.push([`tile-focus-${side}`, () => this._tileFocus(side)]);
            this._keys.push([`tile-swap-${side}`, () => this._tileSwap(side)]);
        }
        this._keys.push(['pancake-everything', () => this._everything()]);
        this._keys.push(
            ['tile-grow-width', () => this._tileResize(true, 'h')],
            ['tile-shrink-width', () => this._tileResize(false, 'h')],
            ['tile-grow-height', () => this._tileResize(true, 'v')],
            ['tile-shrink-height', () => this._tileResize(false, 'v')],
            ['tile-split-horizontal', () => this._tileSplit('h')],
            ['tile-split-vertical', () => this._tileSplit('v')],
            ['tile-split-toggle', () => this._tileToggleSplit()],
            ['tile-float', () => this._tileFloat()],
            ['tile-focus-toggle', () => this._tileFocusToggle()],
            ['tile-resize-mode', () => this._resizeModeToggle()],
            ['tile-fullscreen', () => this._tileFullscreen()],
            ['frame-save-new', () => this._indicator?._flashNumber(this._frameSaveNew())],
            ['frame-forget', () => {
                const n = this._currentNumber();
                if (n !== null)
                    this._frameForget(n);
            }]);
        for (const [name, fn] of this._keys) {
            Main.wm.addKeybinding(name, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL, fn);
        }

        this._dbus = Gio.DBusExportedObject.wrapJSObject(DBUS_XML, this._dbusImpl());
        this._dbus.export(Gio.DBus.session, '/dev/pancake/Shell');
        this._busName = Gio.bus_own_name(Gio.BusType.SESSION, 'dev.pancake.Shell',
            Gio.BusNameOwnerFlags.NONE, null, null, null);
        this._apply();
        // Last, once everything else is up: if enabling failed half way,
        // GNOME never calls disable(), and windows must stay reachable.
        this._offscreen = typeof global.display.set_allow_offscreen_windows === 'function';
        if (this._offscreen)
            global.display.set_allow_offscreen_windows(true);
        else
            console.warn('Pancake: mutter without set_allow_offscreen_windows; windows will be kept on the monitor');
    }

    disable() {
        // Back to plain GNOME: windows home, real positions = screen positions.
        this._resizeModeLeave();
        this._tableDrag = null;
        this._coast = null;
        this._steerOff();
        this._releaseLock();
        this._target = null;
        this._pinch = null;
        this._frameUp = false;
        for (const a of this._faded)
            a.opacity = 255;
        this._faded.clear();
        this._morph.stopAll();
        this._zoom = 1;
        this._rebase();
        this._bringOnScreen();
        this._morph.destroy();
        this._morph = null;
        if (this._ringsLater) {
            global.compositor.get_laters().remove(this._ringsLater);
            this._ringsLater = 0;
        }
        this._timeline.stop();
        this._timeline = null;
        global.stage.disconnectObject(this);
        for (const a of global.get_window_actors())
            a.meta_window?.disconnectObject(this._watcher);
        this._opened.clear();
        global.display.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.backend.get_monitor_manager().disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        for (const [name] of this._keys)
            Main.wm.removeKeybinding(name);
        this._keys = null;
        this._workspacesBack();
        this._gnomeKeysBack();
        this._indicator.destroy();
        this._indicator = null;
        this._dropGrab();
        this._dbus.unexport();
        Gio.bus_unown_name(this._busName);
        for (const a of [global.window_group, Main.layoutManager._backgroundGroup]) {
            a.set_scale(1, 1);
            a.set_translation(0, 0, 0);
        }
        this._dock.destroy();
        this._dock = null;
        this._shellOverview.destroy();
        this._shellOverview = null;
        this._topLeft.destroy();
        this._topLeft = null;
        this._backdrop.destroy();
        this._backdrop = null;
        this._blocker.destroy();
        this._catcher.destroy();
        this._catcher = null;
        this._overlay.destroy();
        if (this._offscreen)
            global.display.set_allow_offscreen_windows(false);
        this._superTap(false);
        this._settings.disconnectObject(this);
        this._settings = null;
    }

    /**
     * Plain GNOME can't reach a window off every monitor: move each one that
     * is less than half on its work area fully onto it (the table layout is
     * lost; the view is kept, so what was on screen stays put).
     */
    _bringOnScreen() {
        for (const w of this._windows()) {
            const p = this._rectOf(w), r = {x: p.x, y: p.y, width: p.w, height: p.h};
            const m = w.get_work_area_current_monitor();
            const ix = Math.max(0, Math.min(r.x + r.width, m.x + m.width) - Math.max(r.x, m.x));
            const iy = Math.max(0, Math.min(r.y + r.height, m.y + m.height) - Math.max(r.y, m.y));
            if (ix * iy >= 0.5 * r.width * r.height)
                continue;
            const width = Math.min(r.width, m.width), height = Math.min(r.height, m.height);
            const x = Math.min(Math.max(r.x, m.x), m.x + m.width - width);
            const y = Math.min(Math.max(r.y, m.y), m.y + m.height - height);
            w.move_resize_frame(false, x, y, width, height);
        }
    }

    /** The backdrops' stills shipped with the extension (see backdrop.js). */
    _backdropStills() {
        return GLib.build_filenamev([this.path, 'backdrops']);
    }

    /** For gnome/render-backdrops.sh: the backdrops there are. */
    _backdropIds() {
        return BACKDROPS;
    }

    /** For gnome/render-backdrops.sh: backdrop `id` in one style, full screen, nothing over it. */
    _backdropStill(id, dark) {
        new Gio.Settings({schema_id: 'org.gnome.desktop.interface'})
            .set_string('color-scheme', dark ? 'prefer-dark' : 'default');
        Backdrop.choose(id);
        this._backdrop.settle();
        Main.layoutManager.panelBox.hide();
    }

    // ---- camera -----------------------------------------------------------

    _workArea() {
        const i = Main.layoutManager.primaryIndex;
        const a = Main.layoutManager.getWorkAreaForMonitor(i);
        return {x: a.x, y: a.y, w: a.width, h: a.height};
    }

    _monitor() {
        const m = Main.layoutManager.primaryMonitor;
        return {x: m.x, y: m.y, w: m.width, h: m.height};
    }

    _screenCenter() {
        const wa = this._workArea();
        return {x: wa.x + wa.w / 2, y: wa.y + wa.h / 2};
    }

    /** Table point at screen point `s`. */
    _toTable(s, center = this._center, zoom = this._zoom) {
        const sc = this._screenCenter();
        return {x: (s.x - sc.x) / zoom + center.x, y: (s.y - sc.y) / zoom + center.y};
    }

    _toScreen(p) {
        const sc = this._screenCenter();
        return {x: (p.x - this._center.x) * this._zoom + sc.x, y: (p.y - this._center.y) * this._zoom + sc.y};
    }

    /** The camera centre that keeps table point under screen `s` there at `zoom`. */
    _centerKeeping(s, zoom) {
        const p = this._toTable(s);
        const sc = this._screenCenter();
        return {x: p.x - (s.x - sc.x) / zoom, y: p.y - (s.y - sc.y) / zoom};
    }

    _apply() {
        const z = this._zoom;
        const sc = this._screenCenter();
        const tx = sc.x - this._center.x * z, ty = sc.y - this._center.y * z;
        const wg = global.window_group;
        wg.set_pivot_point(0, 0);
        wg.set_scale(z, z);
        wg.set_translation(tx, ty, 0);
        // The wallpaper stays put on the screen.
        const bg = Main.layoutManager._backgroundGroup;
        bg.set_pivot_point(0, 0);
        bg.set_scale(1 / z, 1 / z);
        bg.set_translation(-tx / z, -ty / z, 0);
        // The backdrop is drawn in table coordinates: endless, moving with the table.
        const m = this._monitor();
        this._backdrop?.setView(m, this._toTable({x: m.x, y: m.y}), z);
        this._layoutOverlay();
    }

    /**
     * The screen centre moved (top bar, monitors). At full size the camera
     * stays the identity, so real positions keep equal screen positions.
     */
    _workAreaChanged() {
        // A display scale change (GNOME's Displays settings): the monitor's
        // logical size changes by one factor both ways. The table scales with
        // it, so windows keep their share of the screen and shots still fit
        // (driftwm's rescale_table).
        const mon = Main.layoutManager.primaryMonitor;
        if (mon && this._monSize) {
            const kx = mon.width / this._monSize.w, ky = mon.height / this._monSize.h;
            if (Math.abs(kx - ky) < 0.02 && Math.abs(kx - 1) > 0.02)
                this._rescaleTable(kx, this._tableBefore);
        }
        this._tableBefore = null;
        if (mon)
            this._monSize = {w: mon.width, h: mon.height};
        // The grid keeps to the work area's corner (the top bar may arrive
        // after enable, or change height).
        const wa = this._workArea();
        const ddx = wa.x - this._waCorner.x, ddy = wa.y - this._waCorner.y;
        this._origin = {x: this._origin.x + ddx, y: this._origin.y + ddy};
        this._waCorner = {x: wa.x, y: wa.y};
        // Saved frames are screen cells of that grid: they move with it.
        if (ddx !== 0 || ddy !== 0)
            for (const [n, c] of [...this._frames])
                this._frames.set(n, {x: c.x + ddx, y: c.y + ddy});
        if (this._zoom >= 0.999 && !this._target && !this._pinch && !this._frameUp)
            this._center = this._screenCenter();
        this._apply();
    }

    /**
     * Scale the table by `k` about the grid origin: every window's home (a
     * tile's home, not its tile), saved frames, remembered tilings and the
     * view's centre. A locked shot is let go and locked again, so it tiles
     * at the new size. `before`: each window's home as it was before the
     * change (mutter moves windows into a changed monitor first).
     */
    _rescaleTable(k, before = null) {
        const relock = this._lock ? [...this._lock.windows] : [];
        const preview = this._preview;
        if (this._lock)
            this._releaseLock();
        this._steerOff();
        const o = this._origin;
        const pt = p => ({x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * k});
        for (const {w, r: now} of this._table()) {
            // Where it was before mutter fitted it into the changed monitor.
            const r = before?.get(w) ?? now;
            const min = this._minOf(w), p = pt(r);
            this._place(w, {...p, w: Math.max(Math.round(r.w * k), min.w), h: Math.max(Math.round(r.h * k), min.h)}, false);
        }
        for (const [n, c] of [...this._frames])
            this._frames.set(n, pt(c));
        this._storeFrames();
        tmRescale(k);
        this._center = pt(this._center);
        this._target = null;
        if (relock.length > 0) {
            this._lockWindows(relock.filter(w => this._windows().includes(w)));
            this._preview = preview && this._lock !== null;
        }
        this._indicator?.update();
    }

    // ---- show everything (driftwm's mod tap) --------------------------------

    /**
     * `on`: Super tapped alone runs `_everything` instead of GNOME's
     * Activities (GNOME's overlay-key handlers are blocked while on;
     * Activities stays on its button, the hot corner and Super+S).
     */
    _superTap(on) {
        const d = global.display;
        if (on && !this._superTapId) {
            GObject.signal_handlers_block_matched(d, {signalId: 'overlay-key'});
            this._superTapId = d.connect('overlay-key', () => {
                if (!Main.overview.visible && Main.modalCount === 0)
                    this._everything();
                else
                    Main.overview.hide();
            });
        } else if (!on && this._superTapId) {
            d.disconnect(this._superTapId);
            this._superTapId = 0;
            GObject.signal_handlers_unblock_matched(d, {signalId: 'overlay-key'});
        }
    }

    _isSuper(sym) {
        return sym === Clutter.KEY_Super_L || sym === Clutter.KEY_Super_R ||
            sym === Clutter.KEY_Alt_L || sym === Clutter.KEY_Alt_R;
    }

    /**
     * driftwm's zoom-to-fit tap: from a shot or any viewfinder, let go and
     * fit every window at home; in Freeform/Overview, lock the shot nearest
     * the pointer. A second tap with nothing done in between (and the
     * pointer within MOD_TAP_STILL px) goes back exactly where the first
     * left: a shot, the viewfinder or its preview, or a free view.
     */
    _everything() {
        const back = this._tapBack;
        this._tapBack = null;
        const [px, py] = global.get_pointer();
        if (back && Math.hypot(px - back.at.x, py - back.at.y) <= MOD_TAP_STILL) {
            this._tapGoBack(back);
            return;
        }
        const left = this._tapLeft();
        const handled = ['freeform', 'overview'].includes(this._stage())
            ? this._zoomIntoNearest({x: px, y: py}) : this._fitEverything();
        if (handled)
            this._tapBack = {...left, at: {x: px, y: py}};
    }

    /** Where the view is now, to come back to. */
    _tapLeft() {
        if (this._lock) {
            return {kind: 'shot', windows: [...this._lock.windows], frame: this._frameRect(),
                preview: this._preview};
        }
        if (this._frameUp)
            return {kind: 'viewfinder', center: {...this._center}, mouse: !!this._steer};
        return {kind: 'view', center: {...this._center}, zoom: this._zoom};
    }

    _tapGoBack(b) {
        this._steerOff();
        this._releaseLock();
        this._frameUp = false;
        if (b.kind === 'shot') {
            const ws = b.windows.filter(w => this._windows().includes(w));
            if (ws.length > 0)
                this._lockWindows(ws, [], b.frame);
            else
                this._lockEmpty(b.frame);
            if (b.preview && this._lock) {
                this._preview = true;
                this._flyTo({...this._lock.center}, this._lockZoom());
            }
        } else if (b.kind === 'viewfinder') {
            this._frameUp = true;
            this._flyTo(b.center, this._vf);
            if (b.mouse)
                this._steerOn();
        } else {
            this._flyTo(b.center, b.zoom);
        }
        this._layoutOverlay();
    }

    /** Every window at home in view, the frame and any shot let go. */
    _fitEverything() {
        const rects = this._table().map(t => t.r);
        if (rects.length === 0)
            return false;
        const box = boundsOfRects(rects);
        this._steerOff();
        this._releaseLock();
        this._frameUp = false;
        const wa = this._workArea();
        const m = 2 * INSET;
        const zoom = Math.max(MIN_ZOOM, Math.min(1, wa.w / (box.w + 2 * m), wa.h / (box.h + 2 * m)));
        this._flyTo({x: box.x + box.w / 2, y: box.y + box.h / 2}, zoom);
        this._layoutOverlay();
        return true;
    }

    /** Lock the shot nearest screen point `p` (an empty one on empty table), as a pinch in settles. */
    _zoomIntoNearest(p) {
        const c = this._snappedCenter(this._toTable(p));
        const frame = this._frameAround(c);
        const shot = this._shotIn(frame);
        this._steerOff();
        this._frameUp = false;
        if (shot.length > 0)
            this._lockWindows(shot.map(s => s.w), [], frame);
        else
            this._lockEmpty(frame);
        this._layoutOverlay();
        return true;
    }

    /** The viewfinder zoom setting changed: an open viewfinder or preview re-zooms live. */
    _viewfinderZoomChanged() {
        this._vf = this._settings.get_int('viewfinder-zoom') / 100;
        const st = this._stage();
        if (st === 'viewfinder')
            this._flyTo({...this._center}, this._vf);
        else if (st === 'preview')
            this._flyTo({...this._center}, this._lockZoom());
        this._layoutOverlay();
    }

    _flyTo(center, zoom) {
        this._coast = null;
        this._target = {center, zoom};
        if (!this._timeline.is_playing()) {
            this._lastFrame = 0;
            this._timeline.start();
        }
    }

    _tick() {
        const now = GLib.get_monotonic_time();
        const dt = this._lastFrame ? Math.min(0.1, (now - this._lastFrame) / 1e6) : 1 / 60;
        this._lastFrame = now;
        if (this._coast && !this._pinch) {
            // A released pan coasting (driftwm's momentum), then the last
            // px onto where a re-aimed coast was headed.
            const d = this._coast.c.step(dt);
            if (d) {
                this._center = {x: this._center.x + d.x, y: this._center.y + d.y};
                this._apply();
                return;
            }
            const to = this._coast.to;
            this._coast = null;
            if (to)
                this._target = {center: to, zoom: this._zoom};
        }
        if (!this._target || this._pinch) {
            this._timeline.stop();
            return;
        }
        const k = 1 - (1 - EASE) ** (dt * 60);
        const t = this._target;
        const lz = Math.log(this._zoom), tz = Math.log(t.zoom);
        const nz = Math.exp(lz + (tz - lz) * k);
        // Centre and zoom move together so the anchor (if any) stays still.
        const f = Math.abs(tz - lz) > 1e-9 ? (Math.log(nz) - lz) / (tz - lz) : k;
        this._center = {
            x: this._center.x + (t.center.x - this._center.x) * f,
            y: this._center.y + (t.center.y - this._center.y) * f,
        };
        this._zoom = nz;
        const done = Math.abs(tz - Math.log(nz)) < 1e-4 &&
            Math.hypot(t.center.x - this._center.x, t.center.y - this._center.y) < 0.5;
        if (done) {
            this._zoom = t.zoom;
            this._center = t.center;
            this._target = null;
            if (this._zoom >= 1 && !this._frameUp)
                this._rebase();
        }
        this._apply();
    }

    /**
     * Shift the table (every window, and the camera with them) so table
     * point `point` lands on the screen centre's real coordinates; the view
     * does not change. At full size this makes real positions equal screen
     * positions: popups, outputs and fractional scaling in mutter all go by
     * real positions. Only moves windows (immediate on Wayland); a resize is
     * applied when the client commits, so tiling re-bases first and places
     * tiles where they finally belong instead of moving them afterwards.
     */
    _rebase(point = this._center) {
        const sc = this._screenCenter();
        const dx = Math.round(sc.x - point.x), dy = Math.round(sc.y - point.y);
        if (dx !== 0 || dy !== 0) {
            for (const w of this._windows()) {
                const r = this._rectOf(w);
                this._place(w, {...r, x: r.x + dx, y: r.y + dy}, false);
            }
            for (const h of this._homes.values()) {
                h.x += dx;
                h.y += dy;
            }
            const shift = r => ({...r, x: r.x + dx, y: r.y + dy});
            this._origin = shift(this._origin);
            for (const [n, c] of this._frames)
                this._frames.set(n, shift(c));
            if (this._lock) {
                this._lock.center = shift(this._lock.center);
                this._lock.frame = shift(this._lock.frame);
                for (const step of this._lock.trail)
                    step.frame = shift(step.frame);
            }
            if (this._target)
                this._target.center = {x: this._target.center.x + dx, y: this._target.center.y + dy};
            this._morph?.shift(dx, dy);
        }
        // At full size the camera is exactly the identity (no sub-pixel
        // offset blurring every window); elsewhere the view stays put.
        this._center = this._zoom >= 0.999 && !this._target
            ? sc : {x: this._center.x + dx, y: this._center.y + dy};
        this._apply();
        return {dx, dy};
    }

    // ---- stages ------------------------------------------------------------

    _stage() {
        if (this._lock)
            return this._preview ? 'preview' : 'tiled';
        if (this._frameUp)
            return 'viewfinder';
        if (this._zoom >= 0.999 && !this._target)
            return 'full';
        return this._zoom < this._interactMin ? 'overview' : 'freeform';
    }

    _settleGroup() {
        if (this._lock)
            return Stage.TILED;
        return this._frameUp ? Stage.VIEWFINDER : Stage.MAP;
    }

    _goStage(stage, anchor = null) {
        const wa = this._workArea();
        switch (stage) {
        case Stage.TILED: {
            this._steerOff();
            if (this._lock) {
                this._preview = false;
                this._flyTo(this._lock.center, 1);
                break;
            }
            this._frameUp = false;
            this._preview = false;
            const aimed = {x: this._center.x - wa.w / 2, y: this._center.y - wa.h / 2, w: wa.w, h: wa.h};
            const shot = this._shotIn(aimed);
            if (shot.length > 0)
                this._lockWindows(shot.map(s => s.w));
            else
                this._lockEmpty(aimed);
            break;
        }
        case Stage.VIEWFINDER: {
            this._releaseLock();
            this._frameUp = true;
            this._flyTo({...this._center}, this._vf);
            break;
        }
        case Stage.FREEFORM: {
            this._steerOff();
            this._releaseLock();
            this._frameUp = false;
            const z = freeformZoom(this._vf, this._interactMin) ?? this._zoom;
            const s = anchor ?? this._pointer();
            this._flyTo(this._centerKeeping(s, z), z);
            break;
        }
        case Stage.MAP:
            this._steerOff();
            this._releaseLock();
            this._frameUp = false;
            if (this._zoom >= this._interactMin) {
                const z = 0.8 * (this._interactMin > 0 ? this._interactMin : mapBelow(this._vf));
                this._flyTo(this._centerKeeping(this._screenCenter(), z), z);
            }
            break;
        }
        this._layoutOverlay();
    }

    /** Super+Z: in and out of the shot, the mouse steering the frame (driftwm's `viewfinder toggle`). */
    _toggle() {
        this._vfStep('toggle');
    }

    // ---- the mouse viewfinder (driftwm's `viewfinder_step`) ----------------

    /**
     * One step of the mouse viewfinder: `in` (wheel up), `out` (wheel
     * down) or `toggle` (right/middle click, Super+Z: all the way in or
     * out). Viewfinder → preview (the shot tiled, the rest faded, at √vf) →
     * full size; out of a shot goes to its preview first, out of the preview
     * to the viewfinder, where the mouse steers the frame.
     */
    _vfStep(step) {
        const s = this._stage();
        if (s === 'viewfinder') {
            if (step === 'in')
                this._toPreview();
            else if (step === 'toggle')
                this._goStage(Stage.TILED);
        } else if (s === 'preview') {
            if (step === 'in')
                this._goStage(Stage.TILED);
            else
                this._toViewfinder();
        } else if (s === 'tiled' && step === 'out') {
            this._preview = true;
            this._flyTo(this._lock.center, this._lockZoom());
        } else if (step !== 'in') {
            this._toViewfinder();
        }
        this._layoutOverlay();
    }

    /** Lock what the frame takes, shown in the tiled preview. */
    _toPreview() {
        this._steerOff();
        this._goStage(Stage.TILED);
        if (!this._lock)
            return;
        this._preview = true;
        this._flyTo(this._lock.center, this._lockZoom());
    }

    /** The viewfinder, the frame where the view is (a shot's frame), steered by the mouse. */
    _toViewfinder() {
        const c = this._lock ? {...this._lock.center} : (this._target?.center ?? {...this._center});
        this._releaseLock();
        this._frameUp = true;
        this._flyTo(c, this._vf);
        this._steerOn(c);
    }

    _steerOn(c = this._center) {
        const homes = this._table().map(t => t.r);
        this._steer = {desk: steerDesk(this._frameAround(c), homes), last: null};
        this._layoutOverlay();
    }

    _steerOff() {
        if (!this._steer)
            return;
        this._carryEnd();
        this._steer = null;
        this._showCursor(true);
        this._layoutOverlay();
    }

    /**
     * The cursor over the blocker: none while the mouse steers (the frame
     * stands in for it), else the default. Not the cursor tracker's
     * inhibit: with it mutter sends the Shell no more pointer motion.
     */
    _showCursor(show) {
        if (show === !this._cursorHidden)
            return;
        this._cursorHidden = !show;
        this._blocker?.set_cursor_type(show ? Clutter.CursorType.DEFAULT : Clutter.CursorType.NONE);
    }

    /** The pointer at screen (x, y) steers the frame (pancake-core's `steer`). */
    _steerTo(x, y) {
        this._coast = null;
        const st = this._steer, wa = this._workArea(), m = this._monitor();
        const frame = this._frameRect();
        const carrying = this._carry !== null && this._carry !== undefined;
        const to = st.last && !carrying ? this._aimOffset(frame) : null;
        const r = steer({x: x - m.x, y: y - m.y}, {w: m.w, h: m.h}, st.desk, {w: wa.w, h: wa.h},
            {x: frame.x, y: frame.y}, st.last, to, carrying);
        st.last = r.raw;
        const c = {x: r.top_left.x + wa.w / 2, y: r.top_left.y + wa.h / 2};
        if (this._target) {
            // Still zooming out: the zoom's goal follows, the frame stays put on screen.
            this._target.center = c;
        }
        this._center = c;
        this._carryFollow();
        this._apply();
    }

    // ---- carrying a window in the mouse viewfinder (driftwm's carry) -------

    /**
     * Hold the left button to pick up the window under the frame's centre:
     * it rides along as the frame is steered (no aim assist), the wheel
     * steps its size through the presets, and letting go puts it down
     * snapped (`_snapDown`).
     */
    _carryBegin() {
        const c = this._center;
        const w = this._windows().reverse().find(win => {
            const r = this._rectOf(win);
            return c.x >= r.x && c.x < r.x + r.w && c.y >= r.y && c.y < r.y + r.h;
        });
        if (!w)
            return;
        const r = this._rectOf(w);
        this._carry = {w, grip: {x: (c.x - r.x) / r.w, y: (c.y - r.y) / r.h}};
        this._quiet(() => w.activate(global.get_current_time()));
    }

    _carryFollow() {
        const k = this._carry;
        if (!k)
            return;
        if (!this._windows().includes(k.w)) {
            this._carry = null;
            return;
        }
        const r = this._rectOf(k.w), c = this._center;
        this._place(k.w, {...r, x: c.x - k.grip.x * r.w, y: c.y - k.grip.y * r.h}, false);
    }

    _carryStep(bigger) {
        const k = this._carry, wa = this._workArea();
        const r = this._rectOf(k.w);
        const next = stepPreset({w: r.w, h: r.h}, {w: wa.w, h: wa.h}, INSET, GAP, bigger);
        if (!next)
            return;
        const min = this._minOf(k.w);
        const w = Math.max(next.w, min.w), h = Math.max(next.h, min.h), c = this._center;
        this._place(k.w, {x: c.x - k.grip.x * w, y: c.y - k.grip.y * h, w, h}, false);
    }

    _carryEnd() {
        const k = this._carry;
        this._carry = null;
        if (k && this._windows().includes(k.w))
            this._snapDown(k.w);
    }

    /**
     * Mouse input for the viewfinder: while it steers, the blocker over the
     * windows takes the pointer (motion steers, the wheel steps in, right or
     * middle click goes all the way in); the top bar stays an ordinary
     * pointer. Anywhere, Super+wheel steps in and out, and on the wallpaper
     * the plain wheel and right/middle click do (mutter passes neither to
     * windows: scrolls with the window modifier, and nothing on the
     * wallpaper is a window).
     */
    _mouseInput(event) {
        if (Main.overview.visible || Main.modalCount > 0)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type(), T = Clutter.EventType;
        const [x, y] = event.get_coords();
        const steering = this._steer && this._stage() === 'viewfinder' && !this._pinch;
        const onChrome = this._inChrome(x, y);
        if (steering && type === T.MOTION) {
            this._showCursor(false);
            if (onChrome) {
                this._carryEnd(); // onto the top bar: put down
                return Clutter.EVENT_PROPAGATE;
            }
            this._steerTo(x, y);
            return Clutter.EVENT_STOP;
        }
        if (this._tableDrag)
            return this._tableDragInput(event);
        const a = global.stage.get_event_actor(event);
        const onWallpaper = a !== null && Main.layoutManager._backgroundGroup.contains(a);
        const ours = (steering && !onChrome) || onWallpaper;
        if (type === T.SCROLL && onWallpaper && this._tableMovable() && this._fingerScroll(event))
            return Clutter.EVENT_STOP;
        if (type === T.SCROLL) {
            const clicks = this._wheelClicks(event);
            if (this._carry && clicks !== 0) {
                for (let i = 0; i < Math.abs(clicks); i++)
                    this._carryStep(clicks < 0);
                return Clutter.EVENT_STOP;
            }
            const sup = (event.get_state() & Clutter.ModifierType.MOD4_MASK) !== 0;
            if (clicks === 0 || !(ours || sup))
                return Clutter.EVENT_PROPAGATE;
            for (let i = 0; i < Math.abs(clicks); i++)
                this._vfStep(clicks < 0 ? 'in' : 'out');
            return Clutter.EVENT_STOP;
        }
        if (type === T.BUTTON_PRESS && ours) {
            const b = event.get_button();
            if (b === Clutter.BUTTON_SECONDARY || b === Clutter.BUTTON_MIDDLE) {
                this._vfStep('toggle');
                return Clutter.EVENT_STOP;
            }
            if (steering && b === Clutter.BUTTON_PRIMARY)
                this._carryBegin();
            const mods = event.get_state() & (Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK |
                Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.MOD4_MASK);
            if (!steering && b === Clutter.BUTTON_PRIMARY && mods === 0 && this._tableMovable()) {
                this._tableDragBegin(x, y);
                return Clutter.EVENT_STOP;
            }
            return steering ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        }
        if (type === T.BUTTON_RELEASE && this._carry && event.get_button() === Clutter.BUTTON_PRIMARY) {
            this._carryEnd();
            return Clutter.EVENT_STOP;
        }
        if (steering && (type === T.BUTTON_RELEASE) && !onChrome)
            return Clutter.EVENT_STOP;
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * The table can be grabbed and moved (driftwm's on-canvas pan-viewport):
     * not over a tiled shot (its gaps belong to the shot) nor while the mouse
     * viewfinder steers; the Overview handles its own presses.
     */
    _tableMovable() {
        const st = this._stage();
        return !this._lock && !this._pinch && !(this._steer && st === 'viewfinder') &&
            (st === 'viewfinder' || st === 'freeform' || st === 'full');
    }

    /**
     * A left press on empty table: the table follows the pointer until the
     * release. The blocker covers the windows meanwhile, so the motion keeps
     * coming to the stage (window input goes past Clutter). In the
     * viewfinder stage the frame lands on a shot on release, as after a
     * three-finger pan.
     */
    _tableDragBegin(x, y) {
        this._tableDrag = {last: [x, y]};
        this._layoutOverlay();
        this._blocker.set_cursor_type(Clutter.CursorType.GRABBING);
        this._vpan = null;
        this._mpan = null;
        this._coast = null;
    }

    _tableDragInput(event) {
        const T = Clutter.EventType, type = event.type();
        const d = this._tableDrag;
        if (type === T.MOTION) {
            const [x, y] = event.get_coords();
            const [lx, ly] = d.last;
            d.last = [x, y];
            this._mousePan(x - lx, y - ly, event.get_time());
        } else if (type === T.BUTTON_RELEASE && event.get_button() === Clutter.BUTTON_PRIMARY) {
            this._tableDragEnd(event.get_time());
        }
        return Clutter.EVENT_STOP;
    }

    _tableDragEnd(time = this._now()) {
        const d = this._tableDrag;
        if (!d)
            return;
        this._tableDrag = null;
        this._blocker.set_cursor_type(Clutter.CursorType.DEFAULT);
        this._layoutOverlay();
        this._panRelease(time);
    }

    /** The table moved by the pointer, 1:1 (the viewfinder's pan gain is for fingers). */
    _mousePan(dx, dy, time) {
        if (this._frameUp)
            this._pan(dx / this._panGain, dy / this._panGain, time);
        else
            this._pan(dx, dy, time);
    }

    /**
     * A two-finger scroll over empty table pans it (driftwm's on-canvas
     * trackpad scroll); over windows it stays the app's. Returns whether it
     * was taken.
     */
    _fingerScroll(event) {
        if (event.get_scroll_source() !== Clutter.ScrollSource.FINGER &&
            event.get_source_device()?.get_device_type() !== Clutter.InputDeviceType.TOUCHPAD_DEVICE)
            return false;
        if (event.get_scroll_direction() !== Clutter.ScrollDirection.SMOOTH)
            return true;
        const [sx, sy] = event.get_scroll_delta();
        // Clutter's smooth units are 10 px of finger travel.
        this._mousePan(-sx * 10, -sy * 10, event.get_time());
        if (event.get_scroll_finish_flags() !== Clutter.ScrollFinishFlags.NONE)
            this._panRelease(event.get_time());
        return true;
    }

    /**
     * Wheel clicks in a scroll event, negative away from the user (in); 0
     * for a touchpad's or a smooth scroll's fraction of a click (only the
     * mouse wheel steps the viewfinder; two fingers go to apps).
     */
    _wheelClicks(event) {
        const dev = event.get_source_device();
        if (dev?.get_device_type() === Clutter.InputDeviceType.TOUCHPAD_DEVICE ||
            event.get_scroll_source() === Clutter.ScrollSource.FINGER)
            return 0;
        // Each wheel click comes twice, a step and a smooth scroll; the one
        // made from the other is marked emulated (a mouse's smooth scroll is
        // its own, 1.0 a click, hi-res wheels a fraction).
        if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
            return 0;
        const D = Clutter.ScrollDirection;
        switch (event.get_scroll_direction()) {
        case D.UP: return -1;
        case D.DOWN: return 1;
        case D.SMOOTH: {
            const [, dy] = event.get_scroll_delta();
            this._wheelRest = (this._wheelRest ?? 0) + dy;
            const n = Math.trunc(this._wheelRest);
            this._wheelRest -= n;
            return n;
        }
        default: return 0;
        }
    }

    _step(dir) {
        const order = [Stage.MAP, Stage.FREEFORM, Stage.VIEWFINDER, Stage.TILED];
        const now = {tiled: 3, full: 3, viewfinder: 2, freeform: 1, overview: 0}[this._stage()];
        let i = Math.max(0, Math.min(3, now + dir));
        if (order[i] === Stage.FREEFORM && freeformZoom(this._vf, this._interactMin) === null)
            i = Math.max(0, Math.min(3, i + dir));
        this._goStage(order[i], this._screenCenter());
    }

    // ---- windows and shots -------------------------------------------------

    _windows() {
        const ws = global.workspace_manager.get_active_workspace();
        return global.get_window_actors()
            .map(a => a.meta_window)
            .filter(w => w && w.get_window_type() === Meta.WindowType.NORMAL &&
                !w.minimized && (w.located_on_workspace(ws) || w.is_on_all_workspaces()));
    }

    /**
     * Where `w` is, or is about to be: a resize lands only on the client's
     * commit, so until then the rect it was sent to stands in (moving it
     * again from its old rect would undo the resize's move).
     */
    _rectOf(w) {
        const r = w.get_frame_rect();
        const now = {x: r.x, y: r.y, w: r.width, h: r.height};
        const p = this._placed.get(w);
        if (!p)
            return now;
        if (GLib.get_monotonic_time() > p.until ||
            (now.x === p.r.x && now.y === p.r.y && now.w === p.r.w && now.h === p.r.h)) {
            this._placed.delete(w);
            return now;
        }
        return {...p.r};
    }

    /**
     * The smallest frame `w`'s client accepts: a tile smaller than that
     * would spill under its neighbour (the tiler moves split lines just
     * enough for both sides' minimums).
     */
    _minOf(w) {
        const [known, mw, mh] = w.get_min_size();
        if (!known || (mw <= 0 && mh <= 0))
            return {w: 0, h: 0};
        const f = w.get_frame_rect();
        const c = w.frame_rect_to_client_rect(f);
        return {w: Math.max(0, mw + f.width - c.width), h: Math.max(0, mh + f.height - c.height)};
    }

    /**
     * Move and resize `w` to `r` (rounded), remembered until the client
     * takes it. `glide`: the window glides there (morph.js) rather than
     * jumping; off for moves that follow the pointer or the whole table.
     */
    _place(w, r, glide = true) {
        const q = {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h)};
        if (glide)
            this._morph?.begin(w, q);
        else
            this._morph?.stop(w);
        this._placed.set(w, {r: q, until: GLib.get_monotonic_time() + PLACED_MS * 1000});
        w.move_resize_frame(false, q.x, q.y, q.w, q.h);
    }

    /** Windows at home (where they live on the table), stacking order bottom to top. */
    _table() {
        return this._windows().map((w, z) => ({w, r: this._homes.get(w) ?? this._rectOf(w), z}));
    }

    /** Windows in the picture `frame` takes (pancake-core's shot rule). */
    _shotIn(frame) {
        const table = this._table();
        return selectShot(frame, table.map(t => t.r)).map(i => table[i]);
    }

    /** The screen-sized frame where tiling `shot` moves it least, clear of the rest. */
    _frameFor(shot) {
        const saved = this._savedFrameOf(shot.map(s => s.w));
        if (saved)
            return saved;
        const wa = this._workArea();
        const strays = this._table().filter(t => !shot.some(s => s.w === t.w)).map(t => t.r);
        return leastMotionFrame(shot.map(s => s.r), shot.map(s => this._minOf(s.w)), strays,
            {w: wa.w, h: wa.h}, INSET, GAP);
    }

    /**
     * Lock `windows` as the shot: framed where tiling moves them least,
     * wherever it was aimed from, and the view flies onto it. Re-based first,
     * so the tiles are placed where they finally belong (a resize only lands
     * on the client's commit).
     */
    _lockWindows(windows, trail = [], given = null) {
        return this._quiet(() => this._lockWindowsNow(windows, trail, given));
    }

    _lockWindowsNow(windows, trail, given) {
        const pick = () => this._table().filter(t => windows.includes(t.w));
        if (pick().length === 0)
            return false;
        const preview = this._preview;
        this._releaseLock();
        this._preview = preview;
        let shot = pick();
        let frame = given ?? this._frameFor(shot) ?? this._frameCentredOn(shot);
        const {dx, dy} = this._rebase({x: frame.x + frame.w / 2, y: frame.y + frame.h / 2});
        frame = {...frame, x: frame.x + dx, y: frame.y + dy};
        this._shiftTrail(trail, dx, dy);
        shot = pick();
        let tiles = tileInView(shot.map(s => s.r), shot.map(s => this._minOf(s.w)), frame, INSET, GAP);
        // Homes already laid out as their tiling: one arrangement, nothing to
        // remember apart. Otherwise the set's last tiling comes back, as long
        // as its homes are still about where they were then.
        const twin = isTwin(shot.map(s => s.r), tiles);
        if (twin)
            tmForget(shot.map(s => s.w.get_id()));
        else
            tiles = tmRecall(shot.map(s => ({id: s.w.get_id(), r: s.r})), frame) ?? tiles;
        shot.forEach(({w, r}, i) => {
            if (!this._homes.has(w))
                this._homes.set(w, {...r});
            if (w.is_maximized())
                w.unmaximize();
            const t = tiles[i];
            this._place(w, t);
            w.raise();
        });
        const center = {x: frame.x + frame.w / 2, y: frame.y + frame.h / 2};
        this._lock = {windows: new Set(), center, frame, trail, twin, lastFocus: null};
        for (const s of shot)
            this._joinLock(s.w);
        shot[shot.length - 1].w.activate(global.get_current_time());
        this._flyTo(center, this._lockZoom());
        return true;
    }

    /** The zoom a locked shot is shown at: the tiled preview's, or full size. */
    _lockZoom() {
        return this._preview ? Math.sqrt(this._vf) : 1;
    }

    /** Lock the empty screen `frame` as a shot (new windows will fill it). */
    _lockEmpty(frame, trail = []) {
        const preview = this._preview;
        this._releaseLock();
        this._preview = preview;
        const {dx, dy} = this._rebase({x: frame.x + frame.w / 2, y: frame.y + frame.h / 2});
        frame = {...frame, x: frame.x + dx, y: frame.y + dy};
        this._shiftTrail(trail, dx, dy);
        const center = {x: frame.x + frame.w / 2, y: frame.y + frame.h / 2};
        this._lock = {windows: new Set(), center, frame, trail, twin: true, lastFocus: null};
        this._flyTo(center, this._lockZoom());
    }

    /** A trail handed to the next lock moves with the table when it is re-based. */
    _shiftTrail(trail, dx, dy) {
        for (const step of trail)
            step.frame = {...step.frame, x: step.frame.x + dx, y: step.frame.y + dy};
    }

    _frameCentredOn(shot) {
        const wa = this._workArea();
        const xs = shot.flatMap(s => [s.r.x, s.r.x + s.r.w]), ys = shot.flatMap(s => [s.r.y, s.r.y + s.r.h]);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        return {x: cx - wa.w / 2, y: cy - wa.h / 2, w: wa.w, h: wa.h};
    }

    // ---- saved frames (workspaces on the one table) -------------------------

    /** The screen-sized frame centred on `c`. */
    _frameAround(c) {
        const wa = this._workArea();
        return {x: c.x - wa.w / 2, y: c.y - wa.h / 2, w: wa.w, h: wa.h};
    }

    /**
     * Saved frames as navigation units: each with the windows of `table` it
     * takes. Swipes and landing treat one as a perfect shot and never take
     * part of one; a set that is exactly one is shot in its saved frame.
     */
    _units(table = this._table()) {
        const rects = table.map(t => t.r);
        return [...this._frames.values()].map(c => {
            const frame = this._frameAround(c);
            return {frame, set: selectShot(frame, rects)};
        }).filter(u => u.set.length > 0);
    }

    /** The saved frame that takes exactly `windows`, if any. */
    _savedFrameOf(windows) {
        const table = this._table();
        const want = table.flatMap((t, i) => windows.includes(t.w) ? [i] : []).join(',');
        const u = this._units(table).find(u => [...u.set].sort((a, b) => a - b).join(',') === want);
        return u?.frame ?? null;
    }

    /** Where the view's frame is now: the locked shot's, else the one centred in the view. */
    _currentFrameCenter() {
        return this._lock ? {...this._lock.center} : {...this._center};
    }

    /** Save the current frame as `n` (a frame keeps one number). */
    _frameSave(n) {
        const c = this._currentFrameCenter();
        for (const [m, d] of [...this._frames])
            if (m !== n && Math.hypot(d.x - c.x, d.y - c.y) < SAME_FRAME)
                this._frames.delete(m);
        this._frames.set(n, c);
        this._storeFrames();
        this._indicator?.update();
    }

    /**
     * Saved frames as stored: centres in screens from the table's grid
     * origin, which re-bases and the work area's corner move with the
     * table, so a frame comes back on the same place of the table after a
     * login (driftwm keeps them with its bookmarks).
     */
    _storeFrames() {
        const wa = this._workArea(), o = this._origin, out = {};
        for (const [n, c] of this._frames)
            out[n] = [(c.x - o.x) / wa.w, (c.y - o.y) / wa.h];
        const text = JSON.stringify(out);
        if (this._settings.get_string('saved-frames') !== text)
            this._settings.set_string('saved-frames', text);
    }

    _loadFrames() {
        let saved = {};
        try {
            saved = JSON.parse(this._settings.get_string('saved-frames') || '{}');
        } catch (e) {}
        const wa = this._workArea(), o = this._origin;
        for (const [n, v] of Object.entries(saved)) {
            const k = Number(n);
            if (FRAME_NUMBERS.includes(k) && Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))
                this._frames.set(k, {x: o.x + v[0] * wa.w, y: o.y + v[1] * wa.h});
        }
    }

    /** The saved number of the frame the view is on, or null. */
    _currentNumber() {
        if (this._stage() !== 'tiled' && this._stage() !== 'full')
            return null;
        const c = this._currentFrameCenter();
        for (const [n, d] of this._frames)
            if (Math.hypot(d.x - c.x, d.y - c.y) < SAME_FRAME)
                return n;
        return null;
    }

    /** What the top bar's minimap draws: windows at home, saved frames, the view (table coords). */
    _minimapTable() {
        const wa = this._workArea();
        const m = Main.layoutManager.primaryMonitor;
        const a = this._toTable({x: m.x, y: m.y}), b = this._toTable({x: m.x + m.width, y: m.y + m.height});
        return {
            windows: this._table().map(({w, r}) => ({w, r})),
            frames: [...this._frames].sort((p, q) => p[0] - q[0])
                .map(([n, c]) => ({n, r: {x: c.x - wa.w / 2, y: c.y - wa.h / 2, w: wa.w, h: wa.h}})),
            view: {x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y},
        };
    }

    _framesShown() {
        return {numbers: [...this._frames.keys()].sort((a, b) => a - b), current: this._currentNumber()};
    }

    /** Save the current frame under the lowest free number (or name the one it has). */
    _frameSaveNew() {
        const have = this._currentNumber();
        if (have !== null)
            return have;
        const n = FRAME_NUMBERS.find(m => !this._frames.has(m));
        if (n === undefined)
            return null;
        this._frameSave(n);
        return n;
    }

    _frameForget(n) {
        this._frames.delete(n);
        this._storeFrames();
        this._indicator?.update();
    }

    /**
     * A frame for `n`, not saved yet, made as Sway makes a workspace: the
     * empty screen nearest the current frame (this one, if it is empty and
     * nothing is being moved), leaving `moving` out of the count.
     */
    _makeFrame(n, moving = null) {
        const here = this._frameAround(this._currentFrameCenter());
        const rects = this._table().filter(t => t.w !== moving).map(t => t.r);
        const taken = [...this._frames.values()].map(c => this._frameAround(c));
        const f = nearestEmptyFrame(here, rects, taken, moving === null);
        if (!f)
            return null;
        const c = {x: f.x + f.w / 2, y: f.y + f.h / 2};
        this._frames.set(n, c);
        this._storeFrames();
        this._indicator?.update();
        return c;
    }

    /** Go to saved frame `n`: what it takes, tiled in it exactly (an empty one locks empty). */
    _frameGo(n) {
        const c = this._frames.get(n) ?? this._makeFrame(n);
        if (!c)
            return;
        this._steerOff();
        this._frameUp = false;
        this._preview = false;
        const frame = this._frameAround(c);
        const shot = this._shotIn(frame);
        if (shot.length > 0)
            this._lockWindows(shot.map(s => s.w), [], frame);
        else
            this._lockEmpty(frame);
        this._layoutOverlay();
    }

    /**
     * Sway's `move container to workspace N`: the focused window's home moves
     * into the free part of frame `n` (made in the nearest empty screen if
     * not saved yet), so going there tiles it in. The view stays; a locked
     * shot closes up behind it.
     */
    _moveToFrame(n) {
        const w = global.display.focus_window;
        if (!w || !this._windows().includes(w))
            return;
        const home = this._homes.get(w) ?? this._rectOf(w);
        const c = this._frames.get(n) ?? this._makeFrame(n, w);
        if (!c)
            return;
        const frame = this._frameAround(c);
        if (selectShot(frame, [home]).length > 0)
            return;
        const inner = {x: frame.x + INSET, y: frame.y + INSET, w: frame.w - 2 * INSET, h: frame.h - 2 * INSET};
        const others = this._table().filter(t => t.w !== w).map(t => t.r);
        const spot = freeSpot(inner, {w: home.w, h: home.h}, others, GAP);
        const dest = {...home, x: spot.x, y: spot.y};
        if (this._lock?.windows.has(w))
            this._windowLeftLock(w);
        this._homes.delete(w);
        this._place(w, dest);
    }

    // ---- one workspace -------------------------------------------------------

    /**
     * The table replaces workspaces: while Pancake is on, GNOME has one
     * workspace and every window lives on it. The settings it had are kept
     * (in Pancake's own settings, so a crash can't lose them) and put back
     * when Pancake is turned off.
     */
    _oneWorkspace() {
        const mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
        const wm = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
        if (this._settings.get_int('saved-num-workspaces') < 0) {
            this._settings.set_int('saved-num-workspaces', wm.get_int('num-workspaces'));
            this._settings.set_int('saved-dynamic-workspaces', mutter.get_boolean('dynamic-workspaces') ? 1 : 0);
        }
        const active = global.workspace_manager.get_active_workspace_index();
        for (const a of global.get_window_actors()) {
            const w = a.meta_window;
            if (w && !w.is_on_all_workspaces() && w.get_workspace()?.index() !== 0)
                w.change_workspace_by_index(0, false);
        }
        if (active !== 0)
            global.workspace_manager.get_workspace_by_index(0)?.activate(global.get_current_time());
        mutter.set_boolean('dynamic-workspaces', false);
        wm.set_int('num-workspaces', 1);
    }

    /**
     * GNOME shortcuts that Pancake replaces, off while it is on (old values
     * in `saved-tiling-keys`). Half-screen tiling (Super+Left/Right) pins a
     * window to a monitor's half: on the table that is just somewhere, and
     * Pancake tiles on zoom-in (mutter patch 0004 does the same for dragging
     * against a screen edge). Workspace switching and the overview's
     * workspace shift (Super+Alt+arrows) have one workspace to work on and
     * took Pancake's tile keys from it.
     */
    _noGnomeKeys() {
        const saved = this._settings.get_string('saved-tiling-keys');
        let old = {};
        try {
            old = saved ? JSON.parse(saved) : {};
        } catch (e) {}
        for (const [schema, name, move] of GNOME_KEYS_REPLACED) {
            const keys = gnomeKeys(schema);
            if (!keys)
                continue;
            const id = `${schema}/${name}`;
            const cur = keys.get_strv(name);
            let next = [];
            if (move) {
                // Only the clashing binding moves; one the user set elsewhere stays.
                next = cur.map(a => (accelKey(a) === accelKey(move.from) ? move.to : a))
                    .filter(a => a !== null);
                if (next.length === cur.length && next.every((a, i) => a === cur[i]))
                    continue;
            }
            // Saved before (a crash, or the old format: mutter's tiling keys by name).
            if (!(id in old) && !(schema === 'org.gnome.mutter.keybindings' && name in old))
                old[id] = cur;
            keys.set_strv(name, next);
        }
        this._settings.set_string('saved-tiling-keys', JSON.stringify(old));
    }

    _gnomeKeysBack() {
        const saved = this._settings.get_string('saved-tiling-keys');
        if (saved === '')
            return;
        let old = {};
        try {
            old = JSON.parse(saved);
        } catch (e) {}
        for (const [schema, name, move] of GNOME_KEYS_REPLACED) {
            const keys = gnomeKeys(schema);
            if (!keys)
                continue;
            const v = old[`${schema}/${name}`] ?? (schema === 'org.gnome.mutter.keybindings' ? old[name] : undefined);
            if (Array.isArray(v))
                keys.set_strv(name, v);
            else if (!move) // a moved key never moved has nothing to undo
                keys.reset(name);
        }
        this._settings.set_string('saved-tiling-keys', '');
    }

    _workspacesBack() {
        const n = this._settings.get_int('saved-num-workspaces');
        if (n < 0)
            return;
        const mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
        const wm = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
        wm.set_int('num-workspaces', n);
        mutter.set_boolean('dynamic-workspaces', this._settings.get_int('saved-dynamic-workspaces') === 1);
        this._settings.set_int('saved-num-workspaces', -1);
        this._settings.set_int('saved-dynamic-workspaces', -1);
    }

    /** `w` is in the locked shot: watched, so closing it gives its space back. */
    _joinLock(w) {
        this._lock.windows.add(w);
        w.connectObject('unmanaging', () => this._windowLeftLock(w), this);
    }

    /**
     * Going to a window, Pancake's way (driftwm's `pancake_go_to`): every
     * route that brings a window to the user (Alt+Tab, the dash, a
     * notification, an app activating itself) ends in mutter focusing it,
     * and the view then goes to the window's shot, tiled and locked, unless
     * it is in the locked shot already. A click on a window only focuses
     * it; a new window is placed by `_windowCreated`; focus handed on by a
     * close or minimize never leaves the locked shot, and with no shot it
     * never moves the view (user, 2026-12-07: closing a window must not
     * zoom into another).
     */
    _focusChanged() {
        const f = global.display.focus_window;
        if (this._lock && f && this._lock.windows.has(f))
            this._lock.lastFocus = f;
        this._brought(f);
    }

    /**
     * `f` was focused, or raised while focused (activating the focused
     * window, e.g. its dash icon after panning away, changes no focus).
     */
    _brought(f) {
        if (!f || this._navigating || Main.sessionMode.isLocked || !this._windows().includes(f))
            return;
        if (this._handingOn) {
            this._handOnFocus(f);
            return;
        }
        if (this._clickOnWindow() || this._now() - (this._opened.get(f) ?? -Infinity) < OPEN_BURST_MS)
            return;
        if (f.is_fullscreen() || (this._lock ? this._lock.windows.has(f) : this._fullyInView(f)))
            return;
        this._goTo(f);
    }

    /** Focus went to `f` because the focused window closed or was minimized. */
    _handOnFocus(f) {
        const lock = this._lock;
        if (lock ? lock.windows.has(f) : this._fullyInView(f))
            return;
        const time = global.get_current_time();
        const ws = this._windows();
        const back = lock
            ? (lock.lastFocus && ws.includes(lock.lastFocus) ? lock.lastFocus
                : ws.filter(w => lock.windows.has(w)).at(-1))
            : ws.filter(w => w !== f && this._fullyInView(w)).at(-1);
        if (back)
            back.activate(time);
        else
            global.display.unset_input_focus(time);
    }

    /**
     * Whether a button is down over a window: the focus change is that
     * click's. (Mutter hands pointer events on Wayland windows straight to
     * the client, past Clutter, so the press itself is never seen.)
     */
    _clickOnWindow() {
        const [x, y, mods] = global.get_pointer();
        const M = Clutter.ModifierType;
        if (!(mods & (M.BUTTON1_MASK | M.BUTTON2_MASK | M.BUTTON3_MASK)))
            return false;
        const a = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        return a !== null && global.window_group.contains(a);
    }

    /** Whether `w` is wholly on the screen as the view shows it now. */
    _fullyInView(w) {
        const r = this._rectOf(w), p = this._toScreen(r), m = this._monitor();
        const x1 = p.x + r.w * this._zoom, y1 = p.y + r.h * this._zoom;
        return p.x >= m.x - 1 && p.y >= m.y - 1 && x1 <= m.x + m.w + 1 && y1 <= m.y + m.h + 1;
    }

    /** Lock the shot `f` belongs to (pancake-core's `shot_of_window`) and focus it. */
    _goTo(f) {
        const table = this._table();
        const i = table.findIndex(t => t.w === f);
        if (i < 0)
            return;
        const r = table[i].r;
        const centred = this._frameAround({x: r.x + r.w / 2, y: r.y + r.h / 2});
        const shot = shotOfWindow(i, table.map(t => t.r), table.map(t => this._minOf(t.w)), centred,
            this._units(table), INSET, GAP);
        this._steerOff();
        this._quiet(() => {
            this._frameUp = false;
            this._preview = false;
            this._lockWindows(shot.map(j => table[j].w));
            f.activate(global.get_current_time());
        });
        this._layoutOverlay();
    }

    /** Run `fn` without its own focus changes and raises counting as activations. */
    _quiet(fn) {
        const was = this._navigating;
        this._navigating = true;
        try {
            return fn();
        } finally {
            this._navigating = was;
        }
    }

    /**
     * `w` was maximized (Super+Up, a title-bar double-click, the client):
     * on the table that is *solo* (driftwm's `pancake_toggle_solo`): the
     * window as a shot by itself, full screen, its home untouched; the same
     * again goes back to the shot it came from. The client is unmaximized
     * straight away, so it never keeps the state and the next maximize
     * toggles back. A window just opened is left to the opening rules.
     */
    _maximized(w) {
        if (!w.is_maximized() || this._navigating || Main.sessionMode.isLocked ||
            !this._windows().includes(w))
            return;
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (!this._windows().includes(w) || !w.is_maximized())
                return GLib.SOURCE_REMOVE;
            this._quiet(() => w.unmaximize());
            if (this._now() - (this._opened.get(w) ?? -Infinity) >= OPEN_BURST_MS)
                this._toggleSolo(w);
            return GLib.SOURCE_REMOVE;
        });
    }

    _isSolo(w) {
        const lock = this._lock;
        return lock !== null && !this._preview && lock.windows.size === 1 && lock.windows.has(w);
    }

    _toggleSolo(w) {
        if (this._isSolo(w)) {
            const from = (this._lock.soloFrom ?? []).filter(x => this._windows().includes(x));
            if (from.length > 1) {
                this._steerOff();
                this._quiet(() => {
                    this._frameUp = false;
                    this._lockWindows(from);
                    w.activate(global.get_current_time());
                });
            } else {
                this._vfStep('toggle');
            }
            this._layoutOverlay();
            return;
        }
        // The shot it came from: the locked one, or the one it would tile in.
        let from;
        if (this._lock?.windows.has(w)) {
            from = [...this._lock.windows];
        } else {
            const {table, rects, mins, units} = this._coreTable();
            const i = table.findIndex(t => t.w === w);
            const r = table[i].r;
            from = shotOfWindow(i, rects, mins, this._frameAround({x: r.x + r.w / 2, y: r.y + r.h / 2}),
                units, INSET, GAP).map(j => table[j].w);
        }
        this._steerOff();
        this._quiet(() => {
            this._frameUp = false;
            this._preview = false;
            this._lockWindows([w]);
            if (this._lock && from.length > 1)
                this._lock.soloFrom = from;
            w.activate(global.get_current_time());
        });
        this._layoutOverlay();
    }

    /** Watch `w` for closing or minimizing: mutter then hands its focus on. */
    _watchWindow(w) {
        if (!w)
            return;
        const handOn = () => {
            this._handingOn = true;
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._handingOn = false;
                return GLib.SOURCE_REMOVE;
            });
        };
        w.connectObject(
            // The outlines follow a window dragged, resized or committing late.
            'position-changed', () => this._queueRings(),
            'size-changed', () => this._queueRings(),
            'unmanaging', () => {
                this._opened.delete(w);
                handOn();
            },
            'notify::minimized', () => {
                if (!w.minimized)
                    return;
                handOn();
                this._putBack(w);
            },
            'raised', () => {
                if (w === global.display.focus_window)
                    this._brought(w);
            },
            'notify::maximized-horizontally', () => this._maximized(w),
            'notify::maximized-vertically', () => this._maximized(w),
            this._watcher);
    }

    _windowOpenedInLock(w) {
        const lock = this._lock;
        if (!lock || lock.windows.has(w) || w.get_window_type() !== Meta.WindowType.NORMAL ||
            w.get_transient_for() || !this._windows().includes(w))
            return;
        const tiles = [...lock.windows];
        const host = lock.lastFocus && lock.windows.has(lock.lastFocus)
            ? lock.lastFocus : tiles[tiles.length - 1];
        let given;
        const group = host && (lock.splitGroups ?? []).find(g => g.members.includes(host));
        if (group) {
            // Sway's splith/splitv: into the host's container.
            const {ws, tiles} = this._tiles();
            const members = group.members.filter(m => ws.includes(m));
            const after = tileOp('insert_beside', tiles, ws.indexOf(host), GAP,
                {o: group.o, group: members.map(m => ws.indexOf(m))});
            this._placeTiles(ws, after);
            given = after[after.length - 1];
            group.members.push(w);
        } else if (host) {
            const [kept, rest] = split(this._rectOf(host), GAP);
            this._place(host, kept);
            given = rest;
        } else {
            const f = lock.frame;
            given = {x: f.x + INSET, y: f.y + INSET, w: f.w - 2 * INSET, h: f.h - 2 * INSET};
        }
        this._homes.set(w, this._rectOf(w));
        if (w.is_maximized())
            w.unmaximize();
        this._place(w, given);
        this._joinLock(w);
        w.activate(global.get_current_time());
    }

    /**
     * A window in the locked shot is closing: the rest are tiled again over
     * the frame, keeping their arrangement; the last one leaves an empty shot.
     */
    /**
     * A tile was minimized: it goes back to its home on the table (where it
     * comes back when unminimized) and the shot closes up behind it.
     */
    _putBack(w) {
        const lock = this._lock;
        if (!lock || !lock.windows.has(w))
            return;
        const home = this._homes.get(w);
        this._windowLeftLock(w);
        if (home)
            this._place(w, home);
        tmForget([w.get_id()]);
    }

    _windowLeftLock(w) {
        const lock = this._lock;
        if (!lock || !lock.windows.has(w))
            return;
        w.disconnectObject(this);
        lock.windows.delete(w);
        this._homes.delete(w);
        this._placed.delete(w);
        if (lock.lastFocus === w)
            lock.lastFocus = null;
        const rest = [...lock.windows];
        if (rest.length === 0)
            return;
        const tiles = tileInView(rest.map(r => this._rectOf(r)), rest.map(r => this._minOf(r)),
            lock.frame, INSET, GAP);
        rest.forEach((r, i) => this._place(r, tiles[i]));
    }

    /**
     * Let go of the locked shot. A twin's homes become its tiles as they are
     * now (resized, swapped), so the table keeps showing the tiling; any
     * other shot's windows go home and its tiling is remembered for the next
     * time exactly this set is tiled (pancake-core's tile_memory).
     */
    _releaseLock() {
        this._preview = false;
        const lock = this._lock;
        if (!lock)
            return;
        this._lock = null;
        this._resizeModeLeave();
        for (const w of lock.windows)
            w.disconnectObject(this);
        const open = new Set(this._windows());
        const tiled = [...lock.windows].filter(w => open.has(w));
        if (!lock.twin) {
            tmRetain(this._windows().map(w => w.get_id()));
            tmRemember(lock.frame, tiled.filter(w => this._homes.has(w)).map(w => ({
                id: w.get_id(), home: this._homes.get(w), tile: this._rectOf(w),
            })));
        }
        for (const w of tiled) {
            const h = this._homes.get(w);
            if (h && !lock.twin)
                this._place(w, h);
        }
        for (const w of lock.windows)
            this._homes.delete(w);
    }

    /**
     * A window opened (driftwm's `pancake_window_opened`). Within
     * OPEN_BURST_MS of the last one (an app's several windows, a session
     * coming up) it stays where it was placed, out of the shot; over a
     * locked shot it joins it; in Freeform or the Overview it opens where
     * the view shows it and only takes focus (user, 2026-12-07); otherwise
     * (full size with no shot, the viewfinder) the view goes to its shot.
     */
    _windowCreated(w) {
        const now = this._now();
        const burst = now - (this._lastOpenAt ?? -Infinity) < OPEN_BURST_MS;
        this._lastOpenAt = now;
        this._opened.set(w, now);
        this._watchWindow(w);
        if (burst)
            return;
        const stage = this._stage();
        if (stage !== 'freeform' && stage !== 'overview' && !this._lock) {
            const id = w.connect('shown', () => {
                w.disconnect(id);
                if (w.get_window_type() === Meta.WindowType.NORMAL && !w.get_transient_for() &&
                    this._windows().includes(w))
                    this._goTo(w);
            });
            return;
        }
        if (this._lock && this._zoom >= 0.999 && !this._target) {
            const id = w.connect('shown', () => {
                w.disconnect(id);
                this._windowOpenedInLock(w);
            });
            return;
        }
        // Zoomed out, a new window opens where the view shows it (mutter
        // placed it on the monitor in real coordinates).
        if (this._zoom >= 0.999)
            return;
        const id = w.connect('shown', () => {
            w.disconnect(id);
            if (w.get_window_type() !== Meta.WindowType.NORMAL)
                return;
            const r = w.get_frame_rect();
            const p = this._toTable(this._screenCenter());
            w.move_frame(false, Math.round(p.x - r.width / 2), Math.round(p.y - r.height / 2));
        });
    }

    // ---- input -------------------------------------------------------------

    _pointer() {
        const [x, y] = global.get_pointer();
        return {x, y};
    }

    _onCaptured(event) {
        // Anything done between two taps drops the way back (driftwm's
        // interrupts_mod_tap): a button, scroll, gesture or key (not Super).
        if (this._tapBack) {
            const T = Clutter.EventType, t = event.type();
            if (t === T.BUTTON_PRESS || t === T.SCROLL || t === T.TOUCHPAD_SWIPE || t === T.TOUCHPAD_PINCH ||
                t === T.TOUCH_BEGIN || (t === T.KEY_PRESS && !this._isSuper(event.get_key_symbol())))
                this._tapBack = null;
        }
        // On the lock screen Pancake stays enabled (session-modes) so the
        // table survives a lock, but takes no input.
        const type = event.type();
        if (this._grab && (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.KEY_PRESS))
            this._endGesture();
        if (Main.sessionMode.isLocked)
            return Clutter.EVENT_PROPAGATE;
        if (type !== Clutter.EventType.TOUCHPAD_PINCH && type !== Clutter.EventType.TOUCHPAD_SWIPE) {
            if (this._mouseInput(event) === Clutter.EVENT_STOP)
                return Clutter.EVENT_STOP;
            return this._overviewInput(event);
        }
        if (Main.overview.visible || Main.modalCount > 0)
            return Clutter.EVENT_PROPAGATE;
        // Exactly three: four-finger swipes stay GNOME's (workspaces, the
        // Activities overview), which take three or more.
        if (event.get_touchpad_gesture_finger_count() !== 3)
            return Clutter.EVENT_PROPAGATE;
        const phase = event.get_gesture_phase();
        if (this._grab)
            this._armGrabTimeout();
        const [dx, dy] = event.get_gesture_motion_delta();
        const P = Clutter.TouchpadGesturePhase;
        if (type === Clutter.EventType.TOUCHPAD_PINCH) {
            if (phase === P.BEGIN)
                this._pinchBegin();
            else if (phase === P.UPDATE)
                this._pinchUpdate(event.get_gesture_pinch_scale(), dx, dy);
            else
                this._pinchEnd();
        } else {
            if (phase === P.BEGIN) {
                this._steerOff(); // the touchpad takes the frame over
                this._takeGrab();
                this._swipe = this._lock ? {x: 0, y: 0} : null;
                this._vpan = null;
                this._mpan = null;
            } else if (phase === P.UPDATE) {
                this._pan(dx, dy, event.get_time());
            } else {
                this._dropGrab();
                this._swipeEnd(phase === P.CANCEL);
                this._panRelease(event.get_time());
            }
        }
        return Clutter.EVENT_STOP;
    }

    /**
     * While Pancake owns a gesture the app under the pointer must not see it:
     * a stage grab makes mutter cancel the gesture for the client. The grab
     * is on `_catcher`, a reactive actor over the whole stage, since Clutter
     * delivers events under a grab only to what it can pick inside the
     * grabbed actor: a grab on the non-reactive overlay swallowed every
     * later event, its own end included, and froze the session (2026-12-07,
     * the first real touchpad try). Under the grab the events come in
     * through the catcher's captured-event, not the stage's. Two valves besides: any button or key
     * press ends the gesture, and so does a pause of `GRAB_TIMEOUT_MS`.
     */
    _takeGrab() {
        this._armGrabTimeout();
        if (this._grab)
            return;
        this._catcher.set_position(0, 0);
        this._catcher.set_size(global.stage.width, global.stage.height);
        this._catcher.show();
        this._grab = global.stage.grab(this._catcher);
    }

    _dropGrab() {
        if (this._grabTimeout) {
            GLib.source_remove(this._grabTimeout);
            this._grabTimeout = 0;
        }
        this._grab?.dismiss();
        this._grab = null;
        this._catcher?.hide();
    }

    _armGrabTimeout() {
        if (this._grabTimeout)
            GLib.source_remove(this._grabTimeout);
        this._grabTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, GRAB_TIMEOUT_MS, () => {
            this._grabTimeout = 0;
            this._endGesture();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Let go of whatever gesture is in progress (a pinch settles). */
    _endGesture() {
        if (this._pinch)
            this._pinchEnd();
        this._dropGrab();
        if (this._swipe)
            this._swipeEnd(true);
        if (this._vpan || this._mpan)
            this._panRelease(this._now());
    }

    _pinchBegin() {
        this._coast = null;
        this._steerOff(); // the touchpad takes the frame over
        this._takeGrab();
        this._pinch = {start: this._settleGroup(), zoom: this._zoom, into: null, set: null};
        this._target = null;
        // The frame was put here: zooming in tiles what it shows (or the shot
        // it sits on), never a nearby shot it isn't on.
        if (this._pinch.start === Stage.VIEWFINDER) {
            const {rects, mins, units} = this._coreTable();
            const shot = this._shotIn(aimedFrame(this._frameRect(), rects, mins, units, INSET, GAP));
            if (shot.length > 0) {
                const f = this._frameFor(shot) ?? this._frameCentredOn(shot);
                this._pinch.into = {x: f.x + f.w / 2, y: f.y + f.h / 2};
                this._pinch.set = shot.map(t => t.w);
            }
        }
    }

    /** The table as pancake-core takes it: rects at home, client minimums, saved frames. */
    _coreTable() {
        const table = this._table();
        return {table, rects: table.map(t => t.r), mins: table.map(t => this._minOf(t.w)), units: this._units(table)};
    }

    /** The centre of the shot a frame centred on `here` snaps to, framed as it would tile. */
    _snappedCenter(here) {
        const {rects, mins, units} = this._coreTable();
        const f = snappedFrame(this._frameAround(here), rects, mins, units, INSET, GAP);
        const shot = this._shotIn(f);
        const framed = shot.length > 0 ? this._frameFor(shot) ?? f : f;
        return {x: framed.x + framed.w / 2, y: framed.y + framed.h / 2};
    }

    _pinchUpdate(scale, dx, dy) {
        if (!this._pinch)
            this._pinchBegin();
        const z = Math.min(1, Math.max(MIN_ZOOM, this._pinch.zoom * scale));
        // Anchor: the pointer in the map, sliding to the frame's centre by
        // the viewfinder's zoom.
        const t = anchorWeight(this._zoom, rescale(ANCHOR_BLEND_FROM, this._vf), this._vf);
        const p = this._pointer(), sc = this._screenCenter();
        const a = {x: p.x + (sc.x - p.x) * t, y: p.y + (sc.y - p.y) * t};
        const was = this._zoom;
        this._center = this._centerKeeping(a, z);
        this._zoom = z;
        this._center = {x: this._center.x - dx / z, y: this._center.y - dy / z};
        // Zooming in with the frame up converges on the shot the release
        // will tile, arriving exactly at full size.
        const share = this._lock ? 0 : convergeShare(was, z, t);
        if (share > 0) {
            const to = this._pinch.into ??= this._snappedCenter(this._center);
            this._center = {
                x: this._center.x + (to.x - this._center.x) * share,
                y: this._center.y + (to.y - this._center.y) * share,
            };
        }
        if (!this._lock)
            this._frameUp = z >= mapBelow(this._vf);
        this._apply();
    }

    _pinchEnd() {
        if (!this._pinch)
            return;
        const {start, into, set} = this._pinch;
        this._pinch = null;
        this._dropGrab();
        const stage = settleStage(start, this._zoom, this._vf, this._interactMin);
        if (stage === Stage.TILED && !this._lock && set) {
            // Exactly the set the frame was left on.
            this._frameUp = false;
            if (this._lockWindows(set))
                return;
        }
        if (stage === Stage.VIEWFINDER && !this._lock) {
            // Settle onto the shot the frame snaps to.
            this._goStage(stage);
            this._flyTo(into ?? this._snappedCenter(this._center), this._vf);
            return;
        }
        this._goStage(stage);
    }

    _pan(dx, dy, time = this._now()) {
        this._coast = null;
        if (this._lock) {
            this._swipeLead(dx, dy);
            return;
        }
        if (this._frameUp) {
            this._viewfinderPan(dx, dy, time);
            return;
        }
        const z = this._zoom;
        this._center = {x: this._center.x - dx / z, y: this._center.y - dy / z};
        if (this._target)
            this._target.center = {x: this._target.center.x - dx / z, y: this._target.center.y - dy / z};
        // Sampled for the coast on release (Freeform and Overview pans drift on, as driftwm's).
        this._mpan ??= {samples: []};
        const samples = this._mpan.samples;
        samples.push({t: time, x: -dx / z, y: -dy / z});
        while (samples.length > 0 && time - samples[0].t > VELOCITY_WINDOW_MS)
            samples.shift();
        this._apply();
    }

    /** A pan let go: the viewfinder's frame lands, a free view coasts. */
    _panRelease(time) {
        const mp = this._mpan;
        this._mpan = null;
        if (this._vpan) {
            this._viewfinderRelease(time);
            return;
        }
        if (!mp || this._lock || this._frameUp)
            return;
        const v = launchVelocity(mp.samples, time, VELOCITY_WINDOW_MS);
        if (Math.hypot(v.x, v.y) >= COAST_STOP && !this._target)
            this._coastFrom(v, null);
    }

    /** Coast at `v`; `to` (a centre) is where it was aimed to stop, glided onto at the end. */
    _coastFrom(v, to) {
        this._target = null;
        this._coast = {c: new Coast(v), to};
        if (!this._timeline.is_playing()) {
            this._lastFrame = 0;
            this._timeline.start();
        }
    }

    _now() {
        return Math.round(GLib.get_monotonic_time() / 1000);
    }

    /** The viewfinder's frame on the table: one screen, centred in the view. */
    _frameRect() {
        const wa = this._workArea();
        return {x: this._center.x - wa.w / 2, y: this._center.y - wa.h / 2, w: wa.w, h: wa.h};
    }

    /**
     * A three-finger pan in the viewfinder stage: the frame moves
     * `viewfinder-pan` (setting, default 1.75) × the fingers, reshaped by the aim assist (friction
     * near a snug shot, a pull toward it; pancake-core's `assist`), and the
     * motion is sampled for the release.
     */
    _viewfinderPan(dx, dy, time) {
        this._vpan ??= {from: this._frameRect(), samples: []};
        const z = this._zoom;
        const input = {x: -dx * this._panGain / z, y: -dy * this._panGain / z};
        const frame = this._frameRect();
        const d = assist(input, this._aimOffset(frame), frame.w);
        this._target = null;
        this._center = {x: this._center.x + d.x, y: this._center.y + d.y};
        const samples = this._vpan.samples;
        samples.push({t: time, x: d.x, y: d.y});
        while (samples.length > 0 && time - samples[0].t > VELOCITY_WINDOW_MS)
            samples.shift();
        this._apply();
    }

    /** Offset from `frame` to the aim target (cached until the frame moves a little). */
    _aimOffset(frame) {
        const table = this._table();
        const c = {x: frame.x + frame.w / 2, y: frame.y + frame.h / 2};
        const a = this._aim;
        if (!a || a.n !== table.length || Math.hypot(c.x - a.at.x, c.y - a.at.y) >= REAIM * frame.w) {
            const off = shotNear(frame, table.map(t => t.r), table.map(t => this._minOf(t.w)), INSET, GAP,
                this._units(table));
            this._aim = {at: c, n: table.length, target: off && {x: c.x + off.x, y: c.y + off.y}};
        }
        const t = this._aim.target;
        return t ? {x: t.x - c.x, y: t.y - c.y} : null;
    }

    /**
     * The pan of the frame ended: fingers brought to a stop leave it where
     * it was put; otherwise it lands on the shot it was heading for, or
     * settles onto one close by, or coasts on (pancake-core's
     * `release_landing`; a pan that left a shot never lands back on it).
     */
    _viewfinderRelease(time) {
        const vp = this._vpan;
        this._vpan = null;
        if (!vp || !this._frameUp || this._lock)
            return;
        const v = launchVelocity(vp.samples, time, VELOCITY_WINDOW_MS);
        const rest = restOffset(v);
        const table = this._table();
        const frame = this._frameRect();
        const l = releaseLanding(frame, v, rest, vp.from, table.map(t => t.r),
            table.map(t => this._minOf(t.w)), INSET, GAP, this._units(table));
        if (l?.stay)
            return;
        if (l?.target) {
            // A fling heading there is re-aimed so its ordinary coast stops
            // on it; a slower release glides onto it (driftwm's touch_stages).
            const t = l.target, to = {x: t.x + t.w / 2, y: t.y + t.h / 2};
            const dx = to.x - this._center.x, dy = to.y - this._center.y, dist = Math.hypot(dx, dy);
            if (l.coast && dist > 1)
                this._coastFrom(velocityToRest({x: dx / dist, y: dy / dist}, dist), to);
            else
                this._flyTo(to, this._zoom);
        } else if (v.x !== 0 || v.y !== 0) {
            this._coastFrom(v, null);
        }
    }

    /**
     * A swipe over a locked shot: the view leads off the shot with the
     * fingers on a leash (following at `SWIPE_FOLLOW`, stiffer the further
     * it goes), no momentum.
     */
    _swipeLead(dx, dy) {
        if (!this._swipe)
            this._swipe = {x: 0, y: 0};
        this._swipe.x += dx;
        this._swipe.y += dy;
        const {x, y} = this._swipe;
        const wa = this._workArea();
        const gain = SWIPE_FOLLOW / (1 + Math.hypot(x, y) / (SWIPE_LEASH * Math.min(wa.w, wa.h)));
        this._target = null;
        this._center = {x: this._lock.center.x - x * gain, y: this._lock.center.y - y * gain};
        this._apply();
    }

    /**
     * The swipe over a locked shot ended: back along the trail when it goes
     * straight back against the last swipe, else the next shot that way or
     * the empty screen next door (pancake-core's `swipe_next`), else back
     * onto the shot.
     */
    _swipeEnd(cancelled) {
        const travel = this._swipe;
        this._swipe = null;
        const lock = this._lock;
        if (!travel || !lock)
            return;
        if (cancelled || Math.hypot(travel.x, travel.y) < SWIPE_MIN) {
            this._flyTo(lock.center, 1);
            return;
        }
        const dir = {x: -travel.x, y: -travel.y};
        const trail = [...lock.trail];
        const here = {from: [...lock.windows], frame: {...lock.frame}, dir};
        const last = trail[trail.length - 1];
        if (last && reverses(last.dir, dir)) {
            trail.pop();
            if (this._stepBack(last, trail))
                return;
            trail.length = 0;
        }
        const table = this._table();
        const current = table.flatMap((t, i) => lock.windows.has(t.w) ? [i] : []);
        const frame = current.length > 0
            ? this._frameFor(current.map(i => table[i])) ?? lock.frame : lock.frame;
        const next = swipeNext(frame, dir, table.map(t => t.r), current, INSET, GAP, this._units(table));
        const onward = [...trail, here].slice(-MAX_TRAIL);
        if (next?.shot && this._lockWindows(next.shot.map(i => table[i].w), onward))
            return;
        if (next?.empty) {
            this._lockEmpty(next.empty, onward);
            return;
        }
        this._flyTo(lock.center, 1);
    }

    /** Lock what the swipe `step` left, as far as it still exists. */
    _stepBack(step, trail) {
        if (step.from.length > 0)
            return this._lockWindows(step.from, trail);
        if (this._shotIn(step.frame).length > 0)
            return false;
        this._lockEmpty(step.frame, trail);
        return true;
    }

    // ---- the locked shot's tiles, Sway's way (driftwm's locked_tiling) ------

    /** The locked shot's windows and their tiles now, and the focused one's index (-1: none). */
    _tiles() {
        const ws = this._lock ? [...this._lock.windows].filter(w => this._windows().includes(w)) : [];
        return {ws, tiles: ws.map(w => this._rectOf(w)), focused: ws.indexOf(global.display.focus_window)};
    }

    // ---- the same keys off a tiled shot (driftwm's fallbacks) ------------------

    /** The focused table window that is not a tile (floating, or no shot), or null. */
    _focusedLoose() {
        const w = global.display.focus_window;
        return w && this._windows().includes(w) && !this._lock?.windows.has(w) ? w : null;
    }

    /**
     * driftwm's focus-nearest: the window nearest the focused one (or the
     * view centre) within 45° of `side`, judged at home; activating it goes
     * to its shot as any activation does.
     */
    _focusNearest(side) {
        const f = this._focusedLoose();
        const fr = f ? this._rectOf(f) : null;
        const o = fr ? {x: fr.x + fr.w / 2, y: fr.y + fr.h / 2} : this._currentFrameCenter();
        const dir = {left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1]}[side];
        let best = null, bestCost = Infinity;
        for (const {w, r} of this._table()) {
            if (w === f)
                continue;
            // The point of its rect nearest the origin, so a big neighbour counts from its edge.
            const px = Math.max(r.x, Math.min(o.x, r.x + r.w)), py = Math.max(r.y, Math.min(o.y, r.y + r.h));
            let vx = px - o.x, vy = py - o.y;
            if (vx === 0 && vy === 0)
                [vx, vy] = [r.x + r.w / 2 - o.x, r.y + r.h / 2 - o.y];
            const d = Math.hypot(vx, vy);
            const along = vx * dir[0] + vy * dir[1];
            if (d === 0 || along <= 0 || along / d < Math.SQRT1_2)
                continue;
            const cost = d * (2 - along / d);
            if (cost < bestCost)
                [best, bestCost] = [w, cost];
        }
        best?.activate(global.get_current_time());
    }

    /**
     * driftwm's move-to-snap: the focused loose window moves `side`-wards to
     * the nearest stop past where it is: a neighbour's edge (aligned, or a gap
     * off it) for neighbours level with it, or a screen cell's inset edge;
     * with none within a screen, a nudge of a tenth of a screen.
     */
    _moveToSnap(side) {
        const w = this._focusedLoose();
        if (!w)
            return;
        const r = this._rectOf(w), wa = this._workArea(), o = this._origin;
        const horizontal = side === 'left' || side === 'right';
        const forward = side === 'right' || side === 'down';
        const [pos, ext, cross, crossExt, T] = horizontal
            ? ['x', 'w', 'y', 'h', wa.w] : ['y', 'h', 'x', 'w', wa.h];
        const from = r[pos];
        const stops = [];
        for (const {w: n, r: q} of this._table()) {
            if (n === w)
                continue;
            // Level with it on the other axis (within a quarter screen), as drag snapping takes neighbours.
            const reach = (horizontal ? wa.h : wa.w) / 4;
            if (q[cross] > r[cross] + r[crossExt] + reach || q[cross] + q[crossExt] < r[cross] - reach)
                continue;
            stops.push(q[pos], q[pos] + q[ext] - r[ext],                // aligned edges
                q[pos] + q[ext] + GAP, q[pos] - GAP - r[ext]);          // abutting, a gap off
        }
        // Screen cells (from the grid origin), inset as the tiler does.
        const base = o[pos];
        const k = Math.floor((from - base) / T);
        for (let i = k - 1; i <= k + 2; i++) {
            stops.push(base + i * T + INSET, base + (i + 1) * T - INSET - r[ext]);
        }
        const ahead = stops.filter(v => (forward ? v > from + 0.5 : v < from - 0.5) && Math.abs(v - from) <= T);
        let to;
        if (ahead.length > 0)
            to = forward ? Math.min(...ahead) : Math.max(...ahead);
        else
            to = from + (forward ? 1 : -1) * T / 10;
        this._place(w, {...r, [pos]: Math.round(to)});
    }

    /** driftwm's grow-window / shrink-window: a resize step on the right or bottom edge. */
    _stepResize(grow, o) {
        const w = this._focusedLoose();
        if (!w)
            return;
        const r = this._rectOf(w), min = this._minOf(w);
        const step = (grow ? 1 : -1) * RESIZE_STEP;
        const n = o === 'h' ? {...r, w: Math.max(min.w, 50, r.w + step)} : {...r, h: Math.max(min.h, 50, r.h + step)};
        if (n.w !== r.w || n.h !== r.h)
            this._place(w, n);
    }

    _placeTiles(ws, tiles, except = null, glide = true) {
        ws.forEach((w, i) => {
            if (w !== except && tiles[i])
                this._place(w, tiles[i], glide);
        });
    }

    _tileFocus(side) {
        const {ws, tiles, focused} = this._tiles();
        if (focused < 0) {
            this._focusNearest(side);
            return;
        }
        const to = tileOp('neighbor', tiles, focused, GAP, {side});
        if (to !== null)
            ws[to].activate(global.get_current_time());
    }

    _tileSwap(side) {
        const {ws, tiles, focused} = this._tiles();
        if (focused < 0) {
            this._moveToSnap(side);
            return;
        }
        const to = tileOp('neighbor', tiles, focused, GAP, {side});
        if (to === null)
            return;
        this._place(ws[focused], tiles[to]);
        this._place(ws[to], tiles[focused]);
    }

    /** Sway's resize grow|shrink width|height (`o`: h = width, v = height). */
    _tileResize(grow, o) {
        const {ws, tiles, focused} = this._tiles();
        if (focused < 0) {
            this._stepResize(grow, o);
            return;
        }
        const after = tileOp('resize_by', tiles, focused, GAP, {o, grow});
        if (after)
            this._placeTiles(ws, after);
    }

    /**
     * Sway's resize mode (driftwm's `tile-resize-mode`): while on, bare
     * h/j/k/l or the arrows resize the focused tile (left/h = narrower,
     * right/l = wider, up/k = shorter, down/j = taller), Return or Escape
     * leaves; the top bar shows "Resize". The keys are taken as global
     * accelerators, not a grab, so the pointer keeps working. Only over a
     * tiled shot; letting go of the shot leaves the mode.
     */
    _resizeModeToggle() {
        if (this._resizeMode)
            this._resizeModeLeave();
        else
            this._resizeModeEnter();
    }

    _resizeModeEnter() {
        if (this._resizeMode || !this._lock)
            return;
        const keys = [
            ['h', () => this._tileResize(false, 'h')], ['Left', () => this._tileResize(false, 'h')],
            ['l', () => this._tileResize(true, 'h')], ['Right', () => this._tileResize(true, 'h')],
            ['k', () => this._tileResize(false, 'v')], ['Up', () => this._tileResize(false, 'v')],
            ['j', () => this._tileResize(true, 'v')], ['Down', () => this._tileResize(true, 'v')],
            ['Return', () => this._resizeModeLeave()], ['KP_Enter', () => this._resizeModeLeave()],
            ['Escape', () => this._resizeModeLeave()],
        ];
        const actions = new Map();
        for (const [accel, fn] of keys) {
            const action = global.display.grab_accelerator(accel, Meta.KeyBindingFlags.NONE);
            if (action === Meta.KeyBindingAction.NONE)
                continue;
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action), Shell.ActionMode.NORMAL);
            actions.set(action, fn);
        }
        this._resizeMode = {actions};
        global.display.connectObject('accelerator-activated', (_d, action) => {
            const fn = this._resizeMode?.actions.get(action);
            if (!fn)
                return;
            if (!this._lock)
                this._resizeModeLeave();
            else
                fn();
        }, this._resizeMode);
        this._indicator?.update();
    }

    _resizeModeLeave() {
        const mode = this._resizeMode;
        if (!mode)
            return;
        this._resizeMode = null;
        global.display.disconnectObject(mode);
        for (const action of mode.actions.keys()) {
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action), Shell.ActionMode.NONE);
            global.display.ungrab_accelerator(action);
        }
        this._indicator?.update();
    }

    /**
     * Sway's fullscreen toggle on the focused window. A tile made fullscreen
     * covers the screen and goes back to its tile after.
     */
    _tileFullscreen() {
        const w = global.display.focus_window;
        if (!w || !this._windows().includes(w))
            return;
        if (w.is_fullscreen())
            w.unmake_fullscreen();
        else
            w.make_fullscreen();
    }

    /** Sway's splith / splitv: the next window opened goes beside / below the focused tile. */
    _tileSplit(o) {
        const {ws, focused} = this._tiles();
        if (focused < 0)
            return;
        this._lock.splitGroups = (this._lock.splitGroups ?? []).filter(g => !g.members.includes(ws[focused]));
        this._lock.splitGroups.push({o, members: [ws[focused]]});
    }

    _tileToggleSplit() {
        const {ws, tiles, focused} = this._tiles();
        if (focused < 0)
            return;
        const after = tileOp('toggle_split', tiles, focused, GAP);
        if (after)
            this._placeTiles(ws, after);
    }

    /**
     * Sway's floating toggle: the focused tile floats out, centred over its
     * tile at its home size, the shot closing up; a window floating over the
     * shot is tiled in, as one opened there.
     */
    _tileFloat() {
        const w = global.display.focus_window;
        const lock = this._lock;
        if (!w || !lock || !this._windows().includes(w))
            return;
        if (lock.windows.has(w)) {
            const tile = this._rectOf(w), home = this._homes.get(w) ?? tile;
            this._windowLeftLock(w);
            this._place(w, {x: tile.x + (tile.w - home.w) / 2, y: tile.y + (tile.h - home.h) / 2, w: home.w, h: home.h});
            this._quiet(() => w.raise());
        } else {
            this._windowOpenedInLock(w);
        }
    }

    /** Sway's focus mode_toggle: tiles ↔ the topmost window floating over them. */
    _tileFocusToggle() {
        const lock = this._lock;
        if (!lock)
            return;
        const f = global.display.focus_window;
        const ws = this._windows();
        let to;
        if (f && lock.windows.has(f)) {
            const fr = lock.frame;
            to = ws.filter(w => !lock.windows.has(w)).filter(w => {
                const r = this._rectOf(w);
                return r.x < fr.x + fr.w && r.x + r.w > fr.x && r.y < fr.y + fr.h && r.y + r.h > fr.y;
            }).at(-1);
        } else {
            to = lock.lastFocus && lock.windows.has(lock.lastFocus) ? lock.lastFocus
                : ws.find(w => lock.windows.has(w));
        }
        to?.activate(global.get_current_time());
    }

    /**
     * Mutter starts moving or resizing `w`. A tile resized by its border
     * moves its split lines instead (driftwm's tile drags: user,
     * 2026-12-07, tiles must not break off their tiling); a tile dragged by
     * its title bar stays in its tile, as in a tiling window manager (user,
     * 2026-12-09), and dropping it on another tile swaps the two.
     */
    _grabOpBegan(w, op) {
        this._liveSnap = null;
        if ((op & ~0xff00) === Meta.GrabOp.MOVING && this._stage() === 'viewfinder' &&
            this._windows().includes(w)) {
            // Frame snapping: the frame's marks while the window is carried.
            this._zoneDrag = {w, target: null};
            w.connectObject('position-changed', () => this._zoneMotion(), this._zoneDrag);
            this._zoneMotion();
            return;
        }
        const lock = this._lock;
        if (w && (op & ~0xff00) === Meta.GrabOp.MOVING && w.get_window_type() === Meta.WindowType.NORMAL &&
            this._windows().includes(w) && !lock?.windows.has(w))
            this._liveSnap = {w, snap: this._dragSnapFor(w)};
        if (!w || !lock || !lock.windows.has(w))
            return;
        const dirs = op & 0xF000;
        if (dirs === 0) {
            if ((op & ~0xff00) === Meta.GrabOp.MOVING)
                this._tileMoveBegan(w);
            return;
        }
        const {ws, tiles} = this._tiles();
        this._tileDrag = {w, ws, tiles, index: ws.indexOf(w), start: tiles[ws.indexOf(w)], dirs};
        w.connectObject('size-changed', () => this._tileDragTo(false), this._tileDrag);
    }

    /**
     * A tile is dragged by its title bar (or Super+drag, or the keyboard
     * move): it is held in its tile (`_dragSnap` puts each drag step back;
     * without mutter patch 0005, `position-changed` does), and the tile
     * under the pointer is previewed as the drop target.
     */
    _tileMoveBegan(w) {
        const r = w.get_frame_rect();
        this._tileMove = {w, pin: {x: r.x, y: r.y, w: r.width, h: r.height}, target: null};
        w.connectObject('position-changed', () => {
            const d = this._tileMove, f = w.get_frame_rect();
            if (d?.w !== w)
                return;
            if (f.x !== d.pin.x || f.y !== d.pin.y)
                w.move_frame(true, d.pin.x, d.pin.y);
            this._tileMoveMotion();
        }, this._tileMove);
        this._tileMoveMotion();
    }

    /** The tile under the pointer during a tile move (not the moved one), or null. */
    _tileMoveMotion() {
        const d = this._tileMove;
        if (!d)
            return;
        const p = this._toTable(this._pointer());
        const {ws, tiles} = this._tiles();
        const i = tiles.findIndex((t, k) => ws[k] !== d.w &&
            p.x >= t.x && p.x < t.x + t.w && p.y >= t.y && p.y < t.y + t.h);
        const target = i < 0 ? null : ws[i];
        if (target !== d.target) {
            d.target = target;
            this._layoutOverlay();
        }
    }

    /** A tile move ended: dropped on another tile, the two swap places. */
    _tileMoveEnded(w) {
        const d = this._tileMove;
        w.disconnectObject(d);
        this._tileMove = null;
        this._layoutOverlay();
        const lock = this._lock;
        if (!lock?.windows.has(w))
            return;
        const {ws, tiles} = this._tiles();
        const a = ws.indexOf(w), b = d.target ? ws.indexOf(d.target) : -1;
        if (a < 0)
            return;
        if (b < 0) {
            this._place(w, tiles[a]);
            return;
        }
        this._place(ws[a], tiles[b]);
        this._place(ws[b], tiles[a]);
        ws[a].activate(global.get_current_time());
    }

    /** The dragged tile's border moved: its split lines follow, as far as the tiles' minimum allows. */
    _tileDragTo(done) {
        const d = this._tileDrag;
        if (!d || !this._lock?.windows.has(d.w))
            return;
        const r = d.w.get_frame_rect(), s = d.start;
        let tiles = d.tiles;
        for (const [bit, side, amount] of [
            [0x2000, 'right', r.x + r.width - (s.x + s.w)],
            [0x1000, 'left', s.x - r.x],
            [0x4000, 'down', r.y + r.height - (s.y + s.h)],
            [0x8000, 'up', s.y - r.y],
        ]) {
            if (d.dirs & bit)
                tiles = tileOp('resize_toward_clamped', tiles, d.index, GAP, {side, amount}) ?? tiles;
        }
        this._placeTiles(d.ws, tiles, done ? null : d.w, false);
    }

    /**
     * A window is dragged with the frame up: the mark near the pointer
     * (pancake-core's `frame_zones`: corners = quarters, edges = halves, the
     * centre = full; beyond an edge = the whole screen next door) lights up
     * and its zone is previewed.
     */
    _zoneMotion() {
        const d = this._zoneDrag;
        if (!d)
            return;
        d.target = frameTarget(this._toTable(this._pointer()), this._frameRect(), INSET, GAP);
        this._layoutOverlay();
    }

    /** A move or resize of a window by mutter (its title bar, edges, Super+drag) ended. */
    _grabOpEnded(w, op) {
        const live = this._liveSnap?.w === w;
        this._liveSnap = null;
        if (this._zoneDrag?.w === w) {
            const d = this._zoneDrag;
            w.disconnectObject(d);
            this._zoneDrag = null;
            this._layoutOverlay();
            if (d.target) {
                // Dropped on a mark: that zone of the frame (or the screen next
                // to it), the window's own size from now on.
                const r = d.target.rect, min = this._minOf(w);
                this._place(w, {...r, w: Math.max(r.w, min.w), h: Math.max(r.h, min.h)});
                return;
            }
        }
        if (this._tileMove?.w === w) {
            this._tileMoveEnded(w);
            return;
        }
        if (this._tileDrag?.w === w) {
            this._tileDragTo(true);
            w.disconnectObject(this._tileDrag);
            this._tileDrag = null;
            return;
        }
        if (!w || w.get_window_type() !== Meta.WindowType.NORMAL || !this._windows().includes(w))
            return;
        // A window grab op: the base with flag and direction bits (0xff00).
        if ((op & ~0xff00) !== Meta.GrabOp.MOVING)
            return;
        // Snapped while dragged, it lands where it was shown.
        if (!live)
            this._snapDown(w, op & 0xF000);
    }

    /** Live snapping for a drag of `w` among the other windows on the table. */
    _dragSnapFor(w, exclude = [w]) {
        const wa = this._workArea();
        const others = this._windows().filter(o => !exclude.includes(o) && !o.minimized).map(o => this._rectOf(o));
        const presets = ext => (ext === 'w' ? [1 / 3, 1 / 2, 2 / 3, 1] : [1 / 2, 1])
            .map(f => Math.round(f * ((ext === 'w' ? wa.w : wa.h) - 2 * INSET + GAP) - GAP));
        return new DragSnap({others, gap: GAP, inset: INSET, origin: this._origin, cell: {w: wa.w, h: wa.h},
            presets, zoom: this._zoom, mode: this._settings.get_string('drag-snapping')});
    }

    /** mutter asks where a drag step lands (patch 0005's `drag-snap`). */
    _dragSnap(w, rect, op) {
        const m = this._tileMove;
        if (m?.w === w) {
            // A tile stays in its tile; the pointer only picks a drop target.
            global.display.snap_drag_to(m.pin.x, m.pin.y, m.pin.w, m.pin.h);
            this._tileMoveMotion();
            return;
        }
        const d = this._liveSnap;
        if (!d || d.w !== w || this._zoneDrag || this._tileDrag)
            return;
        const r = {x: rect.x, y: rect.y, w: rect.width, h: rect.height};
        const dirs = op & 0xF000;
        const n = dirs ? d.snap.resize(r, dirs) : {...r, ...d.snap.move(r)};
        if (n.x !== r.x || n.y !== r.y || n.w !== r.w || n.h !== r.h)
            global.display.snap_drag_to(n.x, n.y, n.w, n.h);
    }

    /**
     * Gentle snapping as `w` is put down on the table (pancake-core's
     * tabletop): moved, an edge within reach snaps to a neighbour's edge
     * (aligned, or a gap apart) or to a screen cell's; resized (`dirs`: the
     * edges dragged), the size snaps to ⅓ ½ ⅔ 1 of a screen across or ½ 1
     * down, the tiler's own splits, so snapped windows tile snugly. Never
     * inside a locked shot (its tiles are the tiler's).
     */
    _snapDown(w, dirs = 0) {
        if (this._lock?.windows.has(w))
            return;
        const wa = this._workArea();
        const r = this._rectOf(w);
        const threshold = Math.max(12 / this._zoom, 0.02 * wa.w);
        const D = {W: 0x1000, E: 0x2000, S: 0x4000, N: 0x8000};
        if (dirs) {
            const n = {...r};
            if (dirs & (D.W | D.E)) {
                const p = nearestPreset(r.w, 'w', wa.w, INSET, GAP, threshold);
                if (p !== null) {
                    n.w = p;
                    if (dirs & D.W)
                        n.x = r.x + r.w - p;
                }
            }
            if (dirs & (D.N | D.S)) {
                const p = nearestPreset(r.h, 'h', wa.h, INSET, GAP, threshold);
                if (p !== null) {
                    n.h = p;
                    if (dirs & D.N)
                        n.y = r.y + r.h - p;
                }
            }
            if (n.x !== r.x || n.y !== r.y || n.w !== r.w || n.h !== r.h)
                this._place(w, n);
            return;
        }
        // In grid coordinates, so screen cells stay put across re-bases.
        const o = this._origin;
        const g = q => ({...q, x: q.x - o.x, y: q.y - o.y});
        const others = this._table().filter(t => t.w !== w).map(t => g(t.r));
        const d = snapMove(g(r), others, {w: wa.w, h: wa.h}, INSET, GAP, threshold);
        if (d.x !== 0 || d.y !== 0)
            this._place(w, {...r, x: r.x + d.x, y: r.y + d.y});
    }

    // ---- Overview selection (driftwm's map_select) -------------------------

    /**
     * A Shift press (or a plain one on a selected window) in the Overview.
     * A drag from empty table draws a band and adds what it holds (at least
     * half inside); a drag on a window moves the selection, or, for a window
     * not in it, the window and those snapped flush to it, put down snapped
     * as one. A click toggles a window (Shift) or clears the selection
     * (plain on a selected window, Shift on empty table).
     */
    _selectInput(type, x, y) {
        const T = Clutter.EventType, pr = this._press;
        if (type === T.MOTION) {
            if (!pr.dragging && Math.hypot(x - pr.x, y - pr.y) >= DRAG_START) {
                pr.dragging = true;
                if (pr.w)
                    pr.moving = this._selectMovingSet(pr.w);
            }
            if (!pr.dragging)
                return Clutter.EVENT_STOP;
            if (pr.w) {
                const dx = (x - pr.x) / this._zoom, dy = (y - pr.y) / this._zoom;
                for (const {w, r} of pr.moving)
                    w.move_frame(false, Math.round(r.x + dx), Math.round(r.y + dy));
            } else {
                pr.band = {a: this._toTable({x: pr.x, y: pr.y}), b: this._toTable({x, y})};
            }
            this._layoutOverlay();
            return Clutter.EVENT_STOP;
        }
        if (type !== T.BUTTON_RELEASE)
            return Clutter.EVENT_STOP;
        this._press = null;
        if (pr.dragging && pr.w) {
            this._selectMoveEnd(pr.moving.map(m => m.w));
        } else if (pr.dragging) {
            const ws = this._windows();
            if (pr.band) {
                for (const i of inBand(ws.map(w => this._rectOf(w)), pr.band.a, pr.band.b))
                    this._selected.add(ws[i]);
            }
        } else if (pr.w && !pr.plain) {
            if (!this._selected.delete(pr.w))
                this._selected.add(pr.w);
        } else {
            this._selected.clear();
        }
        this._layoutOverlay();
        return Clutter.EVENT_STOP;
    }

    /** The windows a drag on `w` moves, bottom of the stack first: the selection, or `w`'s flush set. */
    _selectMovingSet(w) {
        const ws = this._windows();
        let set;
        if (this._selected.has(w)) {
            set = ws.filter(x => this._selected.has(x));
        } else {
            const rects = ws.map(x => this._rectOf(x));
            set = flushCluster(rects, ws.indexOf(w), GAP).map(i => ws[i]);
        }
        this._quiet(() => set.forEach(x => x.raise()));
        return set.map(x => ({w: x, r: this._rectOf(x)}));
    }

    /** The moved set is put down: its bounding box snaps (`snap_move`), all of it by the same step. */
    _selectMoveEnd(moving) {
        moving = moving.filter(w => this._windows().includes(w));
        const box = rectBounds(moving.map(w => this._rectOf(w)));
        if (!box)
            return;
        const wa = this._workArea(), o = this._origin;
        const g = q => ({...q, x: q.x - o.x, y: q.y - o.y});
        const others = this._table().filter(t => !moving.includes(t.w)).map(t => g(t.r));
        const threshold = Math.max(12 / this._zoom, 0.02 * wa.w);
        const d = snapMove(g(box), others, {w: wa.w, h: wa.h}, INSET, GAP, threshold);
        if (d.x !== 0 || d.y !== 0) {
            for (const w of moving) {
                const r = this._rectOf(w);
                this._place(w, {...r, x: r.x + d.x, y: r.y + d.y});
            }
        }
    }

    _selectClear() {
        this._selected.clear();
        this._layoutOverlay();
    }

    /** The window under screen (x, y) in the Overview, topmost first. */
    _windowAt(x, y) {
        const p = this._toTable({x, y});
        return this._windows().reverse().find(win => {
            const r = this._rectOf(win);
            return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
        }) ?? null;
    }

    /**
     * Overview input: windows take none. A drag moves the window under the
     * pointer, or resizes it within OVERVIEW_GRIP screen px of an edge or
     * corner (pancake-core's `grip_edges`; the cursor shows it on hover);
     * put down, it snaps (`_snapDown`). A click frames the window's shot.
     */
    _overviewInput(event) {
        if (this._stage() !== 'overview' || Main.overview.visible || Main.modalCount > 0)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type();
        const [x, y] = event.get_coords();
        const T = Clutter.EventType;
        if (type === T.MOTION && !this._press) {
            const w = this._inChrome(x, y) ? null : this._windowAt(x, y);
            const edges = w ? gripEdges(this._rectOf(w), this._toTable({x, y}), this._zoom) : 0;
            this._blocker.set_cursor_type(EDGE_CURSORS[edges] ?? Clutter.CursorType.DEFAULT);
            return Clutter.EVENT_PROPAGATE;
        }
        if (type === T.BUTTON_PRESS && event.get_button() === Clutter.BUTTON_PRIMARY) {
            if (this._inChrome(x, y))
                return Clutter.EVENT_PROPAGATE;
            const mods = event.get_state();
            const shift = (mods & Clutter.ModifierType.SHIFT_MASK) !== 0;
            const other = (mods & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK |
                Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK)) !== 0;
            const w = this._windowAt(x, y);
            const r = w ? this._rectOf(w) : null;
            const edges = w && !shift ? gripEdges(r, this._toTable({x, y}), this._zoom) : 0;
            // Selection (driftwm's map_select): Shift + press, or a plain
            // press on a selected window (not on its resize edges).
            if (!other && edges === 0 && (shift ? true : w && this._selected.has(w))) {
                this._press = {select: true, w, plain: !shift, x, y, dragging: false};
                return Clutter.EVENT_STOP;
            }
            if (this._selected.size > 0 && edges === 0) // a plain press off the selection clears it
                this._selectClear();
            if (!w) {
                // Empty table: a drag pans (driftwm's on-canvas pan-viewport).
                if (other)
                    return Clutter.EVENT_PROPAGATE;
                this._press = {pan: true, x, y, last: [x, y]};
                return Clutter.EVENT_STOP;
            }
            this._press = {w, x, y, r, edges, dragging: false};
            this._quiet(() => w.raise());
            return Clutter.EVENT_STOP;
        }
        if (!this._press)
            return Clutter.EVENT_PROPAGATE;
        if (this._press.select)
            return this._selectInput(type, x, y);
        if (this._press.pan) {
            if (type === T.MOTION) {
                const [lx, ly] = this._press.last;
                this._press.last = [x, y];
                this._pan(x - lx, y - ly);
            } else if (type === T.BUTTON_RELEASE) {
                this._press = null;
            }
            return Clutter.EVENT_STOP;
        }
        if (type === T.MOTION) {
            const pr = this._press;
            if (!pr.dragging && Math.hypot(x - pr.x, y - pr.y) >= DRAG_START)
                pr.dragging = true;
            if (pr.dragging) {
                const dx = (x - pr.x) / this._zoom, dy = (y - pr.y) / this._zoom;
                pr.snap ??= this._dragSnapFor(pr.w);
                if (pr.edges === 0) {
                    const p = pr.snap.move({...pr.r, x: pr.r.x + dx, y: pr.r.y + dy});
                    pr.w.move_frame(false, p.x, p.y);
                } else {
                    const min = this._minOf(pr.w), e = pr.edges, r = pr.r;
                    const mw = Math.max(min.w, 50), mh = Math.max(min.h, 50);
                    let {x: x0, y: y0} = r, x1 = r.x + r.w, y1 = r.y + r.h;
                    if (e & 1) x0 = Math.min(r.x + dx, x1 - mw);
                    if (e & 2) x1 = Math.max(r.x + r.w + dx, x0 + mw);
                    if (e & 4) y0 = Math.min(r.y + dy, y1 - mh);
                    if (e & 8) y1 = Math.max(r.y + r.h + dy, y0 + mh);
                    // Mutter's direction bits: W, E, S, N.
                    const dirs = (e & 1 ? 0x1000 : 0) | (e & 2 ? 0x2000 : 0) | (e & 8 ? 0x4000 : 0) | (e & 4 ? 0x8000 : 0);
                    const n = pr.snap.resize({x: x0, y: y0, w: x1 - x0, h: y1 - y0}, dirs);
                    this._place(pr.w, {...n, w: Math.max(n.w, mw), h: Math.max(n.h, mh)}, false);
                }
            }
            return Clutter.EVENT_STOP;
        }
        if (type === T.BUTTON_RELEASE) {
            const pr = this._press;
            this._press = null;
            if (pr.dragging) {
                // Snapped live while dragged: it stays where it was shown.
            } else {
                const r = this._rectOf(pr.w);
                this._frameUp = true;
                this._flyTo({x: r.x + r.w / 2, y: r.y + r.h / 2}, this._vf);
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_STOP;
    }

    _inChrome(x, y) {
        const panel = Main.panel;
        const [px, py] = panel.get_transformed_position();
        const [pw, ph] = panel.get_transformed_size();
        if (x >= px && x < px + pw && y >= py && y < py + ph)
            return true;
        const d = this._dock?.rect();
        return !!d && x >= d.x && x < d.x + d.w && y >= d.y && y < d.y + d.h;
    }

    // ---- overlay -----------------------------------------------------------

    _buildOverlay() {
        this._overlay = new Clutter.Actor({reactive: false});
        // Swallows input to windows in the Overview (handled in the capture).
        this._blocker = new St.Widget({reactive: true, visible: false});
        const ui = Main.layoutManager.uiGroup;
        ui.insert_child_above(this._blocker, global.window_group);
        ui.insert_child_above(this._overlay, this._blocker);
        // Holds the stage grab during a gesture (see `_takeGrab`). Under a
        // grab Clutter starts events at the grabbed actor, so the stage's
        // own captured-event never fires: the catcher hands them on.
        this._catcher = new Clutter.Actor({reactive: true, visible: false});
        this._catcher.connect('captured-event', (_a, e) => this._onCaptured(e));
        ui.add_child(this._catcher);
        const box = style => new St.Widget({style});
        this._wash = box('background-color: black;');
        this._dims = [0, 1, 2, 3].map(() => box(`background-color: rgba(0,0,0,${DIM});`));
        this._outline = box('border: 1px solid rgba(255,255,255,0.35);');
        // Rings round the windows the frame takes (see rings.js); under the
        // dimming, over every window (a ringed window's outline shows whole).
        this._rings = new St.DrawingArea();
        this._ringShapes = null;
        this._ringKey = '';
        this._rings.connect('repaint', a => this._paintRings(a));
        this._overlay.add_child(this._rings);
        this._arms = [...Array(8)].map(() => box('background-color: white; border-radius: 1px;'));
        // Frame snapping: a dot on each mark, the hot one in the accent, and
        // the zone it gives, tinted (shown only while a window is dragged).
        const accent = `rgba(${ACCENT.map(c => Math.round(c * 255)).join(',')}`;
        this._zonePreview = box(`background-color: ${accent},0.18); border: 2px solid ${accent},0.9); border-radius: 12px;`);
        this._marks = [...Array(9)].map(() => box('background-color: rgba(255,255,255,0.75); border-radius: 5px;'));
        this._hotMark = box(`background-color: ${accent},1); border-radius: 7px; border: 2px solid white;`);
        // The Overview selection band: see-through tint, accent edge.
        this._band = box(`background-color: ${accent},0.12); border: 1px solid ${accent},0.9); border-radius: 4px;`);
        for (const a of [this._wash, ...this._dims, this._outline, ...this._arms, this._zonePreview, ...this._marks,
            this._hotMark, this._band])
            this._overlay.add_child(a);
    }

    _layoutOverlay() {
        if (!this._overlay)
            return;
        this._indicator?.update();
        // GNOME's Dash as the dock, from the viewfinder outwards.
        this._dock?.show(['viewfinder', 'freeform', 'overview'].includes(this._stage()));
        const m = this._monitor(), wa = this._workArea();
        this._overlay.set_position(0, 0);
        this._overlay.set_size(global.stage.width, global.stage.height);
        this._blocker.set_position(m.x, m.y);
        this._blocker.set_size(m.w, m.h);
        // The blocker takes the pointer from the windows in the Overview and
        // while the mouse steers the frame, and while the table is dragged.
        this._blocker.visible = this._stage() === 'overview' || (this._steer !== null && this._stage() === 'viewfinder') ||
            !!this._tableDrag;
        if (!this._blocker.visible)
            this._showCursor(true);
        this._fadeLeftOut();

        // Overview wash, easing in just past interact-min.
        const x = Math.log(this._interactMin / this._zoom) / Math.log(1 / OVERVIEW_WASH_SPAN);
        this._wash.set_position(m.x, m.y);
        this._wash.set_size(m.w, m.h);
        this._wash.opacity = Math.round(255 * OVERVIEW_WASH * smoothstep(x));

        // The frame: one screen (the work area) on the table, centred.
        const preview = Math.sqrt(this._vf);
        const alpha = this._frameUp || this._preview ? smoothstep((1 - this._zoom) / (1 - preview)) : 0;
        const show = alpha > 0.01;
        for (const a of [...this._dims, this._outline, ...this._arms, this._rings]) {
            a.visible = show;
            a.opacity = Math.round(255 * alpha);
        }
        this._layoutZones(show);
        if (!show) {
            this._layoutSelection();
            return;
        }
        this._band.visible = false;
        this._layoutRings();
        const sc = this._screenCenter();
        const fw = Math.round(wa.w * this._zoom), fh = Math.round(wa.h * this._zoom);
        const fx = Math.round(sc.x - fw / 2), fy = Math.round(sc.y - fh / 2);
        const [W, H] = [global.stage.width, global.stage.height];
        const rects = [
            [0, 0, W, fy], [0, fy + fh, W, H - fy - fh],
            [0, fy, fx, fh], [fx + fw, fy, W - fx - fw, fh],
        ];
        this._dims.forEach((d, i) => {
            const [rx, ry, rw, rh] = rects[i];
            d.set_position(rx, ry);
            d.set_size(Math.max(0, rw), Math.max(0, rh));
        });
        this._outline.set_position(fx - 1, fy - 1);
        this._outline.set_size(fw + 2, fh + 2);
        const arm = Math.round(Math.min(fw, fh) * 0.1), t = 2, o = 4;
        const corners = [[fx - o, fy - o, 1, 1], [fx + fw + o, fy - o, -1, 1],
            [fx - o, fy + fh + o, 1, -1], [fx + fw + o, fy + fh + o, -1, -1]];
        corners.forEach(([cx, cy, sx, sy], i) => {
            const h = this._arms[2 * i], v = this._arms[2 * i + 1];
            h.set_position(sx > 0 ? cx : cx - arm, sy > 0 ? cy : cy - t);
            h.set_size(arm, t);
            v.set_position(sx > 0 ? cx : cx - t, sy > 0 ? cy : cy - arm);
            v.set_size(t, arm);
        });
    }

    /** The frame's snapping marks and the zone preview while a window is dragged. */
    _layoutZones(frameShown) {
        const d = frameShown ? this._zoneDrag : null;
        for (const a of [...this._marks, this._hotMark, this._zonePreview])
            a.visible = false;
        const swap = this._tileMove?.target;
        if (swap && this._lock?.windows.has(swap)) {
            // A tile move's drop target: the tile it would swap with.
            const r = this._rectOf(swap), q = this._toScreen(r);
            this._zonePreview.set_position(Math.round(q.x), Math.round(q.y));
            this._zonePreview.set_size(Math.round(r.w * this._zoom), Math.round(r.h * this._zoom));
            this._zonePreview.visible = true;
        }
        if (!d)
            return;
        frameMarks(this._frameRect()).forEach((m, i) => {
            const p = this._toScreen(m), dot = this._marks[i];
            const r = m.zone === 'Full' ? 7 : 5;
            dot.set_position(Math.round(p.x - r), Math.round(p.y - r));
            dot.set_size(2 * r, 2 * r);
            dot.visible = true;
        });
        const t = d.target;
        if (!t)
            return;
        const p = this._toScreen(t.mark);
        this._hotMark.set_position(Math.round(p.x - 7), Math.round(p.y - 7));
        this._hotMark.set_size(14, 14);
        this._hotMark.visible = true;
        const q = this._toScreen(t.rect);
        this._zonePreview.set_position(Math.round(q.x), Math.round(q.y));
        this._zonePreview.set_size(Math.round(t.rect.w * this._zoom), Math.round(t.rect.h * this._zoom));
        this._zonePreview.visible = true;
    }

    /**
     * Windows left out of a locked shot fade as the view zooms out of it,
     * to LEFT_OUT_ALPHA at the tiled preview (driftwm's
     * `viewfinder_window_alpha`).
     */
    _fadeLeftOut() {
        const lock = this._lock;
        const shown = lock ? Math.min(1, Math.max(0, (1 - this._zoom) / (1 - Math.sqrt(this._vf)))) : 0;
        const alpha = Math.round(255 * (1 - (1 - LEFT_OUT_ALPHA) * shown));
        const now = new Set();
        if (alpha < 255) {
            for (const w of this._windows()) {
                if (lock.windows.has(w))
                    continue;
                const a = w.get_compositor_private();
                if (!a)
                    continue;
                a.opacity = alpha;
                now.add(a);
            }
        }
        for (const a of this._faded)
            if (!now.has(a))
                a.opacity = 255;
        this._faded = now;
    }

    /** Ring the windows the frame takes now, where they are on screen. */
    /**
     * With no frame: the Overview selection's rings and the band being
     * drawn. The selection goes once the Overview does (it is not a group).
     */
    _layoutSelection() {
        const overview = this._stage() === 'overview';
        if (!overview)
            this._selected.clear();
        for (const w of [...this._selected]) {
            if (!this._windows().includes(w))
                this._selected.delete(w);
        }
        const band = overview ? this._press?.band : null;
        this._band.visible = !!band;
        if (band) {
            const a = this._toScreen(band.a), b = this._toScreen(band.b);
            this._band.set_position(Math.round(Math.min(a.x, b.x)), Math.round(Math.min(a.y, b.y)));
            this._band.set_size(Math.round(Math.abs(a.x - b.x)), Math.round(Math.abs(a.y - b.y)));
        }
        this._rings.visible = this._selected.size > 0;
        this._rings.opacity = 255;
        if (this._selected.size > 0)
            this._layoutRings([...this._selected]);
    }

    /** Lay the outlines out again before the next frame (a window moved or glided). */
    _queueRings() {
        if (this._ringsLater || !this._rings?.visible)
            return;
        this._ringsLater = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._ringsLater = 0;
            if (this._rings?.visible)
                this._layoutRings(this._ringArgs);
            return GLib.SOURCE_REMOVE;
        });
    }

    _layoutRings(windows = null) {
        this._ringArgs = windows;
        const shot = windows ? windows.map(w => ({w}))
            : this._lock ? [...this._lock.windows].map(w => ({w})) : this._shotIn(this._frameRect());
        const ringed = shot.map(({w}) => {
            // Where the window is drawn: mid-glide, or before its client has
            // committed a new size, that is not the rect it was sent.
            const r = this._morph ? this._morph.shown(w) : this._rectOf(w), p = this._toScreen(r);
            return {x: p.x, y: p.y, w: r.w * this._zoom, h: r.h * this._zoom};
        });
        const shapes = ringShapes(ringed, WINDOW_RADIUS * this._zoom);
        const box = boundsOf(shapes.outer);
        if (!box) {
            this._rings.visible = false;
            return;
        }
        // Whole pixels for the actor, the shapes relative to it.
        const bx = Math.floor(box.x) - 1, by = Math.floor(box.y) - 1;
        const bw = Math.ceil(box.x + box.w) + 1 - bx, bh = Math.ceil(box.y + box.h) + 1 - by;
        const rel = list => list.map(s => ({...s, x: s.x - bx, y: s.y - by}));
        this._ringShapes = {inner: rel(shapes.inner), outer: rel(shapes.outer), fillets: rel(shapes.fillets)};
        this._rings.set_position(bx, by);
        this._rings.set_size(bw, bh);
        const key = JSON.stringify(this._ringShapes, (_k, v) => typeof v === 'number' ? Math.round(v * 4) : v);
        if (key !== this._ringKey) {
            this._ringKey = key;
            this._rings.queue_repaint();
        }
    }

    _paintRings(area) {
        const cr = area.get_context();
        const shapes = this._ringShapes;
        if (shapes) {
            const path = list => {
                for (const s of list) {
                    const r = Math.max(0, Math.min(s.r, s.w / 2, s.h / 2));
                    cr.newSubPath();
                    cr.arc(s.x + s.w - r, s.y + r, r, -Math.PI / 2, 0);
                    cr.arc(s.x + s.w - r, s.y + s.h - r, r, 0, Math.PI / 2);
                    cr.arc(s.x + r, s.y + s.h - r, r, Math.PI / 2, Math.PI);
                    cr.arc(s.x + r, s.y + r, r, Math.PI, 1.5 * Math.PI);
                    cr.closePath();
                }
            };
            cr.setOperator(Cairo.Operator.CLEAR);
            cr.paint();
            cr.setOperator(Cairo.Operator.OVER);
            cr.setSourceRGBA(...ACCENT, 1);
            // Each shape filled on its own: one path's winding would leave
            // holes where outer shapes overlap.
            for (const s of shapes.outer) {
                path([s]);
                cr.fill();
            }
            // Inside corners round (rings.js `fillets`): the notch filled up
            // to the outer arc (radius r about c)...
            const W = RING_WIDTH;
            const notch = (f, from, radius) => {
                const cx = f.x + f.sx * f.r, cy = f.y + f.sy * f.r;
                const x0 = f.x - f.sx * from, y0 = f.y - f.sy * from;
                // The square from the corner to the arc's centre, less the circle.
                cr.save();
                cr.rectangle(Math.min(x0, cx), Math.min(y0, cy), Math.abs(cx - x0), Math.abs(cy - y0));
                cr.clip();
                cr.rectangle(Math.min(x0, cx) - 1, Math.min(y0, cy) - 1, Math.abs(cx - x0) + 2, Math.abs(cy - y0) + 2);
                cr.newSubPath();
                cr.arc(cx, cy, radius, 0, 2 * Math.PI);
                cr.setFillRule(Cairo.FillRule.EVEN_ODD);
                cr.fill();
                cr.restore();
            };
            for (const f of shapes.fillets ?? [])
                notch(f, 0, f.r);
            cr.setOperator(Cairo.Operator.CLEAR);
            for (const s of shapes.inner) {
                path([s]);
                cr.fill();
            }
            // ...and cleared inside the inner arc (radius r + width), so the
            // line runs round it at its own width and the straight lines
            // stop where the arc starts. The pocket between the arc and the
            // windows gets a shade like the windows' own shadows there, so
            // the gap's darkness rounds the corner with the line.
            for (const f of shapes.fillets ?? []) {
                cr.setOperator(Cairo.Operator.CLEAR);
                notch(f, W, f.r + W);
                cr.setOperator(Cairo.Operator.OVER);
                const cx = f.x + f.sx * f.r, cy = f.y + f.sy * f.r;
                const far = Math.SQRT2 * (f.r + W);
                const gr = new Cairo.RadialGradient(cx, cy, f.r + W, cx, cy, far);
                gr.addColorStopRGBA(0, 0, 0, 0, 0);
                gr.addColorStopRGBA(1, 0, 0, 0, RING_SHADE);
                cr.setSource(gr);
                notch(f, W, f.r + W);
            }
        }
        cr.$dispose();
    }

    // ---- D-Bus (dev.pancake.Shell) -----------------------------------------

    _dbusImpl() {
        const testing = GLib.getenv('PANCAKE_TEST') === '1';
        const self = this;
        // The test pointer exists from the start: a device created on the
        // first click lost that click's motion, so it pressed elsewhere.
        if (testing) {
            self._vpointer ??= global.stage.context.get_backend().get_default_seat()
                .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            self._vkeyboard ??= global.stage.context.get_backend().get_default_seat()
                .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        }
        return {
            // Hold or let go of Shift (test only).
            Shift(down) {
                if (testing) {
                    self._vkeyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Shift_L,
                        down ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
                }
            },
            State() {
                return JSON.stringify({
                    stage: self._stage(),
                    zoom: self._zoom,
                    center: self._center,
                    offscreen: self._offscreen,
                    focus: global.display.focus_window?.get_title() ?? null,
                    windows: self._windows().map(w => {
                        const r = self._rectOf(w);
                        const s = self._toScreen(r);
                        return {
                            title: w.get_title(), table: r,
                            screen: {x: s.x, y: s.y, w: r.w * self._zoom, h: r.h * self._zoom},
                        };
                    }),
                });
            },
            GoStage(stage) {
                self._goStage(stage);
            },
            Pinch(scale, dx, dy) {
                self._pinchBegin();
                const n = 12;
                for (let i = 1; i <= n; i++)
                    self._pinchUpdate(scale ** (i / n), dx / n, dy / n);
                self._pinchEnd();
            },
            // One whole three-finger swipe: over a locked shot it goes to
            // the next shot that way.
            // In the viewfinder its samples carry one time: the fingers
            // stopped before lifting, so the frame stays where it is put.
            Swipe(dx, dy) {
                self._steerOff();
                self._swipe = self._lock ? {x: 0, y: 0} : null;
                self._vpan = null;
                self._mpan = null;
                const n = 10, now = self._now();
                for (let i = 0; i < n; i++)
                    self._pan(dx / n, dy / n, now);
                self._swipeEnd(false);
                self._panRelease(now);
            },
            // A swipe at speed, over `ms`, lifted while still moving.
            Fling(dx, dy, ms) {
                self._steerOff();
                self._swipe = self._lock ? {x: 0, y: 0} : null;
                self._vpan = null;
                self._mpan = null;
                const n = 10, end = self._now();
                for (let i = 1; i <= n; i++)
                    self._pan(dx / n, dy / n, end - ms + ms * i / n);
                self._swipeEnd(false);
                self._panRelease(end);
            },
            // Test-only (PANCAKE_TEST=1): synthetic clicks and screenshots.
            Click(x, y) {
                if (!testing)
                    return;
                // Move, then press a moment later (as a hand does), so the
                // pointer focus is re-picked before the button.
                const vp = self._vpointer;
                vp.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                    vp.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                        vp.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY,
                            Clutter.ButtonState.RELEASED);
                        return GLib.SOURCE_REMOVE;
                    });
                    return GLib.SOURCE_REMOVE;
                });
            },
            // Test-only: the virtual pointer moves to (x, y), turns the wheel
            // (negative: away from the user), clicks a button where it is.
            Move(x, y) {
                if (testing)
                    self._vpointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            },
            Wheel(clicks) {
                if (!testing)
                    return;
                const D = Clutter.ScrollDirection;
                for (let i = 0; i < Math.abs(clicks); i++) {
                    self._vpointer.notify_discrete_scroll(GLib.get_monotonic_time(), clicks < 0 ? D.UP : D.DOWN,
                        Clutter.ScrollSource.WHEEL);
                }
            },
            // A left-button drag from (x0, y0) to (x1, y1), in steps a frame apart.
            Drag(x0, y0, x1, y1) {
                if (!testing)
                    return;
                const vp = self._vpointer, B = Clutter.BUTTON_PRIMARY, S = Clutter.ButtonState;
                const t = () => GLib.get_monotonic_time();
                vp.notify_absolute_motion(t(), x0, y0);
                let i = 0;
                const n = 12;
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
                    if (i === 0)
                        vp.notify_button(t(), B, S.PRESSED);
                    i++;
                    vp.notify_absolute_motion(t(), x0 + (x1 - x0) * Math.min(1, i / n), y0 + (y1 - y0) * Math.min(1, i / n));
                    if (i <= n)
                        return GLib.SOURCE_CONTINUE;
                    vp.notify_button(t(), B, S.RELEASED);
                    return GLib.SOURCE_REMOVE;
                });
            },
            Button(button) {
                if (!testing)
                    return;
                const vp = self._vpointer;
                vp.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.PRESSED);
                vp.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.RELEASED);
            },
            // Looking Glass for the test session: `code` is a function body
            // given (Main, global, pancake); its return value comes back as JSON.
            Eval(code) {
                if (!testing)
                    return 'disabled';
                try {
                    // eslint-disable-next-line no-new-func
                    return JSON.stringify(new Function('Main', 'global', 'pancake', 'Clutter', 'GLib', 'Meta', 'Gio', code)(Main, global, self, Clutter, GLib, Meta, Gio)) ?? 'undefined';
                } catch (e) {
                    return `error: ${e}\n${e.stack}`;
                }
            },
            // Test setup: GNOME's overview hidden and a plain table at full
            // size (the windows a scenario opened may have locked a shot).
            HideOverview() {
                if (!testing)
                    return;
                Main.overview.hide();
                self._steerOff();
                self._releaseLock();
                self._frameUp = false;
                self._target = null;
                self._zoom = 1;
                self._rebase(self._center);
                self._layoutOverlay();
            },
            Screenshot(path) {
                if (!testing)
                    return;
                const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
                new Shell.Screenshot().screenshot(false, stream, (o, res) => {
                    o.screenshot_finish(res);
                    stream.close(null);
                });
            },
        };
    }
}
