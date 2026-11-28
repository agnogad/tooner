package imgproxy

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/agnogad/tooner/app/internal/scraper"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

type inflightJob struct {
	done chan struct{}
	data []byte
	ct   string
	err  error
}

type memEntry struct {
	data []byte
	ct   string
}

// Handler serves remote webtoon covers and chapter pages over a dedicated
// local HTTP server (`http://127.0.0.1:<port>/img?url=...&ref=...&w=320`)
// completely off the GTK UI main loop, with disk + RAM caching, cover
// thumbnail downscaling, singleflight dedupe, and verified WebView fallback.
type Handler struct {
	http     *scraper.HTTPClient
	bridge   scraper.SessionBridge
	cacheDir string
	sem      chan struct{}
	mu       sync.Mutex
	inflight map[string]*inflightJob

	memMu   sync.RWMutex
	mem     map[string]memEntry
	memKeys []string

	prefetchMu     sync.Mutex
	prefetchCancel context.CancelFunc

	srv     *http.Server
	baseURL string
}

// NewHandler creates an image proxy backed by cacheDir.
func NewHandler(httpClient *scraper.HTTPClient, bridge scraper.SessionBridge, cacheDir string) *Handler {
	_ = os.MkdirAll(cacheDir, 0o755)
	return &Handler{
		http:     httpClient,
		bridge:   bridge,
		cacheDir: cacheDir,
		sem:      make(chan struct{}, 8),
		inflight: map[string]*inflightJob{},
		mem:      map[string]memEntry{},
	}
}

// Start launches a localhost-only HTTP server on an ephemeral port so
// WebKitGTK's out-of-process NetworkProcess fetches images without blocking
// the GTK main loop.
func (h *Handler) Start() (string, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	mux := http.NewServeMux()
	mux.Handle("/img", h)
	mux.Handle("/proxy", h)
	h.srv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	h.baseURL = "http://" + ln.Addr().String()
	go func() {
		_ = h.srv.Serve(ln)
	}()
	return h.baseURL, nil
}

// BaseURL returns the local HTTP server origin (e.g. "http://127.0.0.1:41234").
func (h *Handler) BaseURL() string {
	return h.baseURL
}

// Close gracefully stops the local HTTP image server.
func (h *Handler) Close() {
	h.StopPrefetch()
	if h.srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = h.srv.Shutdown(ctx)
	}
}

// StopPrefetch cancels any active background chapter prefetch workers.
func (h *Handler) StopPrefetch() {
	h.prefetchMu.Lock()
	if h.prefetchCancel != nil {
		h.prefetchCancel()
		h.prefetchCancel = nil
	}
	h.prefetchMu.Unlock()
}

// Prefetch warms the disk cache in background Go goroutines (zero JS memory/GC
// impact) so scrolling through long chapters paints instantaneously.
func (h *Handler) Prefetch(urls []string, referer string) {
	h.StopPrefetch()
	if len(urls) == 0 {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	h.prefetchMu.Lock()
	h.prefetchCancel = cancel
	h.prefetchMu.Unlock()

	jobs := make(chan string, len(urls))
	for _, u := range urls {
		if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
			jobs <- u
		}
	}
	close(jobs)

	for range 3 {
		go func() {
			for rawURL := range jobs {
				if ctx.Err() != nil {
					return
				}
				key := cacheKey(rawURL, 0)
				dataPath := filepath.Join(h.cacheDir, key+".bin")
				if _, err := os.Stat(dataPath); err == nil {
					continue
				}
				metaPath := filepath.Join(h.cacheDir, key+".ct")
				ref := referer
				if ref == "" {
					if p, err := url.Parse(rawURL); err == nil {
						ref = p.Scheme + "://" + p.Host + "/"
					}
				}
				_, _, _ = h.fetchDeduplicated(ctx, key, rawURL, ref, 0, dataPath, metaPath)
			}
		}()
	}
}

func (h *Handler) getMem(key string) (memEntry, bool) {
	h.memMu.RLock()
	e, ok := h.mem[key]
	h.memMu.RUnlock()
	return e, ok
}

func (h *Handler) putMem(key string, e memEntry) {
	if len(e.data) > 2*1024*1024 {
		return
	}
	h.memMu.Lock()
	defer h.memMu.Unlock()
	if _, exists := h.mem[key]; !exists {
		if len(h.memKeys) >= 96 {
			evict := h.memKeys[0]
			h.memKeys = h.memKeys[1:]
			delete(h.mem, evict)
		}
		h.memKeys = append(h.memKeys, key)
	}
	h.mem[key] = e
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rawURL := strings.TrimSpace(r.URL.Query().Get("url"))
	referer := strings.TrimSpace(r.URL.Query().Get("ref"))
	maxWidth, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("w")))
	if maxWidth < 0 || maxWidth > 1600 {
		maxWidth = 0
	}

	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		http.Error(w, "invalid image url", http.StatusBadRequest)
		return
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "localhost" || host == "127.0.0.1" || host == "::1" || strings.HasSuffix(host, ".local") {
		http.Error(w, "disallowed host", http.StatusForbidden)
		return
	}

	key := cacheKey(rawURL, maxWidth)
	if e, ok := h.getMem(key); ok {
		writeImage(w, e.ct, e.data)
		return
	}

	dataPath := filepath.Join(h.cacheDir, key+".bin")
	metaPath := filepath.Join(h.cacheDir, key+".ct")
	if data, err := os.ReadFile(dataPath); err == nil && len(data) > 0 {
		ct := "image/jpeg"
		if rawCT, err := os.ReadFile(metaPath); err == nil && len(rawCT) > 0 {
			ct = strings.TrimSpace(string(rawCT))
		}
		h.putMem(key, memEntry{data: data, ct: ct})
		writeImage(w, ct, data)
		return
	}

	if referer == "" {
		referer = parsed.Scheme + "://" + parsed.Host + "/"
	}

	data, ct, err := h.fetchDeduplicated(r.Context(), key, rawURL, referer, maxWidth, dataPath, metaPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeImage(w, ct, data)
}

func (h *Handler) fetchDeduplicated(ctx context.Context, key, rawURL, referer string, maxWidth int, dataPath, metaPath string) ([]byte, string, error) {
	h.mu.Lock()
	if job, exists := h.inflight[key]; exists {
		h.mu.Unlock()
		select {
		case <-job.done:
			return job.data, job.ct, job.err
		case <-ctx.Done():
			return nil, "", ctx.Err()
		}
	}
	job := &inflightJob{done: make(chan struct{})}
	h.inflight[key] = job
	h.mu.Unlock()

	defer func() {
		close(job.done)
		h.mu.Lock()
		delete(h.inflight, key)
		h.mu.Unlock()
	}()

	select {
	case h.sem <- struct{}{}:
		defer func() { <-h.sem }()
	case <-ctx.Done():
		job.err = ctx.Err()
		return nil, "", job.err
	}

	data, ct, err := h.http.FetchBytes(ctx, rawURL, referer)
	if err != nil && h.bridge != nil {
		data, ct, err = h.bridge.FetchImageInSession(ctx, rawURL, referer)
	}
	if err != nil {
		job.err = err
		return nil, "", err
	}
	if ct == "" {
		ct = http.DetectContentType(data)
	}
	if !strings.HasPrefix(strings.ToLower(ct), "image/") {
		job.err = http.ErrNotSupported
		return nil, "", job.err
	}

	// Downscale cover thumbnails to compact JPEG so 40-card grids stay fast & light
	if maxWidth > 0 {
		if resized, ok := resizeToJPEG(data, maxWidth); ok {
			data = resized
			ct = "image/jpeg"
		}
	}

	_ = os.WriteFile(dataPath, data, 0o600)
	_ = os.WriteFile(metaPath, []byte(ct), 0o600)
	h.putMem(key, memEntry{data: data, ct: ct})

	job.data = data
	job.ct = ct
	return data, ct, nil
}

func resizeToJPEG(raw []byte, maxWidth int) ([]byte, bool) {
	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, false
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return nil, false
	}
	dstW, dstH := w, h
	if w > maxWidth {
		dstW = maxWidth
		dstH = max(1, (h*maxWidth)/w)
	}
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, b, draw.Over, nil)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 78}); err != nil {
		return nil, false
	}
	return buf.Bytes(), true
}

func writeImage(w http.ResponseWriter, ct string, data []byte) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "public, max-age=604800, immutable")
	_, _ = w.Write(data)
}

func cacheKey(rawURL string, maxWidth int) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%d|%s", maxWidth, rawURL)))
	return hex.EncodeToString(sum[:16])
}
