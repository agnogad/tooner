import { ext, getActiveTab, sendMessage, sendTabMessage } from '../shared/browser-api.js';

const tabHostEl = document.getElementById('tab-host');
const tabSeriesEl = document.getElementById('tab-series');
const toggleBtn = document.getElementById('toggle-reader-btn');
const toggleLabel = document.getElementById('toggle-reader-label');
const openLibBtn = document.getElementById('open-library-btn');
const autoReaderChk = document.getElementById('opt-auto-reader');
const autoTrackChk = document.getElementById('opt-auto-track');
const recentListEl = document.getElementById('recent-list');
const libCountEl = document.getElementById('lib-count');

let activeTab = null;

function formatRelative(ts) {
  if (!ts) return '';
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

async function init() {
  activeTab = await getActiveTab();
  if (activeTab?.url && /^https?:\/\//.test(activeTab.url)) {
    const u = new URL(activeTab.url);
    tabHostEl.textContent = u.hostname.replace(/^www\./, '');
    try {
      const status = await sendTabMessage(activeTab.id, { type: 'GET_PAGE_STATUS' });
      if (status?.ok) {
        tabSeriesEl.textContent = status.meta?.title || 'Ready to launch reader';
        toggleLabel.textContent = status.isOpen ? 'Exit Reader' : 'Launch Reader';
      }
    } catch {
      tabSeriesEl.textContent = 'Click below to launch Tooner Reader';
    }
  } else {
    tabHostEl.textContent = 'Browser Tab';
    tabSeriesEl.textContent = 'Navigate to a webtoon site to read';
    toggleBtn.disabled = true;
    toggleBtn.style.opacity = '0.45';
  }

  const [settingsRes, libraryRes] = await Promise.all([
    sendMessage({ type: 'GET_SETTINGS' }),
    sendMessage({ type: 'GET_LIBRARY' }),
  ]);

  if (settingsRes?.ok && settingsRes.settings) {
    autoReaderChk.checked = Boolean(settingsRes.settings.autoLaunchReader);
    autoTrackChk.checked = Boolean(settingsRes.settings.autoTrack);
  }

  if (libraryRes?.ok && libraryRes.library) {
    const items = Object.values(libraryRes.library).sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0));
    libCountEl.textContent = String(items.length);
    renderRecent(items.slice(0, 3));
  }
}

function renderRecent(items) {
  if (!items.length) return;
  recentListEl.innerHTML = '';

  for (const item of items) {
    const row = document.createElement('a');
    row.className = 'p-recent-item';
    row.href = item.lastChapterUrl || item.seriesUrl || '#';
    row.addEventListener('click', (e) => {
      e.preventDefault();
      if (row.href && row.href !== '#') {
        ext.tabs.create({ url: row.href });
        window.close();
      }
    });

    let thumb;
    if (item.coverUrl) {
      thumb = Object.assign(document.createElement('img'), { className: 'p-thumb', src: item.coverUrl, alt: '' });
      thumb.addEventListener('error', async () => {
        if (!thumb.dataset.proxied && /^https?:\/\//i.test(item.coverUrl)) {
          thumb.dataset.proxied = '1';
          const res = await sendMessage({ type: 'PROXY_IMAGE', url: item.coverUrl, seriesId: item.id });
          if (res?.ok && res.dataUrl) {
            thumb.src = res.dataUrl;
            return;
          }
        }
        const fb = Object.assign(document.createElement('div'), {
          className: 'p-thumb',
          textContent: (item.title || 'T').charAt(0).toUpperCase(),
        });
        thumb.replaceWith(fb);
      });
    } else {
      thumb = Object.assign(document.createElement('div'), {
        className: 'p-thumb',
        textContent: (item.title || 'T').charAt(0).toUpperCase(),
      });
    }

    const info = document.createElement('div');
    info.className = 'p-recent-info';

    const title = document.createElement('div');
    title.className = 'p-recent-title';
    title.textContent = item.title || 'Untitled';

    const curCh = item.lastChapterNumber ? String(item.lastChapterNumber) : '';
    const maxCh = item.latestChapterNumber ? String(item.latestChapterNumber) : '';
    const ch = curCh && maxCh
      ? `Ch. ${curCh}/${maxCh}`
      : (curCh ? `Ch. ${curCh}` : (maxCh ? `${maxCh} chs` : 'Reading'));
    const pct = typeof item.scrollProgress === 'number' ? `${item.scrollProgress}%` : '';
    const sub = document.createElement('div');
    sub.className = 'p-recent-sub';
    sub.textContent = [ch, pct, item.sourceName, formatRelative(item.lastReadAt)].filter(Boolean).join(' · ');

    info.append(title, sub);
    row.append(thumb, info);
    recentListEl.appendChild(row);
  }
}

toggleBtn.addEventListener('click', async () => {
  if (!activeTab?.id) return;
  const res = await sendMessage({ type: 'TOGGLE_READER_ON_TAB', tabId: activeTab.id });
  if (res?.ok) {
    toggleLabel.textContent = res.result?.isOpen ? 'Exit Reader' : 'Launch Reader';
    window.close();
  }
});

openLibBtn.addEventListener('click', async () => {
  await sendMessage({ type: 'OPEN_LIBRARY' });
  window.close();
});

autoReaderChk.addEventListener('change', () => {
  sendMessage({ type: 'SAVE_SETTINGS', payload: { autoLaunchReader: autoReaderChk.checked } });
});

autoTrackChk.addEventListener('change', () => {
  sendMessage({ type: 'SAVE_SETTINGS', payload: { autoTrack: autoTrackChk.checked } });
});

init();
