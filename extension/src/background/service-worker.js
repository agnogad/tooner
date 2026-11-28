import { ext, getRuntimeURL } from '../shared/browser-api.js';
import {
  getLibrary,
  getSettings,
  saveSettings,
  upsertSeries,
  updateSeriesStatus,
  removeSeries,
  clearLibrary,
} from '../shared/storage.js';

/**
 * Opens or focuses the Tooner Library home page tab.
 */
async function openOrFocusLibrary() {
  const libraryUrl = getRuntimeURL('src/library/library.html');
  const tabs = await ext.tabs.query({});
  const existing = tabs.find((t) => t.url && t.url.startsWith(libraryUrl));
  if (existing && existing.id !== undefined) {
    await ext.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) {
      await ext.windows.update(existing.windowId, { focused: true });
    }
    return existing;
  }
  return ext.tabs.create({ url: libraryUrl });
}

/**
 * Broadcasts a message to all open tabs (ignoring tabs without listeners).
 */
async function broadcastToTabs(message) {
  const tabs = await ext.tabs.query({});
  await Promise.allSettled(
    tabs
      .filter((t) => t.id !== undefined && t.url && /^https?:\/\//.test(t.url))
      .map((t) => ext.tabs.sendMessage(t.id, message).catch(() => null))
  );
}

/**
 * Ensures content script is running on a tab and toggles or opens the reader.
 */
async function toggleReaderOnTab(tabId, action = 'TOGGLE_READER') {
  try {
    const res = await ext.tabs.sendMessage(tabId, { type: action });
    return res;
  } catch {
    // Content script wasn't active on this tab yet; inject it dynamically
    await ext.scripting.executeScript({
      target: { tabId },
      files: ['src/content/content-bundle.js'],
    });
    return ext.tabs.sendMessage(tabId, { type: 'OPEN_READER', force: true });
  }
}

const inFlightCoverJobs = new Map();

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Fetches a remote cover image and compresses it into a compact JPEG data URL
 * so the library and popup load instantaneously offline with zero extra HTTP requests.
 */
async function fetchAndCompressCover(url) {
  if (!url || !/^https?:\/\//i.test(url)) return '';
  const resp = await fetch(url, { credentials: 'include' });
  if (!resp.ok) return '';
  const ct = resp.headers.get('content-type') || 'image/jpeg';
  if (!ct.startsWith('image/')) return '';
  const blob = await resp.blob();

  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const maxW = 220;
      const scale = Math.min(1, maxW / Math.max(1, bitmap.width));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
        bitmap.close?.();
        const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
        const outBuf = await outBlob.arrayBuffer();
        return `data:image/jpeg;base64,${arrayBufferToBase64(outBuf)}`;
      }
      bitmap.close?.();
    } catch {
      // Fall back to raw base64 data URL if OffscreenCanvas fails
    }
  }

  const rawBuf = await blob.arrayBuffer();
  return `data:${ct};base64,${arrayBufferToBase64(rawBuf)}`;
}

async function cacheCoverForSeries(seriesId, remoteUrl) {
  if (!seriesId || !remoteUrl || !/^https?:\/\//i.test(remoteUrl)) return '';
  const jobKey = `${seriesId}:${remoteUrl}`;
  if (inFlightCoverJobs.has(jobKey)) return inFlightCoverJobs.get(jobKey);

  const job = (async () => {
    try {
      const dataUrl = await fetchAndCompressCover(remoteUrl);
      if (!dataUrl) return '';
      const library = await getLibrary();
      const existing = library[seriesId];
      if (existing) {
        await upsertSeries({
          id: seriesId,
          coverUrl: dataUrl,
          coverSourceUrl: remoteUrl,
          lastReadAt: existing.lastReadAt,
        });
      }
      return dataUrl;
    } catch {
      return '';
    } finally {
      inFlightCoverJobs.delete(jobKey);
    }
  })();

  inFlightCoverJobs.set(jobKey, job);
  return job;
}

/**
 * Listen for SPA URL changes (crucial for Next.js / React / Vue sites like atsu.moe & kagane.moe).
 */
ext.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && /^https?:\/\//.test(changeInfo.url)) {
    ext.tabs.sendMessage(tabId, {
      type: 'URL_CHANGED',
      url: changeInfo.url,
    }).catch(() => null);
  }
});

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  const handle = async () => {
    switch (message.type) {
      case 'TRACK_SERIES': {
        const settings = await getSettings();
        if (!settings.autoTrack && !message.manual) {
          return { ok: true, skipped: true };
        }
        const saved = await upsertSeries(message.payload);
        if (saved?.coverUrl && /^https?:\/\//i.test(saved.coverUrl)) {
          cacheCoverForSeries(saved.id, saved.coverUrl);
        }
        return { ok: true, series: saved };
      }

      case 'UPDATE_PROGRESS': {
        const settings = await getSettings();
        if (!settings.autoTrack) return { ok: true, skipped: true };
        const saved = await upsertSeries({
          id: message.payload.id,
          scrollProgress: message.payload.scrollProgress,
          lastChapterUrl: message.payload.lastChapterUrl,
          lastChapterNumber: message.payload.lastChapterNumber,
          lastReadAt: Date.now(),
        });
        return { ok: true, series: saved };
      }

      case 'GET_LIBRARY': {
        const library = await getLibrary();
        return { ok: true, library };
      }

      case 'GET_SERIES': {
        const library = await getLibrary();
        return { ok: true, series: library[message.id] || null };
      }

      case 'UPDATE_SERIES_META': {
        const saved = await upsertSeries(message.payload);
        return { ok: true, series: saved };
      }

      case 'UPDATE_SERIES_STATUS': {
        const series = await updateSeriesStatus(message.id, message.status);
        return { ok: true, series };
      }

      case 'UPDATE_SERIES_COVER': {
        const library = await getLibrary();
        if (library[message.id]) {
          const updated = await upsertSeries({
            id: message.id,
            coverUrl: message.coverUrl,
            title: message.title || undefined,
            latestChapterNumber: message.latestChapterNumber || undefined,
            lastReadAt: library[message.id].lastReadAt,
          });
          if (updated?.coverUrl && /^https?:\/\//i.test(updated.coverUrl)) {
            cacheCoverForSeries(updated.id, updated.coverUrl);
          }
          return { ok: true, series: updated };
        }
        return { ok: true, skipped: true };
      }

      case 'PROXY_IMAGE': {
        if (!message.url || !/^https?:\/\//i.test(message.url)) {
          return { ok: false };
        }
        const dataUrl = message.seriesId
          ? await cacheCoverForSeries(message.seriesId, message.url)
          : await fetchAndCompressCover(message.url);
        return dataUrl ? { ok: true, dataUrl } : { ok: false };
      }

      case 'CACHE_LIBRARY_COVERS': {
        const library = await getLibrary();
        const pending = Object.values(library).filter(
          (item) => item?.coverUrl && /^https?:\/\//i.test(item.coverUrl)
        );
        await Promise.allSettled(
          pending.map((item) => cacheCoverForSeries(item.id, item.coverUrl))
        );
        return { ok: true, cached: pending.length };
      }

      case 'REMOVE_SERIES': {
        const removed = await removeSeries(message.id);
        return { ok: true, removed };
      }

      case 'CLEAR_LIBRARY': {
        await clearLibrary();
        return { ok: true };
      }

      case 'GET_SETTINGS': {
        const settings = await getSettings();
        return { ok: true, settings };
      }

      case 'SAVE_SETTINGS': {
        const settings = await saveSettings(message.payload || {});
        await broadcastToTabs({ type: 'SETTINGS_UPDATED', settings });
        return { ok: true, settings };
      }

      case 'OPEN_LIBRARY': {
        await openOrFocusLibrary();
        return { ok: true };
      }

      case 'TOGGLE_READER_ON_TAB': {
        const tabId = message.tabId ?? sender?.tab?.id;
        if (tabId === undefined) return { ok: false, error: 'No active tab' };
        const result = await toggleReaderOnTab(tabId, message.action || 'TOGGLE_READER');
        return { ok: true, result };
      }

      default:
        return { ok: false, error: `Unknown message type: ${message.type}` };
    }
  };

  handle()
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));

  return true; // Keep message channel open for async response
});
