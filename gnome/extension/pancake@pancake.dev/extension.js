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

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Stage, mapBelow, freeformZoom, rescale, settleStage, smoothstep, selectShot, tileInView,
    leastMotionFrame, swipeNext, reverses, SWIPE_MIN, shotNear, assist, releaseLanding, isTwin,
    tmRemember, tmRecall, tmForget, tmRetain, snapMove, nearestPreset, split, nearestEmptyFrame,
    freeSpot} from './core.js';

/** Tiles' gap and the inset from the frame's edge, as driftwm's defaults. */
const GAP = 8;
const INSET = 8;

const MIN_ZOOM = 0.1;
/** Share of the remaining distance the camera covers per 1/60 s. */
const EASE = 0.22;
const DIM = 0.32;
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
const VIEWFINDER_PAN = 1.75;
/** Pan samples this recent give a released pan its speed. */
const VELOCITY_WINDOW_MS = 80;
/** The frame moves this share of its width before the aim target is looked for again. */
const REAIM = 1 / 40;
/** A free coast travels this many seconds' worth of its launch speed. */
const COAST_S = 0.3;
/** How long a rect sent to a client stands in for its own (see `_rectOf`). */
const PLACED_MS = 600;
/** Saved frames by number: Super+Alt+N goes, +Shift moves the focused window, +Ctrl saves (0 = 10). */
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
    <method name="Screenshot"><arg type="s" name="path" direction="in"/></method>
    <method name="HideOverview"/>
    <method name="Eval">
      <arg type="s" name="code" direction="in"/>
      <arg type="s" name="result" direction="out"/>
    </method>
  </interface>
</node>`;

export default class PancakeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._vf = this._settings.get_int('viewfinder-zoom') / 100;
        this._interactMin = this._settings.get_double('interact-min');
        const wa = this._workArea();
        this._center = {x: wa.x + wa.w / 2, y: wa.y + wa.h / 2};
        // Where the table's screen grid starts, in real coordinates: re-basing
        // moves every window, and the grid with them (see `_snapDown`).
        this._origin = {x: wa.x, y: wa.y};
        this._waCorner = {x: wa.x, y: wa.y};
        this._zoom = 1;
        this._target = null; // {center, zoom, anchor?}
        this._frameUp = false;
        // {windows: Set<MetaWindow>, center, frame, trail: [{from: [MetaWindow], frame, dir}]}
        this._lock = null;
        this._swipe = null; // finger travel of a swipe over a locked shot
        this._vpan = null; // a pan of the viewfinder's frame: {from, samples}
        this._aim = null; // the aim target last found: {at, n, target}
        this._homes = new Map(); // MetaWindow -> {x, y, w, h}
        // Saved frames: number -> centre on the table (in memory; frames are
        // screen-sized, as tiled shots are).
        this._frames = new Map();
        this._placed = new Map(); // MetaWindow -> {r, until}: sent, not yet committed
        this._pinch = null;
        this._grab = null;
        this._grabTimeout = 0;

        this._buildOverlay();
        // Runs only while the camera is flying (see `_flyTo`), so a still
        // desktop costs no redraws.
        this._timeline = new Clutter.Timeline({actor: global.stage, duration: 1000, repeat_count: -1});
        this._lastFrame = 0;
        this._timeline.connect('new-frame', () => this._tick());

        global.stage.connectObject('captured-event', (_a, e) => this._onCaptured(e), this);
        global.display.connectObject('window-created', (_d, w) => this._windowCreated(w), this);
        global.display.connectObject('notify::focus-window', () => this._focusChanged(), this);
        global.display.connectObject('grab-op-end', (_d, w, op) => this._grabOpEnded(w, op), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._workAreaChanged(), this);
        global.display.connectObject('workareas-changed', () => this._workAreaChanged(), this);

        this._oneWorkspace();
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
        this._releaseLock();
        this._target = null;
        this._pinch = null;
        this._frameUp = false;
        this._zoom = 1;
        this._rebase();
        this._bringOnScreen();
        this._timeline.stop();
        this._timeline = null;
        global.stage.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        for (const [name] of this._keys)
            Main.wm.removeKeybinding(name);
        this._keys = null;
        this._workspacesBack();
        this._dropGrab();
        this._dbus.unexport();
        Gio.bus_unown_name(this._busName);
        for (const a of [global.window_group, Main.layoutManager._backgroundGroup]) {
            a.set_scale(1, 1);
            a.set_translation(0, 0, 0);
        }
        this._blocker.destroy();
        this._catcher.destroy();
        this._catcher = null;
        this._overlay.destroy();
        if (this._offscreen)
            global.display.set_allow_offscreen_windows(false);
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
        this._layoutOverlay();
    }

    /**
     * The screen centre moved (top bar, monitors). At full size the camera
     * stays the identity, so real positions keep equal screen positions.
     */
    _workAreaChanged() {
        // The grid keeps to the work area's corner (the top bar may arrive
        // after enable, or change height).
        const wa = this._workArea();
        this._origin = {x: this._origin.x + wa.x - this._waCorner.x, y: this._origin.y + wa.y - this._waCorner.y};
        this._waCorner = {x: wa.x, y: wa.y};
        if (this._zoom >= 0.999 && !this._target && !this._pinch && !this._frameUp)
            this._center = this._screenCenter();
        this._apply();
    }

    _flyTo(center, zoom) {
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
                this._place(w, {...r, x: r.x + dx, y: r.y + dy});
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
            return 'tiled';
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
            if (this._lock) {
                this._flyTo(this._lock.center, 1);
                break;
            }
            this._frameUp = false;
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
            this._releaseLock();
            this._frameUp = false;
            const z = freeformZoom(this._vf, this._interactMin) ?? this._zoom;
            const s = anchor ?? this._pointer();
            this._flyTo(this._centerKeeping(s, z), z);
            break;
        }
        case Stage.MAP:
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

    _toggle() {
        const s = this._stage();
        this._goStage(s === 'tiled' || s === 'full' ? Stage.VIEWFINDER : Stage.TILED);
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

    /** Move and resize `w` to `r` (rounded), remembered until the client takes it. */
    _place(w, r) {
        const q = {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h)};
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
        const pick = () => this._table().filter(t => windows.includes(t.w));
        if (pick().length === 0)
            return false;
        this._releaseLock();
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
        this._flyTo(center, 1);
        return true;
    }

    /** Lock the empty screen `frame` as a shot (new windows will fill it). */
    _lockEmpty(frame, trail = []) {
        this._releaseLock();
        const {dx, dy} = this._rebase({x: frame.x + frame.w / 2, y: frame.y + frame.h / 2});
        frame = {...frame, x: frame.x + dx, y: frame.y + dy};
        this._shiftTrail(trail, dx, dy);
        const center = {x: frame.x + frame.w / 2, y: frame.y + frame.h / 2};
        this._lock = {windows: new Set(), center, frame, trail, twin: true, lastFocus: null};
        this._flyTo(center, 1);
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
        return c;
    }

    /** Go to saved frame `n`: what it takes, tiled in it exactly (an empty one locks empty). */
    _frameGo(n) {
        const c = this._frames.get(n) ?? this._makeFrame(n);
        if (!c)
            return;
        this._frameUp = false;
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

    _focusChanged() {
        const f = global.display.focus_window;
        if (this._lock && f && this._lock.windows.has(f))
            this._lock.lastFocus = f;
    }

    /**
     * A window opened over the locked shot joins it, as in a tiling WM: the
     * most recently focused tile (else the last) is split along its longer
     * side and the new window takes the right or bottom half. Its home is
     * where mutter placed it. Dialogs and other transients stay floating.
     */
    _windowOpenedInLock(w) {
        const lock = this._lock;
        if (!lock || lock.windows.has(w) || w.get_window_type() !== Meta.WindowType.NORMAL ||
            w.get_transient_for() || !this._windows().includes(w))
            return;
        const tiles = [...lock.windows];
        const host = lock.lastFocus && lock.windows.has(lock.lastFocus)
            ? lock.lastFocus : tiles[tiles.length - 1];
        let given;
        if (host) {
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
        const lock = this._lock;
        if (!lock)
            return;
        this._lock = null;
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

    _windowCreated(w) {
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
        // On the lock screen Pancake stays enabled (session-modes) so the
        // table survives a lock, but takes no input.
        const type = event.type();
        if (this._grab && (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.KEY_PRESS))
            this._endGesture();
        if (Main.sessionMode.isLocked)
            return Clutter.EVENT_PROPAGATE;
        if (type !== Clutter.EventType.TOUCHPAD_PINCH && type !== Clutter.EventType.TOUCHPAD_SWIPE)
            return this._overviewInput(event);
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
                this._takeGrab();
                this._swipe = this._lock ? {x: 0, y: 0} : null;
                this._vpan = null;
            } else if (phase === P.UPDATE) {
                this._pan(dx, dy, event.get_time());
            } else {
                this._dropGrab();
                this._swipeEnd(phase === P.CANCEL);
                this._viewfinderRelease(event.get_time());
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
        if (this._vpan)
            this._viewfinderRelease(this._now());
    }

    _pinchBegin() {
        this._takeGrab();
        this._pinch = {start: this._settleGroup(), zoom: this._zoom};
        this._target = null;
    }

    _pinchUpdate(scale, dx, dy) {
        if (!this._pinch)
            this._pinchBegin();
        const z = Math.min(1, Math.max(MIN_ZOOM, this._pinch.zoom * scale));
        // Anchor: the pointer in the map, sliding to the frame's centre by
        // the viewfinder's zoom.
        const from = rescale(0.4, this._vf);
        const t = smoothstep((this._zoom - from) / (this._vf - from));
        const p = this._pointer(), sc = this._screenCenter();
        const a = {x: p.x + (sc.x - p.x) * t, y: p.y + (sc.y - p.y) * t};
        this._center = this._centerKeeping(a, z);
        this._zoom = z;
        this._center = {x: this._center.x - dx / z, y: this._center.y - dy / z};
        if (!this._lock)
            this._frameUp = z >= mapBelow(this._vf);
        this._apply();
    }

    _pinchEnd() {
        if (!this._pinch)
            return;
        const start = this._pinch.start;
        this._pinch = null;
        this._dropGrab();
        this._goStage(settleStage(start, this._zoom, this._vf, this._interactMin));
    }

    _pan(dx, dy, time = this._now()) {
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
        this._apply();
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
     * `VIEWFINDER_PAN` × the fingers, reshaped by the aim assist (friction
     * near a snug shot, a pull toward it; pancake-core's `assist`), and the
     * motion is sampled for the release.
     */
    _viewfinderPan(dx, dy, time) {
        this._vpan ??= {from: this._frameRect(), samples: []};
        const z = this._zoom;
        const input = {x: -dx * VIEWFINDER_PAN / z, y: -dy * VIEWFINDER_PAN / z};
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
        const samples = vp.samples.filter(s => time - s.t <= VELOCITY_WINDOW_MS);
        let v = {x: 0, y: 0};
        const ms = samples.length >= 2 ? samples[samples.length - 1].t - samples[0].t : 0;
        if (ms > 0) {
            const sum = samples.reduce((a, s) => ({x: a.x + s.x, y: a.y + s.y}), {x: 0, y: 0});
            v = {x: sum.x / ms * 1000, y: sum.y / ms * 1000};
        }
        const rest = {x: v.x * COAST_S, y: v.y * COAST_S};
        const table = this._table();
        const frame = this._frameRect();
        const l = releaseLanding(frame, v, rest, vp.from, table.map(t => t.r),
            table.map(t => this._minOf(t.w)), INSET, GAP, this._units(table));
        if (l?.stay)
            return;
        if (l?.target) {
            const t = l.target;
            this._flyTo({x: t.x + t.w / 2, y: t.y + t.h / 2}, this._zoom);
        } else if (v.x !== 0 || v.y !== 0) {
            this._flyTo({x: this._center.x + rest.x, y: this._center.y + rest.y}, this._zoom);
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

    /** A move or resize of a window by mutter (its title bar, edges, Super+drag) ended. */
    _grabOpEnded(w, op) {
        if (!w || w.get_window_type() !== Meta.WindowType.NORMAL || !this._windows().includes(w))
            return;
        // A window grab op: the base with flag and direction bits (0xff00).
        if ((op & ~0xff00) !== Meta.GrabOp.MOVING)
            return;
        this._snapDown(w, op & 0xF000);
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

    /** Overview: windows take no input; a drag moves one, a click frames it. */
    _overviewInput(event) {
        if (this._stage() !== 'overview' || Main.overview.visible || Main.modalCount > 0)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type();
        const [x, y] = event.get_coords();
        const T = Clutter.EventType;
        if (type === T.BUTTON_PRESS && event.get_button() === Clutter.BUTTON_PRIMARY) {
            const p = this._toTable({x, y});
            const w = this._windows().reverse().find(win => {
                const r = this._rectOf(win);
                return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
            });
            if (!w || this._inChrome(x, y))
                return Clutter.EVENT_PROPAGATE;
            const r = this._rectOf(w);
            this._press = {w, x, y, rx: r.x, ry: r.y, dragging: false};
            w.raise();
            return Clutter.EVENT_STOP;
        }
        if (!this._press)
            return Clutter.EVENT_PROPAGATE;
        if (type === T.MOTION) {
            const pr = this._press;
            if (!pr.dragging && Math.hypot(x - pr.x, y - pr.y) >= DRAG_START)
                pr.dragging = true;
            if (pr.dragging) {
                pr.w.move_frame(false, Math.round(pr.rx + (x - pr.x) / this._zoom),
                    Math.round(pr.ry + (y - pr.y) / this._zoom));
            }
            return Clutter.EVENT_STOP;
        }
        if (type === T.BUTTON_RELEASE) {
            const pr = this._press;
            this._press = null;
            if (pr.dragging)
                this._snapDown(pr.w);
            if (!pr.dragging) {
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
        return x >= px && x < px + pw && y >= py && y < py + ph;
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
        this._arms = [...Array(8)].map(() => box('background-color: white; border-radius: 1px;'));
        for (const a of [this._wash, ...this._dims, this._outline, ...this._arms])
            this._overlay.add_child(a);
    }

    _layoutOverlay() {
        if (!this._overlay)
            return;
        const m = this._monitor(), wa = this._workArea();
        this._overlay.set_position(0, 0);
        this._overlay.set_size(global.stage.width, global.stage.height);
        this._blocker.set_position(m.x, m.y);
        this._blocker.set_size(m.w, m.h);
        this._blocker.visible = this._stage() === 'overview';

        // Overview wash, easing in just past interact-min.
        const x = Math.log(this._interactMin / this._zoom) / Math.log(1 / OVERVIEW_WASH_SPAN);
        this._wash.set_position(m.x, m.y);
        this._wash.set_size(m.w, m.h);
        this._wash.opacity = Math.round(255 * OVERVIEW_WASH * smoothstep(x));

        // The frame: one screen (the work area) on the table, centred.
        const preview = Math.sqrt(this._vf);
        const alpha = this._frameUp ? smoothstep((1 - this._zoom) / (1 - preview)) : 0;
        const show = alpha > 0.01;
        for (const a of [...this._dims, this._outline, ...this._arms]) {
            a.visible = show;
            a.opacity = Math.round(255 * alpha);
        }
        if (!show)
            return;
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

    // ---- D-Bus (dev.pancake.Shell) -----------------------------------------

    _dbusImpl() {
        const testing = GLib.getenv('PANCAKE_TEST') === '1';
        const self = this;
        // The test pointer exists from the start: a device created on the
        // first click lost that click's motion, so it pressed elsewhere.
        if (testing) {
            self._vpointer ??= global.stage.context.get_backend().get_default_seat()
                .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        }
        return {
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
                self._swipe = self._lock ? {x: 0, y: 0} : null;
                self._vpan = null;
                const n = 10, now = self._now();
                for (let i = 0; i < n; i++)
                    self._pan(dx / n, dy / n, now);
                self._swipeEnd(false);
                self._viewfinderRelease(now);
            },
            // A swipe at speed, over `ms`, lifted while still moving.
            Fling(dx, dy, ms) {
                self._swipe = self._lock ? {x: 0, y: 0} : null;
                self._vpan = null;
                const n = 10, end = self._now();
                for (let i = 1; i <= n; i++)
                    self._pan(dx / n, dy / n, end - ms + ms * i / n);
                self._swipeEnd(false);
                self._viewfinderRelease(end);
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
            // Looking Glass for the test session: `code` is a function body
            // given (Main, global, pancake); its return value comes back as JSON.
            Eval(code) {
                if (!testing)
                    return 'disabled';
                try {
                    // eslint-disable-next-line no-new-func
                    return JSON.stringify(new Function('Main', 'global', 'pancake', code)(Main, global, self)) ?? 'undefined';
                } catch (e) {
                    return `error: ${e}\n${e.stack}`;
                }
            },
            HideOverview() {
                if (testing)
                    Main.overview.hide();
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
