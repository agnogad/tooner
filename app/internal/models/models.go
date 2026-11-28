package models

// SourceInfo describes a supported webtoon/manga source integrated into Tooner.
type SourceInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	BaseURL       string `json:"baseUrl"`
	Accent        string `json:"accent"`
	Mode          string `json:"mode"`          // "direct" | "interactive"
	HasSession    bool   `json:"hasSession"`    // true when user-verified session cookies exist
	Description   string `json:"description"`
}

// SeriesSummary is a compact card shown in Discover, Search, and Featured grids.
type SeriesSummary struct {
	ID            string `json:"id"`            // "<sourceId>:<slug>"
	SourceID      string `json:"sourceId"`
	SourceName    string `json:"sourceName"`
	Title         string `json:"title"`
	CoverURL      string `json:"coverUrl"`
	SeriesURL     string `json:"seriesUrl"`
	LatestChapter string `json:"latestChapter,omitempty"`
	Badge         string `json:"badge,omitempty"`
}

// Chapter represents a single readable chapter of a series.
type Chapter struct {
	ID         string `json:"id"`
	Number     string `json:"number"`
	Title      string `json:"title"`
	URL        string `json:"url"`
	ReleasedAt string `json:"releasedAt,omitempty"`
}

// SeriesDetail contains full metadata and chapter listing for a series.
type SeriesDetail struct {
	ID            string    `json:"id"`
	SourceID      string    `json:"sourceId"`
	SourceName    string    `json:"sourceName"`
	Title         string    `json:"title"`
	CoverURL      string    `json:"coverUrl"`
	SeriesURL     string    `json:"seriesUrl"`
	Description   string    `json:"description"`
	Genres        []string  `json:"genres,omitempty"`
	Status        string    `json:"status,omitempty"`
	LatestChapter string    `json:"latestChapter,omitempty"`
	Chapters      []Chapter `json:"chapters"`
}

// ChapterPages contains the ordered panel URLs for rendering a chapter in the reader.
type ChapterPages struct {
	SeriesID      string   `json:"seriesId"`
	SourceID      string   `json:"sourceId"`
	ChapterURL    string   `json:"chapterUrl"`
	ChapterNumber string   `json:"chapterNumber"`
	ChapterTitle  string   `json:"chapterTitle"`
	Referer       string   `json:"referer"`
	Pages         []string `json:"pages"`
}

// BrowseResult is returned by source catalog & search endpoints.
// If ChallengeRequired is true, the target site requested human verification
// and the UI should offer opening it in a visible browser/webview window.
type BrowseResult struct {
	SourceID          string          `json:"sourceId"`
	SourceName        string          `json:"sourceName"`
	Items             []SeriesSummary `json:"items"`
	ChallengeRequired bool            `json:"challengeRequired,omitempty"`
	ChallengeURL      string          `json:"challengeUrl,omitempty"`
	Message           string          `json:"message,omitempty"`
}

// DetailResult wraps SeriesDetail with optional human-verification state.
type DetailResult struct {
	Detail            *SeriesDetail `json:"detail,omitempty"`
	ChallengeRequired bool          `json:"challengeRequired,omitempty"`
	ChallengeURL      string        `json:"challengeUrl,omitempty"`
	Message           string        `json:"message,omitempty"`
}

// PagesResult wraps ChapterPages with optional human-verification state.
type PagesResult struct {
	Data              *ChapterPages `json:"data,omitempty"`
	ChallengeRequired bool          `json:"challengeRequired,omitempty"`
	ChallengeURL      string        `json:"challengeUrl,omitempty"`
	Message           string        `json:"message,omitempty"`
}

// LibraryEntry mirrors the browser extension's tracked library schema.
type LibraryEntry struct {
	ID                  string   `json:"id"`
	SourceID            string   `json:"sourceId"`
	SourceName          string   `json:"sourceName"`
	Title               string   `json:"title"`
	CoverURL            string   `json:"coverUrl"`
	SeriesURL           string   `json:"seriesUrl"`
	Status              string   `json:"status"` // reading | completed | plan_to_read | paused | dropped
	LastChapterURL      string   `json:"lastChapterUrl"`
	LastChapterNumber   string   `json:"lastChapterNumber"`
	LastChapterTitle    string   `json:"lastChapterTitle"`
	LatestChapterNumber string   `json:"latestChapterNumber"`
	ScrollProgress      int      `json:"scrollProgress"`
	ChaptersRead        []string `json:"chaptersRead"`
	AddedAt             int64    `json:"addedAt"`
	LastReadAt          int64    `json:"lastReadAt"`
}

// ReaderSettings holds persistent reader preferences.
type ReaderSettings struct {
	ReaderWidth     int     `json:"readerWidth"`     // 420..1400
	ReaderWidthFull bool    `json:"readerWidthFull"` // 100% width toggle
	ReadingMode     string  `json:"readingMode"`     // webtoon | spaced | single
	Theme           string  `json:"theme"`           // obsidian | slate | paper
	Brightness      int     `json:"brightness"`      // 50..120
	Warmth          int     `json:"warmth"`          // 0..40
	PageGap         int     `json:"pageGap"`         // 0..48
	AutoScrollSpeed float64 `json:"autoScrollSpeed"` // 0.5..6.0
	AutoNextChapter bool    `json:"autoNextChapter"`
	HudAutoHide     bool    `json:"hudAutoHide"`
}

// DefaultSettings returns a fresh copy of recommended defaults.
func DefaultSettings() ReaderSettings {
	return ReaderSettings{
		ReaderWidth:     840,
		ReaderWidthFull: false,
		ReadingMode:     "webtoon",
		Theme:           "obsidian",
		Brightness:      100,
		Warmth:          0,
		PageGap:         16,
		AutoScrollSpeed: 2.0,
		AutoNextChapter: false,
		HudAutoHide:     true,
	}
}

// StoredCookie persists user-verified WebView session cookies per host.
type StoredCookie struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Domain string `json:"domain"`
	Path   string `json:"path"`
	Secure bool   `json:"secure"`
}
