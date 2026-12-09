// Pancake in the top bar, where Activities was, as driftwm's Pancake bar shows
// it (bar/pancake-bar): the stage (a drawn icon and its name: click = the
// viewfinder toggle, scroll = in/out), then the saved frame numbers and a
// "+". The frame the view is on is lit. Click a number = go there,
// middle-click = put the current frame under it, right-click = forget it;
// "+" saves the current frame under the lowest
// free number (dimmed when it is saved already; a click then flashes its
// number). Hovering the stage, the numbers or "+" opens one shared minimap
// below (minimap.js); over a number its frame is lit; it closes 350 ms
// after the pointer leaves both. This is GNOME's hot corner now: the whole
// top-left of the bar opens it, from the screen corner on (the pointer
// thrown into the corner lands there), and GNOME's Multitasking switch for
// the hot corner turns it on and off.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {Minimap} from './minimap.js';

const PILL = 'border-radius: 9px; padding: 0 7px; margin: 0 1px; min-width: 10px; font-weight: bold;';
const IDLE = 'background-color: rgba(255,255,255,0.10); color: rgba(255,255,255,0.85);';
const LIT = 'background-color: rgb(102,163,255); color: white;';
const FLASH = 'background-color: rgba(102,163,255,0.55); color: white;';
const PLUS = 'background-color: transparent; color: rgba(255,255,255,0.85);';
const PLUS_DIM = 'background-color: transparent; color: rgba(255,255,255,0.3);';
const FLASH_MS = 400;
const CLOSE_MS = 350;
const LIVE_MS = 33;
/** Stage names as shown; every label takes the widest one's width, so a change never moves the numbers. */
const STAGE_NAMES = {
    overview: 'Overview', freeform: 'Freeform', viewfinder: 'Viewfinder',
    preview: 'Preview', tiled: 'Tiled', full: 'Tiled',
};

export const FramesIndicator = GObject.registerClass(
class FramesIndicator extends PanelMenu.Button {
    /**
     * `frames` answers what to show: `{numbers: [n], current: n | null}`;
     * `go(n)`, `forget(n)`, `save(n)` (the current frame under `n`),
     * `saveNew()` (returns the number saved under, or the current one's when
     * it is saved already); `mode()`: a key mode to show ('resize') or null.
     */
    _init({frames, go, forget, save, saveNew, mode, stage, step, table, focus, hotCorner}) {
        super._init(0.0, 'Pancake frames', true);
        this._frames = frames;
        this._go = go;
        this._forget = forget;
        this._save = save;
        this._saveNew = saveNew;
        this._keyMode = mode ?? (() => null);
        this._stage = stage;
        this._step = step;
        this._hotCorner = hotCorner;
        this._outer = new St.BoxLayout({y_align: 2 /* Clutter.ActorAlign.CENTER */});
        this.add_child(this._outer);
        this._mode = this._modeButton();
        this._outer.add_child(this._mode);
        // Sway's mode indicator: shown while a key mode (resize) holds the keys.
        this._modePill = new St.Label({text: 'Resize', y_align: 2, visible: false,
            style: `${PILL}${LIT} margin: 0 6px 0 0;`});
        this._outer.add_child(this._modePill);
        this._box = new St.BoxLayout({y_align: 2});
        this._outer.add_child(this._box);
        this._key = null;
        this._flash = null;
        this._flashId = 0;
        this._closeId = 0;
        this._liveId = 0;
        this._minimap = new Minimap({table, focus: w => {
            this._hideMinimap();
            focus(w);
        }, go: n => {
            this._hideMinimap();
            go(n);
        }});
        this._minimap.visible = false;
        Main.layoutManager.addTopChrome(this._minimap);
        this._minimap.connect('enter-event', () => this._hover(undefined));
        this._minimap.connect('leave-event', () => this._leave());
        // The bar's corner, left of the button included.
        Main.panel.connectObject('motion-event', (_p, e) => {
            const [x] = e.get_coords();
            const [bx] = this._outer.get_transformed_position();
            const [bw] = this._outer.get_transformed_size();
            if (x < bx)
                this._hover(null);
            else if (x >= bx + bw && this._minimap.visible)
                this._leave();
            return Clutter.EVENT_PROPAGATE;
        }, 'leave-event', () => {
            if (this._minimap.visible)
                this._leave();
            return Clutter.EVENT_PROPAGATE;
        }, this);
        this.connect('destroy', () => {
            Main.panel.disconnectObject(this);
            for (const id of [this._flashId, this._closeId, this._liveId]) {
                if (id)
                    GLib.source_remove(id);
            }
            Main.layoutManager.removeChrome(this._minimap);
            this._minimap.destroy();
        });
        this.update();
    }

    /** The stage button: a drawn icon of the stage and its name. */
    _modeButton() {
        const icon = new St.DrawingArea({width: 18, height: 14, y_align: 2});
        icon.connect('repaint', a => this._paintIcon(a));
        const stack = new Clutter.Actor({layout_manager: new Clutter.BinLayout(), y_align: 2});
        this._modeLabels = {};
        for (const name of new Set(Object.values(STAGE_NAMES))) {
            const l = new St.Label({text: name, x_align: 1 /* START */, x_expand: true, y_align: 2, opacity: 0,
                style: 'margin-left: 6px;'});
            this._modeLabels[name] = l;
            stack.add_child(l);
        }
        const box = new St.BoxLayout({y_align: 2});
        box.add_child(icon);
        box.add_child(stack);
        const b = new St.Button({child: box, can_focus: false, y_align: 2,
            style: 'padding: 0 8px 0 2px;'});
        b.connect('clicked', () => this._step('toggle'));
        b.connect('scroll-event', (_b, e) => {
            const d = e.get_scroll_direction();
            if (d === Clutter.ScrollDirection.UP)
                this._step('in');
            else if (d === Clutter.ScrollDirection.DOWN)
                this._step('out');
            return Clutter.EVENT_STOP;
        });
        b.connect('enter-event', () => this._hover(null));
        b.connect('leave-event', () => this._leave());
        this._icon = icon;
        return b;
    }

    /** Scattered windows (Overview: solid, Freeform: outlined), brackets (viewfinder), tiles (tiled). */
    _paintIcon(area) {
        const cr = area.get_context();
        const st = this._stage();
        cr.setSourceRGBA(1, 1, 1, 0.9);
        cr.setLineWidth(1.4);
        if (st === 'overview' || st === 'freeform') {
            for (const [x, y, w, h] of [[1, 2, 8, 6], [9, 6, 8, 7]]) {
                cr.rectangle(x + 0.7, y + 0.7, w - 1.4, h - 1.4);
                if (st === 'overview')
                    cr.fill();
                else
                    cr.stroke();
            }
        } else if (st === 'viewfinder') {
            const a = 4;
            for (const [x, y, sx, sy] of [[1, 1, 1, 1], [17, 1, -1, 1], [1, 13, 1, -1], [17, 13, -1, -1]]) {
                cr.moveTo(x + sx * a, y);
                cr.lineTo(x, y);
                cr.lineTo(x, y + sy * a);
            }
            cr.stroke();
            cr.arc(9, 7, 1.3, 0, 2 * Math.PI);
            cr.fill();
        } else {
            for (const [x, y, w, h] of [[1, 1, 8, 12], [10, 1, 7, 5.5], [10, 7.5, 7, 5.5]])
                cr.rectangle(x, y, w, h);
            cr.fill();
        }
        cr.$dispose();
    }

    // ---- the minimap ----------------------------------------------------

    /** The pointer is over the bar part showing frame `n` (null: the stage button, undefined: keep). */
    _hover(n) {
        if (!this._hotCorner())
            return;
        if (this._closeId) {
            GLib.source_remove(this._closeId);
            this._closeId = 0;
        }
        if (n !== undefined)
            this._minimap.hot = n;
        if (!this._minimap.visible)
            this._showMinimap();
        else
            this._minimap.refresh();
    }

    _leave() {
        if (this._closeId)
            GLib.source_remove(this._closeId);
        this._closeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLOSE_MS, () => {
            this._closeId = 0;
            this._hideMinimap();
            return GLib.SOURCE_REMOVE;
        });
    }

    _showMinimap() {
        const mm = this._minimap;
        mm.refresh();
        const [x] = this._outer.get_transformed_position();
        const panel = Main.panel;
        const [, py] = panel.get_transformed_position();
        mm.set_position(Math.round(Math.max(6, x)), Math.round(py + panel.height + 6));
        mm.visible = true;
        // Live: the view and the windows move as you pan or drag.
        this._liveId ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, LIVE_MS, () => {
            mm.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _hideMinimap() {
        if (this._liveId) {
            GLib.source_remove(this._liveId);
            this._liveId = 0;
        }
        this._minimap.visible = false;
        this._minimap.hot = null;
    }

    /** Rebuild when what is shown changed (cheap to call every frame). */
    update() {
        const {numbers, current} = this._frames();
        const stage = this._stage();
        const keyMode = this._keyMode();
        const key = `${numbers.join(',')}|${current}|${this._flash}|${stage}|${keyMode}`;
        if (key === this._key)
            return;
        this._key = key;
        this._modePill.visible = keyMode === 'resize';
        for (const [name, l] of Object.entries(this._modeLabels))
            l.opacity = name === STAGE_NAMES[stage] ? 255 : 0;
        this._icon.queue_repaint();
        this._box.destroy_all_children();
        for (const n of numbers) {
            const style = n === this._flash ? FLASH : n === current ? LIT : IDLE;
            const b = new St.Button({
                label: `${n % 10}`, style: PILL + style, can_focus: false,
                button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO | St.ButtonMask.THREE,
                y_align: 2,
            });
            b.connect('clicked', (_b, button) => {
                if (button === 3)
                    this._forget(n);
                else if (button === 2)
                    this._flashNumber(this._save(n));
                else
                    this._go(n);
            });
            b.connect('enter-event', () => this._hover(n));
            b.connect('leave-event', () => this._leave());
            this._box.add_child(b);
        }
        if (numbers.length < 10) {
            const plus = new St.Button({
                label: '+', style: PILL + (current !== null ? PLUS_DIM : PLUS), can_focus: false,
                y_align: 2,
            });
            plus.connect('clicked', () => this._flashNumber(this._saveNew()));
            plus.connect('enter-event', () => this._hover(current));
            plus.connect('leave-event', () => this._leave());
            this._box.add_child(plus);
        }
    }

    _flashNumber(n) {
        if (n === null)
            return;
        this._flash = n;
        if (this._flashId)
            GLib.source_remove(this._flashId);
        this._flashId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FLASH_MS, () => {
            this._flashId = 0;
            this._flash = null;
            this.update();
            return GLib.SOURCE_REMOVE;
        });
        this.update();
    }
});
