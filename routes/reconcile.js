'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const notifier = require('../services/notifier');
const { requireAuth, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

// POST /api/reconcile/run — analyze candidate for conflicts
router.post('/run', asyncHandler(async (req, res) => {
    const { candidateId } = req.body;
    if (!candidateId) return res.status(400).json({ success: false, error: 'candidateId required' });

    const { rows: snapRows } = await query(`
        SELECT s.id, s.manifest, s.system_id, sys.slug as system_slug, sys.display_name as system_name, s.attribution, s.risk_score
        FROM cortex_candidate_snapshots cs
        JOIN cortex_snapshots s ON cs.snapshot_id = s.id
        JOIN cortex_systems sys ON s.system_id = sys.id
        WHERE cs.candidate_id = $1
    `, [candidateId]);

    if (snapRows.length < 2) {
        // Nothing to reconcile with one snapshot
        await query('UPDATE cortex_candidates SET status = $1, conflict_report = $2 WHERE id = $3', ['reconciled', JSON.stringify({ conflicts: [], autoMerged: [], message: 'Single snapshot — no conflicts possible' }), candidateId]);
        return res.json({ success: true, conflicts: [], autoMerged: [], status: 'reconciled' });
    }

    // Build file map: file_path -> [{snapshotId, systemSlug, hash}]
    const fileMap = new Map();
    for (const snap of snapRows) {
        const files = snap.manifest?.files || [];
        for (const f of files) {
            if (!fileMap.has(f.path)) fileMap.set(f.path, []);
            fileMap.get(f.path).push({ snapshotId: snap.id, systemSlug: snap.system_slug, hash: f.hash, attribution: snap.attribution });
        }
    }

    const conflicts = [];
    const autoMerged = [];
    const SECURITY_PATTERNS = [/auth/i, /\.env/i, /secret/i, /migration/i, /\.sql$/i, /nginx/i, /server\.js$/i];

    for (const [filePath, sources] of fileMap.entries()) {
        if (sources.length < 2) { autoMerged.push(filePath); continue; }
        const hashes = new Set(sources.map(s => s.hash));
        if (hashes.size === 1) { autoMerged.push(filePath); continue; }

        const isSecurityFile = SECURITY_PATTERNS.some(r => r.test(filePath));
        const isSchemaFile = /\.sql$|migration/i.test(filePath);
        const conflictType = isSecurityFile ? 'deployment-config' : isSchemaFile ? 'schema-change' : 'direct-conflict';

        conflicts.push({
            conflictId: `CONF-${candidateId.slice(-6)}-${conflicts.length + 1}`.toUpperCase(),
            filePath,
            conflictType,
            sources: sources.map(s => ({ snapshotId: s.snapshotId, systemSlug: s.systemSlug, hash: s.hash })),
            requiresHuman: isSecurityFile || isSchemaFile,
            resolution: null
        });
    }

    const report = { conflicts, autoMerged: autoMerged.length, totalFiles: fileMap.size, status: conflicts.length === 0 ? 'clean' : 'conflicts-detected' };
    const newStatus = conflicts.length === 0 ? 'reconciled' : 'assembling';
    await query('UPDATE cortex_candidates SET status = $1, conflict_report = $2 WHERE id = $3', [newStatus, JSON.stringify(report), candidateId]);

    const { rows: cand } = await query('SELECT platform_id FROM cortex_candidates WHERE id = $1', [candidateId]);
    if (conflicts.length > 0) {
        await notifier.send(cand[0]?.platform_id, 'conflict_detected', { message: `⚠️ ${conflicts.length} conflict(s) detected in candidate \`${candidateId}\` — human review required`, candidateId, conflictCount: conflicts.length }, 'warning');
    }
    await auditSvc.log('RECONCILE_RUN', req.cortexUser.id, req.cortexUser.email, 'candidate', candidateId, { conflictCount: conflicts.length }, cand[0]?.platform_id, 'user', req.ip);

    res.json({ success: true, ...report });
}));

// GET /api/reconcile/report/:candidateId
router.get('/report/:candidateId', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT id, status, conflict_report, resolution_log FROM cortex_candidates WHERE id = $1', [req.params.candidateId]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Candidate not found' });
    res.json({ success: true, candidateId: rows[0].id, status: rows[0].status, report: rows[0].conflict_report, resolutionLog: rows[0].resolution_log });
}));

// POST /api/reconcile/resolve — record conflict resolution
router.post('/resolve', asyncHandler(async (req, res) => {
    const { candidateId, conflictId, strategy, resolvedBy } = req.body;
    if (!candidateId || !conflictId || !strategy) return res.status(400).json({ success: false, error: 'candidateId, conflictId, strategy required' });

    const { rows } = await query('SELECT conflict_report, resolution_log, platform_id FROM cortex_candidates WHERE id = $1', [candidateId]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Candidate not found' });

    const report = rows[0].conflict_report || {};
    const resLog = rows[0].resolution_log || [];

    // Mark conflict as resolved
    if (report.conflicts) {
        for (const c of report.conflicts) {
            if (c.conflictId === conflictId) { c.resolution = strategy; c.resolvedBy = resolvedBy || req.cortexUser.email; c.resolvedAt = new Date().toISOString(); }
        }
    }
    resLog.push({ conflictId, strategy, resolvedBy: resolvedBy || req.cortexUser.email, ts: new Date().toISOString() });

    const allResolved = (report.conflicts || []).every(c => c.resolution !== null);
    const newStatus = allResolved ? 'reconciled' : 'assembling';

    await query('UPDATE cortex_candidates SET conflict_report = $1, resolution_log = $2, status = $3 WHERE id = $4',
        [JSON.stringify(report), JSON.stringify(resLog), newStatus, candidateId]);
    await auditSvc.log('CONFLICT_RESOLVED', req.cortexUser.id, req.cortexUser.email, 'candidate', candidateId, { conflictId, strategy }, rows[0].platform_id, 'user', req.ip);

    res.json({ success: true, allResolved, status: newStatus });
}));

module.exports = router;
