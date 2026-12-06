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
    environment.systemPackages = [ cfg.package pkgs.waybar pkgs.dunst ] ++ cfg.extraPackages;
    services.displayManager.sessionPackages = [ cfg.package ];
    # The bar's icons.
    fonts.packages = [ pkgs.font-awesome ];
    # libseat for the udev backend when the display manager doesn't hand a
    # seat over through logind.
    services.seatd.enable = lib.mkDefault true;
  };
}
