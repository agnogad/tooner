package scraper

import (
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/agnogad/tooner/app/internal/storage"
)

const defaultUserAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

// ChallengeError indicates that the target website returned an anti-bot or
// Cloudflare human-verification gate. Callers should surface this to the UI
// so the user can open the site in a visible interactive window themselves.
type ChallengeError struct {
	URL        string
	StatusCode int
	Message    string
}

func (e *ChallengeError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return fmt.Sprintf("human verification required for %s (HTTP %d)", e.URL, e.StatusCode)
}

// AsChallenge checks whether err is a ChallengeError.
func AsChallenge(err error) (*ChallengeError, bool) {
	var ce *ChallengeError
	if errors.As(err, &ce) {
		return ce, true
	}
	return nil, false
}

// HTTPClient performs standard HTTP requests while attaching user-verified
// domain cookies synced from MyGo's visible WebView when present.
type HTTPClient struct {
	client *http.Client
	store  *storage.Store
	uaMu   sync.RWMutex
	ua     string
}

// NewHTTPClient creates an HTTPClient with connection pooling and sensible timeouts.
func NewHTTPClient(store *storage.Store) *HTTPClient {
	transport := &http.Transport{
		MaxIdleConns:        48,
		MaxIdleConnsPerHost: 12,
		MaxConnsPerHost:     12,
		IdleConnTimeout:     60 * time.Second,
	}
	return &HTTPClient{
		client: &http.Client{
			Timeout:   25 * time.Second,
			Transport: transport,
		},
		store: store,
		ua:    defaultUserAgent,
	}
}

// SetUserAgent updates the User-Agent header (e.g. to match the WebView session).
func (c *HTTPClient) SetUserAgent(ua string) {
	if strings.TrimSpace(ua) == "" {
		return
	}
	c.uaMu.Lock()
	c.ua = ua
	c.uaMu.Unlock()
}

func (c *HTTPClient) userAgent() string {
	c.uaMu.RLock()
	defer c.uaMu.RUnlock()
	if c.ua != "" {
		return c.ua
	}
	return defaultUserAgent
}

func (c *HTTPClient) buildRequest(ctx context.Context, rawURL, referer string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", c.userAgent())
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,image/webp,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	if referer != "" {
		req.Header.Set("Referer", referer)
	}
	if c.store != nil {
		if u, err := url.Parse(rawURL); err == nil {
			host := strings.ToLower(u.Hostname())
			cookies := c.store.GetDomainCookies(host)
			if len(cookies) == 0 {
				parts := strings.Split(host, ".")
				if len(parts) >= 2 {
					cookies = c.store.GetDomainCookies(strings.Join(parts[len(parts)-2:], "."))
				}
			}
			for _, ck := range cookies {
				req.AddCookie(&http.Cookie{Name: ck.Name, Value: ck.Value})
			}
		}
	}
	return req, nil
}

// FetchHTML fetches a page and detects Cloudflare / anti-bot gates.
func (c *HTTPClient) FetchHTML(ctx context.Context, rawURL, referer string) (string, error) {
	body, _, err := c.FetchBytes(ctx, rawURL, referer)
	if err != nil {
		return "", err
	}
	text := string(body)
	if looksLikeChallengeBody(text) {
		return "", &ChallengeError{
			URL:        rawURL,
			StatusCode: http.StatusForbidden,
			Message:    "This site requires human verification (Cloudflare). Open it in the interactive browser window to verify your session.",
		}
	}
	return text, nil
}

// FetchBytes fetches raw bytes and content-type, returning ChallengeError on HTTP 403/503 gates.
func (c *HTTPClient) FetchBytes(ctx context.Context, rawURL, referer string) ([]byte, string, error) {
	req, err := c.buildRequest(ctx, rawURL, referer)
	if err != nil {
		return nil, "", err
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	ct := resp.Header.Get("Content-Type")
	limited := io.LimitReader(resp.Body, 12*1024*1024)
	body, err := io.ReadAll(limited)
	if err != nil {
		return nil, "", err
	}

	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusServiceUnavailable {
		cfHeader := strings.ToLower(resp.Header.Get("cf-mitigated") + " " + resp.Header.Get("server"))
		if strings.Contains(cfHeader, "cloudflare") || strings.Contains(cfHeader, "challenge") || looksLikeChallengeBody(string(body)) || resp.StatusCode == http.StatusServiceUnavailable {
			return nil, "", &ChallengeError{
				URL:        rawURL,
				StatusCode: resp.StatusCode,
				Message:    "This site is protected by a Cloudflare verification screen. Open the visible window to verify manually, then click Sync Session.",
			}
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("HTTP %d fetching %s", resp.StatusCode, rawURL)
	}
	return body, ct, nil
}

func looksLikeChallengeBody(body string) bool {
	if len(body) == 0 {
		return false
	}
	sample := body
	if len(sample) > 8192 {
		sample = sample[:8192]
	}
	low := strings.ToLower(sample)
	markers := []string{
		"<title>just a moment...</title>",
		"cf-turnstile",
		"attention required! | cloudflare",
		"checking if the site connection is secure",
		"verify you are human",
		"enable javascript and cookies to continue",
	}
	for _, m := range markers {
		if strings.Contains(low, m) {
			return true
		}
	}
	return false
}

var (
	reMetaProp = regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)=["']([^"']+)["'][^>]+content=["']([^"']*)["'][^>]*>`)
	reMetaRev  = regexp.MustCompile(`(?is)<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']([^"']+)["'][^>]*>`)
	reTitleTag = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	reChapNum  = regexp.MustCompile(`(?i)(?:chapter|ch\.?|c\.|episode|ep\.?)\s*[:#-]?\s*(\d+(?:\.\d+)?)`)
	rePathNum  = regexp.MustCompile(`/chapter/(\d+(?:\.\d+)?)`)
	reTags     = regexp.MustCompile(`<[^>]+>`)
	reSpaces   = regexp.MustCompile(`\s+`)
)

// ExtractMeta reads a <meta property|name="..."> content attribute from HTML.
func ExtractMeta(doc, key string) string {
	for _, m := range reMetaProp.FindAllStringSubmatch(doc, -1) {
		if strings.EqualFold(m[1], key) && strings.TrimSpace(m[2]) != "" {
			return html.UnescapeString(strings.TrimSpace(m[2]))
		}
	}
	for _, m := range reMetaRev.FindAllStringSubmatch(doc, -1) {
		if strings.EqualFold(m[2], key) && strings.TrimSpace(m[1]) != "" {
			return html.UnescapeString(strings.TrimSpace(m[1]))
		}
	}
	return ""
}

// ExtractTitle returns the decoded <title> text.
func ExtractTitle(doc string) string {
	m := reTitleTag.FindStringSubmatch(doc)
	if len(m) < 2 {
		return ""
	}
	return strings.TrimSpace(reSpaces.ReplaceAllString(html.UnescapeString(m[1]), " "))
}

// StripTags removes HTML tags and collapses whitespace.
func StripTags(raw string) string {
	plain := reTags.ReplaceAllString(raw, " ")
	plain = html.UnescapeString(plain)
	return strings.TrimSpace(reSpaces.ReplaceAllString(plain, " "))
}

// CleanSeriesTitle strips common SEO suffixes from scraped series titles.
func CleanSeriesTitle(raw string) string {
	t := strings.TrimSpace(html.UnescapeString(raw))
	t = strings.TrimSuffix(t, " cover")
	for _, sep := range []string{" | ", " - Read ", " – Read ", " Manhua |", " Manhwa |", " — "} {
		if idx := strings.Index(t, sep); idx > 2 {
			t = strings.TrimSpace(t[:idx])
		}
	}
	t = strings.TrimPrefix(t, "Read ")
	t = strings.TrimSuffix(t, " Manhua")
	t = strings.TrimSuffix(t, " Manhwa")
	return strings.TrimSpace(t)
}

// ExtractChapterNumber pulls a numeric chapter string from text or URL.
func ExtractChapterNumber(text string) string {
	if m := reChapNum.FindStringSubmatch(text); len(m) >= 2 {
		return m[1]
	}
	if m := rePathNum.FindStringSubmatch(text); len(m) >= 2 {
		return m[1]
	}
	return ""
}

// ParseFloatChapter converts a chapter string into float64 for sorting.
func ParseFloatChapter(num string) float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(num), 64)
	if err != nil {
		return -1
	}
	return v
}

// ResolveURL resolves a potentially relative URL against baseURL.
func ResolveURL(baseURL, raw string) string {
	raw = strings.TrimSpace(html.UnescapeString(raw))
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "//") {
		return "https:" + raw
	}
	base, err := url.Parse(baseURL)
	if err != nil {
		return raw
	}
	ref, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	return base.ResolveReference(ref).String()
}
