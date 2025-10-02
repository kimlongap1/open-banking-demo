#!/bin/bash

echo "🚀 Open Banking Engagement Layer Demo"
echo "======================================"
echo ""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Function to make API calls
api_call() {
    local method=$1
    local url=$2
    local data=$3
    local headers=$4
    
    if [ -n "$data" ]; then
        if [ -n "$headers" ]; then
            curl -s -X $method "$url" -H "Content-Type: application/json" -H "$headers" -d "$data"
        else
            curl -s -X $method "$url" -H "Content-Type: application/json" -d "$data"
        fi
    else
        if [ -n "$headers" ]; then
            curl -s -X $method "$url" -H "$headers"
        else
            curl -s -X $method "$url"
        fi
    fi
}

echo -e "${BLUE}1. Health Check${NC}"
echo "Checking if the engagement layer is running..."
api_call "GET" "http://localhost:3000/health" | jq .
echo ""

echo -e "${BLUE}2. OAuth2 Authentication${NC}"
echo "Getting access token for TPP..."
TOKEN_RESPONSE=$(api_call "POST" "http://localhost:3000/oauth/token" '{"grant_type":"client_credentials","client_id":"tpp-dev","client_secret":"password123"}')
echo "$TOKEN_RESPONSE" | jq .

# Extract token
TOKEN=$(echo "$TOKEN_RESPONSE" | jq -r '.access_token')
echo ""

echo -e "${BLUE}3. Developer Portal - Discover APIs${NC}"
echo "Getting list of available APIs..."
api_call "GET" "http://localhost:3000/portal/apis" | jq .
echo ""

echo -e "${BLUE}4. Developer Portal - API Documentation${NC}"
echo "Getting detailed API documentation..."
api_call "GET" "http://localhost:3000/portal/apis/accounts-api" | jq .
echo ""

echo -e "${BLUE}5. Developer Portal - Subscribe to API${NC}"
echo "Subscribing to accounts API..."
api_call "POST" "http://localhost:3000/portal/subscriptions" '{"api_id":"accounts-api","version":"1.0.0"}' "Authorization: Bearer $TOKEN" | jq .
echo ""

echo -e "${BLUE}6. Developer Portal - View Subscriptions${NC}"
echo "Getting TPP subscriptions..."
api_call "GET" "http://localhost:3000/portal/subscriptions" "" "Authorization: Bearer $TOKEN" | jq .
echo ""

echo -e "${BLUE}7. API Gateway - Access Accounts${NC}"
echo "Accessing accounts through API gateway..."
api_call "GET" "http://localhost:3000/api/accounts" "" "Authorization: Bearer $TOKEN" | jq .
echo ""

echo -e "${BLUE}8. API Gateway - Get Account Balances${NC}"
echo "Getting account balances..."
api_call "GET" "http://localhost:3000/api/accounts/001/balances" "" "Authorization: Bearer $TOKEN" | jq .
echo ""

echo -e "${BLUE}9. API Lifecycle Management - Create New API${NC}"
echo "Creating a new payments API..."
NEW_API_RESPONSE=$(api_call "POST" "http://localhost:3000/admin/apis" '{
  "name": "Payments API",
  "version": "1.0.0",
  "description": "Open Banking Payments API for initiating payments",
  "openapi_spec": {
    "openapi": "3.0.0",
    "info": {"title": "Payments API", "version": "1.0.0"},
    "paths": {
      "/payments": {
        "post": {
          "summary": "Initiate payment",
          "responses": {"201": {"description": "Payment created"}}
        }
      }
    }
  }
}')
echo "$NEW_API_RESPONSE" | jq .
echo ""

echo -e "${BLUE}10. API Lifecycle Management - Publish API${NC}"
echo "Publishing the new payments API..."
api_call "POST" "http://localhost:3000/admin/apis/payments-api/versions/1.0.0/publish" | jq .
echo ""

echo -e "${BLUE}11. Analytics - View API Usage${NC}"
echo "Getting analytics data..."
api_call "GET" "http://localhost:3000/admin/analytics" | jq .
echo ""

echo -e "${BLUE}12. Interactive Documentation${NC}"
echo "📚 Interactive API documentation available at: http://localhost:3000/docs"
echo ""

echo -e "${GREEN}✅ Demo completed successfully!${NC}"
echo ""
echo "🔧 Available Services:"
echo "  🌐 Engagement Layer: http://localhost:3000"
echo "  📚 API Documentation: http://localhost:3000/docs"
echo "  🏥 Health Check: http://localhost:3000/health"
echo "  🏦 Mock Core Banking: http://localhost:9001"
echo ""
echo "🔑 Test Credentials:"
echo "  Client ID: tpp-dev"
echo "  Client Secret: password123"
