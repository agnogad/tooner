package scraper

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"github.com/agnogad/tooner/app/internal/models"
	"github.com/agnogad/tooner/app/internal/storage"
)

// Source defines the contract implemented by each webtoon/manga scraper.
type Source interface {
	Info(hasSession bool) models.SourceInfo
	Browse(ctx context.Context) (models.BrowseResult, error)
	Search(ctx context.Context, query string) (models.BrowseResult, error)
	SeriesDetail(ctx context.Context, seriesURL string) (*models.SeriesDetail, error)
	ChapterPages(ctx context.Context, chapterURL string) (*models.ChapterPages, error)
}

// Registry coordinates all supported Tooner sources.
type Registry struct {
	store   *storage.Store
	http    *HTTPClient
	bridge  SessionBridge
	ordered []string
	sources map[string]Source
}

// NewRegistry wires all 6 extension sources into the desktop app.
func NewRegistry(store *storage.Store) *Registry {
	httpClient := NewHTTPClient(store)
	return &Registry{
		store:   store,
		http:    httpClient,
		ordered: []string{"baetoon", "webtoonclub", "manhwatop", "atsu", "mangafire", "kagane"},
		sources: map[string]Source{
			"baetoon":     NewBaeToonScraper(httpClient),
			"webtoonclub": NewWebtoonClubScraper(httpClient),
			"manhwatop":   NewManhwaTopScraper(httpClient),
			"atsu":        NewAtsumaruScraper(httpClient),
			"mangafire":   NewMangaFireScraper(httpClient),
			"kagane":      NewKaganeScraper(httpClient),
		},
	}
}

// SetSessionBridge attaches the MyGo WebView session manager for interactive sources.
func (r *Registry) SetSessionBridge(b SessionBridge) {
	r.bridge = b
}

// HTTP returns the shared HTTP client (used by the image proxy protocol).
func (r *Registry) HTTP() *HTTPClient {
	return r.http
}

// ListSources returns metadata for all registered sources in display order.
func (r *Registry) ListSources() []models.SourceInfo {
	out := make([]models.SourceInfo, 0, len(r.ordered))
	for _, id := range r.ordered {
		src := r.sources[id]
		info := src.Info(false)
		hasSession := r.bridge != nil && r.bridge.HasVerifiedSession(id)
		if !hasSession && r.store != nil {
			if u, err := url.Parse(info.BaseURL); err == nil {
				hasSession = r.store.HasDomainCookies(strings.ToLower(u.Hostname()))
			}
		}
		out = append(out, src.Info(hasSession))
	}
	return out
}

func (r *Registry) get(sourceID string) (Source, string, error) {
	id := strings.ToLower(strings.TrimSpace(sourceID))
	src, ok := r.sources[id]
	if !ok {
		return nil, "", fmt.Errorf("unknown source: %s", sourceID)
	}
	return src, id, nil
}

func (r *Registry) shouldUseSession(sourceID string) bool {
	return r.bridge != nil && r.bridge.HasVerifiedSession(sourceID)
}

func sourceSearchURL(sourceID, query string) string {
	q := url.QueryEscape(strings.TrimSpace(query))
	switch sourceID {
	case "manhwatop":
		if q == "" {
			return "https://manhwatop.com/"
		}
		return "https://manhwatop.com/?s=" + q + "&post_type=wp-manga"
	case "atsu":
		if q == "" {
			return "https://atsu.moe/"
		}
		return "https://atsu.moe/search?q=" + q
	case "mangafire":
		if q == "" {
			return "https://mangafire.to/home"
		}
		return "https://mangafire.to/filter?keyword=" + q
	case "kagane":
		if q == "" {
			return "https://kagane.moe/"
		}
		return "https://kagane.moe/search?q=" + q
	default:
		return ""
	}
}

// Browse fetches trending/latest titles from a source, using a user-verified
// WebView session when active, and mapping ChallengeError cleanly.
func (r *Registry) Browse(ctx context.Context, sourceID string) (models.BrowseResult, error) {
	src, id, err := r.get(sourceID)
	if err != nil {
		return models.BrowseResult{}, err
	}
	if r.shouldUseSession(id) {
		target := src.Info(true).BaseURL
		res, berr := r.bridge.BrowseInSession(ctx, id, target)
		if ce, ok := AsChallenge(berr); ok {
			info := src.Info(false)
			return models.BrowseResult{
				SourceID:          info.ID,
				SourceName:        info.Name,
				Items:             []models.SeriesSummary{},
				ChallengeRequired: true,
				ChallengeURL:      ce.URL,
				Message:           ce.Message,
			}, nil
		}
		return res, berr
	}

	res, err := src.Browse(ctx)
	if ce, ok := AsChallenge(err); ok {
		info := src.Info(false)
		return models.BrowseResult{
			SourceID:          info.ID,
			SourceName:        info.Name,
			Items:             []models.SeriesSummary{},
			ChallengeRequired: true,
			ChallengeURL:      ce.URL,
			Message:           ce.Message,
		}, nil
	}
	return res, err
}

// Search queries a specific source, using a user-verified WebView session when active.
func (r *Registry) Search(ctx context.Context, sourceID, query string) (models.BrowseResult, error) {
	src, id, err := r.get(sourceID)
	if err != nil {
		return models.BrowseResult{}, err
	}
	if r.shouldUseSession(id) {
		target := sourceSearchURL(id, query)
		if target == "" {
			target = src.Info(true).BaseURL
		}
		res, serr := r.bridge.BrowseInSession(ctx, id, target)
		if ce, ok := AsChallenge(serr); ok {
			info := src.Info(false)
			return models.BrowseResult{
				SourceID:          info.ID,
				SourceName:        info.Name,
				Items:             []models.SeriesSummary{},
				ChallengeRequired: true,
				ChallengeURL:      ce.URL,
				Message:           ce.Message,
			}, nil
		}
		return res, serr
	}

	res, err := src.Search(ctx, query)
	if ce, ok := AsChallenge(err); ok {
		info := src.Info(false)
		return models.BrowseResult{
			SourceID:          info.ID,
			SourceName:        info.Name,
			Items:             []models.SeriesSummary{},
			ChallengeRequired: true,
			ChallengeURL:      ce.URL,
			Message:           ce.Message,
		}, nil
	}
	return res, err
}

// SeriesDetail fetches series metadata & chapters, using a verified WebView session when active.
func (r *Registry) SeriesDetail(ctx context.Context, sourceID, seriesURL string) (models.DetailResult, error) {
	src, id, err := r.get(sourceID)
	if err != nil {
		return models.DetailResult{}, err
	}
	var detail *models.SeriesDetail
	if r.shouldUseSession(id) {
		detail, err = r.bridge.SeriesDetailInSession(ctx, id, seriesURL)
	} else {
		detail, err = src.SeriesDetail(ctx, seriesURL)
	}
	if ce, ok := AsChallenge(err); ok {
		return models.DetailResult{
			ChallengeRequired: true,
			ChallengeURL:      ce.URL,
			Message:           ce.Message,
		}, nil
	}
	if err != nil {
		return models.DetailResult{}, err
	}
	return models.DetailResult{Detail: detail}, nil
}

// ChapterPages fetches ordered panel URLs for a chapter, using a verified WebView session when active.
func (r *Registry) ChapterPages(ctx context.Context, sourceID, chapterURL string) (models.PagesResult, error) {
	src, id, err := r.get(sourceID)
	if err != nil {
		return models.PagesResult{}, err
	}
	var pages *models.ChapterPages
	if r.shouldUseSession(id) {
		pages, err = r.bridge.ChapterPagesInSession(ctx, id, chapterURL)
	} else {
		pages, err = src.ChapterPages(ctx, chapterURL)
	}
	if ce, ok := AsChallenge(err); ok {
		return models.PagesResult{
			ChallengeRequired: true,
			ChallengeURL:      ce.URL,
			Message:           ce.Message,
		}, nil
	}
	if err != nil {
		return models.PagesResult{}, err
	}
	return models.PagesResult{Data: pages}, nil
}
