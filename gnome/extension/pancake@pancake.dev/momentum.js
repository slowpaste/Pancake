// Coasting after a released pan: driftwm's MomentumState (src/canvas.rs),
// ported as is so a fling travels and slows down the same on both bases.
// Velocities are table units per second.

/** driftwm's `[navigation] drift` default: 0 = off … 1 = floatiest. */
export const DRIFT = 0.5;
/** Below this speed a coast stops (driftwm's MOMENTUM_STOP_THRESHOLD). */
export const STOP = 15;

/**
 * Per-frame (60 fps) velocity retention for `speed`: gentle pans stop
 * sooner than hard flings (driftwm's `speed_dependent_drift`).
 */
export function retention(speed, drift = DRIFT) {
    if (drift <= 0)
        return 0;
    const fling = 0.05 * (2.3 / 0.05) ** Math.min(drift, 1);
    const t = Math.min(speed / 2500, 1);
    const halfLife = fling * 0.28 ** (1 - t);
    return Math.min(0.5 ** (1 / (60 * halfLife)), 0.995);
}

/** How far a coast launched at `speed` travels before it stops. */
export function coastDistance(speed, drift = DRIFT) {
    let s = speed, d = 0;
    for (let i = 0; i < 100000 && s >= STOP; i++) {
        d += s / 60;
        s *= retention(s, drift);
    }
    return d;
}

/** Where a coast launched at `v` comes to rest, as an offset from its start. */
export function restOffset(v, drift = DRIFT) {
    const speed = Math.hypot(v.x, v.y);
    if (speed === 0)
        return {x: 0, y: 0};
    const k = coastDistance(speed, drift) / speed;
    return {x: v.x * k, y: v.y * k};
}

/** The launch velocity along unit `dir` whose coast comes to rest `dist` away. */
export function velocityToRest(dir, dist, drift = DRIFT) {
    if (dist <= 0 || drift <= 0)
        return {x: 0, y: 0};
    let hi = 1000;
    while (coastDistance(hi, drift) < dist && hi < 1e7)
        hi *= 2;
    let lo = 0;
    for (let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2;
        if (coastDistance(mid, drift) < dist)
            lo = mid;
        else
            hi = mid;
    }
    return {x: dir.x * hi, y: dir.y * hi};
}

/**
 * One coast: `step(dt)` gives the motion for the next `dt` seconds, or
 * null once it has stopped (driftwm's `tick`).
 */
export class Coast {
    constructor(v, drift = DRIFT) {
        this.v = {...v};
        this.drift = drift;
    }

    step(dt) {
        const speed = Math.hypot(this.v.x, this.v.y);
        if (speed < STOP)
            return null;
        const d = {x: this.v.x * dt, y: this.v.y * dt};
        const k = retention(speed, this.drift) ** (dt * 60);
        this.v = {x: this.v.x * k, y: this.v.y * k};
        return d;
    }
}

/** Launch velocity from pan samples ({t ms, x, y}) within `windowMs` of `time`. */
export function launchVelocity(samples, time, windowMs) {
    const s = samples.filter(p => time - p.t <= windowMs);
    const ms = s.length >= 2 ? s[s.length - 1].t - s[0].t : 0;
    if (ms <= 0)
        return {x: 0, y: 0};
    const sum = s.reduce((a, p) => ({x: a.x + p.x, y: a.y + p.y}), {x: 0, y: 0});
    return {x: sum.x / ms * 1000, y: sum.y / ms * 1000};
}
