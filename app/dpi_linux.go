//go:build linux && !android

package main

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/ebitengine/purego"
	"github.com/egoist/mygo"
)

// configureLinuxGPU enables hardware-accelerated Mesa DMA-BUF rendering on
// Wayland hosts with an Intel/AMD GPU (including hybrid Intel+NVIDIA laptops),
// avoiding NVIDIA's blank-window EGL bug by binding GLVND to 50_mesa.json.
func configureLinuxGPU() {
	if os.Getenv("GDK_DPI_SCALE") == "" {
		_ = os.Setenv("GDK_DPI_SCALE", "1")
	}
	// Respect explicit user override if already set in environment
	if os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") == "1" {
		mygo.App.SetDMABUFRenderer(mygo.DMABUFRendererOff)
		return
	}

	if hasMesaGPU() {
		if mesaJSON := findMesaEGLVendor(); mesaJSON != "" && os.Getenv("__EGL_VENDOR_LIBRARY_FILENAMES") == "" {
			_ = os.Setenv("__EGL_VENDOR_LIBRARY_FILENAMES", mesaJSON)
		}
		mygo.App.SetDMABUFRenderer(mygo.DMABUFRendererOn)
		return
	}

	mygo.App.SetDMABUFRenderer(mygo.DMABUFRendererAuto)
}

func hasMesaGPU() bool {
	nodes, err := filepath.Glob("/sys/class/drm/renderD*/device/driver")
	if err != nil {
		return false
	}
	for _, n := range nodes {
		target, err := os.Readlink(n)
		if err != nil {
			continue
		}
		driver := filepath.Base(target)
		if driver == "i915" || driver == "xe" || driver == "amdgpu" || driver == "radeon" {
			return true
		}
	}
	return false
}

func findMesaEGLVendor() string {
	candidates := []string{
		"/run/opengl-driver/share/glvnd/egl_vendor.d/50_mesa.json",
		"/usr/share/glvnd/egl_vendor.d/50_mesa.json",
	}
	for _, p := range candidates {
		if info, err := os.Stat(p); err == nil && !info.IsDir() && strings.HasSuffix(p, ".json") {
			return p
		}
	}
	return ""
}

// fixWaylandDPI ensures GdkScreen has a valid positive DPI (96.0) on Wayland
// compositors (e.g. Niri) where gdk_screen_get_resolution() returns -1,
// which otherwise causes WebKitGTK to compute devicePixelRatio = -1/96 and
// negative viewport dimensions (resulting in a blank screen).
func fixWaylandDPI() {
	lib, err := purego.Dlopen("libgdk-3.so.0", purego.RTLD_LAZY|purego.RTLD_GLOBAL)
	if err != nil {
		return
	}
	var screenGetDefault func() uintptr
	var screenGetRes func(uintptr) float64
	var screenSetRes func(uintptr, float64)

	purego.RegisterLibFunc(&screenGetDefault, lib, "gdk_screen_get_default")
	purego.RegisterLibFunc(&screenGetRes, lib, "gdk_screen_get_resolution")
	purego.RegisterLibFunc(&screenSetRes, lib, "gdk_screen_set_resolution")

	if screen := screenGetDefault(); screen != 0 {
		if screenGetRes(screen) <= 0 {
			screenSetRes(screen, 96.0)
		}
	}
}
