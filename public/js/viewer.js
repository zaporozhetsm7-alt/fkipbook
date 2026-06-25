pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const pdfId = location.pathname.split('/').pop();
let pdfDoc = null;
let currentSpread = 1;
let totalPages = 0;
let visitId = null;
let currentPageEventId = null;
let pageEnterTime = null;
let rendering = false;

// --- Session ID (persists across tab reloads) ---
function getSessionId() {
  const key = 'fkb_session_' + pdfId;
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem(key, id);
  }
  return id;
}

// --- Analytics (non-blocking, silent failures) ---
async function api(path, body) {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function startVisit() {
  const sessionId = getSessionId();
  const data = await api('/api/visit/start', { pdfId, sessionId });
  if (data && data.visitId) visitId = data.visitId;
}

async function recordPageEnter(page) {
  if (!visitId) return;
  pageEnterTime = Date.now();
  const data = await api('/api/page/enter', { visitId, pdfId, pageNumber: page });
  if (data && data.eventId) currentPageEventId = data.eventId;
}

async function recordPageLeave() {
  if (!currentPageEventId || !pageEnterTime) return;
  const duration = (Date.now() - pageEnterTime) / 1000;
  const id = currentPageEventId;
  currentPageEventId = null;
  pageEnterTime = null;
  await api('/api/page/leave', { eventId: id, duration });
}

function endVisit() {
  recordPageLeave();
  if (!visitId) return;
  const body = JSON.stringify({ visitId });
  if (navigator.sendBeacon) {
    navigator.sendBeacon('/api/visit/end', new Blob([body], { type: 'application/json' }));
  } else {
    api('/api/visit/end', { visitId });
  }
}

window.addEventListener('pagehide', endVisit);
window.addEventListener('beforeunload', endVisit);

// --- DOM elements ---
const leftCanvas  = document.getElementById('left-canvas');
const rightCanvas = document.getElementById('right-canvas');
const prevBtn     = document.getElementById('prev-btn');
const nextBtn     = document.getElementById('next-btn');
const loadingOverlay  = document.getElementById('loading-overlay');
const currentSpreadEl = document.getElementById('current-spread');
const totalPagesEl    = document.getElementById('total-pages');
const pdfTitleEl      = document.getElementById('pdf-title');
const separator       = document.getElementById('page-separator');

// --- Rendering ---
async function renderPage(canvas, pageNum) {
  if (pageNum < 1 || pageNum > totalPages) {
    canvas.width = 0;
    canvas.height = 0;
    canvas.style.display = 'none';
    return;
  }
  canvas.style.display = 'block';

  const page = await pdfDoc.getPage(pageNum);
  const container = document.getElementById('book-container');
  const maxH = container.clientHeight - 48;
  const maxW = (container.clientWidth - 160) / 2;

  const vp0 = page.getViewport({ scale: 1 });
  const scale = Math.min(maxH / vp0.height, maxW / vp0.width, 2.5);
  const vp = page.getViewport({ scale });

  canvas.width  = vp.width;
  canvas.height = vp.height;

  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
}

async function showSpread(leftPage) {
  if (rendering) return;
  rendering = true;
  prevBtn.disabled = true;
  nextBtn.disabled = true;

  await recordPageLeave();

  const rightPage = leftPage + 1;
  const showRight = rightPage <= totalPages;
  separator.style.display = showRight ? 'block' : 'none';

  try {
    await Promise.all([
      renderPage(leftCanvas, leftPage),
      renderPage(rightCanvas, showRight ? rightPage : 0)
    ]);
  } catch (e) {
    console.error('Render error:', e);
  }

  currentSpread = leftPage;
  currentSpreadEl.textContent = showRight ? leftPage + '–' + rightPage : String(leftPage);
  prevBtn.disabled = leftPage <= 1;
  nextBtn.disabled = leftPage + 2 > totalPages;

  rendering = false;
  await recordPageEnter(leftPage);
}

// --- Navigation ---
prevBtn.addEventListener('click', () => {
  if (!rendering && currentSpread > 1) showSpread(Math.max(1, currentSpread - 2));
});
nextBtn.addEventListener('click', () => {
  if (!rendering && currentSpread + 2 <= totalPages) showSpread(currentSpread + 2);
});

document.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextBtn.click();
  if (e.key === 'ArrowLeft'  || e.key === 'ArrowUp')   prevBtn.click();
});

// Keyboard hint
const hint = document.createElement('div');
hint.id = 'keyboard-hint';
hint.textContent = '← → pour tourner les pages';
document.body.appendChild(hint);
setTimeout(() => hint.classList.add('fade'), 4000);

// --- Init ---
async function init() {
  await startVisit();

  try {
    pdfDoc = await pdfjsLib.getDocument(`/pdf/${pdfId}`).promise;
    totalPages = pdfDoc.numPages;
    totalPagesEl.textContent = totalPages;
    document.title = 'FkipBook';

    fetch('/api/pdf/' + pdfId + '/pagecount', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: totalPages })
    }).catch(() => {});

    loadingOverlay.style.display = 'none';
    await showSpread(1);
  } catch (err) {
    loadingOverlay.innerHTML =
      '<p style="color:#ff6b6b;padding:2rem">Erreur : PDF introuvable ou invalide.</p>';
    console.error(err);
  }
}

init();
