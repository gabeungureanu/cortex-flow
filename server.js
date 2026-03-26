'use strict';
require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { initPool } = require('./db/pool');

const app = express();
const PORT = parseInt(process.env.PORT || '4200', 10);

// ─── Security & Middleware ──────────────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 500, standardHeaders: true, legacyHeaders: false });
app.use('/api/', limiter);

const strictLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
app.use('/api/releases/:id/deploy', strictLimiter);
app.use('/api/releases/:id/rollback', strictLimiter);
app.use('/api/security/lockdown', strictLimiter);

// ─── Cortex Admin Panel (static) ──────────────────────────────────────────
app.use('/cortex', express.static(path.join(__dirname, 'public')));
app.get('/cortex', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/cortex/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ─── Runtime Routes (no auth — platform header only) ──────────────────────
app.use('/runtime', require('./routes/runtime'));

// ─── Health ───────────────────────────────────────────────────────────────
app.use('/health', require('./routes/health'));

// ─── API Routes ───────────────────────────────────────────────────────────
app.use('/api/auth',       require('./routes/auth-cortex'));
app.use('/api/systems',    require('./routes/systems'));
app.use('/api/platforms',  require('./routes/platforms'));
app.use('/api/snapshots',  require('./routes/snapshots'));
app.use('/api/reconcile',  require('./routes/reconcile'));
app.use('/api/candidates', require('./routes/candidates'));
app.use('/api/releases',   require('./routes/releases'));
app.use('/api/features',   require('./routes/features'));
app.use('/api/watchdog',   require('./routes/watchdog'));
app.use('/api/impact',     require('./routes/impact'));
app.use('/api/notify',     require('./routes/notify'));
app.use('/api/security',   require('./routes/security'));
app.use('/api/calendar',   require('./routes/calendar'));
app.use('/api/audit',      require('./routes/audit'));
app.use('/api/db-ops',     require('./routes/db-ops'));

// ─── Error Handler ─────────────────────────────────────────────────────────
app.use((req, res) => res.status(404).json({ success: false, error: 'Not found' }));
app.use((err, req, res, _next) => {
    console.error('[Cortex Error]', err.message);
    res.status(err.status || 500).json({ success: false, error: err.message || 'Internal server error' });
});

// ─── Start ─────────────────────────────────────────────────────────────────
async function start() {
    await initPool();
    app.listen(PORT, () => {
        console.log(`\n╔═══════════════════════════════════════╗`);
        console.log(`║         CORTEX FLOW  v1.0.0           ║`);
        console.log(`╠═══════════════════════════════════════╣`);
        console.log(`║  Port:    ${PORT}                         ║`);
        console.log(`║  Panel:   http://localhost:${PORT}/cortex/ ║`);
        console.log(`║  Health:  http://localhost:${PORT}/health  ║`);
        console.log(`╚═══════════════════════════════════════╝\n`);
    });
}

start().catch(err => { console.error('[Cortex] Startup failed:', err.message); process.exit(1); });

module.exports = app;
