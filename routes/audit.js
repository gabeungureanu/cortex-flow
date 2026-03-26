'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const { requireAuth, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/audit
router.get('/', asyncHandler(async (req, res) => {
    const { platformId, actorId, eventType, after, before, limit = 100, offset = 0 } = req.query;
    const vals = [], where = ['1=1'];
    if (platformId) { vals.push(platformId); where.push(`platform_id = $${vals.length}`); }
    if (actorId) { vals.push(actorId); where.push(`actor_id = $${vals.length}`); }
    if (eventType) { vals.push(`%${eventType}%`); where.push(`event_type ILIKE $${vals.length}`); }
    if (after) { vals.push(after); where.push(`occurred_at >= $${vals.length}`); }
    if (before) { vals.push(before); where.push(`occurred_at <= $${vals.length}`); }
    vals.push(parseInt(limit), parseInt(offset));
    const { rows } = await query(`SELECT * FROM cortex_audit_log WHERE ${where.join(' AND ')} ORDER BY occurred_at DESC LIMIT $${vals.length-1} OFFSET $${vals.length}`, vals);
    res.json({ success: true, entries: rows });
}));

// GET /api/audit/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM cortex_audit_log WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Audit entry not found' });
    res.json({ success: true, entry: rows[0] });
}));

// GET /api/audit/verify-chain?fromId=&toId=
router.get('/verify-chain', asyncHandler(async (req, res) => {
    const { fromId, toId } = req.query;
    if (!fromId || !toId) return res.status(400).json({ success: false, error: 'fromId and toId required' });
    const result = await auditSvc.verifyChain(parseInt(fromId), parseInt(toId));
    res.json({ success: true, ...result });
}));

module.exports = router;
