package webviewsession

import (
	"fmt"
	"net/url"
	"strings"
)

func searchURLFor(sourceID, query string) string {
	q := url.QueryEscape(strings.TrimSpace(query))
	switch sourceID {
	case "manhwatop":
		if q == "" {
			return "https://manhwatop.com/"
		}
		return "https://manhwatop.com/?s=" + q + "&post_type=wp-manga"
	case "atsu":
		if q == "" {
			return "https://atsu.moe/"
		}
		return "https://atsu.moe/search?q=" + q
	case "mangafire":
		if q == "" {
			return "https://mangafire.to/home"
		}
		return "https://mangafire.to/filter?keyword=" + q
	case "kagane":
		if q == "" {
			return "https://kagane.moe/"
		}
		return "https://kagane.moe/search?q=" + q
	case "baetoon":
		if q == "" {
			return "https://baetoon.com/"
		}
		return "https://baetoon.com/search?q=" + q
	case "webtoonclub":
		if q == "" {
			return "https://webtoonclub.com/"
		}
		return "https://webtoonclub.com/search?q=" + q
	default:
		return ""
	}
}

func baseURLFor(sourceID string) string {
	switch sourceID {
	case "manhwatop":
		return "https://manhwatop.com/"
	case "atsu":
		return "https://atsu.moe/"
	case "mangafire":
		return "https://mangafire.to/home"
	case "kagane":
		return "https://kagane.moe/"
	case "baetoon":
		return "https://baetoon.com/"
	case "webtoonclub":
		return "https://webtoonclub.com/"
	default:
		return ""
	}
}

func sourceNameFor(sourceID string) string {
	switch sourceID {
	case "manhwatop":
		return "ManhwaTop"
	case "atsu":
		return "Atsumaru"
	case "mangafire":
		return "MangaFire"
	case "kagane":
		return "Kagane"
	case "baetoon":
		return "BaeToon"
	case "webtoonclub":
		return "WebtoonClub"
	default:
		return sourceID
	}
}

// jsPreloadCapture passively observes same-origin JSON API responses inside the
// user's verified WebView window so SPA chapter lists and full page arrays
// (MangaFire, Atsumaru, Kagane) are immediately available without DOM truncation.
const jsPreloadCapture = `
(() => {
  if (window.__toonerHooked) return;
  window.__toonerHooked = true;
  window.__toonerCaptured = { responses: [] };
  const origFetch = window.fetch;
  if (typeof origFetch !== 'function') return;
  window.fetch = async function(...args) {
    const resp = await origFetch.apply(this, args);
    try {
      const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
      if (/\/api\/|chapter|manga|series|pages|images/i.test(reqUrl)) {
        const ct = resp.headers.get('content-type') || '';
        if (ct.includes('json')) {
          const clone = resp.clone();
          clone.json().then((json) => {
            const list = window.__toonerCaptured.responses;
            list.push({ url: reqUrl, json, ts: Date.now() });
            if (list.length > 40) list.shift();
          }).catch(() => {});
        }
      }
    } catch {}
    return resp;
  };
})();
`

const jsCheckStatus = `
const title = (document.title || '').trim();
const bodyText = (document.body?.innerText || '').slice(0, 2000).toLowerCase();
const lowTitle = title.toLowerCase();
const isChallenge =
  lowTitle.includes('just a moment') ||
  lowTitle.includes('attention required') ||
  bodyText.includes('verify you are human') ||
  bodyText.includes('checking if the site connection is secure') ||
  Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, #challenge-running, #cf-wrapper'));
return {
  url: location.href,
  title,
  isChallenge,
  userAgent: navigator.userAgent || ''
};
`

func buildBrowseJS(sourceID string) string {
	return fmt.Sprintf(`
const sourceId = %q;
const title = (document.title || '').toLowerCase();
const bodyText = (document.body?.innerText || '').slice(0, 2000).toLowerCase();
const isChallenge =
  title.includes('just a moment') ||
  title.includes('attention required') ||
  bodyText.includes('verify you are human') ||
  bodyText.includes('checking if the site connection is secure') ||
  Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, #challenge-running, #cf-wrapper'));
if (isChallenge) {
  return { isChallenge: true, url: location.href, items: [] };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abs = (u) => {
  if (!u) return '';
  try { return new URL(u, location.href).href; } catch { return u; }
};
const imgSrc = (img) => {
  if (!img) return '';
  return abs(img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || img.currentSrc || img.getAttribute('src') || '');
};
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

const isSeriesHref = (href) => {
  if (!href) return false;
  let u;
  try { u = new URL(href, location.href); } catch { return false; }
  const p = u.pathname;
  if (sourceId === 'manhwatop') return /^\/manga\/[^/]+\/?$/i.test(p);
  if (sourceId === 'atsu') return /^\/manga\/(?:s1\/)?[^/]+\/?$/i.test(p);
  if (sourceId === 'mangafire') return /^\/(?:title|manga)\/[^/]+\/?$/i.test(p);
  if (sourceId === 'kagane') return /^\/(?:series|manga)\/[^/]+(?:\/[^/]+)?\/?$/i.test(p) && !/\/(read|chapter)/i.test(p);
  if (sourceId === 'baetoon') return /^\/title-detail\/[^/]+\/?$/i.test(p);
  if (sourceId === 'webtoonclub') return /^\/webtoon\/[^/]+\/?$/i.test(p);
  return false;
};

const extractCards = () => {
  const seen = new Set();
  const out = [];
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') || '';
    if (!isSeriesHref(href)) continue;
    const fullUrl = abs(href).replace(/#.*$/, '');
    if (seen.has(fullUrl)) continue;

    const card = a.closest('article, li, .page-item-detail, .c-tabs-item__content, .unit, .item, [class*="card" i], [class*="manga" i], [class*="series" i], div') || a.parentElement;
    const img = a.querySelector('img') || card?.querySelector('img');
    const cover = imgSrc(img);

    let name = clean(a.getAttribute('title') || img?.getAttribute('alt') || '');
    if (!name || name.length < 2 || /^(cover|poster|thumbnail|read)$/i.test(name)) {
      const h = card?.querySelector('h1, h2, h3, h4, h5, .post-title, [class*="title" i], a[title]');
      name = clean(h?.textContent || a.textContent || '');
    }
    name = name.replace(/\s+cover$/i, '').trim();
    if (!name || name.length < 2) continue;
    if (!cover && out.length > 0) continue;

    seen.add(fullUrl);
    const slug = new URL(fullUrl).pathname.replace(/^\/+|\/+$/g, '').split('/').pop() || fullUrl;
    out.push({ id: sourceId + ':' + slug, sourceId, title: name, coverUrl: cover, seriesUrl: fullUrl });
    if (out.length >= 40) break;
  }
  return out;
};

let items = extractCards();
for (let i = 0; i < 8 && items.length === 0; i++) {
  await sleep(450);
  items = extractCards();
}
return { isChallenge: false, url: location.href, items };
`, sourceID)
}

// buildSeriesDetailJS extracts ALL chapters across every pagination style:
// - MangaFire: walks .npager__nav pages (1..N) to collect all chapters beyond page 1
// - Atsumaru: fetches allChapters & paginated /api/manga/chapters
// - ManhwaTop: POSTs Madara ajax/chapters/
// - Kagane / generic: reads captured API JSON + clicks Load More + scrolls chapter containers
func buildSeriesDetailJS(sourceID string) string {
	return fmt.Sprintf(`
const sourceId = %q;
const lowTitle = (document.title || '').toLowerCase();
const bodyText = (document.body?.innerText || '').slice(0, 2000).toLowerCase();
const isChallenge =
  lowTitle.includes('just a moment') ||
  lowTitle.includes('attention required') ||
  bodyText.includes('verify you are human') ||
  Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, #challenge-running, #cf-wrapper'));
if (isChallenge) {
  return { isChallenge: true, url: location.href };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abs = (u) => {
  if (!u) return '';
  try { return new URL(u, location.href).href; } catch { return u; }
};
const imgSrc = (img) => {
  if (!img) return '';
  return abs(img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.currentSrc || img.getAttribute('src') || '');
};
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const parseNum = (text, href) => {
  const m1 = (text || '').match(/(?:chapter|ch\.?|c\.|ep\.?)\s*[:#-]?\s*(\d+(?:\.\d+)?)/i);
  if (m1) return m1[1];
  const m2 = (href || '').match(/(?:chapter|ch)[-_\/]?(\d+(?:\.\d+)?)/i);
  if (m2) return m2[1];
  const m3 = (text || '').match(/\b(\d+(?:\.\d+)?)\b/);
  return m3 ? m3[1] : '';
};

// 1. Atsumaru: full paginated JSON API
if (sourceId === 'atsu') {
  try {
    const parts = location.pathname.split('/').filter(Boolean);
    const id = parts[1] === 's1' ? parts[2] : parts[1];
    if (id) {
      const r = await fetch('/api/manga/page?id=' + encodeURIComponent(id), { credentials: 'include' });
      if (r.ok) {
        const data = await r.json();
        const mp = data?.mangaPage || data?.manga || data;
        const poster = mp?.poster;
        let rawPoster = typeof poster === 'string' ? poster : (poster?.image || poster?.url || poster?.large || poster?.medium || '');
        if (rawPoster && !rawPoster.startsWith('http')) {
          rawPoster = rawPoster.startsWith('/') ? 'https://cdn.atsu.moe' + rawPoster : 'https://cdn.atsu.moe/static/' + rawPoster.replace(/^static\//, '');
        }
        const seen = new Set();
        const chapters = [];
        const pushBatch = (arr) => {
          if (!Array.isArray(arr)) return 0;
          let added = 0;
          for (const c of arr) {
            const cid = String(c?.id || '');
            const num = String(c?.number ?? parseNum(c?.title, '') ?? '');
            const u = cid ? (location.origin + '/read/' + id + '/' + cid) : '';
            if (!u || seen.has(u)) continue;
            seen.add(u);
            chapters.push({ id: cid || num, number: num, title: c?.title || ('Chapter ' + num), url: u });
            added++;
          }
          return added;
        };
        pushBatch(data?.chapters || mp?.chapters || []);
        try {
          const allResp = await fetch('/api/manga/allChapters?mangaId=' + encodeURIComponent(id), { credentials: 'include' });
          if (allResp.ok) {
            const allJson = await allResp.json();
            pushBatch(allJson?.chapters || allJson);
          }
        } catch {}
        for (let page = 0; page < 25; page++) {
          try {
            const cr = await fetch('/api/manga/chapters?id=' + encodeURIComponent(id) + '&filter=all&sort=desc&page=' + page, { credentials: 'include' });
            if (!cr.ok) break;
            const cj = await cr.json();
            const added = pushBatch(cj?.chapters || cj?.items || []);
            if (added === 0) break;
          } catch { break; }
        }
        if (mp?.title && chapters.length > 0) {
          return {
            isChallenge: false,
            id: 'atsu:' + id,
            title: mp.title,
            coverUrl: rawPoster,
            description: mp.synopsis || mp.description || '',
            genres: (mp.tags || []).map((t) => t.name || t).filter(Boolean),
            chapters
          };
        }
      }
    }
  } catch {}
}

// 2. ManhwaTop (Madara): fetch full chapter list via POST ajax/chapters/
let ajaxChapters = [];
if (sourceId === 'manhwatop') {
  try {
    const ajaxUrl = location.origin + location.pathname.replace(/\/?$/, '/') + 'ajax/chapters/';
    const resp = await fetch(ajaxUrl, { method: 'POST', credentials: 'include' });
    if (resp.ok) {
      const html = await resp.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const seenA = new Set();
      for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
        const u = abs(a.getAttribute('href') || '').replace(/#.*$/, '');
        if (!u || seenA.has(u) || !/\/manga\/[^/]+\/[^/]+/i.test(u)) continue;
        seenA.add(u);
        const label = clean(a.textContent || '');
        const num = parseNum(label, u) || String(ajaxChapters.length + 1);
        ajaxChapters.push({ id: u, number: num, title: label || ('Chapter ' + num), url: u });
      }
    }
  } catch {}
}

const isChapterHref = (href) => {
  if (!href) return false;
  let u;
  try { u = new URL(href, location.href); } catch { return false; }
  const p = u.pathname;
  if (sourceId === 'manhwatop') return /^\/manga\/[^/]+\/[^/]+/i.test(p);
  if (sourceId === 'atsu') return /^\/read\/[^/]+/i.test(p);
  if (sourceId === 'mangafire') return /^\/title\/[^/]+\/chapter\/\d+/i.test(p) || /^\/read\/[^/]+/i.test(p);
  if (sourceId === 'kagane') return /\/(read|chapter)\b/i.test(p) || /^\/series\/[^/]+\/[^/]+\/[^/]+/i.test(p);
  if (sourceId === 'baetoon') return /^\/chapter-detail\/[^/]+/i.test(p);
  if (sourceId === 'webtoonclub') return /^\/webtoon\/[^/]+\/chapter\/[^/]+/i.test(p);
  return false;
};

const collectDomChapters = (seen, out) => {
  let added = 0;
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') || '';
    if (!isChapterHref(href)) continue;
    const fullUrl = abs(href).replace(/#.*$/, '');
    if (seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    const label = clean(a.textContent || a.getAttribute('title') || '');
    const num = parseNum(label, fullUrl) || String(out.length + 1);
    out.push({ id: fullUrl, number: num, title: label || ('Chapter ' + num), url: fullUrl });
    added++;
  }
  return added;
};

const seen = new Set();
const chapters = [];
for (const c of ajaxChapters) {
  if (!seen.has(c.url)) { seen.add(c.url); chapters.push(c); }
}

if (chapters.length === 0) {
  for (let i = 0; i < 8; i++) {
    collectDomChapters(seen, chapters);
    if (chapters.length > 0) break;
    await sleep(450);
  }

  // MangaFire: walk all .npager__nav pages (20 chapters per page -> collect ALL pages)
  if (sourceId === 'mangafire') {
    for (let pageStep = 0; pageStep < 40; pageStep++) {
      const navBtns = Array.from(document.querySelectorAll('button.npager__nav'));
      const nextBtn = navBtns.length >= 2 ? navBtns[navBtns.length - 1] : null;
      if (!nextBtn || nextBtn.disabled || nextBtn.getAttribute('aria-disabled') === 'true') break;
      const beforeFirst = document.querySelector('a[href*="/chapter/"]')?.getAttribute('href') || '';
      nextBtn.click();
      // Wait for new chapter page to render
      for (let w = 0; w < 12; w++) {
        await sleep(160);
        const nowFirst = document.querySelector('a[href*="/chapter/"]')?.getAttribute('href') || '';
        if (nowFirst && nowFirst !== beforeFirst) break;
      }
      const added = collectDomChapters(seen, chapters);
      if (added === 0) break;
    }
  } else {
    // Generic Load More / Show More + pagination + scrollable chapter container expansion
    for (let round = 0; round < 12; round++) {
      let clicked = false;
      for (const el of Array.from(document.querySelectorAll('button, a, .chapter-readmore, [class*="load-more" i], [class*="show-more" i]'))) {
        const txt = clean(el.textContent || '').toLowerCase();
        if (/^(show more|load more|view all|show all|more chapters|see all|next)$/.test(txt) || el.classList.contains('chapter-readmore')) {
          if (!el.disabled) {
            try { el.click(); clicked = true; } catch {}
          }
        }
      }
      if (!clicked) break;
      await sleep(450);
      collectDomChapters(seen, chapters);
    }
    const containers = Array.from(document.querySelectorAll('[class*="chapter" i], ul.main, .listing-chapters_wrap'))
      .filter((el) => el.scrollHeight > el.clientHeight + 80);
    for (const box of containers.slice(0, 2)) {
      for (let step = 0; step < 12; step++) {
        box.scrollTop = box.scrollHeight;
        await sleep(220);
        collectDomChapters(seen, chapters);
      }
      box.scrollTop = 0;
    }
  }
}

const titleEl = document.querySelector('.title-detail__title, .post-title h1, [data-testid="manga-title"], main h1, h1');
const title = clean(titleEl?.textContent || document.querySelector('meta[property="og:title"]')?.content || document.title);
const coverEl = document.querySelector('.title-detail__poster img, .summary_image img, .poster img, img[alt*="cover" i], img[alt*="poster" i], main img');
const coverUrl = abs(document.querySelector('meta[property="og:image"]')?.content || imgSrc(coverEl));
const descEl = document.querySelector('.summary__content, .description-summary, [class*="synopsis" i], [class*="description" i]');
const description = clean(descEl?.textContent || document.querySelector('meta[property="og:description"]')?.content || document.querySelector('meta[name="description"]')?.content || '');
const slug = location.pathname.replace(/^\/+|\/+$/g, '').split('/').pop() || location.pathname;

return { isChallenge: false, id: sourceId + ':' + slug, title, coverUrl, description, genres: [], chapters };
`, sourceID)
}

// buildChapterPagesJS extracts ALL chapter pages cleanly:
// 1. MangaFire: reads /api/chapters/<id>?vrf=... directly (returns all 100+ pages immediately!)
// 2. Atsumaru: reads /api/read/chapter?... JSON API directly
// 3. Any SPA with captured API page arrays (window.__toonerCaptured)
// 4. Full-height dynamic scroll pass (all the way to 100% of scrollHeight) for virtualized/canvas/lazy readers
func buildChapterPagesJS(sourceID string) string {
	return fmt.Sprintf(`
const sourceId = %q;
const lowTitle = (document.title || '').toLowerCase();
const bodyText = (document.body?.innerText || '').slice(0, 2000).toLowerCase();
const isChallenge =
  lowTitle.includes('just a moment') ||
  lowTitle.includes('attention required') ||
  bodyText.includes('verify you are human') ||
  Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile, #challenge-running, #cf-wrapper'));
if (isChallenge) {
  return { isChallenge: true, url: location.href, pages: [] };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abs = (u) => {
  if (!u) return '';
  if (u.startsWith('data:') || u.startsWith('blob:')) return u;
  try { return new URL(u, location.href).href; } catch { return u; }
};

// 1. MangaFire fast-path: use the chapter's own signed /api/chapters/<id>?vrf=... response
if (sourceId === 'mangafire') {
  for (let attempt = 0; attempt < 12; attempt++) {
    // Check preload-captured responses first
    const captured = (window.__toonerCaptured?.responses || []).slice().reverse();
    for (const entry of captured) {
      if (entry.url && entry.url.includes('/api/chapters/') && Array.isArray(entry.json?.data?.pages) && entry.json.data.pages.length > 0) {
        const urls = entry.json.data.pages.map((p) => (typeof p === 'string' ? p : p?.url)).filter(Boolean);
        if (urls.length > 0) {
          return {
            isChallenge: false,
            chapterNumber: String(entry.json.data.number ?? ''),
            referer: location.origin + '/',
            pages: urls
          };
        }
      }
    }
    // Or re-fetch the exact /api/chapters/ resource URL recorded by PerformanceResourceTiming
    const perf = performance.getEntriesByType('resource').slice().reverse().find((e) => e.name && e.name.includes('/api/chapters/'));
    if (perf?.name) {
      try {
        const r = await fetch(perf.name, { credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          const arr = j?.data?.pages || j?.pages || [];
          const urls = arr.map((p) => (typeof p === 'string' ? p : p?.url)).filter(Boolean);
          if (urls.length > 0) {
            return {
              isChallenge: false,
              chapterNumber: String(j?.data?.number ?? ''),
              referer: location.origin + '/',
              pages: urls
            };
          }
        }
      } catch {}
    }
    await sleep(350);
  }
}

// 2. Atsumaru fast-path: same-origin JSON API returns all chapter pages immediately
if (sourceId === 'atsu') {
  try {
    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length >= 3) {
      const mangaId = parts[parts.length - 2];
      const chId = parts[parts.length - 1];
      const r = await fetch('/api/read/chapter?mangaId=' + encodeURIComponent(mangaId) + '&chapterId=' + encodeURIComponent(chId), { credentials: 'include' });
      if (r.ok) {
        const data = await r.json();
        const rc = data?.readChapter || data;
        const pages = (rc?.pages || []).map((p) => {
          const img = typeof p === 'string' ? p : (p?.image || p?.url || '');
          if (!img) return '';
          if (img.startsWith('http')) return img;
          return img.startsWith('/') ? 'https://cdn.atsu.moe' + img : 'https://cdn.atsu.moe/static/' + img.replace(/^static\//, '');
        }).filter(Boolean);
        if (pages.length > 0) {
          return { isChallenge: false, chapterNumber: String(rc?.number ?? ''), referer: location.origin + '/', pages };
        }
      }
    }
  } catch {}
}

// 3. Generic captured JSON page array check (helps Kagane & SPA readers)
const capturedResps = (window.__toonerCaptured?.responses || []).slice().reverse();
for (const entry of capturedResps) {
  const arr = entry.json?.data?.pages || entry.json?.pages || entry.json?.images;
  if (Array.isArray(arr) && arr.length >= 3) {
    const urls = arr.map((p) => abs(typeof p === 'string' ? p : (p?.url || p?.image || p?.src || ''))).filter((u) => /^https?:\/\//.test(u));
    if (urls.length >= 3) {
      const m = (document.title + ' ' + location.pathname).match(/(?:chapter|ch\.?|c\.)\s*[:#\/-]?\s*(\d+(?:\.\d+)?)/i);
      return { isChallenge: false, chapterNumber: m ? m[1] : '', referer: location.origin + '/', pages: urls };
    }
  }
}

// 4. Full-height progressive DOM collector (scrolls all the way to the bottom!)
const seen = new Set();
const collected = [];

const scanDom = () => {
  let els = [];
  if (sourceId === 'manhwatop') {
    els = Array.from(document.querySelectorAll('.reading-content img.wp-manga-chapter-img, .reading-content img, .page-break img'));
  } else if (sourceId === 'mangafire') {
    els = Array.from(document.querySelectorAll('.reader__page img, img.reader-img, .pages .page img, main .pages img, #pages img, main img'));
  } else if (sourceId === 'kagane') {
    els = Array.from(document.querySelectorAll('canvas, [class*="reader" i] img, [class*="chapter" i] img, [class*="page" i] img, main img'));
  } else {
    els = Array.from(document.querySelectorAll('main img, [class*="reader" i] img, [class*="chapter" i] img, [class*="page" i] img'));
  }
  if (els.length === 0) {
    els = Array.from(document.querySelectorAll('img')).filter((i) => (i.naturalWidth || i.width || 0) >= 220);
  }

  for (const el of els) {
    if (el.tagName === 'CANVAS') {
      const key = el.dataset.toonerKey || ('canvas:' + Math.round(el.getBoundingClientRect().top + window.scrollY) + ':' + el.width + 'x' + el.height);
      if (seen.has(key)) continue;
      try {
        if (el.width >= 150 && el.height >= 150) {
          const dataUrl = el.toDataURL('image/jpeg', 0.88);
          if (dataUrl && dataUrl.length > 200) {
            seen.add(key);
            collected.push(dataUrl);
          }
        }
      } catch {}
      continue;
    }

    const src = abs(
      el.getAttribute('data-src') ||
      el.getAttribute('data-lazy-src') ||
      el.getAttribute('data-original') ||
      el.currentSrc ||
      el.getAttribute('src') || ''
    );
    if (!src || seen.has(src)) continue;
    if (/(logo|favicon|avatar|banner|ads|icon|spinner|loading|placeholder)/i.test(src)) continue;

    if (src.startsWith('blob:')) {
      if (!el.complete || (el.naturalWidth || 0) < 150) continue;
      try {
        const c = document.createElement('canvas');
        c.width = el.naturalWidth;
        c.height = el.naturalHeight;
        c.getContext('2d').drawImage(el, 0, 0);
        const dataUrl = c.toDataURL('image/jpeg', 0.88);
        if (dataUrl && dataUrl.length > 200) {
          seen.add(src);
          collected.push(dataUrl);
        }
      } catch {}
      continue;
    }
    seen.add(src);
    collected.push(src);
  }
};

for (let i = 0; i < 8; i++) {
  scanDom();
  if (collected.length > 0) break;
  await sleep(450);
}

// ManhwaTop & standard HTML readers already have all <img> nodes in the DOM (with data-src);
// only scroll dynamically when images are lazy/virtualized or canvas-rendered.
const scroller =
  Array.from(document.querySelectorAll('main, [class*="reader" i], [class*="viewer" i]'))
    .find((el) => el.scrollHeight > el.clientHeight + 200) || document.scrollingElement || document.documentElement;

let y = 0;
let stableAtBottom = 0;
for (let step = 0; step < 180; step++) {
  const totalH = scroller.scrollHeight || document.body.scrollHeight || 0;
  const viewH = scroller.clientHeight || window.innerHeight || 800;
  const stepPx = Math.max(viewH * 1.15, 950);
  y = Math.min(totalH, y + stepPx);

  if (scroller === document.scrollingElement || scroller === document.documentElement) {
    window.scrollTo(0, y);
  } else {
    scroller.scrollTop = y;
  }
  await sleep(140);
  scanDom();

  if (y >= totalH - viewH - 20) {
    stableAtBottom++;
    if (stableAtBottom >= 2) break;
  } else {
    stableAtBottom = 0;
  }
}
window.scrollTo(0, 0);

const m = (document.title + ' ' + location.pathname).match(/(?:chapter|ch\.?|c\.)\s*[:#\/-]?\s*(\d+(?:\.\d+)?)/i);
return {
  isChallenge: false,
  chapterNumber: m ? m[1] : '',
  referer: location.origin + '/',
  pages: collected
};
`, sourceID)
}
