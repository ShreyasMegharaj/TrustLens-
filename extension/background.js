'use strict';

const editorUrl = chrome.runtime.getURL('popup.html');
const pendingCaptures = new Map();

function reserve(capture) {
  const id = crypto.randomUUID();
  pendingCaptures.set(id, capture);
  setTimeout(() => pendingCaptures.delete(id), 30_000);
  return id;
}

async function openEditor(tab, capture) {
  const id = reserve({ ...capture, sourceTabId: tab.id });
  try {
    await chrome.tabs.create({ windowId: tab.windowId, index: tab.index + 1, url: editorUrl + '#' + id });
  } catch (error) {
    pendingCaptures.delete(id);
    console.warn('[TrustLens] Could not open the editor:', error.message);
  }
}

// Runs in Chrome's isolated world. The page never receives the screenshot.
// The extension frame fetches it once over runtime messaging.
function mountSelector(url) {
  const host = document.createElement('div');
  const previousFocus = document.activeElement;
  host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483647 !important;';
  const root = host.attachShadow({ mode: 'closed' });
  const frame = document.createElement('iframe');
  frame.title = 'TrustLens image selection';
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0;';
  frame.src = url;
  root.append(frame);
  document.documentElement.append(host);
  if (host.showPopover) {
    host.popover = 'manual';
    host.showPopover();
  }
  frame.focus();

  const origin = new URL(url).origin;
  function onMessage(event) {
    if (event.source === frame.contentWindow && event.origin === origin && event.data === 'trustlens-close') close();
  }
  function close() {
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pagehide', close);
    host.remove();
    delete globalThis.trustLensClose;
    previousFocus?.focus?.({ preventScroll: true });
    return true;
  }
  globalThis.trustLensClose = close;
  window.addEventListener('message', onMessage);
  window.addEventListener('pagehide', close);
}

// Runs before the overlay is mounted. Keep only visible image locations so
// the user can opt into previewing the full file behind a selection.
function pageImages() {
  if (globalThis.trustLensClose?.()) return null;
  const images = [];
  for (const img of document.images) {
    if (!img.complete || !img.naturalWidth || !/^https?:/.test(img.currentSrc)) continue;
    const rect = img.getBoundingClientRect();
    const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
    const right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom);
    if (right - x < 64 || bottom - y < 64) continue;
    if (document.elementFromPoint((x + right) / 2, (y + bottom) / 2) !== img) continue;
    images.push({
      url: img.currentSrc, left: x / innerWidth, top: y / innerHeight,
      right: right / innerWidth, bottom: bottom / innerHeight,
    });
    if (images.length === 48) break;
  }
  return images;
}

async function selectOnPage(tab) {
  if (tab.url?.startsWith(editorUrl)) return;
  const tabId = tab.id;
  // A second click dismisses the selector without capturing its controls.
  let documentId, images;
  if (/^https?:/.test(tab.url)) {
    try {
      const [active] = await chrome.scripting.executeScript({
        target: { tabId }, func: pageImages,
      });
      if (active.result === null) return;
      images = active.result;
      documentId = active.documentId;
    } catch { /* Some browser-managed pages permit capture but forbid injection. */ }
  }

  const isActive = async () => (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0]?.id === tabId;
  if (!await isActive()) return;
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  if (!await isActive()) return;
  if (!documentId) return openEditor(tab, { dataUrl });

  const id = reserve({ dataUrl, images, sourceTabId: tabId, inline: true });
  try {
    // Target the same document even if the user navigates during capture.
    await chrome.scripting.executeScript({
      target: { tabId, documentIds: [documentId] }, func: mountSelector, args: [editorUrl + '#' + id],
    });
  } catch (error) {
    pendingCaptures.delete(id);
    throw error;
  }
}

chrome.action.onClicked.addListener((tab) => {
  void selectOnPage(tab).catch(() => openEditor(tab, {
    error: 'This page could not be captured. Open a regular web page and click TrustLens again.',
  }));
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'trustlens-check-image',
      title: 'Check with TrustLens',
      contexts: ['image'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab && info.menuItemId === 'trustlens-check-image' && info.srcUrl) {
    void openEditor(tab, { imageUrl: info.srcUrl });
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'open-capture' || sender.url !== editorUrl + '#' + message.id) return;
  const capture = pendingCaptures.get(message.id);
  const authorized = capture?.inline
    ? sender.tab?.id === capture.sourceTabId && sender.frameId > 0
    : sender.frameId === 0;
  if (!capture || !authorized) return respond(null);
  pendingCaptures.delete(message.id);
  respond(capture);
});
