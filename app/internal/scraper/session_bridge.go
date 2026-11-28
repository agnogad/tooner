package scraper

import (
	"context"

	"github.com/agnogad/tooner/app/internal/models"
)

// SessionBridge allows scrapers and the image proxy to reuse a user-verified
// visible WebView session (when a source requires interactive verification or
// client-side SPA rendering). It never automates or bypasses challenges.
type SessionBridge interface {
	HasVerifiedSession(sourceID string) bool
	BrowseInSession(ctx context.Context, sourceID, targetURL string) (models.BrowseResult, error)
	SeriesDetailInSession(ctx context.Context, sourceID, seriesURL string) (*models.SeriesDetail, error)
	ChapterPagesInSession(ctx context.Context, sourceID, chapterURL string) (*models.ChapterPages, error)
	FetchImageInSession(ctx context.Context, rawURL, referer string) ([]byte, string, error)
}
