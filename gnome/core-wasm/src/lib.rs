//! pancake-core for GJS: one JSON call in, one JSON answer out, through the
//! module's linear memory. The extension's `core.js` wraps it:
//! `pancake_alloc(len)` → write the request there → `pancake_call(ptr, len)`
//! returns the answer's length, read from `pancake_answer()`; the request
//! buffer is freed by the call. Rects are `{x, y, w, h}` as in the extension.

use std::cell::RefCell;

use pancake_core::SnapRect;
use pancake_core::aim_assist::{PAN_STRENGTH, assist};
use pancake_core::frame_zones::{ZONES, target_at};
use pancake_core::selection::{band, bounds, flush_cluster, in_band};
use pancake_core::framing::{least_motion_frame, tile_in_view};
use pancake_core::landing::{Landing, aimed_frame, release_landing, shot_near_where, shot_of_window, snapped_frame};
use pancake_core::pinch::{anchor_weight, converge_share};
use pancake_core::pancake::{
    MIN_TILE, Orientation, RESIZE_STEP, Side, insert_beside, neighbor, resize_by, resize_toward,
    resize_toward_clamped, select_shot, split, toggle_split,
};
use pancake_core::steering::{desk as steer_desk, steer, steer_raw};
use pancake_core::tabletop::{HEIGHT_FRACTIONS, WIDTH_FRACTIONS, grip_edges, nearest_preset, snap_move, step_preset};
use pancake_core::tile_memory::{TileMemory, is_twin};
use pancake_core::shot_nav::{
    SwipeTo, Unit, free_spot, nearest_empty_frame, TouchStage, freeform_zoom, map_below, rescale, reverses, settle_stage, swipe_next,
};
use serde_json::{Value, json};

thread_local! {
    static ANSWER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    /// Remembered tilings by window set, windows by mutter id (in memory
    /// only, as on driftwm).
    static MEMORY: RefCell<TileMemory<u64>> = RefCell::new(TileMemory::default());
}

fn ids(v: &Value, k: &str) -> Vec<u64> {
    v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_u64).collect()).unwrap_or_default()
}

fn id_rects(v: &Value, k: &str, rk: &str) -> R<Vec<(u64, SnapRect)>> {
    let Some(a) = v.get(k).and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    a.iter()
        .map(|e| Ok((e.get("id").and_then(Value::as_u64).ok_or("missing `id`")?, rect(e.get(rk).ok_or("missing rect")?)?)))
        .collect()
}

#[unsafe(no_mangle)]
pub extern "C" fn pancake_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[unsafe(no_mangle)]
pub extern "C" fn pancake_answer() -> *const u8 {
    ANSWER.with(|a| a.borrow().as_ptr())
}

/// # Safety
/// `ptr` must come from `pancake_alloc(len)` with `len` bytes written.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pancake_call(ptr: *mut u8, len: usize) -> usize {
    let request = unsafe { Vec::from_raw_parts(ptr, len, len.max(1)) };
    let answer = match serde_json::from_slice::<Value>(&request) {
        Ok(req) => call(&req).unwrap_or_else(|e| json!({ "error": e })),
        Err(e) => json!({ "error": format!("bad request: {e}") }),
    };
    let bytes = serde_json::to_vec(&answer).unwrap_or_default();
    ANSWER.with(|a| {
        *a.borrow_mut() = bytes;
        a.borrow().len()
    })
}

type R<T> = Result<T, String>;

fn num(v: &Value, k: &str) -> R<f64> {
    v.get(k).and_then(Value::as_f64).ok_or_else(|| format!("missing number `{k}`"))
}

fn rect(v: &Value) -> R<SnapRect> {
    let (x, y, w, h) = (num(v, "x")?, num(v, "y")?, num(v, "w")?, num(v, "h")?);
    Ok(SnapRect { x_low: x, x_high: x + w, y_low: y, y_high: y + h })
}

fn rects(v: &Value, k: &str) -> R<Vec<SnapRect>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(a)) => a.iter().map(rect).collect(),
        _ => Err(format!("`{k}` is not a list of rects")),
    }
}

fn sizes(v: &Value, k: &str) -> R<Vec<(f64, f64)>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(a)) => a
            .iter()
            .map(|s| Ok((num(s, "w").unwrap_or(0.0), num(s, "h").unwrap_or(0.0))))
            .collect(),
        _ => Err(format!("`{k}` is not a list of sizes")),
    }
}

fn out(r: &SnapRect) -> Value {
    json!({ "x": r.x_low, "y": r.y_low, "w": r.x_high - r.x_low, "h": r.y_high - r.y_low })
}

fn stage(s: &str) -> R<TouchStage> {
    Ok(match s {
        "tiled" => TouchStage::Tiled,
        "viewfinder" => TouchStage::Viewfinder,
        "freeform" => TouchStage::Freeform,
        "map" => TouchStage::Map,
        _ => return Err(format!("unknown stage `{s}`")),
    })
}

fn stage_name(s: TouchStage) -> &'static str {
    match s {
        TouchStage::Tiled => "tiled",
        TouchStage::Viewfinder => "viewfinder",
        TouchStage::Freeform => "freeform",
        TouchStage::Map => "map",
    }
}

/// Frames a shot as it tiles: the windows a frame takes, in the screen-sized
/// frame where tiling (with clients' minimum sizes) moves them least, clear
/// of the others.
fn framer<'a>(
    rs: &'a [SnapRect],
    mins: &'a [(f64, f64)],
    units: &'a [Unit],
    inset: f64,
    gap: f64,
) -> impl Fn(&SnapRect) -> SnapRect + 'a {
    move |target: &SnapRect| {
        let mut set = select_shot(target, rs);
        if set.is_empty() {
            return *target;
        }
        // Exactly a saved frame's windows: shot in the saved frame.
        set.sort_unstable();
        if let Some((frame, _)) = units.iter().find(|(_, u)| *u == set) {
            return *frame;
        }
        let picked: Vec<SnapRect> = set.iter().map(|&i| rs[i]).collect();
        let picked_mins: Vec<(f64, f64)> =
            set.iter().map(|&i| mins.get(i).copied().unwrap_or((0.0, 0.0))).collect();
        let strays: Vec<SnapRect> =
            (0..rs.len()).filter(|i| !set.contains(i)).map(|i| rs[i]).collect();
        let size = (target.x_high - target.x_low, target.y_high - target.y_low);
        least_motion_frame(&picked, &strays, size, inset, |view| {
            tile_in_view(&picked, &picked_mins, view, inset, gap)
        })
        .unwrap_or(*target)
    }
}

/// Saved frames as navigation units: `units: [{frame, set: [indices]}]`.
fn units(v: &Value) -> R<Vec<Unit>> {
    let Some(a) = v.get("units").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    a.iter()
        .map(|u| {
            let mut set = ids(u, "set").into_iter().map(|i| i as usize).collect::<Vec<_>>();
            set.sort_unstable();
            Ok((rect(u.get("frame").ok_or("missing `frame`")?)?, set))
        })
        .collect()
}

/// `{w, h}` under `k`.
fn size(v: &Value, k: &str) -> R<(f64, f64)> {
    let p = v.get(k).ok_or_else(|| format!("missing `{k}`"))?;
    Ok((num(p, "w")?, num(p, "h")?))
}

fn pair(v: &Value, k: &str) -> R<(f64, f64)> {
    let p = v.get(k).ok_or_else(|| format!("missing `{k}`"))?;
    Ok((num(p, "x")?, num(p, "y")?))
}

fn call(req: &Value) -> R<Value> {
    let op = req.get("op").and_then(Value::as_str).ok_or("missing `op`")?;
    Ok(match op {
        "select_shot" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            json!(select_shot(&frame, &rects(req, "rects")?))
        }
        "tile_in_view" => {
            let view = rect(req.get("view").ok_or("missing `view`")?)?;
            let t = tile_in_view(&rects(req, "rects")?, &sizes(req, "mins")?, view, num(req, "inset")?, num(req, "gap")?);
            Value::Array(t.iter().map(out).collect())
        }
        "least_motion_frame" => {
            let rs = rects(req, "rects")?;
            let mins = sizes(req, "mins")?;
            let (inset, gap) = (num(req, "inset")?, num(req, "gap")?);
            let size = req.get("size").ok_or("missing `size`")?;
            let size = (num(size, "w")?, num(size, "h")?);
            let f = least_motion_frame(&rs, &rects(req, "strays")?, size, inset, |view| {
                tile_in_view(&rs, &mins, view, inset, gap)
            });
            f.as_ref().map(out).unwrap_or(Value::Null)
        }
        "settle_stage" => {
            let start = stage(req.get("start").and_then(Value::as_str).ok_or("missing `start`")?)?;
            let s = settle_stage(start, num(req, "zoom")?, num(req, "vf")?, num(req, "interact_min")?);
            json!(stage_name(s))
        }
        "freeform_zoom" => json!(freeform_zoom(num(req, "vf")?, num(req, "interact_min")?)),
        "map_below" => json!(map_below(num(req, "vf")?)),
        "swipe_next" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            let dir = req.get("dir").ok_or("missing `dir`")?;
            let dir = (num(dir, "x")?, num(dir, "y")?);
            let mut current: Vec<usize> = req
                .get("current")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(|v| v.as_u64().map(|i| i as usize)).collect())
                .unwrap_or_default();
            current.sort_unstable();
            let rs = rects(req, "rects")?;
            match swipe_next(&frame, dir, &rs, num(req, "gap")?, num(req, "inset")?, &current, &units(req)?) {
                Some(SwipeTo::Shot(s)) => json!({ "shot": s.set, "frame": out(&s.frame) }),
                Some(SwipeTo::Empty(f)) => json!({ "empty": out(&f) }),
                None => Value::Null,
            }
        }
        "shot_near" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            let rs = rects(req, "rects")?;
            let mins = sizes(req, "mins")?;
            let (inset, gap) = (num(req, "inset")?, num(req, "gap")?);
            let us = units(req)?;
            let d = shot_near_where(&frame, &rs, gap, inset, &us, framer(&rs, &mins, &us, inset, gap), |_| true);
            d.map(|d| json!({ "x": d.0, "y": d.1 })).unwrap_or(Value::Null)
        }
        "shot_of_window" => {
            let rs = rects(req, "rects")?;
            let mins = sizes(req, "mins")?;
            let (inset, gap) = (num(req, "inset")?, num(req, "gap")?);
            let us = units(req)?;
            let index = num(req, "index")? as usize;
            let centred = rect(req.get("centred").ok_or("missing `centred`")?)?;
            let near = |f: &SnapRect| shot_near_where(f, &rs, gap, inset, &us, framer(&rs, &mins, &us, inset, gap), |_| true);
            json!(shot_of_window(index, &rs, &us, centred, near))
        }
        "steer_desk" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            out(&steer_desk(&frame, &rects(req, "rects")?))
        }
        "steer" => {
            // One mouse motion steering the viewfinder's frame: `to` is the
            // offset to the aim target (null: none, or carrying with `carry`).
            let desk = rect(req.get("desk").ok_or("missing `desk`")?)?;
            let frame = size(req, "frame")?;
            let raw = steer_raw(pair(req, "screen")?, size(req, "screen_size")?, &desk, frame);
            let last = match req.get("last_raw") {
                Some(Value::Null) | None => None,
                Some(_) => Some(pair(req, "last_raw")?),
            };
            let to = match req.get("to") {
                Some(Value::Null) | None => None,
                Some(_) => Some(pair(req, "to")?),
            };
            let carrying = req.get("carry").and_then(Value::as_bool).unwrap_or(false);
            let help = move |input: (f64, f64)| (assist(input, to, frame.0, PAN_STRENGTH), to.map(|t| t.0.hypot(t.1)));
            let tl = steer(raw, last, pair(req, "top_left")?, &desk, frame,
                if carrying { None } else { Some(&help) });
            json!({ "top_left": { "x": tl.0, "y": tl.1 }, "raw": { "x": raw.0, "y": raw.1 } })
        }
        "aimed_frame" | "snapped_frame" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            let rs = rects(req, "rects")?;
            let mins = sizes(req, "mins")?;
            let (inset, gap) = (num(req, "inset")?, num(req, "gap")?);
            let us = units(req)?;
            let near = shot_near_where(&frame, &rs, gap, inset, &us, framer(&rs, &mins, &us, inset, gap), |_| true);
            out(&if op == "aimed_frame" { aimed_frame(&frame, near) } else { snapped_frame(&frame, near) })
        }
        "anchor_weight" => json!(anchor_weight(num(req, "zoom")?, num(req, "from")?, num(req, "vf")?)),
        "converge_share" => json!(converge_share(num(req, "zoom")?, num(req, "new_zoom")?, num(req, "weight")?)),
        // A locked shot's tiles (Sway's operations): `tiles` the rects,
        // `focused` the index, `side` left|right|up|down, `o` h|v.
        "tile_op" => {
            let mut tiles = rects(req, "tiles")?;
            let focused = num(req, "focused")? as usize;
            let gap = num(req, "gap")?;
            let side = || -> R<Side> {
                Ok(match req.get("side").and_then(Value::as_str).ok_or("missing `side`")? {
                    "left" => Side::Left,
                    "right" => Side::Right,
                    "up" => Side::Up,
                    _ => Side::Down,
                })
            };
            let o = || match req.get("o").and_then(Value::as_str) {
                Some("v") => Orientation::Vertical,
                _ => Orientation::Horizontal,
            };
            let grow = req.get("grow").and_then(Value::as_bool).unwrap_or(true);
            let step = if grow { RESIZE_STEP } else { -RESIZE_STEP };
            let amount = req.get("amount").and_then(Value::as_f64).or(Some(step));
            let list = |t: &[SnapRect]| Value::Array(t.iter().map(out).collect());
            match req.get("what").and_then(Value::as_str).ok_or("missing `what`")? {
                "neighbor" => json!(neighbor(&tiles, focused, side()?)),
                "resize_toward" => {
                    let ok = resize_toward(&mut tiles, focused, side()?, amount.unwrap_or(RESIZE_STEP), gap, MIN_TILE);
                    if ok { list(&tiles) } else { Value::Null }
                }
                "resize_toward_clamped" => {
                    let ok = resize_toward_clamped(&mut tiles, focused, side()?, amount.unwrap_or(0.0), gap, MIN_TILE);
                    if ok { list(&tiles) } else { Value::Null }
                }
                "resize_by" => {
                    let ok = resize_by(&mut tiles, focused, o(), amount.unwrap_or(RESIZE_STEP), gap, MIN_TILE);
                    if ok { list(&tiles) } else { Value::Null }
                }
                "toggle_split" => toggle_split(&tiles, focused, gap).map_or(Value::Null, |t| list(&t)),
                "insert_beside" => {
                    let group: Vec<usize> = ids(req, "group").into_iter().map(|i| i as usize).collect();
                    list(&insert_beside(&tiles, &group, focused, o(), gap))
                }
                w => return Err(format!("unknown tile_op `{w}`")),
            }
        }
        "step_preset" => {
            let sz = size(req, "size")?;
            let screen = size(req, "screen")?;
            let bigger = req.get("bigger").and_then(Value::as_bool).unwrap_or(true);
            step_preset(sz, screen, num(req, "inset")?, num(req, "gap")?, bigger)
                .map_or(Value::Null, |(w, h)| json!({ "w": w, "h": h }))
        }
        // Frame snapping: the frame's marks (every zone's, for drawing), and
        // the target a dragged window's pointer at `point` is on, if any.
        "frame_marks" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            Value::Array(ZONES.iter().map(|z| {
                let (x, y) = z.mark(&frame);
                json!({ "zone": format!("{z:?}"), "x": x, "y": y })
            }).collect())
        }
        "frame_target" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            let (inset, gap) = (num(req, "inset")?, num(req, "gap")?);
            match target_at(pair(req, "point")?, &frame) {
                None => Value::Null,
                Some(t) => {
                    let (x, y) = t.zone.mark(&frame);
                    json!({ "zone": format!("{:?}", t.zone), "outside": t.outside,
                        "mark": { "x": x, "y": y }, "rect": out(&t.rect(&frame, inset, gap)) })
                }
            }
        }
        // Overview selection: windows at least half inside the band from
        // `a` to `b`; the windows flush-snapped to `root` (indices).
        "in_band" => json!(in_band(&rects(req, "rects")?, &band(pair(req, "a")?, pair(req, "b")?))),
        "flush_cluster" => json!(flush_cluster(&rects(req, "rects")?, num(req, "root")? as usize, num(req, "gap")?)),
        "bounds" => bounds(&rects(req, "rects")?).map_or(Value::Null, |b| out(&b)),
        "grip_edges" => {
            let r = rect(req.get("rect").ok_or("missing `rect`")?)?;
            json!(grip_edges(&r, pair(req, "pos")?, num(req, "zoom")?))
        }
        "assist" => {
            let to = match req.get("to") {
                Some(Value::Null) | None => None,
                Some(_) => Some(pair(req, "to")?),
            };
            let d = assist(pair(req, "input")?, to, num(req, "w")?, PAN_STRENGTH);
            json!({ "x": d.0, "y": d.1 })
        }
        "release_landing" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            let rs = rects(req, "rects")?;
            let mins = sizes(req, "mins")?;
            let (inset, gap) = (num(req, "inset")?, num(req, "gap")?);
            let from = match req.get("from") {
                Some(Value::Null) | None => None,
                Some(f) => Some(rect(f)?),
            };
            let us = units(req)?;
            let l = release_landing(
                &frame,
                pair(req, "velocity")?,
                pair(req, "rest")?,
                from,
                &rs,
                gap,
                inset,
                &us,
                framer(&rs, &mins, &us, inset, gap),
            );
            match l {
                Landing::Stay => json!({ "stay": true }),
                Landing::Free => Value::Null,
                Landing::Onto { target, coast } => json!({ "target": out(&target), "coast": coast }),
            }
        }
        "snap_move" => {
            let r = rect(req.get("rect").ok_or("missing `rect`")?)?;
            let screen = req.get("screen").ok_or("missing `screen`")?;
            let (dx, dy) = snap_move(
                &r,
                &rects(req, "others")?,
                (num(screen, "w")?, num(screen, "h")?),
                num(req, "inset")?,
                num(req, "gap")?,
                num(req, "threshold")?,
            );
            json!({ "x": dx, "y": dy })
        }
        "nearest_preset" => {
            let fracs: &[f64] = match req.get("axis").and_then(Value::as_str) {
                Some("w") => &WIDTH_FRACTIONS,
                Some("h") => &HEIGHT_FRACTIONS,
                _ => return Err("`axis` is w or h".into()),
            };
            json!(nearest_preset(
                num(req, "v")?,
                fracs,
                num(req, "extent")?,
                num(req, "inset")?,
                num(req, "gap")?,
                num(req, "threshold")?
            ))
        }
        "nearest_empty_frame" => {
            let frame = rect(req.get("frame").ok_or("missing `frame`")?)?;
            let here = req.get("include_here").and_then(Value::as_bool).unwrap_or(true);
            nearest_empty_frame(&frame, &rects(req, "rects")?, &rects(req, "taken")?, here)
                .as_ref()
                .map(out)
                .unwrap_or(Value::Null)
        }
        "free_spot" => {
            let inner = rect(req.get("inner").ok_or("missing `inner`")?)?;
            let size = req.get("size").ok_or("missing `size`")?;
            let r = free_spot(&inner, (num(size, "w")?, num(size, "h")?), &rects(req, "others")?, num(req, "gap")?);
            out(&r)
        }
        "split" => {
            let (a, b) = split(rect(req.get("rect").ok_or("missing `rect`")?)?, num(req, "gap")?);
            json!([out(&a), out(&b)])
        }
        "is_twin" => json!(is_twin(&rects(req, "homes")?, &rects(req, "tiles")?)),
        "tm_remember" => {
            let area = rect(req.get("area").ok_or("missing `area`")?)?;
            let a = req.get("tiles").and_then(Value::as_array).ok_or("missing `tiles`")?;
            let tiles = a
                .iter()
                .map(|e| {
                    let id = e.get("id").and_then(Value::as_u64).ok_or("missing `id`")?;
                    Ok((id, rect(e.get("home").ok_or("missing `home`")?)?, rect(e.get("tile").ok_or("missing `tile`")?)?))
                })
                .collect::<R<Vec<_>>>()?;
            MEMORY.with(|m| m.borrow_mut().remember(area, tiles));
            Value::Null
        }
        "tm_forget" => {
            MEMORY.with(|m| m.borrow_mut().forget(&ids(req, "ids")));
            Value::Null
        }
        "tm_recall" => {
            let area = rect(req.get("area").ok_or("missing `area`")?)?;
            let homes = id_rects(req, "homes", "r")?;
            match MEMORY.with(|m| m.borrow_mut().recall(&homes, area)) {
                Some(t) => Value::Array(t.iter().map(out).collect()),
                None => Value::Null,
            }
        }
        "tm_rescale" => {
            let f = num(req, "factor")?;
            MEMORY.with(|m| m.borrow_mut().rescale(f));
            Value::Null
        }
        "tm_retain" => {
            let alive = ids(req, "ids");
            MEMORY.with(|m| m.borrow_mut().retain(|w| alive.contains(w)));
            Value::Null
        }
        "reverses" => {
            let (a, b) = (req.get("prev").ok_or("missing `prev`")?, req.get("dir").ok_or("missing `dir`")?);
            json!(reverses((num(a, "x")?, num(a, "y")?), (num(b, "x")?, num(b, "y")?)))
        }
        "rescale" => json!(rescale(num(req, "zoom")?, num(req, "vf")?)),
        _ => return Err(format!("unknown op `{op}`")),
    })
}
