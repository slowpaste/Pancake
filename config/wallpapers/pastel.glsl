// Pancake pastel: domain-warped swirls of peach, mint, lavender and sky,
// with faint lighter contour lines. Drawn in canvas coordinates, so it is
// endless and scrolls and zooms with the table.
//
// Static on purpose: driftwm redraws every frame for any shader that
// declares the time uniform (it searches the source text, comments included,
// so it isn't even mentioned by its exact declaration here), and the nested
// winit session freezes whenever GNOME hides its window. For a slow drift,
// declare the float uniform u_time and set t = u_time * 0.04 in main().
precision highp float;

varying vec2 v_coords;
uniform vec2 size;
uniform vec2 u_camera;

// Canvas px per unit of the pattern: swirls about a screen across.
const float SCALE = 760.0;

// Cosine palette held in the pastel range: lightness 0.68–0.97, hue cycling.
vec3 pastel(float t) {
    return vec3(0.825, 0.815, 0.835)
        + vec3(0.15, 0.14, 0.15) * cos(6.28318 * (t + vec3(0.0, 0.31, 0.62)));
}

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
    float t = 0.0;
    vec2 p = (v_coords * size + u_camera) / SCALE;

    // Two rounds of sine domain warping: cheap, smooth, never repeats exactly.
    vec2 q = vec2(
        sin(p.x * 1.3 + t) + sin(p.y * 0.9 - t * 0.7),
        sin(p.y * 1.1 + t * 0.8) + sin(p.x * 0.7 + 1.7 + t * 0.5)
    );
    vec2 r = p + 0.65 * q;
    float f = sin(r.x * 1.7 + sin(r.y * 1.3 + t))
            + sin(r.y * 1.9 + sin(r.x * 1.1 - t));
    float v = f * 0.17 + (p.x - p.y) * 0.045 + 0.1 * q.x;

    vec3 col = pastel(v);

    // Thin, lighter contour lines through the colour field.
    float band = abs(fract(v * 6.0) - 0.5);
    col = mix(col, vec3(1.0), 0.18 * (1.0 - smoothstep(0.0, 0.035, band)));

    // A touch of grain against banding on the soft gradients.
    col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;

    gl_FragColor = vec4(col, 1.0);
}
