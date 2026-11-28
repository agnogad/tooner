package scraper

import (
	"context"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/agnogad/tooner/app/internal/models"
)

const baetoonBase = "https://baetoon.com"

// BaeToonScraper scrapes live Korean manhwa & webtoons from baetoon.com.
type BaeToonScraper struct {
	http *HTTPClient
}

func NewBaeToonScraper(http *HTTPClient) *BaeToonScraper {
	return &BaeToonScraper{http: http}
}

func (b *BaeToonScraper) Info(hasSession bool) models.SourceInfo {
	return models.SourceInfo{
		ID:          "baetoon",
		Name:        "BaeToon",
		BaseURL:     baetoonBase,
		Accent:      "#38BDF8",
		Mode:        "direct",
		HasSession:  hasSession,
		Description: "Fast Korean manhwa & webtoon source with direct chapter streaming.",
	}
}

var (
	reBaeCard       = regexp.MustCompile(`(?is)<a[^>]+href=["'](/title-detail/([a-zA-Z0-9_-]+))["'][^>]*>\s*<img[^>]+src=["']([^"']+)["'][^>]+alt=["']([^"']*)["']`)
	reBaeCardAlt    = regexp.MustCompile(`(?is)<a[^>]+href=["'](/title-detail/([a-zA-Z0-9_-]+))["'][^>]*>[^<]*<img[^>]+alt=["']([^"']*)["'][^>]+src=["']([^"']+)["']`)
	reBaeChapter    = regexp.MustCompile(`(?is)<a[^>]+href=["'](/chapter-detail/([a-fA-F0-9]+))["'][^>]*>(.*?)</a>`)
	reBaeChapterRSC = regexp.MustCompile(`\\?"id\\?":\\?"([a-fA-F0-9]{16,})\\?",\\?"title\\?":\\?"([^"\\]+)\\?",\\?"href\\?":\\?"(/chapter-detail/[a-fA-F0-9]+)\\?"`)
	reBaeStorage    = regexp.MustCompile(`https?://[^"'\s\\<>]+/storage/[^"'\s\\<>]+\.(?:webp|jpe?g|png)(?:\?[^"'\s\\<>]*)?`)
	reBaeGenre      = regexp.MustCompile(`(?is)<a[^>]+href=["']/(?:genre|tag)/[^"']+["'][^>]*>(.*?)</a>`)
)

func (b *BaeToonScraper) Browse(ctx context.Context) (models.BrowseResult, error) {
	doc, err := b.http.FetchHTML(ctx, baetoonBase+"/", baetoonBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return models.BrowseResult{
		SourceID:   "baetoon",
		SourceName: "BaeToon",
		Items:      parseBaeToonCards(doc),
	}, nil
}

func (b *BaeToonScraper) Search(ctx context.Context, query string) (models.BrowseResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return b.Browse(ctx)
	}
	target := baetoonBase + "/search?q=" + url.QueryEscape(q)
	doc, err := b.http.FetchHTML(ctx, target, baetoonBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return models.BrowseResult{
		SourceID:   "baetoon",
		SourceName: "BaeToon",
		Items:      parseBaeToonCards(doc),
	}, nil
}

func parseBaeToonCards(doc string) []models.SeriesSummary {
	seen := map[string]bool{}
	items := make([]models.SeriesSummary, 0, 24)

	add := func(path, slug, cover, alt string) {
		if slug == "" || seen[slug] {
			return
		}
		seen[slug] = true
		title := CleanSeriesTitle(alt)
		if title == "" {
			title = slugToTitle(slug)
		}
		items = append(items, models.SeriesSummary{
			ID:         "baetoon:" + slug,
			SourceID:   "baetoon",
			SourceName: "BaeToon",
			Title:      title,
			CoverURL:   ResolveURL(baetoonBase, cover),
			SeriesURL:  baetoonBase + path,
		})
	}

	for _, m := range reBaeCard.FindAllStringSubmatch(doc, -1) {
		add(m[1], m[2], m[3], m[4])
	}
	for _, m := range reBaeCardAlt.FindAllStringSubmatch(doc, -1) {
		add(m[1], m[2], m[4], m[3])
	}
	return items
}

func (b *BaeToonScraper) SeriesDetail(ctx context.Context, seriesURL string) (*models.SeriesDetail, error) {
	doc, err := b.http.FetchHTML(ctx, seriesURL, baetoonBase+"/")
	if err != nil {
		return nil, err
	}
	slug := extractBaeToonSlug(seriesURL)
	title := CleanSeriesTitle(ExtractMeta(doc, "og:title"))
	if title == "" {
		title = CleanSeriesTitle(ExtractTitle(doc))
	}
	cover := ResolveURL(seriesURL, ExtractMeta(doc, "og:image"))
	desc := ExtractMeta(doc, "og:description")
	if desc == "" {
		desc = ExtractMeta(doc, "description")
	}

	genreSet := map[string]bool{}
	genres := []string{}
	for _, m := range reBaeGenre.FindAllStringSubmatch(doc, -1) {
		g := StripTags(m[1])
		if g != "" && len(g) < 32 && !genreSet[g] {
			genreSet[g] = true
			genres = append(genres, g)
		}
	}

	chapters := parseBaeToonChapters(doc)
	latest := ""
	if len(chapters) > 0 {
		latest = chapters[0].Number
	}

	return &models.SeriesDetail{
		ID:            "baetoon:" + slug,
		SourceID:      "baetoon",
		SourceName:    "BaeToon",
		Title:         title,
		CoverURL:      cover,
		SeriesURL:     seriesURL,
		Description:   desc,
		Genres:        genres,
		LatestChapter: latest,
		Chapters:      chapters,
	}, nil
}

func parseBaeToonChapters(doc string) []models.Chapter {
	seenID := map[string]bool{}
	seenNum := map[string]bool{}
	out := make([]models.Chapter, 0, 128)

	addChapter := func(id, rawTitle, path string) {
		if id == "" || seenID[id] {
			return
		}
		num := ExtractChapterNumber(rawTitle)
		if num == "" {
			return
		}
		seenID[id] = true
		if seenNum[num] {
			return
		}
		seenNum[num] = true
		out = append(out, models.Chapter{
			ID:     id,
			Number: num,
			Title:  "Chapter " + num,
			URL:    baetoonBase + path,
		})
	}

	// 1. Parse full Next.js RSC chapter array (contains ALL chapters, not just first 20)
	for _, m := range reBaeChapterRSC.FindAllStringSubmatch(doc, -1) {
		addChapter(m[1], m[2], m[3])
	}
	// 2. Also merge rendered HTML <a> links as fallback
	for _, m := range reBaeChapter.FindAllStringSubmatch(doc, -1) {
		addChapter(m[2], StripTags(m[3]), m[1])
	}

	slices.SortFunc(out, func(a, b models.Chapter) int {
		fa, fb := ParseFloatChapter(a.Number), ParseFloatChapter(b.Number)
		if fa > fb {
			return -1
		}
		if fa < fb {
			return 1
		}
		return strings.Compare(b.Number, a.Number)
	})
	return out
}

func (b *BaeToonScraper) ChapterPages(ctx context.Context, chapterURL string) (*models.ChapterPages, error) {
	doc, err := b.http.FetchHTML(ctx, chapterURL, baetoonBase+"/")
	if err != nil {
		return nil, err
	}
	pages := parseBaeToonPages(doc)
	title := ExtractTitle(doc)
	chNum := ExtractChapterNumber(title)
	if chNum == "" {
		chNum = "1"
	}
	return &models.ChapterPages{
		SourceID:      "baetoon",
		ChapterURL:    chapterURL,
		ChapterNumber: chNum,
		ChapterTitle:  "Chapter " + chNum,
		Referer:       baetoonBase + "/",
		Pages:         pages,
	}, nil
}

func parseBaeToonPages(doc string) []string {
	matches := reBaeStorage.FindAllString(doc, -1)
	seen := map[string]bool{}
	pages := make([]string, 0, len(matches))
	for _, raw := range matches {
		cleaned := strings.TrimRight(raw, `\"'`)
		if seen[cleaned] {
			continue
		}
		seen[cleaned] = true
		pages = append(pages, cleaned)
	}
	return pages
}

func extractBaeToonSlug(seriesURL string) string {
	u, err := url.Parse(seriesURL)
	if err != nil {
		return seriesURL
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) >= 2 {
		return parts[1]
	}
	return strings.Trim(u.Path, "/")
}

func slugToTitle(slug string) string {
	// Strip trailing Mongo-style hex IDs if present
	parts := strings.Split(slug, "-")
	if len(parts) > 1 && len(parts[len(parts)-1]) >= 20 {
		parts = parts[:len(parts)-1]
	}
	for i, p := range parts {
		if len(p) > 0 {
			parts[i] = strings.ToUpper(p[:1]) + p[1:]
		}
	}
	return strings.Join(parts, " ")
}
