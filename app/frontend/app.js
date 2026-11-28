const rpc = (method, ...args) => {
  if (!window.mygo || typeof window.mygo.call !== 'function') {
    return Promise.reject(new Error('MyGo IPC bridge unavailable'));
  }
  return window.mygo.call(`ToonerAPI.${method}`, ...args);
};

const ICON_PLAY = '<polygon points="7 4 20 12 7 20 7 4"/>';
const ICON_PAUSE = '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>';
const ICON_CHECK = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
const ICON_CHEVRON = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

const state = {
  view: 'discover',
  imgBase: '',
  sources: [],
  activeSourceId: 'baetoon',
  searchQuery: '',
  discoverResult: null,
  library: [],
  libraryFilter: 'all',
  settings: {
    readerWidth: 840,
    readerWidthFull: false,
    readingMode: 'webtoon',
    theme: 'obsidian',
    brightness: 100,
    warmth: 0,
    pageGap: 16,
    autoScrollSpeed: 2.0,
    autoNextChapter: false,
    hudAutoHide: true,
  },
  activeDetail: null,
  reader: {
    open: false,
    detail: null,
    chapters: [],
    chapterIndex: -1,
    pages: [],
    referer: '',
    singlePageIdx: 0,
    autoScrolling: false,
    rafId: 0,
    hudTimer: 0,
    lastHudBump: 0,
    drawerOpen: false,
    loadToken: 0,
    loadedCount: 0,
    observer: null,
  },
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function proxyImg(rawUrl, referer = '', maxWidth = 0) {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('toonerimg://') || rawUrl.startsWith('http://127.0.0.1:')) return rawUrl;
  const params = new URLSearchParams({ url: rawUrl });
  if (referer) params.set('ref', referer);
  if (maxWidth > 0) params.set('w', String(maxWidth));
  if (state.imgBase) {
    return `${state.imgBase}/img?${params.toString()}`;
  }
  return `toonerimg://localhost/proxy?${params.toString()}`;
}

function renderCoverImg(rawUrl, referer, width, title, cls = '') {
  const letter = esc((title || '?').trim().charAt(0).toUpperCase() || '?');
  if (!rawUrl) {
    return `<div class="${cls ? `${cls} ` : ''}cover-fallback" aria-hidden="true">${letter}</div>`;
  }
  const h = Math.round(width * 1.5);
  return `<img ${cls ? `class="${cls}" ` : ''}src="${esc(proxyImg(rawUrl, referer, width))}" alt="${esc(title)}" width="${width}" height="${h}" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;${cls ? `${cls} ` : ''}cover-fallback&quot;>${letter}</div>'" />`;
}

function toast(msg) {
  const host = $('#toast-host');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function getSource(id) {
  return state.sources.find((s) => s.id === id) || state.sources[0];
}

function unreadCountFor(entry) {
  const cur = parseFloat(entry.lastChapterNumber);
  const lat = parseFloat(entry.latestChapterNumber);
  if (Number.isNaN(cur) || Number.isNaN(lat) || lat <= cur) return 0;
  return Math.max(1, Math.round(lat - cur));
}

function formatFolio(entry) {
  const cur = entry.lastChapterNumber || '—';
  const lat = entry.latestChapterNumber;
  if (lat && lat !== cur) return `Ch. ${cur} / ${lat}`;
  return `Ch. ${cur}`;
}

function formatStatusLabel(status) {
  const map = {
    reading: 'Reading',
    completed: 'Completed',
    plan_to_read: 'Plan to read',
    paused: 'Paused',
    dropped: 'Dropped',
  };
  return map[status] || 'Reading';
}

/* -------------------------------------------------------------------------- */
/*  Initialization & Navigation                                               */
/* -------------------------------------------------------------------------- */

async function bootstrap() {
  try {
    const [imgBase, sources, library, settings] = await Promise.all([
      rpc('GetImageServerURL'),
      rpc('GetSources'),
      rpc('GetLibrary'),
      rpc('GetSettings'),
    ]);
    state.imgBase = imgBase || '';
    state.sources = sources || [];
    state.library = library || [];
    if (settings && settings.readerWidth) state.settings = settings;
    renderSidebarSources();
    renderSourceDropdown();
    renderLibrary();
    renderSourcesView();
    renderSettingsPanel($('#settings-panel'));
    await loadDiscover(false);
  } catch (err) {
    toast(`Startup failed: ${err.message || err}`);
  }
}

function switchView(viewName) {
  state.view = viewName;
  $$('.nav-item').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.view === viewName));
  $$('.view').forEach((sec) => sec.classList.toggle('is-active', sec.id === `view-${viewName}`));
  if (viewName === 'library') refreshLibrary();
  if (viewName === 'sources') renderSourcesView();
  if (viewName === 'settings') renderSettingsPanel($('#settings-panel'));
}

function renderSidebarSources() {
  $('#nav-src-count').textContent = String(state.sources.length);
  const directCount = state.sources.filter((s) => s.mode === 'direct').length;
  const sessionCount = state.sources.filter((s) => s.mode !== 'direct' && s.hasSession).length;
  const footer = $('#sidebar-footer-meta');
  if (footer) {
    footer.textContent = `${directCount} direct · ${sessionCount} synced`;
  }

  const host = $('#sidebar-source-chips');
  host.innerHTML = state.sources
    .map((s) => {
      const active = s.id === state.activeSourceId;
      const ready = s.mode === 'direct' || s.hasSession;
      return `
        <button class="source-row ${active ? 'is-active' : ''} ${ready ? 'is-live' : ''}" data-source="${esc(s.id)}">
          <span class="source-dot-box"><span class="source-dot"></span></span>
          <span class="source-row-name">${esc(s.name)}</span>
          <span class="source-row-tag">${s.mode === 'direct' ? 'direct' : s.hasSession ? 'synced' : 'web'}</span>
        </button>`;
    })
    .join('');

  host.querySelectorAll('.source-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeSourceId = btn.dataset.source;
      state.searchQuery = '';
      $('#search-input').value = '';
      renderSidebarSources();
      renderSourceDropdown();
      switchView('discover');
      loadDiscover(false);
    });
  });
}

function renderSourceDropdown() {
  const sel = $('#active-source-select');
  sel.innerHTML = state.sources
    .map((s) => `<option value="${esc(s.id)}" ${s.id === state.activeSourceId ? 'selected' : ''}>${esc(s.name)}</option>`)
    .join('');
}

/* -------------------------------------------------------------------------- */
/*  Discover & Search                                                         */
/* -------------------------------------------------------------------------- */

function renderDiscoverSkeleton() {
  $('#discover-banner').innerHTML = '';
  $('#discover-grid').innerHTML = Array.from({ length: 12 })
    .map(() => `<div class="skeleton-card"></div>`)
    .join('');
}

async function loadDiscover(isSearch) {
  const src = getSource(state.activeSourceId);
  if (!src) return;
  $('#discover-heading').textContent = isSearch && state.searchQuery
    ? `Results for “${state.searchQuery}”`
    : src.name;
  $('#discover-subtitle').textContent = isSearch && state.searchQuery
    ? `Searching ${src.name}`
    : src.baseUrl.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  renderDiscoverSkeleton();

  try {
    const res = isSearch && state.searchQuery
      ? await rpc('Search', src.id, state.searchQuery)
      : await rpc('Browse', src.id);
    state.discoverResult = res;
    renderDiscoverResult(res, src);
  } catch (err) {
    $('#discover-grid').innerHTML = `<div class="empty-state">Could not load ${esc(src.name)}: ${esc(err.message || err)}</div>`;
  }
}

function renderDiscoverResult(res, src) {
  const banner = $('#discover-banner');
  const grid = $('#discover-grid');

  if (res.challengeRequired) {
    const targetUrl = res.challengeUrl || src.baseUrl;
    banner.innerHTML = `
      <div class="challenge-card">
        <div>
          <h3>Session verification needed for ${esc(src.name)}</h3>
          <p>${esc(res.message || 'Open this source in a browser window to finish verification, then sync the session to load its catalog here.')}</p>
        </div>
        <div class="challenge-actions">
          <button class="btn-primary" id="challenge-open-btn">Open site window</button>
          <button class="btn-secondary" id="challenge-sync-btn">Sync session</button>
        </div>
      </div>`;
    $('#challenge-open-btn').addEventListener('click', () => openInteractiveWindow(src.id, targetUrl, src.name));
    $('#challenge-sync-btn').addEventListener('click', () => syncAndRetry(src.id, targetUrl));
  } else {
    banner.innerHTML = '';
  }

  const items = res.items || [];
  if (items.length === 0) {
    grid.innerHTML = res.challengeRequired
      ? ''
      : `<div class="empty-state">No titles found on ${esc(src.name)}</div>`;
    return;
  }

  grid.innerHTML = items
    .map(
      (item) => `
      <article class="series-card" data-source="${esc(item.sourceId)}" data-url="${esc(item.seriesUrl)}">
        <div class="cover-wrap">
          ${renderCoverImg(item.coverUrl, src.baseUrl, 260, item.title)}
          <span class="card-source-tag">${esc(item.sourceName)}</span>
        </div>
        <div class="card-title">${esc(item.title)}</div>
        <div class="card-folio">${esc(item.latestChapter ? `Ch. ${item.latestChapter}` : item.sourceName)}</div>
      </article>`
    )
    .join('');

  grid.querySelectorAll('.series-card').forEach((card) => {
    card.addEventListener('click', () => openSeriesDetail(card.dataset.source, card.dataset.url));
  });
}

async function openInteractiveWindow(sourceId, url, name) {
  try {
    await rpc('OpenSiteWindow', sourceId, url, `Tooner — ${name}`);
    toast(`Opened ${name} — complete verification, then press Sync session`);
  } catch (err) {
    toast(`Could not open window: ${err.message || err}`);
  }
}

async function syncAndRetry(sourceId, url, reloadDiscover = true) {
  try {
    const res = await rpc('SyncSessionCookies', sourceId, url);
    state.sources = (await rpc('GetSources')) || state.sources;
    renderSidebarSources();
    renderSourcesView();
    toast((res?.message || (res?.verified ? 'Session connected' : 'Verification not finished yet')).replace(/[.!]+$/, ''));
    if (res?.verified && reloadDiscover) {
      state.activeSourceId = sourceId;
      renderSidebarSources();
      renderSourceDropdown();
      switchView('discover');
      await loadDiscover(Boolean(state.searchQuery));
    }
    return Boolean(res?.verified);
  } catch (err) {
    toast(`Sync failed: ${err.message || err}`);
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Library View                                                              */
/* -------------------------------------------------------------------------- */

async function refreshLibrary() {
  state.library = (await rpc('GetLibrary')) || [];
  renderLibrary();
}

function renderLibrary() {
  $('#nav-lib-count').textContent = String(state.library.length);
  const totalChapters = state.library.reduce((acc, e) => acc + (e.chaptersRead?.length || 0), 0);
  const behindCount = state.library.filter((e) => unreadCountFor(e) > 0).length;

  $('#library-kpis').innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Tracked series</div>
      <div class="stat-value">${state.library.length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Chapters read</div>
      <div class="stat-value">${totalChapters}</div>
    </div>
    <div class="stat-card ${behindCount > 0 ? 'has-unread' : ''}">
      <div class="stat-label">Unread updates</div>
      <div class="stat-value">${behindCount}</div>
    </div>`;

  const latest = state.library[0];
  const spot = $('#library-spotlight');
  if (latest) {
    const pct = Math.min(100, Math.max(0, latest.scrollProgress || 0));
    spot.innerHTML = `
      <div class="spotlight-card">
        ${renderCoverImg(latest.coverUrl, latest.seriesUrl, 160, latest.title, 'spotlight-cover')}
        <div class="spotlight-meta">
          <div class="spotlight-eyebrow">Continue reading</div>
          <div class="spotlight-title">${esc(latest.title)}</div>
          <div class="spotlight-sub">${esc(formatFolio(latest))} · ${pct}% · ${esc(latest.sourceName)}</div>
          <div class="spotlight-track"><span style="width:${pct}%"></span></div>
        </div>
        <button class="btn-primary" id="spotlight-resume-btn">Resume ${esc(formatFolio(latest))}</button>
      </div>`;
    $('#spotlight-resume-btn').addEventListener('click', () => resumeEntry(latest));
  } else {
    spot.innerHTML = '';
  }

  const filtered = state.library.filter((e) => {
    if (state.libraryFilter === 'unread') return unreadCountFor(e) > 0;
    if (state.libraryFilter !== 'all' && e.status !== state.libraryFilter) return false;
    if (state.view === 'library' && state.searchQuery) {
      return `${e.title} ${e.sourceName}`.toLowerCase().includes(state.searchQuery.toLowerCase());
    }
    return true;
  });

  const grid = $('#library-grid');
  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-state">No series in this filter yet — open any chapter from Discover to start tracking</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((entry) => {
      const unread = unreadCountFor(entry);
      const pct = Math.min(100, Math.max(0, entry.scrollProgress || 0));
      return `
        <article class="series-card" data-id="${esc(entry.id)}">
          <div class="cover-wrap">
            ${renderCoverImg(entry.coverUrl, entry.seriesUrl, 260, entry.title)}
            <span class="card-source-tag">${esc(entry.sourceName)}</span>
            ${unread > 0 ? `<span class="card-unread-tick">+${unread}</span>` : ''}
            <div class="card-progress-bar"><span style="width:${pct}%"></span></div>
          </div>
          <div class="card-title">${esc(entry.title)}</div>
          <div class="card-folio">${esc(formatFolio(entry))} · ${esc(formatStatusLabel(entry.status))}</div>
        </article>`;
    })
    .join('');

  grid.querySelectorAll('.series-card').forEach((card) => {
    card.addEventListener('click', () => {
      const entry = state.library.find((x) => x.id === card.dataset.id);
      if (entry) openSeriesDetail(entry.sourceId, entry.seriesUrl);
    });
  });
}

async function resumeEntry(entry) {
  await openSeriesDetail(entry.sourceId, entry.seriesUrl, entry.lastChapterUrl);
}

/* -------------------------------------------------------------------------- */
/*  Sources View                                                              */
/* -------------------------------------------------------------------------- */

function renderSourcesView() {
  const host = $('#sources-grid');
  host.innerHTML = state.sources
    .map((s) => {
      const ready = s.mode === 'direct' || s.hasSession;
      const statusLabel = s.mode === 'direct' ? 'Direct' : s.hasSession ? 'Synced' : 'Session required';
      return `
        <div class="source-card">
          <div class="source-card-top">
            <div class="source-card-title">
              <span class="source-dot" style="background:${ready ? 'var(--positive)' : 'var(--text-muted)'}"></span>
              <span>${esc(s.name)}</span>
            </div>
            <span class="source-status-text ${ready ? 'is-ready' : ''}">${statusLabel}</span>
          </div>
          <p>${esc(s.description)}</p>
          <div class="source-card-actions">
            <button class="btn-primary" data-browse="${esc(s.id)}">Browse</button>
            <button class="btn-secondary" data-open="${esc(s.baseUrl)}" data-sid="${esc(s.id)}" data-name="${esc(s.name)}">Open window</button>
            <button class="btn-secondary" data-sync="${esc(s.baseUrl)}" data-sid="${esc(s.id)}">Sync session</button>
          </div>
        </div>`;
    })
    .join('');

  host.querySelectorAll('[data-browse]').forEach((b) =>
    b.addEventListener('click', () => {
      state.activeSourceId = b.dataset.browse;
      renderSidebarSources();
      renderSourceDropdown();
      switchView('discover');
      loadDiscover(false);
    })
  );
  host.querySelectorAll('[data-open]').forEach((b) =>
    b.addEventListener('click', () => openInteractiveWindow(b.dataset.sid, b.dataset.open, b.dataset.name))
  );
  host.querySelectorAll('[data-sync]').forEach((b) =>
    b.addEventListener('click', () => syncAndRetry(b.dataset.sid, b.dataset.sync, true))
  );
}

/* -------------------------------------------------------------------------- */
/*  Series Detail Sheet                                                       */
/* -------------------------------------------------------------------------- */

async function openSeriesDetail(sourceId, seriesURL, autoOpenChapterUrl = '') {
  const modal = $('#detail-modal');
  const body = $('#detail-content');
  modal.hidden = false;
  body.innerHTML = `<div class="empty-state">Loading chapters</div>`;

  try {
    const res = await rpc('GetSeriesDetail', sourceId, seriesURL);
    if (res.challengeRequired || !res.detail) {
      const src = getSource(sourceId);
      body.innerHTML = `
        <div class="challenge-card">
          <div>
            <h3>Session verification needed</h3>
            <p>${esc(res.message || 'Open this series in a browser window to complete verification, then sync your session.')}</p>
          </div>
          <div class="challenge-actions">
            <button class="btn-primary" id="modal-open-site">Open site window</button>
            <button class="btn-secondary" id="modal-sync-retry">Sync session</button>
          </div>
        </div>`;
      $('#modal-open-site').addEventListener('click', () => openInteractiveWindow(sourceId, res.challengeUrl || seriesURL, src?.name || sourceId));
      $('#modal-sync-retry').addEventListener('click', async () => {
        const ok = await syncAndRetry(sourceId, res.challengeUrl || seriesURL, false);
        if (ok) openSeriesDetail(sourceId, seriesURL, autoOpenChapterUrl);
      });
      return;
    }

    const detail = res.detail;
    state.activeDetail = detail;
    const tracked = state.library.find((x) => x.id === detail.id);
    const readSet = new Set(tracked?.chaptersRead || []);
    const chapters = detail.chapters || [];

    if (autoOpenChapterUrl) {
      const idx = chapters.findIndex((c) => c.url === autoOpenChapterUrl);
      if (idx !== -1) {
        modal.hidden = true;
        openReader(detail, idx);
        return;
      }
    }

    body.innerHTML = `
      <div class="detail-hero">
        ${renderCoverImg(detail.coverUrl, detail.seriesUrl, 340, detail.title, 'detail-cover')}
        <div>
          <h2 class="detail-title">${esc(detail.title)}</h2>
          <div class="detail-meta-row">
            <span class="meta-tag">${esc(detail.sourceName)}</span>
            ${detail.latestChapter ? `<span class="meta-tag">Ch. ${esc(detail.latestChapter)}</span>` : ''}
            ${(detail.genres || []).slice(0, 5).map((g) => `<span class="meta-tag">${esc(g)}</span>`).join('')}
          </div>
          <p class="detail-desc">${esc(detail.description || 'No synopsis listed for this title')}</p>
          <div class="detail-actions">
            ${chapters.length > 0 ? `<button class="btn-primary" id="detail-start-btn">${tracked?.lastChapterNumber ? `Continue Ch. ${esc(tracked.lastChapterNumber)}` : `Start Ch. ${esc(chapters[chapters.length - 1].number)}`}</button>` : ''}
            ${chapters.length > 0 ? `<button class="btn-secondary" id="detail-latest-btn">Latest Ch. ${esc(chapters[0].number)}</button>` : ''}
            <select id="detail-status-select" class="control-select" aria-label="Reading status">
              <option value="reading" ${tracked?.status === 'reading' ? 'selected' : ''}>Reading</option>
              <option value="plan_to_read" ${tracked?.status === 'plan_to_read' ? 'selected' : ''}>Plan to read</option>
              <option value="completed" ${tracked?.status === 'completed' ? 'selected' : ''}>Completed</option>
              <option value="paused" ${tracked?.status === 'paused' ? 'selected' : ''}>Paused</option>
            </select>
            ${tracked ? `<button class="btn-danger" id="detail-remove-btn">Remove</button>` : `<button class="btn-secondary" id="detail-bookmark-btn">Add to library</button>`}
          </div>
        </div>
      </div>

      <div class="chapter-list-head">
        <h3>Chapters <span class="mono" style="color:var(--text-muted); font-weight:400;">${chapters.length}</span></h3>
        <input type="search" id="chapter-filter-input" class="control-select" placeholder="Filter chapter" />
      </div>
      <div class="chapter-grid" id="detail-chapter-grid"></div>`;

    const renderChapterButtons = (q = '') => {
      const grid = $('#detail-chapter-grid');
      const filtered = chapters
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => !q || `${c.number} ${c.title}`.toLowerCase().includes(q.toLowerCase()));
      grid.innerHTML = filtered
        .map(
          ({ c, idx }) => `
          <button class="chapter-btn ${readSet.has(c.number) ? 'is-read' : ''}" data-idx="${idx}">
            <span>Ch. ${esc(c.number)}</span>
            ${readSet.has(c.number) ? ICON_CHECK : ICON_CHEVRON}
          </button>`
        )
        .join('');
      grid.querySelectorAll('.chapter-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          modal.hidden = true;
          openReader(detail, Number(btn.dataset.idx));
        });
      });
    };

    renderChapterButtons();
    $('#chapter-filter-input').addEventListener('input', (e) => renderChapterButtons(e.target.value));

    $('#detail-start-btn')?.addEventListener('click', () => {
      modal.hidden = true;
      if (tracked?.lastChapterUrl) {
        const idx = chapters.findIndex((c) => c.url === tracked.lastChapterUrl);
        openReader(detail, idx >= 0 ? idx : chapters.length - 1);
      } else {
        openReader(detail, chapters.length - 1);
      }
    });

    $('#detail-latest-btn')?.addEventListener('click', () => {
      modal.hidden = true;
      openReader(detail, 0);
    });

    $('#detail-bookmark-btn')?.addEventListener('click', async () => {
      await rpc('UpsertLibrary', {
        id: detail.id,
        sourceId: detail.sourceId,
        sourceName: detail.sourceName,
        title: detail.title,
        coverUrl: detail.coverUrl,
        seriesUrl: detail.seriesUrl,
        status: $('#detail-status-select').value,
        latestChapterNumber: detail.latestChapter,
      });
      await refreshLibrary();
      toast(`Added ${detail.title} to Library`);
      openSeriesDetail(sourceId, seriesURL);
    });

    $('#detail-status-select')?.addEventListener('change', async (e) => {
      if (tracked) {
        await rpc('UpdateSeriesStatus', detail.id, e.target.value);
        await refreshLibrary();
        toast('Status updated');
      }
    });

    $('#detail-remove-btn')?.addEventListener('click', async () => {
      await rpc('RemoveSeries', detail.id);
      await refreshLibrary();
      modal.hidden = true;
      toast(`Removed ${detail.title}`);
    });
  } catch (err) {
    body.innerHTML = `<div class="empty-state">Could not load series: ${esc(err.message || err)}</div>`;
  }
}

/* -------------------------------------------------------------------------- */
/*  Fullscreen Reader Engine                                                  */
/* -------------------------------------------------------------------------- */

async function openReader(detail, chapterIndex) {
  const chapters = detail.chapters || [];
  if (chapterIndex < 0 || chapterIndex >= chapters.length) return;
  const ch = chapters[chapterIndex];

  stopAutoScroll();
  state.reader.open = true;
  state.reader.detail = detail;
  state.reader.chapters = chapters;
  state.reader.chapterIndex = chapterIndex;
  state.reader.singlePageIdx = 0;

  const overlay = $('#reader-overlay');
  overlay.hidden = false;
  overlay.classList.remove('hud-hidden');
  applyReaderVisualSettings();

  $('#reader-series-title').textContent = detail.title;
  $('#reader-chapter-sub').textContent = `Ch. ${ch.number} · ${detail.sourceName}`;
  $('#footer-ch-title').textContent = `${detail.title} — Ch. ${ch.number}`;

  const sel = $('#reader-chapter-select');
  sel.innerHTML = chapters
    .map((c, idx) => `<option value="${idx}" ${idx === chapterIndex ? 'selected' : ''}>Ch. ${esc(c.number)}</option>`)
    .join('');

  const hasPrev = chapterIndex < chapters.length - 1;
  const hasNext = chapterIndex > 0;
  $('#reader-prev-btn').disabled = !hasPrev;
  $('#reader-next-btn').disabled = !hasNext;
  $('#footer-prev-btn').disabled = !hasPrev;
  $('#footer-next-btn').disabled = !hasNext;

  const canvas = $('#reader-canvas');
  $('#reader-footer-card').hidden = true;
  canvas.innerHTML = `<div class="empty-state" style="margin:64px auto; width:340px;">Loading Ch. ${esc(ch.number)}</div>`;
  $('#reader-viewport').scrollTop = 0;

  try {
    const res = await rpc('GetChapterPages', detail.sourceId, ch.url);
    if (res.challengeRequired || !res.data) {
      canvas.innerHTML = `
        <div class="challenge-card" style="max-width:600px; margin:48px auto;">
          <div>
            <h3>Session verification needed</h3>
            <p>${esc(res.message || 'Open this chapter in a browser window to complete verification, then sync.')}</p>
          </div>
          <div class="challenge-actions">
            <button class="btn-primary" id="reader-open-win">Open site window</button>
            <button class="btn-secondary" id="reader-sync-retry">Sync and reload</button>
          </div>
        </div>`;
      $('#reader-open-win').addEventListener('click', () => openInteractiveWindow(detail.sourceId, ch.url, detail.title));
      $('#reader-sync-retry').addEventListener('click', async () => {
        const ok = await syncAndRetry(detail.sourceId, ch.url, false);
        if (ok) openReader(detail, chapterIndex);
      });
      return;
    }

    state.reader.pages = res.data.pages || [];
    state.reader.referer = res.data.referer || detail.seriesUrl;
    renderReaderPages();
    $('#reader-footer-card').hidden = false;
    updateScrollMetrics();
    bumpHudTimer();

    await rpc('UpsertLibrary', {
      id: detail.id,
      sourceId: detail.sourceId,
      sourceName: detail.sourceName,
      title: detail.title,
      coverUrl: detail.coverUrl,
      seriesUrl: detail.seriesUrl,
      lastChapterUrl: ch.url,
      lastChapterNumber: ch.number,
      lastChapterTitle: `Chapter ${ch.number}`,
      latestChapterNumber: detail.latestChapter || ch.number,
      scrollProgress: 0,
    });
    refreshLibrary();
  } catch (err) {
    canvas.innerHTML = `<div class="empty-state" style="margin:64px auto;">Could not load pages: ${esc(err.message || err)}</div>`;
  }
}

function renderReaderPages() {
  const canvas = $('#reader-canvas');
  const vp = $('#reader-viewport');
  const { pages, referer } = state.reader;
  const token = ++state.reader.loadToken;
  state.reader.loadedCount = 0;

  if (state.reader.observer) {
    state.reader.observer.disconnect();
    state.reader.observer = null;
  }

  if (pages.length === 0) {
    canvas.innerHTML = `<div class="empty-state" style="margin:48px auto;">No pages found for this chapter</div>`;
    return;
  }

  const gap = state.settings.readingMode === 'spaced' ? state.settings.pageGap : 0;
  canvas.style.gap = `${gap}px`;

  if (state.settings.readingMode === 'single') {
    const idx = Math.max(0, Math.min(pages.length - 1, state.reader.singlePageIdx));
    state.reader.singlePageIdx = idx;
    canvas.innerHTML = `
      <div class="reader-page-slot is-loaded">
        <img class="reader-page-img" src="${esc(proxyImg(pages[idx], referer, 0))}" alt="Page ${idx + 1}" decoding="async" />
      </div>`;
    $('#reader-page-stat').textContent = `${idx + 1} / ${pages.length}`;
    return;
  }

  canvas.innerHTML = pages
    .map(
      (_, i) => `
      <div class="reader-page-slot" data-page-idx="${i}">
        <span class="reader-page-status">${i + 1} / ${pages.length}</span>
      </div>`
    )
    .join('');

  const slots = Array.from(canvas.querySelectorAll('.reader-page-slot'));
  const ch = state.reader.chapters[state.reader.chapterIndex];
  const baseSub = ch ? `Ch. ${ch.number} · ${state.reader.detail?.sourceName || ''}` : '';
  const slotState = new Array(pages.length).fill('idle');
  const measuredHeights = new Array(pages.length).fill(0);
  const readySet = new Set();

  let subUpdateScheduled = false;
  const updateLoadedHint = () => {
    if (subUpdateScheduled || token !== state.reader.loadToken) return;
    subUpdateScheduled = true;
    requestAnimationFrame(() => {
      subUpdateScheduled = false;
      if (token !== state.reader.loadToken) return;
      const subEl = $('#reader-chapter-sub');
      if (!subEl) return;
      subEl.textContent = `${baseSub} · ${pages.length} pages`;
    });
  };
  updateLoadedHint();

  const mountPage = (idx, attempt = 0) => {
    if (token !== state.reader.loadToken || !state.reader.open) return;
    const st = slotState[idx];
    if (st === 'loading' || st === 'mounted') return;
    const slot = slots[idx];
    if (!slot) return;

    slotState[idx] = 'loading';
    const src = proxyImg(pages[idx], referer, 0);
    const img = new Image();
    img.className = 'reader-page-img';
    img.alt = `Page ${idx + 1}`;
    img.decoding = 'async';

    img.onload = () => {
      if (token !== state.reader.loadToken || !state.reader.open) return;
      slotState[idx] = 'mounted';
      readySet.add(idx);
      slot.classList.add('is-loaded');
      slot.innerHTML = '';
      slot.appendChild(img);
      const h = img.getBoundingClientRect().height;
      if (h > 40) {
        measuredHeights[idx] = Math.round(h);
        slot.style.height = '';
      }
    };

    img.onerror = () => {
      if (token !== state.reader.loadToken || !state.reader.open) return;
      if (attempt < 2) {
        slotState[idx] = 'idle';
        setTimeout(() => mountPage(idx, attempt + 1), 450 * (attempt + 1));
        return;
      }
      slotState[idx] = 'failed';
      slot.innerHTML = `<button class="btn-secondary" data-retry="${idx}">Retry page ${idx + 1}</button>`;
      slot.querySelector('[data-retry]')?.addEventListener('click', () => {
        slotState[idx] = 'idle';
        slot.innerHTML = `<span class="reader-page-status">${idx + 1} / ${pages.length}</span>`;
        mountPage(idx, 0);
      });
    };

    img.src = src;
  };

  const evictPage = (idx) => {
    if (pages.length <= 24) return;
    if (slotState[idx] !== 'mounted') return;
    const slot = slots[idx];
    if (!slot) return;
    const h = measuredHeights[idx] || Math.round(slot.getBoundingClientRect().height);
    if (h > 40) {
      measuredHeights[idx] = h;
      slot.style.height = `${h}px`;
    }
    slot.innerHTML = '';
    slotState[idx] = 'evicted';
  };

  const observer = new IntersectionObserver(
    (entries) => {
      if (token !== state.reader.loadToken || !state.reader.open) return;
      for (const entry of entries) {
        const idx = Number(entry.target.dataset.pageIdx);
        if (entry.isIntersecting) {
          mountPage(idx, 0);
        } else {
          evictPage(idx);
        }
      }
    },
    { root: vp, rootMargin: '2600px 0px 3600px 0px' }
  );
  state.reader.observer = observer;
  for (const slot of slots) observer.observe(slot);

  for (let i = 0; i < Math.min(6, pages.length); i++) {
    mountPage(i, 0);
  }

  rpc('PrefetchPages', pages, referer).catch(() => {});
}

function applyReaderVisualSettings() {
  const overlay = $('#reader-overlay');
  const s = state.settings;
  overlay.dataset.theme = s.theme || 'obsidian';
  const widthVal = s.readerWidthFull ? '100%' : `${s.readerWidth}px`;
  overlay.style.setProperty('--reader-width', widthVal);
  $('#reader-canvas').style.filter = s.brightness === 100 ? '' : `brightness(${s.brightness}%)`;
  const warmthEl = $('#reader-warmth-layer');
  if ((s.warmth || 0) > 0) {
    warmthEl.style.display = 'block';
    warmthEl.style.background = `rgba(255, 166, 77, ${(s.warmth || 0) / 140})`;
  } else {
    warmthEl.style.display = 'none';
  }

  $('#reader-width-slider').value = String(s.readerWidth);
  $('#reader-width-val').textContent = s.readerWidthFull ? '100%' : `${s.readerWidth}px`;
  $('#reader-speed-slider').value = String(s.autoScrollSpeed);
  $('#reader-speed-val').textContent = `${Number(s.autoScrollSpeed).toFixed(1)}x`;

  renderSettingsPanel($('#reader-drawer-body'), true);
}

let progressSaveTimer = 0;
let scrollRafPending = false;

function scheduleScrollMetrics() {
  if (scrollRafPending) return;
  scrollRafPending = true;
  requestAnimationFrame(() => {
    scrollRafPending = false;
    updateScrollMetrics();
  });
}

function updateScrollMetrics() {
  if (!state.reader.open) return;
  const vp = $('#reader-viewport');
  const maxScroll = Math.max(1, vp.scrollHeight - vp.clientHeight);
  const pct = Math.min(100, Math.max(0, Math.round((vp.scrollTop / maxScroll) * 100)));
  $('#reader-progress-fill').style.width = `${pct}%`;
  $('#reader-scrub-slider').value = String(pct);
  $('#reader-scrub-val').textContent = `${pct}%`;

  const total = state.reader.pages.length;
  if (state.settings.readingMode === 'single') {
    $('#reader-page-stat').textContent = `${state.reader.singlePageIdx + 1} / ${total}`;
  } else {
    const approxPage = total > 0 ? Math.min(total, Math.max(1, Math.ceil((pct / 100) * total) || 1)) : 0;
    $('#reader-page-stat').textContent = `${approxPage} / ${total} · ${pct}%`;
  }

  clearTimeout(progressSaveTimer);
  progressSaveTimer = setTimeout(() => {
    const d = state.reader.detail;
    const ch = state.reader.chapters[state.reader.chapterIndex];
    if (d && ch) {
      rpc('UpsertLibrary', {
        id: d.id,
        lastChapterUrl: ch.url,
        lastChapterNumber: ch.number,
        scrollProgress: pct,
      }).catch(() => {});
    }
  }, 900);
}

function toggleAutoScroll() {
  if (state.reader.autoScrolling) {
    stopAutoScroll();
  } else {
    state.reader.autoScrolling = true;
    const btn = $('#reader-autoscroll-btn');
    btn.classList.add('is-playing');
    $('#autoscroll-ico').innerHTML = ICON_PAUSE;
    $('#autoscroll-lbl').textContent = 'Pause';
    let lastTs = performance.now();
    const tick = (now) => {
      if (!state.reader.autoScrolling || !state.reader.open) return;
      const dt = Math.min(64, now - lastTs);
      lastTs = now;
      const vp = $('#reader-viewport');
      const pxPerSec = state.settings.autoScrollSpeed * 95;
      vp.scrollTop += (pxPerSec * dt) / 1000;
      if (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 4) {
        stopAutoScroll();
        if (state.settings.autoNextChapter && state.reader.chapterIndex > 0) {
          openReader(state.reader.detail, state.reader.chapterIndex - 1);
        }
        return;
      }
      state.reader.rafId = requestAnimationFrame(tick);
    };
    state.reader.rafId = requestAnimationFrame(tick);
  }
}

function stopAutoScroll() {
  state.reader.autoScrolling = false;
  cancelAnimationFrame(state.reader.rafId);
  const btn = $('#reader-autoscroll-btn');
  if (btn) {
    btn.classList.remove('is-playing');
    $('#autoscroll-ico').innerHTML = ICON_PLAY;
    $('#autoscroll-lbl').textContent = 'Auto scroll';
  }
}

function closeReader() {
  stopAutoScroll();
  state.reader.loadToken++;
  rpc('StopPrefetch').catch(() => {});
  if (state.reader.observer) {
    state.reader.observer.disconnect();
    state.reader.observer = null;
  }
  state.reader.open = false;
  state.reader.drawerOpen = false;
  $('#reader-drawer').classList.remove('is-open');
  $('#reader-overlay').hidden = true;
  refreshLibrary();
}

function bumpHudTimer() {
  const now = performance.now();
  const overlay = $('#reader-overlay');
  if (!overlay.classList.contains('hud-hidden') && now - state.reader.lastHudBump < 450) {
    return;
  }
  state.reader.lastHudBump = now;
  overlay.classList.remove('hud-hidden');
  clearTimeout(state.reader.hudTimer);
  if (!state.settings.hudAutoHide || state.reader.drawerOpen) return;
  state.reader.hudTimer = setTimeout(() => {
    if (state.reader.open && !state.reader.drawerOpen) {
      overlay.classList.add('hud-hidden');
    }
  }, 3200);
}

/* -------------------------------------------------------------------------- */
/*  Shared Preferences Panel                                                  */
/* -------------------------------------------------------------------------- */

function renderSettingsPanel(container, compact = false) {
  if (!container) return;
  const s = state.settings;
  container.innerHTML = `
    <div class="drawer-field">
      <div class="drawer-field-head"><span>Reading mode</span></div>
      <div class="seg-group">
        ${['webtoon', 'spaced', 'single']
          .map((m) => `<button class="seg-btn ${s.readingMode === m ? 'is-active' : ''}" data-set="readingMode" data-val="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`)
          .join('')}
      </div>
    </div>

    <div class="drawer-field">
      <div class="drawer-field-head"><span>Canvas tone</span></div>
      <div class="seg-group">
        ${['obsidian', 'slate', 'paper']
          .map((t) => `<button class="seg-btn ${s.theme === t ? 'is-active' : ''}" data-set="theme" data-val="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`)
          .join('')}
      </div>
    </div>

    <div class="drawer-field">
      <div class="drawer-field-head"><span>Strip width</span><span class="mono">${s.readerWidthFull ? '100%' : `${s.readerWidth}px`}</span></div>
      <input type="range" min="420" max="1400" step="20" value="${s.readerWidth}" data-range="readerWidth" />
    </div>

    <div class="drawer-field">
      <div class="drawer-field-head"><span>Brightness</span><span class="mono">${s.brightness}%</span></div>
      <input type="range" min="50" max="120" step="5" value="${s.brightness}" data-range="brightness" />
    </div>

    <div class="drawer-field">
      <div class="drawer-field-head"><span>Night warmth</span><span class="mono">${s.warmth}%</span></div>
      <input type="range" min="0" max="40" step="2" value="${s.warmth}" data-range="warmth" />
    </div>

    <div class="drawer-field">
      <div class="drawer-field-head"><span>Spaced gap</span><span class="mono">${s.pageGap}px</span></div>
      <input type="range" min="0" max="48" step="4" value="${s.pageGap}" data-range="pageGap" />
    </div>

    <label class="setting-row">
      <span class="setting-label">Full width</span>
      <input type="checkbox" data-check="readerWidthFull" ${s.readerWidthFull ? 'checked' : ''} />
    </label>

    <label class="setting-row">
      <span class="setting-label">Auto-advance chapter</span>
      <input type="checkbox" data-check="autoNextChapter" ${s.autoNextChapter ? 'checked' : ''} />
    </label>

    <label class="setting-row">
      <span class="setting-label">Auto-hide reader controls</span>
      <input type="checkbox" data-check="hudAutoHide" ${s.hudAutoHide ? 'checked' : ''} />
    </label>
    ${compact ? `
      <div class="drawer-field" style="border-top:1px solid var(--hairline); padding-top:16px;">
        <div class="drawer-field-head"><span>Shortcuts</span></div>
        <div class="shortcut-grid">
          <div class="shortcut-item"><span>Auto scroll</span><kbd class="keycap">Space</kbd></div>
          <div class="shortcut-item"><span>Toggle bar</span><kbd class="keycap">H</kbd></div>
          <div class="shortcut-item"><span>Chapters</span><kbd class="keycap">← →</kbd></div>
          <div class="shortcut-item"><span>Width</span><kbd class="keycap">+ −</kbd></div>
          <div class="shortcut-item"><span>Close</span><kbd class="keycap">Esc</kbd></div>
        </div>
      </div>` : ''}
  `;

  container.querySelectorAll('[data-set]').forEach((btn) => {
    btn.addEventListener('click', () => updateSetting(btn.dataset.set, btn.dataset.val, true));
  });
  container.querySelectorAll('[data-range]').forEach((inp) => {
    inp.addEventListener('input', () => updateSetting(inp.dataset.range, Number(inp.value), inp.dataset.range === 'pageGap'));
  });
  container.querySelectorAll('[data-check]').forEach((chk) => {
    chk.addEventListener('change', () => updateSetting(chk.dataset.check, chk.checked, false));
  });
}

async function updateSetting(key, val, rerenderPages = false) {
  state.settings = { ...state.settings, [key]: val };
  if (state.reader.open) {
    applyReaderVisualSettings();
    if (rerenderPages) renderReaderPages();
  }
  renderSettingsPanel($('#settings-panel'));
  try {
    state.settings = await rpc('SaveSettings', state.settings);
  } catch {}
}

/* -------------------------------------------------------------------------- */
/*  Global DOM Event Wiring                                                   */
/* -------------------------------------------------------------------------- */

$$('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));

$('#active-source-select').addEventListener('change', (e) => {
  state.activeSourceId = e.target.value;
  renderSidebarSources();
  if (state.view === 'discover') loadDiscover(Boolean(state.searchQuery));
});

$('#refresh-btn').addEventListener('click', () => {
  if (state.view === 'discover') loadDiscover(Boolean(state.searchQuery));
  else if (state.view === 'library') refreshLibrary();
  else renderSourcesView();
});

$('#discover-open-site-btn').addEventListener('click', () => {
  const src = getSource(state.activeSourceId);
  if (src) openInteractiveWindow(src.id, src.baseUrl, src.name);
});

$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  state.searchQuery = $('#search-input').value.trim();
  if (state.view === 'library') {
    renderLibrary();
  } else {
    switchView('discover');
    loadDiscover(Boolean(state.searchQuery));
  }
});

$('#library-filters').querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.libraryFilter = btn.dataset.filter;
    $('#library-filters').querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderLibrary();
  });
});

$('#detail-close').addEventListener('click', () => { $('#detail-modal').hidden = true; });
$('#detail-modal').addEventListener('click', (e) => { if (e.target.id === 'detail-modal') $('#detail-modal').hidden = true; });

// Reader controls
$('#reader-back-btn').addEventListener('click', closeReader);
$('#footer-back-btn').addEventListener('click', closeReader);
$('#reader-prev-btn').addEventListener('click', () => openReader(state.reader.detail, state.reader.chapterIndex + 1));
$('#footer-prev-btn').addEventListener('click', () => openReader(state.reader.detail, state.reader.chapterIndex + 1));
$('#reader-next-btn').addEventListener('click', () => openReader(state.reader.detail, state.reader.chapterIndex - 1));
$('#footer-next-btn').addEventListener('click', () => openReader(state.reader.detail, state.reader.chapterIndex - 1));
$('#reader-chapter-select').addEventListener('change', (e) => openReader(state.reader.detail, Number(e.target.value)));
$('#reader-autoscroll-btn').addEventListener('click', toggleAutoScroll);
$('#reader-top-btn').addEventListener('click', () => { $('#reader-viewport').scrollTo({ top: 0, behavior: 'smooth' }); });

$('#reader-speed-slider').addEventListener('input', (e) => updateSetting('autoScrollSpeed', Number(e.target.value)));
$('#reader-width-slider').addEventListener('input', (e) => {
  state.settings.readerWidthFull = false;
  updateSetting('readerWidth', Number(e.target.value));
});
$('#reader-scrub-slider').addEventListener('input', (e) => {
  const vp = $('#reader-viewport');
  const maxScroll = Math.max(1, vp.scrollHeight - vp.clientHeight);
  vp.scrollTop = (Number(e.target.value) / 100) * maxScroll;
});

$('#reader-settings-toggle').addEventListener('click', () => {
  state.reader.drawerOpen = !state.reader.drawerOpen;
  $('#reader-drawer').classList.toggle('is-open', state.reader.drawerOpen);
  if (state.reader.drawerOpen) clearTimeout(state.reader.hudTimer);
});
$('#reader-drawer-close').addEventListener('click', () => {
  state.reader.drawerOpen = false;
  $('#reader-drawer').classList.remove('is-open');
  bumpHudTimer();
});

$('#reader-viewport').addEventListener('scroll', scheduleScrollMetrics, { passive: true });
$('#reader-overlay').addEventListener('mousemove', bumpHudTimer, { passive: true });

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (e.key === '/' && !typing && !state.reader.open) {
    e.preventDefault();
    $('#search-input').focus();
    return;
  }
  if (!state.reader.open) {
    if (e.key === 'Escape') $('#detail-modal').hidden = true;
    return;
  }
  if (typing) return;

  switch (e.key) {
    case ' ':
      e.preventDefault();
      toggleAutoScroll();
      break;
    case 'Escape':
      if (state.reader.drawerOpen) {
        state.reader.drawerOpen = false;
        $('#reader-drawer').classList.remove('is-open');
      } else {
        closeReader();
      }
      break;
    case 'ArrowLeft':
      if (state.settings.readingMode === 'single' && state.reader.singlePageIdx > 0) {
        state.reader.singlePageIdx--;
        renderReaderPages();
      } else if (state.reader.chapterIndex < state.reader.chapters.length - 1) {
        openReader(state.reader.detail, state.reader.chapterIndex + 1);
      }
      break;
    case 'ArrowRight':
      if (state.settings.readingMode === 'single' && state.reader.singlePageIdx < state.reader.pages.length - 1) {
        state.reader.singlePageIdx++;
        renderReaderPages();
      } else if (state.reader.chapterIndex > 0) {
        openReader(state.reader.detail, state.reader.chapterIndex - 1);
      }
      break;
    case 'h':
    case 'H':
      $('#reader-overlay').classList.toggle('hud-hidden');
      break;
    case '+':
    case '=':
      state.settings.readerWidthFull = false;
      updateSetting('readerWidth', Math.min(1400, state.settings.readerWidth + 60));
      break;
    case '-':
      state.settings.readerWidthFull = false;
      updateSetting('readerWidth', Math.max(420, state.settings.readerWidth - 60));
      break;
  }
});

/* -------------------------------------------------------------------------- */
/*  Native-Feel Momentum Wheel Scroller (60/120/144Hz Frame-Rate Independent) */
/* -------------------------------------------------------------------------- */

function attachSmoothScroll(el, opts = {}) {
  if (!el) return;
  let targetY = el.scrollTop;
  let currentY = el.scrollTop;
  let running = false;
  let lastTs = 0;

  const stop = () => {
    running = false;
    targetY = el.scrollTop;
    currentY = el.scrollTop;
  };

  const step = (now) => {
    if (!running) return;
    if (opts.isPaused && opts.isPaused()) {
      stop();
      return;
    }
    const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
    lastTs = now;
    const maxY = Math.max(0, el.scrollHeight - el.clientHeight);
    targetY = Math.max(0, Math.min(maxY, targetY));

    const diff = targetY - currentY;
    if (Math.abs(diff) < 0.6) {
      el.scrollTop = targetY;
      running = false;
      return;
    }
    const factor = 1 - Math.exp(-15 * dt);
    currentY += diff * factor;
    el.scrollTop = currentY;
    requestAnimationFrame(step);
  };

  el.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (opts.isPaused && opts.isPaused()) return;

      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 38;
      else if (e.deltaMode === 2) dy *= el.clientHeight * 0.85;

      if (e.deltaMode === 0 && Math.abs(dy) < 10) {
        stop();
        return;
      }

      e.preventDefault();
      const maxY = Math.max(0, el.scrollHeight - el.clientHeight);
      if (!running) {
        currentY = el.scrollTop;
        targetY = currentY;
      }
      targetY = Math.max(0, Math.min(maxY, targetY + dy * 1.15));
      if (!running) {
        running = true;
        lastTs = performance.now();
        requestAnimationFrame(step);
      }
    },
    { passive: false }
  );

  el.addEventListener('pointerdown', stop, { passive: true });
}

attachSmoothScroll($('#stage-scroll'));
attachSmoothScroll($('#reader-viewport'), { isPaused: () => state.reader.autoScrolling });
attachSmoothScroll($('.detail-sheet'));

bootstrap();
