{
  description = "Development shell of the golyze extension for VS Code";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      inherit (nixpkgs) lib;
      systems = [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ];
    in
    {
      devShells = lib.genAttrs systems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          # No Node.js: pnpm installs the one that package.json names, and a
          # second one here would have the version of nixpkgs.
          default = pkgs.mkShellNoCC {
            packages = [
              pkgs.go
              pkgs.pnpm
              # The tests unpack VS Code with it.
              pkgs.unzip
            ];
            # The go of nixpkgs becomes this release, or a newer one that a
            # go.mod asks for.
            GOTOOLCHAIN = "go${lib.fileContents ./.go-version}+auto";
            # A GOROOT from outside (mise sets one) would make this Go use
            # another release's standard library.
            # `nix develop` makes a new temporary directory for every start and
            # never removes it.
            shellHook = ''
              unset GOROOT
              if [ -n "$NIX_BUILD_TOP" ] && rmdir "$NIX_BUILD_TOP" 2>/dev/null; then
                export TMPDIR="''${NIX_BUILD_TOP%/*}"
                export TMP="$TMPDIR" TEMP="$TMPDIR" TEMPDIR="$TMPDIR"
                unset NIX_BUILD_TOP
              fi
            '';
          };
        });
    };
}
