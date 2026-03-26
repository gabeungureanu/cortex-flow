'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const notifier = require('../services/notifier');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/features
router.get('/', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    const vals = [], where = ['1=1'];
    if (platformId) { vals.push(platformId); where.push(`platform_id = $${vals.length}`); }
    const { rows } = await query(`SELECT f.*, p.slug as platform_slug FROM cortex_feature_flags f JOIN cortex_platforms p ON f.platform_id = p.id WHERE ${where.join(' AND ')} ORDER BY f.flag_key`, vals);
    res.json({ success: true, flags: rows });
}));

// POST /api/features
router.post('/', requireRole('admin'), asyncHandler(async (req, res) => {
    const { platformId, flagKey, displayName, description, defaultState = 'disabled' } = req.body;
    if (!platformId || !flagKey) return res.status(400).json({ success: false, error: 'platformId and flagKey required' });
    const { rows } = await query(`INSERT INTO cortex_feature_flags (platform_id, flag_key, display_name, description, state) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [platformId, flagKey, displayName, description, defaultState]);
    await auditSvc.log('FEATURE_FLAG_CREATED', req.cortexUser.id, req.cortexUser.email, 'feature_flag', rows[0].id, { flagKey, platformId }, platformId, 'user', req.ip);
    res.status(201).json({ success: true, flag: rows[0] });
}));

// GET /api/features/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT f.*, p.slug as platform_slug FROM cortex_feature_flags f JOIN cortex_platforms p ON f.platform_id = p.id WHERE f.id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Feature flag not found' });
    res.json({ success: true, flag: rows[0] });
}));

// PATCH /api/features/:id
router.patch('/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    const { state, rolloutPct, displayName, description } = req.body;
    const fields = [], vals = [];
    if (state !== undefined) { fields.push(`state = $${fields.length+1}`); vals.push(state); }
    if (rolloutPct !== undefined) { fields.push(`rollout_pct = $${fields.length+1}`); vals.push(rolloutPct); }
    if (displayName !== undefined) { fields.push(`display_name = $${fields.length+1}`); vals.push(displayName); }
    if (description !== undefined) { fields.push(`description = $${fields.length+1}`); vals.push(description); }
    if (!fields.length) return res.status(400).json({ success: false, error: 'No fields to update' });
    vals.push(req.params.id);
    const { rows } = await query(`UPDATE cortex_feature_flags SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} RETURNING *, (SELECT id FROM cortex_platforms WHERE id = platform_id) as pid`, vals);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Feature flag not found' });
    const flag = rows[0];
    await auditSvc.log('FEATURE_FLAG_UPDATED', req.cortexUser.id, req.cortexUser.email, 'feature_flag', flag.id, { state, rolloutPct }, flag.platform_id, 'user', req.ip);
    await notifier.send(flag.platform_id, 'feature_flag_changed', { message: `🚩 Feature flag \`${flag.flag_key}\` changed to \`${flag.state}\``, flagKey: flag.flag_key, state: flag.state }, 'info');
    res.json({ success: true, flag });
}));

// POST /api/features/:id/toggle
router.post('/:id/toggle', requireRole('admin'), asyncHandler(async (req, res) => {
    const { scope = 'all' } = req.body; // 'disabled', 'admin-only', 'all'
    const newState = scope === 'off' ? 'disabled' : scope;
    const { rows } = await query('UPDATE cortex_feature_flags SET state = $1, updated_at = NOW() WHERE id = $2 RETURNING *', [newState, req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Feature flag not found' });
    const flag = rows[0];
    await auditSvc.log('FEATURE_FLAG_TOGGLED', req.cortexUser.id, req.cortexUser.email, 'feature_flag', flag.id, { newState, flagKey: flag.flag_key }, flag.platform_id, 'user', req.ip);
    await notifier.send(flag.platform_id, 'feature_flag_changed', { message: `🚩 \`${flag.flag_key}\` → \`${newState}\``, flagKey: flag.flag_key, state: newState }, 'info');
    res.json({ success: true, flag });
}));

// DELETE /api/features/:id
router.delete('/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    const { rows } = await query('DELETE FROM cortex_feature_flags WHERE id = $1 RETURNING *', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Feature flag not found' });
    await auditSvc.log('FEATURE_FLAG_DELETED', req.cortexUser.id, req.cortexUser.email, 'feature_flag', req.params.id, { flagKey: rows[0].flag_key }, rows[0].platform_id, 'user', req.ip);
    res.json({ success: true });
}));

module.exports = router;
