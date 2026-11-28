package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/agnogad/tooner/app/internal/models"
)

type persistedState struct {
	Library  map[string]models.LibraryEntry   `json:"library"`
	Settings models.ReaderSettings            `json:"settings"`
	Cookies  map[string][]models.StoredCookie `json:"cookies"`
}

// Store provides thread-safe, atomic JSON persistence for Tooner Desktop.
type Store struct {
	mu       sync.RWMutex
	filePath string
	state    persistedState
}

// NewStore opens or creates state.json inside dir.
func NewStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{
		filePath: filepath.Join(dir, "state.json"),
		state: persistedState{
			Library:  map[string]models.LibraryEntry{},
			Settings: models.DefaultSettings(),
			Cookies:  map[string][]models.StoredCookie{},
		},
	}
	if data, err := os.ReadFile(s.filePath); err == nil && len(data) > 0 {
		var loaded persistedState
		if err := json.Unmarshal(data, &loaded); err == nil {
			if loaded.Library != nil {
				s.state.Library = loaded.Library
			}
			if loaded.Cookies != nil {
				s.state.Cookies = loaded.Cookies
			}
			if loaded.Settings.ReaderWidth > 0 {
				s.state.Settings = loaded.Settings
			}
		}
	}
	return s, nil
}

func (s *Store) persistLocked() error {
	payload, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.filePath + ".tmp"
	if err := os.WriteFile(tmp, payload, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.filePath)
}

// GetLibrary returns a sorted snapshot of all tracked series (most recently read first).
func (s *Store) GetLibrary() []models.LibraryEntry {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := make([]models.LibraryEntry, 0, len(s.state.Library))
	for _, entry := range s.state.Library {
		copied := entry
		copied.ChaptersRead = slices.Clone(entry.ChaptersRead)
		out = append(out, copied)
	}
	slices.SortFunc(out, func(a, b models.LibraryEntry) int {
		if a.LastReadAt > b.LastReadAt {
			return -1
		}
		if a.LastReadAt < b.LastReadAt {
			return 1
		}
		return strings.Compare(a.Title, b.Title)
	})
	return out
}

// UpsertSeries merges incoming chapter/series progress into the library without losing history.
func (s *Store) UpsertSeries(in models.LibraryEntry) (models.LibraryEntry, error) {
	if strings.TrimSpace(in.ID) == "" {
		return models.LibraryEntry{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UnixMilli()
	existing, exists := s.state.Library[in.ID]

	mergedChapters := slices.Clone(existing.ChaptersRead)
	for _, ch := range in.ChaptersRead {
		if ch != "" && !slices.Contains(mergedChapters, ch) {
			mergedChapters = append(mergedChapters, ch)
		}
	}
	if in.LastChapterNumber != "" && !slices.Contains(mergedChapters, in.LastChapterNumber) {
		mergedChapters = append(mergedChapters, in.LastChapterNumber)
	}

	next := existing
	next.ID = in.ID
	if in.SourceID != "" {
		next.SourceID = in.SourceID
	}
	if in.SourceName != "" {
		next.SourceName = in.SourceName
	}
	if in.Title != "" {
		next.Title = in.Title
	}
	if in.CoverURL != "" {
		next.CoverURL = in.CoverURL
	}
	if in.SeriesURL != "" {
		next.SeriesURL = in.SeriesURL
	}
	if in.Status != "" {
		next.Status = in.Status
	} else if next.Status == "" {
		next.Status = "reading"
	}
	if in.LastChapterURL != "" {
		next.LastChapterURL = in.LastChapterURL
	}
	if in.LastChapterNumber != "" {
		next.LastChapterNumber = in.LastChapterNumber
	}
	if in.LastChapterTitle != "" {
		next.LastChapterTitle = in.LastChapterTitle
	}
	next.LatestChapterNumber = pickHigherChapter(existing.LatestChapterNumber, in.LatestChapterNumber, next.LastChapterNumber)
	if in.ScrollProgress >= 0 && in.ScrollProgress <= 100 {
		next.ScrollProgress = in.ScrollProgress
	}
	next.ChaptersRead = mergedChapters
	if !exists || next.AddedAt == 0 {
		next.AddedAt = now
	}
	if in.LastReadAt > 0 {
		next.LastReadAt = in.LastReadAt
	} else {
		next.LastReadAt = now
	}

	s.state.Library[in.ID] = next
	if err := s.persistLocked(); err != nil {
		return models.LibraryEntry{}, err
	}
	copied := next
	copied.ChaptersRead = slices.Clone(next.ChaptersRead)
	return copied, nil
}

// UpdateStatus updates only the status field for a tracked series.
func (s *Store) UpdateStatus(id, status string) (models.LibraryEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	entry, ok := s.state.Library[id]
	if !ok {
		return models.LibraryEntry{}, nil
	}
	entry.Status = status
	s.state.Library[id] = entry
	if err := s.persistLocked(); err != nil {
		return models.LibraryEntry{}, err
	}
	copied := entry
	copied.ChaptersRead = slices.Clone(entry.ChaptersRead)
	return copied, nil
}

// RemoveSeries deletes a series from the library.
func (s *Store) RemoveSeries(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	delete(s.state.Library, id)
	return s.persistLocked()
}

// GetSettings returns a copy of current reader settings.
func (s *Store) GetSettings() models.ReaderSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.Settings
}

// SaveSettings replaces persisted settings with validated values.
func (s *Store) SaveSettings(next models.ReaderSettings) (models.ReaderSettings, error) {
	if next.ReaderWidth < 420 {
		next.ReaderWidth = 420
	}
	if next.ReaderWidth > 1400 {
		next.ReaderWidth = 1400
	}
	if next.Brightness < 50 || next.Brightness > 120 {
		next.Brightness = 100
	}
	if next.Warmth < 0 || next.Warmth > 40 {
		next.Warmth = 0
	}
	if next.AutoScrollSpeed < 0.5 || next.AutoScrollSpeed > 6.0 {
		next.AutoScrollSpeed = 2.0
	}
	if next.ReadingMode == "" {
		next.ReadingMode = "webtoon"
	}
	if next.Theme == "" {
		next.Theme = "obsidian"
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Settings = next
	if err := s.persistLocked(); err != nil {
		return models.ReaderSettings{}, err
	}
	return next, nil
}

// SetDomainCookies stores user-verified session cookies for a host.
func (s *Store) SetDomainCookies(host string, cookies []models.StoredCookie) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Cookies[strings.ToLower(host)] = slices.Clone(cookies)
	return s.persistLocked()
}

// GetDomainCookies returns stored cookies for a host.
func (s *Store) GetDomainCookies(host string) []models.StoredCookie {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return slices.Clone(s.state.Cookies[strings.ToLower(host)])
}

// HasDomainCookies reports whether session cookies exist for a host.
func (s *Store) HasDomainCookies(host string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.state.Cookies[strings.ToLower(host)]) > 0
}

func pickHigherChapter(candidates ...string) string {
	bestStr := ""
	bestVal := -1.0
	for _, c := range candidates {
		trimmed := strings.TrimSpace(c)
		if trimmed == "" {
			continue
		}
		v, err := strconv.ParseFloat(trimmed, 64)
		if err != nil {
			if bestStr == "" {
				bestStr = trimmed
			}
			continue
		}
		if v > bestVal {
			bestVal = v
			bestStr = trimmed
		}
	}
	return bestStr
}
