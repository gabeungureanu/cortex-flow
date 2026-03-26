'use strict';
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/systems
router.get('/', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT id, slug, display_name, trust_level, allowed_actions, deployment_role, auth_method, submission_count, conflict_count, clean_submission_streak, is_active, created_at FROM cortex_systems ORDER BY display_name');
    res.json({ success: true, systems: rows });
}));

// POST /api/systems
router.post('/', requireRole('admin'), asyncHandler(async (req, res) => {
    const { slug, displayName, trustLevel, allowedActions = [], deploymentRole = 'none', authMethod } = req.body;
    if (!slug || !displayName || !trustLevel) return res.status(400).json({ success: false, error: 'slug, displayName, trustLevel required' });

    let apiKey = null, apiKeyHash = null;
    if (authMethod === 'api-token' || authMethod === 'service-account') {
        apiKey = crypto.randomBytes(32).toString('hex');
        apiKeyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
    }

    const { rows } = await query(`
        INSERT INTO cortex_systems (slug, display_name, trust_level, allowed_actions, deployment_role, auth_method, api_key_hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [slug, displayName, trustLevel, allowedActions, deploymentRole, authMethod, apiKeyHash]);

    await auditSvc.log('SYSTEM_REGISTERED', req.cortexUser.id, req.cortexUser.email, 'system', rows[0].id, { slug, trustLevel }, null, 'user', req.ip);
    res.status(201).json({ success: true, system: rows[0], ...(apiKey && { apiKey: `Show once: ${apiKey}` }) });
}));

// GET /api/systems/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT id, slug, display_name, trust_level, allowed_actions, deployment_role, auth_method, submission_count, conflict_count, clean_submission_streak, is_active, created_at FROM cortex_systems WHERE id = $1 OR slug = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'System not found' });
    res.json({ success: true, system: rows[0] });
}));

// PATCH /api/systems/:id — trust escalation
router.patch('/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    const { trustLevel, isActive, allowedActions } = req.body;
    const fields = [], vals = [];
    if (trustLevel !== undefined) { fields.push(`trust_level = $${fields.length+1}`); vals.push(trustLevel); }
    if (isActive !== undefined) { fields.push(`is_active = $${fields.length+1}`); vals.push(isActive); }
    if (allowedActions !== undefined) { fields.push(`allowed_actions = $${fields.length+1}`); vals.push(allowedActions); }
    if (!fields.length) return res.status(400).json({ success: false, error: 'No fields to update' });
    vals.push(req.params.id);
    const { rows } = await query(`UPDATE cortex_systems SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} RETURNING *`, vals);
    if (!rows.length) return res.status(404).json({ success: false, error: 'System not found' });
    await auditSvc.log('SYSTEM_UPDATED', req.cortexUser.id, req.cortexUser.email, 'system', req.params.id, req.body, null, 'user', req.ip);
    res.json({ success: true, system: rows[0] });
}));

module.exports = router;
