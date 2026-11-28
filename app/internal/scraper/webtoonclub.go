package scraper

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/agnogad/tooner/app/internal/models"
)

const webtoonClubBase = "https://webtoonclub.com"

// WebtoonClubScraper scrapes live webtoons & manhua from webtoonclub.com.
type WebtoonClubScraper struct {
	http *HTTPClient
}

func NewWebtoonClubScraper(http *HTTPClient) *WebtoonClubScraper {
	return &WebtoonClubScraper{http: http}
}

func (w *WebtoonClubScraper) Info(hasSession bool) models.SourceInfo {
	return models.SourceInfo{
		ID:          "webtoonclub",
		Name:        "WebtoonClub",
		BaseURL:     webtoonClubBase,
		Accent:      "#F59E0B",
		Mode:        "direct",
		HasSession:  hasSession,
		Description: "Large catalog of action, fantasy, and romance webtoons with fast search.",
	}
}

var (
	reWCCardHTML    = regexp.MustCompile(`(?is)href=["'](/webtoon/([a-zA-Z0-9_-]+))["'][^>]*>.*?<img[^>]+src=["']([^"']*/uploads/covers/[^"']+)["'][^>]*alt=["']([^"']*)["']`)
	reWCCardRSC     = regexp.MustCompile(`\\"href\\":\\"(/webtoon/([a-zA-Z0-9_-]+))\\".*?\\"src\\":\\"([^\\"]*/uploads/covers/[^\\"]+)\\",\\"alt\\":\\"([^\\"]+)\\"`)
	reWCComicID     = regexp.MustCompile(`\\?"comicId\\?":(\d+)`)
	reWCChapter     = regexp.MustCompile(`(?i)(?:href=["']|\\?"href\\?":\\?")(/webtoon/([a-zA-Z0-9_-]+)/chapter/(\d+(?:\.\d+)?))["'\\]`)
	reWCPagesHTML   = regexp.MustCompile(`(?i)(?:https?://webtoonclub\.com)?/uploads/chapters/[^"'\s\\<>]+\.(?:webp|jpe?g|png)`)
	reWCPagesRSC    = regexp.MustCompile(`\\?"filename\\?":\\?"(chapters/[^"\\]+\.(?:webp|jpe?g|png))\\?"[^}]*?\\?"sortOrder\\?":(\d+)`)
	reWCPagesRSCAlt = regexp.MustCompile(`\\?"filename\\?":\\?"(chapters/[^"\\]+\.(?:webp|jpe?g|png))\\?"`)
)

func (w *WebtoonClubScraper) Browse(ctx context.Context) (models.BrowseResult, error) {
	doc, err := w.http.FetchHTML(ctx, webtoonClubBase+"/", webtoonClubBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return models.BrowseResult{
		SourceID:   "webtoonclub",
		SourceName: "WebtoonClub",
		Items:      parseWebtoonClubCards(doc),
	}, nil
}

func (w *WebtoonClubScraper) Search(ctx context.Context, query string) (models.BrowseResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return w.Browse(ctx)
	}
	target := webtoonClubBase + "/search?q=" + url.QueryEscape(q)
	doc, err := w.http.FetchHTML(ctx, target, webtoonClubBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return models.BrowseResult{
		SourceID:   "webtoonclub",
		SourceName: "WebtoonClub",
		Items:      parseWebtoonClubCards(doc),
	}, nil
}

func parseWebtoonClubCards(doc string) []models.SeriesSummary {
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
			ID:         "webtoonclub:" + slug,
			SourceID:   "webtoonclub",
			SourceName: "WebtoonClub",
			Title:      title,
			CoverURL:   ResolveURL(webtoonClubBase, cover),
			SeriesURL:  webtoonClubBase + path,
		})
	}

	for _, m := range reWCCardRSC.FindAllStringSubmatch(doc, -1) {
		add(m[1], m[2], m[3], m[4])
	}
	for _, m := range reWCCardHTML.FindAllStringSubmatch(doc, -1) {
		add(m[1], m[2], m[3], m[4])
	}
	return items
}

func (w *WebtoonClubScraper) SeriesDetail(ctx context.Context, seriesURL string) (*models.SeriesDetail, error) {
	doc, err := w.http.FetchHTML(ctx, seriesURL, webtoonClubBase+"/")
	if err != nil {
		return nil, err
	}
	slug := extractWCSlug(seriesURL)
	title := CleanSeriesTitle(ExtractMeta(doc, "og:title"))
	if title == "" {
		title = CleanSeriesTitle(ExtractTitle(doc))
	}
	cover := ResolveURL(seriesURL, ExtractMeta(doc, "og:image"))
	desc := ExtractMeta(doc, "og:description")
	if desc == "" {
		desc = ExtractMeta(doc, "description")
	}

	// Prefer full chapter JSON API (/api/comics/<comicId>/chapters) so ALL chapters load
	var chapters []models.Chapter
	if m := reWCComicID.FindStringSubmatch(doc); len(m) >= 2 {
		chapters = w.fetchAllChaptersAPI(ctx, m[1], slug, seriesURL)
	}
	if len(chapters) == 0 {
		chapters = parseWebtoonClubChapters(doc, slug)
	}

	latest := ""
	if len(chapters) > 0 {
		latest = chapters[0].Number
	}

	return &models.SeriesDetail{
		ID:            "webtoonclub:" + slug,
		SourceID:      "webtoonclub",
		SourceName:    "WebtoonClub",
		Title:         title,
		CoverURL:      cover,
		SeriesURL:     seriesURL,
		Description:   desc,
		LatestChapter: latest,
		Chapters:      chapters,
	}, nil
}

func (w *WebtoonClubScraper) fetchAllChaptersAPI(ctx context.Context, comicID, slug, referer string) []models.Chapter {
	const pageSize = 500
	seen := map[string]bool{}
	out := make([]models.Chapter, 0, 128)

	for offset := 0; offset < 5000; offset += pageSize {
		apiURL := fmt.Sprintf("%s/api/comics/%s/chapters?offset=%d&limit=%d", webtoonClubBase, comicID, offset, pageSize)
		body, _, err := w.http.FetchBytes(ctx, apiURL, referer)
		if err != nil {
			break
		}
		var resp struct {
			Chapters []struct {
				ID            int    `json:"id"`
				ChapterNumber string `json:"chapterNumber"`
				Title         string `json:"title"`
				Slug          string `json:"slug"`
				Date          string `json:"date"`
			} `json:"chapters"`
		}
		if err := json.Unmarshal(body, &resp); err != nil || len(resp.Chapters) == 0 {
			break
		}
		for _, c := range resp.Chapters {
			num := trimChapterDecimals(c.ChapterNumber)
			if num == "" {
				num = ExtractChapterNumber(c.Slug)
			}
			if num == "" || seen[num] {
				continue
			}
			seen[num] = true
			chSlug := strings.TrimPrefix(strings.TrimSpace(c.Slug), "chapter-")
			if chSlug == "" {
				chSlug = num
			}
			chPath := fmt.Sprintf("/webtoon/%s/chapter/%s", slug, chSlug)
			label := "Chapter " + num
			if strings.TrimSpace(c.Title) != "" {
				label = fmt.Sprintf("Ch. %s — %s", num, strings.TrimSpace(c.Title))
			}
			out = append(out, models.Chapter{
				ID:         fmt.Sprintf("%s-%d", slug, c.ID),
				Number:     num,
				Title:      label,
				URL:        webtoonClubBase + chPath,
				ReleasedAt: c.Date,
			})
		}
		if len(resp.Chapters) < pageSize {
			break
		}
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

func trimChapterDecimals(raw string) string {
	s := strings.TrimSpace(raw)
	if !strings.Contains(s, ".") {
		return s
	}
	s = strings.TrimRight(s, "0")
	return strings.TrimRight(s, ".")
}

func parseWebtoonClubChapters(doc, expectedSlug string) []models.Chapter {
	seen := map[string]bool{}
	out := make([]models.Chapter, 0, 64)

	for _, m := range reWCChapter.FindAllStringSubmatch(doc, -1) {
		path, slug, num := m[1], m[2], m[3]
		if expectedSlug != "" && slug != expectedSlug {
			continue
		}
		if seen[num] {
			continue
		}
		seen[num] = true
		out = append(out, models.Chapter{
			ID:     slug + "-" + num,
			Number: num,
			Title:  "Chapter " + num,
			URL:    webtoonClubBase + path,
		})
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

func (w *WebtoonClubScraper) ChapterPages(ctx context.Context, chapterURL string) (*models.ChapterPages, error) {
	doc, err := w.http.FetchHTML(ctx, chapterURL, webtoonClubBase+"/")
	if err != nil {
		return nil, err
	}
	pages := parseWebtoonClubPages(doc)
	chNum := ExtractChapterNumber(chapterURL)
	if chNum == "" {
		chNum = ExtractChapterNumber(ExtractTitle(doc))
	}
	return &models.ChapterPages{
		SourceID:      "webtoonclub",
		ChapterURL:    chapterURL,
		ChapterNumber: chNum,
		ChapterTitle:  "Chapter " + chNum,
		Referer:       webtoonClubBase + "/",
		Pages:         pages,
	}, nil
}

func parseWebtoonClubPages(doc string) []string {
	type orderedPage struct {
		url   string
		order int
	}
	seen := map[string]bool{}
	ordered := make([]orderedPage, 0, 128)

	// 1. Primary: Next.js RSC page list with explicit sortOrder (contains ALL pages, not just 5 preloaded)
	for _, m := range reWCPagesRSC.FindAllStringSubmatch(doc, -1) {
		full := webtoonClubBase + "/uploads/" + strings.TrimPrefix(m[1], "/")
		if seen[full] {
			continue
		}
		seen[full] = true
		ord, _ := strconv.Atoi(m[2])
		ordered = append(ordered, orderedPage{url: full, order: ord})
	}
	if len(ordered) > 0 {
		slices.SortFunc(ordered, func(a, b orderedPage) int {
			if a.order < b.order {
				return -1
			}
			if a.order > b.order {
				return 1
			}
			return strings.Compare(a.url, b.url)
		})
		pages := make([]string, len(ordered))
		for i, p := range ordered {
			pages[i] = p.url
		}
		return pages
	}

	// 2. Fallback: filename without sortOrder
	pages := make([]string, 0, 64)
	for _, m := range reWCPagesRSCAlt.FindAllStringSubmatch(doc, -1) {
		full := webtoonClubBase + "/uploads/" + strings.TrimPrefix(m[1], "/")
		if !seen[full] {
			seen[full] = true
			pages = append(pages, full)
		}
	}
	// 3. Fallback: direct /uploads/chapters/ URLs in HTML
	for _, raw := range reWCPagesHTML.FindAllString(doc, -1) {
		full := ResolveURL(webtoonClubBase, raw)
		if !seen[full] {
			seen[full] = true
			pages = append(pages, full)
		}
	}
	return pages
}

func extractWCSlug(seriesURL string) string {
	u, err := url.Parse(seriesURL)
	if err != nil {
		return seriesURL
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) >= 2 && parts[0] == "webtoon" {
		return parts[1]
	}
	return strings.Trim(u.Path, "/")
}
