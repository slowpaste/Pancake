// GNOME's own shell parts, re-fitted to Pancake's one table (user,
// 2026-12-08: "integrate GNOME more tightly with Pancake so it feels like
// it was supposed to be natively like that"):
//
// - No Activities button: Pancake's stage button (frames-indicator.js)
//   takes its place at the left of the top bar.
// - No GNOME hot corner: the top-left corner opens Pancake's frame map
//   instead (the indicator does it, following GNOME's own `enable-hot-corners`
//   switch in Settings → Multitasking).
// - The dock: GNOME's own Dash, shown at the bottom whenever the view is in
//   the viewfinder or further out (driftwm's dock shows there too), sliding
//   in and out as GNOME's overview slides its Dash.
// - GNOME's overview (search, app grid) without workspaces: the desktop is
//   not shrunk into a workspace thumbnail ("ducking back"); the live table
//   stays where it is, blurred and dimmed behind the search and the grid,
//   and a click on empty space goes back. There is only one table, so there
//   is nothing to pick a workspace from.
// - No overview at login.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Dash} from 'resource:///org/gnome/shell/ui/dash.js';

const DOCK_MS = 250;
const DASH_MAX_HEIGHT_RATIO = 0.16; // overviewControls.js
const SHADE_BRIGHTNESS = 0.62;
const SHADE_BLUR = 36;

export class Dock {
    constructor() {
        this._dash = new Dash();
        this._box = new St.Widget({name: 'pancakeDock', reactive: false, visible: false,
            layout_manager: new Clutter.BinLayout()});
        this._dash.x_align = Clutter.ActorAlign.CENTER;
        this._dash.y_align = Clutter.ActorAlign.END;
        this._box.add_child(this._dash);
        Main.layoutManager.addChrome(this._box);
        this._shown = false;
        this._dash.showAppsButton.connectObject('notify::checked', () => {
            if (this._dash.showAppsButton.checked)
                Main.overview.showApps();
        }, this);
        // The overview has its own Dash, in the same place: ours steps aside.
        Main.overview.connectObject(
            'showing', () => this._sync(),
            'hidden', () => {
                this._dash.showAppsButton.checked = false;
                this._sync();
            }, this);
        Main.layoutManager.connectObject('monitors-changed', () => this._layout(), this);
        global.display.connectObject('workareas-changed', () => this._layout(), this);
        Main.sessionMode.connectObject('updated', () => this._sync(), this);
        this._want = false;
        this._layout();
    }

    destroy() {
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        Main.ctrlAltTabManager.removeGroup(this._dash);
        Main.layoutManager.removeChrome(this._box);
        this._box.destroy();
    }

    /**
     * Where the overview puts its Dash: centred at the work area's bottom.
     * The box is the strip the Dash may grow into; it takes no input, only
     * the Dash itself (its natural size) does.
     */
    _layout() {
        const i = Main.layoutManager.primaryIndex;
        if (i < 0)
            return;
        const wa = Main.layoutManager.getWorkAreaForMonitor(i);
        const max = Math.round(wa.height * DASH_MAX_HEIGHT_RATIO);
        this._dash.setMaxSize(wa.width, max);
        this._box.set_position(wa.x, wa.y + wa.height - max);
        this._box.set_size(wa.width, max);
    }

    /** Screen rect the dock's pill covers while shown (input goes to it there), else null. */
    rect() {
        if (!this._box.visible || this._box.opacity === 0)
            return null;
        const bg = this._dash._background;
        const [x, y] = bg.get_transformed_position();
        const [w, h] = bg.get_transformed_size();
        return {x, y, w, h};
    }

    /** Show or hide (the view entered or left the viewfinder and beyond). */
    show(want) {
        this._want = want;
        this._sync();
    }

    _sync() {
        const show = this._want && !Main.overview.visible && !Main.sessionMode.isLocked &&
            Main.sessionMode.hasOverview;
        if (show === this._shown)
            return;
        this._shown = show;
        const b = this._box;
        b.remove_all_transitions();
        const off = this._dash.height;
        if (show) {
            this._layout();
            if (!b.visible) {
                b.translation_y = off;
                b.opacity = 0;
            }
            b.show();
            b.ease({translation_y: 0, opacity: 255, duration: DOCK_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else if (Main.overview.visible) {
            // The overview's own Dash is in the same place: no slide.
            b.hide();
        } else {
            b.ease({translation_y: off, opacity: 0, duration: DOCK_MS,
                mode: Clutter.AnimationMode.EASE_IN_QUAD, onComplete: () => b.hide()});
        }
    }
}

/**
 * GNOME's overview with the workspaces taken out: search and app grid over
 * the live, blurred table. Undone by `destroy()`.
 */
export class Overview {
    constructor() {
        const lm = Main.layoutManager;
        // The windows stay shown in the overview (GNOME hides them and
        // shows them again as a workspace's clones).
        this._lm = lm;
        this._updateVisibility = lm._updateVisibility;
        lm._updateVisibility = function () {
            const windows = Main.sessionMode.hasWindows;
            global.window_group.visible = windows;
            global.top_window_group.visible = windows;
            this._trackedActors.forEach(this._updateActorVisibility.bind(this));
        };
        lm._updateVisibility();

        const controls = Main.overview._overview._controls;
        this._controls = controls;
        // The workspaces never show (prepareToEnterOverview calls show()).
        const wd = controls._workspacesDisplay;
        this._wd = wd;
        wd.show = () => {};
        wd.hide();
        wd.connectObject('notify::visible', () => wd.visible && wd.hide(), this);
        const thumbs = controls._thumbnailsBox;
        this._thumbs = thumbs;
        thumbs.connectObject('notify::visible', () => thumbs.visible && thumbs.hide(), this);
        thumbs.hide();

        // Behind the search and the grid: the table, blurred and dimmed, as
        // much as the overview has come in.
        this._shade = new St.Widget({reactive: true, opacity: 0});
        this._shade.add_effect(new Shell.BlurEffect({
            mode: Shell.BlurMode.BACKGROUND, brightness: SHADE_BRIGHTNESS, radius: SHADE_BLUR,
        }));
        lm.overviewGroup.insert_child_at_index(this._shade, 0);
        // GNOME paints the overview's own solid background over the table.
        this._groupStyle = lm.overviewGroup.get_style();
        lm.overviewGroup.set_style('background-color: transparent;');
        const fit = () => {
            const m = lm.primaryMonitor;
            if (m) {
                this._shade.set_position(m.x, m.y);
                this._shade.set_size(m.width, m.height);
            }
        };
        fit();
        lm.connectObject('monitors-changed', fit, this);
        const adj = controls._stateAdjustment;
        adj.connectObject('notify::value', () => {
            this._shade.opacity = Math.round(255 * Math.min(1, Math.max(0, adj.value)));
        }, this);
        // A click on empty space (not the search, the grid or the dash) goes back.
        controls.connectObject('button-release-event', (_a, e) => {
            if (e.get_button() !== 1)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = e.get_coords();
            const at = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
            if (at === controls || at === this._shade || at === Main.overview._overview) {
                Main.overview.hide();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }, this);
        this._shade.connectObject('button-release-event', () => {
            Main.overview.hide();
            return Clutter.EVENT_STOP;
        }, this);

        // No overview at login: the table is the desktop.
        if (lm._startingUp && Main.sessionMode.hasOverview) {
            Main.sessionMode.hasOverview = false;
            lm.connectObject('startup-complete', () => {
                Main.sessionMode.hasOverview = true;
            }, this);
        }
    }

    destroy() {
        const lm = this._lm;
        lm.disconnectObject(this);
        this._controls.disconnectObject(this);
        this._controls._stateAdjustment.disconnectObject(this);
        this._wd.disconnectObject(this);
        this._thumbs.disconnectObject(this);
        delete this._wd.show;
        this._controls._updateThumbnailsBox?.();
        this._shade.destroy();
        lm.overviewGroup.set_style(this._groupStyle);
        lm._updateVisibility = this._updateVisibility;
        lm._updateVisibility();
    }
}

/**
 * The top bar's left end: Activities hidden (Pancake's stage button stands
 * there) and GNOME's hot corners gone (the top-left corner opens Pancake's
 * frame map instead, see frames-indicator.js).
 */
export class TopLeft {
    constructor() {
        this._activities = Main.panel.statusArea.activities;
        // Activities carries GNOME's workspace dots, a pill with nothing to
        // show on the one table. The panel shows every item again on each
        // session-mode change (lock/unlock: Panel._updatePanel), so keep it
        // hidden whenever it is shown.
        const container = this._activities?.container;
        if (container) {
            container.hide();
            container.connectObject('notify::visible', () => {
                if (container.visible)
                    container.hide();
            }, this);
        }
        const lm = Main.layoutManager;
        // Every rebuild of GNOME's corners (setting, monitors) is undone.
        const drop = () => {
            for (const c of lm.hotCorners)
                c?.destroy();
            lm.hotCorners = [];
        };
        lm.connectObject('hot-corners-changed', drop, this);
        drop();
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    }

    /** GNOME's Multitasking switch: the corner opens Pancake's frame map. */
    get hotCorner() {
        return this._iface.get_boolean('enable-hot-corners');
    }

    destroy() {
        Main.layoutManager.disconnectObject(this);
        this._activities?.container.disconnectObject(this);
        this._activities?.container.show();
        Main.layoutManager._updateHotCorners();
    }
}
