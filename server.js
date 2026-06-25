const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// On Render, use the persistent disk mounted at /app/data; fallback to local
const DATA_ROOT = process.env.RENDER ? '/app/data' : path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (req, file, cb) => {
    const id = uuidv4();
    cb(null, id + '.pdf');
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('Only PDF files are allowed'));
  }
});

// Upload a PDF
app.post('/api/upload', upload.single('pdf'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const pdfId = path.basename(req.file.filename, '.pdf');
  const ownerToken = uuidv4();

  db.prepare(`
    INSERT INTO pdfs (id, filename, original_name, upload_date, owner_token)
    VALUES (?, ?, ?, ?, ?)
  `).run(pdfId, req.file.filename, req.file.originalname, new Date().toISOString(), ownerToken);

  res.json({
    pdfId,
    viewerUrl: `/view/${pdfId}`,
    dashboardUrl: `/dashboard/${ownerToken}`
  });
});

// Update page count after PDF is loaded in browser
app.post('/api/pdf/:id/pagecount', (req, res) => {
  const { count } = req.body;
  db.prepare('UPDATE pdfs SET page_count = ? WHERE id = ?').run(count, req.params.id);
  res.json({ ok: true });
});

// Serve PDF file
app.get('/pdf/:id', (req, res) => {
  const row = db.prepare('SELECT filename FROM pdfs WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).send('Not found');
  res.sendFile(path.join(UPLOADS_DIR, row.filename));
});

// Analytics: start visit
app.post('/api/visit/start', (req, res) => {
  const { pdfId, sessionId } = req.body;
  const pdf = db.prepare('SELECT id FROM pdfs WHERE id = ?').get(pdfId);
  if (!pdf) return res.status(404).json({ error: 'PDF not found' });

  const existing = db.prepare('SELECT id FROM visits WHERE visit_id = ? OR (pdf_id = ? AND session_id = ?)').get;
  const visitId = uuidv4();
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  const ua = req.headers['user-agent'] || '';

  db.prepare(`
    INSERT OR IGNORE INTO visits (id, pdf_id, session_id, ip, user_agent, started_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(visitId, pdfId, sessionId, ip, ua, new Date().toISOString());

  // Return the visit id for this session (may already exist)
  const visit = db.prepare('SELECT id FROM visits WHERE pdf_id = ? AND session_id = ?').get(pdfId, sessionId);
  res.json({ visitId: visit.id });
});

// Analytics: end visit
app.post('/api/visit/end', (req, res) => {
  const { visitId } = req.body;
  db.prepare('UPDATE visits SET ended_at = ? WHERE id = ?').run(new Date().toISOString(), visitId);
  res.json({ ok: true });
});

// Analytics: page enter
app.post('/api/page/enter', (req, res) => {
  const { visitId, pdfId, pageNumber } = req.body;
  db.prepare(`
    INSERT INTO page_events (visit_id, pdf_id, page_number, entered_at)
    VALUES (?, ?, ?, ?)
  `).run(visitId, pdfId, pageNumber, new Date().toISOString());
  const row = db.prepare('SELECT last_insert_rowid() as id').get();
  res.json({ eventId: row.id });
});

// Analytics: page leave
app.post('/api/page/leave', (req, res) => {
  const { eventId, duration } = req.body;
  db.prepare(`
    UPDATE page_events SET left_at = ?, duration_seconds = ? WHERE id = ?
  `).run(new Date().toISOString(), duration, eventId);
  res.json({ ok: true });
});

// Dashboard data (protected by owner token)
app.get('/api/dashboard/:token', (req, res) => {
  const pdf = db.prepare('SELECT * FROM pdfs WHERE owner_token = ?').get(req.params.token);
  if (!pdf) return res.status(404).json({ error: 'Not found' });

  const totalVisitors = db.prepare('SELECT COUNT(DISTINCT session_id) as n FROM visits WHERE pdf_id = ?').get(pdf.id).n;
  const totalPageViews = db.prepare('SELECT COUNT(*) as n FROM page_events WHERE pdf_id = ?').get(pdf.id).n;

  const avgTimePerPage = db.prepare(`
    SELECT page_number, ROUND(AVG(duration_seconds), 1) as avg_seconds, COUNT(*) as views
    FROM page_events
    WHERE pdf_id = ? AND duration_seconds IS NOT NULL
    GROUP BY page_number
    ORDER BY page_number
  `).all(pdf.id);

  const recentVisits = db.prepare(`
    SELECT session_id, ip, started_at, ended_at
    FROM visits WHERE pdf_id = ?
    ORDER BY started_at DESC LIMIT 50
  `).all(pdf.id);

  res.json({
    pdf: {
      id: pdf.id,
      name: pdf.original_name,
      uploadDate: pdf.upload_date,
      pageCount: pdf.page_count
    },
    stats: {
      totalVisitors,
      totalPageViews,
      avgTimePerPage
    },
    recentVisits
  });
});

// SPA routes
app.get('/view/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'viewer.html')));
app.get('/dashboard/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => console.log(`FkipBook running on http://localhost:${PORT}`));
