{
  description = "Pancake: a zoomable tabletop desktop with viewfinder tiling, on driftwm";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # The driftwm fork, branch `pancake`. Its source only: it is built with
    # the system's nixpkgs so it shares glibc with the Mesa driver it loads.
    # Override with wherever your clone is, e.g.
    #   --override-input driftwm git+file:///home/you/src/driftwm?ref=pancake
    driftwm = {
      url = "git+file:///home/ecca/Projects/driftwm?ref=pancake";
      flake = false;
    };
  };

  outputs = { self, nixpkgs, driftwm }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
      packagesFor = pkgs: rec {
        driftwm-pancake = pkgs.callPackage "${driftwm}/nix/package.nix" { };
        pancake = pkgs.callPackage ./nix/package.nix { driftwm = driftwm-pancake; };
      };
    in
    {
      packages = forAllSystems (system:
        let p = packagesFor nixpkgs.legacyPackages.${system};
        in p // { default = p.pancake; });

      nixosModules.default = { pkgs, lib, ... }:
        let p = packagesFor pkgs;
        in {
          imports = [ "${driftwm}/nix/nixos-module.nix" ./nix/nixos-module.nix ];
          programs.driftwm.package = lib.mkDefault p.driftwm-pancake;
          programs.pancake.package = lib.mkDefault p.pancake;
        };
      nixosModules.pancake = self.nixosModules.default;

      checks = forAllSystems (system: {
        # The whole thing evaluates and builds into a NixOS system.
        system = (nixpkgs.lib.nixosSystem {
          inherit system;
          modules = [
            self.nixosModules.default
            {
              programs.pancake.enable = true;
              services.displayManager.gdm.enable = true;
              boot.loader.grub.enable = false;
              fileSystems."/" = { device = "/dev/null"; fsType = "ext4"; };
              system.stateVersion = "25.11";
            }
          ];
        }).config.system.build.toplevel;
      });
    };
}
