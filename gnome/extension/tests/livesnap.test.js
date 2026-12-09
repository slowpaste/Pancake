// Run: gjs -m gnome/extension/tests/livesnap.test.js
// Live drag snapping (livesnap.js, driftwm's hold / break / cooldown).
import {DragSnap} from '../pancake@pancake.dev/livesnap.js';

let failed = 0;
const ok = (c, what) => {
    if (!c) {
        failed++;
        print(`FAIL ${what}`);
    }
};
// One neighbour; screens of 1920×1080 from the origin; gap and inset 8.
const mk = (zoom = 1, mode = 'magnet') => new DragSnap({others: [{x: 1000, y: 100, w: 400, h: 300}], gap: 8,
    inset: 8, origin: {x: 0, y: 0}, cell: {w: 1920, h: 1080}, presets: e => (e === 'w' ? [632, 952] : [524]),
    zoom, mode});
const win = x => ({x, y: 120, w: 420, h: 200});

let s = mk();
ok(s.move(win(400)).x === 400, 'out of reach: where the pointer puts it');
ok(s.move(win(560)).x === 572, 'within reach: a gap off the neighbour');
ok(s.move(win(590)).x === 572, 'held while pushed less than the break force');
ok(s.move(win(610)).x === 610, 'let go past the break force');
ok(s.move(win(575)).x === 575, 'the stop it left rests until the pointer is clear of it');
ok(s.move(win(400)).x === 400 && s.move(win(560)).x === 572, 'caught again after leaving its reach');

s = mk();
ok(s.move(win(560 - 80)).x === 480, 'reach is in screen px: zoom 1, 80 px off is free');
s = mk(0.4);
ok(s.move(win(560 - 30)).x === 572, 'zoomed out to 40%: 30 table px off is within 24 screen px');

s = mk();
const r = s.resize({x: 8, y: 500, w: 940, h: 300}, 0x2000);
ok(r.w === 952 && r.x === 8, 'resizing the right edge: the half-screen preset, left edge kept');
const l = mk().resize({x: 100, y: 500, w: 640, h: 300}, 0x1000);
ok(l.w === 632 && l.x + l.w === 740, 'resizing the left edge: a third of a screen, right edge kept');

s = mk();
ok(s.move({x: 200, y: 20, w: 300, h: 200}).y === 8, 'a screen cell\'s inset edge');
s = mk();
ok(s.move({x: 200, y: 515, w: 300, h: 200}).y === 515 && s.move({x: 1010, y: 410, w: 300, h: 200}).x === 1000,
    'below the neighbour: left edges aligned');

// Resist (GNOME's edge resistance): nothing until the edge gets there.
const rs = (zoom = 1) => mk(zoom, 'resist');
s = rs();
ok(s.move(win(540)).x === 540 && s.move(win(565)).x === 565, 'resist: no pull before the edge arrives');
ok(s.move(win(580)).x === 572, 'resist: stops where its right edge meets a gap off the neighbour');
ok(s.move(win(585)).x === 572, '  held while pushed less than 16 px past');
ok(s.move(win(589)).x === 589, '  goes on once 16 px past');
s = rs();
s.move(win(580 - 40));
s.move(win(580));
ok(s.move(win(560)).x === 560, 'resist: moving back away lets go at once');
s = rs();
s.move(win(500));
ok(s.move(win(700)).x === 700, 'resist: a fast move far past goes straight through');
s = rs(0.5);
s.move(win(540));
ok(s.move(win(600)).x === 572 && s.move(win(600)).x === 572 && s.move(win(605)).x === 605,
    'resist at 50%: 16 screen px are 32 table px');
s = rs();
s.move({x: 200, y: 60, w: 300, h: 200});
ok(s.move({x: 200, y: 0, w: 300, h: 200}).y === 8 && s.move({x: 200, y: -20, w: 300, h: 200}).y === 8 &&
    s.move({x: 200, y: -30, w: 300, h: 200}).y === -30, 'resist: a screen cell holds 32 px (as GNOME\'s screen edges)');
s = rs();
s.resize({x: 8, y: 500, w: 900, h: 300}, 0x2000);
ok(s.resize({x: 8, y: 500, w: 960, h: 300}, 0x2000).w === 952, 'resist: a resize stops at the half-screen preset');

if (failed > 0) {
    print(`${failed} failed`);
    imports.system.exit(1);
}
print('livesnap: all passed');
