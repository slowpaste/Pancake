//! pancake-core for GJS: one JSON call in, one JSON answer out, through the
//! module's linear memory. The extension's `core.js` wraps it:
//! `pancake_alloc(len)` → write the request there → `pancake_call(ptr, len)`
//! returns the answer's length, read from `pancake_answer()`; the request
//! buffer is freed by the call. Rects are `{x, y, w, h}` as in the extension.

use std::cell::RefCell;

use pancake_core::SnapRect;
use pancake_core::framing::{least_motion_frame, tile_in_view};
use pancake_core::pancake::select_shot;
use pancake_core::shot_nav::{
    SwipeTo, TouchStage, freeform_zoom, map_below, rescale, reverses, settle_stage, swipe_next,
};
use serde_json::{Value, json};

thread_local! {
    static ANSWER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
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
            match swipe_next(&frame, dir, &rs, num(req, "gap")?, num(req, "inset")?, &current, &[]) {
                Some(SwipeTo::Shot(s)) => json!({ "shot": s.set, "frame": out(&s.frame) }),
                Some(SwipeTo::Empty(f)) => json!({ "empty": out(&f) }),
                None => Value::Null,
            }
        }
        "reverses" => {
            let (a, b) = (req.get("prev").ok_or("missing `prev`")?, req.get("dir").ok_or("missing `dir`")?);
            json!(reverses((num(a, "x")?, num(a, "y")?), (num(b, "x")?, num(b, "y")?)))
        }
        "rescale" => json!(rescale(num(req, "zoom")?, num(req, "vf")?)),
        _ => return Err(format!("unknown op `{op}`")),
    })
}
