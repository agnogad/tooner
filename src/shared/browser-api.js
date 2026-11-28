/**
 * Unified WebExtension API wrapper for Chrome (MV3) and Firefox (MV3).
 * Normalizes `browser.*` and `chrome.*` into a Promise-based interface.
 */
export const ext = (() => {
  const api = typeof globalThis.browser !== 'undefined' ? globalThis.browser : globalThis.chrome;
  return api;
})();

export function getRuntimeURL(path) {
  return ext.runtime.getURL(path);
}

export async function sendMessage(message) {
  return ext.runtime.sendMessage(message);
}

export async function sendTabMessage(tabId, message) {
  return ext.tabs.sendMessage(tabId, message);
}

export async function getActiveTab() {
  const tabs = await ext.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}
