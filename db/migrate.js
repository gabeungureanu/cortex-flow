'use strict';
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { query, initPool } = require('./pool');

async function run() {
    await initPool();

    // Ensure migrations tracking table exists
    await query(`
        CREATE TABLE IF NOT EXISTS cortex_migrations (
            id SERIAL PRIMARY KEY,
            filename VARCHAR(255) UNIQUE NOT NULL,
            applied_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);

    const migrationsDir = path.join(__dirname, 'migrations');
    const files = fs.readdirSync(migrationsDir)
        .filter(f => f.endsWith('.sql'))
        .sort();

    for (const file of files) {
        const { rows } = await query('SELECT 1 FROM cortex_migrations WHERE filename = $1', [file]);
        if (rows.length > 0) {
            console.log(`[migrate] Skipped (already applied): ${file}`);
            continue;
        }
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        try {
            await query(sql);
            await query('INSERT INTO cortex_migrations (filename) VALUES ($1)', [file]);
            console.log(`[migrate] Applied: ${file}`);
        } catch (err) {
            console.error(`[migrate] FAILED: ${file} — ${err.message}`);
            process.exit(1);
        }
    }

    console.log('[migrate] All migrations applied.');
    process.exit(0);
}

run().catch(err => { console.error(err); process.exit(1); });
