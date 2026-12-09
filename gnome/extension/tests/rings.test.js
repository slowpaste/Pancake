// Run: gjs -m gnome/extension/tests/rings.test.js
// Ring outlines (rings.js): one outline per group, nothing in the seams.
import {ringShapes, insideCorners, RING_GAP, RING_WIDTH} from '../pancake@pancake.dev/rings.js';

let failed = 0;
const ok = (c, what) => {
    if (!c) {
        failed++;
        print(`FAIL ${what}`);
    }
};
const inAny = (list, x, y) => list.some(s => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h);
/** Whether point (x, y) is drawn: in an outer shape, not in an inner one (corners ignored). */
const drawn = (sh, x, y) => inAny(sh.outer, x, y) && !inAny(sh.inner, x, y);

const g = RING_GAP, w = RING_WIDTH;
// A lone window: line on all four sides, nothing over the window.
let sh = ringShapes([{x: 100, y: 100, w: 200, h: 100}], 0);
ok(drawn(sh, 100 - g - 1, 150), 'lone: left line');
ok(drawn(sh, 300 + g + 1, 150), 'lone: right line');
ok(!drawn(sh, 150, 150), 'lone: window clear');
ok(!drawn(sh, 100 - g - w - 1, 150), 'lone: nothing past the line');

// Two side by side, 8 px apart: no line in the seam, straight lines across it.
sh = ringShapes([{x: 100, y: 100, w: 200, h: 100}, {x: 308, y: 100, w: 200, h: 100}], 8);
ok(!drawn(sh, 304, 150), 'seam: clear');
ok(!drawn(sh, 302, 150) && !drawn(sh, 306, 150), 'seam: no ring lines');
ok(drawn(sh, 304, 100 - g - 1), 'seam: top line runs across');
ok(drawn(sh, 304, 200 + g + 1), 'seam: bottom line runs across');

// Far apart: two separate rings, nothing between.
sh = ringShapes([{x: 100, y: 100, w: 200, h: 100}, {x: 400, y: 100, w: 200, h: 100}], 8);
ok(!drawn(sh, 350, 100 - g - 1), 'apart: nothing between');
ok(drawn(sh, 400 - g - 1, 150), 'apart: second ring whole');

// A 2×2 grid: the cross between the four is clear.
const q = (x, y) => ({x, y, w: 200, h: 100});
sh = ringShapes([q(100, 100), q(308, 100), q(100, 208), q(308, 208)], 8);
ok(!drawn(sh, 304, 204), 'grid: crossing clear');
ok(!drawn(sh, 200, 204) && !drawn(sh, 304, 150), 'grid: seams clear');

// Overlapping windows: one outline round both, none over the overlap.
sh = ringShapes([{x: 100, y: 100, w: 200, h: 200}, {x: 200, y: 200, w: 200, h: 200}], 0);
ok(!drawn(sh, 300 + g + 1, 250), 'overlap: no ring over the other window');
ok(drawn(sh, 400 + g + 1, 250), 'overlap: outer edge drawn');

print(failed ? `${failed} failed` : 'rings: all passed');
// Inside corners: an L (offset step) has one, a lone window none.
ok(insideCorners([{x: 0, y: 0, w: 100, h: 50}], 10, 2).length === 0, 'fillet: lone window none');
let f = insideCorners([{x: 0, y: 0, w: 100, h: 50}, {x: 0, y: 50, w: 200, h: 50}], 10, 2);
ok(f.length === 1 && f[0].x === 100 && f[0].y === 50 && f[0].sx === 1 && f[0].sy === -1 && f[0].r === 10,
    `fillet: L step at (100, 50) opening up-right, r 10 (${JSON.stringify(f)})`);
f = insideCorners([{x: 0, y: 0, w: 100, h: 50}, {x: 0, y: 50, w: 106, h: 50}], 10, 2);
ok(f.length === 1 && f[0].r === 3, `fillet: a short step limits the radius (${JSON.stringify(f)})`);
ok(insideCorners([{x: 0, y: 0, w: 100, h: 50}, {x: 0, y: 50, w: 103, h: 50}], 10, 2).length === 0,
    'fillet: none at the line width or under');
sh = ringShapes([{x: 100, y: 100, w: 200, h: 100}, {x: 100, y: 208, w: 400, h: 100}], 12);
ok(sh.fillets.length === 1, `ringShapes: the stacked L gets one fillet (${sh.fillets.length})`);
if (failed)
    imports.system.exit(1);
