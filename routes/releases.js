'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const deployer = require('../services/deployer');
const calendarSvc = require('../services/calendar-svc');
const notifier = require('../services/notifier');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/releases
router.get('/', asyncHandler(async (req, res) => {
    const { platformId, status, limit = 50 } = req.query;
    const vals = [], where = ['1=1'];
    if (platformId) { vals.push(platformId); where.push(`r.platform_id = $${vals.length}`); }
    if (status) { vals.push(status); where.push(`r.status = $${vals.length}`); }
    vals.push(parseInt(limit));
    const { rows } = await query(`
        SELECT r.*, p.slug as platform_slug, u.email as created_by_email
        FROM cortex_releases r
        JOIN cortex_platforms p ON r.platform_id = p.id
        LEFT JOIN cortex_users u ON r.created_by = u.id
        WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT $${vals.length}
    `, vals);
    res.json({ success: true, releases: rows });
}));

// POST /api/releases
router.post('/', asyncHandler(async (req, res) => {
    const { platformId, releaseName, dedication, migrationPlan = [], vectorPlan = [], cachePlan = [], scheduledAt } = req.body;
    if (!platformId || !releaseName) return res.status(400).json({ success: false, error: 'platformId and releaseName required' });
    const { rows } = await query(`
        INSERT INTO cortex_releases (platform_id, release_name, dedication, migration_plan, vector_plan, cache_plan, scheduled_at, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [platformId, releaseName, dedication, JSON.stringify(migrationPlan), JSON.stringify(vectorPlan), JSON.stringify(cachePlan), scheduledAt, req.cortexUser.id]);
    await auditSvc.log('RELEASE_CREATED', req.cortexUser.id, req.cortexUser.email, 'release', rows[0].id, { releaseName }, platformId, 'user', req.ip);
    res.status(201).json({ success: true, release: rows[0] });
}));

// GET /api/releases/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query(`
        SELECT r.*, p.slug as platform_slug, p.service_name, p.base_url,
            u.email as created_by_email, dep.email as deployed_by_email
        FROM cortex_releases r
        JOIN cortex_platforms p ON r.platform_id = p.id
        LEFT JOIN cortex_users u ON r.created_by = u.id
        LEFT JOIN cortex_users dep ON r.deployed_by = dep.id
        WHERE r.id = $1
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Release not found' });
    res.json({ success: true, release: rows[0] });
}));

// PATCH /api/releases/:id
router.patch('/:id', asyncHandler(async (req, res) => {
    const { releaseName, dedication, status, scheduledAt, changelog } = req.body;
    const fields = [], vals = [];
    if (releaseName !== undefined) { fields.push(`release_name = $${fields.length+1}`); vals.push(releaseName); }
    if (dedication !== undefined) { fields.push(`dedication = $${fields.length+1}`); vals.push(dedication); }
    if (status !== undefined) { fields.push(`status = $${fields.length+1}`); vals.push(status); }
    if (scheduledAt !== undefined) { fields.push(`scheduled_at = $${fields.length+1}`); vals.push(scheduledAt); }
    if (changelog !== undefined) { fields.push(`changelog = $${fields.length+1}`); vals.push(changelog); }
    if (!fields.length) return res.status(400).json({ success: false, error: 'No fields to update' });
    vals.push(req.params.id);
    const { rows } = await query(`UPDATE cortex_releases SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} RETURNING *`, vals);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Release not found' });
    res.json({ success: true, release: rows[0] });
}));

// POST /api/releases/:id/deploy — production promotion
router.post('/:id/deploy', requireRole('admin'), asyncHandler(async (req, res) => {
    const { dedication, canaryPct } = req.body;
    const { rows } = await query('SELECT r.*, p.slug as platform_slug FROM cortex_releases r JOIN cortex_platforms p ON r.platform_id = p.id WHERE r.id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Release not found' });
    const release = rows[0];

    if (release.status === 'live') return res.status(409).json({ success: false, error: 'Release is already live' });
    if (release.platform_id && (await query('SELECT deploy_blocked FROM cortex_platforms WHERE id = $1', [release.platform_id])).rows[0]?.deploy_blocked) {
        return res.status(403).json({ success: false, error: 'Platform is in deploy freeze' });
    }

    // Ministry calendar check
    const calCheck = await calendarSvc.isDeploymentBlocked(release.platform_id);
    if (calCheck.blocked) {
        return res.status(403).json({ success: false, error: calCheck.reason, blockId: calCheck.blockId });
    }

    if (dedication) await query('UPDATE cortex_releases SET dedication = $1 WHERE id = $2', [dedication, release.id]);
    await auditSvc.log('PRODUCTION_PROMOTION_INITIATED', req.cortexUser.id, req.cortexUser.email, 'release', release.id, { releaseName: release.release_name, canaryPct }, release.platform_id, 'user', req.ip);

    // Run deployment asynchronously — stream progress via SSE
    setImmediate(() => deployer.runDeploy(release.id, req.cortexUser.id, req.cortexUser.email).catch(err => console.error('[Cortex Deploy]', err.message)));

    res.json({ success: true, message: 'Deployment initiated', releaseId: release.id, releaseName: release.release_name, monitorUrl: `/api/releases/${release.id}/deploy-log` });
}));

// GET /api/releases/:id/deploy-log — SSE stream
router.get('/:id/deploy-log', asyncHandler(async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendLog = async () => {
        const { rows } = await query('SELECT deploy_log, deploy_step, status FROM cortex_releases WHERE id = $1', [req.params.id]);
        if (rows.length) {
            res.write(`data: ${JSON.stringify({ log: rows[0].deploy_log, step: rows[0].deploy_step, status: rows[0].status })}\n\n`);
            if (['live', 'failed', 'rolled_back'].includes(rows[0].status)) {
                res.end();
                return;
            }
        }
        setTimeout(sendLog, 2000);
    };
    sendLog();
    req.on('close', () => res.end());
}));

// POST /api/releases/:id/rollback
router.post('/:id/rollback', requireRole('admin'), asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM cortex_releases WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Target release not found' });
    const result = await deployer.runRollback(req.params.id, req.cortexUser.id, req.cortexUser.email);
    await auditSvc.log('ROLLBACK_INITIATED', req.cortexUser.id, req.cortexUser.email, 'release', req.params.id, result, rows[0].platform_id, 'user', req.ip);
    res.json({ success: true, ...result });
}));

module.exports = router;
