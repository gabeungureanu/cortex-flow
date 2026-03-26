'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/platforms
router.get('/', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM cortex_platforms ORDER BY display_name');
    res.json({ success: true, platforms: rows });
}));

// POST /api/platforms
router.post('/', requireRole('admin'), asyncHandler(async (req, res) => {
    const { slug, displayName, baseUrl, productionDir, uatDir, serviceName } = req.body;
    if (!slug || !displayName) return res.status(400).json({ success: false, error: 'slug and displayName required' });
    const { rows } = await query(`
        INSERT INTO cortex_platforms (slug, display_name, base_url, production_dir, uat_dir, service_name)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [slug, displayName, baseUrl, productionDir, uatDir, serviceName]);
    await auditSvc.log('PLATFORM_REGISTERED', req.cortexUser.id, req.cortexUser.email, 'platform', rows[0].id, { slug }, null, 'user', req.ip);
    res.status(201).json({ success: true, platform: rows[0] });
}));

// GET /api/platforms/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM cortex_platforms WHERE id = $1 OR slug = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Platform not found' });
    res.json({ success: true, platform: rows[0] });
}));

// PATCH /api/platforms/:id
router.patch('/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    const { displayName, baseUrl, productionDir, uatDir, serviceName, deployBlocked, deployBlockedReason } = req.body;
    const fields = [], vals = [];
    if (displayName !== undefined) { fields.push(`display_name = $${fields.length+1}`); vals.push(displayName); }
    if (baseUrl !== undefined) { fields.push(`base_url = $${fields.length+1}`); vals.push(baseUrl); }
    if (productionDir !== undefined) { fields.push(`production_dir = $${fields.length+1}`); vals.push(productionDir); }
    if (uatDir !== undefined) { fields.push(`uat_dir = $${fields.length+1}`); vals.push(uatDir); }
    if (serviceName !== undefined) { fields.push(`service_name = $${fields.length+1}`); vals.push(serviceName); }
    if (deployBlocked !== undefined) { fields.push(`deploy_blocked = $${fields.length+1}`); vals.push(deployBlocked); }
    if (deployBlockedReason !== undefined) { fields.push(`deploy_blocked_reason = $${fields.length+1}`); vals.push(deployBlockedReason); }
    if (!fields.length) return res.status(400).json({ success: false, error: 'No fields to update' });
    vals.push(req.params.id);
    const { rows } = await query(`UPDATE cortex_platforms SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} RETURNING *`, vals);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Platform not found' });
    await auditSvc.log('PLATFORM_UPDATED', req.cortexUser.id, req.cortexUser.email, 'platform', req.params.id, req.body, req.params.id, 'user', req.ip);
    res.json({ success: true, platform: rows[0] });
}));

// GET /api/platforms/:id/slot-status
router.get('/:id/slot-status', asyncHandler(async (req, res) => {
    const { rows } = await query(`
        SELECT p.*,
            ra.release_name as slot_a_name, ra.status as slot_a_status,
            rb.release_name as slot_b_name, rb.status as slot_b_status
        FROM cortex_platforms p
        LEFT JOIN cortex_releases ra ON p.slot_a_release_id = ra.id
        LEFT JOIN cortex_releases rb ON p.slot_b_release_id = rb.id
        WHERE p.id = $1 OR p.slug = $1
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Platform not found' });
    res.json({ success: true, slotStatus: rows[0] });
}));

module.exports = router;
