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

// Error handler for multer
function handleUploadError(err, req, res, next) {
  if (err) return res.status(400).json({ error: err.message });
  next();
}

// Upload a PDF
app.post('/api/upload', (req, res, next) => {
  upload.single('pdf')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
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
});

// Update page count after PDF is loaded in browser
app.post('/api/pdf/:id/pagecount', (req, res) => {
  const { count } = req.body;
  if (!count || isNaN(count)) return res.status(400).json({ error: 'Invalid count' });
  db.prepare('UPDATE pdfs SET page_count = ? WHERE id = ?').run(Number(count), req.params.id);
  res.json({ ok: true });
});

// Serve PDF file
app.get('/pdf/:id', (req, res) => {
  const row = db.prepare('SELECT filename FROM pdfs WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).send('Not found');
  const filePath = path.join(UPLOADS_DIR, row.filename);
  if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
  res.sendFile(filePath);
});

// Analytics: start visit (idempotent — same session returns same visitId)
app.post('/api/visit/start', (req, res) => {
  const { pdfId, sessionId } = req.body;
  if (!pdfId || !sessionId) return res.status(400).json({ error: 'Missing pdfId or sessionId' });

  const pdf = db.prepare('SELECT id FROM pdfs WHERE id = ?').get(pdfId);
  if (!pdf) return res.status(404).json({ error: 'PDF not found' });

  // Check if visit already exists for this session
  const existing = db.prepare('SELECT id FROM visits WHERE pdf_id = ? AND session_id = ?').get(pdfId, sessionId);
  if (existing) return res.json({ visitId: existing.id });

  const visitId = uuidv4();
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const ua = req.headers['user-agent'] || '';

  db.prepare(`
    INSERT INTO visits (id, pdf_id, session_id, ip, user_agent, started_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(visitId, pdfId, sessionId, ip, ua, new Date().toISOString());

  res.json({ visitId });
});

// Analytics: end visit
app.post('/api/visit/end', (req, res) => {
  const { visitId } = req.body;
  if (!visitId) return res.status(400).json({ error: 'Missing visitId' });
  db.prepare('UPDATE visits SET ended_at = ? WHERE id = ?').run(new Date().toISOString(), visitId);
  res.json({ ok: true });
});

// Analytics: page enter
app.post('/api/page/enter', (req, res) => {
  const { visitId, pdfId, pageNumber } = req.body;
  if (!visitId || !pdfId || pageNumber == null) return res.status(400).json({ error: 'Missing fields' });

  const stmt = db.prepare(`
    INSERT INTO page_events (visit_id, pdf_id, page_number, entered_at)
    VALUES (?, ?, ?, ?)
  `);
  const result = stmt.run(visitId, pdfId, Number(pageNumber), new Date().toISOString());
  res.json({ eventId: result.lastInsertRowid });
});

// Analytics: page leave
app.post('/api/page/leave', (req, res) => {
  const { eventId, duration } = req.body;
  if (!eventId) return res.status(400).json({ error: 'Missing eventId' });
  db.prepare(`
    UPDATE page_events SET left_at = ?, duration_seconds = ? WHERE id = ?
  `).run(new Date().toISOString(), Number(duration) || 0, eventId);
  res.json({ ok: true });
});

// Dashboard data (protected by owner token)
app.get('/api/dashboard/:token', (req, res) => {
  const pdf = db.prepare('SELECT * FROM pdfs WHERE owner_token = ?').get(req.params.token);
  if (!pdf) return res.status(404).json({ error: 'Not found' });

  const totalVisitors = db.prepare(
    'SELECT COUNT(DISTINCT session_id) as n FROM visits WHERE pdf_id = ?'
  ).get(pdf.id).n;

  const totalPageViews = db.prepare(
    'SELECT COUNT(*) as n FROM page_events WHERE pdf_id = ?'
  ).get(pdf.id).n;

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
    stats: { totalVisitors, totalPageViews, avgTimePerPage },
    recentVisits
  });
});

// SPA routes — must come after API routes
app.get('/view/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'viewer.html')));
app.get('/dashboard/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => console.log(`FkipBook running on http://localhost:${PORT}`));
