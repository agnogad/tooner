package webviewsession

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/agnogad/tooner/app/internal/models"
	"github.com/agnogad/tooner/app/internal/scraper"
	"github.com/agnogad/tooner/app/internal/storage"
	"github.com/egoist/mygo"
)

// SyncResult reports the outcome of verifying and syncing a user's visible WebView window.
type SyncResult struct {
	Verified bool   `json:"verified"`
	Cookies  int    `json:"cookies"`
	Message  string `json:"message"`
}

type sourceWindow struct {
	mu       sync.Mutex
	win      *mygo.Window
	verified bool
	host     string
}

// Manager maintains per-source MyGo WebView windows opened by the user so
// SPA and Cloudflare-protected sites can be browsed natively inside Tooner
// after the user completes any verification themselves.
type Manager struct {
	mu       sync.RWMutex
	store    *storage.Store
	http     *scraper.HTTPClient
	windows  map[string]*sourceWindow
	quitting atomic.Bool
}

// NewManager creates a WebView session manager.
func NewManager(store *storage.Store, httpClient *scraper.HTTPClient) *Manager {
	return &Manager{
		store:   store,
		http:    httpClient,
		windows: map[string]*sourceWindow{},
	}
}

// CloseAll destroys all managed session windows during app shutdown.
func (m *Manager) CloseAll() {
	m.quitting.Store(true)
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, sw := range m.windows {
		if sw.win != nil && !sw.win.IsDestroyed() {
			sw.win.Destroy()
		}
		delete(m.windows, id)
	}
}

// OpenWindow creates or focuses a visible WebView window for sourceID so the
// user can interact with the site or complete any human verification manually.
func (m *Manager) OpenWindow(sourceID, rawURL, title string) error {
	sourceID = strings.ToLower(strings.TrimSpace(sourceID))
	if rawURL == "" {
		rawURL = baseURLFor(sourceID)
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return errors.New("invalid site URL")
	}
	if strings.TrimSpace(title) == "" {
		title = "Tooner — " + sourceNameFor(sourceID)
	}

	m.mu.Lock()
	sw, exists := m.windows[sourceID]
	if exists && sw.win != nil && !sw.win.IsDestroyed() {
		win := sw.win
		m.mu.Unlock()
		win.Show()
		win.Focus()
		cur := win.Page().URL()
		if cur == "" || !strings.Contains(strings.ToLower(cur), strings.ToLower(u.Hostname())) {
			_ = win.Page().LoadURL(u.String())
		}
		return nil
	}

	win := mygo.NewWindow(mygo.WindowOptions{
		Title:           title,
		URL:             u.String(),
		Width:           1140,
		Height:          800,
		BackgroundColor: "#07070b",
		Page: mygo.PageOptions{
			PreloadScript: jsPreloadCapture,
		},
	})
	sw = &sourceWindow{
		win:  win,
		host: strings.ToLower(u.Hostname()),
	}
	// Closing the window hides it so the user's verified session stays reusable.
	win.OnClose(func(e *mygo.CloseEvent) {
		if !m.quitting.Load() {
			e.PreventDefault()
			win.Hide()
		}
	})
	m.windows[sourceID] = sw
	m.mu.Unlock()
	return nil
}

// VerifyAndSync checks that the user's visible window for sourceID is no longer
// on a Cloudflare challenge, syncs its cookies & User-Agent, hides the helper
// window cleanly, and activates the WebView session for scraping.
func (m *Manager) VerifyAndSync(ctx context.Context, sourceID, siteURL string) (SyncResult, error) {
	sourceID = strings.ToLower(strings.TrimSpace(sourceID))
	sw := m.getWindow(sourceID)
	if sw == nil || sw.win == nil || sw.win.IsDestroyed() {
		return SyncResult{
			Verified: false,
			Message:  "Önce 'Open Interactive Window' ile siteyi açıp doğrulamayı tamamla.",
		}, nil
	}

	evalCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	raw, err := sw.win.Page().EvalContext(evalCtx, jsCheckStatus)
	if err != nil {
		return SyncResult{
			Verified: false,
			Message:  "Pencere henüz yükleniyor, sayfa açılınca tekrar Sync'e bas.",
		}, nil
	}

	var status struct {
		URL         string `json:"url"`
		Title       string `json:"title"`
		IsChallenge bool   `json:"isChallenge"`
		UserAgent   string `json:"userAgent"`
	}
	if err := remarshal(raw, &status); err != nil {
		return SyncResult{}, err
	}

	if status.IsChallenge {
		sw.win.Show()
		sw.win.Focus()
		return SyncResult{
			Verified: false,
			Message:  "Cloudflare doğrulaması henüz tamamlanmamış — açık pencerede tamamlayıp site yüklendikten sonra tekrar Sync'e bas.",
		}, nil
	}

	// Sync cookies & User-Agent from WebKitGTK into Go store/HTTP client
	target := strings.TrimSpace(siteURL)
	if target == "" {
		target = status.URL
	}
	if status.UserAgent != "" && m.http != nil {
		m.http.SetUserAgent(status.UserAgent)
	}

	cookieCount := 0
	if u, err := url.Parse(target); err == nil && u.Hostname() != "" {
		if cookies, err := mygo.Cookies.List(mygo.CookieFilter{URL: u.String()}); err == nil {
			stored := make([]models.StoredCookie, 0, len(cookies))
			for _, c := range cookies {
				stored = append(stored, models.StoredCookie{
					Name:   c.Name,
					Value:  c.Value,
					Domain: c.Domain,
					Path:   c.Path,
					Secure: c.Secure,
				})
			}
			cookieCount = len(stored)
			if m.store != nil {
				_ = m.store.SetDomainCookies(strings.ToLower(u.Hostname()), stored)
			}
		}
	}

	sw.mu.Lock()
	sw.verified = true
	sw.mu.Unlock()

	// Hide helper window so the user returns cleanly to the main Tooner app
	sw.win.Hide()

	return SyncResult{
		Verified: true,
		Cookies:  cookieCount,
		Message:  fmt.Sprintf("%s oturumu bağlandı (%d çerez) — içerik yükleniyor.", sourceNameFor(sourceID), cookieCount),
	}, nil
}

// HasVerifiedSession reports whether an active, user-verified WebView session exists.
func (m *Manager) HasVerifiedSession(sourceID string) bool {
	sw := m.getWindow(strings.ToLower(strings.TrimSpace(sourceID)))
	if sw == nil || sw.win == nil || sw.win.IsDestroyed() {
		return false
	}
	sw.mu.Lock()
	defer sw.mu.Unlock()
	return sw.verified
}

func (m *Manager) getWindow(sourceID string) *sourceWindow {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.windows[sourceID]
}

func (m *Manager) findWindowByHost(rawURL, referer string) *sourceWindow {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, candidate := range []string{referer, rawURL} {
		u, err := url.Parse(candidate)
		if err != nil || u.Hostname() == "" {
			continue
		}
		h := strings.ToLower(u.Hostname())
		for _, sw := range m.windows {
			if sw.win == nil || sw.win.IsDestroyed() {
				continue
			}
			if sw.host == h || strings.HasSuffix(h, "."+sw.host) || strings.HasSuffix(sw.host, "."+h) {
				return sw
			}
		}
	}
	return nil
}

func (m *Manager) navigateAndWait(ctx context.Context, sw *sourceWindow, targetURL string) error {
	page := sw.win.Page()
	cur := strings.TrimRight(page.URL(), "/")
	want := strings.TrimRight(targetURL, "/")
	if cur != "" && strings.EqualFold(cur, want) && !page.IsLoading() {
		return nil
	}

	done := make(chan struct{}, 1)
	off := page.OnDidFinishLoad(func() {
		select {
		case done <- struct{}{}:
		default:
		}
	})
	defer off()

	if err := page.LoadURL(targetURL); err != nil {
		return err
	}

	timer := time.NewTimer(16 * time.Second)
	defer timer.Stop()
	select {
	case <-done:
		return nil
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (m *Manager) markNeedsReverify(sw *sourceWindow, targetURL, sourceID string) error {
	sw.verified = false
	sw.win.Show()
	sw.win.Focus()
	return &scraper.ChallengeError{
		URL:        targetURL,
		StatusCode: 403,
		Message:    sourceNameFor(sourceID) + " yeniden doğrulama istedi. Açılan pencerede doğrulamayı tamamlayıp Sync Session'a bas.",
	}
}

// BrowseInSession navigates the verified WebView to targetURL (browse or search)
// and extracts live rendered series cards.
func (m *Manager) BrowseInSession(ctx context.Context, sourceID, targetURL string) (models.BrowseResult, error) {
	sw := m.getWindow(sourceID)
	if sw == nil || sw.win == nil || sw.win.IsDestroyed() {
		return models.BrowseResult{}, &scraper.ChallengeError{URL: targetURL, StatusCode: 403}
	}
	sw.mu.Lock()
	defer sw.mu.Unlock()
	if !sw.verified {
		return models.BrowseResult{}, &scraper.ChallengeError{URL: targetURL, StatusCode: 403}
	}

	if err := m.navigateAndWait(ctx, sw, targetURL); err != nil {
		return models.BrowseResult{}, err
	}

	evalCtx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	raw, err := sw.win.Page().EvalContext(evalCtx, buildBrowseJS(sourceID))
	if err != nil {
		return models.BrowseResult{}, err
	}

	var parsed struct {
		IsChallenge bool                   `json:"isChallenge"`
		URL         string                 `json:"url"`
		Items       []models.SeriesSummary `json:"items"`
	}
	if err := remarshal(raw, &parsed); err != nil {
		return models.BrowseResult{}, err
	}
	if parsed.IsChallenge {
		return models.BrowseResult{}, m.markNeedsReverify(sw, targetURL, sourceID)
	}

	srcName := sourceNameFor(sourceID)
	for i := range parsed.Items {
		parsed.Items[i].SourceID = sourceID
		parsed.Items[i].SourceName = srcName
	}
	return models.BrowseResult{
		SourceID:   sourceID,
		SourceName: srcName,
		Items:      parsed.Items,
	}, nil
}

// SeriesDetailInSession loads seriesURL inside the verified WebView and extracts
// series metadata + sorted chapter listing.
func (m *Manager) SeriesDetailInSession(ctx context.Context, sourceID, seriesURL string) (*models.SeriesDetail, error) {
	sw := m.getWindow(sourceID)
	if sw == nil || sw.win == nil || sw.win.IsDestroyed() {
		return nil, &scraper.ChallengeError{URL: seriesURL, StatusCode: 403}
	}
	sw.mu.Lock()
	defer sw.mu.Unlock()
	if !sw.verified {
		return nil, &scraper.ChallengeError{URL: seriesURL, StatusCode: 403}
	}

	if err := m.navigateAndWait(ctx, sw, seriesURL); err != nil {
		return nil, err
	}

	evalCtx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	raw, err := sw.win.Page().EvalContext(evalCtx, buildSeriesDetailJS(sourceID))
	if err != nil {
		return nil, err
	}

	var parsed struct {
		IsChallenge bool             `json:"isChallenge"`
		ID          string           `json:"id"`
		Title       string           `json:"title"`
		CoverURL    string           `json:"coverUrl"`
		Description string           `json:"description"`
		Genres      []string         `json:"genres"`
		Chapters    []models.Chapter `json:"chapters"`
	}
	if err := remarshal(raw, &parsed); err != nil {
		return nil, err
	}
	if parsed.IsChallenge {
		return nil, m.markNeedsReverify(sw, seriesURL, sourceID)
	}

	slices.SortFunc(parsed.Chapters, func(a, b models.Chapter) int {
		fa, fb := scraper.ParseFloatChapter(a.Number), scraper.ParseFloatChapter(b.Number)
		if fa > fb {
			return -1
		}
		if fa < fb {
			return 1
		}
		return strings.Compare(b.Number, a.Number)
	})

	latest := ""
	if len(parsed.Chapters) > 0 {
		latest = parsed.Chapters[0].Number
	}

	return &models.SeriesDetail{
		ID:            parsed.ID,
		SourceID:      sourceID,
		SourceName:    sourceNameFor(sourceID),
		Title:         scraper.CleanSeriesTitle(parsed.Title),
		CoverURL:      parsed.CoverURL,
		SeriesURL:     seriesURL,
		Description:   parsed.Description,
		Genres:        parsed.Genres,
		LatestChapter: latest,
		Chapters:      parsed.Chapters,
	}, nil
}

// ChapterPagesInSession loads chapterURL inside the verified WebView and returns
// ordered page URLs (or inline data URLs for canvas/blob readers like Kagane).
func (m *Manager) ChapterPagesInSession(ctx context.Context, sourceID, chapterURL string) (*models.ChapterPages, error) {
	sw := m.getWindow(sourceID)
	if sw == nil || sw.win == nil || sw.win.IsDestroyed() {
		return nil, &scraper.ChallengeError{URL: chapterURL, StatusCode: 403}
	}
	sw.mu.Lock()
	defer sw.mu.Unlock()
	if !sw.verified {
		return nil, &scraper.ChallengeError{URL: chapterURL, StatusCode: 403}
	}

	if err := m.navigateAndWait(ctx, sw, chapterURL); err != nil {
		return nil, err
	}

	evalCtx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	raw, err := sw.win.Page().EvalContext(evalCtx, buildChapterPagesJS(sourceID))
	if err != nil {
		return nil, err
	}

	var parsed struct {
		IsChallenge   bool     `json:"isChallenge"`
		ChapterNumber string   `json:"chapterNumber"`
		Referer       string   `json:"referer"`
		Pages         []string `json:"pages"`
	}
	if err := remarshal(raw, &parsed); err != nil {
		return nil, err
	}
	if parsed.IsChallenge {
		return nil, m.markNeedsReverify(sw, chapterURL, sourceID)
	}

	num := parsed.ChapterNumber
	if num == "" {
		num = scraper.ExtractChapterNumber(chapterURL)
	}
	return &models.ChapterPages{
		SourceID:      sourceID,
		ChapterURL:    chapterURL,
		ChapterNumber: num,
		ChapterTitle:  "Chapter " + num,
		Referer:       parsed.Referer,
		Pages:         parsed.Pages,
	}, nil
}

// FetchImageInSession fetches an image through a matching verified WebView
// session when direct Go HTTP requests are rejected by Cloudflare or hotlink checks.
func (m *Manager) FetchImageInSession(ctx context.Context, rawURL, referer string) ([]byte, string, error) {
	sw := m.findWindowByHost(rawURL, referer)
	if sw == nil || sw.win == nil || sw.win.IsDestroyed() {
		return nil, "", errors.New("no verified webview session for image host")
	}

	evalCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	js := fmt.Sprintf(`
const resp = await fetch(%q, { credentials: 'include' });
if (!resp.ok) throw new Error('HTTP ' + resp.status);
const ct = resp.headers.get('content-type') || 'image/jpeg';
const blob = await resp.blob();
const dataUrl = await new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(fr.result);
  fr.onerror = () => reject(new Error('FileReader failed'));
  fr.readAsDataURL(blob);
});
return { ct, dataUrl };
`, rawURL)

	raw, err := sw.win.Page().EvalContext(evalCtx, js)
	if err != nil {
		return nil, "", err
	}
	var res struct {
		CT      string `json:"ct"`
		DataURL string `json:"dataUrl"`
	}
	if err := remarshal(raw, &res); err != nil {
		return nil, "", err
	}
	idx := strings.Index(res.DataURL, ",")
	if idx < 0 {
		return nil, "", errors.New("invalid data URL from webview")
	}
	data, err := base64.StdEncoding.DecodeString(res.DataURL[idx+1:])
	if err != nil {
		return nil, "", err
	}
	return data, res.CT, nil
}

func remarshal(src any, dst any) error {
	b, err := json.Marshal(src)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dst)
}
