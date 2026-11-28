{ pkgs ? import <nixpkgs> {} }:

let
  libs = with pkgs; [
    glib
    glib-networking
    gnutls
    gtk3
    webkitgtk_4_1
    libsoup_3
    gdk-pixbuf
    pango
    cairo
    atk
    harfbuzz
    libGL
    mesa
  ];
in
pkgs.mkShell {
  buildInputs = with pkgs; [
    go
    cacert
    glib-networking
    gsettings-desktop-schemas
  ] ++ libs;

  GDK_DPI_SCALE = "1";

  shellHook = ''
    export LD_LIBRARY_PATH="/run/opengl-driver/lib:${pkgs.lib.makeLibraryPath libs}''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
    export GIO_EXTRA_MODULES="${pkgs.glib-networking}/lib/gio/modules''${GIO_EXTRA_MODULES:+:$GIO_EXTRA_MODULES}"
    export SSL_CERT_FILE="${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt"
    export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}''${XDG_DATA_DIRS:+:$XDG_DATA_DIRS}"
    if [ -z "''${__EGL_VENDOR_LIBRARY_FILENAMES:-}" ] && [ -f /run/opengl-driver/share/glvnd/egl_vendor.d/50_mesa.json ]; then
      export __EGL_VENDOR_LIBRARY_FILENAMES="/run/opengl-driver/share/glvnd/egl_vendor.d/50_mesa.json"
    fi
  '';
}
