'use strict';
const express = require('express');
const router = express.Router();
const crypto = require('../services/crypto');
const auditSvc = require('../services/audit-svc');
const { query } = require('../db/pool');
const { asyncHandler, requireAuth } = require('../middleware/auth');

const JWT_SECRET = process.env.CORTEX_JWT_SECRET || 'cortex-secret-change-in-production';

// POST /api/auth/login
router.post('/login', asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ success: false, error: 'Email and password required' });

    const { rows } = await query('SELECT * FROM cortex_users WHERE LOWER(email) = LOWER($1) AND is_active = true', [email]);
    if (!rows.length) return res.status(401).json({ success: false, error: 'Invalid credentials' });

    const user = rows[0];
    const valid = await crypto.verifyPassword(password, user.password_hash);
    if (!valid) return res.status(401).json({ success: false, error: 'Invalid credentials' });

    const { token, hash, expiresAt } = crypto.generateAccessToken({ userId: user.id, email: user.email, role: user.role }, JWT_SECRET);
    await query('UPDATE cortex_users SET token_hash = $1, last_login_at = NOW() WHERE id = $2', [hash, user.id]);
    await auditSvc.log('USER_LOGIN', user.id, user.email, 'user', user.id, { email }, null, 'user', req.ip);

    res.json({ success: true, token, expiresAt, user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } });
}));

// POST /api/auth/logout
router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
    await query('UPDATE cortex_users SET token_hash = NULL WHERE id = $1', [req.cortexUser.id]);
    await auditSvc.log('USER_LOGOUT', req.cortexUser.id, req.cortexUser.email, 'user', req.cortexUser.id, {}, null, 'user', req.ip);
    res.json({ success: true });
}));

// GET /api/auth/me
router.get('/me', requireAuth, asyncHandler(async (req, res) => {
    const u = req.cortexUser;
    res.json({ success: true, user: { id: u.id, email: u.email, displayName: u.display_name, role: u.role, allowedPlatforms: u.allowed_platforms } });
}));

module.exports = router;
