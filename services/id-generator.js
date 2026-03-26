'use strict';
const { query } = require('../db/pool');

/**
 * Generate a snapshot ID: CTX-YYYY-MM-DD-NNNNN
 * Uses an atomic DB sequence per day to prevent collisions.
 */
async function generateSnapshotId(date = new Date()) {
    const d = date.toISOString().slice(0, 10); // YYYY-MM-DD
    const result = await query(`
        INSERT INTO cortex_snapshot_daily_seq (seq_date, last_seq)
        VALUES ($1, 1)
        ON CONFLICT (seq_date) DO UPDATE SET last_seq = cortex_snapshot_daily_seq.last_seq + 1
        RETURNING last_seq
    `, [d]);
    const seq = result.rows[0].last_seq;
    return `CTX-${d}-${String(seq).padStart(5, '0')}`;
}

/**
 * Generate a release ID: REL-YYYY-MM-DD-NNN
 */
async function generateReleaseId(date = new Date()) {
    const d = date.toISOString().slice(0, 10);
    const result = await query(`
        INSERT INTO cortex_snapshot_daily_seq (seq_date, last_seq)
        VALUES ($1::date, 1)
        ON CONFLICT (seq_date) DO UPDATE SET last_seq = cortex_snapshot_daily_seq.last_seq + 1
        RETURNING last_seq
    `, [d + '_rel']);
    const seq = result.rows[0].last_seq;
    return `REL-${d}-${String(seq).padStart(3, '0')}`;
}

module.exports = { generateSnapshotId, generateReleaseId };
