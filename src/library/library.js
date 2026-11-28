import { ext, sendMessage } from '../shared/browser-api.js';
import { SERIES_STATUS } from '../shared/storage.js';

let libraryMap = {};
let settings = {};
let filterStatus = 'all';
let filterSource = 'all';
let sortBy = 'recent';
let searchQuery = '';

const gridEl = document.getElementById('library-grid');
const emptyEl = document.getElementById('empty-state');
const heroEl = document.getElementById('hero-section');
const viewTitleEl = document.getElementById('view-title');
const viewCountEl = document.getElementById('view-count');
const searchInput = document.getElementById('search-input');
const sourceFilter = document.getElementById('source-filter');
const sortSelect = document.getElementById('sort-select');

const detailModal = document.getElementById('detail-modal');
const detailBody = document.getElementById('detail-body');
const settingsModal = document.getElementById('settings-modal');
const settingsBody = document.getElementById('settings-body');

const STATUS_LABELS = {
  all: 'All Series',
  updates: 'Unread Updates',
  reading: 'Reading',
  completed: 'Completed',
  plan_to_read: 'Plan to Read',
  paused: 'Paused',
  dropped: 'Dropped',
};

function formatChapterProgress(item) {
  const cur = item.lastChapterNumber ? String(item.lastChapterNumber) : '';
  const max = item.latestChapterNumber ? String(item.latestChapterNumber) : '';
  if (cur && max) return `Ch. ${cur}/${max}`;
  if (cur) return `Ch. ${cur}`;
  if (max) return `${max} chs`;
  return 'Tracked';
}

function getUnreadDiff(item) {
  const cur = parseFloat(item.lastChapterNumber || '');
  const max = parseFloat(item.latestChapterNumber || '');
  if (Number.isNaN(cur) || Number.isNaN(max) || max <= cur) return 0;
  return Math.round((max - cur) * 10) / 10;
}

function getSeriesBarPercent(item) {
  const cur = parseFloat(item.lastChapterNumber || '');
  const max = parseFloat(item.latestChapterNumber || '');
  if (!Number.isNaN(cur) && !Number.isNaN(max) && max > 0 && cur <= max) {
    if (cur === max) return item.scrollProgress || 100;
    return Math.min(100, Math.max(4, Math.round((cur / max) * 100)));
  }
  return item.scrollProgress || 0;
}

function formatRelative(ts) {
  if (!ts) return 'Never';
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

async function loadData() {
  const [libRes, setRes] = await Promise.all([
    sendMessage({ type: 'GET_LIBRARY' }),
    sendMessage({ type: 'GET_SETTINGS' }),
  ]);
  libraryMap = libRes?.ok && libRes.library ? libRes.library : {};
  settings = setRes?.ok && setRes.settings ? setRes.settings : {};
  render();

  // Warm local cache once for any legacy entries that still store a remote http(s) URL
  const hasUncached = Object.values(libraryMap).some(
    (item) => item?.coverUrl && /^https?:\/\//i.test(item.coverUrl)
  );
  if (hasUncached) {
    sendMessage({ type: 'CACHE_LIBRARY_COVERS' });
  }
}

function updateCounts(allItems) {
  const counts = { all: allItems.length, updates: 0, reading: 0, completed: 0, plan_to_read: 0, paused: 0 };
  let totalChapsRead = 0;
  for (const item of allItems) {
    if (counts[item.status] !== undefined) counts[item.status]++;
    if (getUnreadDiff(item) > 0) counts.updates++;
    totalChapsRead += Array.isArray(item.chaptersRead) ? item.chaptersRead.length : 0;
  }
  for (const [k, v] of Object.entries(counts)) {
    const el = document.getElementById(`count-${k}`);
    if (el) el.textContent = String(v);
  }
  const statSeries = document.getElementById('stat-series');
  const statChapters = document.getElementById('stat-chapters');
  const statUpdates = document.getElementById('stat-updates');
  if (statSeries) statSeries.textContent = String(allItems.length);
  if (statChapters) statChapters.textContent = String(totalChapsRead);
  if (statUpdates) statUpdates.textContent = String(counts.updates);
}

function createCoverElement(item, imgClass, fallbackClass = imgClass) {
  if (!item.coverUrl) {
    return Object.assign(document.createElement('div'), {
      className: fallbackClass,
      textContent: (item.title || 'T').charAt(0).toUpperCase(),
    });
  }
  const img = document.createElement('img');
  img.className = imgClass;
  img.src = item.coverUrl;
  img.alt = item.title || '';
  img.loading = 'lazy';
  img.addEventListener('error', async () => {
    if (!img.dataset.proxied && /^https?:\/\//i.test(item.coverUrl)) {
      img.dataset.proxied = '1';
      const res = await sendMessage({ type: 'PROXY_IMAGE', url: item.coverUrl, seriesId: item.id });
      if (res?.ok && res.dataUrl) {
        img.src = res.dataUrl;
        return;
      }
    }
    const fb = Object.assign(document.createElement('div'), {
      className: fallbackClass,
      textContent: (item.title || 'T').charAt(0).toUpperCase(),
    });
    img.replaceWith(fb);
  });
  return img;
}

function renderHero(allItems) {
  const showHero = filterStatus === 'all' && filterSource === 'all' && !searchQuery && allItems.length > 0;
  if (!showHero) {
    heroEl.hidden = true;
    return;
  }

  const latest = [...allItems].sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))[0];
  if (!latest) {
    heroEl.hidden = true;
    return;
  }

  heroEl.hidden = false;
  heroEl.innerHTML = '';

  const cover = createCoverElement(latest, 'l-hero-cover');

  const info = document.createElement('div');
  info.className = 'l-hero-info';

  const label = document.createElement('div');
  label.className = 'l-hero-label';
  label.textContent = 'Continue Reading';

  const title = document.createElement('div');
  title.className = 'l-hero-title';
  title.textContent = latest.title;

  const chText = formatChapterProgress(latest);
  const meta = document.createElement('div');
  meta.className = 'l-hero-meta';
  meta.textContent = `${chText} · ${latest.scrollProgress || 0}% · ${latest.sourceName} · ${formatRelative(latest.lastReadAt)}`;

  const prog = document.createElement('div');
  prog.className = 'l-hero-progress';
  const bar = document.createElement('div');
  bar.className = 'l-hero-progress-bar';
  bar.style.width = `${getSeriesBarPercent(latest)}%`;
  prog.appendChild(bar);

  info.append(label, title, meta, prog);

  const cta = document.createElement('a');
  cta.className = 'l-btn l-btn-primary';
  cta.href = latest.lastChapterUrl || latest.seriesUrl || '#';
  cta.target = '_blank';
  cta.rel = 'noopener';
  cta.textContent = latest.lastChapterNumber ? `Resume ${chText}` : 'Resume Reading';

  heroEl.append(cover, info, cta);
}

function render() {
  const allItems = Object.values(libraryMap);
  updateCounts(allItems);
  renderHero(allItems);

  let filtered = allItems.filter((item) => {
    if (filterStatus === 'updates') {
      if (getUnreadDiff(item) <= 0) return false;
    } else if (filterStatus !== 'all' && item.status !== filterStatus) {
      return false;
    }
    if (filterSource === 'other') {
      if (['MangaFire', 'Atsumaru', 'Kagane', 'WebtoonClub', 'ManhwaTop', 'BaeToon'].includes(item.sourceName)) return false;
    } else if (filterSource !== 'all' && item.sourceName !== filterSource) {
      return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!(item.title || '').toLowerCase().includes(q) && !(item.sourceName || '').toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '');
    if (sortBy === 'chapters') return (b.chaptersRead?.length || 0) - (a.chaptersRead?.length || 0);
    return (b.lastReadAt || 0) - (a.lastReadAt || 0);
  });

  viewTitleEl.textContent = STATUS_LABELS[filterStatus] || 'Library';
  viewCountEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'title' : 'titles'}`;

  gridEl.innerHTML = '';
  if (filtered.length === 0) {
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  for (const item of filtered) {
    const card = document.createElement('article');
    card.className = 'l-card';
    card.addEventListener('click', () => openDetail(item.id));

    const coverWrap = document.createElement('div');
    coverWrap.className = 'l-card-cover-wrap';
    coverWrap.appendChild(createCoverElement(item, 'l-card-cover', 'l-card-fallback'));

    const srcBadge = document.createElement('span');
    srcBadge.className = 'l-card-source';
    srcBadge.textContent = item.sourceName || 'Web';
    coverWrap.appendChild(srcBadge);

    const unread = getUnreadDiff(item);
    if (unread > 0) {
      const unreadBadge = document.createElement('span');
      unreadBadge.className = 'l-card-unread';
      unreadBadge.textContent = `+${unread}`;
      coverWrap.appendChild(unreadBadge);
    }

    const prog = document.createElement('div');
    prog.className = 'l-card-progress';
    const fill = document.createElement('div');
    fill.className = 'l-card-progress-fill';
    fill.style.width = `${getSeriesBarPercent(item)}%`;
    prog.appendChild(fill);
    coverWrap.appendChild(prog);

    const meta = document.createElement('div');
    meta.className = 'l-card-meta';

    const title = document.createElement('div');
    title.className = 'l-card-title';
    title.textContent = item.title || 'Untitled';

    const ch = formatChapterProgress(item);
    const sub = document.createElement('div');
    sub.className = 'l-card-sub';
    sub.textContent = `${ch} · ${formatRelative(item.lastReadAt)}`;

    meta.append(title, sub);
    card.append(coverWrap, meta);
    gridEl.appendChild(card);
  }
}

function openDetail(id) {
  const item = libraryMap[id];
  if (!item) return;

  detailBody.innerHTML = '';

  const top = document.createElement('div');
  top.className = 'l-detail-top';

  const cover = createCoverElement(item, 'l-detail-cover');

  const info = document.createElement('div');
  info.className = 'l-detail-info';

  const title = document.createElement('div');
  title.className = 'l-detail-title';
  title.textContent = item.title;

  const meta = document.createElement('div');
  meta.style.cssText = 'font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;';
  meta.textContent = `${item.sourceName} · ${formatChapterProgress(item)} · ${item.scrollProgress || 0}% · ${formatRelative(item.lastReadAt)}`;

  const statusRow = document.createElement('div');
  statusRow.style.cssText = 'display:flex;align-items:center;gap:8px;';
  const statusSelect = document.createElement('select');
  statusSelect.className = 'l-select';
  statusSelect.style.height = '32px';
  for (const [val, label] of Object.entries({
    [SERIES_STATUS.READING]: 'Reading',
    [SERIES_STATUS.COMPLETED]: 'Completed',
    [SERIES_STATUS.PLAN_TO_READ]: 'Plan to Read',
    [SERIES_STATUS.PAUSED]: 'Paused',
    [SERIES_STATUS.DROPPED]: 'Dropped',
  })) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    if (item.status === val) opt.selected = true;
    statusSelect.appendChild(opt);
  }
  statusSelect.addEventListener('change', async () => {
    await sendMessage({ type: 'UPDATE_SERIES_STATUS', id: item.id, status: statusSelect.value });
    libraryMap[item.id].status = statusSelect.value;
    render();
  });
  statusRow.appendChild(statusSelect);

  const actions = document.createElement('div');
  actions.className = 'l-detail-actions';

  const resumeBtn = document.createElement('a');
  resumeBtn.className = 'l-btn l-btn-primary';
  resumeBtn.href = item.lastChapterUrl || item.seriesUrl || '#';
  resumeBtn.target = '_blank';
  resumeBtn.rel = 'noopener';
  resumeBtn.textContent = item.lastChapterNumber ? `Resume Ch. ${item.lastChapterNumber}` : 'Open Chapter';

  const seriesBtn = document.createElement('a');
  seriesBtn.className = 'l-btn';
  seriesBtn.href = item.seriesUrl || item.lastChapterUrl || '#';
  seriesBtn.target = '_blank';
  seriesBtn.rel = 'noopener';
  seriesBtn.textContent = 'Series Page';

  const removeBtn = document.createElement('button');
  removeBtn.className = 'l-btn l-btn-danger';
  removeBtn.textContent = 'Remove';
  removeBtn.addEventListener('click', async () => {
    await sendMessage({ type: 'REMOVE_SERIES', id: item.id });
    delete libraryMap[item.id];
    detailModal.hidden = true;
    render();
  });

  actions.append(resumeBtn, seriesBtn, removeBtn);
  info.append(title, meta, statusRow, actions);
  top.append(cover, info);
  detailBody.appendChild(top);

  // Editable chapter progress & notes
  const editGrid = document.createElement('div');
  editGrid.className = 'l-detail-edit-grid';

  const curWrap = document.createElement('div');
  curWrap.className = 'l-detail-field';
  curWrap.innerHTML = `<label>Current Chapter</label>`;
  const curInput = document.createElement('input');
  curInput.className = 'l-input';
  curInput.value = item.lastChapterNumber || '';
  curInput.placeholder = 'e.g. 3';
  curWrap.appendChild(curInput);

  const maxWrap = document.createElement('div');
  maxWrap.className = 'l-detail-field';
  maxWrap.innerHTML = `<label>Latest / Total Chapter</label>`;
  const maxInput = document.createElement('input');
  maxInput.className = 'l-input';
  maxInput.value = item.latestChapterNumber || '';
  maxInput.placeholder = 'e.g. 129';
  maxWrap.appendChild(maxInput);

  editGrid.append(curWrap, maxWrap);
  detailBody.appendChild(editGrid);

  const notesWrap = document.createElement('div');
  notesWrap.className = 'l-detail-field';
  notesWrap.style.marginBottom = '14px';
  notesWrap.innerHTML = `<label>Notes</label>`;
  const notesInput = document.createElement('textarea');
  notesInput.className = 'l-textarea';
  notesInput.rows = 2;
  notesInput.placeholder = 'Personal notes or bookmark reminder…';
  notesInput.value = item.notes || '';
  notesWrap.appendChild(notesInput);
  detailBody.appendChild(notesWrap);

  const saveMetaBtn = document.createElement('button');
  saveMetaBtn.className = 'l-btn';
  saveMetaBtn.style.marginBottom = '14px';
  saveMetaBtn.textContent = 'Save Changes';
  saveMetaBtn.addEventListener('click', async () => {
    const payload = {
      id: item.id,
      lastChapterNumber: curInput.value.trim(),
      latestChapterNumber: maxInput.value.trim(),
      notes: notesInput.value.trim(),
      lastReadAt: item.lastReadAt,
    };
    const res = await sendMessage({ type: 'UPDATE_SERIES_META', payload });
    if (res?.ok && res.series) {
      libraryMap[item.id] = res.series;
      saveMetaBtn.textContent = 'Saved';
      render();
      setTimeout(() => { saveMetaBtn.textContent = 'Save Changes'; }, 1400);
    }
  });
  detailBody.appendChild(saveMetaBtn);

  const chaps = Array.isArray(item.chaptersRead) ? item.chaptersRead : [];
  if (chaps.length > 0) {
    const chapHead = document.createElement('div');
    chapHead.style.cssText = 'font-size:12px;font-weight:600;color:var(--muted);';
    chapHead.textContent = `Tracked Chapters (${chaps.length})`;
    const list = document.createElement('div');
    list.className = 'l-chapters-list';
    for (const c of [...chaps].sort((a, b) => Number(b) - Number(a))) {
      const chip = document.createElement('span');
      chip.className = 'l-chap-chip';
      chip.textContent = `Ch. ${c}`;
      list.appendChild(chip);
    }
    detailBody.append(chapHead, list);
  }

  detailModal.hidden = false;
}

function openSettings() {
  settingsBody.innerHTML = '';

  const rows = [
    {
      label: 'Default Reader Width (px)',
      el: (() => {
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.min = '420';
        inp.max = '1400';
        inp.step = '20';
        inp.className = 'l-select';
        inp.style.width = '100px';
        inp.value = String(settings.readerWidth || 820);
        inp.addEventListener('change', () => {
          const val = Math.max(420, Math.min(1400, parseInt(inp.value, 10) || 820));
          sendMessage({ type: 'SAVE_SETTINGS', payload: { readerWidth: val, readerWidthUnit: 'px' } });
        });
        return inp;
      })(),
    },
    {
      label: 'Default Auto-Scroll Speed',
      el: (() => {
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.min = '0.5';
        inp.max = '6.0';
        inp.step = '0.25';
        inp.className = 'l-select';
        inp.style.width = '100px';
        inp.value = String(settings.autoScrollSpeed || 2.0);
        inp.addEventListener('change', () => {
          const val = Math.max(0.5, Math.min(6, parseFloat(inp.value) || 2));
          sendMessage({ type: 'SAVE_SETTINGS', payload: { autoScrollSpeed: val } });
        });
        return inp;
      })(),
    },
    {
      label: 'Default Theme',
      el: (() => {
        const sel = document.createElement('select');
        sel.className = 'l-select';
        for (const [v, l] of [['obsidian', 'Obsidian Dark'], ['slate', 'Studio Slate'], ['paper', 'Warm Paper']]) {
          const o = document.createElement('option');
          o.value = v;
          o.textContent = l;
          if (settings.theme === v) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener('change', () => {
          sendMessage({ type: 'SAVE_SETTINGS', payload: { theme: sel.value } });
        });
        return sel;
      })(),
    },
    {
      label: 'Auto-Open Reader on Chapters',
      el: (() => {
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = Boolean(settings.autoLaunchReader);
        chk.addEventListener('change', () => {
          sendMessage({ type: 'SAVE_SETTINGS', payload: { autoLaunchReader: chk.checked } });
        });
        return chk;
      })(),
    },
    {
      label: 'Auto-Track Reading History',
      el: (() => {
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = Boolean(settings.autoTrack);
        chk.addEventListener('change', () => {
          sendMessage({ type: 'SAVE_SETTINGS', payload: { autoTrack: chk.checked } });
        });
        return chk;
      })(),
    },
  ];

  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'l-setting-row';
    const lbl = document.createElement('span');
    lbl.textContent = r.label;
    row.append(lbl, r.el);
    settingsBody.appendChild(row);
  }

  const clearRow = document.createElement('div');
  clearRow.className = 'l-setting-row';
  clearRow.style.cssText = 'padding-top:12px;border-top:1px solid var(--border);margin-top:4px;';
  const clearLbl = document.createElement('span');
  clearLbl.textContent = 'Reset Tracked Library';
  const clearBtn = document.createElement('button');
  clearBtn.className = 'l-btn l-btn-danger';
  clearBtn.textContent = 'Clear All';
  clearBtn.addEventListener('click', async () => {
    if (!confirm('Clear all tracked series from your Tooner Library?')) return;
    await sendMessage({ type: 'CLEAR_LIBRARY' });
    libraryMap = {};
    settingsModal.hidden = true;
    render();
  });
  clearRow.append(clearLbl, clearBtn);
  settingsBody.appendChild(clearRow);

  settingsModal.hidden = false;
}

/* Events */
document.querySelectorAll('.l-nav-item[data-status]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.l-nav-item').forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    filterStatus = btn.dataset.status;
    render();
  });
});

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value.trim();
  render();
});

sourceFilter.addEventListener('change', () => {
  filterSource = sourceFilter.value;
  render();
});

sortSelect.addEventListener('change', () => {
  sortBy = sortSelect.value;
  render();
});

document.getElementById('detail-close').addEventListener('click', () => { detailModal.hidden = true; });
detailModal.addEventListener('click', (e) => { if (e.target === detailModal) detailModal.hidden = true; });

document.getElementById('open-settings-btn').addEventListener('click', openSettings);
document.getElementById('settings-close').addEventListener('click', () => { settingsModal.hidden = true; });
settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) settingsModal.hidden = true; });

document.getElementById('export-btn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(libraryMap, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tooner-library-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

const importFile = document.getElementById('import-file');
document.getElementById('import-btn').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (parsed && typeof parsed === 'object') {
      for (const entry of Object.values(parsed)) {
        if (entry && entry.id) {
          await sendMessage({ type: 'TRACK_SERIES', manual: true, payload: entry });
        }
      }
      await loadData();
    }
  } catch {
    alert('Invalid Tooner library JSON file.');
  }
  importFile.value = '';
});

// Keyboard shortcuts: '/' focuses search, 'Esc' closes modals
window.addEventListener('keydown', (e) => {
  if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
    e.preventDefault();
    searchInput.focus();
  } else if (e.key === 'Escape') {
    detailModal.hidden = true;
    settingsModal.hidden = true;
  }
});

// Refresh library automatically when storage changes in another tab
ext.storage.onChanged.addListener((changes) => {
  if (changes.tooner_library_v1) {
    libraryMap = changes.tooner_library_v1.newValue || {};
    render();
  }
});

loadData();
