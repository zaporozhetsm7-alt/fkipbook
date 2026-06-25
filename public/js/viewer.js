pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const pdfId = location.pathname.split('/').pop();
let pdfDoc = null;
let currentSpread = 1; // left page number (always odd or 1)
let totalPages = 0;
let visitId = null;
let currentPageEventId = null;
let pageEnterTime = null;
let sessionId = null;

// --- Session & analytics ---

function getSessionId() {
  let id = sessionStorage.getItem('fkb_session_' + pdfId);
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now();
    sessionStorage.setItem('fkb_session_' + pdfId, id);
  }
  return id;
}

async function startVisit() {
  sessionId = getSessionId();
  try {
    const res = await fetch('/api/visit/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfId, sessionId })
    });
    const data = await res.json();
    visitId = data.visitId;
  } catch (e) { /* analytics non-blocking */ }
}

async function recordPageEnter(page) {
  if (!visitId) return;
  pageEnterTime = Date.now();
  try {
    const res = await fetch('/api/page/enter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitId, pdfId, pageNumber: page })
    });
    const data = await res.json();
    currentPageEventId = data.eventId;
  } catch (e) {}
}

async function recordPageLeave() {
  if (!currentPageEventId || !pageEnterTime) return;
  const duration = (Date.now() - pageEnterTime) / 1000;
  const id = currentPageEventId;
  currentPageEventId = null;
  pageEnterTime = null;
  try {
    await fetch('/api/page/leave', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: id, duration })
    });
  } catch (e) {}
}

async function endVisit() {
  await recordPageLeave();
  if (!visitId) return;
  navigator.sendBeacon && navigator.sendBeacon('/api/visit/end',
    new Blob([JSON.stringify({ visitId })], { type: 'application/json' }));
}

window.addEventListener('pagehide', endVisit);
window.addEventListener('beforeunload', endVisit);

// --- Rendering ---

const leftCanvas = document.getElementById('left-canvas');
const rightCanvas = document.getElementById('right-canvas');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');
const loadingOverlay = document.getElementById('loading-overlay');
const currentSpreadEl = document.getElementById('current-spread');
const totalPagesEl = document.getElementById('total-pages');
const pdfTitleEl = document.getElementById('pdf-title');
const separator = document.getElementById('page-separator');

async function renderPage(canvas, pageNum) {
  if (pageNum < 1 || pageNum > totalPages) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.style.display = 'none';
    return;
  }
  canvas.style.display = 'block';
  const page = await pdfDoc.getPage(pageNum);

  const containerH = document.getElementById('book-container').clientHeight - 48;
  const containerW = (document.getElementById('book-container').clientWidth - 120) / 2;

  const viewport = page.getViewport({ scale: 1 });
  const scaleH = containerH / viewport.height;
  const scaleW = containerW / viewport.width;
  const scale = Math.min(scaleH, scaleW, 2);
  const scaled = page.getViewport({ scale });

  canvas.width = scaled.width;
  canvas.height = scaled.height;

  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport: scaled }).promise;
}

async function showSpread(leftPage) {
  await recordPageLeave();

  prevBtn.disabled = true;
  nextBtn.disabled = true;

  const rightPage = leftPage + 1;

  // Hide separator if only one page shown
  const showRight = rightPage <= totalPages;
  separator.style.display = showRight ? 'block' : 'none';

  await Promise.all([
    renderPage(leftCanvas, leftPage),
    renderPage(rightCanvas, showRight ? rightPage : 0)
  ]);

  currentSpread = leftPage;
  currentSpreadEl.textContent = leftPage + (showRight ? '–' + rightPage : '');
  prevBtn.disabled = leftPage <= 1;
  nextBtn.disabled = rightPage >= totalPages && leftPage >= totalPages;

  await recordPageEnter(leftPage);
}

prevBtn.addEventListener('click', () => {
  if (currentSpread > 1) showSpread(Math.max(1, currentSpread - 2));
});
nextBtn.addEventListener('click', () => {
  const next = currentSpread + 2;
  if (next <= totalPages) showSpread(next);
});

document.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextBtn.click();
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') prevBtn.click();
});

// --- Init ---

async function init() {
  await startVisit();

  try {
    const loadingTask = pdfjsLib.getDocument(`/pdf/${pdfId}`);
    pdfDoc = await loadingTask.promise;
    totalPages = pdfDoc.numPages;
    totalPagesEl.textContent = totalPages;
    pdfTitleEl.textContent = document.title;

    // Report page count to server
    fetch('/api/pdf/' + pdfId + '/pagecount', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: totalPages })
    }).catch(() => {});

    loadingOverlay.style.display = 'none';
    await showSpread(1);
  } catch (err) {
    loadingOverlay.innerHTML = '<p style="color:#ff6b6b">Erreur de chargement du PDF.</p>';
    console.error(err);
  }
}

// Keyboard hint
const hint = document.createElement('div');
hint.id = 'keyboard-hint';
hint.textContent = '← → pour tourner les pages';
document.body.appendChild(hint);
setTimeout(() => hint.classList.add('fade'), 3500);

init();
