package storage

import (
	"testing"

	"github.com/agnogad/tooner/app/internal/models"
)

func TestStoreUpsertAndPersistence(t *testing.T) {
	dir := t.TempDir()
	store, err := NewStore(dir)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}

	saved, err := store.UpsertSeries(models.LibraryEntry{
		ID:                  "baetoon:serena-123",
		SourceID:            "baetoon",
		SourceName:          "BaeToon",
		Title:               "Serena",
		CoverURL:            "https://example.com/serena.webp",
		SeriesURL:           "https://baetoon.com/title-detail/serena-123",
		LastChapterNumber:   "150",
		LatestChapterNumber: "153",
		ScrollProgress:      42,
	})
	if err != nil {
		t.Fatalf("UpsertSeries failed: %v", err)
	}
	if saved.LatestChapterNumber != "153" || saved.Status != "reading" {
		t.Fatalf("unexpected saved entry: %+v", saved)
	}

	// Re-open store from disk to verify atomic persistence
	reloaded, err := NewStore(dir)
	if err != nil {
		t.Fatalf("reload NewStore failed: %v", err)
	}
	lib := reloaded.GetLibrary()
	if len(lib) != 1 || lib[0].Title != "Serena" || len(lib[0].ChaptersRead) != 1 {
		t.Fatalf("unexpected reloaded library: %+v", lib)
	}

	// Verify chapter merge preserves earlier read chapters and higher latest chapter
	updated, err := reloaded.UpsertSeries(models.LibraryEntry{
		ID:                  "baetoon:serena-123",
		LastChapterNumber:   "151",
		LatestChapterNumber: "151",
		ScrollProgress:      85,
	})
	if err != nil {
		t.Fatalf("second UpsertSeries failed: %v", err)
	}
	if len(updated.ChaptersRead) != 2 {
		t.Fatalf("expected 2 chapters read, got %v", updated.ChaptersRead)
	}
	if updated.LatestChapterNumber != "153" {
		t.Fatalf("expected latest chapter 153 preserved, got %s", updated.LatestChapterNumber)
	}
}

func TestStoreSettingsClamping(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	saved, err := store.SaveSettings(models.ReaderSettings{
		ReaderWidth:     9999,
		Brightness:      10,
		Warmth:          80,
		AutoScrollSpeed: 99,
	})
	if err != nil {
		t.Fatalf("SaveSettings failed: %v", err)
	}
	if saved.ReaderWidth != 1400 || saved.Brightness != 100 || saved.Warmth != 0 || saved.AutoScrollSpeed != 2.0 {
		t.Fatalf("unexpected clamped settings: %+v", saved)
	}
}
