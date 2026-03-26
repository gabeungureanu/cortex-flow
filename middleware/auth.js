'use strict';
const crypto = require('../services/crypto');
const { query } = require('../db/pool');

const JWT_SECRET = process.env.CORTEX_JWT_SECRET || 'cortex-secret-change-in-production';

/**
 * Verify Cortex admin JWT and attach user + platform to req.
 */
async function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
    }
    const token = authHeader.slice(7);
    const payload = crypto.verifyToken(token, JWT_SECRET);
    if (!payload) return res.status(401).json({ success: false, error: 'Invalid or expired token' });

    const { rows } = await query('SELECT * FROM cortex_users WHERE id = $1 AND is_active = true', [payload.userId]);
    if (!rows.length) return res.status(401).json({ success: false, error: 'User not found' });

    req.cortexUser = rows[0];
    req.cortexUser.userId = rows[0].id;

    // Attach platform from header (injected by nginx reverse proxy)
    const platformSlug = req.headers['x-cortex-platform'];
    if (platformSlug) {
        const pr = await query('SELECT * FROM cortex_platforms WHERE slug = $1', [platformSlug]);
        req.platform = pr.rows[0] || null;
    }

    next();
}

/**
 * Require a minimum role level.
 */
function requireRole(minRole) {
    const levels = { operator: 1, admin: 2, superadmin: 3 };
    return (req, res, next) => {
        const userLevel = levels[req.cortexUser?.role] || 0;
        if (userLevel < levels[minRole]) {
            return res.status(403).json({ success: false, error: `Requires ${minRole} role` });
        }
        next();
    };
}

/**
 * Unauthenticated platform scope — for runtime endpoints only.
 */
async function platformOnly(req, res, next) {
    const platformSlug = req.headers['x-cortex-platform'];
    if (!platformSlug) return res.status(400).json({ success: false, error: 'X-Cortex-Platform header required' });
    const { rows } = await query('SELECT * FROM cortex_platforms WHERE slug = $1', [platformSlug]);
    if (!rows.length) return res.status(404).json({ success: false, error: 'Platform not found' });
    req.platform = rows[0];
    next();
}

function asyncHandler(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = { requireAuth, requireRole, platformOnly, asyncHandler };
