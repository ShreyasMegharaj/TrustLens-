'use strict';

const DEFAULTS = {
  backendUrl: 'https://trustlens-backend-75mv.onrender.com/api',
  mlServiceUrl: 'https://trustlens-ml-cm23.onrender.com',
  websiteUrl: 'https://frontend-gilt-pi-88.vercel.app',
};

const imageExtensions = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
};
const get = (id) => document.getElementById(id);
const image = get('sourceImage');
const surface = get('surface');
const selection = get('selection');
const coordinateInputs = {
  x: get('cropX'), y: get('cropY'), width: get('cropWidth'), height: get('cropHeight'),
};
let settings;
let sourceFile;
let screenshot = false;
let crop;
let drag;
let submission;
let previewUrl;

function showEditor() {
  get('review').hidden = true;
  get('editor').hidden = false;
}

function showReview(title, status = '') {
  get('editor').hidden = true;
  get('review').hidden = false;
  get('reviewTitle').textContent = title;
  get('status').textContent = status;
  for (const id of ['result', 'reviewError', 'history', 'retry', 'edit']) get(id).hidden = true;
}

function showError(error) {
  showReview(error.code?.startsWith('VISION_') ? 'Visual review unavailable' : 'Unable to complete review');
  get('reviewError').textContent = error.message;
  get('reviewError').hidden = false;
  get('retry').hidden = !submission || error.retryable === false || (error.status >= 400 && error.status < 500);
  get('edit').hidden = !sourceFile;
}

function normalizedUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an HTTP or HTTPS address without credentials, a query, or a fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

function updateLinks() {
  get('openSite').href = settings.websiteUrl;
  get('history').href = `${settings.websiteUrl}/history`;
}

get('settingsButton').addEventListener('click', () => {
  if (!settings) return;
  for (const key of Object.keys(DEFAULTS)) get(key).value = settings[key];
  get('settingsError').hidden = true;
  get('settings').showModal();
});
get('cancelSettings').addEventListener('click', () => get('settings').close());
get('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const updated = Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, normalizedUrl(get(key).value)]));
    if (!updated.backendUrl.endsWith('/api')) updated.backendUrl += '/api';
    await chrome.storage.sync.set(updated);
    settings = updated;
    updateLinks();
    get('settings').close();
  } catch (error) {
    get('settingsError').textContent = error.message;
    get('settingsError').hidden = false;
  }
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const imageBounds = () => ({ x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight });

function setCrop(next) {
  crop = next;
  selection.hidden = !next;
  get('clearCrop').disabled = !next;
  get('analyze').disabled = !next;

  if (next) {
    const bounds = imageBounds();
    selection.style.left = `${100 * next.x / bounds.width}%`;
    selection.style.top = `${100 * next.y / bounds.height}%`;
    selection.style.width = `${100 * next.width / bounds.width}%`;
    selection.style.height = `${100 * next.height / bounds.height}%`;
  }
  for (const [key, input] of Object.entries(coordinateInputs)) {
    input.value = next?.[key] ?? '';
  }
}

get('fullImage').addEventListener('click', () => setCrop(imageBounds()));
get('clearCrop').addEventListener('click', () => setCrop(undefined));
for (const [key, input] of Object.entries(coordinateInputs)) {
  input.addEventListener('change', () => {
    const bounds = imageBounds();
    const next = { ...(crop || bounds) };
    if (Number.isFinite(input.valueAsNumber)) next[key] = Math.round(input.valueAsNumber);
    next.x = clamp(next.x, 0, bounds.width - 1);
    next.y = clamp(next.y, 0, bounds.height - 1);
    next.width = clamp(next.width, 1, bounds.width - next.x);
    next.height = clamp(next.height, 1, bounds.height - next.y);
    setCrop(next);
  });
}

function imagePoint(event) {
  const rect = image.getBoundingClientRect();
  return {
    x: Math.round(clamp((event.clientX - rect.left) / rect.width, 0, 1) * image.naturalWidth),
    y: Math.round(clamp((event.clientY - rect.top) / rect.height, 0, 1) * image.naturalHeight),
  };
}

surface.addEventListener('pointerdown', (event) => {
  if (!screenshot || drag || event.button !== 0) return;
  drag = {
    id: event.pointerId, start: imagePoint(event), original: crop,
    corner: event.target.dataset.corner, move: event.target === selection,
  };
  surface.setPointerCapture(event.pointerId);
  event.preventDefault();
});

function updateDrag(event) {
  if (drag?.id !== event.pointerId) return;
  const { start, original, corner, move } = drag;
  const point = imagePoint(event);
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  const bounds = imageBounds();

  if (corner) {
    let { x, y, width, height } = original;
    const right = x + width;
    const bottom = y + height;
    if (corner.endsWith('w')) x = clamp(x + dx, 0, right - 1);
    if (corner.startsWith('n')) y = clamp(y + dy, 0, bottom - 1);
    width = corner.endsWith('w') ? right - x : clamp(width + dx, 1, bounds.width - x);
    height = corner.startsWith('n') ? bottom - y : clamp(height + dy, 1, bounds.height - y);
    setCrop({ x, y, width, height });
  } else if (move) {
    setCrop({
      ...original,
      x: clamp(original.x + dx, 0, bounds.width - original.width),
      y: clamp(original.y + dy, 0, bounds.height - original.height),
    });
  } else if (dx && dy) {
    setCrop({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), width: Math.abs(dx), height: Math.abs(dy) });
  } else {
    setCrop(original);
  }
}

surface.addEventListener('pointermove', updateDrag);
surface.addEventListener('pointerup', (event) => {
  updateDrag(event);
  if (drag?.id === event.pointerId) drag = undefined;
});
surface.addEventListener('lostpointercapture', (event) => {
  if (drag?.id !== event.pointerId) return;
  setCrop(drag.original);
  drag = undefined;
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || get('settings').open || get('editor').hidden || !screenshot) return;
  if (drag) {
    const { id, original } = drag;
    drag = undefined;
    surface.releasePointerCapture(id);
    setCrop(original);
  } else {
    setCrop(undefined);
  }
});

async function cropFile() {
  const { x, y, width, height } = crop;
  if (!x && !y && width === image.naturalWidth && height === image.naturalHeight) return sourceFile;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(image, x, y, width, height, 0, 0, width, height);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('Could not save this crop. Try selecting a smaller area.');
  return new File([png], 'screenshot-crop.png', { type: png.type });
}

async function upload(url, file, source, timeout) {
  const form = new FormData();
  form.append('file', file);
  form.append('source', source);
  const response = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(timeout) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Review service returned HTTP ${response.status}.`);
    error.status = response.status;
    error.code = data.code;
    error.retryable = data.retryable;
    throw error;
  }
  if (!['visual_review', 'compression_only'].includes(data.analysisMode)) {
    throw new Error('The connected analysis service needs the current TrustLens backend release.');
  }
  return data;
}

async function analyze(file) {
  const source = screenshot ? 'screenshot' : 'web_image';
  try {
    return await upload(`${settings.backendUrl}/verify`, file, source, 150_000);
  } catch (error) {
    if (screenshot || !/\.jpe?g$/i.test(file.name) || (error.status > 0 && error.status < 500)) throw error;
    try {
      return await upload(`${settings.mlServiceUrl}/analyze/document`, file, source, 30_000);
    } catch {
      throw error;
    }
  }
}

function renderResult(data) {
  showReview(data.label || 'Inconclusive');
  get('report').textContent = data.claudeReport || data.report || '';
  const findings = (data.observations || []).map(({ location, finding }) => {
    const item = document.createElement('li');
    item.textContent = `${location} · ${finding}`;
    return item;
  });
  get('findings').replaceChildren(...findings);
  get('findings').hidden = findings.length === 0;

  const measurements = Object.entries(data.ela_details || {}).filter(([, value]) => Number.isFinite(value));
  get('signalList').replaceChildren(...measurements.flatMap(([name, value]) => {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = name.replaceAll('_', ' ');
    description.textContent = value.toFixed(3);
    return [term, description];
  }));
  get('signals').hidden = measurements.length === 0;
  get('signals').open = false;
  get('result').hidden = false;
  get('history').hidden = false;
  get('edit').hidden = false;
}

async function submit(file) {
  submission = file;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  get('reviewImage').src = previewUrl;
  get('reviewImage').hidden = false;
  showReview('Reviewing evidence', 'Waiting for the analysis service…');
  try {
    renderResult(await analyze(file));
  } catch (error) {
    showError(error.name === 'TimeoutError' ? new Error('The analysis service timed out. You can retry this selection.') : error);
  }
}

get('analyze').addEventListener('click', async () => {
  get('analyze').disabled = true;
  submission = undefined;
  try {
    await submit(screenshot ? await cropFile() : sourceFile);
  } catch (error) {
    showError(error);
  } finally {
    get('analyze').disabled = screenshot && !crop;
  }
});
get('retry').addEventListener('click', () => void submit(submission));
get('edit').addEventListener('click', showEditor);

async function init() {
  showReview('Preparing capture');
  get('reviewImage').hidden = true;
  const id = window.location.hash.slice(1);
  const [capture, saved] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'open-capture', id }),
    chrome.storage.sync.get(DEFAULTS),
  ]);
  settings = Object.fromEntries(Object.keys(DEFAULTS).map((key) => {
    try { return [key, normalizedUrl(saved[key])]; }
    catch { return [key, DEFAULTS[key]]; }
  }));
  if (!settings.backendUrl.endsWith('/api')) settings.backendUrl += '/api';
  updateLinks();
  if (!capture) throw new Error('This capture has expired. Return to the page and click TrustLens for a fresh screenshot.');
  if (Number.isInteger(capture.sourceTabId)) {
    const back = get('backToPage');
    back.hidden = false;
    back.addEventListener('click', async () => {
      try {
        const sourceTab = await chrome.tabs.update(capture.sourceTabId, { active: true });
        await chrome.windows.update(sourceTab.windowId, { focused: true });
      } catch {
        get('pageNotice').textContent = 'The original tab is no longer open.';
        get('pageNotice').hidden = false;
        back.hidden = true;
      }
    });
  }
  if (capture.error) throw new Error(capture.error);

  screenshot = Boolean(capture.dataUrl);
  let response;
  if (screenshot) {
    response = await fetch(capture.dataUrl);
  } else {
    const target = new URL(capture.imageUrl);
    if (!['http:', 'https:', 'data:', 'blob:'].includes(target.protocol)) {
      throw new Error('This image address cannot be opened. Use a screenshot crop to review it.');
    }
    try {
      response = await fetch(target, { signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new Error('Could not open the original image. Use a screenshot crop to review it.');
    }
  }
  if (!response.ok) throw new Error('Could not open the original image. Use a screenshot crop to review it.');
  const blob = await response.blob();
  const extension = imageExtensions[blob.type] || new URL(capture.imageUrl || 'https://example.invalid').pathname
    .match(/\.(jpe?g|png|webp|bmp|tiff)$/i)?.[1];
  if (!extension) throw new Error('This image format is unsupported. Use a screenshot crop to review it.');
  const file = new File([blob], screenshot ? 'screenshot.png' : `web-image.${extension}`, { type: blob.type });
  image.src = URL.createObjectURL(file);
  await image.decode();
  sourceFile = file;
  get('originalSize').textContent = `${image.naturalWidth} × ${image.naturalHeight} px`;
  if (screenshot) {
    surface.classList.add('croppable');
  } else {
    get('editorTitle').textContent = 'Review web image';
    get('instructions').textContent = 'Preview the original image before sending it for review.';
    get('cropActions').hidden = true;
    get('coordinates').hidden = true;
    get('analyze').textContent = 'Analyze image';
    get('analyze').disabled = false;
    get('uploadNote').textContent = 'TrustLens uploads the original image when you choose Analyze image.';
    get('edit').textContent = 'Back to image';
  }
  showEditor();
}

init().catch(showError);
