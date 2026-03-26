'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/watchdog/config?platformId=
router.get('/config', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    if (!platformId) return res.status(400).json({ success: false, error: 'platformId required' });
    const { rows } = await query('SELECT w.*, p.slug as platform_slug, r.release_name as active_release_name FROM cortex_watchdog_configs w JOIN cortex_platforms p ON w.platform_id = p.id LEFT JOIN cortex_releases r ON w.active_release_id = r.id WHERE w.platform_id = $1', [platformId]);
    res.json({ success: true, config: rows[0] || null });
}));

// PUT /api/watchdog/config
router.put('/config', requireRole('admin'), asyncHandler(async (req, res) => {
    const { platformId, durationMinutes, checkIntervalSeconds, errorRateThreshold, latencyThresholdMs, autoRollback } = req.body;
    if (!platformId) return res.status(400).json({ success: false, error: 'platformId required' });
    const { rows } = await query(`
        INSERT INTO cortex_watchdog_configs (platform_id, duration_minutes, check_interval_seconds, error_rate_threshold, latency_threshold_ms, auto_rollback)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (platform_id) DO UPDATE SET
            duration_minutes = COALESCE($2, cortex_watchdog_configs.duration_minutes),
            check_interval_seconds = COALESCE($3, cortex_watchdog_configs.check_interval_seconds),
            error_rate_threshold = COALESCE($4, cortex_watchdog_configs.error_rate_threshold),
            latency_threshold_ms = COALESCE($5, cortex_watchdog_configs.latency_threshold_ms),
            auto_rollback = COALESCE($6, cortex_watchdog_configs.auto_rollback),
            updated_at = NOW()
        RETURNING *
    `, [platformId, durationMinutes || 60, checkIntervalSeconds || 60, errorRateThreshold || 2.0, latencyThresholdMs || 3000, autoRollback !== false]);
    await auditSvc.log('WATCHDOG_CONFIGURED', req.cortexUser.id, req.cortexUser.email, 'watchdog', platformId, req.body, platformId, 'user', req.ip);
    res.json({ success: true, config: rows[0] });
}));

// GET /api/watchdog/status?platformId=
router.get('/status', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    if (!platformId) return res.status(400).json({ success: false, error: 'platformId required' });
    const { rows } = await query('SELECT w.*, r.release_name FROM cortex_watchdog_configs w LEFT JOIN cortex_releases r ON w.active_release_id = r.id WHERE w.platform_id = $1', [platformId]);
    const cfg = rows[0];
    if (!cfg) return res.json({ success: true, active: false });
    const active = cfg.active_until && new Date(cfg.active_until) > new Date();
    res.json({ success: true, active, config: cfg, minutesRemaining: active ? Math.round((new Date(cfg.active_until) - new Date()) / 60000) : 0 });
}));

// POST /api/watchdog/trigger-check
router.post('/trigger-check', requireRole('admin'), asyncHandler(async (req, res) => {
    const { platformId } = req.body;
    if (!platformId) return res.status(400).json({ success: false, error: 'platformId required' });
    const { rows } = await query('SELECT base_url FROM cortex_platforms WHERE id = $1', [platformId]);
    const baseUrl = rows[0]?.base_url;
    let healthResult = { checked: false };
    if (baseUrl) {
        try {
            const mod = baseUrl.startsWith('https') ? require('https') : require('http');
            healthResult = await new Promise((resolve) => {
                const req2 = mod.get(baseUrl + '/health', { timeout: 5000 }, res2 => {
                    resolve({ checked: true, statusCode: res2.statusCode, pass: res2.statusCode < 400 });
                });
                req2.on('error', err => resolve({ checked: true, pass: false, error: err.message }));
                req2.on('timeout', () => { req2.destroy(); resolve({ checked: true, pass: false, error: 'timeout' }); });
            });
        } catch (e) { healthResult = { checked: true, pass: false, error: e.message }; }
    }
    await query('UPDATE cortex_watchdog_configs SET last_check_at = NOW(), last_check_status = $1 WHERE platform_id = $2', [healthResult.pass ? 'pass' : 'fail', platformId]);
    await auditSvc.log('WATCHDOG_CHECK_TRIGGERED', req.cortexUser.id, req.cortexUser.email, 'watchdog', platformId, healthResult, platformId, 'user', req.ip);
    res.json({ success: true, result: healthResult });
}));

module.exports = router;
