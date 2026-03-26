'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const { scoreSnapshot, classifyRisk } = require('../services/ai-risk');
const auditSvc = require('../services/audit-svc');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/security/report?platformId=
router.get('/report', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    const vals = ['%auth%', '%secret%', '%encrypt%', '%.env%', '%migration%', '%nginx%'];
    let where = `(${vals.map((_, i) => `s.archive_path ILIKE $${i+1} OR manifest::text ILIKE $${i+1}`).join(' OR ')})`;
    const extraVals = [];
    if (platformId) { extraVals.push(platformId); where += ` AND s.platform_id = $${vals.length + extraVals.length}`; }

    const { rows } = await query(`
        SELECT s.id, s.risk_score, s.risk_breakdown, s.attribution, s.submitted_at, sys.slug as system_slug
        FROM cortex_snapshots s JOIN cortex_systems sys ON s.system_id = sys.id
        WHERE s.risk_score >= 40
        ${platformId ? 'AND s.platform_id = $1' : ''}
        ORDER BY s.risk_score DESC, s.submitted_at DESC LIMIT 50
    `, platformId ? [platformId] : []);

    res.json({ success: true, highRiskSnapshots: rows });
}));

// POST /api/security/scan/:snapshotId
router.post('/scan/:snapshotId', requireRole('admin'), asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM cortex_snapshots WHERE id = $1', [req.params.snapshotId]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Snapshot not found' });
    const snap = rows[0];
    const files = snap.manifest?.files || [];
    const { score, breakdown } = scoreSnapshot(files);
    await query('UPDATE cortex_snapshots SET risk_score = $1, risk_breakdown = $2 WHERE id = $3', [score, JSON.stringify(breakdown), snap.id]);
    await auditSvc.log('SECURITY_SCAN_RUN', req.cortexUser.id, req.cortexUser.email, 'snapshot', snap.id, { score, riskLevel: classifyRisk(score) }, snap.platform_id, 'user', req.ip);
    res.json({ success: true, snapshotId: snap.id, riskScore: score, riskLevel: classifyRisk(score), breakdown });
}));

// POST /api/security/lockdown
router.post('/lockdown', requireRole('superadmin'), asyncHandler(async (req, res) => {
    const { reason } = req.body;
    await query('UPDATE cortex_platforms SET deploy_blocked = true, deploy_blocked_reason = $1', [reason || 'Emergency lockdown']);
    await auditSvc.log('EMERGENCY_LOCKDOWN', req.cortexUser.id, req.cortexUser.email, 'platform', 'ALL', { reason }, null, 'user', req.ip);
    res.json({ success: true, message: 'All platforms locked. Deploy freeze active across all governed platforms.' });
}));

// POST /api/security/lockdown/lift
router.post('/lockdown/lift', requireRole('superadmin'), asyncHandler(async (req, res) => {
    await query('UPDATE cortex_platforms SET deploy_blocked = false, deploy_blocked_reason = NULL');
    await auditSvc.log('LOCKDOWN_LIFTED', req.cortexUser.id, req.cortexUser.email, 'platform', 'ALL', {}, null, 'user', req.ip);
    res.json({ success: true, message: 'Lockdown lifted. Deployments re-enabled.' });
}));

module.exports = router;
