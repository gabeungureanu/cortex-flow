'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const { requireAuth, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/candidates
router.get('/', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    const vals = platformId ? [platformId] : [];
    const where = platformId ? 'WHERE c.platform_id = $1' : '';
    const { rows } = await query(`
        SELECT c.*, p.slug as platform_slug,
            (SELECT array_agg(snapshot_id) FROM cortex_candidate_snapshots WHERE candidate_id = c.id) as snapshot_ids
        FROM cortex_candidates c JOIN cortex_platforms p ON c.platform_id = p.id
        ${where} ORDER BY c.created_at DESC LIMIT 50
    `, vals);
    res.json({ success: true, candidates: rows });
}));

// POST /api/candidates
router.post('/', asyncHandler(async (req, res) => {
    const { platformId, displayName, snapshotIds = [], notes } = req.body;
    if (!platformId) return res.status(400).json({ success: false, error: 'platformId required' });
    const { rows } = await query(`INSERT INTO cortex_candidates (platform_id, display_name, created_by, notes) VALUES ($1,$2,$3,$4) RETURNING *`, [platformId, displayName, req.cortexUser.id, notes]);
    const cand = rows[0];
    for (const snapId of snapshotIds) {
        await query('INSERT INTO cortex_candidate_snapshots (candidate_id, snapshot_id, added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [cand.id, snapId, req.cortexUser.id]);
    }
    await auditSvc.log('CANDIDATE_CREATED', req.cortexUser.id, req.cortexUser.email, 'candidate', cand.id, { platformId, snapshotCount: snapshotIds.length }, platformId, 'user', req.ip);
    res.status(201).json({ success: true, candidate: cand });
}));

// GET /api/candidates/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query(`
        SELECT c.*, p.slug as platform_slug,
            (SELECT json_agg(s.*) FROM cortex_candidate_snapshots cs JOIN cortex_snapshots s ON cs.snapshot_id = s.id WHERE cs.candidate_id = c.id) as snapshots
        FROM cortex_candidates c JOIN cortex_platforms p ON c.platform_id = p.id WHERE c.id = $1
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Candidate not found' });
    res.json({ success: true, candidate: rows[0] });
}));

// POST /api/candidates/:id/add-snapshot
router.post('/:id/add-snapshot', asyncHandler(async (req, res) => {
    const { snapshotId } = req.body;
    if (!snapshotId) return res.status(400).json({ success: false, error: 'snapshotId required' });
    await query('INSERT INTO cortex_candidate_snapshots (candidate_id, snapshot_id, added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.params.id, snapshotId, req.cortexUser.id]);
    res.json({ success: true });
}));

// DELETE /api/candidates/:id/snapshot/:snapId
router.delete('/:id/snapshot/:snapId', asyncHandler(async (req, res) => {
    await query('DELETE FROM cortex_candidate_snapshots WHERE candidate_id = $1 AND snapshot_id = $2', [req.params.id, req.params.snapId]);
    res.json({ success: true });
}));

// POST /api/candidates/:id/promote-to-release
router.post('/:id/promote-to-release', asyncHandler(async (req, res) => {
    const { releaseName, dedication, migrationPlan = [], vectorPlan = [], cachePlan = [] } = req.body;
    if (!releaseName) return res.status(400).json({ success: false, error: 'releaseName required (rule: every release must have a human-readable name)' });

    const { rows: candRows } = await query('SELECT * FROM cortex_candidates WHERE id = $1', [req.params.id]);
    if (!candRows.length) return res.status(404).json({ success: false, error: 'Candidate not found' });
    const cand = candRows[0];
    if (cand.status !== 'reconciled' && cand.status !== 'assembling') {
        return res.status(409).json({ success: false, error: `Candidate status is '${cand.status}' — must be reconciled or assembling` });
    }

    const { rows } = await query(`
        INSERT INTO cortex_releases (platform_id, candidate_id, release_name, dedication, migration_plan, vector_plan, cache_plan, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [cand.platform_id, cand.id, releaseName, dedication, JSON.stringify(migrationPlan), JSON.stringify(vectorPlan), JSON.stringify(cachePlan), req.cortexUser.id]);

    await query('UPDATE cortex_candidates SET status = $1 WHERE id = $2', ['promoted', req.params.id]);
    await auditSvc.log('CANDIDATE_PROMOTED_TO_RELEASE', req.cortexUser.id, req.cortexUser.email, 'release', rows[0].id, { releaseName, candidateId: req.params.id }, cand.platform_id, 'user', req.ip);
    res.status(201).json({ success: true, release: rows[0] });
}));

module.exports = router;
