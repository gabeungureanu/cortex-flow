'use strict';
const { query } = require('../db/pool');

/**
 * Check whether a deployment is blocked by the ministry calendar.
 * @param {string} platformId - UUID
 * @param {Date} proposedAt - Default: now
 */
async function isDeploymentBlocked(platformId, proposedAt = new Date()) {
    const ts = proposedAt.toISOString();
    const { rows } = await query(`
        SELECT id, block_name, block_type, notes
        FROM cortex_calendar_blocks
        WHERE blocks_deploy = true
          AND starts_at <= $1::timestamptz
          AND ends_at >= $1::timestamptz
          AND (platform_id = $2 OR platform_id IS NULL)
        LIMIT 1
    `, [ts, platformId]);

    if (rows.length > 0) {
        const block = rows[0];
        return { blocked: true, reason: `Blocked by ministry calendar: ${block.block_name} (${block.block_type})`, blockId: block.id };
    }
    return { blocked: false, reason: null, blockId: null };
}

/**
 * Get all upcoming blocks for a platform (next 90 days).
 */
async function getUpcomingBlocks(platformId) {
    const { rows } = await query(`
        SELECT * FROM cortex_calendar_blocks
        WHERE (platform_id = $1 OR platform_id IS NULL)
          AND ends_at >= NOW()
          AND starts_at <= NOW() + INTERVAL '90 days'
        ORDER BY starts_at ASC
    `, [platformId]);
    return rows;
}

module.exports = { isDeploymentBlocked, getUpcomingBlocks };
