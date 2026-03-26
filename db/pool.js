'use strict';
const { Pool } = require('pg');

const config = {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME || 'jubileeinspire',
    user: process.env.DB_USER || 'jubilee_api',
    password: process.env.DB_PASSWORD || 'JubileeAPI2026Secure',
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
};

let pool = null;
let isConnected = false;

async function initPool() {
    if (pool && isConnected) return pool;
    pool = new Pool(config);
    pool.on('error', (err) => {
        console.error('[Cortex DB] Pool error:', err.message);
        isConnected = false;
    });
    try {
        const client = await pool.connect();
        await client.query('SELECT NOW()');
        client.release();
        isConnected = true;
        console.log('[Cortex DB] Connected');
    } catch (err) {
        console.error('[Cortex DB] Connection failed:', err.message);
        throw err;
    }
    return pool;
}

async function query(text, params) {
    if (!pool) await initPool();
    return pool.query(text, params);
}

async function getClient() {
    if (!pool) await initPool();
    return pool.connect();
}

async function healthCheck() {
    try {
        const res = await query('SELECT 1 AS ok');
        return { healthy: res.rows[0].ok === 1, pool: pool.totalCount };
    } catch {
        return { healthy: false };
    }
}

module.exports = { initPool, query, getClient, healthCheck };
