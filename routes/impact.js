'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const { requireAuth, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

router.get('/', asyncHandler(async (req, res) => {
    const { platformId, releaseId, limit = 100 } = req.query;
    const vals = [], where = ['1=1'];
    if (platformId) { vals.push(platformId); where.push(`platform_id = $${vals.length}`); }
    if (releaseId) { vals.push(releaseId); where.push(`release_id = $${vals.length}`); }
    vals.push(parseInt(limit));
    const { rows } = await query(`SELECT * FROM cortex_impact_metrics WHERE ${where.join(' AND ')} ORDER BY recorded_at DESC LIMIT $${vals.length}`, vals);
    res.json({ success: true, metrics: rows });
}));

router.post('/', asyncHandler(async (req, res) => {
    const { platformId, releaseId, metricName, metricValue, period = 'daily', source = 'manual', notes } = req.body;
    if (!platformId || !metricName || metricValue === undefined) return res.status(400).json({ success: false, error: 'platformId, metricName, metricValue required' });
    const { rows } = await query(`INSERT INTO cortex_impact_metrics (platform_id, release_id, metric_name, metric_value, period, source, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [platformId, releaseId, metricName, metricValue, period, source, notes]);
    res.status(201).json({ success: true, metric: rows[0] });
}));

router.get('/summary', asyncHandler(async (req, res) => {
    const { platformId, releaseId, window: win = '24h' } = req.query;
    const interval = win === '7d' ? '7 days' : win === '30d' ? '30 days' : '24 hours';
    const vals = [interval], where = ['recorded_at >= NOW() - $1::INTERVAL'];
    if (platformId) { vals.push(platformId); where.push(`platform_id = $${vals.length}`); }
    if (releaseId) { vals.push(releaseId); where.push(`release_id = $${vals.length}`); }
    const { rows } = await query(`SELECT metric_name, SUM(metric_value) as total, AVG(metric_value) as avg, COUNT(*) as readings FROM cortex_impact_metrics WHERE ${where.join(' AND ')} GROUP BY metric_name ORDER BY metric_name`, vals);
    res.json({ success: true, summary: rows, window: win });
}));

module.exports = router;
