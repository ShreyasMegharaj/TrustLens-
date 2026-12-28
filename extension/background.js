'use strict';

const editorUrl = chrome.runtime.getURL('popup.html');
const pendingCaptures = new Map();

async function openEditor(tab, capture) {
  const id = crypto.randomUUID();
  pendingCaptures.set(id, { ...capture, sourceTabId: tab.id });
  setTimeout(() => pendingCaptures.delete(id), 30_000);
  try {
    await chrome.tabs.create({ windowId: tab.windowId, index: tab.index + 1, url: `${editorUrl}#${id}` });
  } catch (error) {
    pendingCaptures.delete(id);
    console.warn('[TrustLens] Could not open the crop editor:', error.message);
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url?.startsWith(editorUrl)) return;

  let capture;
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const [activeTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (activeTab?.id !== tab.id) throw new Error('The active tab changed during capture.');
    capture = { dataUrl };
  } catch (error) {
    capture = { error: `Could not capture this tab. Return to the page and click TrustLens again. ${error.message}` };
  }
  await openEditor(tab, capture);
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
  if (message?.type !== 'open-capture' || sender.url !== `${editorUrl}#${message.id}`) return;
  respond(pendingCaptures.get(message.id) || null);
  pendingCaptures.delete(message.id);
});
