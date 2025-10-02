const express = require('express');
const app = express();
app.get('/accounts', (req, res) => res.json([{ id: '001', type: 'checking' }]));
app.get('/accounts/:id/balances', (req, res) => res.json({ id: req.params.id, balance: 123.45, currency: 'USD' }));
app.listen(9001, () => console.log('mock-core on :9001'));
