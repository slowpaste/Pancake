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
