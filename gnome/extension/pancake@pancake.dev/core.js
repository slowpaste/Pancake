// pancake-core, the logic driftwm's Pancake uses too (shot selection, the
// pile-aware tiler, framing, stage settling), compiled to WebAssembly from
// the driftwm fork's `pancake-core` crate (see ../../core-wasm). One JSON
// request in, one JSON answer out. No GNOME Shell imports, so plain gjs
// can test it (tests/core.test.js).
//
// Rects are {x, y, w, h}.

import GLib from 'gi://GLib';

const dir = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const [, bytes] = GLib.file_get_contents(GLib.build_filenamev([dir, 'pancake_core.wasm']));
const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function call(op, args) {
    const req = encoder.encode(JSON.stringify({op, ...args}));
    const ptr = wasm.pancake_alloc(req.length);
    new Uint8Array(wasm.memory.buffer, ptr, req.length).set(req);
    const len = wasm.pancake_call(ptr, req.length);
    const answer = JSON.parse(decoder.decode(
        new Uint8Array(wasm.memory.buffer, wasm.pancake_answer(), len)));
    if (answer !== null && typeof answer === 'object' && 'error' in answer)
        throw new Error(`pancake-core ${op}: ${answer.error}`);
    return answer;
}

/** The stages, tightest first (pancake-core's `TouchStage`). */
export const Stage = Object.freeze({
    TILED: 'tiled',
    VIEWFINDER: 'viewfinder',
    FREEFORM: 'freeform',
    /** The Overview: free zoom below `interactMin`. */
    MAP: 'map',
});

/** A zoom tuned for a 0.6 viewfinder, moved to the same log-zoom place for `vf`. */
export const rescale = (zoom, vf) => call('rescale', {zoom, vf});
/** Below this zoom a released pinch leaves the viewfinder. */
export const mapBelow = vf => call('map_below', {vf});
/** The zoom Freeform settles at, or null with no Freeform range. */
export const freeformZoom = (vf, interactMin) =>
    call('freeform_zoom', {vf, interact_min: interactMin});
/** The stage a pinch begun in `start` settles into, released at `zoom`. */
export const settleStage = (start, zoom, vf, interactMin) =>
    call('settle_stage', {start, zoom, vf, interact_min: interactMin});

/** Indices of `rects` in the picture `frame` takes (most of it in, or a fifth of the frame). */
export const selectShot = (frame, rects) => call('select_shot', {frame, rects});

/**
 * Tile `rects` (stacking order bottom to top; `mins` client minimum sizes or
 * []) into `view` less `inset`, `gap` apart: one tile per rect, in order.
 */
export const tileInView = (rects, mins, view, inset, gap) =>
    call('tile_in_view', {rects, mins, view, inset, gap});

/**
 * The frame of `size` ({w, h}) the set `rects` is shot in: where tiling
 * moves it least, clear of `strays` (windows left out); null when empty.
 */
export const leastMotionFrame = (rects, mins, strays, size, inset, gap) =>
    call('least_motion_frame', {rects, mins, strays, size, inset, gap});

/**
 * Where a swipe heading `dir` ({x, y}, the way the view moves) from the
 * locked shot goes: `{shot: [indices], frame}`, `{empty: frame}` (the empty
 * screen next door), or null. `frame` is the current shot's frame, framed
 * from its windows at home; `current` its windows (indices into `rects`).
 */
export const swipeNext = (frame, dir, rects, current, inset, gap, units = []) =>
    call('swipe_next', {frame, dir, rects, current, inset, gap, units});
/** Whether a swipe heading `dir` goes back against one that headed `prev`. */
export const reverses = (prev, dir) => call('reverses', {prev, dir});
/** Finger travel (screen px) below which a swipe over a shot is no swipe. */
export const SWIPE_MIN = 30;

/**
 * The best place near `frame` for the viewfinder (a snug shot, or the empty
 * screen beside one), as the offset {x, y} to it, or null.
 */
export const shotNear = (frame, rects, mins, inset, gap, units = []) =>
    call('shot_near', {frame, rects, mins, inset, gap, units});
/**
 * The shot window `index` of `rects` (at home) belongs to, as indices: the
 * saved frame (`units`) that takes it, else the best shot near `centred`
 * (the screen-sized frame centred on it) that takes it, else what `centred`
 * takes, else it alone. Where activation brings a window.
 */
export const shotOfWindow = (index, rects, mins, centred, units, inset, gap) =>
    call('shot_of_window', {index, rects, mins, centred, units, inset, gap});
/** The canvas the mouse steers the frame over: `frame` and every one of `rects`, with a margin. */
export const steerDesk = (frame, rects) => call('steer_desk', {frame, rects});
/**
 * One mouse motion steering the viewfinder's frame (pancake-core's
 * steering): the pointer at `screen` maps onto `desk`; `lastRaw` the last
 * motion's mapping (null: the first, which never jumps), `to` the offset to
 * the aim target or null, `carry` no assist. → {top_left, raw}.
 */
export const steer = (screen, screenSize, desk, frame, topLeft, lastRaw, to, carry = false) =>
    call('steer', {screen, screen_size: screenSize, desk, frame, top_left: topLeft, last_raw: lastRaw,
        to, carry});
/**
 * What zooming in from a frame left at `frame` tiles: the shot it sits on
 * (within ON_SHOT of the best shot near), else `frame` itself.
 */
export const aimedFrame = (frame, rects, mins, units, inset, gap) =>
    call('aimed_frame', {frame, rects, mins, units, inset, gap});
/** The shot a frame at `frame` snaps to: the best shot near, else `frame`. */
export const snappedFrame = (frame, rects, mins, units, inset, gap) =>
    call('snapped_frame', {frame, rects, mins, units, inset, gap});
/** A pinch's anchor at `zoom`: 0 = the pointer, 1 = the frame's centre. */
export const anchorWeight = (zoom, from, vf) => call('anchor_weight', {zoom, from, vf});
/** The share of the way to its target a pinch step in from `zoom` to `newZoom` covers. */
export const convergeShare = (zoom, newZoom, weight) =>
    call('converge_share', {zoom, new_zoom: newZoom, weight});
/** Where a pinch's anchor starts sliding to the frame's centre (for a 0.6 viewfinder). */
export const ANCHOR_BLEND_FROM = 0.4;
/**
 * Sway's operations on a locked shot's `tiles` (pancake-core): `what` is
 * neighbor (→ index or null), resize_toward / resize_toward_clamped /
 * resize_by / toggle_split / insert_beside (→ the new tiles, or null when
 * nothing can change). `opts`: side (left|right|up|down), o (h|v), amount
 * or grow, group.
 */
export const tileOp = (what, tiles, focused, gap, opts = {}) =>
    call('tile_op', {what, tiles, focused, gap, ...opts});
/** The next preset size ({w, h}) from `size`, bigger or smaller by area, or null past the end. */
export const stepPreset = (size, screen, inset, gap, bigger) =>
    call('step_preset', {size, screen, inset, gap, bigger});
/** The frame's snapping marks: [{zone, x, y}]. */
export const frameMarks = frame => call('frame_marks', {frame});
/**
 * The snapping target a window dragged with its pointer at `point` is on:
 * {zone, outside, mark, rect} (rect: where the window goes), or null.
 */
export const frameTarget = (point, frame, inset, gap) => call('frame_target', {point, frame, inset, gap});
/** Overview selection: indices of `rects` at least half inside the band from `a` to `b`. */
export const inBand = (rects, a, b) => call('in_band', {rects, a, b});
/** Indices of the windows flush-snapped to `rects[root]`, outward (root included). */
export const flushCluster = (rects, root, gap) => call('flush_cluster', {rects, root, gap});
/** The smallest rect holding `rects`, or null. */
export const boundsOf = rects => call('bounds', {rects});
/** Edges of `rect` an Overview press at `pos` grabs to resize (bits: 1 left, 2 right, 4 top, 8 bottom). */
export const gripEdges = (rect, pos, zoom) => call('grip_edges', {rect, pos, zoom});
/** The frame's motion for the user's `input` ({x, y}) with the target `to` (offset or null). */
export const assist = (input, to, w) => call('assist', {input, to, w});
/**
 * Where a pan of the frame released at `velocity` lands (`rest`: where its
 * coast would stop, `from`: where the pan began): `{stay: true}`,
 * `{target, coast}` or null (nothing near: coast freely).
 */
export const releaseLanding = (frame, velocity, rest, from, rects, mins, inset, gap, units = []) =>
    call('release_landing', {frame, velocity, rest, from, rects, mins, inset, gap, units});

/** Whether tiling would leave every window where it is (homes already a tiling). */
export const isTwin = (homes, tiles) => call('is_twin', {homes, tiles});
/**
 * Remembered tilings (pancake-core's tile_memory), windows by id: remember
 * how `tiles` ([{id, home, tile}]) were tiled in `area`; recall the tiles for
 * exactly the windows of `homes` ([{id, r}]) placed in `area`, or null when
 * none or the homes have moved too far since.
 */
export const tmRemember = (area, tiles) => call('tm_remember', {area, tiles});
export const tmRecall = (homes, area) => call('tm_recall', {homes, area});
export const tmForget = ids => call('tm_forget', {ids});
/** Forget sets with any window not in `ids` (closed). */
/** The table was scaled by `factor` (a display scale change): remembered homes with it. */
export const tmRescale = factor => call('tm_rescale', {factor});
export const tmRetain = ids => call('tm_retain', {ids});

/**
 * How far to move `rect` (being put down) so an edge snaps to a neighbour's
 * (aligned or `gap` apart) or to a screen cell's (multiples of `screen`,
 * `inset` in), within `threshold`: {x, y}.
 */
export const snapMove = (rect, others, screen, inset, gap, threshold) =>
    call('snap_move', {rect, others, screen, inset, gap, threshold});
/** The preset width ('w': ⅓ ½ ⅔ 1) or height ('h': ½ 1) nearest `v`, within `threshold`, or null. */
export const nearestPreset = (v, axis, extent, inset, gap, threshold) =>
    call('nearest_preset', {v, axis, extent, inset, gap, threshold});

/** `rect` split in two along its longer side, `gap` apart: [kept, given] (right or bottom). */
export const split = (rect, gap) => call('split', {rect, gap});

/**
 * The empty screen nearest `frame` on a grid of screens edge to edge with it
 * (nothing of `rects` reaching in, not over a `taken` frame; `frame` itself
 * only with `includeHere`), or null.
 */
export const nearestEmptyFrame = (frame, rects, taken, includeHere) =>
    call('nearest_empty_frame', {frame, rects, taken, include_here: includeHere});
/** Where a window of `size` goes in `inner`: its largest part clear of `others` (`gap` round them). */
export const freeSpot = (inner, size, others, gap) => call('free_spot', {inner, size, others, gap});

export function smoothstep(x) {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
}
