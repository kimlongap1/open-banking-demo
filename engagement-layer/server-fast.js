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

const app = express();
app.use(express.json());
// Helmet with relaxed CSP to allow inline scripts/styles for the Admin Portal UI
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: []
    }
  }
}));
app.use(cors());

// Request/Response logging (enable with ENG_LOG_REQUESTS=true)
const shouldLog = String(process.env.ENG_LOG_REQUESTS || 'true').toLowerCase() === 'true';
const logBodies = String(process.env.ENG_LOG_BODIES || 'false').toLowerCase() === 'true';
const MAX_BODY_CHARS = Number(process.env.ENG_LOG_MAX_BODY || 1024);

if (shouldLog) {
  app.use((req, res, next) => {
    const start = Date.now();

    // Capture response body if enabled
    let originalSend = res.send;
    let responseBody = undefined;
    res.send = function (body) {
      responseBody = body;
      return originalSend.call(this, body);
    };

    const reqSummary = {
      method: req.method,
      path: req.path,
      query: req.query,
      headers: {
        'user-agent': req.headers['user-agent'],
        'x-request-id': req.headers['x-request-id']
      },
      body: logBodies ? truncateBody(req.body, MAX_BODY_CHARS) : undefined
    };

    console.log(`[REQ] ${reqSummary.method} ${reqSummary.path} ua="${reqSummary.headers['user-agent']||''}"`);
    if (logBodies && reqSummary.body !== undefined) {
      console.log(`[REQ-BODY]`, reqSummary.body);
    }

    res.on('finish', () => {
      const duration = Date.now() - start;
      console.log(`[RES] ${req.method} ${req.path} -> ${res.statusCode} ${duration}ms`);
      if (logBodies && responseBody !== undefined) {
        try {
          const out = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody);
          console.log(`[RES-BODY]`, truncateString(out, MAX_BODY_CHARS));
        } catch (_) {
          // ignore serialization errors
        }
      }
    });

    next();
  });
}

function truncateBody(body, maxChars) {
  try {
    const s = typeof body === 'string' ? body : JSON.stringify(body);
    return truncateString(s, maxChars);
  } catch (_) {
    return '[unserializable-body]';
  }
}

function truncateString(s, maxChars) {
  if (typeof s !== 'string') return s;
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars) + `... [truncated ${s.length - maxChars} chars]`;
}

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

// In-memory data store (for demo purposes)
const data = {
  tpps: new Map([
    ['tpp-dev', {
      id: 'tpp-001',
      name: 'FinTech Demo App',
      client_id: 'tpp-dev',
      client_secret: 'password123', // In production, this would be hashed
      status: 'active'
    }]
  ]),
  admins: new Map([
    ['admin', {
      id: 'admin-001',
      username: 'admin',
      password: 'admin123',
      role: 'admin',
      status: 'active'
    }]
  ]),
  apis: new Map([
    ['accounts-api', {
      id: 'accounts-api',
      name: 'Accounts API',
      version: '1.0.0',
      description: 'Open Banking Accounts API for accessing account information',
      status: 'published',
      published_at: new Date().toISOString(),
      external_endpoint: '/api/accounts',
      endpoints: [
        {
          method: 'GET',
          externalPath: '/api/accounts',
          targetUrl: 'http://mock-core:9001/accounts',
          rateLimitPerMin: 600,
          paramDescriptions: {}
        },
        {
          method: 'GET',
          externalPath: '/api/accounts/:id/balances',
          targetUrl: 'http://mock-core:9001/accounts/:id/balances',
          rateLimitPerMin: 600,
          paramDescriptions: { id: 'Account ID' }
        }
      ]
    }]
  ]),
  subscriptions: new Map([
    ['sub-001', {
      id: 'sub-001',
      tpp_id: 'tpp-001',
      api_id: 'accounts-api',
      version: '1.0.0',
      status: 'active',
      created_at: new Date().toISOString()
    }]
  ]),
  analytics: []
};

// Helper to expose partner view
function mapTppToPartner(tpp) {
  return {
    id: tpp.id,
    name: tpp.name,
    client_id: tpp.client_id,
    status: tpp.status,
    created_at: tpp.created_at || null
  };
}

// Route mappings managed by admin (external -> internal target)
// Seed with default mappings for Accounts API
data.routeMappings = [
  {
    id: uuidv4(),
    apiId: 'accounts-api',
    method: 'GET',
    externalPath: '/api/accounts',
    targetUrl: 'http://mock-core:9001/accounts',
    rateLimitPerMin: 600
  },
  {
    id: uuidv4(),
    apiId: 'accounts-api',
    method: 'GET',
    externalPath: '/api/accounts/:id/balances',
    targetUrl: 'http://mock-core:9001/accounts/:id/balances',
    rateLimitPerMin: 600
  }
];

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
    data.analytics.push({
      id: uuidv4(),
      tpp_id: req.user?.sub || null,
      api_id: req.apiId || null,
      endpoint: req.path,
      method: req.method,
      status_code: res.statusCode,
      response_time: responseTime,
      timestamp: new Date().toISOString()
    });
  });
  
  next();
};

// ===== AUTHENTICATION ENDPOINTS =====

// Admin login endpoint
app.post('/admin/login', [
  body('username').notEmpty(),
  body('password').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing credentials' });
  }

  const { username, password } = req.body;
  const admin = data.admins.get(username);
  
  if (!admin || admin.password !== password || admin.status !== 'active') {
    return res.status(401).json({ error: 'Invalid admin credentials' });
  }
  
  const token = jwt.sign(
    { 
      sub: admin.id,
      username: admin.username,
      role: admin.role,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600 // 1 hour
    }, 
    JWT_SECRET
  );
  
  res.json({
    access_token: token,
    token_type: 'Bearer',
    expires_in: 3600,
    role: 'admin'
  });
});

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
  const tpp = data.tpps.get(client_id);
  if (!tpp || tpp.client_secret !== client_secret || tpp.status !== 'active') {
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
});

// ===== DEVELOPER PORTAL ENDPOINTS =====

// Get available APIs (Developer Portal) - requires partner token and filters by subscriptions
app.get('/portal/apis', verifyToken, (req, res) => {
  const tppId = req.user.sub;
  const activeSubs = Array.from(data.subscriptions.values()).filter(s => s.tpp_id === tppId && s.status === 'active');
  const allowedApiIds = new Set(activeSubs.map(s => s.api_id));
  const apis = Array.from(data.apis.values()).filter(api => api.status === 'published' && allowedApiIds.has(api.id));
  res.json({ apis });
});

// Get API documentation
app.get('/portal/apis/:apiId', (req, res) => {
  const { apiId } = req.params;
  const api = data.apis.get(apiId);
  
  if (!api) {
    return res.status(404).json({ error: 'API not found' });
  }
  
  res.json({
    ...api,
    openapi_spec: {
      openapi: "3.0.0",
      info: { title: api.name, version: api.version },
      paths: {
        "/accounts": {
          "get": {
            "summary": "List accounts",
            "responses": { "200": { "description": "OK" } }
          }
        }
      }
    }
  });
});

// Return only the OpenAPI spec for a given API (used by per-API Swagger UI)
app.get('/portal/apis/:apiId/openapi', (req, res) => {
  const { apiId } = req.params;
  const api = data.apis.get(apiId);
  if (!api) return res.status(404).json({ error: 'API not found' });
  const spec = buildOpenApiForApi(api);
  res.json(spec);
});

function buildOpenApiForApi(api) {
  // Build an OpenAPI document based on the configured route mappings for this API
  const paths = {};
  const mappings = (data.routeMappings || []).filter(m => m.apiId === api.id);
  for (const m of mappings) {
    const path = m.externalPath.replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
    const method = m.method.toLowerCase();
    const paramNames = (m.externalPath.match(/:([a-zA-Z0-9_]+)/g) || []).map(p => p.substring(1));
    const parameters = paramNames.map(name => ({
      name,
      in: 'path',
      required: true,
    schema: { type: 'string' },
    description: (m.paramDescriptions || {})[name] || undefined
    }));

    const operation = {
      summary: `${m.method} ${m.externalPath}`,
      description: `Proxies to ${m.targetUrl}. Rate limit: ${m.rateLimitPerMin} req/min` ,
      parameters,
      responses: {
        '200': {
          description: 'Successful response',
          content: {
            'application/json': {
              schema: { type: 'object', additionalProperties: true },
              example: exampleForMapping(m)
            }
          }
        },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden (no active subscription)' },
        '429': { description: 'Rate limited' },
        '502': { description: 'Bad gateway' }
      }
    };

    // Add requestBody for non-GET methods
    if (!['get','head','delete'].includes(method)) {
      operation.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: { type: 'object', additionalProperties: true },
            example: { message: 'your-request-body' }
          }
        }
      };
    }

    if (!paths[path]) paths[path] = {};
    paths[path][method] = operation;
  }

  return {
    openapi: '3.0.0',
    info: { title: api.name, version: api.version, description: api.description },
    servers: [{ url: 'http://localhost:3000', description: 'Engagement Layer' }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
      }
    },
    paths
  };
}

function exampleForMapping(m) {
  // Provide helpful examples for the built-in Accounts API, else generic
  if (m.apiId === 'accounts-api') {
    if (m.externalPath.includes(':id') && m.externalPath.includes('balances')) {
      return { id: '001', balance: 123.45, currency: 'USD' };
    }
    return [{ id: '001', type: 'checking' }];
  }
  return { ok: true };
}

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
  const api = data.apis.get(api_id);
  if (!api || api.status !== 'published') {
    return res.status(404).json({ error: 'API not found or not published' });
  }
  
  // Check if already subscribed
  const existingSubscription = Array.from(data.subscriptions.values())
    .find(sub => sub.tpp_id === tpp_id && sub.api_id === api_id);
  
  if (existingSubscription) {
    return res.status(409).json({ error: 'Already subscribed to this API' });
  }
  
  // Create subscription
  const subscriptionId = uuidv4();
  const subscription = {
    id: subscriptionId,
    tpp_id,
    api_id,
    version,
    status: 'active',
    created_at: new Date().toISOString()
  };
  
  data.subscriptions.set(subscriptionId, subscription);
  
  res.status(201).json(subscription);
});

// Get TPP subscriptions
app.get('/portal/subscriptions', verifyToken, (req, res) => {
  const tpp_id = req.user.sub;
  const subscriptions = Array.from(data.subscriptions.values())
    .filter(sub => sub.tpp_id === tpp_id)
    .map(sub => ({
      ...sub,
      api_name: data.apis.get(sub.api_id)?.name || 'Unknown API'
    }));
  
  res.json({ subscriptions });
});

// ===== API LIFECYCLE MANAGEMENT (INTERNAL ADMIN ONLY) =====

// Admin authentication middleware
const requireAdmin = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Admin access required' });
  }
  
  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    // In production, check if user has admin role
    if (decoded.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    req.admin = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid admin token' });
  }
};

// ----- Admin: Route mappings CRUD -----
app.get('/admin/routes', requireAdmin, (req, res) => {
  res.json(data.routeMappings);
});

app.post('/admin/routes', requireAdmin, [
  body('apiId').notEmpty(),
  body('method').notEmpty(),
  body('externalPath').notEmpty(),
  body('targetUrl').notEmpty(),
  body('rateLimitPerMin').optional().isInt({ min: 1 })
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing or invalid parameters' });
  }

  const mapping = {
    id: uuidv4(),
    apiId: req.body.apiId,
    method: req.body.method.toUpperCase(),
    externalPath: req.body.externalPath,
    targetUrl: req.body.targetUrl,
    rateLimitPerMin: req.body.rateLimitPerMin || 600,
    paramDescriptions: req.body.paramDescriptions || {}
  };
  data.routeMappings.push(mapping);
  res.status(201).json(mapping);
});

app.delete('/admin/routes/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const before = data.routeMappings.length;
  data.routeMappings = data.routeMappings.filter(r => r.id !== id);
  if (data.routeMappings.length === before) {
    return res.status(404).json({ error: 'Route not found' });
  }
  res.json({ message: 'Route deleted' });
});

// ----- Admin: Partner management -----
// List partners
app.get('/admin/partners', requireAdmin, (req, res) => {
  const partners = Array.from(data.tpps.values()).map(mapTppToPartner);
  res.json(partners);
});

// Create partner
app.post('/admin/partners', requireAdmin, [
  body('name').notEmpty(),
  body('client_id').notEmpty(),
  body('client_secret').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing required parameters' });
  }
  const { name, client_id, client_secret } = req.body;
  if (data.tpps.has(client_id)) {
    return res.status(409).json({ error: 'client_id already exists' });
  }
  const tpp = {
    id: 'tpp-' + uuidv4().slice(0, 8),
    name,
    client_id,
    client_secret,
    status: 'active',
    created_at: new Date().toISOString()
  };
  data.tpps.set(client_id, tpp);
  res.status(201).json(mapTppToPartner(tpp));
});

// Update partner status/name
app.patch('/admin/partners/:client_id', requireAdmin, (req, res) => {
  const { client_id } = req.params;
  const tpp = data.tpps.get(client_id);
  if (!tpp) return res.status(404).json({ error: 'Partner not found' });
  const { name, status } = req.body || {};
  if (name) tpp.name = name;
  if (status) tpp.status = status;
  res.json(mapTppToPartner(tpp));
});

// Suspend partner
app.post('/admin/partners/:client_id/suspend', requireAdmin, (req, res) => {
  const { client_id } = req.params;
  const tpp = data.tpps.get(client_id);
  if (!tpp) return res.status(404).json({ error: 'Partner not found' });
  tpp.status = 'suspended';
  res.json(mapTppToPartner(tpp));
});

// Partner subscriptions CRUD (basic)
app.get('/admin/partners/:client_id/subscriptions', requireAdmin, (req, res) => {
  const { client_id } = req.params;
  const tpp = data.tpps.get(client_id);
  if (!tpp) return res.status(404).json({ error: 'Partner not found' });
  const subs = Array.from(data.subscriptions.values()).filter(s => s.tpp_id === tpp.id);
  res.json(subs);
});

app.post('/admin/partners/:client_id/subscriptions', requireAdmin, [
  body('api_id').notEmpty(),
  body('version').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing required parameters' });
  }
  const { client_id } = req.params;
  const tpp = data.tpps.get(client_id);
  if (!tpp) return res.status(404).json({ error: 'Partner not found' });
  const { api_id, version } = req.body;
  const exists = Array.from(data.subscriptions.values()).find(s => s.tpp_id === tpp.id && s.api_id === api_id);
  if (exists) return res.status(409).json({ error: 'Subscription already exists' });
  const id = uuidv4();
  const sub = { id, tpp_id: tpp.id, api_id, version, status: 'active', created_at: new Date().toISOString() };
  data.subscriptions.set(id, sub);
  res.status(201).json(sub);
});

app.delete('/admin/partners/:client_id/subscriptions/:sub_id', requireAdmin, (req, res) => {
  const { client_id, sub_id } = req.params;
  const tpp = data.tpps.get(client_id);
  if (!tpp) return res.status(404).json({ error: 'Partner not found' });
  const sub = data.subscriptions.get(sub_id);
  if (!sub || sub.tpp_id !== tpp.id) return res.status(404).json({ error: 'Subscription not found' });
  data.subscriptions.delete(sub_id);
  res.json({ message: 'Subscription deleted' });
});

// Get all APIs
app.get('/admin/apis', requireAdmin, (req, res) => {
  const apis = Array.from(data.apis.values());
  res.json(apis);
});

// Create new API
app.post('/admin/apis', requireAdmin, [
  body('name').notEmpty(),
  body('version').notEmpty(),
  body('description').notEmpty()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Missing required parameters' });
  }

  const { name, version, description, external_endpoint, endpoints } = req.body;
  const apiId = uuidv4();
  
  const api = {
    id: apiId,
    name,
    version,
    description,
    status: 'draft',
    created_at: new Date().toISOString(),
    external_endpoint: external_endpoint,
    endpoints: Array.isArray(endpoints) ? endpoints : undefined
  };
  
  data.apis.set(apiId, api);
  
  res.status(201).json(api);
});

// Publish API version
app.post('/admin/apis/:apiId/versions/:version/publish', requireAdmin, (req, res) => {
  const { apiId, version } = req.params;
  const api = data.apis.get(apiId);
  
  if (!api) {
    return res.status(404).json({ error: 'API not found' });
  }
  
  api.status = 'published';
  api.published_at = new Date().toISOString();
  // Seed a default route mapping if external/internal endpoints are provided and mapping not present
  // Removed legacy auto-mapping from Internal Endpoint
  // If endpoints array provided, import all as route mappings (use API external_endpoint as externalPath fallback)
  if (Array.isArray(api.endpoints)) {
    for (const e of api.endpoints) {
      if (!e || !e.method || !e.targetUrl) continue;
      const externalPath = e.externalPath || api.external_endpoint;
      if (!externalPath) continue;
      const exists = data.routeMappings.find(r => r.apiId === api.id && r.method === e.method.toUpperCase() && r.externalPath === externalPath);
      if (!exists) {
        data.routeMappings.push({
          id: uuidv4(),
          apiId: api.id,
          method: e.method.toUpperCase(),
          externalPath,
          targetUrl: e.targetUrl,
          rateLimitPerMin: e.rateLimitPerMin || 600,
          paramDescriptions: e.paramDescriptions || {}
        });
      }
    }
  }
  
  res.json({ message: 'API published successfully' });
});

// Deprecate API
app.post('/admin/apis/:apiId/deprecate', requireAdmin, (req, res) => {
  const { apiId } = req.params;
  const api = data.apis.get(apiId);
  if (!api) {
    return res.status(404).json({ error: 'API not found' });
  }
  api.status = 'deprecated';
  // Remove route mappings for this API so it cannot be reached
  data.routeMappings = data.routeMappings.filter(r => r.apiId !== apiId);
  res.json({ message: 'API deprecated successfully' });
});

// ===== API GATEWAY PROXY (dynamic forwarding based on mappings) =====

// Simple per-route rate limiter state (in-memory)
const perRouteCounters = new Map(); // key: tppId|method|path|windowStart -> count

function matchRoute(method, path) {
  const candidates = data.routeMappings.filter(r => r.method === method);
  for (const r of candidates) {
    const { regex, keys } = compilePath(r.externalPath);
    const m = path.match(regex);
    if (m) {
      const params = {};
      keys.forEach((k, idx) => params[k] = m[idx + 1]);
      return { mapping: r, params };
    }
  }
  return null;
}

function compilePath(pattern) {
  const keys = [];
  const regexStr = pattern
    .replace(/\//g, '\\/')
    .replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  return { regex: new RegExp('^' + regexStr + '$'), keys };
}

function substituteTarget(targetUrl, params) {
  let out = targetUrl;
  for (const [k, v] of Object.entries(params || {})) {
    out = out.replace(new RegExp(':' + k + '\\b', 'g'), encodeURIComponent(v));
  }
  return out;
}

async function forwardRequest(req, res, mapping, params) {
  // Block if API is not currently published
  const apiDef = data.apis.get(mapping.apiId);
  if (!apiDef || apiDef.status !== 'published') {
    return res.status(410).json({ error: 'api_deprecated', error_description: 'This API is no longer available' });
  }
  // Authz: subscription to API
  const sub = Array.from(data.subscriptions.values())
    .find(s => s.tpp_id === req.user.sub && s.api_id === mapping.apiId && s.status === 'active');
  if (!sub) {
    return res.status(403).json({ error: 'insufficient_scope', error_description: 'No active subscription to this API' });
  }

  // Per-route rate limit
  const windowMs = 60 * 1000;
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const key = `${req.user.sub}|${mapping.method}|${mapping.externalPath}|${windowStart}`;
  const count = perRouteCounters.get(key) || 0;
  if (count >= mapping.rateLimitPerMin) {
    return res.status(429).json({ error: 'rate_limited', error_description: 'Rate limit exceeded' });
  }
  perRouteCounters.set(key, count + 1);

  // Build target URL
  const target = substituteTarget(mapping.targetUrl, params);

  // Forward using fetch with timeout
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 3000);
  try {
    const fRes = await fetch(target, {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal
    });
    clearTimeout(t);
    const text = await fRes.text();
    res.status(fRes.status).type(fRes.headers.get('content-type') || 'application/json').send(text);
  } catch (e) {
    clearTimeout(t);
    res.status(502).json({ error: 'bad_gateway', error_description: 'Upstream call failed' });
  }
}

app.all('/api/*', verifyToken, logApiCall, async (req, res) => {
  const matched = matchRoute(req.method, req.path);
  if (!matched) {
    return res.status(404).json({ error: 'route_not_found' });
  }
  req.apiId = matched.mapping.apiId;
  await forwardRequest(req, res, matched.mapping, matched.params);
});

// ===== ANALYTICS ENDPOINTS =====

// Get API analytics
app.get('/admin/analytics', requireAdmin, (req, res) => {
  const { api_id, tpp_id } = req.query;
  
  let analytics = data.analytics;
  
  if (api_id) {
    analytics = analytics.filter(a => a.api_id === api_id);
  }
  
  if (tpp_id) {
    analytics = analytics.filter(a => a.tpp_id === tpp_id);
  }
  
  res.json({ analytics: analytics.slice(-100) }); // Return last 100 entries
});

// ===== DOCUMENTATION =====

// Swagger UI (Public - for partners). If apiId is provided, load per-API spec.
app.use('/docs', swaggerUi.serve);
app.get('/docs', (req, res) => {
  const apiId = req.query.apiId;
  if (!apiId) {
    return res.send(swaggerUi.generateHTML(swaggerDocument));
  }
  if (!data.apis.get(apiId)) {
    return res.status(404).send('API not found');
  }
  const html = swaggerUi.generateHTML(null, { swaggerOptions: { url: `/portal/apis/${apiId}/openapi` } });
  return res.send(html);
});

// Internal Admin Portal (Internal - for API management team)
app.get('/admin', (req, res) => {
  res.sendFile(__dirname + '/admin-portal.html');
});

// Serve static files for admin portal
app.use('/admin/static', express.static(__dirname));

// Simple Developer Portal UI
app.get('/portal', (req, res) => {
  res.sendFile(__dirname + '/developer-portal.html');
});

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    timestamp: new Date().toISOString(),
    services: {
      database: 'in-memory',
      api_gateway: 'active',
      developer_portal: 'active',
      lifecycle_management: 'active'
    }
  });
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Open Banking Engagement Layer running on port ${PORT}`);
  console.log('');
  console.log('📚 PUBLIC SERVICES (for partners):');
  console.log('  🔐 OAuth2 Token: POST /oauth/token');
  console.log('  🌐 Developer Portal: GET /portal/apis');
  console.log('  📖 API Documentation: GET /docs');
  console.log('  🏥 Health Check: GET /health');
  console.log('');
  console.log('🔧 INTERNAL ADMIN SERVICES:');
  console.log('  🏢 Admin Portal: http://localhost:3000/admin');
  console.log('  🔑 Admin Login: POST /admin/login (admin/admin123)');
  console.log('  📊 Analytics: GET /admin/analytics');
  console.log('  🔧 API Management: POST /admin/apis');
  console.log('');
  console.log('🔑 Test Credentials:');
  console.log('  Partner: tpp-dev / password123');
  console.log('  Admin: admin / admin123');
});

module.exports = app;
