# Pancake's session pieces on top of the driftwm fork: the bar and the dock
# (GTK4 layer-shell apps), the wallpaper shader, the config, and a "Pancake"
# login session. `driftwm` is the fork's package.
{ lib
, stdenv
, runCommand
, makeWrapper
, wrapGAppsHook4
, gobject-introspection
, python3
, gtk4
, gtk4-layer-shell
, glib
, dunst
, wireplumber
, pulseaudio
, networkmanager
, util-linux
, polkit
, procps
, swaylock
, swayidle
, wlopm
, wlsunset
, grim
, slurp
, wl-clipboard
, libnotify
, xdg-user-dirs
, xdg-utils
, gnome-keyring
, driftwm
}:

let
  src = lib.cleanSourceWith {
    src = ../.;
    filter = path: type:
      let rel = lib.removePrefix (toString ../. + "/") (toString path);
      in lib.any (p: rel == p || lib.hasPrefix (p + "/") rel)
        [ "bar" "dock" "config" "session" ];
  };

  # The bar and the dock: Python GTK4 layer-shell apps.
  gtkApp = name: file: tools: stdenv.mkDerivation {
    pname = name;
    version = "0.1";
    inherit src;
    nativeBuildInputs = [ wrapGAppsHook4 gobject-introspection ];
    # polkit: the bar's PolkitAgent typelib (it is the session's polkit agent)
    buildInputs = [ (python3.withPackages (ps: [ ps.pygobject3 ps.pycairo ])) gtk4 gtk4-layer-shell glib polkit ];
    dontBuild = true;
    installPhase = ''
      install -Dm755 ${file} $out/bin/${name}
      # It preloads the layer-shell library by name; give it the store path.
      substituteInPlace $out/bin/${name} \
        --replace-fail '"libgtk4-layer-shell.so.0"' '"${gtk4-layer-shell}/lib/libgtk4-layer-shell.so.0"'
      patchShebangs $out/bin/${name}
    '';
    preFixup = ''
      gappsWrapperArgs+=(--prefix PATH : ${lib.makeBinPath tools})
    '';
  };
  dock = gtkApp "pancake-dock" "dock/pancake-dock" [ driftwm ];
  # The bar drives the session's own services through their CLIs.
  bar = gtkApp "pancake-bar" "bar/pancake-bar"
    [ driftwm wireplumber pulseaudio networkmanager util-linux procps wlsunset ];
in
stdenv.mkDerivation {
  pname = "pancake";
  version = "0.1";
  inherit src;
  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;

  installPhase = ''
    share=$out/share/pancake
    install -Dm644 config/wallpapers/pastel.glsl $share/wallpapers/pastel.glsl
    install -Dm644 config/driftwm.toml $share/driftwm.toml
    substituteInPlace $share/driftwm.toml \
      --replace-fail /usr/local/share/pancake/wallpapers/pastel.glsl $share/wallpapers/pastel.glsl

    mkdir -p $out/bin
    ln -s ${bar}/bin/pancake-bar $out/bin/pancake-bar
    install -Dm644 session/swaylock.conf $share/swaylock.conf
    install -Dm644 session/dunstrc $share/dunstrc
    for t in pancake-lock pancake-idle pancake-screenshot pancake-presence; do
      install -Dm755 session/$t $out/bin/$t
      # swaylock comes from the system (it needs security.pam.services.swaylock)
      wrapProgram $out/bin/$t --set-default PANCAKE_SHARE $share \
        --prefix PATH : $out/bin:${lib.makeBinPath [ python3 swayidle wlopm grim slurp wl-clipboard libnotify xdg-user-dirs xdg-utils procps driftwm ]} \
        --suffix PATH : ${lib.makeBinPath [ swaylock ]}
    done
    ln -s ${dock}/bin/pancake-dock $out/bin/pancake-dock

    # The session helpers (vm/pancake/pancake-autostart, with NixOS paths).
    # Wi-Fi, Bluetooth and sound live in the bar's quick settings, so no
    # tray applets are started for them.
    # The bar is also the polkit agent.
    cat > $out/bin/pancake-autostart <<EOF
    #!/bin/sh
    export PATH=$out/bin:${lib.makeBinPath [ driftwm dunst gnome-keyring ]}:\$PATH
    pancake-bar &
    pancake-dock &
    if [ -e "\''${XDG_CONFIG_HOME:-\$HOME/.config}/dunst/dunstrc" ]; then dunst &
    else dunst -conf $share/dunstrc & fi
    pancake-idle &
    pancake-presence &
    gnome-keyring-daemon --start --components=secrets >/dev/null 2>&1 &
    EOF
    chmod 755 $out/bin/pancake-autostart

    # The login session: Pancake's config unless the user has their own
    # copy in ~/.config/pancake/driftwm.toml, then driftwm's session script.
    cat > $out/bin/pancake-session <<EOF
    #!/bin/sh
    own=\''${XDG_CONFIG_HOME:-\$HOME/.config}/pancake/driftwm.toml
    if [ -e "\$own" ]; then export DRIFTWM_CONFIG="\$own"
    else export DRIFTWM_CONFIG=$share/driftwm.toml; fi
    export PATH=$out/bin:\$PATH
    exec ${driftwm}/bin/driftwm-session "\$@"
    EOF
    chmod 755 $out/bin/pancake-session

    install -Dm644 /dev/stdin $out/share/wayland-sessions/pancake.desktop <<EOF
    [Desktop Entry]
    Name=Pancake
    Comment=driftwm with the Pancake viewfinder
    Exec=$out/bin/pancake-session
    Type=Application
    DesktopNames=driftwm
    EOF
  '';

  passthru = {
    providedSessions = [ "pancake" ];
    inherit bar dock;
  };

  meta = {
    description = "Pancake: a zoomable tabletop desktop with viewfinder tiling, on driftwm";
    license = lib.licenses.gpl3Plus;
    platforms = [ "x86_64-linux" "aarch64-linux" ];
    mainProgram = "pancake-session";
  };
}
