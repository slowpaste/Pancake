# Trying Pancake on NixOS

Pancake is a desktop where all your windows sit on one big table. You zoom
out to see it, aim a frame at some windows, and zoom in: whatever is in the
frame gets tiled to fill the screen. It runs as its own login session (a fork
of the driftwm compositor), so trying it doesn't touch your normal desktop.

It's an early prototype. Expect rough edges.

## 1. Unpack the two repos

You got two git bundle files. Clone them anywhere, e.g. `~/src`:

```sh
mkdir -p ~/src && cd ~/src
git clone -b main /path/to/pancake.bundle pancake
git clone -b pancake /path/to/driftwm.bundle driftwm
```

## 2. Add it to your system flake

These steps fit a config shaped like NIXLAB (niri + DankMaterialShell,
greetd autologin, `/etc/nixos` as a flake), and any other flake-based
NixOS config.

In `/etc/nixos/flake.nix`, add an input (replace `YOU` with your user name):

```nix
    #Pancake
    pancake = {
      # path: rather than git+file:, so root (nixos-rebuild) can read
      # repos you own without git's "dubious ownership" refusal.
      url                         = "path:/home/YOU/src/pancake";
      inputs.driftwm.url          = "path:/home/YOU/src/driftwm";
      inputs.nixpkgs.follows      = "nixpkgs";
    };
```

and add two entries to your system's `modules = [ ... ];` list:

```nix
        #Pancake
        inputs.pancake.nixosModules.default
        { programs.pancake.enable = true; }
```

(If your `outputs` doesn't bind `inputs@`, add `pancake` to its argument
list and write `pancake.nixosModules.default` instead.)

That's all Pancake needs. It doesn't touch niri, DMS or your other
sessions: it adds a "Pancake" session, its own bar, dock and
notifications (dunst) that only run inside it, and the xdg portals it
needs for screen sharing. Those are added next to your GNOME/gtk portals,
not instead of them.

## 3. A way to pick the session (greetd autologin)

If greetd logs you straight into niri (`default_session` runs
`niri-session`), there's no screen to pick Pancake from: logging out just
logs you into niri again. Keep the autologin at boot but get a session
menu after logging out by changing the greetd block (in NIXLAB it's in
`nax/materialshell/materialshell.nix`) to:

```nix
    services.greetd = {
        enable = true;
        settings = {
            # At boot: straight into niri, as before.
            initial_session = {
                command = "${pkgs.niri}/bin/niri-session";
                user = "YOU";
            };
            # After logging out: pick a session (Pancake, niri, ...).
            default_session = {
                command = "${pkgs.tuigreet}/bin/tuigreet --time --remember-session --sessions ${config.services.displayManager.sessionData.desktops}/share/wayland-sessions";
                user = "greeter";
            };
        };
    };
```

After logging out you type your password in tuigreet, so the "lockscreen
handles security" setup stays as safe as before. F3 picks the session,
and `--remember-session` keeps your last choice.

## 4. Rebuild and log in

The first build compiles the compositor (Rust), which takes a few minutes:

```sh
sudo nixos-rebuild switch --flake /etc/nixos#HOSTNAME
```

To check that it builds first, without touching your system:
`nix build ~/src/pancake --override-input driftwm path:$HOME/src/driftwm`.

Then log out of niri. In tuigreet press F3, pick **Pancake** and log in.
To get back, log out of Pancake (click the status icons on the right of
the bar, then the power button, then Log Out twice) and pick niri. Without greetd (GDM, SDDM), Pancake is in the
login screen's session menu instead.

The automatic updater (`nixos-updater`) doesn't need anything special: a
flake update re-reads the two clones in `~/src`.

## Getting around

**Mod** is the Super (Windows) key.

With a mouse:

| Do | To |
|---|---|
| Wheel down on empty table (Mod+wheel over windows) | Zoom out to the viewfinder: the mouse steers a frame over the table |
| Wheel up | Tile what's in the frame, then up again for full size |
| Right- or middle-click on empty table, or Mod+V | All the way out / all the way in |
| Hold left over a window while zoomed out | Pick it up and carry it; the wheel while holding steps through sizes |
| Tap Mod alone | Zoom out over the whole table; tap again to go back where you were |
| Mod+A | App grid (type to search, Enter to launch). A new window joins the tiles on screen |
| Mod+H/J/K/L or arrows | Focus the tile left/down/up/right |
| Mod+Shift+H/J/K/L | Swap tiles |
| Mod+Shift+1…9, Mod+1…9 | Save the current frame under a number, go back to it |
| Mod+Ctrl+Shift+Q, or the bar's quick settings → power → Log Out | Log out |
| Mod+Esc | Lock the screen (it also locks after 5 idle minutes) |
| Print, Shift+Print, Alt+Print | Screenshot of the screen, an area, the window (saved in Pictures/Screenshots) |

On a touchpad:

| Do | To |
|---|---|
| 3-finger pinch | Zoom; let go to settle on tiled / viewfinder / map |
| 3-finger swipe, zoomed in | Jump to the next group of windows that way. Swipe back to return |
| 3-finger swipe, zoomed out | Pan the table |

Two fingers on the touchpad always go to the app (scrolling, pinch zoom);
the desktop only uses three.

## Changing the config

The session uses Pancake's built-in config. To change it, copy it and edit
the copy; the session picks it up from then on:

```sh
mkdir -p ~/.config/pancake
cp /run/current-system/sw/share/pancake/driftwm.toml ~/.config/pancake/
chmod u+w ~/.config/pancake/driftwm.toml
```

All the options are listed in `~/src/driftwm/config.reference.toml`.

## Updating

When you get new bundles:

```sh
cd ~/src/pancake && git pull /path/to/new/pancake.bundle main
cd ~/src/driftwm && git pull /path/to/new/driftwm.bundle pancake
cd /etc/nixos && sudo nix flake update pancake pancake/driftwm
sudo nixos-rebuild switch --flake /etc/nixos#HOSTNAME
```

## When something breaks

- Compositor log: `journalctl --user -u driftwm -b`
- Pancake's state: `driftwm msg state` (run from a terminal inside Pancake)
- Pancake didn't show up at login: check `ls /run/current-system/sw/share/wayland-sessions/`.
