# `programs.pancake.enable = true;` adds "Pancake" to the login screen:
# driftwm (the Pancake fork, via driftwm's own NixOS module) plus Pancake's
# bar, dock, wallpaper and config.
{ config, lib, pkgs, ... }:

let
  cfg = config.programs.pancake;
in
{
  options.programs.pancake = {
    enable = lib.mkEnableOption "Pancake, a zoomable tabletop desktop on driftwm";
    package = lib.mkOption {
      type = lib.types.package;
      description = "Pancake's session package (bar, dock, config, session entry).";
    };
    extraPackages = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = with pkgs; [ foot fuzzel adwaita-icon-theme networkmanagerapplet ];
      defaultText = lib.literalExpression "with pkgs; [ foot fuzzel adwaita-icon-theme networkmanagerapplet ]";
      description = ''
        Installed alongside: a terminal and launcher for driftwm's
        exec-terminal / exec-launcher bindings, icons for the dock and bar,
        and the network applet the session starts if it is there.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    programs.driftwm.enable = true;
    environment.systemPackages = [ cfg.package pkgs.dunst ] ++ cfg.extraPackages;
    services.displayManager.sessionPackages = [ cfg.package ];
    # The bar's quick settings: battery, power modes; USB sticks mount on plug-in.
    services.upower.enable = lib.mkDefault true;
    services.power-profiles-daemon.enable = lib.mkDefault true;
    services.udisks2.enable = lib.mkDefault true;
    services.gvfs.enable = lib.mkDefault true;
    # The lock screen (pancake-lock runs swaylock) and app passwords.
    security.pam.services.swaylock = { };
    services.gnome.gnome-keyring.enable = lib.mkDefault true;

    # Portals inside the session. driftwm's module only sets these with
    # mkDefault, so a config that lists its own portals (GNOME's, say)
    # silently drops them, and screen sharing and screenshots then fail in
    # driftwm (the GNOME portal only screencasts under mutter or niri).
    # Lists merge, and `config.driftwm` writes driftwm-portals.conf without
    # displacing other desktops' portal configs.
    xdg.portal = {
      enable = true;
      extraPortals = [ pkgs.xdg-desktop-portal-wlr pkgs.xdg-desktop-portal-gtk ];
      config.driftwm = {
        default = [ "gtk" ];
        "org.freedesktop.impl.portal.ScreenCast" = [ "wlr" ];
        "org.freedesktop.impl.portal.Screenshot" = [ "wlr" ];
        "org.freedesktop.impl.portal.Secret" = [ "gnome-keyring" ];
        "org.freedesktop.impl.portal.Inhibit" = [ "none" ];
      };
    };
  };
}
