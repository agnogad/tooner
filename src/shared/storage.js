import { ext } from './browser-api.js';

export const STORAGE_KEYS = {
  LIBRARY: 'tooner_library_v1',
  SETTINGS: 'tooner_settings_v1',
};

export const DEFAULT_SETTINGS = {
  autoLaunchReader: true,
  autoTrack: true,
  readerWidth: 820,          // px (400 - 1400 or '100%')
  readerWidthUnit: 'px',     // 'px' | '%'
  readerWidthPercent: 65,    // used when unit === '%'
  readingMode: 'webtoon',    // 'webtoon' (0px gap) | 'spaced' (16px gap) | 'single'
  autoScrollEnabled: false,
  autoScrollSpeed: 2.0,      // 0.5x to 6.0x (maps to px/frame)
  autoNextChapter: false,    // auto-advance when auto-scroll reaches end
  pageGap: 0,                // px gap in spaced mode / custom gap
  theme: 'obsidian',         // 'obsidian' | 'slate' | 'paper'
  brightness: 100,           // 50 - 120 (%)
  warmth: 0,                 // 0 - 40 (% sepia/warm overlay)
  hudAutoHide: true,
  disabledHosts: [],         // hosts where auto-reader is disabled
  enabledHosts: [],          // custom hosts explicitly enabled by user
};

export const SERIES_STATUS = {
  READING: 'reading',
  COMPLETED: 'completed',
  PLAN_TO_READ: 'plan_to_read',
  PAUSED: 'paused',
  DROPPED: 'dropped',
};

export async function getSettings() {
  const data = await ext.storage.local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await ext.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function getLibrary() {
  const data = await ext.storage.local.get(STORAGE_KEYS.LIBRARY);
  const raw = data[STORAGE_KEYS.LIBRARY];
  return raw && typeof raw === 'object' ? raw : {};
}

export async function saveLibrary(libraryMap) {
  await ext.storage.local.set({ [STORAGE_KEYS.LIBRARY]: libraryMap });
  return libraryMap;
}

/**
 * Upserts a tracked series entry into the library.
 * Preserves existing chaptersRead & user-chosen status unless explicitly overridden.
 */
export async function upsertSeries(entry) {
  if (!entry || !entry.id) return null;
  const library = await getLibrary();
  const existing = library[entry.id] || {};
  const now = Date.now();

  const existingChapters = Array.isArray(existing.chaptersRead) ? existing.chaptersRead : [];
  const incomingChapters = Array.isArray(entry.chaptersRead) ? entry.chaptersRead : [];
  const mergedChapters = Array.from(new Set([...existingChapters, ...incomingChapters]));

  if (entry.lastChapterNumber !== undefined && entry.lastChapterNumber !== null && entry.lastChapterNumber !== '') {
    const chKey = String(entry.lastChapterNumber);
    if (!mergedChapters.includes(chKey)) {
      mergedChapters.push(chKey);
    }
  }

  const existingCover = existing.coverUrl && !/(logo|favicon|icon|avatar|brand|default[-_]?og|placeholder)/i.test(existing.coverUrl) && !existing.coverUrl.startsWith('data:image/svg')
    ? existing.coverUrl
    : '';

  // Keep already-cached data: thumbnail if incoming URL matches the same source URL
  let resolvedCover = entry.coverUrl || existingCover || '';
  if (
    entry.coverUrl &&
    /^https?:\/\//i.test(entry.coverUrl) &&
    existingCover.startsWith('data:image/') &&
    existing.coverSourceUrl === entry.coverUrl
  ) {
    resolvedCover = existingCover;
  }

  const coverSourceUrl = entry.coverSourceUrl
    || (entry.coverUrl && /^https?:\/\//i.test(entry.coverUrl) ? entry.coverUrl : existing.coverSourceUrl)
    || '';

  const existingLatest = existing.latestChapterNumber ?? '';
  const incomingLatest = entry.latestChapterNumber ?? '';
  let resolvedLatest = existingLatest;
  if (incomingLatest !== '' && incomingLatest !== null) {
    const inNum = parseFloat(incomingLatest);
    const exNum = parseFloat(existingLatest);
    const curNum = parseFloat(entry.lastChapterNumber ?? existing.lastChapterNumber ?? '');
    if (existingLatest === '' || Number.isNaN(exNum) || (!Number.isNaN(inNum) && inNum >= exNum)) {
      resolvedLatest = String(incomingLatest);
    }
    if (!Number.isNaN(curNum) && (resolvedLatest === '' || curNum > parseFloat(resolvedLatest))) {
      resolvedLatest = String(curNum);
    }
  } else if (entry.lastChapterNumber !== undefined && entry.lastChapterNumber !== '') {
    const curNum = parseFloat(entry.lastChapterNumber);
    const exNum = parseFloat(existingLatest);
    if (!Number.isNaN(curNum) && !Number.isNaN(exNum) && curNum > exNum) {
      resolvedLatest = String(entry.lastChapterNumber);
    }
  }

  const updated = {
    id: entry.id,
    title: entry.title || existing.title || 'Untitled Series',
    coverUrl: resolvedCover,
    coverSourceUrl,
    sourceName: entry.sourceName || existing.sourceName || 'Web',
    sourceHost: entry.sourceHost || existing.sourceHost || '',
    seriesUrl: entry.seriesUrl || existing.seriesUrl || entry.lastChapterUrl || '',
    lastChapterUrl: entry.lastChapterUrl || existing.lastChapterUrl || '',
    lastChapterNumber: entry.lastChapterNumber ?? existing.lastChapterNumber ?? '',
    lastChapterTitle: entry.lastChapterTitle || existing.lastChapterTitle || '',
    latestChapterNumber: resolvedLatest,
    latestChapterUrl: entry.latestChapterUrl || existing.latestChapterUrl || '',
    scrollProgress: typeof entry.scrollProgress === 'number'
      ? Math.max(0, Math.min(100, Math.round(entry.scrollProgress)))
      : (existing.scrollProgress ?? 0),
    chaptersRead: mergedChapters,
    totalChapters: entry.totalChapters || existing.totalChapters || null,
    notes: entry.notes !== undefined ? entry.notes : (existing.notes || ''),
    status: entry.status || existing.status || SERIES_STATUS.READING,
    addedAt: existing.addedAt || now,
    lastReadAt: entry.lastReadAt || now,
  };

  library[entry.id] = updated;
  await saveLibrary(library);
  return updated;
}

export async function updateSeriesStatus(id, status) {
  const library = await getLibrary();
  if (!library[id]) return null;
  library[id] = { ...library[id], status };
  await saveLibrary(library);
  return library[id];
}

export async function removeSeries(id) {
  const library = await getLibrary();
  if (!library[id]) return false;
  delete library[id];
  await saveLibrary(library);
  return true;
}

export async function clearLibrary() {
  await saveLibrary({});
}
