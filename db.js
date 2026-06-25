const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.RENDER ? '/app/data' : path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'fkipbook.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS pdfs (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    upload_date TEXT NOT NULL,
    owner_token TEXT NOT NULL UNIQUE,
    page_count INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS visits (
    id TEXT PRIMARY KEY,
    pdf_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ip TEXT,
    user_agent TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    FOREIGN KEY(pdf_id) REFERENCES pdfs(id)
  );

  CREATE TABLE IF NOT EXISTS page_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id TEXT NOT NULL,
    pdf_id TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    entered_at TEXT NOT NULL,
    left_at TEXT,
    duration_seconds REAL,
    FOREIGN KEY(visit_id) REFERENCES visits(id)
  );
`);

module.exports = db;
