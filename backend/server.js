require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const connectDB = require('./config/db');
const idempotencyMiddleware = require('./middleware/idempotency');
const errorHandler = require('./middleware/errorHandler');
const AppError = require('./utils/AppError');

const bookRoutes = require('./routes/bookRoutes');
const issueRoutes = require('./routes/issueRoutes');
const reservationRoutes = require('./routes/reservationRoutes');
const reportRoutes = require('./routes/reportRoutes');
const auditRoutes = require('./routes/auditRoutes');
const importRoutes = require('./routes/importRoutes');

const app = express();

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/v1/health', (req, res) => {
  res.status(200).json({ success: true, data: { status: 'ok', demoDate: process.env.DEMO_DATE || null } });
});

// Idempotency middleware for POST /api/v1/* requests
app.use('/api/v1', idempotencyMiddleware);

// REST API routes
app.use('/api/v1/books', bookRoutes);
app.use('/api/v1/issues', issueRoutes);
app.use('/api/v1/reservations', reservationRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/auditlogs', auditRoutes);
app.use('/api/v1/import', importRoutes);

// Serve approved Phase 1/Phase 2 frontend
const frontendDir = path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendDir));

// API 404 handler
app.all('/api/*', (req, res, next) => {
  next(new AppError(`Route ${req.originalUrl} not found`, 404, 'ROUTE_NOT_FOUND'));
});

// Fallback to frontend index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

// Central error handling middleware
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

async function start() {
  await connectDB();
  app.listen(PORT, () => {
    console.log(`Smart Library server running at http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = app;
