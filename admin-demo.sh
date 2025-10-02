#!/bin/bash

# Enhanced Admin Portal Demo Script
echo "🏦 ENHANCED ADMIN PORTAL DEMO"
echo "=============================="
echo ""

echo "📋 Demo Steps:"
echo "1. Open Admin Portal: http://localhost:3000/admin"
echo "2. Click 'Login' button (admin/admin123)"
echo "3. Go to 'API Management' tab"
echo "4. Click 'Refresh APIs' to see existing APIs"
echo "5. Go to 'Create API' tab"
echo "6. Create a new API (e.g., 'Payments API', '1.0.0')"
echo "7. Go back to 'API List' and click 'Publish'"
echo "8. Check 'Analytics' tab for usage data"
echo ""

echo "🔧 Backend API Test (for verification):"
echo "----------------------------------------"

# Get admin token
echo "🔑 Getting admin token..."
ADMIN_TOKEN=$(curl -s -X POST http://localhost:3000/admin/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}' \
  | jq -r '.access_token')

echo "✅ Admin token: ${ADMIN_TOKEN:0:20}..."

# List existing APIs
echo ""
echo "📋 Listing existing APIs..."
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:3000/admin/apis | jq .

# Create a new API
echo ""
echo "➕ Creating new API..."
NEW_API=$(curl -s -X POST http://localhost:3000/admin/apis \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Transactions API","version":"1.0.0","description":"Open Banking Transactions API for accessing transaction history"}')

echo "✅ New API created:"
echo "$NEW_API" | jq .

# Get API ID for publishing
API_ID=$(echo "$NEW_API" | jq -r '.id')
API_VERSION=$(echo "$NEW_API" | jq -r '.version')

# Publish the API
echo ""
echo "🚀 Publishing API..."
curl -s -X POST http://localhost:3000/admin/apis/$API_ID/versions/$API_VERSION/publish \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq .

# Show updated API list
echo ""
echo "📋 Updated API list:"
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:3000/admin/apis | jq .

# Show analytics
echo ""
echo "📊 Analytics data:"
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:3000/admin/analytics | jq .

echo ""
echo "🎉 Demo completed!"
echo ""
echo "🌐 Now visit: http://localhost:3000/admin"
echo "   Login: admin / admin123"
echo "   Try creating and publishing APIs through the UI!"
