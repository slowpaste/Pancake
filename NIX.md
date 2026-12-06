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

In `/etc/nixos/flake.nix` (replace `YOU` with your user name):

```nix
{
  inputs = {
    # ...your existing inputs...
    pancake = {
      # path: rather than git+file:, so root (nixos-rebuild) can read
      # repos you own without git's "dubious ownership" refusal.
      url = "path:/home/YOU/src/pancake";
      inputs.driftwm.url = "path:/home/YOU/src/driftwm";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { nixpkgs, pancake, ... }: {
    nixosConfigurations.HOSTNAME = nixpkgs.lib.nixosSystem {
      modules = [
        ./configuration.nix
        pancake.nixosModules.default
        { programs.pancake.enable = true; }
      ];
    };
  };
}
```

Then rebuild. The first build compiles the compositor (Rust), which takes a
few minutes:

```sh
sudo nixos-rebuild switch --flake /etc/nixos#HOSTNAME
```

To check that it builds first, without touching your system:
`nix build ~/src/pancake --override-input driftwm path:$HOME/src/driftwm`.

## 3. Log in

Log out, then pick **Pancake** in the login screen's session menu (the gear
icon on GDM, the session dropdown on SDDM). You need a local session on real
hardware: the touchpad gestures need it, and it won't run over SSH.

## Getting around

**Mod** is the Super (Windows) key.

| Do | To |
|---|---|
| Tap Mod alone | Zoom out over the whole table; tap again to go back |
| Mod+V, or right/middle-click on empty table | Viewfinder on/off: zoomed out, the mouse steers a frame |
| Wheel up / down on empty table (Mod+wheel over windows) | Zoom in a step (tile what's in the frame, then full size) / out |
| 3-finger pinch | Zoom; let go to settle on tiled / viewfinder / map |
| 3-finger swipe, zoomed in | Jump to the next group of windows that way. Swipe back to return |
| 3-finger swipe, zoomed out | Pan the table |
| Mod+A | App grid (type to search, Enter to launch). A new window joins the tiles on screen |
| Mod+H/J/K/L or arrows | Focus the tile left/down/up/right |
| Mod+Shift+H/J/K/L | Swap tiles |
| Mod+Shift+1…9, Mod+1…9 | Save the current frame under a number, go back to it |
| Mod+Ctrl+Shift+Q, or the power icon on the bar (click twice) | Log out |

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
