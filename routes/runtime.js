'use strict';
// Runtime routes — no auth required, platform header only
// These are consumed directly by nginx/apps for near-zero-latency reads
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const { platformOnly, asyncHandler } = require('../middleware/auth');

router.use(platformOnly);

// GET /runtime/slot — which slot is live
router.get('/slot', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT live_slot, slot_a_release_id, slot_b_release_id FROM cortex_platforms WHERE id = $1', [req.platform.id]);
    res.json({ platformSlug: req.platform.slug, liveSlot: rows[0]?.live_slot || 'A', slotA: rows[0]?.slot_a_release_id, slotB: rows[0]?.slot_b_release_id });
}));

// GET /runtime/features — all enabled feature flags for this platform
router.get('/features', asyncHandler(async (req, res) => {
    const { rows } = await query(`SELECT flag_key, state, rollout_pct FROM cortex_feature_flags WHERE platform_id = $1 AND state != 'disabled'`, [req.platform.id]);
    const flags = {};
    for (const r of rows) flags[r.flag_key] = { state: r.state, rolloutPct: r.rollout_pct };
    res.json({ platformSlug: req.platform.slug, flags });
}));

// GET /runtime/release-info — current live release metadata
router.get('/release-info', asyncHandler(async (req, res) => {
    const { rows } = await query(`
        SELECT r.id, r.release_name, r.version, r.live_since, r.status
        FROM cortex_releases r JOIN cortex_platforms p ON r.platform_id = p.id
        WHERE r.platform_id = $1 AND r.status = 'live'
        ORDER BY r.live_since DESC LIMIT 1
    `, [req.platform.id]);
    res.json({ platformSlug: req.platform.slug, release: rows[0] || null });
}));

module.exports = router;
