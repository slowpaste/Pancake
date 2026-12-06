/* pancake-frames: the bar's saved-frame numbers, as a waybar CFFI module.
 *
 * Replaces waybar's ext/workspaces for Pancake: one button per saved frame
 * (driftwm bookmarks), then "+". Hovering the numbers opens one minimap
 * popup below them, shared by all of them: sliding along the numbers keeps
 * it open and only moves the highlight (the hovered frame in amber, the
 * frame on screen now dashed, every window at home). Move down into it and
 * click a window to go to it (its shot), or a frame's empty part to go to
 * that frame.
 *
 *   click         go to the frame (frame-go N); "+" saves the current frame
 *   middle-click  put the current frame under this number (frame-save N)
 *   right-click   forget this number (frame-forget N)
 *
 * Data comes from `driftwm msg frames` (plain text), polled once a second
 * and again whenever the pointer enters the module.
 *
 * Build: cc -shared -fPIC -O2 -o pancake-frames.so pancake-frames.c \
 *          $(pkg-config --cflags --libs gtk+-3.0)
 * Config: "cffi/frames": { "module_path": "/usr/local/lib/pancake/pancake-frames.so" }
 */
#include <gtk/gtk.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ---- the waybar CFFI ABI (resources/custom_modules/cffi_example) ---- */
typedef struct wbcffi_module wbcffi_module;
typedef struct {
	wbcffi_module *obj;
	const char *waybar_version;
	GtkContainer *(*get_root_widget)(wbcffi_module *obj);
	void (*queue_update)(wbcffi_module *);
} wbcffi_init_info;
typedef struct {
	const char *key;
	const char *value;
} wbcffi_config_entry;

const size_t wbcffi_version = 2;

/* ---- the table, as driftwm reports it ---- */
typedef struct {
	double x, y, w, h;
} Rect;

typedef struct {
	char name[64];
	Rect rect;
} Frame;

typedef struct {
	unsigned long id;
	char app[128];
	Rect rect;
	gboolean focused;
} Win;

typedef struct {
	Frame *frames;
	int n_frames;
	Win *wins; /* bottom of the stack first */
	int n_wins;
	Rect view;
	char current[64];
} Table;

/* The minimap's canvas → popup transform, from the last draw. */
typedef struct {
	double s, ox, oy;
	gboolean valid;
} Xform;

typedef struct {
	GtkWidget *ebox; /* the module, hover target */
	GtkBox *box;     /* the number buttons */
	GtkWidget *popup;
	GtkWidget *area;
	Table table;
	Xform xf;
	char shown[1024]; /* the frame names the buttons were built for */
	char hl[64];      /* the number hovered last ("" = none) */
	int hover_win;    /* window under the pointer in the popup, or -1 */
	gboolean in_module, in_popup;
	guint hide_timer;
	gboolean busy; /* a query is in flight */
	guint timer;
} Mod;

/* The name "+" stands for: save the current frame under the next number. */
#define NEW_FRAME "+"
#define MAP_W 340
#define MAP_H 210
/* How long the popup waits, once the pointer is off both it and the
 * numbers, before it closes (long enough to cross the gap between them). */
#define HIDE_MS 350

static void table_free(Table *t)
{
	g_free(t->frames);
	g_free(t->wins);
	memset(t, 0, sizeof *t);
}

static void parse_table(const char *text, Table *t)
{
	GArray *frames = g_array_new(FALSE, TRUE, sizeof(Frame));
	GArray *wins = g_array_new(FALSE, TRUE, sizeof(Win));
	memset(t, 0, sizeof *t);
	gchar **lines = g_strsplit(text, "\n", -1);
	for (gchar **l = lines; *l; l++) {
		Frame f = {0};
		Win w = {0};
		if (sscanf(*l, "frame %63[^:]: %lf,%lf %lfx%lf", f.name, &f.rect.x, &f.rect.y,
			   &f.rect.w, &f.rect.h) == 5) {
			if (strstr(*l, "(here)"))
				g_strlcpy(t->current, f.name, sizeof t->current);
			g_array_append_val(frames, f);
		} else if (sscanf(*l, "view: %lf,%lf %lfx%lf", &t->view.x, &t->view.y, &t->view.w,
				  &t->view.h) == 4) {
		} else if (sscanf(*l, "window #%lu %127[^:]: %lf,%lf %lfx%lf", &w.id, w.app, &w.rect.x,
				  &w.rect.y, &w.rect.w, &w.rect.h) == 6) {
			w.focused = strstr(*l, "(focused)") != NULL;
			g_array_append_val(wins, w);
		}
	}
	g_strfreev(lines);
	t->n_frames = frames->len;
	t->frames = (Frame *)g_array_free(frames, FALSE);
	t->n_wins = wins->len;
	t->wins = (Win *)g_array_free(wins, FALSE);
}

static const Frame *find_frame(const Table *t, const char *name)
{
	for (int i = 0; i < t->n_frames; i++)
		if (strcmp(t->frames[i].name, name) == 0)
			return &t->frames[i];
	return NULL;
}

static gboolean contains(const Rect *r, double x, double y)
{
	return x >= r->x && x < r->x + r->w && y >= r->y && y < r->y + r->h;
}

/* ---- actions ---- */
static void run(const char *cmd)
{
	g_spawn_command_line_async(cmd, NULL);
}

static void run_action(const char *verb, const char *name)
{
	gchar *quoted = g_shell_quote(name);
	gchar *cmd = g_strdup_printf("driftwm msg action %s %s", verb, quoted);
	run(cmd);
	g_free(cmd);
	g_free(quoted);
}

static void refresh(Mod *m);
static void hide_popup(Mod *m);

/* ---- the minimap ---- */
static void grow(Rect *b, const Rect *r, gboolean *any)
{
	if (r->w <= 0 || r->h <= 0)
		return;
	if (!*any) {
		*b = *r;
		*any = TRUE;
		return;
	}
	double x1 = fmax(b->x + b->w, r->x + r->w), y1 = fmax(b->y + b->h, r->y + r->h);
	b->x = fmin(b->x, r->x);
	b->y = fmin(b->y, r->y);
	b->w = x1 - b->x;
	b->h = y1 - b->y;
}

static void rect_path(cairo_t *cr, const Rect *r, const Xform *xf)
{
	cairo_rectangle(cr, xf->ox + r->x * xf->s, xf->oy + r->y * xf->s, fmax(r->w * xf->s, 1),
			fmax(r->h * xf->s, 1));
}

static gboolean draw_map(GtkWidget *area, cairo_t *cr, gpointer data)
{
	Mod *m = data;
	const Table *t = &m->table;
	gboolean is_new = strcmp(m->hl, NEW_FRAME) == 0;
	const Frame *hovered = m->hl[0] && !is_new ? find_frame(t, m->hl) : NULL;

	int aw = gtk_widget_get_allocated_width(area), ah = gtk_widget_get_allocated_height(area);
	cairo_set_source_rgba(cr, 0.063, 0.063, 0.071, 0.96);
	cairo_paint(cr);

	Rect b = {0};
	gboolean any = FALSE;
	for (int i = 0; i < t->n_wins; i++)
		grow(&b, &t->wins[i].rect, &any);
	for (int i = 0; i < t->n_frames; i++)
		grow(&b, &t->frames[i].rect, &any);
	grow(&b, &t->view, &any);
	m->xf.valid = any;
	if (!any)
		return FALSE;
	double pad = 0.05 * fmax(b.w, b.h);
	b.x -= pad, b.y -= pad, b.w += 2 * pad, b.h += 2 * pad;
	Xform *xf = &m->xf;
	xf->s = fmin(aw / b.w, ah / b.h);
	xf->ox = (aw - b.w * xf->s) / 2 - b.x * xf->s;
	xf->oy = (ah - b.h * xf->s) / 2 - b.y * xf->s;

	cairo_set_line_width(cr, 1);
	/* Windows, at home. */
	for (int i = 0; i < t->n_wins; i++) {
		const Win *w = &t->wins[i];
		gboolean hot = i == m->hover_win;
		rect_path(cr, &w->rect, xf);
		cairo_set_source_rgba(cr, 0.9, 0.9, 0.92, hot ? 0.7 : w->focused ? 0.5 : 0.26);
		cairo_fill_preserve(cr);
		cairo_set_source_rgba(cr, 0.9, 0.9, 0.92, hot ? 1.0 : 0.6);
		cairo_stroke(cr);
	}
	/* Every saved frame, numbered. With the pointer in the popup they all
	 * light up with a number badge, so any of them is easy to pick; the one
	 * under the pointer (or the hovered number's) most. */
	cairo_select_font_face(cr, "sans-serif", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD);
	for (int i = 0; i < t->n_frames; i++) {
		const Frame *f = &t->frames[i];
		gboolean hot = f == hovered;
		gboolean lit = hot || m->in_popup;
		cairo_set_line_width(cr, hot ? 2 : 1);
		rect_path(cr, &f->rect, xf);
		if (lit) {
			cairo_set_source_rgba(cr, 0.937, 0.624, 0.153, hot ? 0.28 : 0.1);
			cairo_fill_preserve(cr);
			cairo_set_source_rgba(cr, 0.937, 0.624, 0.153, hot ? 1.0 : 0.7);
		} else {
			cairo_set_source_rgba(cr, 1, 1, 1, 0.3);
		}
		cairo_stroke(cr);
		double fx = xf->ox + f->rect.x * xf->s, fy = xf->oy + f->rect.y * xf->s;
		if (m->in_popup) {
			cairo_text_extents_t te;
			cairo_set_font_size(cr, 13);
			cairo_text_extents(cr, f->name, &te);
			double bw = fmax(te.x_advance + 10, 20), bh = 18;
			cairo_rectangle(cr, fx + 3, fy + 3, bw, bh);
			cairo_set_source_rgba(cr, 0.937, 0.624, 0.153, hot ? 1.0 : 0.85);
			cairo_fill(cr);
			cairo_set_source_rgb(cr, 0.063, 0.063, 0.071);
			cairo_move_to(cr, fx + 3 + (bw - te.x_advance) / 2, fy + 3 + 13.5);
			cairo_show_text(cr, f->name);
		} else {
			cairo_set_font_size(cr, 11);
			cairo_set_source_rgba(cr, 1, 1, 1, hot ? 1.0 : 0.6);
			cairo_move_to(cr, fx + 4, fy + 13);
			cairo_show_text(cr, f->name);
		}
	}
	/* The frame on screen now. */
	double dash[] = {3, 3};
	cairo_save(cr);
	cairo_set_line_width(cr, is_new ? 2 : 1);
	cairo_set_dash(cr, dash, 2, 0);
	rect_path(cr, &t->view, xf);
	if (is_new)
		cairo_set_source_rgb(cr, 0.937, 0.624, 0.153);
	else
		cairo_set_source_rgba(cr, 1, 1, 1, 0.85);
	cairo_stroke(cr);
	cairo_restore(cr);
	if (is_new) {
		cairo_set_source_rgb(cr, 0.937, 0.624, 0.153);
		cairo_move_to(cr, xf->ox + t->view.x * xf->s + 4, xf->oy + t->view.y * xf->s + 13);
		cairo_show_text(cr, "+ save here");
	}
	/* What a click would do. */
	if (m->hover_win >= 0 || (m->in_popup && hovered)) {
		gchar *label = m->hover_win >= 0
				       ? g_strdup_printf("go to %s", t->wins[m->hover_win].app)
				       : g_strdup_printf("go to frame %s", hovered->name);
		cairo_set_font_size(cr, 11);
		cairo_set_source_rgba(cr, 1, 1, 1, 0.9);
		cairo_move_to(cr, 8, ah - 8);
		cairo_show_text(cr, label);
		g_free(label);
	}
	return FALSE;
}

/* The canvas point under popup coords (x, y). */
static gboolean to_canvas(const Mod *m, double x, double y, double *cx, double *cy)
{
	if (!m->xf.valid || m->xf.s <= 0)
		return FALSE;
	*cx = (x - m->xf.ox) / m->xf.s;
	*cy = (y - m->xf.oy) / m->xf.s;
	return TRUE;
}

/* The topmost window at popup coords, or -1. */
static int win_at(const Mod *m, double x, double y)
{
	double cx, cy;
	if (!to_canvas(m, x, y, &cx, &cy))
		return -1;
	for (int i = m->table.n_wins - 1; i >= 0; i--)
		if (contains(&m->table.wins[i].rect, cx, cy))
			return i;
	return -1;
}

static void set_highlight(Mod *m, const char *name);

/* The topmost saved frame at popup coords, or NULL. */
static const Frame *frame_at(const Mod *m, double x, double y)
{
	double cx, cy;
	if (!to_canvas(m, x, y, &cx, &cy))
		return NULL;
	for (int i = m->table.n_frames - 1; i >= 0; i--)
		if (contains(&m->table.frames[i].rect, cx, cy))
			return &m->table.frames[i];
	return NULL;
}

static gboolean on_map_motion(GtkWidget *w, GdkEventMotion *ev, gpointer data)
{
	Mod *m = data;
	(void)w;
	int hit = win_at(m, ev->x, ev->y);
	if (hit != m->hover_win) {
		m->hover_win = hit;
		gtk_widget_queue_draw(m->area);
	}
	/* Off any window, the frame under the pointer is the one a click takes,
	 * and its number on the bar lights up with it. */
	const Frame *f = hit < 0 ? frame_at(m, ev->x, ev->y) : NULL;
	const char *name = f ? f->name : "";
	if (strcmp(name, m->hl) != 0)
		set_highlight(m, name);
	return FALSE;
}

static gboolean on_map_press(GtkWidget *w, GdkEventButton *ev, gpointer data)
{
	Mod *m = data;
	(void)w;
	if (ev->type != GDK_BUTTON_PRESS || ev->button != 1)
		return FALSE;
	int hit = win_at(m, ev->x, ev->y);
	double cx, cy;
	if (hit >= 0) {
		gchar *cmd = g_strdup_printf("driftwm msg focus --id %lu", m->table.wins[hit].id);
		run(cmd);
		g_free(cmd);
	} else if (to_canvas(m, ev->x, ev->y, &cx, &cy)) {
		const Frame *f = frame_at(m, ev->x, ev->y);
		if (f)
			run_action("frame-go", f->name);
	}
	hide_popup(m);
	refresh(m);
	return TRUE;
}

/* ---- showing and hiding the popup ---- */
static void cancel_hide(Mod *m)
{
	if (m->hide_timer) {
		g_source_remove(m->hide_timer);
		m->hide_timer = 0;
	}
}

static void hide_popup(Mod *m)
{
	cancel_hide(m);
	if (m->popup)
		gtk_widget_hide(m->popup);
	m->in_popup = FALSE;
	m->hover_win = -1;
}

static gboolean on_hide_timeout(gpointer data)
{
	Mod *m = data;
	m->hide_timer = 0;
	if (!m->in_module && !m->in_popup)
		hide_popup(m);
	return G_SOURCE_REMOVE;
}

static void schedule_hide(Mod *m)
{
	cancel_hide(m);
	m->hide_timer = g_timeout_add(HIDE_MS, on_hide_timeout, m);
}

static gboolean on_popup_crossing(GtkWidget *w, GdkEventCrossing *ev, gpointer data)
{
	Mod *m = data;
	(void)w;
	/* Crossings into child windows don't count as leaving. */
	if (ev->detail == GDK_NOTIFY_INFERIOR)
		return FALSE;
	m->in_popup = ev->type == GDK_ENTER_NOTIFY;
	gtk_widget_queue_draw(m->area);
	if (m->in_popup) {
		cancel_hide(m);
	} else {
		if (m->hover_win != -1) {
			m->hover_win = -1;
			gtk_widget_queue_draw(m->area);
		}
		schedule_hide(m);
	}
	return FALSE;
}

static void ensure_popup(Mod *m)
{
	if (m->popup)
		return;
	m->popup = gtk_window_new(GTK_WINDOW_POPUP);
	gtk_window_set_type_hint(GTK_WINDOW(m->popup), GDK_WINDOW_TYPE_HINT_DROPDOWN_MENU);
	gtk_window_set_resizable(GTK_WINDOW(m->popup), FALSE);
	m->area = gtk_drawing_area_new();
	gtk_widget_set_size_request(m->area, MAP_W, MAP_H);
	gtk_widget_add_events(m->area, GDK_POINTER_MOTION_MASK | GDK_BUTTON_PRESS_MASK |
					       GDK_ENTER_NOTIFY_MASK | GDK_LEAVE_NOTIFY_MASK);
	g_signal_connect(m->area, "draw", G_CALLBACK(draw_map), m);
	g_signal_connect(m->area, "motion-notify-event", G_CALLBACK(on_map_motion), m);
	g_signal_connect(m->area, "button-press-event", G_CALLBACK(on_map_press), m);
	g_signal_connect(m->area, "enter-notify-event", G_CALLBACK(on_popup_crossing), m);
	g_signal_connect(m->area, "leave-notify-event", G_CALLBACK(on_popup_crossing), m);
	gtk_container_add(GTK_CONTAINER(m->popup), m->area);
	gtk_widget_show(m->area);
}

/* Open the popup under the numbers (anchored at the module's left edge, so
 * it stays put as the pointer slides along them). */
static void show_popup(Mod *m)
{
	if (m->table.n_wins == 0 && m->table.n_frames == 0)
		return;
	ensure_popup(m);
	if (gtk_widget_get_visible(m->popup)) {
		gtk_widget_queue_draw(m->area);
		return;
	}
	GtkWidget *top = gtk_widget_get_toplevel(m->ebox);
	if (!GTK_IS_WINDOW(top))
		return;
	gtk_window_set_transient_for(GTK_WINDOW(m->popup), GTK_WINDOW(top));
	gtk_window_set_attached_to(GTK_WINDOW(m->popup), m->ebox);
	gtk_widget_realize(m->popup);
	int x = 0, y = 0;
	gtk_widget_translate_coordinates(m->ebox, top, 0, 0, &x, &y);
	GdkRectangle anchor = {x, y, gtk_widget_get_allocated_width(m->ebox),
			       gtk_widget_get_allocated_height(m->ebox)};
	gdk_window_move_to_rect(gtk_widget_get_window(m->popup), &anchor, GDK_GRAVITY_SOUTH_WEST,
				GDK_GRAVITY_NORTH_WEST,
				GDK_ANCHOR_FLIP_Y | GDK_ANCHOR_SLIDE_X | GDK_ANCHOR_SLIDE_Y, 0, 4);
	gtk_widget_show(m->popup);
}

/* ---- buttons ---- */
static gboolean on_press(GtkWidget *button, GdkEventButton *ev, gpointer data)
{
	Mod *m = data;
	const char *name = g_object_get_data(G_OBJECT(button), "frame");
	if (ev->type != GDK_BUTTON_PRESS)
		return FALSE;
	gboolean is_new = strcmp(name, NEW_FRAME) == 0;
	if (ev->button == 1)
		run_action(is_new ? "frame-save" : "frame-go", is_new ? "" : name);
	else if (ev->button == 2 && !is_new)
		run_action("frame-save", name);
	else if (ev->button == 3 && !is_new)
		run_action("frame-forget", name);
	else
		return FALSE;
	refresh(m);
	return TRUE;
}

static void set_highlight(Mod *m, const char *name)
{
	g_strlcpy(m->hl, name ? name : "", sizeof m->hl);
	GList *kids = gtk_container_get_children(GTK_CONTAINER(m->box));
	for (GList *k = kids; k; k = k->next) {
		const char *n = g_object_get_data(G_OBJECT(k->data), "frame");
		GtkStyleContext *sc = gtk_widget_get_style_context(GTK_WIDGET(k->data));
		if (n && strcmp(n, m->hl) == 0)
			gtk_style_context_add_class(sc, "hover");
		else
			gtk_style_context_remove_class(sc, "hover");
	}
	g_list_free(kids);
	if (m->area)
		gtk_widget_queue_draw(m->area);
}

static gboolean on_button_enter(GtkWidget *button, GdkEventCrossing *ev, gpointer data)
{
	Mod *m = data;
	(void)ev;
	set_highlight(m, g_object_get_data(G_OBJECT(button), "frame"));
	show_popup(m);
	return FALSE;
}

static GtkWidget *make_button(Mod *m, const char *name)
{
	GtkWidget *b = gtk_button_new_with_label(name);
	gtk_button_set_relief(GTK_BUTTON(b), GTK_RELIEF_NONE);
	g_object_set_data_full(G_OBJECT(b), "frame", g_strdup(name), g_free);
	g_signal_connect(b, "button-press-event", G_CALLBACK(on_press), m);
	g_signal_connect(b, "enter-notify-event", G_CALLBACK(on_button_enter), m);
	gtk_widget_show(b);
	gtk_container_add(GTK_CONTAINER(m->box), b);
	return b;
}

static void sync_buttons(Mod *m)
{
	GString *names = g_string_new("");
	for (int i = 0; i < m->table.n_frames; i++)
		g_string_append_printf(names, "%s\n", m->table.frames[i].name);
	if (strcmp(names->str, m->shown) != 0) {
		g_strlcpy(m->shown, names->str, sizeof m->shown);
		GList *kids = gtk_container_get_children(GTK_CONTAINER(m->box));
		for (GList *k = kids; k; k = k->next)
			gtk_widget_destroy(GTK_WIDGET(k->data));
		g_list_free(kids);
		for (int i = 0; i < m->table.n_frames; i++)
			make_button(m, m->table.frames[i].name);
		make_button(m, NEW_FRAME);
	}
	g_string_free(names, TRUE);
	GList *kids = gtk_container_get_children(GTK_CONTAINER(m->box));
	for (GList *k = kids; k; k = k->next) {
		const char *name = g_object_get_data(G_OBJECT(k->data), "frame");
		GtkStyleContext *sc = gtk_widget_get_style_context(GTK_WIDGET(k->data));
		if (name && strcmp(name, m->table.current) == 0)
			gtk_style_context_add_class(sc, "active");
		else
			gtk_style_context_remove_class(sc, "active");
	}
	g_list_free(kids);
	set_highlight(m, m->hl);
}

/* ---- the module as a whole ---- */
static gboolean on_module_crossing(GtkWidget *w, GdkEventCrossing *ev, gpointer data)
{
	Mod *m = data;
	(void)w;
	if (ev->detail == GDK_NOTIFY_INFERIOR)
		return FALSE;
	m->in_module = ev->type == GDK_ENTER_NOTIFY;
	if (m->in_module) {
		cancel_hide(m);
		refresh(m);
	} else {
		schedule_hide(m);
	}
	return FALSE;
}

/* ---- polling driftwm ---- */
static void on_frames(GObject *src, GAsyncResult *res, gpointer data)
{
	Mod *m = data;
	gchar *out = NULL;
	m->busy = FALSE;
	if (g_subprocess_communicate_utf8_finish(G_SUBPROCESS(src), res, &out, NULL, NULL) &&
	    g_subprocess_get_successful(G_SUBPROCESS(src)) && out) {
		table_free(&m->table);
		parse_table(out, &m->table);
		if (m->hover_win >= m->table.n_wins)
			m->hover_win = -1;
		sync_buttons(m);
	}
	g_free(out);
	g_object_unref(src);
}

static void refresh(Mod *m)
{
	if (m->busy)
		return;
	GSubprocess *p = g_subprocess_new(G_SUBPROCESS_FLAGS_STDOUT_PIPE | G_SUBPROCESS_FLAGS_STDERR_SILENCE,
					  NULL, "driftwm", "msg", "frames", NULL);
	if (!p)
		return;
	m->busy = TRUE;
	g_subprocess_communicate_utf8_async(p, NULL, NULL, on_frames, m);
}

static gboolean on_tick(gpointer data)
{
	refresh(data);
	return G_SOURCE_CONTINUE;
}

void *wbcffi_init(const wbcffi_init_info *info, const wbcffi_config_entry *entries, size_t n)
{
	(void)entries, (void)n;
	Mod *m = g_new0(Mod, 1);
	m->hover_win = -1;
	GtkContainer *root = info->get_root_widget(info->obj);
	/* Waybar styles #workspaces buttons; reuse that look. */
	m->ebox = gtk_event_box_new();
	gtk_widget_set_name(m->ebox, "workspaces");
	gtk_widget_add_events(m->ebox, GDK_ENTER_NOTIFY_MASK | GDK_LEAVE_NOTIFY_MASK);
	g_signal_connect(m->ebox, "enter-notify-event", G_CALLBACK(on_module_crossing), m);
	g_signal_connect(m->ebox, "leave-notify-event", G_CALLBACK(on_module_crossing), m);
	m->box = GTK_BOX(gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 0));
	gtk_container_add(GTK_CONTAINER(m->ebox), GTK_WIDGET(m->box));
	gtk_container_add(root, m->ebox);
	gtk_widget_show_all(m->ebox);
	make_button(m, NEW_FRAME);
	refresh(m);
	m->timer = g_timeout_add_seconds(1, on_tick, m);
	return m;
}

void wbcffi_deinit(void *instance)
{
	Mod *m = instance;
	if (m->timer)
		g_source_remove(m->timer);
	cancel_hide(m);
	if (m->popup)
		gtk_widget_destroy(m->popup);
	table_free(&m->table);
	g_free(m);
}
