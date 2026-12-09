// Live snapping while a window is dragged, so the window shows where it
// will land before it is let go. Two styles:
// - 'resist' (GNOME's edge resistance, mutter's edge-resistance.c): an edge
//   that reaches a stop halts there until the pointer is a threshold past it
//   (16 screen px for windows and sizes, 32 for screen cells, as GNOME's
//   window and screen edges); moving away is never held, and nothing pulls.
// - 'magnet' (driftwm's layout/snap.rs `update_axis` / `update_edge`): an
//   edge within reach of a stop jumps to it and holds until the pointer
//   pulls `breakForce` past it either way; then that stop rests until the
//   pointer is clear of it.
//
// Stops, as Pancake's tabletop offers them:
// - a neighbour level with the window (overlapping on the other axis): its
//   edges a gap off (side by side);
// - a neighbour just off that span (within gap + reach): its edges aligned;
// - screen cells from the table's grid origin, inset as the tiler insets;
// - resizing, the preset sizes (⅓ ½ ⅔ 1 of a screen across, ½ 1 down).
//
// Rects are {x, y, w, h} in table (real) coordinates.

const LOW = 0, HIGH = 1;

/**
 * Every stop along one axis: {line: LOW|HIGH, at, contact}. `at` is where
 * the window's line lands, `contact` what a drag measures its reach from.
 */
function stops(r, horizontal, o) {
    const [lo, ext, plo, pext] = horizontal ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'];
    const out = [];
    const pLow = r[plo], pHigh = r[plo] + r[pext];
    for (const q of o.others) {
        const qLow = q[lo], qHigh = q[lo] + q[ext];
        const qpLow = q[plo], qpHigh = q[plo] + q[pext];
        const overlap = pHigh > qpLow && qpHigh > pLow;
        const apart = Math.max(qpLow - pHigh, pLow - qpHigh);
        if (overlap) {
            out.push({line: HIGH, at: qLow - o.gap, contact: qLow, kind: 'window'});
            out.push({line: LOW, at: qHigh + o.gap, contact: qHigh, kind: 'window'});
        } else if (apart < o.gap + o.threshold) {
            out.push({line: LOW, at: qLow, contact: qLow, kind: 'window'});
            out.push({line: HIGH, at: qHigh, contact: qHigh, kind: 'window'});
        }
    }
    // Screen cells near the window.
    const T = horizontal ? o.cell.w : o.cell.h, base = horizontal ? o.origin.x : o.origin.y;
    const k0 = Math.floor((r[lo] - base) / T), k1 = Math.floor((r[lo] + r[ext] - base) / T);
    for (let k = k0 - 1; k <= k1 + 1; k++) {
        const a = base + k * T + o.inset, b = base + (k + 1) * T - o.inset;
        out.push({line: LOW, at: a, contact: a, kind: 'cell'});
        out.push({line: HIGH, at: b, contact: b, kind: 'cell'});
    }
    return out;
}

/** driftwm's hold / break / cooldown for one axis or edge. `find(natural)` → snapped or null. */
function update(s, natural, o, find) {
    if (s.held) {
        const {at, engage} = s.held;
        const [retreat, overshoot] = at > engage
            ? [engage - natural, natural - at]
            : [natural - engage, at - natural];
        if (retreat >= o.breakForce || overshoot >= o.breakForce) {
            s.cooldown = at;
            s.held = null;
            return natural;
        }
        return at;
    }
    if (s.cooldown !== null && Math.abs(natural - s.cooldown) > o.threshold)
        s.cooldown = null;
    if (s.cooldown === null) {
        const at = find(natural);
        if (at !== null) {
            s.held = {at, engage: natural};
            return at;
        }
    }
    return natural;
}

/**
 * GNOME's resistance for one axis or edge: `cands` are positions [at,
 * threshold] for what is being placed (an origin or an edge). Coming from
 * natural `prev` to `natural`, the first one crossed holds the place until
 * the pointer is its threshold past it; going back lets go at once.
 */
function resist(s, natural, cands) {
    const prev = s.prev ?? natural;
    s.prev = natural;
    if (s.held) {
        const {at, dir, threshold} = s.held;
        const past = (natural - at) * dir;
        if (past > 0 && past < threshold)
            return at;
        s.held = null;
        return natural;
    }
    if (natural === prev)
        return natural;
    const dir = natural > prev ? 1 : -1;
    let first = null;
    for (const [at, threshold] of cands) {
        // Crossed this step, moving toward it (not the one it starts on).
        if ((at - prev) * dir > 0 && (natural - at) * dir >= 0 && (!first || (at - prev) * dir < (first[0] - prev) * dir))
            first = [at, threshold];
    }
    if (first && (natural - first[0]) * dir < first[1]) {
        s.held = {at: first[0], dir, threshold: first[1]};
        return first[0];
    }
    return natural;
}

function nearest(cands, threshold) {
    let best = null, bd = threshold;
    for (const [at, d] of cands) {
        if (d < bd)
            [best, bd] = [at, d];
    }
    return best;
}

export class DragSnap {
    /**
     * @param {object} o others (rects), gap, inset, origin {x, y} (grid),
     *   cell {w, h} (one screen), presets(axis 'w'|'h') → sizes, zoom
     */
    constructor(o) {
        // driftwm's snap distance and break force; GNOME's resistance for
        // window edges and screen edges (here: screen cells). Screen px.
        this.o = {mode: 'resist', ...o, threshold: 24 / o.zoom, breakForce: 32 / o.zoom,
            resistWindow: 16 / o.zoom, resistCell: 32 / o.zoom};
        this.x = {held: null, cooldown: null};
        this.y = {held: null, cooldown: null};
    }

    /** Where a window the pointer puts at `r` is shown: {x, y}. */
    move(r) {
        const o = this.o;
        if (o.mode === 'resist') {
            const axis = (horizontal, s, natural, rect) => {
                const ext = horizontal ? rect.w : rect.h;
                return resist(s, natural, stops(rect, horizontal, {...o, threshold: o.resistWindow})
                    .map(st => [st.at - (st.line === LOW ? 0 : ext), st.kind === 'cell' ? o.resistCell : o.resistWindow]));
            };
            const x = axis(true, this.x, r.x, r);
            const y = axis(false, this.y, r.y, {...r, x});
            return {x: Math.round(x), y: Math.round(y)};
        }
        const axis = (horizontal, s, natural, rect) => update(s, natural, o, nat => {
            const ext = horizontal ? rect.w : rect.h;
            return nearest(stops(rect, horizontal, o).map(st => {
                const shift = st.line === LOW ? 0 : ext;
                return [st.at - shift, Math.abs(nat + shift - st.contact)];
            }), o.threshold);
        });
        // The other axis's span as shown, so a held edge can't spawn a corner snap.
        const ry = this.y.held ? {...r, y: this.y.held.at} : r;
        const x = axis(true, this.x, r.x, ry);
        const y = axis(false, this.y, r.y, {...r, x});
        return {x: Math.round(x), y: Math.round(y)};
    }

    /**
     * Where a resize the pointer makes `r` lands: {x, y, w, h}. `dirs` are
     * mutter's edge bits (W 0x1000, E 0x2000, S 0x4000, N 0x8000); the edges
     * not dragged stay put.
     */
    resize(r, dirs) {
        const o = this.o;
        const out = {...r};
        const edge = (horizontal, high, s) => {
            const [lo, ext] = horizontal ? ['x', 'w'] : ['y', 'h'];
            const fixed = high ? out[lo] : out[lo] + out[ext];
            const natural = high ? out[lo] + out[ext] : out[lo];
            const line = high ? HIGH : LOW;
            if (o.mode === 'resist') {
                const cands = stops(out, horizontal, {...o, threshold: o.resistWindow}).filter(st => st.line === line)
                    .map(st => [st.at, st.kind === 'cell' ? o.resistCell : o.resistWindow]);
                for (const p of o.presets(ext))
                    cands.push([high ? fixed + p : fixed - p, o.resistWindow]);
                const snapped = resist(s, natural, cands);
                const size = Math.max(1, Math.round(high ? snapped - fixed : fixed - snapped));
                out[ext] = size;
                out[lo] = high ? fixed : fixed - size;
                return;
            }
            const snapped = update(s, natural, o, nat => {
                const cands = stops(out, horizontal, o).filter(st => st.line === line)
                    .map(st => [st.at, Math.abs(nat - st.contact)]);
                for (const p of o.presets(ext)) {
                    const at = high ? fixed + p : fixed - p;
                    cands.push([at, Math.abs(nat - at)]);
                }
                return nearest(cands, o.threshold);
            });
            const size = Math.max(1, Math.round(high ? snapped - fixed : fixed - snapped));
            out[ext] = size;
            out[lo] = high ? fixed : fixed - size;
        };
        if (dirs & 0x2000)
            edge(true, true, this.x);
        else if (dirs & 0x1000)
            edge(true, false, this.x);
        if (dirs & 0x4000)
            edge(false, true, this.y);
        else if (dirs & 0x8000)
            edge(false, false, this.y);
        return out;
    }
}
