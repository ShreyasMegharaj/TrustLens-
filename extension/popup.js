'use strict';

const LOCAL = {
  backendUrl: 'http://localhost:5000/api',
  mlServiceUrl: 'http://localhost:5001',
  websiteUrl: 'http://localhost:5173',
};
const HOSTED = {
  backendUrl: 'https://trustlens-backend-75mv.onrender.com/api',
  mlServiceUrl: 'https://trustlens-ml-cm23.onrender.com',
  websiteUrl: 'https://frontend-gilt-pi-88.vercel.app',
};
const get = (id) => document.getElementById(id);
const capture = get('capture');
const surface = get('surface');
const image = get('sourceImage');
const selection = get('selection');
const toolbar = get('toolbar');
const review = get('review');
const fields = { x: get('cropX'), y: get('cropY'), width: get('cropWidth'), height: get('cropHeight') };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const bounds = () => ({ x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight });
const size = (box) => box.width + ' × ' + box.height + ' px';
let settings, sourceFile, crop, drag, previewUrl, request;
let screenshot = false;
let pageImages = [], savedCrop, originalUrl;
const MIN_CROP = 256;

function dismiss() {
  request?.abort();
  if (window.parent === window) window.close();
  else window.parent.postMessage('trustlens-close', '*');
}

function normalize(key, value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP or HTTPS address without credentials, query, or fragment.');
  }
  const address = url.href.replace(/\/+$/, '');
  return key === 'backendUrl' && !address.endsWith('/api') ? address + '/api' : address;
}

function fillSettings(values) {
  for (const key of Object.keys(LOCAL)) get(key).value = values[key];
}

document.querySelectorAll('.close').forEach(button => button.addEventListener('click', dismiss));
document.querySelectorAll('[data-cancel]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
document.querySelectorAll('.settings-button').forEach(button => button.addEventListener('click', () => {
  if (!settings) return;
  fillSettings(settings);
  get('settingsError').hidden = true;
  get('openSite').href = settings.websiteUrl;
  get('settings').showModal();
}));
for (const [id, values] of [['local', LOCAL], ['hosted', HOSTED]]) {
  get(id).addEventListener('click', () => fillSettings(values));
}
get('settingsForm').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const updated = Object.fromEntries(Object.keys(LOCAL).map(key => [key, normalize(key, get(key).value)]));
    await chrome.storage.sync.set(updated);
    settings = updated;
    get('settings').close();
  } catch (error) {
    get('settingsError').textContent = error.message;
    get('settingsError').hidden = false;
  }
});

// All crop coordinates are in the original bitmap, including at non-100% browser zoom.
function position(element, x, y) {
  element.style.left = clamp(Math.round(x), 12, innerWidth - element.offsetWidth - 12) + 'px';
  element.style.top = clamp(Math.round(y), 12, innerHeight - element.offsetHeight - 12) + 'px';
}

function layout() {
  const panel = review.hidden ? toolbar : review;
  if (panel.hidden || drag) return;
  const w = panel.offsetWidth, h = panel.offsetHeight;
  const center = (innerWidth - w) / 2;
  if (!crop) {
    const top = panel === review ? (innerHeight - h) / 2 : screenshot ? 20 : innerHeight - h - 24;
    return position(panel, center, top);
  }
  const rect = selection.getBoundingClientRect();
  const x = rect.left + (rect.width - w) / 2;
  const y = rect.top + (rect.height - h) / 2;
  const gap = 16;
  const below = innerHeight - rect.bottom >= h + gap + 12;
  const above = rect.top >= h + gap + 12;
  if (panel === review || !(below || above)) {
    if (innerWidth - rect.right >= w + gap + 12) return position(panel, rect.right + gap, y);
    if (rect.left >= w + gap + 12) return position(panel, rect.left - w - gap, y);
  }
  if (below) return position(panel, x, rect.bottom + gap);
  if (above) return position(panel, x, rect.top - gap - h);
  // A full-screen selection has no free margin. The controls are never part of the crop.
  position(panel, x, panel === toolbar ? innerHeight - h - 20 : y);
}
const resize = new ResizeObserver(layout);
resize.observe(toolbar);
resize.observe(review);
window.addEventListener('resize', layout);

function matchingOriginal(box) {
  if (!box || !screenshot) return;
  const { width, height } = bounds();
  const matches = pageImages.filter(item => {
    const dx = Math.min(box.x + box.width, item.right * width) - Math.max(box.x, item.left * width);
    const dy = Math.min(box.y + box.height, item.bottom * height) - Math.max(box.y, item.top * height);
    return dx > 0 && dy > 0 && dx * dy >= 0.8 * box.width * box.height;
  });
  return matches.length === 1 ? matches[0].url : undefined;
}

function setCrop(next) {
  crop = next;
  originalUrl = matchingOriginal(crop);
  get('original').hidden = !originalUrl;
  get('backToCrop').hidden = !savedCrop;
  get('uploadNote').textContent = !screenshot
    ? 'Analyze sends this entire image for review.'
    : crop && Math.min(crop.width, crop.height) < MIN_CROP
      ? 'For an origin check, select at least ' + MIN_CROP + ' px on each side or use the original.'
      : originalUrl ? 'Analyze sends only the crop. Preview the original for more detail.'
        : 'Only the selected area is sent for analysis.';
  selection.hidden = !crop;
  capture.classList.toggle('selected', !!crop);
  get('instructions').hidden = !screenshot || !!crop;
  get('fullImage').hidden = !screenshot || !!crop;
  get('clearCrop').hidden = get('dimensions').hidden = !crop;
  get('analyze').hidden = get('uploadNote').hidden = screenshot && !crop;
  if (crop) {
    const { width, height } = bounds();
    Object.assign(selection.style, {
      left: 100 * crop.x / width + '%', top: 100 * crop.y / height + '%',
      width: 100 * crop.width / width + '%', height: 100 * crop.height / height + '%',
    });
    selection.classList.toggle('small', selection.offsetWidth < 48 || selection.offsetHeight < 48);
    get('pixels').textContent = size(crop);
  }
  layout();
}

get('fullImage').addEventListener('click', () => setCrop(bounds()));
get('clearCrop').addEventListener('click', () => setCrop(null));
get('dimensions').addEventListener('click', () => {
  for (const [key, field] of Object.entries(fields)) field.value = crop[key];
  get('coordinates').showModal();
});
get('cropForm').addEventListener('submit', event => {
  event.preventDefault();
  const { width, height } = bounds();
  const x = clamp(fields.x.valueAsNumber, 0, width - 1);
  const y = clamp(fields.y.valueAsNumber, 0, height - 1);
  setCrop({ x, y, width: clamp(fields.width.valueAsNumber, 1, width - x), height: clamp(fields.height.valueAsNumber, 1, height - y) });
  get('coordinates').close();
});

function pixel(event) {
  const rect = image.getBoundingClientRect();
  return {
    x: Math.round(clamp((event.clientX - rect.left) / rect.width, 0, 1) * image.naturalWidth),
    y: Math.round(clamp((event.clientY - rect.top) / rect.height, 0, 1) * image.naturalHeight),
  };
}

surface.addEventListener('pointerdown', event => {
  if (!screenshot || drag || event.button !== 0 || !review.hidden) return;
  drag = {
    id: event.pointerId, start: pixel(event), original: crop,
    edge: event.target.dataset.edge, move: event.target === selection,
  };
  toolbar.hidden = true;
  surface.setPointerCapture(event.pointerId);
  event.preventDefault();
});

function updateDrag(event) {
  if (drag?.id !== event.pointerId) return;
  const { start, original, edge, move } = drag;
  const point = pixel(event);
  const dx = point.x - start.x, dy = point.y - start.y;
  const frame = bounds();
  if (edge) {
    let { x, y, width, height } = original;
    const right = x + width, bottom = y + height;
    if (edge.includes('w')) x = clamp(x + dx, 0, right - 1);
    if (edge.includes('n')) y = clamp(y + dy, 0, bottom - 1);
    width = edge.includes('e') ? clamp(width + dx, 1, frame.width - x) : right - x;
    height = edge.includes('s') ? clamp(height + dy, 1, frame.height - y) : bottom - y;
    setCrop({ x, y, width, height });
  } else if (move) {
    setCrop({
      ...original, x: clamp(original.x + dx, 0, frame.width - original.width),
      y: clamp(original.y + dy, 0, frame.height - original.height),
    });
  } else if (dx && dy) {
    setCrop({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), width: Math.abs(dx), height: Math.abs(dy) });
  } else {
    setCrop(original);
  }
  get('sizeTag').hidden = !crop;
  if (crop) {
    get('sizeTag').textContent = size(crop);
    position(get('sizeTag'), event.clientX + 16, event.clientY + 16);
  }
}

function endDrag(cancel) {
  const { id, original } = drag;
  drag = null;
  if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  get('sizeTag').hidden = true;
  toolbar.hidden = false;
  setCrop(cancel ? original : crop);
}
surface.addEventListener('pointermove', updateDrag);
surface.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  updateDrag(event);
  endDrag(false);
});
surface.addEventListener('lostpointercapture', event => {
  if (drag?.id === event.pointerId) endDrag(true);
});
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || event.repeat) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (drag) endDrag(true);
    else dismiss();
  }
  if (event.key === 'Enter' && !toolbar.hidden && !get('analyze').hidden && !event.target.closest('button')) {
    event.preventDefault();
    get('analyze').click();
  }
});

async function cropFile() {
  const { x, y, width, height } = crop;
  if (!x && !y && width === image.naturalWidth && height === image.naturalHeight) return sourceFile;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(image, x, y, width, height, 0, 0, width, height);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('Could not save this crop. Select a smaller area.');
  return new File([png], 'screenshot-crop.png', { type: png.type });
}

async function upload(url, file, timeout, signal) {
  const form = new FormData();
  form.append('file', file);
  form.append('source', screenshot ? 'screenshot' : 'web_image');
  const response = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'The review service returned HTTP ' + response.status + '.');
    error.status = response.status;
    error.retryable = data.retryable;
    throw error;
  }
  if (!['image_origin', 'visual_review', 'compression_only'].includes(data.analysisMode)) {
    throw new Error('Update the connected TrustLens service to review this image.');
  }
  return data;
}

async function analyze(file, signal) {
  const { backendUrl, mlServiceUrl } = settings;
  try {
    return await upload(backendUrl + '/verify', file, 150_000, signal);
  } catch (error) {
    if (signal.aborted || !/\.(jpe?g|png|webp)$/i.test(file.name) || (error.status >= 400 && error.status < 500)) throw error;
    try {
      return await upload(mlServiceUrl + '/analyze/image', file, 30_000, signal);
    } catch {
      throw error;
    }
  }
}

function showEditor() {
  review.hidden = true;
  capture.hidden = toolbar.hidden = false;
  capture.classList.remove('in-review');
  setCrop(crop);
}

function showReview(state, title, description, reasons = []) {
  capture.classList.add('in-review');
  toolbar.hidden = true;
  review.dataset.state = state;
  get('reviewTitle').textContent = title;
  get('status').textContent = description;
  get('findings').replaceChildren(...reasons.map(reason => {
    const li = document.createElement('li');
    li.textContent = reason;
    return li;
  }));
  get('findings').hidden = !reasons.length;
  get('reviewError').hidden = true;
  get('retry').hidden = true;
  get('reviewOriginal').hidden = state !== 'unsure' || !screenshot || !originalUrl;
  get('done').hidden = state === 'busy';
  get('edit').hidden = !sourceFile;
  get('edit').textContent = state === 'busy' ? 'Cancel' : screenshot ? 'Adjust area' : 'Back to image';
  review.querySelector('.settings-button').hidden = state === 'busy' || !settings;
  review.hidden = false;
  layout();
}

function showError(error) {
  showReview('error', 'Couldn’t analyze', '');
  let message = error.message;
  if (error.name === 'TimeoutError') message = 'The service took too long. Try this selection again.';
  if (error instanceof TypeError && /fetch/i.test(message)) message = 'Can’t reach TrustLens. Check your connection and the service addresses in Settings.';
  get('reviewError').textContent = message;
  get('reviewError').hidden = false;
  get('retry').hidden = !sourceFile || error.retryable === false || (error.status >= 400 && error.status < 500);
  get('done').hidden = !get('retry').hidden;
  layout();
}

function renderResult(data) {
  const isPhoto = data.analysisMode === 'image_origin';
  const verdict = data.verdict;
  const observations = (data.observations || []).filter(item => item?.finding).map(item =>
    [item.location, item.finding].filter(Boolean).join(' — '));
  const reasons = Array.isArray(data.reasons) ? data.reasons.filter(text => typeof text === 'string' && text.trim()) : [];
  const summary = (data.claudeReport || data.report || '').split(/(?<=[.!?])\s+/)[0];
  let title = 'Unsure', state = 'unsure', description = 'Origin inconclusive';
  if (isPhoto && (verdict === 'REAL' || verdict === 'FAKE')) {
    const real = verdict === 'REAL';
    state = real ? 'real' : 'fake';
    title = real ? 'Real' : 'AI-generated';
    description = screenshot ? 'Estimate from screenshot pixels' : 'Photo origin estimate';
    if (!reasons.length && summary) reasons.push(summary);
  } else if (verdict === 'SUSPICIOUS' || verdict === 'TAMPERED') {
    description = 'Possible edit detected';
  } else if (verdict === 'CLEAN') {
    description = 'Visual check only';
    reasons.push('No clear edits stood out, but this check can’t establish how the image was made.');
  }
  if (observations.length) reasons.splice(isPhoto && reasons.length ? 1 : 0, 0, ...observations);
  if (!reasons.length) reasons.push(summary || 'There isn’t enough evidence to identify the source.');
  if (screenshot && title === 'Unsure' && reasons.length === 1 && Math.min(crop.width, crop.height) >= MIN_CROP) {
    reasons.push(originalUrl ? 'The full web image may preserve detail lost in a screenshot.'
      : 'Try a larger area with just one photo, or check the original image.');
  }
  showReview(state, title, description, [...new Set(reasons)].slice(0, 2));
}

async function submit() {
  if (request || !sourceFile || (screenshot && !crop)) return;
  const controller = new AbortController();
  request = controller;
  get('preview').hidden = true;
  showReview('busy', 'Analyzing…', screenshot ? 'Checking the selected area' : 'Checking the original image');
  try {
    const file = screenshot ? await cropFile() : sourceFile;
    if (controller.signal.aborted) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    get('reviewImage').src = previewUrl;
    get('preview').hidden = false;
    const data = await analyze(file, controller.signal);
    if (!controller.signal.aborted) renderResult(data);
  } catch (error) {
    if (!controller.signal.aborted) showError(error);
  } finally {
    if (request === controller) request = null;
  }
}

get('analyze').addEventListener('click', submit);
get('retry').addEventListener('click', submit);
get('edit').addEventListener('click', () => {
  request?.abort();
  request = null;
  showEditor();
});

async function originalImage(imageUrl, signal) {
  const url = new URL(imageUrl);
  if (!['http:', 'https:', 'data:', 'blob:'].includes(url.protocol)) {
    throw new Error('Use the toolbar icon to select this image instead.');
  }
  let response;
  try {
    const timeout = AbortSignal.timeout(20_000);
    response = await fetch(url, {
      credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error();
  } catch {
    throw new Error('Couldn’t open the original. Click TrustLens on the page to select it.');
  }
  const blob = await response.blob();
  if (blob.size > 50 * 1024 * 1024) throw new Error('This file exceeds 50 MB. Select a crop instead.');
  const formats = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/tiff': 'tiff' };
  const ext = formats[blob.type] || url.pathname.match(/\.(jpe?g|png|webp|bmp|tiff)$/i)?.[1];
  if (!ext) throw new Error('Unsupported file type. Use the toolbar icon to select this image instead.');
  return new File([blob], 'web-image.' + ext, { type: blob.type });
}

// Choosing the original opens a separate preview. No upload happens here.
async function previewOriginal() {
  if (request || !originalUrl) return;
  const controller = new AbortController();
  request = controller;
  get('preview').hidden = true;
  showReview('busy', 'Opening image…', 'Preparing the original for review');
  let url;
  try {
    const file = await originalImage(originalUrl, controller.signal);
    if (controller.signal.aborted) return;
    url = URL.createObjectURL(file);
    const preview = new Image();
    preview.src = url;
    await preview.decode();
    if (controller.signal.aborted) return;
    savedCrop = { file: sourceFile, url: image.src, box: crop };
    sourceFile = file;
    image.src = url;
    url = null;
    screenshot = false;
    crop = null;
    capture.classList.add('original');
    showEditor();
  } catch {
    if (!controller.signal.aborted) {
      showError(Object.assign(new Error('Couldn’t open this original. You can still analyze the crop.'), { retryable: false }));
    }
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (request === controller) request = null;
  }
}

get('original').addEventListener('click', previewOriginal);
get('reviewOriginal').addEventListener('click', previewOriginal);
get('backToCrop').addEventListener('click', async () => {
  if (!savedCrop || request) return;
  toolbar.hidden = true;
  URL.revokeObjectURL(image.src);
  sourceFile = savedCrop.file;
  image.src = savedCrop.url;
  crop = savedCrop.box;
  savedCrop = null;
  await image.decode();
  screenshot = true;
  capture.classList.remove('original');
  showEditor();
});

async function init() {
  const id = window.location.hash.slice(1);
  const data = await chrome.runtime.sendMessage({ type: 'open-capture', id });
  if (!data) {
    if (window.parent !== window) return dismiss();
    throw new Error('This capture has expired. Return to the page and click TrustLens again.');
  }
  const saved = await chrome.storage.sync.get(LOCAL);
  settings = Object.fromEntries(Object.keys(LOCAL).map(key => {
    try { return [key, normalize(key, saved[key])]; }
    catch { return [key, LOCAL[key]]; }
  }));
  if (data.error) throw new Error(data.error);

  screenshot = !!data.dataUrl;
  if (!screenshot) {
    showReview('busy', 'Opening image…', 'Preparing the original for review');
    capture.classList.add('original');
  }
  pageImages = data.images || [];
  const file = screenshot
    ? new File([await (await fetch(data.dataUrl)).blob()], 'screenshot.png', { type: 'image/png' })
    : await originalImage(data.imageUrl);
  image.src = URL.createObjectURL(file);
  await image.decode();
  sourceFile = file;
  get('originalSize').textContent = 'Full view · ' + size(bounds());
  showEditor();
  if (window.parent !== window) window.focus();
}

init().catch(showError);
