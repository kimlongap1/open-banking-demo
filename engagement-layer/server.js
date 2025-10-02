const express = require('express');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yamljs');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { body, validationResult } = require('express-validator');

const db = require('./database');

const app = express();
app.use(express.json());
app.use(helmet());
app.use(cors());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.'
});
app.use('/api/', limiter);

// JWT secret
const JWT_SECRET = 'your-secret-key-change-in-production';

// Load OpenAPI spec
const swaggerDocument = YAML.load('./openapi-spec.yaml');

// Middleware for JWT verification
const verifyToken = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'invalid_token', error_description: 'Missing or invalid authorization header' });
  }
  
  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ error: 'invalid_token', error_description: 'Token is invalid or expired' });
  }
};

// Middleware for API analytics
const logApiCall = (req, res, next) => {
  const startTime = Date.now();
  
  res.on('finish', () => {
    const responseTime = Date.now() - startTime;
    const analyticsData = {
      id: uuidv4(),
      tpp_id: req.user?.sub || null,
      api_id: req.apiId || null,
      endpoint: req.path,
      method: req.method,
      status_code: res.statusCode,
      response_time: responseTime
    };
    
    db.run(
      'INSERT INTO api_analytics (id, tpp_id, api_id, endpoint, method, status_code, response_time) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [analyticsData.id, analyticsData.tpp_id, analyticsData.api_id, analyticsData.endpoint, analyticsData.method, analyticsData.status_code, analyticsData.response_time]
    );
  });
  
  next();
};

// ===== AUTHENTICATION ENDPOINTS =====

// OAuth2 Token endpoint
app.post('/oauth/token', [
  body('grant_type').equals('client_credentials'),
  body('client_id').notEmpty(),
  body('client_secret').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'Missing required parameters' });
  }

  const { client_id, client_secret, grant_type } = req.body;
  
  // Check TPP credentials
  db.get(
    'SELECT * FROM tpp_applications WHERE client_id = ? AND status = "active"',
    [client_id],
    (err, tpp) => {
      if (err || !tpp || !bcrypt.compareSync(client_secret, tpp.client_secret)) {
        return res.status(401).json({ error: 'invalid_client', error_description: 'Invalid client credentials' });
      }
      
      const token = jwt.sign(
        { 
          sub: tpp.id,
          client_id: tpp.client_id,
          name: tpp.name,
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600 // 1 hour
        }, 
        JWT_SECRET
      );
      
      res.json({
        access_token: token,
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'accounts'
      });
    }
  );
});

// ===== DEVELOPER PORTAL ENDPOINTS =====

// Get available APIs
app.get('/portal/apis', (req, res) => {
  db.all(
    'SELECT ad.*, av.version, av.status as version_status, av.published_at FROM api_definitions ad LEFT JOIN api_versions av ON ad.id = av.api_id WHERE av.status = "published"',
    [],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      const apis = rows.map(row => ({
        id: row.id,
        name: row.name,
        version: row.version,
        description: row.description,
        status: row.status,
        published_at: row.published_at
      }));
      
      res.json({ apis });
    }
  );
});

// Get API documentation
app.get('/portal/apis/:apiId', (req, res) => {
  const { apiId } = req.params;
  
  db.get(
    'SELECT * FROM api_definitions WHERE id = ?',
    [apiId],
    (err, row) => {
      if (err || !row) {
        return res.status(404).json({ error: 'API not found' });
      }
      
      res.json({
        id: row.id,
        name: row.name,
        version: row.version,
        description: row.description,
        status: row.status,
        openapi_spec: JSON.parse(row.openapi_spec),
        created_at: row.created_at,
        updated_at: row.updated_at
      });
    }
  );
});

// Subscribe to API
app.post('/portal/subscriptions', verifyToken, [
  body('api_id').notEmpty(),
  body('version').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing required parameters' });
  }

  const { api_id, version } = req.body;
  const tpp_id = req.user.sub;
  
  // Check if API exists and is published
  db.get(
    'SELECT av.* FROM api_versions av JOIN api_definitions ad ON av.api_id = ad.id WHERE ad.id = ? AND av.version = ? AND av.status = "published"',
    [api_id, version],
    (err, versionRow) => {
      if (err || !versionRow) {
        return res.status(404).json({ error: 'API version not found or not published' });
      }
      
      // Check if already subscribed
      db.get(
        'SELECT * FROM api_subscriptions WHERE tpp_id = ? AND api_id = ? AND version_id = ?',
        [tpp_id, api_id, versionRow.id],
        (err, existing) => {
          if (existing) {
            return res.status(409).json({ error: 'Already subscribed to this API version' });
          }
          
          // Create subscription
          const subscriptionId = uuidv4();
          db.run(
            'INSERT INTO api_subscriptions (id, tpp_id, api_id, version_id, status) VALUES (?, ?, ?, ?, ?)',
            [subscriptionId, tpp_id, api_id, versionRow.id, 'active'],
            function(err) {
              if (err) {
                return res.status(500).json({ error: 'Failed to create subscription' });
              }
              
              res.status(201).json({
                id: subscriptionId,
                api_id,
                version,
                status: 'active',
                created_at: new Date().toISOString()
              });
            }
          );
        }
      );
    }
  );
});

// Get TPP subscriptions
app.get('/portal/subscriptions', verifyToken, (req, res) => {
  const tpp_id = req.user.sub;
  
  db.all(
    `SELECT s.*, ad.name as api_name, av.version 
     FROM api_subscriptions s 
     JOIN api_definitions ad ON s.api_id = ad.id 
     JOIN api_versions av ON s.version_id = av.id 
     WHERE s.tpp_id = ?`,
    [tpp_id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      res.json({ subscriptions: rows });
    }
  );
});

// ===== API LIFECYCLE MANAGEMENT =====

// Create new API
app.post('/admin/apis', [
  body('name').notEmpty(),
  body('version').notEmpty(),
  body('description').notEmpty(),
  body('openapi_spec').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing required parameters' });
  }

  const { name, version, description, openapi_spec } = req.body;
  const apiId = uuidv4();
  const versionId = uuidv4();
  
  db.serialize(() => {
    db.run(
      'INSERT INTO api_definitions (id, name, version, description, openapi_spec, status) VALUES (?, ?, ?, ?, ?, ?)',
      [apiId, name, version, description, JSON.stringify(openapi_spec), 'draft']
    );
    
    db.run(
      'INSERT INTO api_versions (id, api_id, version, status) VALUES (?, ?, ?, ?)',
      [versionId, apiId, version, 'draft']
    );
    
    res.status(201).json({
      id: apiId,
      name,
      version,
      status: 'draft',
      created_at: new Date().toISOString()
    });
  });
});

// Publish API version
app.post('/admin/apis/:apiId/versions/:version/publish', (req, res) => {
  const { apiId, version } = req.params;
  
  db.run(
    'UPDATE api_versions SET status = "published", published_at = CURRENT_TIMESTAMP WHERE api_id = ? AND version = ?',
    [apiId, version],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to publish API version' });
      }
      
      if (this.changes === 0) {
        return res.status(404).json({ error: 'API version not found' });
      }
      
      res.json({ message: 'API version published successfully' });
    }
  );
});

// Deprecate API version
app.post('/admin/apis/:apiId/versions/:version/deprecate', (req, res) => {
  const { apiId, version } = req.params;
  
  db.run(
    'UPDATE api_versions SET status = "deprecated", deprecated_at = CURRENT_TIMESTAMP WHERE api_id = ? AND version = ?',
    [apiId, version],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to deprecate API version' });
      }
      
      if (this.changes === 0) {
        return res.status(404).json({ error: 'API version not found' });
      }
      
      res.json({ message: 'API version deprecated successfully' });
    }
  );
});

// ===== API GATEWAY ENDPOINTS =====

// Accounts API
app.get('/api/accounts', verifyToken, logApiCall, (req, res) => {
  req.apiId = 'accounts-api';
  
  // Check subscription
  db.get(
    'SELECT s.* FROM api_subscriptions s JOIN api_versions av ON s.version_id = av.id WHERE s.tpp_id = ? AND s.api_id = "accounts-api" AND s.status = "active"',
    [req.user.sub],
    (err, subscription) => {
      if (err || !subscription) {
        return res.status(403).json({ error: 'insufficient_scope', error_description: 'No active subscription to accounts API' });
      }
      
      // Simulate API call to core banking system
      const accounts = [
        { id: '001', type: 'checking', balance: 123.45, currency: 'USD' },
        { id: '002', type: 'savings', balance: 5000.00, currency: 'USD' }
      ];
      
      res.json(accounts);
    }
  );
});

app.get('/api/accounts/:id/balances', verifyToken, logApiCall, (req, res) => {
  req.apiId = 'accounts-api';
  
  // Check subscription
  db.get(
    'SELECT s.* FROM api_subscriptions s JOIN api_versions av ON s.version_id = av.id WHERE s.tpp_id = ? AND s.api_id = "accounts-api" AND s.status = "active"',
    [req.user.sub],
    (err, subscription) => {
      if (err || !subscription) {
        return res.status(403).json({ error: 'insufficient_scope', error_description: 'No active subscription to accounts API' });
      }
      
      const accountId = req.params.id;
      const account = { id: accountId, balance: 123.45, currency: 'USD' };
      
      res.json(account);
    }
  );
});

// ===== ANALYTICS ENDPOINTS =====

// Get API analytics
app.get('/admin/analytics', (req, res) => {
  const { api_id, tpp_id, start_date, end_date } = req.query;
  
  let query = 'SELECT * FROM api_analytics WHERE 1=1';
  const params = [];
  
  if (api_id) {
    query += ' AND api_id = ?';
    params.push(api_id);
  }
  
  if (tpp_id) {
    query += ' AND tpp_id = ?';
    params.push(tpp_id);
  }
  
  if (start_date) {
    query += ' AND timestamp >= ?';
    params.push(start_date);
  }
  
  if (end_date) {
    query += ' AND timestamp <= ?';
    params.push(end_date);
  }
  
  query += ' ORDER BY timestamp DESC LIMIT 1000';
  
  db.all(query, params, (err, rows) => {
    if (err) {
      return res.status(500).json({ error: 'Internal server error' });
    }
    
    res.json({ analytics: rows });
  });
});

// ===== DOCUMENTATION =====

// Swagger UI
app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    timestamp: new Date().toISOString(),
    services: {
      database: 'connected',
      api_gateway: 'active',
      developer_portal: 'active',
      lifecycle_management: 'active'
    }
  });
});

// Initialize database and start server
db.on('open', () => {
  console.log('Database connected');
  
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`🚀 Open Banking Engagement Layer running on port ${PORT}`);
    console.log('📚 Available services:');
    console.log('  🔐 OAuth2 Token: POST /oauth/token');
    console.log('  🌐 Developer Portal: GET /portal/apis');
    console.log('  📖 API Documentation: GET /docs');
    console.log('  🔧 Admin APIs: POST /admin/apis');
    console.log('  📊 Analytics: GET /admin/analytics');
    console.log('  🏥 Health Check: GET /health');
  });
});

module.exports = app;
