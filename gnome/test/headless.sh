#!/bin/sh
# GNOME Shell, headless, with the Pancake extension: for testing without a
# session. Everything is private to a temp dir (bus, settings, runtime dir,
# Wayland socket), so the running desktop is untouched.
#
#   gnome/test/headless.sh start [MUTTER_ROOT]   start; prints the env file
#   gnome/test/headless.sh stop
#   . "$(gnome/test/headless.sh env)"            use the session (gdbus, apps)
#
# MUTTER_ROOT: a directory the patched mutter RPMs were unpacked into
# (rpm2cpio); the test shell runs it in place of the installed mutter, in a
# private mount namespace (nothing on the system changes).
set -eu
REPO=$(cd "$(dirname "$0")/../.." && pwd)
STATE=${TMPDIR:-/tmp}/pancake-gnome-test
ENV_FILE=$STATE/env

case "${1:-}" in
env)
  echo "$ENV_FILE"
  ;;
stop)
  [ -d "$STATE" ] || exit 0
  # Everything started in the test session (the shell, apps, services the
  # private bus activated) has its runtime dir in the environment.
  for d in /proc/[0-9]*; do
    if { tr '\0' '\n' < "$d/environ"; } 2>/dev/null | grep -qx "XDG_RUNTIME_DIR=$STATE/run"; then
      kill "${d#/proc/}" 2>/dev/null || true
    fi
  done
  sleep 1
  for m in "$STATE/run/doc" "$STATE/run/gvfs"; do
    fusermount3 -uz "$m" 2>/dev/null || fusermount -uz "$m" 2>/dev/null || true
  done
  rm -rf "$STATE"
  ;;
start)
  "$0" stop
  mkdir -p "$STATE"/config "$STATE"/data/gnome-shell/extensions "$STATE"/cache "$STATE"/state "$STATE"/run
  chmod 700 "$STATE/run"
  ln -s "$REPO/gnome/extension/pancake@pancake.dev" "$STATE/data/gnome-shell/extensions/"
  {
    echo "export XDG_CONFIG_HOME=$STATE/config XDG_DATA_HOME=$STATE/data"
    echo "export XDG_CACHE_HOME=$STATE/cache XDG_STATE_HOME=$STATE/state XDG_RUNTIME_DIR=$STATE/run"
    echo "export XDG_DATA_DIRS=$STATE/data:/usr/local/share:/usr/share"
    echo "export WAYLAND_DISPLAY=pancake-test GDK_BACKEND=wayland PANCAKE_TEST=1"
    echo "unset DISPLAY"
  } > "$ENV_FILE"
  . "$ENV_FILE"
  dbus-daemon --session --fork --print-address=3 --print-pid=4 3>"$STATE/bus" 4>"$STATE/pids"
  echo "export DBUS_SESSION_BUS_ADDRESS=$(cat "$STATE/bus")" >> "$ENV_FILE"
  . "$ENV_FILE"
  gsettings set org.gnome.shell enabled-extensions "['pancake@pancake.dev']"
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
  gsettings set org.gnome.desktop.interface enable-hot-corners true  # Pancake's corner (the frame map)
  shell="gnome-shell --headless --no-x11 --virtual-monitor 1920x1080 --wayland-display pancake-test"
  if [ -n "${2:-}" ]; then
    # The patched mutter replaces the installed one for this shell only: a
    # private mount namespace with its libraries bind-mounted over /usr.
    root=$(cd "$2" && pwd)
    # Two user namespaces: root in the outer one to bind-mount, back to the
    # user's own uid in the inner one so D-Bus and Wayland see the user.
    unshare -U -r -m sh -euc "
      mount --rbind '$root/usr/lib64/mutter-51' /usr/lib64/mutter-51
      for f in '$root'/usr/lib64/libmutter-51.so*; do
        [ -L \"\$f\" ] || mount --bind \"\$f\" /usr/lib64/\$(basename \"\$f\")
      done
      exec unshare -U --map-user=$(id -u) --map-group=$(id -g) $shell" > "$STATE/shell.log" 2>&1 &
  else
    $shell > "$STATE/shell.log" 2>&1 &
  fi
  echo $! >> "$STATE/pids"
  for _ in $(seq 100); do
    gdbus call --session -d dev.pancake.Shell -o /dev/pancake/Shell -m dev.pancake.Shell.State \
      >/dev/null 2>&1 && break
    sleep 0.2
  done
  echo "$ENV_FILE"
  ;;
*)
  sed -n '2,13p' "$0"
  exit 2
  ;;
esac
