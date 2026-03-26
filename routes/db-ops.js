'use strict';
const express = require('express');
const router = express.Router();
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { query } = require('../db/pool');
const auditSvc = require('../services/audit-svc');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth, requireRole('admin'));

const BACKUP_PATH = process.env.BACKUP_STORE_PATH || path.join(__dirname, '..', 'backups');

// GET /api/db-ops/backup/list
router.get('/backup/list', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    const vals = platformId ? [platformId] : [];
    const where = platformId ? 'WHERE platform_id = $1' : '';
    const { rows } = await query(`SELECT * FROM cortex_backups ${where} ORDER BY created_at DESC LIMIT 50`, vals);
    res.json({ success: true, backups: rows });
}));

// POST /api/db-ops/backup
router.post('/backup', asyncHandler(async (req, res) => {
    const { platformId } = req.body;
    const pgDir = path.join(BACKUP_PATH, 'pg');
    if (!fs.existsSync(pgDir)) fs.mkdirSync(pgDir, { recursive: true });

    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const { rows: platRows } = await query('SELECT slug FROM cortex_platforms WHERE id = $1', [platformId]);
    const slug = platRows[0]?.slug || 'all';
    const outFile = path.join(pgDir, `${slug}_${ts}.dump`);

    return new Promise((resolve) => {
        execFile('pg_dump', ['-h', process.env.DB_HOST || 'localhost', '-U', process.env.DB_USER || 'jubilee_api', '-F', 'c', '-f', outFile, process.env.DB_NAME || 'jubileeinspire'],
            { env: { ...process.env, PGPASSWORD: process.env.DB_PASSWORD } },
            async (err) => {
                if (err) {
                    return resolve(res.status(500).json({ success: false, error: 'pg_dump failed: ' + err.message }));
                }
                const stat = fs.statSync(outFile);
                const { rows } = await query(`INSERT INTO cortex_backups (platform_id, backup_type, file_path, file_size_bytes) VALUES ($1,'postgres',$2,$3) RETURNING *`,
                    [platformId, outFile, stat.size]);
                await auditSvc.log('DB_BACKUP_CREATED', req.cortexUser.id, req.cortexUser.email, 'backup', rows[0].id, { filePath: outFile, sizeBytes: stat.size }, platformId, 'user', req.ip);
                resolve(res.json({ success: true, backup: rows[0] }));
            }
        );
    });
}));

module.exports = router;
