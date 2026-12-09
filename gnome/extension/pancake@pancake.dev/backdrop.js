// The table's backdrop: an endless shader drawn in table coordinates, so it
// pans and zooms with the windows (driftwm's wallpaper shaders, e.g.
// config/wallpapers/pastel.glsl). Chosen in GNOME's own Appearance
// settings: each backdrop is registered there as a wallpaper (an XML entry
// in gnome-background-properties) whose light and dark pictures are stills
// of the shader. While the picture GNOME would show is one of those stills,
// the live shader is drawn over it instead, following the light/dark style
// with a crossfade. Any other picture is shown as GNOME shows it (still).
// Without Pancake the stills are ordinary wallpapers, so nothing breaks.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const STYLE_FADE_MS = 450;

// Every backdrop gets: `p` the table point (px), `px` table px per screen
// px (for antialiasing as the view zooms out), `dark` 0 (light) … 1 (dark).
const COMMON = `
uniform vec2 origin;
uniform vec2 extent;
uniform float px;
uniform float dark;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
vec2 hash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453);
}
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash2(i).x, b = hash2(i + vec2(1.0, 0.0)).x;
    float c = hash2(i + vec2(0.0, 1.0)).x, d = hash2(i + vec2(1.0, 1.0)).x;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
        v += a * noise(p);
        p = rot * p * 2.0;
        a *= 0.5;
    }
    return v;
}
`;

const MAIN = `
vec2 p = origin + cogl_tex_coord_in[0].xy * extent;
vec3 col = backdrop(p);
col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
cogl_color_out = vec4(col, 1.0);
`;

/** id → {name, glsl}: `glsl` defines `vec3 backdrop(vec2 p)`. */
export const BACKDROPS = {
    pastel: {
        name: 'Pancake Pastel',
        // config/wallpapers/pastel.glsl, with a dusk palette for the dark style.
        glsl: `
vec3 pastel(float t) {
    return vec3(0.825, 0.815, 0.835)
        + vec3(0.15, 0.14, 0.15) * cos(6.28318 * (t + vec3(0.0, 0.31, 0.62)));
}
vec3 dusk(float t) {
    return vec3(0.155, 0.150, 0.225)
        + vec3(0.065, 0.045, 0.070) * cos(6.28318 * (t + vec3(0.0, 0.31, 0.62)));
}
vec3 backdrop(vec2 c) {
    vec2 p = c / 760.0;
    vec2 q = vec2(sin(p.x * 1.3) + sin(p.y * 0.9),
                  sin(p.y * 1.1) + sin(p.x * 0.7 + 1.7));
    vec2 r = p + 0.65 * q;
    float f = sin(r.x * 1.7 + sin(r.y * 1.3)) + sin(r.y * 1.9 + sin(r.x * 1.1));
    float v = f * 0.17 + (p.x - p.y) * 0.045 + 0.1 * q.x;
    vec3 col = mix(pastel(v), dusk(v), dark);
    // Thin contour lines, a constant width on screen.
    float band = abs(fract(v * 6.0) - 0.5);
    float w = 0.035 * clamp(px, 1.0, 4.0);
    float line = 1.0 - smoothstep(0.0, w, band);
    col = mix(col, vec3(mix(1.0, 0.75, dark)), mix(0.18, 0.10, dark) * line / clamp(px, 1.0, 4.0));
    return col;
}`,
    },
    drift: {
        name: 'Pancake Drift',
        // driftwm's blue_drift: slow marbled currents.
        glsl: `
vec3 backdrop(vec2 c) {
    vec2 p = c / 900.0;
    vec2 q = vec2(fbm(p), fbm(p + vec2(5.2, 1.3)));
    vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2)), fbm(p + 3.0 * q + vec2(8.3, 2.8)));
    float f = fbm(p + 3.0 * r);
    vec3 lite = mix(vec3(0.86, 0.90, 0.95), vec3(0.62, 0.74, 0.88), clamp(f * f * 2.2, 0.0, 1.0));
    lite = mix(lite, vec3(0.97, 0.98, 1.0), clamp(length(q) * 0.55 - 0.2, 0.0, 1.0));
    vec3 deep = mix(vec3(0.05, 0.07, 0.12), vec3(0.10, 0.20, 0.34), clamp(f * f * 2.2, 0.0, 1.0));
    deep = mix(deep, vec3(0.20, 0.34, 0.46), clamp(r.x * r.x * 0.9 - 0.1, 0.0, 1.0));
    return mix(lite, deep, dark);
}`,
    },
    dots: {
        name: 'Pancake Dot Grid',
        // driftwm's dot_grid, with a coarser grid every eighth dot so the
        // table still shows its scale (and that it moves) far zoomed out.
        glsl: `
float dots(vec2 c, float spacing, float radius) {
    vec2 g = mod(c, spacing);
    vec2 d = min(g, spacing - g);
    float r = max(radius, 0.7 * px);
    float a = 1.0 - smoothstep(r - 0.6 * px, r + 0.6 * px, length(d));
    // Fade out before the dots crowd into a haze.
    return a * smoothstep(5.0, 14.0, spacing / px);
}
vec3 backdrop(vec2 c) {
    float fine = dots(c, 64.0, 1.4);
    float coarse = dots(c, 512.0, 3.0);
    vec3 lite = vec3(0.925, 0.925, 0.915);
    lite = mix(lite, vec3(0.70, 0.70, 0.69), fine);
    lite = mix(lite, vec3(0.55, 0.56, 0.58), coarse);
    vec3 deep = vec3(0.105, 0.105, 0.115);
    deep = mix(deep, vec3(0.30, 0.30, 0.32), fine);
    deep = mix(deep, vec3(0.42, 0.44, 0.48), coarse);
    return mix(lite, deep, dark);
}`,
    },
    contours: {
        name: 'Pancake Contours',
        // A topographic map of an endless landscape.
        glsl: `
float height(vec2 c) {
    vec2 p = c / 1400.0;
    return fbm(p + 0.35 * vec2(fbm(p * 0.5 + 3.1), fbm(p * 0.5 + 7.7)));
}
vec3 backdrop(vec2 c) {
    float h = height(c);
    float e = 2.0 * px;
    vec2 g = vec2(height(c + vec2(e, 0.0)) - h, height(c + vec2(0.0, e)) - h) / e;
    float n = h * 40.0;
    // Distance to the nearest contour in screen px.
    float d = abs(fract(n + 0.5) - 0.5) / max(length(g) * 40.0 * px, 1e-6);
    float major = step(0.5, 1.0 - abs(mod(floor(n + 0.5), 5.0)));
    float w = mix(0.6, 1.1, major);
    float line = (1.0 - smoothstep(w - 0.5, w + 0.7, d)) * smoothstep(0.0, 2e-5, length(g));
    // Lines thin out when zoomed far out (contours crowd).
    line *= mix(1.0, smoothstep(0.0, 1.0, 3.0 / px), 1.0 - major);
    vec3 lite = mix(vec3(0.955, 0.940, 0.905), vec3(0.90, 0.88, 0.83), h);
    lite = mix(lite, vec3(0.62, 0.52, 0.42), line * mix(0.30, 0.55, major));
    vec3 deep = mix(vec3(0.085, 0.105, 0.115), vec3(0.11, 0.14, 0.15), h);
    deep = mix(deep, vec3(0.32, 0.62, 0.62), line * mix(0.22, 0.45, major));
    return mix(lite, deep, dark);
}`,
    },
};

export const DEFAULT_BACKDROP = 'pastel';

const BackdropEffect = GObject.registerClass({
    Properties: {
        'dark': GObject.ParamSpec.float('dark', null, null, GObject.ParamFlags.READWRITE, 0, 1, 0),
    },
}, class BackdropEffect extends Clutter.ShaderEffect {
    _init() {
        this._dark = 0;
        super._init();
    }

    get dark() {
        return this._dark;
    }

    set dark(v) {
        if (this._dark === v)
            return;
        this._dark = v;
        this.set_uniform_float('dark', 1, [v]);
        this.queue_repaint();
        this.notify('dark');
    }

    /** Table rect shown by the actor ({x, y} at its top-left, {w, h}) and table px per screen px. */
    view(x, y, w, h, px) {
        this.set_uniform_float('origin', 2, [x, y]);
        this.set_uniform_float('extent', 2, [w, h]);
        this.set_uniform_float('px', 1, [px]);
        this.queue_repaint();
    }
});

/**
 * The effect class drawing backdrop `id`. One class per backdrop: Clutter
 * caches a shader effect's static snippet per class, not per instance.
 */
const effectClasses = new Map();
function effectClass(id) {
    if (!effectClasses.has(id)) {
        const glsl = BACKDROPS[id].glsl;
        effectClasses.set(id, GObject.registerClass({
            GTypeName: `PancakeBackdropEffect_${id}`,
        }, class extends BackdropEffect {
            vfunc_get_static_snippet() {
                const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, COMMON + glsl, null);
                snippet.set_replace(MAIN);
                return snippet;
            }
        }));
    }
    return effectClasses.get(id);
}

/** Where the backdrops' stills are installed (the Appearance settings list them). */
function stillsDir() {
    return GLib.build_filenamev([GLib.get_user_data_dir(), 'backgrounds', 'pancake']);
}

function stillPath(id, variant) {
    return GLib.build_filenamev([stillsDir(), `${id}-${variant}.jpg`]);
}

/** The backdrop a wallpaper URI stands for: `id`, or null for any other picture. */
function backdropOfUri(uri) {
    if (!uri)
        return null;
    let path;
    try {
        path = Gio.File.new_for_uri(uri).get_path();
    } catch {
        return null;
    }
    const m = path?.match(/\/backgrounds\/pancake\/([a-z]+)-(light|dark)\.jpg$/);
    return m && BACKDROPS[m[1]] ? m[1] : null;
}

export class Backdrop {
    /**
     * `stillsFrom`: directory shipping `<id>-light.jpg` / `<id>-dark.jpg`
     * (the extension's `backdrops/`), installed where the Appearance
     * settings find them.
     */
    constructor(stillsFrom) {
        this._installStills(stillsFrom);
        this._bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._actor = new St.Widget({style: 'background-color: black;', visible: false});
        this._effect = null;
        this._id = null;
        this._view = null;
        const group = Main.layoutManager._backgroundGroup;
        group.add_child(this._actor);
        // GNOME re-creates its background actors on a change: stay on top.
        group.connectObject('child-added', () => group.set_child_above_sibling(this._actor, null), this);
        this._bg.connectObject('changed', () => this._update(true), this);
        this._iface.connectObject('changed::color-scheme', () => this._update(true), this);
        this._update(false);
    }

    destroy() {
        Main.layoutManager._backgroundGroup.disconnectObject(this);
        this._bg.disconnectObject(this);
        this._iface.disconnectObject(this);
        this._actor.destroy();
    }

    /** True while a live backdrop is drawn (the table then moves over it, nothing else). */
    get live() {
        return this._actor.visible;
    }

    _isDark() {
        return this._iface.get_string('color-scheme') === 'prefer-dark';
    }

    /** Follow the Appearance settings: which backdrop, which style. */
    _update(animate) {
        const dark = this._isDark();
        const uri = this._bg.get_string(dark ? 'picture-uri-dark' : 'picture-uri');
        const id = backdropOfUri(uri);
        if (!id) {
            this._actor.visible = false;
            return;
        }
        if (id !== this._id) {
            if (this._effect)
                this._actor.remove_effect(this._effect);
            this._effect = new (effectClass(id))();
            this._effect.dark = dark ? 1 : 0;
            this._actor.add_effect_with_name('backdrop', this._effect);
            this._id = id;
            animate = false;
        }
        this._actor.visible = true;
        this._actor.remove_transition('@effects.backdrop.dark');
        if (animate) {
            this._actor.ease_property('@effects.backdrop.dark', dark ? 1 : 0, {
                duration: STYLE_FADE_MS, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
            });
        } else {
            this._effect.dark = dark ? 1 : 0;
        }
        if (this._view)
            this.setView(...this._view);
    }

    /** Finish the light/dark crossfade now. */
    settle() {
        this._update(false);
    }

    /**
     * The camera: screen rect `m` (the monitor) shows table rect from
     * `topLeft` at `zoom` screen px per table px.
     */
    setView(m, topLeft, zoom) {
        this._view = [m, topLeft, zoom];
        if (!this._actor.visible)
            return;
        this._actor.set_position(m.x, m.y);
        this._actor.set_size(m.w, m.h);
        this._effect.view(topLeft.x, topLeft.y, m.w / zoom, m.h / zoom, 1 / zoom);
    }

    /** Pick backdrop `id` in GNOME's settings (both styles), as the Appearance settings would. */
    static choose(id) {
        const bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        bg.set_string('picture-uri', Gio.File.new_for_path(stillPath(id, 'light')).get_uri());
        bg.set_string('picture-uri-dark', Gio.File.new_for_path(stillPath(id, 'dark')).get_uri());
        bg.set_string('picture-options', 'zoom');
    }

    /** Whether GNOME's wallpaper is one of the backdrops. */
    static chosen() {
        const bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        return backdropOfUri(bg.get_string('picture-uri')) !== null;
    }

    /**
     * Copy the stills where they outlive the extension (a still stays a
     * valid wallpaper without Pancake) and list them in the Appearance
     * settings (`gnome-background-properties/pancake.xml`).
     */
    _installStills(from) {
        const dir = stillsDir();
        GLib.mkdir_with_parents(dir, 0o755);
        const items = [];
        for (const [id, b] of Object.entries(BACKDROPS)) {
            for (const v of ['light', 'dark']) {
                const src = Gio.File.new_for_path(GLib.build_filenamev([from, `${id}-${v}.jpg`]));
                const dst = Gio.File.new_for_path(stillPath(id, v));
                if (!src.query_exists(null))
                    continue;
                const same = dst.query_exists(null) &&
                    dst.query_info('standard::size', 0, null).get_size() ===
                    src.query_info('standard::size', 0, null).get_size();
                if (!same)
                    src.copy(dst, Gio.FileCopyFlags.OVERWRITE, null, null);
            }
            if (!GLib.file_test(stillPath(id, 'light'), GLib.FileTest.EXISTS))
                continue;
            items.push(`  <wallpaper deleted="false">
    <name>${b.name}</name>
    <filename>${stillPath(id, 'light')}</filename>
    <filename-dark>${stillPath(id, 'dark')}</filename-dark>
    <options>zoom</options>
    <shade_type>solid</shade_type>
    <pcolor>#888888</pcolor>
    <scolor>#888888</scolor>
  </wallpaper>`);
        }
        const xmlDir = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-background-properties']);
        GLib.mkdir_with_parents(xmlDir, 0o755);
        const xml = `<?xml version="1.0"?>
<!DOCTYPE wallpapers SYSTEM "gnome-wp-list.dtd">
<!-- Pancake's backdrops (written by the Pancake GNOME Shell extension). -->
<wallpapers>
${items.join('\n')}
</wallpapers>
`;
        const path = GLib.build_filenamev([xmlDir, 'pancake.xml']);
        const [ok, old] = GLib.file_test(path, GLib.FileTest.EXISTS) ? GLib.file_get_contents(path) : [false, null];
        if (!ok || new TextDecoder().decode(old) !== xml)
            GLib.file_set_contents(path, xml);
    }
}
