package scraper

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/agnogad/tooner/app/internal/models"
)

/* -------------------------------------------------------------------------- */
/*  ManhwaTop (Madara HTML Scraper with user-verified session support)        */
/* -------------------------------------------------------------------------- */

const manhwaTopBase = "https://manhwatop.com"

type ManhwaTopScraper struct {
	http *HTTPClient
}

func NewManhwaTopScraper(http *HTTPClient) *ManhwaTopScraper {
	return &ManhwaTopScraper{http: http}
}

func (m *ManhwaTopScraper) Info(hasSession bool) models.SourceInfo {
	return models.SourceInfo{
		ID:          "manhwatop",
		Name:        "ManhwaTop",
		BaseURL:     manhwaTopBase,
		Accent:      "#EC4899",
		Mode:        "interactive",
		HasSession:  hasSession,
		Description: "Madara-powered manhwa source. Supports interactive verification when gated.",
	}
}

var (
	reMadaraCard    = regexp.MustCompile(`(?is)<a[^>]+href=["'](https?://manhwatop\.com/manga/([^/"']+)/?)["'][^>]*title=["']([^"']+)["'][^>]*>.*?<img[^>]+(?:data-src|src)=["']([^"']+)["']`)
	reMadaraChapter = regexp.MustCompile(`(?is)<li[^>]+class=["'][^"']*wp-manga-chapter[^"']*["'][^>]*>.*?<a[^>]+href=["']([^"']+)["'][^>]*>(.*?)</a>`)
	reMadaraPageImg = regexp.MustCompile(`(?is)<img[^>]+class=["'][^"']*wp-manga-chapter-img[^"']*["'][^>]+(?:data-src|src)=["']([^"']+)["']`)
)

func (m *ManhwaTopScraper) Browse(ctx context.Context) (models.BrowseResult, error) {
	doc, err := m.http.FetchHTML(ctx, manhwaTopBase+"/", manhwaTopBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return models.BrowseResult{
		SourceID:   "manhwatop",
		SourceName: "ManhwaTop",
		Items:      parseMadaraCards(doc),
	}, nil
}

func (m *ManhwaTopScraper) Search(ctx context.Context, query string) (models.BrowseResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return m.Browse(ctx)
	}
	target := manhwaTopBase + "/?s=" + url.QueryEscape(q) + "&post_type=wp-manga"
	doc, err := m.http.FetchHTML(ctx, target, manhwaTopBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return models.BrowseResult{
		SourceID:   "manhwatop",
		SourceName: "ManhwaTop",
		Items:      parseMadaraCards(doc),
	}, nil
}

func parseMadaraCards(doc string) []models.SeriesSummary {
	seen := map[string]bool{}
	items := make([]models.SeriesSummary, 0, 20)
	for _, match := range reMadaraCard.FindAllStringSubmatch(doc, -1) {
		seriesURL, slug, title, cover := match[1], match[2], CleanSeriesTitle(match[3]), strings.TrimSpace(match[4])
		if seen[slug] {
			continue
		}
		seen[slug] = true
		items = append(items, models.SeriesSummary{
			ID:         "manhwatop:" + slug,
			SourceID:   "manhwatop",
			SourceName: "ManhwaTop",
			Title:      title,
			CoverURL:   ResolveURL(manhwaTopBase, cover),
			SeriesURL:  seriesURL,
		})
	}
	return items
}

func (m *ManhwaTopScraper) SeriesDetail(ctx context.Context, seriesURL string) (*models.SeriesDetail, error) {
	doc, err := m.http.FetchHTML(ctx, seriesURL, manhwaTopBase+"/")
	if err != nil {
		return nil, err
	}
	slug := strings.Trim(strings.TrimPrefix(seriesURL, manhwaTopBase+"/manga/"), "/")
	title := CleanSeriesTitle(ExtractMeta(doc, "og:title"))
	cover := ResolveURL(seriesURL, ExtractMeta(doc, "og:image"))
	desc := ExtractMeta(doc, "og:description")

	seen := map[string]bool{}
	chapters := []models.Chapter{}
	for _, match := range reMadaraChapter.FindAllStringSubmatch(doc, -1) {
		chURL, label := strings.TrimSpace(match[1]), StripTags(match[2])
		num := ExtractChapterNumber(label)
		if num == "" {
			num = ExtractChapterNumber(chURL)
		}
		if seen[chURL] {
			continue
		}
		seen[chURL] = true
		chapters = append(chapters, models.Chapter{
			ID:     chURL,
			Number: num,
			Title:  label,
			URL:    chURL,
		})
	}
	latest := ""
	if len(chapters) > 0 {
		latest = chapters[0].Number
	}
	return &models.SeriesDetail{
		ID:            "manhwatop:" + slug,
		SourceID:      "manhwatop",
		SourceName:    "ManhwaTop",
		Title:         title,
		CoverURL:      cover,
		SeriesURL:     seriesURL,
		Description:   desc,
		LatestChapter: latest,
		Chapters:      chapters,
	}, nil
}

func (m *ManhwaTopScraper) ChapterPages(ctx context.Context, chapterURL string) (*models.ChapterPages, error) {
	doc, err := m.http.FetchHTML(ctx, chapterURL, manhwaTopBase+"/")
	if err != nil {
		return nil, err
	}
	pages := []string{}
	for _, match := range reMadaraPageImg.FindAllStringSubmatch(doc, -1) {
		u := ResolveURL(chapterURL, strings.TrimSpace(match[1]))
		if u != "" {
			pages = append(pages, u)
		}
	}
	num := ExtractChapterNumber(chapterURL)
	return &models.ChapterPages{
		SourceID:      "manhwatop",
		ChapterURL:    chapterURL,
		ChapterNumber: num,
		ChapterTitle:  "Chapter " + num,
		Referer:       manhwaTopBase + "/",
		Pages:         pages,
	}, nil
}

/* -------------------------------------------------------------------------- */
/*  Atsumaru (JSON API Scraper with user-verified session support)            */
/* -------------------------------------------------------------------------- */

const atsuBase = "https://atsu.moe"

type AtsumaruScraper struct {
	http *HTTPClient
}

func NewAtsumaruScraper(http *HTTPClient) *AtsumaruScraper {
	return &AtsumaruScraper{http: http}
}

func (a *AtsumaruScraper) Info(hasSession bool) models.SourceInfo {
	return models.SourceInfo{
		ID:          "atsu",
		Name:        "Atsumaru",
		BaseURL:     atsuBase,
		Accent:      "#6366F1",
		Mode:        "interactive",
		HasSession:  hasSession,
		Description: "JSON API manga & webtoon hub. Uses your verified session when Cloudflare gates API calls.",
	}
}

type atsuListResp struct {
	Items []struct {
		ID     string `json:"id"`
		Title  string `json:"title"`
		Image  string `json:"image"`
		Poster any    `json:"poster"`
	} `json:"items"`
}

func (a *AtsumaruScraper) Browse(ctx context.Context) (models.BrowseResult, error) {
	body, _, err := a.http.FetchBytes(ctx, atsuBase+"/api/explore/trending?page=0", atsuBase+"/")
	if err != nil {
		if _, isCF := AsChallenge(err); isCF {
			return models.BrowseResult{}, err
		}
		// Fallback to checking homepage for Cloudflare gate or interactive handoff
		if _, herr := a.http.FetchHTML(ctx, atsuBase+"/", atsuBase+"/"); herr != nil {
			return models.BrowseResult{}, herr
		}
		return models.BrowseResult{
			SourceID:          "atsu",
			SourceName:        "Atsumaru",
			Items:             []models.SeriesSummary{},
			ChallengeRequired: true,
			ChallengeURL:      atsuBase,
			Message:           "Atsumaru uses dynamic SPA / Cloudflare protection. Open it in Tooner's interactive WebView window to browse and sync your session.",
		}, nil
	}
	return a.parseList(body)
}

func (a *AtsumaruScraper) Search(ctx context.Context, query string) (models.BrowseResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return a.Browse(ctx)
	}
	body, _, err := a.http.FetchBytes(ctx, atsuBase+"/api/search/page?query="+url.QueryEscape(q), atsuBase+"/")
	if err != nil {
		return models.BrowseResult{}, err
	}
	return a.parseList(body)
}

func (a *AtsumaruScraper) parseList(body []byte) (models.BrowseResult, error) {
	var parsed atsuListResp
	if err := json.Unmarshal(body, &parsed); err != nil {
		return models.BrowseResult{}, err
	}
	items := make([]models.SeriesSummary, 0, len(parsed.Items))
	for _, it := range parsed.Items {
		if it.ID == "" {
			continue
		}
		cover := normalizeAtsuPoster(it.Image, it.Poster)
		items = append(items, models.SeriesSummary{
			ID:         "atsu:" + it.ID,
			SourceID:   "atsu",
			SourceName: "Atsumaru",
			Title:      it.Title,
			CoverURL:   cover,
			SeriesURL:  atsuBase + "/manga/" + it.ID,
		})
	}
	return models.BrowseResult{
		SourceID:   "atsu",
		SourceName: "Atsumaru",
		Items:      items,
	}, nil
}

func (a *AtsumaruScraper) SeriesDetail(ctx context.Context, seriesURL string) (*models.SeriesDetail, error) {
	u, _ := url.Parse(seriesURL)
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	id := parts[len(parts)-1]
	body, _, err := a.http.FetchBytes(ctx, atsuBase+"/api/manga/page?id="+url.QueryEscape(id), atsuBase+"/")
	if err != nil {
		return nil, err
	}
	var raw struct {
		MangaPage struct {
			ID          string   `json:"id"`
			Title       string   `json:"title"`
			Synopsis    string   `json:"synopsis"`
			Poster      any      `json:"poster"`
			Tags        []struct{ Name string `json:"name"` } `json:"tags"`
			Chapters    []struct {
				ID     string  `json:"id"`
				Title  string  `json:"title"`
				Number float64 `json:"number"`
			} `json:"chapters"`
		} `json:"mangaPage"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, err
	}
	mp := raw.MangaPage
	chapters := make([]models.Chapter, 0, len(mp.Chapters))
	for _, c := range mp.Chapters {
		numStr := strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.2f", c.Number), "0"), ".")
		chapters = append(chapters, models.Chapter{
			ID:     c.ID,
			Number: numStr,
			Title:  "Chapter " + numStr,
			URL:    fmt.Sprintf("%s/read/%s/%s", atsuBase, id, c.ID),
		})
	}
	slices.SortFunc(chapters, func(x, y models.Chapter) int {
		fx, fy := ParseFloatChapter(x.Number), ParseFloatChapter(y.Number)
		if fx > fy {
			return -1
		}
		if fx < fy {
			return 1
		}
		return 0
	})
	genres := make([]string, 0, len(mp.Tags))
	for _, t := range mp.Tags {
		if t.Name != "" {
			genres = append(genres, t.Name)
		}
	}
	latest := ""
	if len(chapters) > 0 {
		latest = chapters[0].Number
	}
	return &models.SeriesDetail{
		ID:            "atsu:" + id,
		SourceID:      "atsu",
		SourceName:    "Atsumaru",
		Title:         mp.Title,
		CoverURL:      normalizeAtsuPoster("", mp.Poster),
		SeriesURL:     seriesURL,
		Description:   mp.Synopsis,
		Genres:        genres,
		LatestChapter: latest,
		Chapters:      chapters,
	}, nil
}

func (a *AtsumaruScraper) ChapterPages(ctx context.Context, chapterURL string) (*models.ChapterPages, error) {
	u, _ := url.Parse(chapterURL)
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 3 {
		return nil, fmt.Errorf("invalid atsu chapter URL: %s", chapterURL)
	}
	mangaID, chID := parts[len(parts)-2], parts[len(parts)-1]
	apiURL := fmt.Sprintf("%s/api/read/chapter?mangaId=%s&chapterId=%s", atsuBase, url.QueryEscape(mangaID), url.QueryEscape(chID))
	body, _, err := a.http.FetchBytes(ctx, apiURL, atsuBase+"/")
	if err != nil {
		return nil, err
	}
	var resp struct {
		ReadChapter struct {
			Number float64 `json:"number"`
			Pages  []struct {
				Image string `json:"image"`
			} `json:"pages"`
		} `json:"readChapter"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	pages := make([]string, 0, len(resp.ReadChapter.Pages))
	for _, p := range resp.ReadChapter.Pages {
		if p.Image != "" {
			pages = append(pages, normalizeAtsuPoster(p.Image, nil))
		}
	}
	numStr := strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.2f", resp.ReadChapter.Number), "0"), ".")
	return &models.ChapterPages{
		SourceID:      "atsu",
		ChapterURL:    chapterURL,
		ChapterNumber: numStr,
		ChapterTitle:  "Chapter " + numStr,
		Referer:       atsuBase + "/",
		Pages:         pages,
	}, nil
}

func normalizeAtsuPoster(raw string, posterObj any) string {
	val := strings.TrimSpace(raw)
	if val == "" {
		if s, ok := posterObj.(string); ok {
			val = s
		} else if m, ok := posterObj.(map[string]any); ok {
			for _, k := range []string{"image", "url", "large", "medium", "path"} {
				if s, ok := m[k].(string); ok && s != "" {
					val = s
					break
				}
			}
		}
	}
	if val == "" {
		return ""
	}
	if strings.HasPrefix(val, "http") {
		return val
	}
	if strings.HasPrefix(val, "/") {
		return "https://cdn.atsu.moe" + val
	}
	return "https://cdn.atsu.moe/static/" + strings.TrimPrefix(val, "static/")
}

/* -------------------------------------------------------------------------- */
/*  MangaFire & Kagane (Interactive WebView Sources)                          */
/* -------------------------------------------------------------------------- */

type InteractiveOnlyScraper struct {
	info models.SourceInfo
	http *HTTPClient
}

func NewMangaFireScraper(http *HTTPClient) *InteractiveOnlyScraper {
	return &InteractiveOnlyScraper{
		http: http,
		info: models.SourceInfo{
			ID:          "mangafire",
			Name:        "MangaFire",
			BaseURL:     "https://mangafire.to/home",
			Accent:      "#FF5C35",
			Mode:        "interactive",
			Description: "Client-rendered SPA manga & webtoon hub. Opens cleanly in Tooner's native WebView window.",
		},
	}
}

func NewKaganeScraper(http *HTTPClient) *InteractiveOnlyScraper {
	return &InteractiveOnlyScraper{
		http: http,
		info: models.SourceInfo{
			ID:          "kagane",
			Name:        "Kagane",
			BaseURL:     "https://kagane.moe",
			Accent:      "#10B981",
			Mode:        "interactive",
			Description: "Canvas/SPA webtoon platform protected by Cloudflare. Open in Tooner's visible WebView window.",
		},
	}
}

func (i *InteractiveOnlyScraper) Info(hasSession bool) models.SourceInfo {
	out := i.info
	out.HasSession = hasSession
	return out
}

func (i *InteractiveOnlyScraper) Browse(ctx context.Context) (models.BrowseResult, error) {
	return models.BrowseResult{
		SourceID:          i.info.ID,
		SourceName:        i.info.Name,
		Items:             []models.SeriesSummary{},
		ChallengeRequired: true,
		ChallengeURL:      i.info.BaseURL,
		Message:           i.info.Name + " uses client-side rendering / Cloudflare verification. Open it in Tooner's interactive WebView window to browse directly.",
	}, nil
}

func (i *InteractiveOnlyScraper) Search(ctx context.Context, _ string) (models.BrowseResult, error) {
	return i.Browse(ctx)
}

func (i *InteractiveOnlyScraper) SeriesDetail(ctx context.Context, seriesURL string) (*models.SeriesDetail, error) {
	return nil, &ChallengeError{
		URL:        seriesURL,
		StatusCode: 403,
		Message:    i.info.Name + " requires the interactive WebView window to view this series.",
	}
}

func (i *InteractiveOnlyScraper) ChapterPages(ctx context.Context, chapterURL string) (*models.ChapterPages, error) {
	return nil, &ChallengeError{
		URL:        chapterURL,
		StatusCode: 403,
		Message:    i.info.Name + " requires the interactive WebView window to read this chapter.",
	}
}
