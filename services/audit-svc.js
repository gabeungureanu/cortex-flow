'use strict';
const crypto = require('crypto');
const { query } = require('../db/pool');

const SIGNING_KEY = process.env.AUDIT_SIGNING_KEY || 'cortex-audit-signing-key-change-in-production';

function hmac(data) {
    return crypto.createHmac('sha256', SIGNING_KEY).update(data).digest('hex');
}

/**
 * Append an entry to the immutable audit log.
 */
async function log(eventType, actorId, actorDisplay, targetType, targetId, payload = {}, platformId = null, actorType = 'user', ipAddress = null, sessionId = null) {
    try {
        // Get the hash of the last row to build the HMAC chain
        const lastRow = await query('SELECT row_hash FROM cortex_audit_log ORDER BY id DESC LIMIT 1');
        const prevHash = lastRow.rows.length > 0 ? lastRow.rows[0].row_hash : '0000000000000000000000000000000000000000000000000000000000000000';

        const eventJson = JSON.stringify({ eventType, actorId, targetType, targetId, payload, platformId, occurred: new Date().toISOString() });
        const rowHash = hmac(prevHash + eventJson);

        await query(`
            INSERT INTO cortex_audit_log
                (event_type, actor_type, actor_id, actor_display, target_type, target_id, platform_id, payload, ip_address, session_id, prev_hash, row_hash)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [eventType, actorType, actorId, actorDisplay, targetType, targetId, platformId, JSON.stringify(payload), ipAddress, sessionId, prevHash, rowHash]);
    } catch (err) {
        console.error('[Cortex Audit] Failed to write audit log:', err.message);
    }
}

/**
 * Verify the HMAC chain integrity between two row IDs (inclusive).
 */
async function verifyChain(fromId, toId) {
    const rows = await query(
        'SELECT id, prev_hash, row_hash, event_type, actor_id, target_type, target_id, payload, platform_id, occurred_at FROM cortex_audit_log WHERE id BETWEEN $1 AND $2 ORDER BY id ASC',
        [fromId, toId]
    );

    let prevHash = rows.rows[0]?.prev_hash;
    let broken = null;

    for (const row of rows.rows) {
        const eventJson = JSON.stringify({
            eventType: row.event_type, actorId: row.actor_id, targetType: row.target_type,
            targetId: row.target_id, payload: row.payload, platformId: row.platform_id,
            occurred: row.occurred_at
        });
        const expected = hmac(prevHash + eventJson);
        if (expected !== row.row_hash) {
            broken = row.id;
            break;
        }
        prevHash = row.row_hash;
    }

    return { valid: broken === null, brokenAtId: broken, rowsChecked: rows.rows.length };
}

module.exports = { log, verifyChain };
