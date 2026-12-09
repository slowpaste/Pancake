// Windows glide between rects instead of jumping (tiling on zoom-in,
// going home on letting go, tile swaps, joining and leaving a shot).
//
// A window's real move is immediate but its resize lands only when the
// client commits, at a time the compositor doesn't choose. So the glide
// doesn't animate the window's real geometry: each frame it works out where
// the window should appear (eased from where it appeared when the move
// began to its new rect) and transforms the window actor from wherever it
// really is now onto that, whether the client has committed yet or not.
// The content stretches for the moment of the glide, as GNOME's own
// maximize animation does. Rects are table (window group) coordinates.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

const DURATION_MS = 280;
/** How long to wait for a client that hasn't committed its new size. */
const LATE_MS = 400;

const easeOutCubic = t => 1 - (1 - t) ** 3;
const lerp = (a, b, t) => a + (b - a) * t;

export class Morph {
    /** `onFrame`: called after each frame's transforms (outlines follow). */
    constructor(onFrame = null) {
        this._onFrame = onFrame;
        this._glides = new Map(); // MetaWindow -> {from, to, start}
        this._timeline = new Clutter.Timeline({actor: global.stage, duration: 1000, repeat_count: -1});
        this._timeline.connect('new-frame', () => this._tick());
    }

    destroy() {
        this.stopAll();
        this._timeline.stop();
        this._timeline = null;
    }

    /** Where `w` appears now (its glide's current rect, else its frame rect). */
    shown(w) {
        const g = this._glides.get(w);
        if (g)
            return this._at(g, GLib.get_monotonic_time());
        const r = w.get_frame_rect();
        return {x: r.x, y: r.y, w: r.width, h: r.height};
    }

    /**
     * `w` is about to be moved to `to`: glide there from where it appears
     * now. Call before the move.
     */
    begin(w, to) {
        const from = this.shown(w);
        if (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1 &&
            Math.abs(from.w - to.w) < 1 && Math.abs(from.h - to.h) < 1) {
            this.stop(w);
            return;
        }
        if (!w.get_compositor_private())
            return;
        if (!this._glides.has(w))
            w.connectObject('unmanaging', () => this.stop(w), this);
        this._glides.set(w, {from, to: {...to}, start: GLib.get_monotonic_time()});
        if (!this._timeline.is_playing())
            this._timeline.start();
        this._tick();
    }

    /** The table moved under every window by (dx, dy) (a re-base): glides move with it. */
    shift(dx, dy) {
        for (const g of this._glides.values()) {
            g.from = {...g.from, x: g.from.x + dx, y: g.from.y + dy};
            g.to = {...g.to, x: g.to.x + dx, y: g.to.y + dy};
        }
        this._tick();
    }

    stop(w) {
        if (!this._glides.delete(w))
            return;
        w.disconnectObject(this);
        const a = w.get_compositor_private();
        if (a) {
            a.set_scale(1, 1);
            a.set_translation(0, 0, 0);
        }
    }

    stopAll() {
        for (const w of [...this._glides.keys()])
            this.stop(w);
    }

    _at(g, now) {
        const t = easeOutCubic(Math.min(1, (now - g.start) / (DURATION_MS * 1000)));
        return {
            x: lerp(g.from.x, g.to.x, t), y: lerp(g.from.y, g.to.y, t),
            w: lerp(g.from.w, g.to.w, t), h: lerp(g.from.h, g.to.h, t),
        };
    }

    _tick() {
        const now = GLib.get_monotonic_time();
        for (const [w, g] of [...this._glides]) {
            const a = w.get_compositor_private();
            if (!a) {
                this.stop(w);
                continue;
            }
            // GNOME animates the actor itself (minimize, unminimize): let it.
            if (a.get_transition('scale-x') || a.get_transition('translation-x') ||
                a.get_transition('scale-y') || a.get_transition('translation-y')) {
                this._glides.delete(w);
                w.disconnectObject(this);
                continue;
            }
            const f = w.get_frame_rect();
            const real = {x: f.x, y: f.y, w: f.width, h: f.height};
            const v = this._at(g, now);
            const elapsed = (now - g.start) / 1000;
            const arrived = Math.abs(real.x - g.to.x) < 1 && Math.abs(real.y - g.to.y) < 1 &&
                Math.abs(real.w - g.to.w) < 1 && Math.abs(real.h - g.to.h) < 1;
            if (elapsed >= DURATION_MS && (arrived || elapsed >= DURATION_MS + LATE_MS)) {
                this.stop(w);
                continue;
            }
            // Map the frame rect as it really is onto `v`: the actor's origin
            // is its buffer rect's (shadows and invisible borders round the
            // frame), scaled about that origin.
            const sx = real.w > 0 ? v.w / real.w : 1, sy = real.h > 0 ? v.h / real.h : 1;
            const ax = a.x, ay = a.y;
            a.set_pivot_point(0, 0);
            a.set_scale(sx, sy);
            a.set_translation(v.x - ax - (real.x - ax) * sx, v.y - ay - (real.y - ay) * sy, 0);
        }
        if (this._glides.size === 0)
            this._timeline.stop();
        this._onFrame?.();
    }
}
