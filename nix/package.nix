# Pancake's session pieces on top of the driftwm fork: the bar (waybar config,
# status script, the frames CFFI module), the dock, the wallpaper shader, the
# config, and a "Pancake" login session. `driftwm` is the fork's package.
{ lib
, stdenv
, runCommand
, makeWrapper
, pkg-config
, wrapGAppsHook4
, gobject-introspection
, python3
, gtk3
, gtk4
, gtk4-layer-shell
, glib
, gawk
, procps
, coreutils
, waybar
, dunst
, polkit_gnome
, driftwm
}:

let
  src = lib.cleanSourceWith {
    src = ../.;
    filter = path: type:
      let rel = lib.removePrefix (toString ../. + "/") (toString path);
      in lib.any (p: rel == p || lib.hasPrefix (p + "/") rel)
        [ "bar" "dock" "config" ];
  };

  # The waybar module drawing saved-frame numbers and the minimap.
  frames = stdenv.mkDerivation {
    pname = "pancake-frames";
    version = "0.1";
    inherit src;
    nativeBuildInputs = [ pkg-config ];
    buildInputs = [ gtk3 ];
    buildPhase = ''
      $CC -shared -fPIC -O2 -Wall -o pancake-frames.so bar/pancake-frames.c \
        $(pkg-config --cflags --libs gtk+-3.0)
    '';
    installPhase = "install -Dm755 pancake-frames.so $out/lib/pancake/pancake-frames.so";
  };

  dock = stdenv.mkDerivation {
    pname = "pancake-dock";
    version = "0.1";
    inherit src;
    nativeBuildInputs = [ wrapGAppsHook4 gobject-introspection ];
    buildInputs = [ (python3.withPackages (ps: [ ps.pygobject3 ])) gtk4 gtk4-layer-shell glib ];
    dontBuild = true;
    installPhase = ''
      install -Dm755 dock/pancake-dock $out/bin/pancake-dock
      # It preloads the layer-shell library by name; give it the store path.
      substituteInPlace $out/bin/pancake-dock \
        --replace-fail '"libgtk4-layer-shell.so.0"' '"${gtk4-layer-shell}/lib/libgtk4-layer-shell.so.0"'
      patchShebangs $out/bin/pancake-dock
    '';
    preFixup = ''
      gappsWrapperArgs+=(--prefix PATH : ${lib.makeBinPath [ driftwm ]})
    '';
  };
in
stdenv.mkDerivation {
  pname = "pancake";
  version = "0.1";
  inherit src;
  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;

  installPhase = ''
    share=$out/share/pancake
    install -Dm644 bar/config.jsonc $share/bar/config.jsonc
    install -Dm644 bar/style.css $share/bar/style.css
    install -Dm644 config/wallpapers/pastel.glsl $share/wallpapers/pastel.glsl
    install -Dm644 config/driftwm.toml $share/driftwm.toml
    substituteInPlace $share/bar/config.jsonc \
      --replace-fail /usr/local/lib/pancake/pancake-frames.so ${frames}/lib/pancake/pancake-frames.so
    substituteInPlace $share/driftwm.toml \
      --replace-fail /usr/local/share/pancake/wallpapers/pastel.glsl $share/wallpapers/pastel.glsl

    install -Dm755 bar/pancake-status $out/bin/pancake-status
    wrapProgram $out/bin/pancake-status \
      --prefix PATH : ${lib.makeBinPath [ driftwm gawk procps coreutils ]}

    ln -s ${dock}/bin/pancake-dock $out/bin/pancake-dock

    # The session helpers (vm/pancake/pancake-autostart, with NixOS paths).
    # Applets that aren't installed are skipped.
    cat > $out/bin/pancake-autostart <<EOF
    #!/bin/sh
    export PATH=$out/bin:${lib.makeBinPath [ driftwm waybar dunst ]}:\$PATH
    waybar -c $share/bar/config.jsonc -s $share/bar/style.css &
    pancake-dock &
    dunst &
    ${polkit_gnome}/libexec/polkit-gnome-authentication-agent-1 &
    command -v nm-applet >/dev/null && nm-applet --indicator &
    command -v blueman-applet >/dev/null && blueman-applet &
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
    inherit frames dock;
  };

  meta = {
    description = "Pancake: a zoomable tabletop desktop with viewfinder tiling, on driftwm";
    license = lib.licenses.gpl3Plus;
    platforms = [ "x86_64-linux" "aarch64-linux" ];
    mainProgram = "pancake-session";
  };
}
