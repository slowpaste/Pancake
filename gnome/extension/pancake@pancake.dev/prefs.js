// Pancake's settings in GNOME's Extensions app (driftwm's Pancake keeps
// them in the bar's quick settings and its config file): viewfinder zoom,
// the three-finger pan speed in the viewfinder, where the Overview starts,
// and the keyboard shortcuts (shown; each can be changed with gsettings).

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

/** Shortcut groups shown: [title, [[key, label]]]. */
const SHORTCUTS = [
    ['Stages', [
        ['pancake-toggle', 'Tiled shot ↔ viewfinder'],
        ['pancake-zoom-in', 'Zoom in one stage'],
        ['pancake-zoom-out', 'Zoom out one stage'],
        ['pancake-everything', 'Show everything / zoom into the nearest shot (again = back)'],
    ]],
    ['Saved frames', [
        ['frame-go-1', 'Go to frame 1 (2–10 alike)'],
        ['frame-move-1', 'Move the window to frame 1'],
        ['frame-save-1', 'Save this frame as 1'],
        ['frame-save-new', 'Save this frame under the next free number'],
        ['frame-forget', 'Forget this frame’s number'],
    ]],
    ['Tiled shot', [
        ['tile-focus-left', 'Focus the tile to the left (and right, up, down)'],
        ['tile-swap-left', 'Swap with the tile to the left'],
        ['tile-grow-width', 'Grow the tile’s width'],
        ['tile-shrink-width', 'Shrink the tile’s width'],
        ['tile-grow-height', 'Grow the tile’s height'],
        ['tile-shrink-height', 'Shrink the tile’s height'],
        ['tile-resize-mode', 'Resize mode: h j k l / arrows resize, Return leaves'],
        ['tile-fullscreen', 'Fullscreen'],
        ['tile-split-horizontal', 'Next window beside the tile'],
        ['tile-split-vertical', 'Next window below the tile'],
        ['tile-split-toggle', 'Turn the split'],
        ['tile-float', 'Float out / tile in'],
        ['tile-focus-toggle', 'Focus tiles ↔ floating windows'],
    ]],
];

export default class PancakePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({title: 'Pancake', icon_name: 'preferences-desktop-symbolic'});
        window.add(page);

        const view = new Adw.PreferencesGroup({
            title: 'Viewfinder',
            description: 'The frame you aim at the table before zooming in to tile.',
        });
        page.add(view);
        const zoom = new Adw.SpinRow({
            title: 'Viewfinder zoom',
            subtitle: 'How far out the viewfinder sits, in percent; the tiled preview is halfway in',
            adjustment: new Gtk.Adjustment({lower: 20, upper: 95, step_increment: 5, page_increment: 10}),
        });
        zoom.value = settings.get_int('viewfinder-zoom');
        zoom.connect('notify::value', () => settings.set_int('viewfinder-zoom', Math.round(zoom.value)));
        view.add(zoom);
        const pan = new Adw.SpinRow({
            title: 'Three-finger pan speed',
            subtitle: 'The frame’s travel for the fingers’ travel, in the viewfinder',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.25, upper: 5, step_increment: 0.25, page_increment: 1}),
        });
        pan.value = settings.get_double('viewfinder-pan');
        pan.connect('notify::value', () => settings.set_double('viewfinder-pan', pan.value));
        view.add(pan);
        const reset = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER});
        reset.connect('clicked', () => {
            for (const k of ['viewfinder-zoom', 'viewfinder-pan', 'interact-min'])
                settings.reset(k);
            zoom.value = settings.get_int('viewfinder-zoom');
            pan.value = settings.get_double('viewfinder-pan');
            over.value = Math.round(settings.get_double('interact-min') * 100);
        });
        view.set_header_suffix(reset);

        const table = new Adw.PreferencesGroup({
            title: 'Zoomed out',
            description: 'Past the viewfinder windows stay usable (Freeform); further out they take no ' +
                'input and can be moved, resized and Shift-selected (Overview).',
        });
        page.add(table);
        const over = new Adw.SpinRow({
            title: 'Overview below',
            subtitle: 'Zoom in percent where the Overview starts',
            adjustment: new Gtk.Adjustment({lower: 5, upper: 60, step_increment: 5, page_increment: 10}),
        });
        over.value = Math.round(settings.get_double('interact-min') * 100);
        over.connect('notify::value', () => settings.set_double('interact-min', over.value / 100));
        table.add(over);
        const tap = new Adw.SwitchRow({
            title: 'Super shows everything',
            subtitle: 'Super tapped alone fits every window in view (in Freeform or the Overview: zooms into ' +
                'the nearest shot; tapped again: back). Off: Super opens GNOME’s Activities.',
        });
        settings.bind('super-tap', tap, 'active', 0 /* Gio.SettingsBindFlags.DEFAULT */);
        table.add(tap);
        const SNAP = [['resist', 'Resist'], ['magnet', 'Magnet']];
        const snap = new Adw.ComboRow({
            title: 'Window edges while dragging',
            subtitle: 'Resist: an edge stops where it meets a neighbour, a screen or a preset size, until ' +
                'pushed past (GNOME’s feel). Magnet: it jumps on within reach and holds (driftwm’s).',
            model: Gtk.StringList.new(SNAP.map(([, label]) => label)),
        });
        snap.selected = Math.max(0, SNAP.findIndex(([v]) => v === settings.get_string('drag-snapping')));
        snap.connect('notify::selected', () => settings.set_string('drag-snapping', SNAP[snap.selected][0]));
        table.add(snap);

        const keys = new Adw.PreferencesPage({title: 'Shortcuts', icon_name: 'input-keyboard-symbolic'});
        window.add(keys);
        for (const [title, list] of SHORTCUTS) {
            const g = new Adw.PreferencesGroup({title});
            keys.add(g);
            for (const [key, label] of list) {
                const row = new Adw.ActionRow({title: label});
                const accels = settings.get_strv(key);
                const shown = new Gtk.ShortcutLabel({
                    accelerator: accels[0] ?? '', disabled_text: 'Off', valign: Gtk.Align.CENTER,
                });
                row.add_suffix(shown);
                row.set_tooltip_text(`gsettings key: ${key}`);
                g.add(row);
            }
        }
        const hint = new Adw.PreferencesGroup({
            description: 'Change a shortcut with: gsettings --schemadir ~/.local/share/gnome-shell/extensions/' +
                'pancake@pancake.dev/schemas set org.gnome.shell.extensions.pancake KEY "[\'<Super><Alt>x\']"',
        });
        keys.add(hint);
    }
}
