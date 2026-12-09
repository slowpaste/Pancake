// Rings round the windows the viewfinder's shot takes, as driftwm draws them
// (src/state/overlay.rs `ring_outlines`): a line RING_WIDTH wide, RING_GAP
// outside each window, following its corner radius. Windows that overlap or
// sit within RING_MERGE side by side form a group with one outline round
// its outer edge: nothing in the seams, nothing over a window of the group.
// A window outside the shot never joins a group or hides a ring.
//
// The outline is the band between two unions: `outer` (each shape grown by
// the width) less `inner` (windows grown by the gap, a bridge filling each
// seam, the square where seams cross). Pure geometry, screen pixels; no
// GNOME Shell imports, so plain gjs tests it (tests/rings.test.js).

export const RING_GAP = 3;
export const RING_WIDTH = 2;
export const RING_MERGE = 2 * (RING_GAP + RING_WIDTH) + 4;

/** Horizontal and vertical distance between rects (negative: they overlap on that axis). */
function apart(a, b) {
    return [
        Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)),
        Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)),
    ];
}

const grow = (r, d) => ({x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d});

/**
 * Shapes for the rings of `rects` (screen rects of the windows that get
 * one) with window corner `radius`: `{inner, outer}`, each a list of
 * `{x, y, w, h, r}` (r: corner radius). Draw `outer`, then clear `inner`.
 */
export function ringShapes(rects, radius) {
    const g = RING_GAP, w = RING_WIDTH;
    const innerRadius = radius > 0 ? radius + g : 0;
    const n = rects.length;
    const group = [...Array(n).keys()];
    const root = i => {
        while (group[i] !== i) {
            group[i] = group[group[i]];
            i = group[i];
        }
        return i;
    };
    const bridges = []; // {r, i, upright}
    const ext = Math.ceil(innerRadius) + g;
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const a = rects[i], b = rects[j];
            const [dx, dy] = apart(a, b);
            const sideBySide = dx <= RING_MERGE && dy < 0;
            const stacked = dy <= RING_MERGE && dx < 0;
            if (!sideBySide && !stacked)
                continue;
            group[root(i)] = root(j);
            if (sideBySide && dx > 0) {
                const [l, r] = a.x < b.x ? [a, b] : [b, a];
                const y0 = Math.max(a.y, b.y), y1 = Math.min(a.y + a.h, b.y + b.h);
                const x0 = l.x + l.w - ext, x1 = r.x + ext;
                bridges.push({r: {x: x0, y: y0 - g, w: x1 - x0, h: y1 - y0 + 2 * g}, i, upright: true});
            } else if (stacked && dy > 0) {
                const [t, u] = a.y < b.y ? [a, b] : [b, a];
                const x0 = Math.max(a.x, b.x), x1 = Math.min(a.x + a.w, b.x + b.w);
                const y0 = t.y + t.h - ext, y1 = u.y + ext;
                bridges.push({r: {x: x0 - g, y: y0, w: x1 - x0 + 2 * g, h: y1 - y0}, i, upright: false});
            }
        }
    }
    const groups = rects.map((_, i) => root(i));
    // Where an up-and-down seam crosses a sideways one, the square between
    // them is in neither bridge; filled when windows of the group lie on all
    // four sides of it (not in the inside corner of an L).
    const inside = (k, x, y) => rects.some((r, j) => {
        const q = grow(r, g);
        return groups[j] === k && x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h;
    });
    const crossings = [];
    for (const v of bridges.filter(b => b.upright)) {
        for (const h of bridges.filter(b => !b.upright)) {
            const k = groups[v.i];
            if (groups[h.i] !== k)
                continue;
            const x0 = v.r.x, x1 = v.r.x + v.r.w, y0 = h.r.y, y1 = h.r.y + h.r.h;
            const meets = v.r.y + v.r.h >= y0 - w && v.r.y <= y1 + w &&
                h.r.x + h.r.w >= x0 - w && h.r.x <= x1 + w;
            if (meets && [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].every(([x, y]) => inside(k, x, y)))
                crossings.push({x: x0, y: y0, w: x1 - x0, h: y1 - y0});
        }
    }
    const inner = [
        ...rects.map(r => ({...grow(r, g), r: innerRadius})),
        ...bridges.map(b => ({...b.r, r: 0})),
        ...crossings.map(c => ({...c, r: 0})),
    ];
    // Bridges and crossings only fill seams: grown, they would poke out of
    // the group's edge, so only the windows' rings and the bridges' ends
    // (straight across the seam) are drawn.
    const outer = [
        ...rects.map(r => ({...grow(r, g + w), r: innerRadius > 0 ? innerRadius + w : 0})),
        ...bridges.map(({r, upright}) => upright
            ? {x: r.x, y: r.y - w, w: r.w, h: r.h + 2 * w, r: 0}
            : {x: r.x - w, y: r.y, w: r.w + 2 * w, h: r.h, r: 0}),
    ];
    // Inside corners of each group's silhouette are round (driftwm's
    // inside_corners): fillets on the union of the group's outer shapes.
    const round = (innerRadius > 0 ? innerRadius + w : 0);
    const fillets = [];
    for (const k of new Set(groups)) {
        const shape = [
            ...rects.filter((_, j) => groups[j] === k).map(r => grow(r, g + w)),
            ...outer.slice(n).filter((_, b) => groups[bridges[b].i] === k),
        ];
        fillets.push(...insideCorners(shape, round, w));
    }
    return {inner, outer, fillets};
}

/**
 * Inside corners of the union of `shape` (rects): grid points with exactly
 * three of the four cells round them covered. Each gets a fillet
 * `{x, y, sx, sy, r}`: the corner, the open quadrant's direction and the
 * radius, `round` or less where an edge running from the corner is shorter
 * than twice that; none at `width` or under. The ring's line rounds the
 * corner on a circle about (x + sx r, y + sy r): radius r outside, r + width
 * inside.
 */
export function insideCorners(shape, round, width) {
    const uniq = a => [...new Set(a.map(v => Math.round(v * 1000) / 1000))].sort((p, q) => p - q);
    const xs = uniq(shape.flatMap(r => [r.x, r.x + r.w]));
    const ys = uniq(shape.flatMap(r => [r.y, r.y + r.h]));
    const nx = xs.length, ny = ys.length;
    if (nx < 3 || ny < 3)
        return [];
    const covered = [];
    for (let i = 0; i < nx - 1; i++) {
        covered.push([]);
        for (let j = 0; j < ny - 1; j++) {
            const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
            covered[i].push(shape.some(r => r.x < cx && cx < r.x + r.w && r.y < cy && cy < r.y + r.h));
        }
    }
    const cell = (i, j, sx, sy) => {
        const ci = sx < 0 ? i - 1 : i, cj = sy < 0 ? j - 1 : j;
        return ci >= 0 && cj >= 0 && ci < nx - 1 && cj < ny - 1 && covered[ci][cj];
    };
    const out = [];
    for (let i = 1; i < nx - 1; i++) {
        for (let j = 1; j < ny - 1; j++) {
            const open = [[-1, -1], [1, -1], [-1, 1], [1, 1]].filter(([sx, sy]) => !cell(i, j, sx, sy));
            if (open.length !== 1)
                continue;
            const [sx, sy] = open[0];
            // How far each edge of the notch runs from the corner.
            let alongX = 0;
            for (let a = i; cell(a, j, sx, -sy) && !cell(a, j, sx, sy);) {
                const next = a + sx;
                alongX += Math.abs(xs[next] - xs[a]);
                if (next === 0 || next === nx - 1)
                    break;
                a = next;
            }
            let alongY = 0;
            for (let b = j; cell(i, b, -sx, sy) && !cell(i, b, sx, sy);) {
                const next = b + sy;
                alongY += Math.abs(ys[next] - ys[b]);
                if (next === 0 || next === ny - 1)
                    break;
                b = next;
            }
            const r = Math.min(round, alongX / 2, alongY / 2);
            if (r > width)
                out.push({x: xs[i], y: ys[j], sx, sy, r});
        }
    }
    return out;
}

/** The box round `shapes` ({x, y, w, h}), or null. */
export function boundsOf(shapes) {
    if (shapes.length === 0)
        return null;
    const x0 = Math.min(...shapes.map(s => s.x)), y0 = Math.min(...shapes.map(s => s.y));
    const x1 = Math.max(...shapes.map(s => s.x + s.w)), y1 = Math.max(...shapes.map(s => s.y + s.h));
    return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}
