package main

import (
	"embed"
	"io/fs"
	"log"
	"os"
	"path/filepath"

	"github.com/agnogad/tooner/app/internal/api"
	"github.com/agnogad/tooner/app/internal/imgproxy"
	"github.com/agnogad/tooner/app/internal/scraper"
	"github.com/agnogad/tooner/app/internal/storage"
	"github.com/agnogad/tooner/app/internal/webviewsession"
	"github.com/egoist/mygo"
)

//go:embed all:frontend
var frontendAssets embed.FS

func resolveDataDirs() (dataDir, cacheDir string) {
	if p, err := mygo.App.Path(mygo.PathUserData); err == nil && p != "" {
		dataDir = filepath.Join(p, "tooner")
	} else {
		home, _ := os.UserHomeDir()
		dataDir = filepath.Join(home, ".config", "tooner")
	}
	if p, err := mygo.App.Path(mygo.PathCache); err == nil && p != "" {
		cacheDir = filepath.Join(p, "tooner", "images")
	} else {
		cacheDir = filepath.Join(dataDir, "cache", "images")
	}
	return dataDir, cacheDir
}

func main() {
	configureLinuxGPU()

	web, err := fs.Sub(frontendAssets, "frontend")
	if err != nil {
		log.Fatalf("embed frontend: %v", err)
	}
	mygo.SetFrontend(web)

	dataDir, cacheDir := resolveDataDirs()
	store, err := storage.NewStore(dataDir)
	if err != nil {
		log.Fatalf("init store: %v", err)
	}

	registry := scraper.NewRegistry(store)
	sessionMgr := webviewsession.NewManager(store, registry.HTTP())
	registry.SetSessionBridge(sessionMgr)

	proxyHandler := imgproxy.NewHandler(registry.HTTP(), sessionMgr, cacheDir)
	if _, err := proxyHandler.Start(); err != nil {
		log.Fatalf("start local image server: %v", err)
	}
	_ = mygo.Protocol.Handle("toonerimg", proxyHandler)

	mygo.Bind(api.NewToonerAPI(store, registry, sessionMgr, proxyHandler))

	mygo.App.WhenReady(func() {
		fixWaylandDPI()
		mainWin := mygo.NewWindow(mygo.WindowOptions{
			Title:           "Tooner — Webtoon Reader & Library",
			URL:             "/",
			Width:           1340,
			Height:          880,
			MinWidth:        960,
			MinHeight:       640,
			BackgroundColor: "#07070b",
			StateKey:        "main",
		})
		mainWin.OnClosed(func() {
			proxyHandler.StopPrefetch()
			sessionMgr.CloseAll()
			proxyHandler.Close()
		})
	})

	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
