'use strict';
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const os = require('os');
const { query } = require('../db/pool');
const { generateSnapshotId } = require('../services/id-generator');
const { saveArchive } = require('../services/snapshot-store');
const { scoreSnapshot, classifyRisk } = require('../services/ai-risk');
const auditSvc = require('../services/audit-svc');
const notifier = require('../services/notifier');
const { requireAuth, asyncHandler } = require('../middleware/auth');

const upload = multer({ dest: os.tmpdir(), limits: { fileSize: 500 * 1024 * 1024 } }); // 500MB max

router.use(requireAuth);

// POST /api/snapshots/submit — multipart upload
router.post('/submit', upload.single('archive'), asyncHandler(async (req, res) => {
    const { platformSlug, systemSlug, attribution = 'human', notes, changeSummary, aiModel } = req.body;
    if (!platformSlug || !systemSlug) return res.status(400).json({ success: false, error: 'platformSlug and systemSlug required' });

    const [platRes, sysRes] = await Promise.all([
        query('SELECT * FROM cortex_platforms WHERE slug = $1', [platformSlug]),
        query('SELECT * FROM cortex_systems WHERE slug = $1 AND is_active = true', [systemSlug])
    ]);
    if (!platRes.rows.length) return res.status(404).json({ success: false, error: 'Platform not found' });
    if (!sysRes.rows.length) return res.status(404).json({ success: false, error: 'System not found' });

    const platform = platRes.rows[0];
    const system = sysRes.rows[0];

    // Compute manifest from uploaded file or from JSON body if no file
    let manifest = {};
    let archivePath = null;
    let manifestHash = null;

    if (req.file) {
        const stored = saveArchive(platform.slug, 'temp', req.file.path);
        // Parse manifest from request body if provided
        manifest = req.body.manifest ? JSON.parse(req.body.manifest) : { files: [], note: 'No manifest provided' };
        manifestHash = stored.manifestHash;
    } else if (req.body.manifest) {
        manifest = JSON.parse(req.body.manifest);
        manifestHash = require('crypto').createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
    }

    // AI Risk scoring
    const files = Array.isArray(manifest.files) ? manifest.files : [];
    let riskScore = 0;
    let riskBreakdown = {};
    if (attribution === 'ai' || attribution === 'mixed') {
        const { score, breakdown } = scoreSnapshot(files, {
            historicalConflictRate: system.conflict_count > 0 ? system.conflict_count / Math.max(system.submission_count, 1) : 0
        });
        riskScore = score;
        riskBreakdown = breakdown;
    }

    const snapshotId = await generateSnapshotId();

    // Rename temp archive to final path
    if (req.file) {
        const stored = saveArchive(platform.slug, snapshotId, req.file.path);
        archivePath = stored.archivePath;
        manifestHash = stored.manifestHash;
    }

    const { rows } = await query(`
        INSERT INTO cortex_snapshots (id, platform_id, system_id, submitted_by, archive_path, manifest_hash, manifest, notes, change_summary, attribution, ai_model, risk_score, risk_breakdown)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *
    `, [snapshotId, platform.id, system.id, req.cortexUser.id, archivePath, manifestHash, JSON.stringify(manifest), notes, changeSummary, attribution, aiModel, riskScore, JSON.stringify(riskBreakdown)]);

    // Update system submission count
    await query('UPDATE cortex_systems SET submission_count = submission_count + 1 WHERE id = $1', [system.id]);

    await auditSvc.log('SNAPSHOT_SUBMITTED', req.cortexUser.id, req.cortexUser.email, 'snapshot', snapshotId, { platformSlug, systemSlug, attribution, riskScore }, platform.id, 'user', req.ip);
    await notifier.send(platform.id, 'snapshot_received', { message: `📥 Snapshot \`${snapshotId}\` received from \`${systemSlug}\` on \`${platformSlug}\`${riskScore > 40 ? ` — ⚠️ AI risk score: ${riskScore}` : ''}`, snapshotId, riskScore }, riskScore > 70 ? 'critical' : 'info');

    res.status(201).json({ success: true, snapshot: rows[0], riskLevel: classifyRisk(riskScore) });
}));

// GET /api/snapshots
router.get('/', asyncHandler(async (req, res) => {
    const { platformId, platformSlug, status, attribution, limit = 50, offset = 0 } = req.query;
    let where = ['1=1'];
    const vals = [];
    if (platformId) { vals.push(platformId); where.push(`s.platform_id = $${vals.length}`); }
    if (platformSlug) { vals.push(platformSlug); where.push(`p.slug = $${vals.length}`); }
    if (status) { vals.push(status); where.push(`s.status = $${vals.length}`); }
    if (attribution) { vals.push(attribution); where.push(`s.attribution = $${vals.length}`); }
    vals.push(parseInt(limit), parseInt(offset));
    const { rows } = await query(`
        SELECT s.*, p.slug as platform_slug, sys.slug as system_slug, sys.display_name as system_name
        FROM cortex_snapshots s
        JOIN cortex_platforms p ON s.platform_id = p.id
        JOIN cortex_systems sys ON s.system_id = sys.id
        WHERE ${where.join(' AND ')}
        ORDER BY s.submitted_at DESC
        LIMIT $${vals.length-1} OFFSET $${vals.length}
    `, vals);
    res.json({ success: true, snapshots: rows });
}));

// GET /api/snapshots/:id
router.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await query(`
        SELECT s.*, p.slug as platform_slug, sys.slug as system_slug, sys.display_name as system_name
        FROM cortex_snapshots s
        JOIN cortex_platforms p ON s.platform_id = p.id
        JOIN cortex_systems sys ON s.system_id = sys.id
        WHERE s.id = $1
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Snapshot not found' });
    res.json({ success: true, snapshot: rows[0] });
}));

// POST /api/snapshots/:id/rescore
router.post('/:id/rescore', asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT * FROM cortex_snapshots WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Snapshot not found' });
    const snap = rows[0];
    const files = Array.isArray(snap.manifest?.files) ? snap.manifest.files : [];
    const { score, breakdown } = scoreSnapshot(files, req.body);
    await query('UPDATE cortex_snapshots SET risk_score = $1, risk_breakdown = $2 WHERE id = $3', [score, JSON.stringify(breakdown), req.params.id]);
    res.json({ success: true, riskScore: score, breakdown, riskLevel: classifyRisk(score) });
}));

module.exports = router;
