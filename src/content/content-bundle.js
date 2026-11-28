(() => {
  if (window.top !== window.self) return;
  if (globalThis.__TOONER_INITIALIZED__) return;
  globalThis.__TOONER_INITIALIZED__ = true;

  const api = typeof globalThis.browser !== 'undefined' ? globalThis.browser : globalThis.chrome;
  const COVER_CACHE_KEY = 'tooner_cover_cache_v2';

  const DEFAULT_SETTINGS = {
    autoLaunchReader: true,
    autoTrack: true,
    readerWidth: 820,
    readerWidthUnit: 'px',
    readerWidthPercent: 65,
    readingMode: 'webtoon',
    autoScrollEnabled: false,
    autoScrollSpeed: 2.0,
    autoNextChapter: false,
    pageGap: 16,
    theme: 'obsidian',
    brightness: 100,
    warmth: 0,
    hudAutoHide: true,
    disabledHosts: [],
    enabledHosts: [],
  };

  /* -------------------------------------------------------------------------- */
  /*  Utilities                                                                 */
  /* -------------------------------------------------------------------------- */

  function sendBg(message) {
    return new Promise((resolve) => {
      try {
        api.runtime.sendMessage(message, (res) => {
          resolve(res || { ok: false });
        });
      } catch {
        resolve({ ok: false });
      }
    });
  }

  async function cacheCover(seriesId, coverUrl, title, latestChapterNumber = '') {
    if (!seriesId || (!coverUrl && !title && !latestChapterNumber)) return;
    try {
      const data = await api.storage.local.get(COVER_CACHE_KEY);
      const cache = data[COVER_CACHE_KEY] || {};
      const prev = cache[seriesId] || {};
      const nextLatest = latestChapterNumber && (!prev.latestChapterNumber || parseFloat(latestChapterNumber) >= parseFloat(prev.latestChapterNumber))
        ? String(latestChapterNumber)
        : (prev.latestChapterNumber || '');
      cache[seriesId] = {
        coverUrl: coverUrl || prev.coverUrl || '',
        title: title || prev.title || '',
        latestChapterNumber: nextLatest,
        updatedAt: Date.now(),
      };
      // Keep cache bounded to 200 entries
      const keys = Object.keys(cache);
      if (keys.length > 200) {
        keys.sort((a, b) => (cache[a].updatedAt || 0) - (cache[b].updatedAt || 0));
        for (let i = 0; i < keys.length - 200; i++) delete cache[keys[i]];
      }
      await api.storage.local.set({ [COVER_CACHE_KEY]: cache });
    } catch {
      // ignore storage quota issues
    }
  }

  async function getCachedSeriesMeta(seriesId) {
    if (!seriesId) return null;
    try {
      const data = await api.storage.local.get(COVER_CACHE_KEY);
      return data[COVER_CACHE_KEY]?.[seriesId] || null;
    } catch {
      return null;
    }
  }

  function isGenericSiteTitle(str) {
    if (!str) return true;
    const s = str.trim().toLowerCase();
    return /^(mangafire|atsumaru|atsu|kagane|webtoonclub|manhwatop|baetoon|untitled series|just a moment\.{0,3}|loading\.{0,3}|home|manga|webtoon|series|read manga online free)$/.test(s);
  }

  function cleanTitle(raw) {
    if (!raw) return '';
    let cleaned = raw
      .replace(/^Read\s+/i, '')
      // Handle "Chapter 30 – Series Title" (WebtoonClub format) by stripping leading chapter prefix
      .replace(/^(?:Chapter|Ch\.?|Episode|Ep\.?)\s*\d+(?:\.\d+)?\s*[-–—|:]\s*/i, '')
      // Handle "Series / Chapter 153" (BaeToon format)
      .replace(/\s*\/\s*(?:Chapter|Ch\.?|Episode|Ep\.?)\s*\d+.*$/i, '')
      .replace(/\s*[-|–—]\s*(Read|MangaFire|Atsumaru|Kagane|WebtoonClub|ManhwaTop|BaeToon|Free|Online|Manga|Webtoon|Korean Manhwa).*$/i, '')
      .replace(/\s*[-|–—]?\s*(Chapter|Ch\.?|Episode|Ep\.?)\s*\d+(\.\d+)?.*$/i, '')
      .replace(/\s+(?:Korean\s+Manhwa|Manhwa|Webtoon)\s+Online\s+Free$/i, '')
      .trim();
    if (isGenericSiteTitle(cleaned)) return '';
    return cleaned;
  }

  function titleFromSlug(slug) {
    if (!slug) return '';
    // Strip leading short alphanumeric ID on mangafire (e.g. "ro8ro-all-class-awakening" or ".dkw")
    const stripped = slug
      .replace(/^[a-z0-9]{4,6}-(?=[a-z])/i, '')
      .replace(/\.[a-z0-9]{2,6}$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (!stripped || stripped.length < 2) return '';
    return stripped.replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function pickSeriesTitle(candidates, fallbackSlug = '') {
    for (const raw of candidates) {
      const cleaned = cleanTitle(raw);
      if (cleaned && !isGenericSiteTitle(cleaned)) return cleaned;
    }
    return titleFromSlug(fallbackSlug) || 'Untitled Series';
  }

  function extractChapterNumber(str, allowBareNumeric = true) {
    if (!str) return '';
    const labeled = str.match(/(?:chapter|ch\.?|ep\.?|episode|bölüm)[-_/\s:#]*(\d+(?:\.\d+)?)/i);
    if (labeled) return labeled[1];
    if (allowBareNumeric) {
      const bare = str.match(/\/(\d+(?:\.\d+)?)(?:\/|#|$|\?)/);
      if (bare && bare[1].length <= 5) return bare[1];
    }
    return '';
  }

  function extractMaxChapterFromDOM(doc = document) {
    let maxNum = -1;
    let maxStr = '';
    const consider = (numStr) => {
      if (!numStr) return;
      const n = parseFloat(numStr);
      if (!Number.isNaN(n) && n >= 0 && n < 50000 && n > maxNum) {
        maxNum = n;
        maxStr = numStr;
      }
    };

    // 1. Reader pill like "Ch. 172 / 172"
    const pill = doc.querySelector('.reader__pill-ch')?.textContent || '';
    const slashMatch = pill.match(/\/\s*(\d+(?:\.\d+)?)/);
    if (slashMatch) consider(slashMatch[1]);

    // 2. Chapter <select> dropdown options
    const selects = doc.querySelectorAll('select');
    for (const sel of selects) {
      const opts = Array.from(sel.options);
      if (opts.length < 2) continue;
      const looksLikeCh = opts.some((o) => /ch|chapter|ep|bölüm|\d+/i.test(o.textContent || ''));
      if (!looksLikeCh) continue;
      for (const o of opts) {
        consider(extractChapterNumber(o.textContent || '', false));
      }
    }

    // 3. Chapter links on series page
    const chapLinks = doc.querySelectorAll('a[href*="/chapter"], a[href*="/read/"], [class*="chapter" i] a');
    let checked = 0;
    for (const a of chapLinks) {
      if (shadowHost && shadowHost.contains(a)) continue;
      if (checked++ > 250) break;
      consider(extractChapterNumber(a.textContent || '', false) || extractChapterNumber(a.getAttribute('href') || '', false));
    }
    return maxStr;
  }

  function getImageSrc(img) {
    if (!img) return '';
    const candidates = [
      img.getAttribute('data-src'),
      img.getAttribute('data-original'),
      img.getAttribute('data-lazy-src'),
      img.getAttribute('data-lazy'),
      img.getAttribute('data-url'),
      img.getAttribute('data-echo'),
      img.getAttribute('data-img'),
      img.currentSrc,
      img.getAttribute('src'),
    ];
    for (const c of candidates) {
      if (
        c &&
        !c.startsWith('data:image/gif') &&
        !c.startsWith('data:image/svg') &&
        !/\/(loading|spinner|placeholder|blank|loader)\b/i.test(c)
      ) {
        return c;
      }
    }
    return '';
  }

  function isLikelyPageImage(img) {
    const src = getImageSrc(img);
    if (!src) return false;
    if (/avatar|logo|favicon|badge|emoji|ads|sponsor|discord|patreon/i.test(src)) {
      if (img.naturalWidth === 0 || img.naturalWidth < 320) return false;
    }
    if (img.naturalWidth > 0 && img.naturalWidth < 200) return false;
    if (img.naturalHeight > 0 && img.naturalHeight < 200) return false;
    const rect = img.getBoundingClientRect();
    // Only reject by layout rect if it's visibly rendered as a small thumbnail
    if (rect.width > 0 && rect.width < 180 && img.naturalWidth === 0) return false;
    return true;
  }

  function isValidCoverUrl(url) {
    if (!url) return false;
    if (url.startsWith('data:image/svg') || url.startsWith('data:image/gif')) return false;
    if (/(logo|favicon|icon|avatar|brand|default[-_]?og|og[-_]?image|share[-_]?img|social|placeholder|banner[-_]?ad|discord|patreon)/i.test(url)) return false;
    return true;
  }

  function resolveUrl(href, base = location.href) {
    if (!href) return '';
    try {
      return new URL(href, base).href;
    } catch {
      return href;
    }
  }

  function extractCoverFromDoc(doc, baseUrl, selectors) {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      if (!el) continue;
      const raw = el.tagName === 'META' ? el.getAttribute('content') : (getImageSrc(el) || el.getAttribute('src'));
      const resolved = resolveUrl(raw, baseUrl);
      if (isValidCoverUrl(resolved)) return resolved;
    }
    return '';
  }

  /**
   * Finds the main portrait series cover in a live SPA DOM (e.g. atsu.moe / kagane.moe)
   * without accidentally picking a wide banner, navbar logo, unloaded icon, or related-manga card.
   */
  function findPortraitCoverInLiveDOM(doc = document, baseUrl = location.href) {
    const h1 = doc.querySelector('h1');
    const imgs = Array.from(doc.querySelectorAll('img')).filter((img) => {
      if (shadowHost && shadowHost.contains(img)) return false;
      if (img.closest('header, nav, footer')) return false;
      const src = getImageSrc(img) || img.getAttribute('src') || '';
      const resolved = resolveUrl(src, baseUrl);
      if (!isValidCoverUrl(resolved)) return false;
      if (!img.complete || img.naturalWidth < 100 || img.naturalHeight < 130) return false;
      if (img.naturalHeight < img.naturalWidth * 1.05) return false;
      return true;
    });

    if (imgs.length > 0) {
      const h1Rect = h1?.getBoundingClientRect();
      const scoreImg = (img) => {
        const inRelated = img.closest('[class*="related" i], [class*="recommend" i], [class*="similar" i], [class*="grid" i], [class*="carousel" i]');
        const penalty = inRelated ? 10000 : 0;
        const r = img.getBoundingClientRect();
        const areaBonus = Math.min(400, (r.width * r.height) / 500);
        const dist = h1Rect ? Math.hypot(r.left - h1Rect.left, r.top - h1Rect.top) : r.top;
        return penalty + dist - areaBonus;
      };
      imgs.sort((a, b) => scoreImg(a) - scoreImg(b));
      const chosen = imgs[0];
      return resolveUrl(getImageSrc(chosen) || chosen.getAttribute('src') || '', baseUrl);
    }

    // Fallback: portrait <canvas> cover (in case a site draws cover onto canvas)
    const canvases = Array.from(doc.querySelectorAll('canvas')).filter((c) => {
      if (shadowHost && shadowHost.contains(c)) return false;
      if (c.closest('header, nav, footer')) return false;
      return c.width >= 100 && c.height >= 130 && c.height >= c.width * 1.05 && !isCanvasBlank(c);
    });
    if (canvases.length > 0) {
      try {
        return canvases[0].toDataURL('image/jpeg', 0.85);
      } catch {
        // ignore tainted canvas
      }
    }
    return '';
  }

  /**
   * Serializes a cover image (including blob: URLs or Cloudflare/Referer-protected same-origin images)
   * into a compact JPEG data URL so library.html/popup.html can always render it cleanly.
   */
  async function serializeCoverToDataUrl(coverUrl, doc = document) {
    if (!coverUrl || !isValidCoverUrl(coverUrl)) return '';
    if (coverUrl.startsWith('data:image/')) return coverUrl;

    const drawToCompactDataUrl = (imgEl) => {
      const maxW = 220;
      const w = imgEl.naturalWidth || imgEl.width || 220;
      const h = imgEl.naturalHeight || imgEl.height || 320;
      const scale = Math.min(1, maxW / w);
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.82);
    };

    // 1. Check if an already-loaded <img> in the DOM matches this URL and isn't tainted
    const existingImg = Array.from(doc.querySelectorAll('img')).find((i) => {
      const s = i.currentSrc || i.src || '';
      return s === coverUrl && i.complete && i.naturalWidth >= 80;
    });
    if (existingImg) {
      try {
        const d = drawToCompactDataUrl(existingImg);
        if (d) return d;
      } catch {
        // cross-origin canvas tainted; continue to fetch / cors attempt
      }
    }

    // 2. If blob: or same-origin URL, fetch with credentials and read via Image + canvas
    try {
      const isSameOrigin = coverUrl.startsWith('blob:') || new URL(coverUrl).origin === location.origin;
      if (isSameOrigin) {
        const resp = await fetch(coverUrl, { credentials: 'include' });
        if (resp.ok) {
          const blob = await resp.blob();
          const objUrl = URL.createObjectURL(blob);
          try {
            const loaded = await new Promise((res, rej) => {
              const im = new Image();
              im.onload = () => res(im);
              im.onerror = rej;
              im.src = objUrl;
            });
            const d = drawToCompactDataUrl(loaded);
            if (d) return d;
          } finally {
            URL.revokeObjectURL(objUrl);
          }
        }
      }
    } catch {
      // ignore
    }

    // 3. Try CORS-enabled cross-origin load
    try {
      const loaded = await new Promise((res, rej) => {
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = coverUrl;
        setTimeout(() => rej(new Error('timeout')), 3500);
      });
      const d = drawToCompactDataUrl(loaded);
      if (d) return d;
    } catch {
      // ignore CORS refusal
    }

    // Fall back to original HTTPS URL (never keep ephemeral blob: URL if serialization failed)
    return coverUrl.startsWith('blob:') ? '' : coverUrl;
  }

  function isCanvasBlank(canvas) {
    if (!canvas || canvas.width < 40 || canvas.height < 40) return true;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return false;
      const pts = [
        [Math.floor(canvas.width * 0.5), Math.floor(canvas.height * 0.5)],
        [Math.floor(canvas.width * 0.25), Math.floor(canvas.height * 0.25)],
        [Math.floor(canvas.width * 0.75), Math.floor(canvas.height * 0.75)],
        [Math.floor(canvas.width * 0.25), Math.floor(canvas.height * 0.75)],
        [Math.floor(canvas.width * 0.75), Math.floor(canvas.height * 0.25)],
      ];
      for (const [x, y] of pts) {
        const d = ctx.getImageData(x, y, 1, 1).data;
        if (d[3] > 0 && (d[0] > 0 || d[1] > 0 || d[2] > 0)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resolves series cover & title for client-side SPAs (mangafire.to, atsu.moe, kagane.moe)
   * by mounting a temporary same-origin hidden iframe if fetch() returns an empty SPA shell.
   */
  function resolveSeriesViaHiddenIframe(seriesUrl, adapter) {
    return new Promise((resolve) => {
      if (!seriesUrl || seriesUrl === location.href) return resolve(null);
      let urlObj;
      try {
        urlObj = new URL(seriesUrl);
        if (urlObj.origin !== location.origin) return resolve(null);
      } catch {
        return resolve(null);
      }

      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:400px;height:600px;opacity:0;pointer-events:none;border:0;';
      iframe.setAttribute('aria-hidden', 'true');
      let settled = false;
      let pollId = null;
      let timeoutId = null;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearInterval(pollId);
        clearTimeout(timeoutId);
        iframe.remove();
        resolve(result);
      };

      timeoutId = setTimeout(() => finish(null), 8500);

      iframe.addEventListener('load', () => {
        let tries = 0;
        pollId = setInterval(async () => {
          tries++;
          try {
            const doc = iframe.contentDocument;
            if (!doc) return;

            // Wait for rendered cover <img> / <canvas> first; only try og:image after ~3.5s
            const selectors = [
              '.title-detail__poster img',
              '.title-detail__banner-img',
              '.manga-detail .poster img',
              '.poster img',
              '.series-cover img',
              'img[alt*="cover" i]',
              'img[alt*="poster" i]',
            ];
            if (tries >= 14) selectors.push('meta[property="og:image"]');

            const coverUrl = extractCoverFromDoc(doc, seriesUrl, selectors)
              || findPortraitCoverInLiveDOM(doc, seriesUrl);

            const titleEl = doc.querySelector('.title-detail__title, .info h1, .manga-title, .series-title, h1[itemprop="name"], main h1, h1');
            const title = pickSeriesTitle([
              titleEl?.textContent?.trim(),
              doc.title,
              doc.querySelector('meta[property="og:title"]')?.getAttribute('content'),
            ]);

            if (coverUrl && isValidCoverUrl(coverUrl)) {
              clearInterval(pollId);
              const serialized = await serializeCoverToDataUrl(coverUrl, doc);
              const latestChapterNumber = extractMaxChapterFromDOM(doc);
              finish({
                coverUrl: serialized || coverUrl,
                title: isGenericSiteTitle(title) ? '' : title,
                latestChapterNumber,
              });
              return;
            }
          } catch {
            finish(null);
          }
          if (tries >= 28) finish(null);
        }, 250);
      });

      iframe.src = seriesUrl;
      document.documentElement.appendChild(iframe);
    });
  }

  async function fetchSeriesCoverAndTitle(meta, adapter) {
    if (adapter?.fetchSeriesMeta) {
      try {
        const apiMeta = await adapter.fetchSeriesMeta(new URL(location.href));
        if (apiMeta && isValidCoverUrl(apiMeta.coverUrl)) return apiMeta;
      } catch {
        // fall through
      }
    }
    if (!meta?.seriesUrl || meta.seriesUrl === location.href) return null;

    // 1. Fast SSR HTML fetch attempt
    try {
      const resp = await fetch(meta.seriesUrl, { credentials: 'include' });
      if (resp.ok) {
        const html = await resp.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const coverUrl = extractCoverFromDoc(doc, meta.seriesUrl, [
          'meta[property="og:image"]',
          'meta[name="twitter:image"]',
          '.title-detail__poster img',
          '.manga-detail .poster img',
          '.info .poster img',
          '.poster img',
          '.manga-poster img',
          '.series-cover img',
          'img[itemprop="image"]',
          'img[alt*="cover" i]',
        ]);
        const titleEl = doc.querySelector('.title-detail__title, .info h1, .manga-title, .series-title, h1[itemprop="name"], main h1, h1');
        const title = pickSeriesTitle([
          titleEl?.textContent?.trim(),
          doc.title,
          doc.querySelector('meta[property="og:title"]')?.getAttribute('content'),
        ]);
        if (coverUrl && isValidCoverUrl(coverUrl)) {
          return { coverUrl, title: isGenericSiteTitle(title) ? '' : title };
        }
      }
    } catch {
      // ignore and try iframe
    }

    // 2. SPA fallback: resolve via same-origin hidden iframe
    return resolveSeriesViaHiddenIframe(meta.seriesUrl, adapter);
  }

  /**
   * Pre-caches cover & title from series cards on home/browse/search pages
   * so opening any chapter directly already has the exact cover & title.
   */
  async function cacheVisibleSeriesCards(adapter) {
    const anchors = Array.from(document.querySelectorAll('a[href*="/title/"], a[href*="/title-detail/"], a[href*="/manga/"], a[href*="/manhwa/"], a[href*="/webtoon/"], a[href*="/series/"]'));
    let cachedCount = 0;
    for (const a of anchors) {
      if (shadowHost && shadowHost.contains(a)) continue;
      if (cachedCount >= 60) break;
      const href = a.getAttribute('href');
      if (!href || /chapter|\/read\/|chapter-detail/i.test(href)) continue;
      const img = a.querySelector('img');
      if (!img) continue;
      const coverUrl = resolveUrl(getImageSrc(img) || img.getAttribute('src') || '');
      if (!isValidCoverUrl(coverUrl)) continue;

      let linkUrl;
      try {
        linkUrl = new URL(href, location.origin);
      } catch {
        continue;
      }
      const seriesId = adapter.getSeriesId(linkUrl);
      const rawTitle = img.getAttribute('alt')
        || a.getAttribute('title')
        || a.querySelector('[class*="title" i], h3, h4, p, span:last-child')?.textContent
        || '';
      const title = cleanTitle(rawTitle);
      const cardLatest = extractChapterNumber(a.textContent || '', false);
      if (seriesId && coverUrl) {
        cachedCount++;
        const serialized = await serializeCoverToDataUrl(coverUrl, document);
        cacheCover(seriesId, serialized || coverUrl, title, cardLatest);
      }
    }
  }

  function findLargestImageContainer(root = document.body) {
    const imgs = Array.from(root.querySelectorAll('img')).filter((img) => {
      if (shadowHost && shadowHost.contains(img)) return false;
      return isLikelyPageImage(img);
    });
    const canvases = Array.from(root.querySelectorAll('canvas')).filter((c) => {
      if (shadowHost && shadowHost.contains(c)) return false;
      const r = c.getBoundingClientRect();
      return (c.width >= 200 || r.width >= 200) && (c.height >= 200 || r.height >= 200);
    });

    const elements = [...imgs, ...canvases];
    if (elements.length === 0) return [];

    if (elements.length <= 3) return elements;

    const containerCounts = new Map();
    for (const el of elements) {
      let p = el.parentElement;
      for (let depth = 0; depth < 4 && p; depth++) {
        containerCounts.set(p, (containerCounts.get(p) || 0) + 1);
        p = p.parentElement;
      }
    }

    let bestContainer = null;
    let bestScore = 0;
    for (const [container, count] of containerCounts.entries()) {
      if (container === document.body || container === document.documentElement) continue;
      if (count > bestScore) {
        bestScore = count;
        bestContainer = container;
      }
    }

    if (bestContainer && bestScore >= 2) {
      return elements.filter((el) => bestContainer.contains(el));
    }
    return elements;
  }

  function findPrevNextLinks(customSelectors = {}) {
    let prevUrl = '';
    let nextUrl = '';
    let prevAction = null;
    let nextAction = null;

    const prevSel = customSelectors.prev || [
      'a[rel="prev"]',
      '.prev-chap a', 'a.prev-chap', '.chap-nav .prev', 'a[data-action="prev"]',
      'a[title*="prev" i]', 'a[aria-label*="prev" i]',
      'a[class*="prev" i]',
    ];
    const nextSel = customSelectors.next || [
      'a[rel="next"]',
      '.next-chap a', 'a.next-chap', '.chap-nav .next', 'a[data-action="next"]',
      'a[title*="next" i]', 'a[aria-label*="next" i]',
      'a[class*="next" i]',
    ];

    for (const sel of prevSel) {
      const el = document.querySelector(sel);
      if (el && el.href && el.href !== location.href && !el.classList.contains('disabled')) {
        prevUrl = el.href;
        break;
      }
    }
    for (const sel of nextSel) {
      const el = document.querySelector(sel);
      if (el && el.href && el.href !== location.href && !el.classList.contains('disabled')) {
        nextUrl = el.href;
        break;
      }
    }

    // Anchor text / aria-label / title fallback
    if (!prevUrl || !nextUrl) {
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      for (const a of anchors) {
        if (!a.href || a.href === location.href || a.href.startsWith('javascript:')) continue;
        const metaText = `${a.textContent || ''} ${a.getAttribute('aria-label') || ''} ${a.getAttribute('title') || ''}`.trim().toLowerCase();
        if (!prevUrl && /\b(prev|previous|prev chapter|previous chapter|önceki)\b/i.test(metaText)) {
          prevUrl = a.href;
        }
        if (!nextUrl && /\b(next|next chapter|sonraki)\b/i.test(metaText)) {
          nextUrl = a.href;
        }
      }
    }

    // Chapter-number link matching fallback (e.g. current is Ch. 42 -> find link to Ch. 43 / Ch. 41)
    const curChapStr = extractChapterNumber(location.pathname) || extractChapterNumber(document.title);
    const curChap = curChapStr ? parseFloat(curChapStr) : NaN;
    if ((!prevUrl || !nextUrl) && !Number.isNaN(curChap)) {
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      for (const a of anchors) {
        if (!a.href || a.href === location.href) continue;
        if (!/\/(read|chapter|ch|ep)/i.test(a.href)) continue;
        const nStr = extractChapterNumber(a.pathname || a.href);
        const n = nStr ? parseFloat(nStr) : NaN;
        if (Number.isNaN(n)) continue;
        if (!nextUrl && n > curChap && n <= curChap + 1.5) {
          nextUrl = a.href;
        }
        if (!prevUrl && n < curChap && n >= curChap - 1.5) {
          prevUrl = a.href;
        }
      }
    }

    // <select> chapter dropdown fallback
    if (!prevUrl || !nextUrl) {
      const selects = Array.from(document.querySelectorAll('select'));
      for (const sel of selects) {
        const opts = Array.from(sel.options);
        if (opts.length < 2) continue;
        const looksLikeChapters = opts.some((o) => /ch|chapter|ep|bölüm|\d+/i.test(o.textContent || ''));
        if (!looksLikeChapters) continue;
        const idx = sel.selectedIndex;
        if (idx < 0) continue;

        // Detect ascending vs descending chapter order
        const firstNum = parseFloat(extractChapterNumber(opts[0]?.textContent || '') || '0');
        const lastNum = parseFloat(extractChapterNumber(opts[opts.length - 1]?.textContent || '') || '0');
        const descending = firstNum > lastNum;

        const nextIdx = descending ? idx - 1 : idx + 1;
        const prevIdx = descending ? idx + 1 : idx - 1;

        if (!nextUrl && !nextAction && nextIdx >= 0 && nextIdx < opts.length) {
          const val = opts[nextIdx].value;
          if (/^https?:\/\/|^\//i.test(val)) nextUrl = resolveUrl(val);
          else nextAction = () => { sel.selectedIndex = nextIdx; sel.dispatchEvent(new Event('change', { bubbles: true })); };
        }
        if (!prevUrl && !prevAction && prevIdx >= 0 && prevIdx < opts.length) {
          const val = opts[prevIdx].value;
          if (/^https?:\/\/|^\//i.test(val)) prevUrl = resolveUrl(val);
          else prevAction = () => { sel.selectedIndex = prevIdx; sel.dispatchEvent(new Event('change', { bubbles: true })); };
        }
        break;
      }
    }

    // SPA <button> fallback (mangafire.to / atsu.moe / kagane.moe)
    if ((!prevUrl && !prevAction) || (!nextUrl && !nextAction)) {
      const buttons = Array.from(document.querySelectorAll('button:not(:disabled)'));
      for (const btn of buttons) {
        if (shadowHost && shadowHost.contains(btn)) continue;
        if (btn.classList.contains('disabled') || btn.getAttribute('aria-disabled') === 'true') continue;
        const txt = `${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.trim().toLowerCase();
        if (/\bnone\b/i.test(txt)) continue;
        if (!prevUrl && !prevAction && /\b(prev|previous|prev chapter|previous chapter)\b/i.test(txt)) {
          prevAction = () => btn.click();
        }
        if (!nextUrl && !nextAction && /\b(next|next chapter)\b/i.test(txt)) {
          nextAction = () => btn.click();
        }
      }
    }

    return { prevUrl, nextUrl, prevAction, nextAction };
  }

  /* -------------------------------------------------------------------------- */
  /*  Site Adapters (Priority: mangafire.to, atsu.moe, kagane.moe + Universal)  */
  /* -------------------------------------------------------------------------- */

  const MangaFireAdapter = {
    name: 'MangaFire',
    matches(url) {
      return /(^|\.)mangafire\.to$/i.test(url.hostname);
    },
    isSeriesPage(url) {
      return (/^\/title\/[^/]+\/?$/i.test(url.pathname) || /^\/manga\/[^/]+\/?$/i.test(url.pathname));
    },
    isReaderPage(url) {
      return /^\/title\/[^/]+\/chapter\/\d+/i.test(url.pathname) || /^\/read\/[^/]+/i.test(url.pathname);
    },
    getChapterIdentity(url) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    },
    getSeriesId(url) {
      const m = url.pathname.match(/^\/(?:title|manga|read)\/([^/]+)/i);
      return m ? `mangafire:${m[1]}` : `mangafire:${url.pathname}`;
    },
    getSeriesUrl(url) {
      const m = url.pathname.match(/^\/(title|manga|read)\/([^/]+)/i);
      if (!m) return url.href;
      const prefix = m[1] === 'title' ? 'title' : 'manga';
      return `${url.origin}/${prefix}/${m[2]}`;
    },
    extractMetadata(url) {
      const isSeries = this.isSeriesPage(url);
      const slug = (url.pathname.match(/^\/(?:title|manga|read)\/([^/]+)/i) || [])[1] || '';
      const titleEl = document.querySelector('.title-detail__title, .info h1, .manga-title, h1[itemprop="name"], main h1, h1');
      const coverUrl = isSeries
        ? (extractCoverFromDoc(document, url.href, [
            '.title-detail__poster img',
            '.title-detail__banner-img',
            'meta[property="og:image"]',
            '.manga-detail .poster img',
            '.info .poster img',
            '.poster img',
            '.manga-poster img',
          ]) || findPortraitCoverInLiveDOM(document, url.href))
        : '';

      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        document.title,
        document.querySelector('meta[property="og:title"]')?.content,
      ], slug);

      const pillText = document.querySelector('.reader__pill-ch')?.textContent || '';
      const chapterNum = extractChapterNumber(pillText, false)
        || extractChapterNumber(document.title, false)
        || extractChapterNumber(url.pathname, true);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;

      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: 'MangaFire',
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      const specific = Array.from(document.querySelectorAll('.reader__page img, img.reader-img, .pages .page img, .page-img img, main .pages img, #pages img, .pages canvas'))
        .filter((el) => !shadowHost?.contains(el));
      if (specific.length > 0) return specific.filter((el) => el.tagName === 'CANVAS' || getImageSrc(el));
      return findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks({
        prev: ['.chap-nav a.prev', 'a.prev-chap', 'a[data-action="prev"]', '.chapter-nav a:first-child'],
        next: ['.chap-nav a.next', 'a.next-chap', 'a[data-action="next"]', '.chapter-nav a:last-child'],
      });
    },
  };

  const AtsumaruAdapter = {
    name: 'Atsumaru',
    matches(url) {
      return /(^|\.)atsu\.moe$/i.test(url.hostname);
    },
    isSeriesPage(url) {
      return /^\/manga\/[^/]+/i.test(url.pathname);
    },
    isReaderPage(url) {
      return /^\/read\/[^/]+/i.test(url.pathname);
    },
    getChapterIdentity(url) {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] === 'read') {
        if (parts[1] === 's1' && parts.length >= 4) return `${url.origin}/${parts.slice(0, 4).join('/')}`;
        if (parts.length >= 3) return `${url.origin}/${parts.slice(0, 3).join('/')}`;
      }
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    },
    getSeriesId(url) {
      const parts = url.pathname.split('/').filter(Boolean);
      const slug = parts[1] === 's1' && parts[2] ? parts[2] : (parts[1] || url.pathname);
      return `atsu:${slug}`;
    },
    getSeriesUrl(url) {
      const domLink = document.querySelector('a[href*="/manga/"]');
      if (domLink && domLink.href && !/\/read\//i.test(domLink.href)) {
        return domLink.href;
      }
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[1] === 's1' && parts[2]) return `${url.origin}/manga/s1/${parts[2]}`;
      return parts[1] ? `${url.origin}/manga/${parts[1]}` : url.href;
    },
    async fetchSeriesMeta(url) {
      const parts = url.pathname.split('/').filter(Boolean);
      const id = parts[1] === 's1' ? parts[2] : parts[1];
      if (!id) return null;
      const resp = await fetch(`${url.origin}/api/manga/page?id=${encodeURIComponent(id)}`, { credentials: 'include' });
      if (!resp.ok) return null;
      const data = await resp.json();
      const manga = data?.mangaPage || data?.manga || data;
      const posterObj = manga?.poster || manga?.cover || manga?.thumbnail;
      const rawPoster = typeof posterObj === 'string'
        ? posterObj
        : (posterObj?.image || posterObj?.url || posterObj?.large || posterObj?.medium || posterObj?.path || manga?.coverUrl || '');
      let coverUrl = '';
      if (typeof rawPoster === 'string' && rawPoster) {
        if (rawPoster.startsWith('http')) coverUrl = rawPoster;
        else if (rawPoster.startsWith('/')) coverUrl = `https://cdn.atsu.moe${rawPoster}`;
        else coverUrl = `https://cdn.atsu.moe/static/${rawPoster.replace(/^static\//, '')}`;
      }
      const title = pickSeriesTitle([manga?.title, manga?.englishTitle]);
      const chaptersList = data?.chapters || manga?.chapters || [];
      let maxChap = -1;
      let latestChapterNumber = '';
      if (Array.isArray(chaptersList)) {
        for (const c of chaptersList) {
          const nStr = String(c?.number ?? c?.chapter ?? extractChapterNumber(c?.title || '', false) ?? '');
          const n = parseFloat(nStr);
          if (!Number.isNaN(n) && n > maxChap) {
            maxChap = n;
            latestChapterNumber = nStr;
          }
        }
      }
      return {
        coverUrl: isValidCoverUrl(coverUrl) ? coverUrl : '',
        title: isGenericSiteTitle(title) ? '' : title,
        latestChapterNumber,
      };
    },
    extractMetadata(url) {
      const titleEl = document.querySelector('[data-testid="manga-title"], main h1, h1');
      const seriesLink = document.querySelector('a[href*="/manga/"]');
      const isSeries = this.isSeriesPage(url);
      const coverUrl = isSeries
        ? (extractCoverFromDoc(document, url.href, [
            'img[alt*="cover" i]',
            'img[alt*="poster" i]',
            'img[src*="posters"]',
            'img[src*="covers"]',
          ]) || findPortraitCoverInLiveDOM(document, url.href))
        : '';
      const parts = url.pathname.split('/').filter(Boolean);
      const slug = parts[1] === 's1' ? parts[2] : '';
      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        seriesLink?.textContent?.trim(),
        document.title,
        document.querySelector('meta[property="og:title"]')?.content,
      ], slug);
      const chapterEl = document.querySelector('[data-testid="chapter-title"], .chapter-title, select option:checked');
      const chapterNum = extractChapterNumber(chapterEl?.textContent || '', false)
        || extractChapterNumber(document.title, false)
        || extractChapterNumber(url.pathname, true);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;
      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: 'Atsumaru',
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      const specific = Array.from(document.querySelectorAll('main img, [class*="reader" i] img, [class*="page" i] img, canvas'))
        .filter((el) => !shadowHost?.contains(el));
      const valid = specific.filter((el) => el.tagName === 'CANVAS' || isLikelyPageImage(el));
      return valid.length > 0 ? valid : findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks();
    },
  };

  const KaganeAdapter = {
    name: 'Kagane',
    matches(url) {
      return /(^|\.)kagane\.(moe|to|org|si)$/i.test(url.hostname);
    },
    isSeriesPage(url) {
      return (/^\/(series|manga)\/[^/]+$/i.test(url.pathname) || /^\/series\/[^/]+\/[^/]+$/i.test(url.pathname))
        && !/chapter|read/i.test(url.pathname);
    },
    isReaderPage(url) {
      return /\/(read|chapter|ch)\b/i.test(url.pathname) || /\/series\/[^/]+\/[^/]+\/[^/]+/i.test(url.pathname);
    },
    getChapterIdentity(url) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    },
    getSeriesId(url) {
      const m = url.pathname.match(/^\/(?:series|manga|read)\/([^/]+)/i);
      return m ? `kagane:${m[1]}` : `kagane:${url.pathname}`;
    },
    getSeriesUrl(url) {
      const domLink = document.querySelector('a[href*="/series/"], a[href*="/manga/"]');
      if (domLink && domLink.href && !/chapter|\/read/i.test(domLink.pathname)) {
        return domLink.href;
      }
      const m = url.pathname.match(/^\/(?:series|manga|read)\/([^/]+)/i);
      return m ? `${url.origin}/series/${m[1]}` : url.href;
    },
    extractMetadata(url) {
      const titleEl = document.querySelector('.series-title, [class*="title" i] h1, main h1, h1');
      const seriesLink = document.querySelector('a[href*="/series/"], a[href*="/manga/"]');
      const isSeries = this.isSeriesPage(url);
      const coverUrl = isSeries
        ? (extractCoverFromDoc(document, url.href, [
            '.series-cover img',
            'img[alt*="cover" i]',
            'img[alt*="poster" i]',
          ]) || findPortraitCoverInLiveDOM(document, url.href))
        : '';
      const parts = url.pathname.split('/').filter(Boolean);
      const slug = parts[2] && !/chapter|read/i.test(parts[2]) ? parts[2] : '';
      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        seriesLink?.textContent?.trim(),
        document.title,
        document.querySelector('meta[property="og:title"]')?.content,
      ], slug);
      const chapterNum = extractChapterNumber(document.title, false)
        || extractChapterNumber(url.pathname, true);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;
      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: 'Kagane',
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      // Kagane renders pages via <canvas>, blob: <img>, or virtualized reader containers anywhere in body
      const canvases = Array.from(document.querySelectorAll('canvas')).filter((c) => {
        if (shadowHost?.contains(c)) return false;
        const r = c.getBoundingClientRect();
        return (c.width === 0 || c.width >= 150 || r.width >= 150);
      });
      const imgs = Array.from(document.querySelectorAll('[class*="reader" i] img, [class*="chapter" i] img, [class*="page" i] img, main img, article img'))
        .filter((el) => !shadowHost?.contains(el) && isLikelyPageImage(el));
      if (canvases.length > 0 && imgs.length === 0) return canvases;
      if (imgs.length > 0 && canvases.length === 0) return imgs;
      if (canvases.length + imgs.length > 0) {
        // Return in DOM document order
        const combined = [...canvases, ...imgs];
        combined.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
        return combined;
      }
      return findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks();
    },
  };

  const WebtoonClubAdapter = {
    name: 'WebtoonClub',
    matches(url) {
      return /(^|\.)webtoonclub\.com$/i.test(url.hostname);
    },
    isSeriesPage(url) {
      return /^\/webtoon\/[^/]+\/?$/i.test(url.pathname);
    },
    isReaderPage(url) {
      return /^\/webtoon\/[^/]+\/chapter\/[^/]+/i.test(url.pathname);
    },
    getChapterIdentity(url) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    },
    getSeriesId(url) {
      const m = url.pathname.match(/^\/webtoon\/([^/]+)/i);
      return m ? `webtoonclub:${m[1]}` : `webtoonclub:${url.pathname}`;
    },
    getSeriesUrl(url) {
      const m = url.pathname.match(/^\/webtoon\/([^/]+)/i);
      return m ? `${url.origin}/webtoon/${m[1]}` : url.href;
    },
    extractMetadata(url) {
      const slug = (url.pathname.match(/^\/webtoon\/([^/]+)/i) || [])[1] || '';
      const isSeries = this.isSeriesPage(url);
      const titleEl = isSeries ? document.querySelector('main h1, h1') : null;
      const seriesLink = Array.from(document.querySelectorAll('a[href*="/webtoon/"]'))
        .find((a) => !/\/chapter\//i.test(a.getAttribute('href') || '') && (a.textContent || '').trim().length > 1 && !/^back to\b/i.test((a.textContent || '').trim()));
      const coverUrl = extractCoverFromDoc(document, url.href, [
        'meta[property="og:image"]',
        'img[src*="/uploads/covers/"]',
      ]) || (isSeries ? findPortraitCoverInLiveDOM(document, url.href) : '');
      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        seriesLink?.textContent?.trim(),
        document.title,
      ], slug);
      const chapterNum = extractChapterNumber(url.pathname, false) || extractChapterNumber(document.title, false);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;
      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: 'WebtoonClub',
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      const specific = Array.from(document.querySelectorAll('img[src*="/uploads/chapters/"]'))
        .filter((el) => !shadowHost?.contains(el));
      if (specific.length > 0) return specific;
      return findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks();
    },
  };

  const ManhwaTopAdapter = {
    name: 'ManhwaTop',
    matches(url) {
      return /(^|\.)manhwatop\.com$/i.test(url.hostname);
    },
    isSeriesPage(url) {
      return /^\/manga\/[^/]+\/?$/i.test(url.pathname);
    },
    isReaderPage(url) {
      return /^\/manga\/[^/]+\/[^/]+/i.test(url.pathname);
    },
    getChapterIdentity(url) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    },
    getSeriesId(url) {
      const m = url.pathname.match(/^\/manga\/([^/]+)/i);
      return m ? `manhwatop:${m[1]}` : `manhwatop:${url.pathname}`;
    },
    getSeriesUrl(url) {
      const m = url.pathname.match(/^\/manga\/([^/]+)/i);
      return m ? `${url.origin}/manga/${m[1]}/` : url.href;
    },
    extractMetadata(url) {
      const slug = (url.pathname.match(/^\/manga\/([^/]+)/i) || [])[1] || '';
      const isSeries = this.isSeriesPage(url);
      const titleEl = document.querySelector('.post-title h1, #chapter-heading, ol.breadcrumb li a[href*="/manga/"]');
      const coverUrl = extractCoverFromDoc(document, url.href, [
        '.summary_image img',
        'meta[property="og:image"]',
      ]) || (isSeries ? findPortraitCoverInLiveDOM(document, url.href) : '');
      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        document.title,
      ], slug);
      const chapterNum = extractChapterNumber(url.pathname, false) || extractChapterNumber(document.title, false);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;
      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: 'ManhwaTop',
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      const specific = Array.from(document.querySelectorAll('.reading-content img.wp-manga-chapter-img, .reading-content img, .page-break img'))
        .filter((el) => !shadowHost?.contains(el) && getImageSrc(el));
      if (specific.length > 0) return specific;
      return findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks({
        prev: ['.nav-previous a.prev_page', 'a.prev_page'],
        next: ['.nav-next a.next_page', 'a.next_page'],
      });
    },
  };

  const BaeToonAdapter = {
    name: 'BaeToon',
    matches(url) {
      return /(^|\.)baetoon\.com$/i.test(url.hostname);
    },
    isSeriesPage(url) {
      return /^\/title-detail\/[^/]+\/?$/i.test(url.pathname);
    },
    isReaderPage(url) {
      return /^\/chapter-detail\/[^/]+\/?$/i.test(url.pathname);
    },
    getChapterIdentity(url) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    },
    getSeriesId(url) {
      const m = url.pathname.match(/^\/title-detail\/([^/]+)/i);
      if (m) return `baetoon:${m[1]}`;
      const domLink = document.querySelector('a[href*="/title-detail/"]');
      if (domLink) {
        const dm = (domLink.getAttribute('href') || '').match(/\/title-detail\/([^/?#]+)/i);
        if (dm) return `baetoon:${dm[1]}`;
      }
      return `baetoon:${url.pathname}`;
    },
    getSeriesUrl(url) {
      if (this.isSeriesPage(url)) return `${url.origin}${url.pathname}`;
      const domLink = document.querySelector('a[href*="/title-detail/"]');
      if (domLink && domLink.href) return domLink.href;
      return url.href;
    },
    extractMetadata(url) {
      const isSeries = this.isSeriesPage(url);
      const titleEl = document.querySelector('main h1, h1');
      const seriesLink = document.querySelector('a[href*="/title-detail/"]');
      const coverUrl = extractCoverFromDoc(document, url.href, [
        'meta[property="og:image"]',
        'img[src*="/covers/"]',
      ]) || (isSeries ? findPortraitCoverInLiveDOM(document, url.href) : '');
      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        seriesLink?.textContent?.trim(),
        document.title,
      ]);
      const chapterNum = extractChapterNumber(titleEl?.textContent || '', false)
        || extractChapterNumber(document.title, false);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;
      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: 'BaeToon',
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      const specific = Array.from(document.querySelectorAll('img[src*="/storage/"]'))
        .filter((el) => !shadowHost?.contains(el));
      if (specific.length > 0) return specific;
      return findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks();
    },
  };

  function isBrowseOrHomePath(pathname) {
    const p = (pathname || '/').replace(/\/+$/, '') || '/';
    if (p === '/') return true;
    return /^\/(home|index|latest|popular|trending|search|filter|browse|genre|genres|tag|tags|ranking|rankings|bookmark|bookmarks|history|library|users|account|webtoons|comics|mangas|manhwas|series|titles|directory)(\/|$)/i.test(p)
      && !/\/(chapter|read|episode|viewer|ch[-_])/i.test(p);
  }

  const UniversalAdapter = {
    name: 'Universal',
    matches() {
      return true;
    },
    isSeriesPage(url) {
      if (isBrowseOrHomePath(url.pathname)) return false;
      if (/\/(chapter|chapter-detail|read|episode|viewer|ch[-_]?\d)/i.test(url.pathname)) return false;
      if (/^\/(manga|manhwa|manhua|series|comic|webtoon|toon|title|title-detail|detail|book|story|work)\/[^/]+(?:\/(?:info|chapters?|details?))?\/?$/i.test(url.pathname)) {
        return true;
      }
      // DOM-level detail/info page guard: >= 3 chapter links and no tall unlinked comic panels
      const chapLinks = document.querySelectorAll('a[href*="/chapter"], a[href*="/read/"], a[href*="/chapter-detail/"], a[href*="ch-"]').length;
      if (chapLinks >= 3) {
        const unlinkedPanels = Array.from(document.querySelectorAll('img')).filter((img) => {
          if (shadowHost?.contains(img) || img.closest('a')) return false;
          return img.naturalWidth >= 450 && img.naturalHeight >= 550;
        });
        if (unlinkedPanels.length < 3) return true;
      }
      return false;
    },
    isReaderPage(url) {
      if (isBrowseOrHomePath(url.pathname) || this.isSeriesPage(url)) return false;
      const urlSignal = /(\/read\/|\/chapter|\/chapter-detail\/|\/ch[-_]?\d|\/episode|\/viewer|chapter=\d)/i.test(url.href);
      if (urlSignal) return true;
      // Strict DOM heuristic: >= 4 unlinked large comic panels (never card thumbnails wrapped in <a>!)
      const pages = findLargestImageContainer().filter((el) => {
        if (el.tagName === 'CANVAS') return el.width >= 350 && el.height >= 400;
        if (el.closest('a')) return false;
        const r = el.getBoundingClientRect();
        const w = el.naturalWidth || r.width;
        const h = el.naturalHeight || r.height;
        return w >= 420 && h >= 480;
      });
      return pages.length >= 4;
    },
    getChapterIdentity(url) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}`;
    },
    getSeriesId(url) {
      const parts = url.pathname.split('/').filter(Boolean);
      const slug = parts.slice(0, 2).join('/') || url.hostname;
      return `${url.hostname}:${slug}`;
    },
    getSeriesUrl(url) {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 2) return `${url.origin}/${parts[0]}/${parts[1]}`;
      return url.origin;
    },
    extractMetadata(url) {
      const titleEl = document.querySelector('h1, .entry-title, .manga-title, .series-title');
      const isSeries = this.isSeriesPage(url);
      const coverUrl = isSeries
        ? (extractCoverFromDoc(document, url.href, [
            'meta[property="og:image"]',
            '.thumb img',
            '.poster img',
            '.cover img',
          ]) || findPortraitCoverInLiveDOM(document, url.href))
        : '';
      const parts = url.pathname.split('/').filter(Boolean);
      const slug = parts[1] || parts[0] || '';
      const title = pickSeriesTitle([
        titleEl?.textContent?.trim(),
        document.title,
        document.querySelector('meta[property="og:title"]')?.content,
      ], slug);
      const chapterNum = extractChapterNumber(document.title, false) || extractChapterNumber(url.pathname, true);
      const latestChapterNumber = extractMaxChapterFromDOM(document) || chapterNum;
      return {
        id: this.getSeriesId(url),
        title,
        coverUrl: coverUrl || '',
        sourceName: url.hostname.replace(/^www\./, ''),
        sourceHost: url.hostname,
        seriesUrl: this.getSeriesUrl(url),
        lastChapterUrl: url.href,
        lastChapterNumber: chapterNum,
        lastChapterTitle: chapterNum ? `Chapter ${chapterNum}` : '',
        latestChapterNumber,
      };
    },
    extractPages() {
      return findLargestImageContainer();
    },
    extractNav() {
      return findPrevNextLinks();
    },
  };

  function getAdapter(url = new URL(location.href)) {
    const priority = [
      MangaFireAdapter,
      AtsumaruAdapter,
      KaganeAdapter,
      WebtoonClubAdapter,
      ManhwaTopAdapter,
      BaeToonAdapter,
    ];
    return priority.find((a) => a.matches(url)) || UniversalAdapter;
  }

  /* -------------------------------------------------------------------------- */
  /*  SVG Icons (Crisp 1.5px Stroke)                                            */
  /* -------------------------------------------------------------------------- */

  const ICONS = {
    back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`,
    prev: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
    next: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>`,
    pause: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
    library: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>`,
    settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    fullscreen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
    top: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>`,
  };

  /* -------------------------------------------------------------------------- */
  /*  Reader State & Controller                                                 */
  /* -------------------------------------------------------------------------- */

  let state = {
    isOpen: false,
    activeChapterKey: '',
    settings: { ...DEFAULT_SETTINGS },
    meta: null,
    nav: { prevUrl: '', nextUrl: '' },
    pages: [],       // { key, type: 'img'|'canvas', src?, sourceEl, targetNode, drawnDone }
    currentPage: 1,
    scrollPercent: 0,
    autoScrolling: false,
    drawerOpen: false,
    hudHidden: false,
  };

  let pageRecordMap = new WeakMap();
  let seenSrcSet = new Set();

  let shadowHost = null;
  let shadowRoot = null;
  let pillHost = null;
  let domObserver = null;
  let preloaderTimer = null;
  let syncInterval = null;
  let autoScrollRaf = null;
  let lastFrameTime = 0;
  let hudTimer = null;
  let progressDebounce = null;
  let hideScrollStyle = null;

  async function loadSettings() {
    const res = await sendBg({ type: 'GET_SETTINGS' });
    if (res?.ok && res.settings) {
      state.settings = { ...DEFAULT_SETTINGS, ...res.settings };
    }
    return state.settings;
  }

  async function updateSettings(partial) {
    state.settings = { ...state.settings, ...partial };
    applyVisualSettings();
    await sendBg({ type: 'SAVE_SETTINGS', payload: partial });
  }

  function applyVisualSettings() {
    if (!shadowRoot) return;
    const root = shadowRoot.querySelector('.t-root');
    const pagesEl = shadowRoot.querySelector('.t-pages');
    if (!root || !pagesEl) return;

    root.setAttribute('data-theme', state.settings.theme || 'obsidian');
    pagesEl.setAttribute('data-mode', state.settings.readingMode || 'webtoon');

    const widthVal = state.settings.readerWidthUnit === '%'
      ? `${state.settings.readerWidthPercent}%`
      : `${state.settings.readerWidth}px`;
    root.style.setProperty('--t-reader-width', widthVal);
    root.style.setProperty('--t-brightness', `${(state.settings.brightness ?? 100) / 100}`);
    root.style.setProperty('--t-warmth', `${(state.settings.warmth ?? 0) / 100}`);
    root.style.setProperty('--t-page-gap', `${state.settings.pageGap ?? 16}px`);

    // Sync drawer controls if open
    const wVal = shadowRoot.getElementById('t-width-val');
    if (wVal) wVal.textContent = widthVal;
    const wRange = shadowRoot.getElementById('t-width-range');
    if (wRange && state.settings.readerWidthUnit === 'px') {
      wRange.value = String(state.settings.readerWidth);
    }
    const sVal = shadowRoot.getElementById('t-speed-val');
    if (sVal) sVal.textContent = `${Number(state.settings.autoScrollSpeed).toFixed(1)}x`;
    const sRange = shadowRoot.getElementById('t-speed-range');
    if (sRange) sRange.value = String(state.settings.autoScrollSpeed);
  }

  function removeFloatingPill() {
    if (pillHost) {
      pillHost.remove();
      pillHost = null;
    }
  }

  function showFloatingPill() {
    if (state.isOpen || pillHost) return;
    pillHost = document.createElement('div');
    pillHost.id = 'tooner-pill-host';
    const sr = pillHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .t-pill {
        position: fixed; bottom: 20px; right: 20px; z-index: 2147483647;
        display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 15px;
        border-radius: 999px; background: #0b0b0f; color: #f4f4f6;
        border: 1px solid rgba(255,255,255,0.16); box-shadow: 0 10px 30px rgba(0,0,0,0.45);
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        font-size: 12px; font-weight: 600; cursor: pointer;
        transition: transform 150ms ease, border-color 150ms ease;
      }
      .t-pill:hover { transform: translateY(-2px); border-color: #ff5c35; }
      .t-dot { width: 8px; height: 8px; border-radius: 2px; background: #ff5c35; }
    `;
    const btn = document.createElement('button');
    btn.className = 't-pill';
    btn.innerHTML = `<span class="t-dot"></span><span>Tooner Reader</span>`;
    btn.addEventListener('click', () => openReader(true));
    sr.appendChild(style);
    sr.appendChild(btn);
    document.documentElement.appendChild(pillHost);
  }

  /* -------------------------------------------------------------------------- */
  /*  Auto-Scroll Loop                                                          */
  /* -------------------------------------------------------------------------- */

  function stopAutoScroll() {
    state.autoScrolling = false;
    if (autoScrollRaf) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }
    updateAutoScrollUI();
  }

  function startAutoScroll() {
    if (!state.isOpen) return;
    state.autoScrolling = true;
    lastFrameTime = performance.now();
    updateAutoScrollUI();

    const step = (now) => {
      if (!state.autoScrolling || !state.isOpen) return;
      const dt = Math.min((now - lastFrameTime) / 1000, 0.1);
      lastFrameTime = now;

      const viewport = shadowRoot?.querySelector('.t-viewport');
      if (viewport) {
        const pxPerSec = (state.settings.autoScrollSpeed || 2.0) * 115;
        viewport.scrollTop += pxPerSec * dt;

        // Stop if reached bottom (optionally auto-advance to next chapter)
        if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2) {
          stopAutoScroll();
          if (state.settings.autoNextChapter && (state.nav.nextUrl || typeof state.nav.nextAction === 'function')) {
            setTimeout(() => {
              if (!state.isOpen) return;
              if (state.nav.nextUrl) location.href = state.nav.nextUrl;
              else if (typeof state.nav.nextAction === 'function') state.nav.nextAction();
            }, 1400);
          }
          return;
        }
      }
      autoScrollRaf = requestAnimationFrame(step);
    };
    autoScrollRaf = requestAnimationFrame(step);
  }

  function toggleAutoScroll() {
    if (state.autoScrolling) stopAutoScroll();
    else startAutoScroll();
  }

  function updateAutoScrollUI() {
    if (!shadowRoot) return;
    const btn = shadowRoot.getElementById('t-autoscroll-btn');
    if (!btn) return;
    btn.classList.toggle('is-active', state.autoScrolling);
    btn.innerHTML = `${state.autoScrolling ? ICONS.pause : ICONS.play}<span>${state.autoScrolling ? 'Pause' : 'Auto Scroll'}</span>`;
  }

  /* -------------------------------------------------------------------------- */
  /*  Page Sync & Rendering                                                     */
  /* -------------------------------------------------------------------------- */

  function syncPagesFromDOM() {
    const adapter = getAdapter();
    const rawElements = adapter.extractPages();
    const pagesContainer = shadowRoot?.querySelector('.t-pages');
    if (!pagesContainer) return;

    let changed = false;

    for (const el of rawElements) {
      if (shadowHost && shadowHost.contains(el)) continue;

      if (el.tagName === 'IMG') {
        const src = getImageSrc(el);
        if (!src) continue;
        if (!el.src && src) el.src = src;

        let record = pageRecordMap.get(el);
        if (!record) {
          if (seenSrcSet.has(src)) continue;
          seenSrcSet.add(src);
          const wrapper = document.createElement('div');
          wrapper.className = 't-page-item';
          const img = document.createElement('img');
          img.src = src;
          img.loading = 'eager';
          img.decoding = 'async';

          record = { type: 'img', src, sourceEl: el, wrapper, targetNode: img, drawnDone: true };
          pageRecordMap.set(el, record);
          state.pages.push(record);
          img.alt = `Page ${state.pages.length}`;
          wrapper.dataset.pageIndex = String(state.pages.length);
          wrapper.appendChild(img);
          pagesContainer.appendChild(wrapper);
          changed = true;
        } else if (record.src !== src) {
          record.src = src;
          record.targetNode.src = src;
          changed = true;
        }
      } else if (el.tagName === 'CANVAS') {
        let record = pageRecordMap.get(el);
        if (!record) {
          const wrapper = document.createElement('div');
          wrapper.className = 't-page-item';
          const cloneCanvas = document.createElement('canvas');
          record = {
            type: 'canvas',
            sourceEl: el,
            wrapper,
            targetNode: cloneCanvas,
            drawnW: 0,
            drawnH: 0,
            drawnDone: false,
          };
          pageRecordMap.set(el, record);
          state.pages.push(record);
          wrapper.dataset.pageIndex = String(state.pages.length);
          wrapper.appendChild(cloneCanvas);
          pagesContainer.appendChild(wrapper);
          changed = true;
        }

        // Copy pixels from source canvas whenever it finishes rendering or resizes
        if (el.width >= 40 && el.height >= 40 && !isCanvasBlank(el)) {
          if (!record.drawnDone || record.drawnW !== el.width || record.drawnH !== el.height) {
            record.targetNode.width = el.width;
            record.targetNode.height = el.height;
            const ctx = record.targetNode.getContext('2d');
            if (ctx) {
              ctx.clearRect(0, 0, el.width, el.height);
              ctx.drawImage(el, 0, 0);
              record.drawnW = el.width;
              record.drawnH = el.height;
              record.drawnDone = true;
              changed = true;
            }
          }
        }
      }
    }

    if (state.pages.length > 0) {
      const emptyEl = pagesContainer.querySelector('.t-empty');
      if (emptyEl) emptyEl.remove();
    }

    if (changed) {
      updateSinglePageVisibility();
      updateScrollMetrics();
    }
  }

  function updateSinglePageVisibility() {
    if (!shadowRoot) return;
    const items = shadowRoot.querySelectorAll('.t-page-item');
    items.forEach((item, idx) => {
      item.classList.toggle('is-active', idx + 1 === state.currentPage);
    });
  }

  function updateScrollMetrics() {
    if (!shadowRoot) return;
    const viewport = shadowRoot.querySelector('.t-viewport');
    if (!viewport) return;

    const totalPages = state.pages.length;
    if (state.settings.readingMode === 'single') {
      const pct = totalPages > 0 ? Math.round((state.currentPage / totalPages) * 100) : 0;
      state.scrollPercent = pct;
    } else {
      const maxScroll = Math.max(1, viewport.scrollHeight - viewport.clientHeight);
      state.scrollPercent = Math.min(100, Math.max(0, Math.round((viewport.scrollTop / maxScroll) * 100)));

      // Determine visible page
      const items = shadowRoot.querySelectorAll('.t-page-item');
      const midY = viewport.getBoundingClientRect().top + viewport.clientHeight * 0.4;
      for (let i = 0; i < items.length; i++) {
        const r = items[i].getBoundingClientRect();
        if (r.top <= midY && r.bottom >= midY) {
          state.currentPage = i + 1;
          break;
        }
      }
    }

    const line = shadowRoot.querySelector('.t-progress-line');
    if (line) line.style.width = `${state.scrollPercent}%`;

    const pill = shadowRoot.getElementById('t-progress-pill');
    if (pill) pill.textContent = `${state.currentPage} / ${totalPages || '–'} · ${state.scrollPercent}%`;

    const scrub = shadowRoot.getElementById('t-scrub-range');
    if (scrub && shadowRoot.activeElement !== scrub) scrub.value = String(state.scrollPercent);
    const scrubPct = shadowRoot.getElementById('t-scrub-pct');
    if (scrubPct) scrubPct.textContent = `${state.scrollPercent}%`;

    // Debounced progress sync to background
    if (state.meta?.id) {
      clearTimeout(progressDebounce);
      progressDebounce = setTimeout(() => {
        sendBg({
          type: 'UPDATE_PROGRESS',
          payload: {
            id: state.meta.id,
            scrollProgress: state.scrollPercent,
            lastChapterUrl: state.meta.lastChapterUrl,
            lastChapterNumber: state.meta.lastChapterNumber,
          },
        });
      }, 1200);
    }
  }

  function resetHudTimer() {
    if (!shadowRoot) return;
    const root = shadowRoot.querySelector('.t-root');
    if (!root) return;
    root.classList.remove('hud-hidden');
    clearTimeout(hudTimer);
    if (state.settings.hudAutoHide && !state.drawerOpen) {
      hudTimer = setTimeout(() => {
        if (state.isOpen && !state.drawerOpen) {
          root.classList.add('hud-hidden');
        }
      }, 2800);
    }
  }

  /* -------------------------------------------------------------------------- */
  /*  Mount / Unmount Reader UI                                                 */
  /* -------------------------------------------------------------------------- */

  async function buildReaderUI() {
    shadowHost = document.createElement('div');
    shadowHost.id = 'tooner-shadow-host';
    shadowRoot = shadowHost.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    try {
      const cssUrl = api.runtime.getURL('src/reader/reader.css');
      const resp = await fetch(cssUrl);
      styleEl.textContent = await resp.text();
    } catch {
      styleEl.textContent = `.t-root{position:fixed;inset:0;background:#09090b;color:#f4f4f6;z-index:2147483647;display:flex;flex-direction:column;}`;
    }
    shadowRoot.appendChild(styleEl);

    const meta = state.meta;
    const nav = state.nav;
    const currentHost = location.hostname;
    const isHostAutoEnabled = !state.settings.disabledHosts.includes(currentHost);

    const container = document.createElement('div');
    container.className = 't-root';
    container.innerHTML = `
      <div class="t-progress-line"></div>
      <div class="t-resume-toast" id="t-resume-toast" hidden>
        <span id="t-resume-text">Resume from 0%</span>
        <button class="t-btn t-btn-primary" id="t-resume-go" style="height:26px;padding:0 10px;">Jump</button>
        <button class="t-btn t-btn-icon" id="t-resume-dismiss" style="width:26px;height:26px;" title="Dismiss">${ICONS.close}</button>
      </div>

      <header class="t-topbar">
        <div class="t-topbar-left">
          <button class="t-btn" id="t-exit-btn" title="Exit to original site (Esc)">
            ${ICONS.back}
            <span class="t-hide-sm">Site</span>
          </button>
          <button class="t-brand" id="t-library-btn" title="Open Tooner Library">
            <span class="t-brand-dot"></span>
            <span>Tooner</span>
          </button>
          <div class="t-series-meta">
            <span class="t-series-title" id="t-title">${escapeHtml(meta.title)}</span>
            <span class="t-chapter-label" id="t-chap">${escapeHtml(meta.lastChapterTitle || 'Reading')} · ${escapeHtml(meta.sourceName)}</span>
          </div>
        </div>

        <div class="t-topbar-center">
          <button class="t-btn t-btn-icon" id="t-prev-btn" title="Previous Chapter (←)" ${nav.prevUrl || nav.prevAction ? '' : 'disabled'}>
            ${ICONS.prev}
          </button>
          <span class="t-progress-pill" id="t-progress-pill">0 / 0 · 0%</span>
          <button class="t-btn t-btn-icon" id="t-next-btn" title="Next Chapter (→)" ${nav.nextUrl || nav.nextAction ? '' : 'disabled'}>
            ${ICONS.next}
          </button>
        </div>

        <div class="t-topbar-right">
          <button class="t-btn t-btn-icon t-hide-sm" id="t-fs-btn" title="Fullscreen (F)">
            ${ICONS.fullscreen}
          </button>
          <button class="t-btn" id="t-settings-btn" title="Reader Settings">
            ${ICONS.settings}
            <span class="t-hide-sm">Settings</span>
          </button>
        </div>
      </header>

      <main class="t-viewport" tabindex="0">
        <div class="t-pages" data-mode="${state.settings.readingMode}">
          <div class="t-empty">
            <div class="t-spinner"></div>
            <div style="font-size:13px;color:var(--t-text-muted);">Loading chapter pages…</div>
          </div>
        </div>

        <div class="t-chapter-end">
          <div class="t-chapter-end-title">${escapeHtml(meta.title)} — ${escapeHtml(meta.lastChapterTitle || 'End of Chapter')}</div>
          <div class="t-chapter-end-sub">Automatically tracked in your Tooner Library</div>
          <div class="t-chapter-end-actions">
            <button class="t-btn" id="t-end-prev" ${nav.prevUrl || nav.prevAction ? '' : 'disabled'}>${ICONS.prev} Previous Chapter</button>
            <button class="t-btn" id="t-end-lib">${ICONS.library} Library</button>
            <button class="t-btn t-btn-primary" id="t-end-next" ${nav.nextUrl || nav.nextAction ? '' : 'disabled'}>Next Chapter ${ICONS.next}</button>
          </div>
        </div>
      </main>

      <div class="t-dock">
        <div class="t-dock-row">
          <div class="t-dock-group">
            <button class="t-btn" id="t-autoscroll-btn" title="Toggle Auto-Scroll (Space)">
              ${ICONS.play}
              <span>Auto Scroll</span>
            </button>
            <input class="t-range" id="t-speed-range" type="range" min="0.5" max="6.0" step="0.25" value="${state.settings.autoScrollSpeed}" title="Auto-Scroll Speed" />
            <span class="t-dock-label" id="t-speed-val">${Number(state.settings.autoScrollSpeed).toFixed(1)}x</span>
          </div>

          <div class="t-dock-divider t-hide-sm"></div>

          <div class="t-dock-group t-hide-sm">
            <span class="t-dock-label" style="min-width:auto;">Width</span>
            <input class="t-range" id="t-width-range" type="range" min="420" max="1400" step="20" value="${state.settings.readerWidth}" title="Page Width" />
            <span class="t-dock-label" id="t-width-val">${state.settings.readerWidthUnit === '%' ? state.settings.readerWidthPercent + '%' : state.settings.readerWidth + 'px'}</span>
          </div>

          <div class="t-dock-divider"></div>

          <button class="t-btn t-btn-icon" id="t-top-btn" title="Jump to Top">
            ${ICONS.top}
          </button>
        </div>

        <div class="t-dock-scrub">
          <span class="t-dock-scrub-label">Scroll</span>
          <input class="t-range" id="t-scrub-range" type="range" min="0" max="100" step="1" value="0" style="flex:1;width:auto;" title="Chapter Progress Scrubber" />
          <span class="t-dock-scrub-label" id="t-scrub-pct" style="text-align:right;">0%</span>
        </div>
      </div>

      <aside class="t-drawer" id="t-drawer">
        <div class="t-drawer-header">
          <span class="t-drawer-title">Reader Settings</span>
          <button class="t-btn t-btn-icon" id="t-drawer-close">${ICONS.close}</button>
        </div>

        <div class="t-field">
          <span class="t-field-label">Reading Mode</span>
          <div class="t-segmented" id="t-mode-seg">
            <button class="t-seg-btn ${state.settings.readingMode === 'webtoon' ? 'is-active' : ''}" data-val="webtoon">Webtoon</button>
            <button class="t-seg-btn ${state.settings.readingMode === 'spaced' ? 'is-active' : ''}" data-val="spaced">Spaced</button>
            <button class="t-seg-btn ${state.settings.readingMode === 'single' ? 'is-active' : ''}" data-val="single">Single</button>
          </div>
        </div>

        <div class="t-field">
          <span class="t-field-label">Background</span>
          <div class="t-segmented" id="t-theme-seg">
            <button class="t-seg-btn ${state.settings.theme === 'obsidian' ? 'is-active' : ''}" data-val="obsidian">Obsidian</button>
            <button class="t-seg-btn ${state.settings.theme === 'slate' ? 'is-active' : ''}" data-val="slate">Slate</button>
            <button class="t-seg-btn ${state.settings.theme === 'paper' ? 'is-active' : ''}" data-val="paper">Paper</button>
          </div>
        </div>

        <div class="t-field">
          <div class="t-field-row">
            <span class="t-field-label">Width Preset</span>
            <span class="t-field-value" id="t-drawer-width-val">${state.settings.readerWidth}px</span>
          </div>
          <div class="t-segmented" id="t-width-presets">
            <button class="t-seg-btn" data-px="680">Narrow</button>
            <button class="t-seg-btn" data-px="860">Medium</button>
            <button class="t-seg-btn" data-full="100">Full 100%</button>
          </div>
        </div>

        <div class="t-field">
          <div class="t-field-row">
            <span class="t-field-label">Brightness</span>
            <span class="t-field-value" id="t-bright-val">${state.settings.brightness}%</span>
          </div>
          <input class="t-range" style="width:100%;" id="t-bright-range" type="range" min="50" max="120" step="5" value="${state.settings.brightness}" />
        </div>

        <div class="t-field">
          <div class="t-field-row">
            <span class="t-field-label">Warmth / Night Tint</span>
            <span class="t-field-value" id="t-warmth-val">${state.settings.warmth}%</span>
          </div>
          <input class="t-range" style="width:100%;" id="t-warmth-range" type="range" min="0" max="40" step="5" value="${state.settings.warmth}" />
        </div>

        <div class="t-field">
          <div class="t-field-row">
            <span class="t-field-label">Page Gap (Spaced Mode)</span>
            <span class="t-field-value" id="t-gap-val">${state.settings.pageGap ?? 16}px</span>
          </div>
          <input class="t-range" style="width:100%;" id="t-gap-range" type="range" min="0" max="48" step="4" value="${state.settings.pageGap ?? 16}" />
        </div>

        <div class="t-field-row">
          <span class="t-field-label">Auto-Advance Next Chapter</span>
          <button class="t-switch ${state.settings.autoNextChapter ? 'is-on' : ''}" id="t-autonext-switch"></button>
        </div>

        <div class="t-field-row">
          <span class="t-field-label">Auto-Hide Controls</span>
          <button class="t-switch ${state.settings.hudAutoHide ? 'is-on' : ''}" id="t-hud-switch"></button>
        </div>

        <div class="t-field-row">
          <span class="t-field-label">Auto-Open on ${escapeHtml(currentHost)}</span>
          <button class="t-switch ${isHostAutoEnabled ? 'is-on' : ''}" id="t-host-switch"></button>
        </div>

        <div class="t-shortcuts">
          <div class="t-field-label" style="margin-bottom:4px;">Keyboard Shortcuts</div>
          <div class="t-shortcut-row"><span>Auto-Scroll Play / Pause</span><kbd class="t-kbd">Space</kbd></div>
          <div class="t-shortcut-row"><span>Prev / Next Chapter</span><kbd class="t-kbd">← / →</kbd></div>
          <div class="t-shortcut-row"><span>Hide / Show HUD</span><kbd class="t-kbd">H</kbd></div>
          <div class="t-shortcut-row"><span>Fullscreen</span><kbd class="t-kbd">F</kbd></div>
          <div class="t-shortcut-row"><span>Exit to Original Site</span><kbd class="t-kbd">Esc</kbd></div>
        </div>
      </aside>
    `;

    shadowRoot.appendChild(container);
    document.documentElement.appendChild(shadowHost);

    bindReaderEvents(container);
    applyVisualSettings();
    resetHudTimer();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bindReaderEvents(root) {
    const viewport = root.querySelector('.t-viewport');

    root.getElementById = (id) => shadowRoot.getElementById(id);

    shadowRoot.getElementById('t-exit-btn').addEventListener('click', closeReader);
    shadowRoot.getElementById('t-library-btn').addEventListener('click', () => sendBg({ type: 'OPEN_LIBRARY' }));
    shadowRoot.getElementById('t-end-lib').addEventListener('click', () => sendBg({ type: 'OPEN_LIBRARY' }));

    const goPrev = () => {
      if (state.nav.prevUrl) location.href = state.nav.prevUrl;
      else if (typeof state.nav.prevAction === 'function') state.nav.prevAction();
    };
    const goNext = () => {
      if (state.nav.nextUrl) location.href = state.nav.nextUrl;
      else if (typeof state.nav.nextAction === 'function') state.nav.nextAction();
    };

    shadowRoot.getElementById('t-prev-btn').addEventListener('click', goPrev);
    shadowRoot.getElementById('t-end-prev').addEventListener('click', goPrev);
    shadowRoot.getElementById('t-next-btn').addEventListener('click', goNext);
    shadowRoot.getElementById('t-end-next').addEventListener('click', goNext);

    shadowRoot.getElementById('t-fs-btn').addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    });

    // Settings Drawer
    const drawer = shadowRoot.getElementById('t-drawer');
    shadowRoot.getElementById('t-settings-btn').addEventListener('click', () => {
      state.drawerOpen = !state.drawerOpen;
      drawer.classList.toggle('is-open', state.drawerOpen);
      resetHudTimer();
    });
    shadowRoot.getElementById('t-drawer-close').addEventListener('click', () => {
      state.drawerOpen = false;
      drawer.classList.remove('is-open');
      resetHudTimer();
    });

    // Auto-scroll
    shadowRoot.getElementById('t-autoscroll-btn').addEventListener('click', toggleAutoScroll);
    shadowRoot.getElementById('t-speed-range').addEventListener('input', (e) => {
      const speed = parseFloat(e.target.value);
      updateSettings({ autoScrollSpeed: speed });
    });

    // Width slider
    shadowRoot.getElementById('t-width-range').addEventListener('input', (e) => {
      const px = parseInt(e.target.value, 10);
      shadowRoot.getElementById('t-drawer-width-val').textContent = `${px}px`;
      updateSettings({ readerWidth: px, readerWidthUnit: 'px' });
    });

    // Width presets
    shadowRoot.getElementById('t-width-presets').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.full) {
        shadowRoot.getElementById('t-drawer-width-val').textContent = '100%';
        updateSettings({ readerWidthUnit: '%', readerWidthPercent: 100 });
      } else if (btn.dataset.px) {
        const px = parseInt(btn.dataset.px, 10);
        shadowRoot.getElementById('t-drawer-width-val').textContent = `${px}px`;
        updateSettings({ readerWidth: px, readerWidthUnit: 'px' });
      }
    });

    // Mode segmented
    shadowRoot.getElementById('t-mode-seg').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      shadowRoot.querySelectorAll('#t-mode-seg .t-seg-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      updateSettings({ readingMode: btn.dataset.val });
      updateSinglePageVisibility();
      updateScrollMetrics();
    });

    // Theme segmented
    shadowRoot.getElementById('t-theme-seg').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      shadowRoot.querySelectorAll('#t-theme-seg .t-seg-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      updateSettings({ theme: btn.dataset.val });
    });

    shadowRoot.getElementById('t-top-btn').addEventListener('click', () => {
      stopAutoScroll();
      viewport.scrollTo({ top: 0, behavior: 'smooth' });
    });

    shadowRoot.getElementById('t-scrub-range').addEventListener('input', (e) => {
      stopAutoScroll();
      const pct = parseInt(e.target.value, 10);
      if (state.settings.readingMode === 'single' && state.pages.length > 0) {
        state.currentPage = Math.max(1, Math.min(state.pages.length, Math.round((pct / 100) * state.pages.length)));
        updateSinglePageVisibility();
      } else {
        const target = Math.round(((viewport.scrollHeight - viewport.clientHeight) * pct) / 100);
        viewport.scrollTop = target;
      }
      updateScrollMetrics();
    });

    // Brightness & Warmth
    shadowRoot.getElementById('t-bright-range').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      shadowRoot.getElementById('t-bright-val').textContent = `${val}%`;
      updateSettings({ brightness: val });
    });
    shadowRoot.getElementById('t-warmth-range').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      shadowRoot.getElementById('t-warmth-val').textContent = `${val}%`;
      updateSettings({ warmth: val });
    });
    shadowRoot.getElementById('t-gap-range').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      shadowRoot.getElementById('t-gap-val').textContent = `${val}px`;
      updateSettings({ pageGap: val });
    });
    shadowRoot.getElementById('t-autonext-switch').addEventListener('click', (e) => {
      const next = !state.settings.autoNextChapter;
      e.currentTarget.classList.toggle('is-on', next);
      updateSettings({ autoNextChapter: next });
    });

    // HUD Auto-Hide switch
    shadowRoot.getElementById('t-hud-switch').addEventListener('click', (e) => {
      const next = !state.settings.hudAutoHide;
      e.currentTarget.classList.toggle('is-on', next);
      updateSettings({ hudAutoHide: next });
      resetHudTimer();
    });

    // Host Auto-Open switch
    shadowRoot.getElementById('t-host-switch').addEventListener('click', (e) => {
      const host = location.hostname;
      const disabled = new Set(state.settings.disabledHosts || []);
      const enabled = new Set(state.settings.enabledHosts || []);
      if (disabled.has(host)) {
        disabled.delete(host);
        enabled.add(host);
        e.currentTarget.classList.add('is-on');
      } else {
        disabled.add(host);
        enabled.delete(host);
        e.currentTarget.classList.remove('is-on');
      }
      updateSettings({ disabledHosts: [...disabled], enabledHosts: [...enabled] });
    });

    // Scroll & interaction tracking
    viewport.addEventListener('scroll', updateScrollMetrics, { passive: true });
    viewport.addEventListener('wheel', () => {
      if (state.autoScrolling) stopAutoScroll();
    }, { passive: true });

    root.addEventListener('mousemove', resetHudTimer, { passive: true });
    root.addEventListener('click', (e) => {
      if (e.target === viewport || e.target.closest('.t-pages')) {
        if (state.settings.readingMode === 'single') {
          if (state.currentPage < state.pages.length) {
            state.currentPage++;
            updateSinglePageVisibility();
            updateScrollMetrics();
          }
        } else {
          root.classList.toggle('hud-hidden');
        }
      }
    });
  }

  function handleKeydown(e) {
    if (!state.isOpen) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

    switch (e.key) {
      case ' ':
        e.preventDefault();
        toggleAutoScroll();
        break;
      case 'Escape':
        e.preventDefault();
        if (state.drawerOpen) {
          state.drawerOpen = false;
          shadowRoot?.getElementById('t-drawer')?.classList.remove('is-open');
        } else {
          closeReader();
        }
        break;
      case 'ArrowLeft':
        if (state.settings.readingMode === 'single' && state.currentPage > 1) {
          state.currentPage--;
          updateSinglePageVisibility();
          updateScrollMetrics();
        } else if (state.nav.prevUrl) {
          location.href = state.nav.prevUrl;
        } else if (typeof state.nav.prevAction === 'function') {
          state.nav.prevAction();
        }
        break;
      case 'ArrowRight':
        if (state.settings.readingMode === 'single' && state.currentPage < state.pages.length) {
          state.currentPage++;
          updateSinglePageVisibility();
          updateScrollMetrics();
        } else if (state.nav.nextUrl) {
          location.href = state.nav.nextUrl;
        } else if (typeof state.nav.nextAction === 'function') {
          state.nav.nextAction();
        }
        break;
      case 'h':
      case 'H':
        shadowRoot?.querySelector('.t-root')?.classList.toggle('hud-hidden');
        break;
      case 'f':
      case 'F':
        if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
        else document.exitFullscreen?.().catch(() => {});
        break;
      case '+':
      case '=':
        updateSettings({
          readerWidthUnit: 'px',
          readerWidth: Math.min(1400, (state.settings.readerWidth || 820) + 60),
        });
        break;
      case '-':
        updateSettings({
          readerWidthUnit: 'px',
          readerWidth: Math.max(420, (state.settings.readerWidth || 820) - 60),
        });
        break;
    }
  }

  function syncNavButtons(adapter) {
    const updatedNav = adapter.extractNav();
    if (updatedNav.prevUrl || updatedNav.prevAction) {
      state.nav.prevUrl = updatedNav.prevUrl || state.nav.prevUrl;
      state.nav.prevAction = updatedNav.prevAction || state.nav.prevAction;
      shadowRoot?.getElementById('t-prev-btn')?.removeAttribute('disabled');
      shadowRoot?.getElementById('t-end-prev')?.removeAttribute('disabled');
    }
    if (updatedNav.nextUrl || updatedNav.nextAction) {
      state.nav.nextUrl = updatedNav.nextUrl || state.nav.nextUrl;
      state.nav.nextAction = updatedNav.nextAction || state.nav.nextAction;
      shadowRoot?.getElementById('t-next-btn')?.removeAttribute('disabled');
      shadowRoot?.getElementById('t-end-next')?.removeAttribute('disabled');
    }
  }

  /**
   * Forces lazy-loaded images & virtualized canvases on the underlying page
   * (window OR nested scroll containers) to render all chapter pages.
   */
  function startLazyPreloader() {
    clearInterval(preloaderTimer);
    let scrollY = 0;

    const kickImages = () => {
      document.querySelectorAll('img').forEach((img) => {
        if (shadowHost && shadowHost.contains(img)) return;
        if (img.loading === 'lazy') img.loading = 'eager';
        const lazySrc =
          img.getAttribute('data-src') ||
          img.getAttribute('data-original') ||
          img.getAttribute('data-lazy-src') ||
          img.getAttribute('data-lazy') ||
          img.getAttribute('data-url') ||
          img.getAttribute('data-echo');
        if (lazySrc && (!img.getAttribute('src') || /loading|spinner|placeholder|blank/i.test(img.getAttribute('src') || ''))) {
          img.setAttribute('src', lazySrc);
        }
      });
    };

    const getScrollContainers = () => {
      const list = [];
      const candidates = document.querySelectorAll('main, [class*="reader" i], [class*="scroll" i], [class*="viewer" i], div');
      for (const el of candidates) {
        if (shadowHost && shadowHost.contains(el)) continue;
        if (el.scrollHeight > el.clientHeight + 120) {
          const st = getComputedStyle(el);
          if (st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'overlay') {
            list.push(el);
          }
        }
        if (list.length >= 6) break;
      }
      return list;
    };

    const nudgedSet = new WeakSet();
    let waitTicksForBatch = 0;

    kickImages();
    preloaderTimer = setInterval(() => {
      if (!state.isOpen) {
        clearInterval(preloaderTimer);
        return;
      }
      kickImages();
      syncPagesFromDOM();

      // Only wait for <canvas> pages still rendering pixels; <img> URLs are copied immediately to Shadow DOM
      const hasPendingCanvas = state.pages.some((p) => {
        if (!document.contains(p.sourceEl)) return false;
        return p.type === 'canvas' && !p.drawnDone;
      });
      if (hasPendingCanvas && waitTicksForBatch < 4) {
        waitTicksForBatch++;
        return;
      }
      waitTicksForBatch = 0;

      // Nudge any newly mounted blank reader canvas into view once without stalling scroll progression
      const unloadedCanvas = Array.from(document.querySelectorAll('canvas')).find((c) => {
        if (shadowHost && shadowHost.contains(c)) return false;
        if (nudgedSet.has(c)) return false;
        const rec = pageRecordMap.get(c);
        if (!rec || rec.drawnDone) return false;
        return isCanvasBlank(c);
      });
      if (unloadedCanvas) {
        nudgedSet.add(unloadedCanvas);
        unloadedCanvas.scrollIntoView({ behavior: 'instant', block: 'center' });
        window.dispatchEvent(new Event('scroll'));
      }

      const containers = getScrollContainers();
      const maxDocH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
      const step = Math.max(850, window.innerHeight * 1.15);

      if (scrollY < maxDocH) {
        scrollY += step;
        window.scrollTo({ top: scrollY, behavior: 'instant' });
        window.dispatchEvent(new Event('scroll'));
      }
      for (const c of containers) {
        if (c.scrollTop + c.clientHeight < c.scrollHeight - 20) {
          c.scrollTop += step;
          c.dispatchEvent(new Event('scroll'));
        }
      }

      syncPagesFromDOM();
    }, 200);
  }

  async function openReader(force = false) {
    if (state.isOpen) return;
    removeFloatingPill();
    await loadSettings();

    const url = new URL(location.href);
    const adapter = getAdapter(url);
    const meta = adapter.extractMetadata(url);

    // Enrich with cached cover/title from series page if missing
    const cached = await getCachedSeriesMeta(meta.id);
    if (cached) {
      if (!meta.coverUrl && cached.coverUrl && isValidCoverUrl(cached.coverUrl)) meta.coverUrl = cached.coverUrl;
      if ((!meta.title || meta.title === 'Untitled Series') && cached.title) meta.title = cached.title;
      if (!meta.latestChapterNumber && cached.latestChapterNumber) meta.latestChapterNumber = cached.latestChapterNumber;
    }

    // Check if user already has saved scroll progress for this exact chapter
    let savedEntry = null;
    try {
      const existingRes = await sendBg({ type: 'GET_SERIES', id: meta.id });
      savedEntry = existingRes?.ok ? existingRes.series : null;
    } catch {
      // ignore
    }

    state.meta = meta;
    state.activeChapterKey = adapter.getChapterIdentity
      ? adapter.getChapterIdentity(url)
      : `${url.origin}${url.pathname}`;
    state.nav = adapter.extractNav();
    state.pages = [];
    pageRecordMap = new WeakMap();
    seenSrcSet = new Set();
    state.currentPage = 1;
    state.scrollPercent = 0;
    state.isOpen = true;

    // Hide underlying scrollbars without disabling scrollTo (needed for lazy-load IntersectionObservers)
    hideScrollStyle = document.createElement('style');
    hideScrollStyle.id = 'tooner-hide-scroll';
    hideScrollStyle.textContent = 'html,body{scrollbar-width:none!important;}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;}';
    document.head.appendChild(hideScrollStyle);

    await buildReaderUI();
    syncPagesFromDOM();
    startLazyPreloader();

    // Offer Resume from saved scroll progress if reopening the same chapter mid-way
    if (savedEntry && savedEntry.scrollProgress > 4 && savedEntry.scrollProgress < 96) {
      const sameChap = savedEntry.lastChapterUrl === location.href
        || (meta.lastChapterNumber && String(savedEntry.lastChapterNumber) === String(meta.lastChapterNumber));
      if (sameChap) {
        const toast = shadowRoot?.getElementById('t-resume-toast');
        const txt = shadowRoot?.getElementById('t-resume-text');
        const goBtn = shadowRoot?.getElementById('t-resume-go');
        const dismissBtn = shadowRoot?.getElementById('t-resume-dismiss');
        if (toast && txt && goBtn && dismissBtn) {
          txt.textContent = `Resume from ${savedEntry.scrollProgress}%`;
          toast.hidden = false;
          const hideToast = () => { toast.hidden = true; };
          dismissBtn.addEventListener('click', hideToast);
          goBtn.addEventListener('click', () => {
            const vp = shadowRoot?.querySelector('.t-viewport');
            if (vp) {
              const target = Math.round(((vp.scrollHeight - vp.clientHeight) * savedEntry.scrollProgress) / 100);
              vp.scrollTo({ top: target, behavior: 'smooth' });
            }
            hideToast();
          });
          setTimeout(hideToast, 9000);
        }
      }
    }

    // Watch for lazy-loaded or SPA-hydrated images and nav links
    domObserver = new MutationObserver(() => {
      syncPagesFromDOM();
      syncNavButtons(adapter);
    });
    domObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'data-src', 'data-original', 'data-lazy', 'href'],
    });

    // Continuous lightweight sync while reader is open (catches canvas redraws, late SPA titles/chapters & nav)
    clearInterval(syncInterval);
    syncInterval = setInterval(() => {
      if (!state.isOpen) {
        clearInterval(syncInterval);
        return;
      }
      syncPagesFromDOM();
      syncNavButtons(adapter);

      // Re-check dynamic SPA document.title / chapter number if title was slug-derived or chapter was missing
      const fresh = adapter.extractMetadata(new URL(location.href));
      let metaUpdated = false;
      if (fresh.title && !isGenericSiteTitle(fresh.title) && fresh.title !== meta.title && fresh.title !== 'Untitled Series') {
        meta.title = fresh.title;
        const titleNode = shadowRoot?.getElementById('t-title');
        if (titleNode) titleNode.textContent = meta.title;
        metaUpdated = true;
      }
      if (fresh.lastChapterNumber && fresh.lastChapterNumber !== meta.lastChapterNumber) {
        meta.lastChapterNumber = fresh.lastChapterNumber;
        meta.lastChapterTitle = `Chapter ${fresh.lastChapterNumber}`;
        const chapNode = shadowRoot?.getElementById('t-chap');
        if (chapNode) chapNode.textContent = `${meta.lastChapterTitle} · ${meta.sourceName}`;
        metaUpdated = true;
      }
      if (fresh.latestChapterNumber && fresh.latestChapterNumber !== meta.latestChapterNumber) {
        meta.latestChapterNumber = fresh.latestChapterNumber;
        metaUpdated = true;
      }
      if (metaUpdated) {
        sendBg({
          type: 'TRACK_SERIES',
          manual: force,
          payload: { ...meta, scrollProgress: state.scrollPercent },
        });
      }
    }, 650);

    window.addEventListener('keydown', handleKeydown, true);

    // Track this chapter immediately
    sendBg({
      type: 'TRACK_SERIES',
      manual: force,
      payload: { ...meta, scrollProgress: 0 },
    });

    // Always resolve verified series cover & title if missing
    if (!meta.coverUrl || !isValidCoverUrl(meta.coverUrl)) {
      fetchSeriesCoverAndTitle(meta, adapter).then(async (fetched) => {
        if (!fetched) return;
        let changed = false;
        if (fetched.coverUrl && isValidCoverUrl(fetched.coverUrl)) {
          meta.coverUrl = fetched.coverUrl;
          changed = true;
        }
        if (fetched.title && !isGenericSiteTitle(fetched.title)) {
          meta.title = fetched.title;
          const titleNode = shadowRoot?.getElementById('t-title');
          if (titleNode) titleNode.textContent = meta.title;
          changed = true;
        }
        if (fetched.latestChapterNumber) {
          meta.latestChapterNumber = fetched.latestChapterNumber;
          changed = true;
        }
        if (changed) {
          if (meta.coverUrl && !meta.coverUrl.startsWith('data:')) {
            const serialized = await serializeCoverToDataUrl(meta.coverUrl, document);
            if (serialized) meta.coverUrl = serialized;
          }
          cacheCover(meta.id, meta.coverUrl, meta.title, meta.latestChapterNumber);
          sendBg({
            type: 'TRACK_SERIES',
            manual: force,
            payload: { ...meta, scrollProgress: state.scrollPercent },
          });
        }
      });
    }
  }

  function closeReader() {
    if (!state.isOpen) return;
    stopAutoScroll();
    clearTimeout(hudTimer);
    clearInterval(preloaderTimer);
    clearInterval(syncInterval);
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    window.removeEventListener('keydown', handleKeydown, true);

    if (shadowHost) {
      shadowHost.remove();
      shadowHost = null;
      shadowRoot = null;
    }
    if (hideScrollStyle) {
      hideScrollStyle.remove();
      hideScrollStyle = null;
    }
    state.isOpen = false;
    state.activeChapterKey = '';

    showFloatingPill();
  }

  /* -------------------------------------------------------------------------- */
  /*  Auto-Detection & Lifecycle                                                */
  /* -------------------------------------------------------------------------- */

  async function evaluatePage() {
    const url = new URL(location.href);
    const adapter = getAdapter(url);
    const settings = await loadSettings();

    // If on a series page, wait briefly for SPA hydration (mangafire.to / atsu.moe / kagane.moe) to cache real cover
    if (adapter.isSeriesPage(url)) {
      const tryCacheSeries = async (attempt = 0) => {
        let meta = adapter.extractMetadata(url);
        if ((!meta.coverUrl || !isValidCoverUrl(meta.coverUrl)) && adapter.fetchSeriesMeta) {
          const apiMeta = await adapter.fetchSeriesMeta(url).catch(() => null);
          if (apiMeta?.coverUrl) meta.coverUrl = apiMeta.coverUrl;
          if (apiMeta?.title && !isGenericSiteTitle(apiMeta.title)) meta.title = apiMeta.title;
          if (apiMeta?.latestChapterNumber) meta.latestChapterNumber = apiMeta.latestChapterNumber;
        }
        if (meta.coverUrl && isValidCoverUrl(meta.coverUrl)) {
          const serialized = await serializeCoverToDataUrl(meta.coverUrl, document);
          const finalCover = serialized || meta.coverUrl;
          await cacheCover(meta.id, finalCover, meta.title, meta.latestChapterNumber);
          sendBg({
            type: 'UPDATE_SERIES_COVER',
            id: meta.id,
            coverUrl: finalCover,
            title: isGenericSiteTitle(meta.title) ? '' : meta.title,
            latestChapterNumber: meta.latestChapterNumber || '',
          });
          return;
        }
        if (attempt < 12) {
          setTimeout(() => tryCacheSeries(attempt + 1), 600);
        }
      };
      tryCacheSeries(0);
      return;
    }

    const isReader = adapter.isReaderPage(url);
    if (!isReader) {
      // On home/browse/search pages, pre-cache visible series card covers for instant cover lookup
      setTimeout(() => cacheVisibleSeriesCards(adapter), 900);
      return;
    }

    const hostDisabled = (settings.disabledHosts || []).includes(url.hostname);
    if (settings.autoLaunchReader && !hostDisabled) {
      setTimeout(() => {
        if (!state.isOpen) openReader(false);
      }, 450);
    } else {
      showFloatingPill();
    }
  }

  // Listen to messages from Popup / Service Worker
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;
    switch (message.type) {
      case 'OPEN_READER':
        openReader(Boolean(message.force)).then(() => sendResponse({ ok: true, isOpen: state.isOpen }));
        return true;
      case 'CLOSE_READER':
        closeReader();
        sendResponse({ ok: true, isOpen: false });
        return false;
      case 'TOGGLE_READER':
        if (state.isOpen) {
          closeReader();
          sendResponse({ ok: true, isOpen: false });
        } else {
          openReader(true).then(() => sendResponse({ ok: true, isOpen: true }));
        }
        return true;
      case 'GET_PAGE_STATUS':
        sendResponse({
          ok: true,
          isOpen: state.isOpen,
          host: location.hostname,
          meta: state.meta || getAdapter().extractMetadata(new URL(location.href)),
        });
        return false;
      case 'SETTINGS_UPDATED':
        if (message.settings) {
          state.settings = { ...DEFAULT_SETTINGS, ...message.settings };
          applyVisualSettings();
        }
        return false;
      case 'URL_CHANGED': {
        const nextUrl = new URL(message.url || location.href);
        const adapter = getAdapter(nextUrl);
        const nextKey = adapter.getChapterIdentity
          ? adapter.getChapterIdentity(nextUrl)
          : `${nextUrl.origin}${nextUrl.pathname}`;
        // Prevent flickering loop on SPAs (like atsu.moe) that update #hash or page segment while reading!
        if (state.isOpen && state.activeChapterKey && nextKey === state.activeChapterKey) {
          return false;
        }
        if (state.isOpen) closeReader();
        removeFloatingPill();
        setTimeout(evaluatePage, 450);
        return false;
      }
    }
    return false;
  });

  evaluatePage();
})();
