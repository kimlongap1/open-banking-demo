# Open Banking Demo

This project demonstrates an Open Banking architecture with a comprehensive Engagement Layer featuring API Gateway, Developer Portal, API Lifecycle Management, and Analytics.

## Architecture

Based on the framework from [A Framework for Architecting Open Banking Platforms](https://www.linkedin.com/pulse/framework-architecting-open-banking-platforms-phu-hoang-z0ibc/?trackingId=XSVYuyXiE7fPOsSjq0LomA%3D%3D):

- **Engagement Layer**: Custom API Gateway + Developer Portal + Admin Portal + Analytics
- **Authentication**: OAuth2/JWT Bearer Tokens
- **Integration Layer**: Mock services simulating core banking systems


## Quick Start

docker-compose up --build -d
 

## Services

- **Engagement Layer**: http://localhost:3000
- **Developer Portal**: http://localhost:3000/portal
- **Admin Portal**: http://localhost:3000/admin
- **Mock Core**: http://localhost:9001

## API Demo

```bash
# Get partner token
curl -X POST http://localhost:3000/oauth/token \
  -H "Content-Type: application/json" \
  -d '{"client_id":"tpp-dev","client_secret":"password123","grant_type":"client_credentials"}'

# Get admin token
curl -X POST http://localhost:3000/admin/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}'

# Access accounts (with partner token)
TOKEN=$(curl -s -X POST http://localhost:3000/oauth/token \
  -H "Content-Type: application/json" \
  -d '{"client_id":"tpp-dev","client_secret":"password123","grant_type":"client_credentials"}' \
  | jq -r '.access_token')

curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/accounts
```

### Developer Portal login (partner view)
- Open `http://localhost:3000/portal`
- Enter partner `client_id` and `client_secret` (e.g., `tpp-dev` / `password123`)
- The portal lists only the APIs your partner is subscribed to; use Admin Portal → Partner Management to grant/revoke access

## API Endpoints

### Public APIs (for partners)
- `POST /oauth/token` - Get JWT access token
- `GET /portal/apis` - List APIs available to the logged-in partner (requires `Authorization: Bearer <token>`)
- `GET /api/accounts` - List accounts (requires token)
- `GET /api/accounts/{id}/balances` - Get account balances (requires token)
- `GET /health` - Health check

### Internal Admin APIs (for API management team)
- `POST /admin/login` - Admin authentication
- `POST /admin/apis` - Create new API
- `POST /admin/apis/{id}/versions/{version}/publish` - Publish API version
- `GET /admin/analytics` - View API analytics

### Creating/Publishing APIs (Admin Portal)
- External Endpoint is mandatory and is the single public path for the API (e.g., `/api/accounts`)
- Define one or more endpoint rows, each with:
  - Method (GET/POST/PUT/DELETE/PATCH)
  - Target URL (upstream, can include placeholders like `:id`)
  - Rate limit per minute
  - Param Descriptions (JSON), keys must match placeholders in the External Endpoint
- Internal Endpoint is no longer used (removed)

## Test Credentials

- **Partner**: `tpp-dev` / `password123`
- **Admin**: `admin` / `admin123`

## Docker Commands
 