'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const calendarSvc = require('../services/calendar-svc');
const auditSvc = require('../services/audit-svc');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

router.get('/blocks', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    const blocks = await calendarSvc.getUpcomingBlocks(platformId);
    res.json({ success: true, blocks });
}));

router.post('/blocks', requireRole('admin'), asyncHandler(async (req, res) => {
    const { platformId, blockName, blockType = 'feast_day', startsAt, endsAt, blocksDeploy = true, blocksDeployFlagChanges = false, notes } = req.body;
    if (!blockName || !startsAt || !endsAt) return res.status(400).json({ success: false, error: 'blockName, startsAt, endsAt required' });
    const { rows } = await query(`INSERT INTO cortex_calendar_blocks (platform_id, block_name, block_type, starts_at, ends_at, blocks_deploy, blocks_flag_changes, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [platformId, blockName, blockType, startsAt, endsAt, blocksDeploy, blocksDeployFlagChanges, notes]);
    await auditSvc.log('CALENDAR_BLOCK_CREATED', req.cortexUser.id, req.cortexUser.email, 'calendar_block', rows[0].id, { blockName, blockType, startsAt, endsAt }, platformId, 'user', req.ip);
    res.status(201).json({ success: true, block: rows[0] });
}));

router.delete('/blocks/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    await query('DELETE FROM cortex_calendar_blocks WHERE id = $1', [req.params.id]);
    res.json({ success: true });
}));

router.get('/check', asyncHandler(async (req, res) => {
    const { platformId, at } = req.query;
    const checkAt = at ? new Date(at) : new Date();
    const result = await calendarSvc.isDeploymentBlocked(platformId, checkAt);
    res.json({ success: true, ...result, checkedAt: checkAt.toISOString() });
}));

module.exports = router;
