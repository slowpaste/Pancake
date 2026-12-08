// Run: gjs -m gnome/extension/tests/core.test.js
// pancake-core through WebAssembly, as the extension loads it: the stage
// cases of driftwm's shot_nav tests, plus selection, tiling and framing.
import {Stage, settleStage, freeformZoom, mapBelow, rescale, selectShot, tileInView,
    leastMotionFrame} from '../pancake@pancake.dev/core.js';

let failed = 0;
const eq = (a, b, what) => {
    const sa = JSON.stringify(a), sb = JSON.stringify(b);
    if (sa !== sb) {
        failed++;
        print(`FAIL ${what}: ${sa} !== ${sb}`);
    }
};
const near = (a, b, what) => eq(Math.abs(a - b) < 1e-9, true, `${what} (${a} vs ${b})`);

const {TILED, VIEWFINDER, FREEFORM, MAP} = Stage;
const vf = 0.6;
eq(settleStage(TILED, 0.93, vf, 0), TILED, 'stay tiled');
eq(settleStage(TILED, 0.8, vf, 0), VIEWFINDER, 'out of tiled');
eq(settleStage(VIEWFINDER, 0.7, vf, 0), TILED, 'into tiled');
eq(settleStage(VIEWFINDER, 0.55, vf, 0), VIEWFINDER, 'stay viewfinder');
eq(settleStage(VIEWFINDER, 0.45, vf, 0), MAP, 'to map');
eq(settleStage(MAP, 0.7, vf, 0), VIEWFINDER, 'map to viewfinder');
eq(settleStage(MAP, 0.9, vf, 0), TILED, 'map to tiled');
near(mapBelow(vf), 0.5, 'map below');
near(rescale(vf, 0.4), 0.4, 'rescale');
near(freeformZoom(vf, 0.3), Math.sqrt(0.15), 'freeform zoom');
eq(settleStage(VIEWFINDER, 0.45, vf, 0.3), FREEFORM, 'to freeform');
eq(settleStage(FREEFORM, 0.25, vf, 0.3), MAP, 'freeform to overview');
eq(freeformZoom(vf, 0.5), null, 'no freeform range');

// Selection: most of it in, or a real piece of the picture; slivers out.
const frame = {x: 0, y: 0, w: 1600, h: 1000};
eq(selectShot(frame, [
    {x: 100, y: 100, w: 600, h: 400},     // inside
    {x: 1500, y: 100, w: 600, h: 400},    // a sliver
    {x: 800, y: 400, w: 1600, h: 1200},   // 30% of the frame, 25% of itself
]), [0, 2], 'select shot');

// Tiling: a pile of four becomes a 2x2 grid filling the view less the inset.
const pile = [0, 1, 2, 3].map(i => ({x: 200 + 30 * i, y: 200 + 30 * i, w: 800, h: 500}));
const tiles = tileInView(pile, [], frame, 8, 8);
eq(tiles.length, 4, 'pile tiles');
eq(tiles.every(t => Math.abs(t.w - 788) < 1 && Math.abs(t.h - 488) < 1), true,
    `pile is a grid ${JSON.stringify(tiles)}`);

// Framing: two windows already laid out as halves of a frame stay put.
const view = {x: 3000, y: 2000, w: 1600, h: 1000};
const halves = tileInView([{x: 3000, y: 2000, w: 700, h: 900}, {x: 3800, y: 2000, w: 700, h: 900}],
    [], view, 8, 8);
const f = leastMotionFrame(halves, [], [], {w: 1600, h: 1000}, 8, 8);
eq([Math.round(f.x), Math.round(f.y)], [3000, 2000], 'halves frame in place');
eq(leastMotionFrame([], [], [], {w: 1600, h: 1000}, 8, 8), null, 'empty set');

print(failed ? `${failed} failed` : 'all passed');
if (failed)
    imports.system.exit(1);
