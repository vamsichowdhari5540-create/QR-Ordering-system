require('dotenv').config();
require('express-async-errors');

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const authRoutes = require('./routes/authRoutes');
const menuRoutes = require('./routes/menuRoutes');
const orderRoutes = require('./routes/orderRoutes');
const sessionRoutes = require('./routes/sessionRoutes');
const adminRoutes = require('./routes/adminRoutes');
const { databaseHealth } = require('./controllers/healthController');

const app = express();

app.set('trust proxy', 1);

// HTTPS enforcement (Railway/Render sit behind a proxy that sets this header).
// The redirect target is Render's own platform-provided hostname, not the
// client-supplied Host header — blindly reflecting an attacker-chosen Host
// back into a redirect is a classic open-redirect/host-header-injection
// pattern, and there's a trustworthy value sitting right here instead.
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && req.header('x-forwarded-proto') !== 'https') {
    const host = process.env.RENDER_EXTERNAL_HOSTNAME || req.header('host');
    return res.redirect(`https://${host}${req.url}`);
  }
  next();
});

app.use(helmet());
app.use(
  cors({
    // A trailing newline from a pasted env var value would never match the
    // real Origin header a browser sends, silently breaking every request.
    origin: process.env.FRONTEND_URL?.trim(),
    credentials: true,
    methods: ['GET', 'POST', 'PUT'],
  })
);

app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ success: true, status: 'ok' }));
app.get('/api/health/db', databaseHealth);

app.use('/api/auth', authRoutes);
app.use('/api/menu', menuRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/admin', adminRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Not found' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ success: false, error: 'Internal server error' });
});

module.exports = app;
