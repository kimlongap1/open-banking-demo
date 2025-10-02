const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(__dirname, 'openbanking.db');
const db = new sqlite3.Database(dbPath);

// Initialize database tables
db.serialize(() => {
  // API Definitions table
  db.run(`
    CREATE TABLE IF NOT EXISTS api_definitions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version TEXT NOT NULL,
      description TEXT,
      openapi_spec TEXT,
      status TEXT DEFAULT 'draft',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // API Versions table
  db.run(`
    CREATE TABLE IF NOT EXISTS api_versions (
      id TEXT PRIMARY KEY,
      api_id TEXT NOT NULL,
      version TEXT NOT NULL,
      status TEXT DEFAULT 'draft',
      published_at DATETIME,
      deprecated_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (api_id) REFERENCES api_definitions (id)
    )
  `);

  // TPP Applications table
  db.run(`
    CREATE TABLE IF NOT EXISTS tpp_applications (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      client_id TEXT UNIQUE NOT NULL,
      client_secret TEXT NOT NULL,
      redirect_uris TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // API Subscriptions table
  db.run(`
    CREATE TABLE IF NOT EXISTS api_subscriptions (
      id TEXT PRIMARY KEY,
      tpp_id TEXT NOT NULL,
      api_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tpp_id) REFERENCES tpp_applications (id),
      FOREIGN KEY (api_id) REFERENCES api_definitions (id),
      FOREIGN KEY (version_id) REFERENCES api_versions (id)
    )
  `);

  // API Analytics table
  db.run(`
    CREATE TABLE IF NOT EXISTS api_analytics (
      id TEXT PRIMARY KEY,
      tpp_id TEXT,
      api_id TEXT,
      endpoint TEXT,
      method TEXT,
      status_code INTEGER,
      response_time INTEGER,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tpp_id) REFERENCES tpp_applications (id),
      FOREIGN KEY (api_id) REFERENCES api_definitions (id)
    )
  `);

  // Insert sample data
  db.run(`
    INSERT OR IGNORE INTO api_definitions (id, name, version, description, status, openapi_spec) 
    VALUES (
      'accounts-api',
      'Accounts API',
      '1.0.0',
      'Open Banking Accounts API for accessing account information',
      'published',
      '{"openapi":"3.0.0","info":{"title":"Accounts API","version":"1.0.0"},"paths":{"/accounts":{"get":{"summary":"List accounts","responses":{"200":{"description":"OK"}}}}}}'
    )
  `);

  db.run(`
    INSERT OR IGNORE INTO api_versions (id, api_id, version, status, published_at)
    VALUES ('accounts-v1', 'accounts-api', '1.0.0', 'published', CURRENT_TIMESTAMP)
  `);

  // Hash the password before storing
  const hashedPassword = require('bcryptjs').hashSync('password123', 10);
  db.run(`
    INSERT OR IGNORE INTO tpp_applications (id, name, client_id, client_secret, status)
    VALUES ('tpp-001', 'FinTech Demo App', 'tpp-dev', '${hashedPassword}', 'active')
  `);

  db.run(`
    INSERT OR IGNORE INTO api_subscriptions (id, tpp_id, api_id, version_id, status)
    VALUES ('sub-001', 'tpp-001', 'accounts-api', 'accounts-v1', 'active')
  `);
});

module.exports = db;
