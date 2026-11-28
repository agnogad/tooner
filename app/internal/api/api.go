package api

import (
	"context"
	"errors"
	"net/url"
	"strings"

	"github.com/agnogad/tooner/app/internal/imgproxy"
	"github.com/agnogad/tooner/app/internal/models"
	"github.com/agnogad/tooner/app/internal/scraper"
	"github.com/agnogad/tooner/app/internal/storage"
	"github.com/agnogad/tooner/app/internal/webviewsession"
)

// ToonerAPI is bound to the MyGo webview frontend via mygo.Bind.
type ToonerAPI struct {
	store    *storage.Store
	registry *scraper.Registry
	sessions *webviewsession.Manager
	proxy    *imgproxy.Handler
}

// NewToonerAPI constructs the bound RPC service.
func NewToonerAPI(store *storage.Store, registry *scraper.Registry, sessions *webviewsession.Manager, proxy *imgproxy.Handler) *ToonerAPI {
	return &ToonerAPI{
		store:    store,
		registry: registry,
		sessions: sessions,
		proxy:    proxy,
	}
}

// GetImageServerURL returns the local HTTP image server base URL (e.g. http://127.0.0.1:xxxxx).
func (a *ToonerAPI) GetImageServerURL() string {
	if a.proxy == nil {
		return ""
	}
	return a.proxy.BaseURL()
}

// PrefetchPages warms Go's local disk image cache in the background with zero JS overhead.
func (a *ToonerAPI) PrefetchPages(urls []string, referer string) {
	if a.proxy != nil {
		a.proxy.Prefetch(urls, referer)
	}
}

// StopPrefetch cancels active background chapter image prefetching.
func (a *ToonerAPI) StopPrefetch() {
	if a.proxy != nil {
		a.proxy.StopPrefetch()
	}
}

// GetSources lists all integrated webtoon/manga sources and session status.
func (a *ToonerAPI) GetSources() []models.SourceInfo {
	return a.registry.ListSources()
}

// Browse fetches trending/latest titles from a source.
func (a *ToonerAPI) Browse(ctx context.Context, sourceID string) (models.BrowseResult, error) {
	return a.registry.Browse(ctx, sourceID)
}

// Search queries a specific source for webtoon/manga titles.
func (a *ToonerAPI) Search(ctx context.Context, sourceID, query string) (models.BrowseResult, error) {
	return a.registry.Search(ctx, sourceID, query)
}

// GetSeriesDetail loads metadata and chapters for a series URL.
func (a *ToonerAPI) GetSeriesDetail(ctx context.Context, sourceID, seriesURL string) (models.DetailResult, error) {
	return a.registry.SeriesDetail(ctx, sourceID, seriesURL)
}

// GetChapterPages fetches ordered panel URLs for a chapter.
func (a *ToonerAPI) GetChapterPages(ctx context.Context, sourceID, chapterURL string) (models.PagesResult, error) {
	return a.registry.ChapterPages(ctx, sourceID, chapterURL)
}

// GetLibrary returns all locally tracked series sorted by most recently read.
func (a *ToonerAPI) GetLibrary() []models.LibraryEntry {
	return a.store.GetLibrary()
}

// UpsertLibrary saves or updates reading progress for a series.
func (a *ToonerAPI) UpsertLibrary(entry models.LibraryEntry) (models.LibraryEntry, error) {
	return a.store.UpsertSeries(entry)
}

// UpdateSeriesStatus updates reading status (reading, completed, plan_to_read, paused).
func (a *ToonerAPI) UpdateSeriesStatus(id, status string) (models.LibraryEntry, error) {
	return a.store.UpdateStatus(id, status)
}

// RemoveSeries removes a series from the local library.
func (a *ToonerAPI) RemoveSeries(id string) error {
	return a.store.RemoveSeries(id)
}

// GetSettings returns current reader settings.
func (a *ToonerAPI) GetSettings() models.ReaderSettings {
	return a.store.GetSettings()
}

// SaveSettings persists updated reader settings.
func (a *ToonerAPI) SaveSettings(settings models.ReaderSettings) (models.ReaderSettings, error) {
	return a.store.SaveSettings(settings)
}

// OpenSiteWindow opens or focuses a visible native WebView window for sourceID
// so the user can browse directly or complete human verification manually.
func (a *ToonerAPI) OpenSiteWindow(sourceID, siteURL, title string) (bool, error) {
	if err := a.sessions.OpenWindow(sourceID, siteURL, title); err != nil {
		return false, err
	}
	return true, nil
}

// SyncSessionCookies verifies that the user's open WebView window for sourceID
// finished loading (no longer on a challenge screen), syncs its session cookies
// and User-Agent, and activates the WebView session for live scraping.
func (a *ToonerAPI) SyncSessionCookies(ctx context.Context, sourceID, siteURL string) (webviewsession.SyncResult, error) {
	return a.sessions.VerifyAndSync(ctx, sourceID, siteURL)
}

// ClearSessionCookies removes stored session cookies for siteURL.
func (a *ToonerAPI) ClearSessionCookies(siteURL string) error {
	u, err := url.Parse(strings.TrimSpace(siteURL))
	if err != nil || u.Hostname() == "" {
		return errors.New("invalid site URL")
	}
	return a.store.SetDomainCookies(strings.ToLower(u.Hostname()), nil)
}
