#!/bin/bash

# Open Banking Demo Startup Script
echo "🚀 Starting Open Banking Demo with Docker..."
echo ""

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo "❌ Docker is not running. Please start Docker Desktop first."
    exit 1
fi

# Build and start services
echo "🔨 Building and starting services..."
docker-compose up --build -d

# Wait for services to be healthy
echo ""
echo "⏳ Waiting for services to be ready..."
sleep 10

# Check service health
echo ""
echo "🔍 Checking service health..."

# Check mock-core
if curl -s http://localhost:9001/accounts > /dev/null; then
    echo "✅ Mock Core Banking: http://localhost:9001"
else
    echo "❌ Mock Core Banking: Not responding"
fi

# Check engagement-layer
if curl -s http://localhost:3000/health > /dev/null; then
    echo "✅ Engagement Layer: http://localhost:3000"
    echo "   📖 Developer Portal: http://localhost:3000/docs"
    echo "   🏢 Admin Portal: http://localhost:3000/admin"
else
    echo "❌ Engagement Layer: Not responding"
fi

echo ""
echo "🎉 Open Banking Demo is ready!"
echo ""
echo "🔑 Test Credentials:"
echo "   Partner: tpp-dev / password123"
echo "   Admin: admin / admin123"
echo ""
echo "📚 Quick API Test:"
echo "   curl -X POST http://localhost:3000/oauth/token \\"
echo "     -H 'Content-Type: application/json' \\"
echo "     -d '{\"client_id\":\"tpp-dev\",\"client_secret\":\"password123\",\"grant_type\":\"client_credentials\"}'"
echo ""
echo "🛑 To stop: docker-compose down"
