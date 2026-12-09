// The table in miniature, under the top bar's frame numbers (driftwm's
// bar minimap, bar/pancake-bar): every window at home as a live clone,
// saved frames tinted and outlined with their number, the view dashed.
// Hovering a number lights its frame; click a window = go to it (its
// shot), click a frame's empty part = go to that frame.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

const WIDTH = 380;
const MAX_HEIGHT = 260;
const PAD = 10;
const ACCENT = [0.40, 0.64, 1.0];

export const Minimap = GObject.registerClass(
class Minimap extends St.Widget {
    /**
     * `table()` answers what to draw, in table coords:
     * `{windows: [{w, r}], frames: [{n, r}], view: r}` (r = {x, y, w, h});
     * `focus(w)` and `go(n)` act on a click.
     */
    _init({table, focus, go}) {
        super._init({
            reactive: true,
            style: 'background-color: rgba(30,30,30,0.96); border-radius: 14px;' +
                'box-shadow: 0 4px 16px rgba(0,0,0,0.45);',
            clip_to_allocation: true,
        });
        this._table = table;
        this._focus = focus;
        this._go = go;
        this.hot = null; // the frame number lit
        this._under = new St.DrawingArea();
        this._under.connect('repaint', a => this._paint(a, false));
        this._over = new St.DrawingArea();
        this._over.connect('repaint', a => this._paint(a, true));
        this._clones = new Map(); // MetaWindow -> Clutter.Clone
        this._cloneLayer = new Clutter.Actor();
        this.add_child(this._under);
        this.add_child(this._cloneLayer);
        this.add_child(this._over);
        this._map = null;
        this.connect('button-release-event', (_a, e) => this._clicked(e));
        this.connect('destroy', () => this._clones.clear());
    }

    /** Lay out from the table as it is now (call often while shown). */
    refresh() {
        const t = this._table();
        this._data = t;
        const rects = [...t.windows.map(x => x.r), ...t.frames.map(f => f.r), t.view];
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const r of rects) {
            x0 = Math.min(x0, r.x);
            y0 = Math.min(y0, r.y);
            x1 = Math.max(x1, r.x + r.w);
            y1 = Math.max(y1, r.y + r.h);
        }
        const tw = Math.max(1, x1 - x0), th = Math.max(1, y1 - y0);
        const s = Math.min((WIDTH - 2 * PAD) / tw, (MAX_HEIGHT - 2 * PAD) / th);
        const h = Math.round(th * s + 2 * PAD);
        const ox = (WIDTH - tw * s) / 2;
        this._map = {x0, y0, s, ox, oy: PAD};
        this.set_size(WIDTH, h);
        for (const a of [this._under, this._over]) {
            a.set_size(WIDTH, h);
            a.queue_repaint();
        }
        this._layoutClones(t.windows);
    }

    _toMap(r) {
        const m = this._map;
        return {x: m.ox + (r.x - m.x0) * m.s, y: m.oy + (r.y - m.y0) * m.s, w: r.w * m.s, h: r.h * m.s};
    }

    _layoutClones(windows) {
        const keep = new Set(windows.map(x => x.w));
        for (const [w, c] of [...this._clones]) {
            if (!keep.has(w)) {
                c.destroy();
                this._clones.delete(w);
            }
        }
        for (const {w, r} of windows) {
            const actor = w.get_compositor_private();
            if (!actor)
                continue;
            let c = this._clones.get(w);
            if (!c) {
                c = new Clutter.Clone({source: actor});
                this._clones.set(w, c);
                this._cloneLayer.add_child(c);
            }
            // The clone shows the whole actor (shadows too): map the window's
            // frame onto its home rect, so a tile's picture takes the home's shape.
            const fr = w.get_frame_rect(), br = w.get_buffer_rect();
            const m = this._toMap(r);
            const sx = m.w / Math.max(1, fr.width), sy = m.h / Math.max(1, fr.height);
            const [aw, ah] = actor.get_size();
            c.set_position(m.x + (br.x - fr.x) * sx, m.y + (br.y - fr.y) * sy);
            c.set_size(aw * sx, ah * sy);
            this._cloneLayer.set_child_above_sibling(c, null);
        }
    }

    _paint(area, over) {
        const cr = area.get_context();
        const t = this._data;
        if (!t || !this._map) {
            cr.$dispose();
            return;
        }
        const [ar, ag, ab] = ACCENT;
        const rect = r => {
            const m = this._toMap(r);
            cr.rectangle(m.x, m.y, m.w, m.h);
            return m;
        };
        if (!over) {
            // Dot grid, then the frames' tint under the windows.
            cr.setSourceRGBA(1, 1, 1, 0.07);
            const [w, h] = area.get_surface_size();
            for (let y = 6; y < h; y += 12) {
                for (let x = 6; x < w; x += 12) {
                    cr.rectangle(x, y, 1.5, 1.5);
                }
            }
            cr.fill();
            for (const f of t.frames) {
                cr.setSourceRGBA(ar, ag, ab, f.n === this.hot ? 0.30 : 0.12);
                rect(f.r);
                cr.fill();
            }
        } else {
            cr.setLineWidth(1.5);
            for (const f of t.frames) {
                cr.setSourceRGBA(ar, ag, ab, f.n === this.hot ? 1 : 0.65);
                const m = rect(f.r);
                cr.stroke();
                // The number, a badge in the corner.
                cr.setSourceRGBA(ar, ag, ab, 1);
                cr.rectangle(m.x, m.y, 16, 14);
                cr.fill();
                cr.setSourceRGBA(1, 1, 1, 1);
                cr.selectFontFace('Sans', 0, 1);
                cr.setFontSize(10);
                cr.moveTo(m.x + 5, m.y + 11);
                cr.showText(`${f.n % 10}`);
            }
            cr.setSourceRGBA(1, 1, 1, 0.85);
            cr.setDash([4, 3], 0);
            rect(t.view);
            cr.stroke();
        }
        cr.$dispose();
    }

    _clicked(event) {
        const [sx, sy] = event.get_coords();
        const [ok, x, y] = this.transform_stage_point(sx, sy);
        if (!ok || !this._data)
            return Clutter.EVENT_PROPAGATE;
        const inside = r => {
            const m = this._toMap(r);
            return x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h;
        };
        const w = [...this._data.windows].reverse().find(o => inside(o.r));
        if (w) {
            this._focus(w.w);
            return Clutter.EVENT_STOP;
        }
        const f = this._data.frames.find(o => inside(o.r));
        if (f)
            this._go(f.n);
        return Clutter.EVENT_STOP;
    }
});
