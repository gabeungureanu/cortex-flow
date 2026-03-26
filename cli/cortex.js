#!/usr/bin/env node
'use strict';
const { program } = require('commander');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_FILE = path.join(os.homedir(), '.cortex', 'config.json');

function loadConfig() {
    try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); }
    catch { return { apiUrl: 'http://localhost:4200', token: null, platform: null }; }
}

function saveConfig(cfg) {
    const dir = path.dirname(CONFIG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

function apiRequest(cfg, method, endpoint, body = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(cfg.apiUrl + '/api' + endpoint);
        const mod = url.protocol === 'https:' ? https : http;
        const headers = { 'Content-Type': 'application/json' };
        if (cfg.token) headers['Authorization'] = 'Bearer ' + cfg.token;
        if (cfg.platform) headers['X-Cortex-Platform'] = cfg.platform;
        const bodyStr = body ? JSON.stringify(body) : null;
        if (bodyStr) headers['Content-Length'] = Buffer.byteLength(bodyStr);
        const req = mod.request({ hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: url.pathname + url.search, method, headers }, res => {
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve({ success: false, error: data }); } });
        });
        req.on('error', reject);
        if (bodyStr) req.write(bodyStr);
        req.end();
    });
}

function print(obj) { console.log(JSON.stringify(obj, null, 2)); }
function ok(msg) { console.log('\x1b[32m✓\x1b[0m ' + msg); }
function err(msg) { console.error('\x1b[31m✗\x1b[0m ' + msg); process.exit(1); }

// ── login ──────────────────────────────────────────────────────────────────
program.command('login')
    .description('Authenticate with Cortex API')
    .option('--url <url>', 'API URL', 'http://localhost:4200')
    .option('--email <email>', 'Admin email')
    .option('--password <password>', 'Password')
    .action(async (opts) => {
        const cfg = loadConfig();
        cfg.apiUrl = opts.url;
        const r = await apiRequest(cfg, 'POST', '/auth/login', { email: opts.email, password: opts.password }).catch(e => err(e.message));
        if (!r.success) return err(r.error);
        cfg.token = r.token;
        saveConfig(cfg);
        ok(`Logged in as ${r.user.email} (${r.user.role})`);
    });

// ── snapshot submit ────────────────────────────────────────────────────────
program.command('snapshot submit <path>')
    .description('Submit current directory as a snapshot')
    .option('--platform <slug>', 'Platform slug')
    .option('--source <slug>', 'System slug')
    .option('--notes <notes>', 'Notes')
    .option('--attribution <type>', 'human|ai|mixed', 'human')
    .option('--summary <text>', 'Change summary')
    .action(async (dirPath, opts) => {
        const cfg = loadConfig();
        const platform = opts.platform || cfg.platform;
        if (!platform) return err('--platform required or set default platform in config');

        // Build manifest from directory
        const files = [];
        function walkDir(dir) {
            for (const f of fs.readdirSync(dir)) {
                const full = path.join(dir, f);
                if (['.git','node_modules','__pycache__','.DS_Store'].includes(f)) continue;
                const stat = fs.statSync(full);
                if (stat.isDirectory()) walkDir(full);
                else { const crypto = require('crypto'); files.push({ path: path.relative(dirPath, full).replace(/\\/g,'/'), size: stat.size, hash: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') }); }
            }
        }
        if (fs.statSync(dirPath).isDirectory()) walkDir(dirPath);

        const r = await apiRequest(cfg, 'POST', '/snapshots/submit', {
            platformSlug: platform, systemSlug: opts.source || 'gabriel-workstation',
            attribution: opts.attribution, notes: opts.notes, changeSummary: opts.summary,
            manifest: JSON.stringify({ files })
        }).catch(e => err(e.message));
        if (!r.success) return err(r.error);
        ok(`Snapshot created: ${r.snapshot.id} (risk: ${r.snapshot.risk_score})`);
    });

// ── snapshot list ──────────────────────────────────────────────────────────
program.command('snapshot list')
    .option('--platform <id>', 'Platform ID')
    .action(async (opts) => {
        const cfg = loadConfig();
        const r = await apiRequest(cfg, 'GET', '/snapshots' + (opts.platform ? '?platformId=' + opts.platform : '')).catch(e => err(e.message));
        if (!r.success) return err(r.error);
        for (const s of r.snapshots) console.log(`  ${s.id}  [${s.attribution.padEnd(5)}] risk:${String(s.risk_score).padStart(3)}  ${s.status.padEnd(12)}  ${s.system_slug}`);
    });

// ── platform list ──────────────────────────────────────────────────────────
program.command('platform list').action(async () => {
    const cfg = loadConfig();
    const r = await apiRequest(cfg, 'GET', '/platforms').catch(e => err(e.message));
    if (!r.success) return err(r.error);
    for (const p of r.platforms) console.log(`  ${p.slug.padEnd(20)} ${p.display_name.padEnd(30)} slot:${p.live_slot} freeze:${p.deploy_blocked}`);
});

// ── release create ─────────────────────────────────────────────────────────
program.command('release create')
    .option('--platform <id>', 'Platform ID')
    .option('--name <name>', 'Release name (required)')
    .option('--dedication <text>', 'Dedication')
    .action(async (opts) => {
        const cfg = loadConfig();
        if (!opts.name) return err('--name required');
        const r = await apiRequest(cfg, 'POST', '/releases', { platformId: opts.platform, releaseName: opts.name, dedication: opts.dedication }).catch(e => err(e.message));
        if (!r.success) return err(r.error);
        ok(`Release created: ${r.release.id} — "${r.release.release_name}"`);
    });

// ── release deploy ─────────────────────────────────────────────────────────
program.command('release deploy <id>')
    .option('--dedication <text>', 'Dedication')
    .action(async (id, opts) => {
        const cfg = loadConfig();
        if (!id.match(/^[0-9a-f-]{36}$/i)) return err('Invalid release UUID');
        const r = await apiRequest(cfg, 'POST', `/releases/${id}/deploy`, { dedication: opts.dedication }).catch(e => err(e.message));
        if (!r.success) return err(r.error);
        ok(`Deployment initiated: ${r.releaseName}`);
        console.log(`  Monitor: ${r.monitorUrl}`);
    });

// ── release rollback ───────────────────────────────────────────────────────
program.command('release rollback <id>').action(async (id) => {
    const cfg = loadConfig();
    const r = await apiRequest(cfg, 'POST', `/releases/${id}/rollback`).catch(e => err(e.message));
    if (!r.success) return err(r.error);
    ok(`Rolled back to: ${r.restoredRelease}`);
});

// ── feature list ───────────────────────────────────────────────────────────
program.command('feature list').option('--platform <id>', 'Platform ID').action(async (opts) => {
    const cfg = loadConfig();
    const r = await apiRequest(cfg, 'GET', '/features' + (opts.platform ? '?platformId=' + opts.platform : '')).catch(e => err(e.message));
    if (!r.success) return err(r.error);
    for (const f of r.flags) console.log(`  ${f.flag_key.padEnd(30)} ${f.state.padEnd(12)} ${f.description || ''}`);
});

// ── feature toggle ─────────────────────────────────────────────────────────
program.command('feature toggle <id>').option('--scope <scope>', 'disabled|admin-only|all', 'all').action(async (id, opts) => {
    const cfg = loadConfig();
    const r = await apiRequest(cfg, 'POST', `/features/${id}/toggle`, { scope: opts.scope }).catch(e => err(e.message));
    if (!r.success) return err(r.error);
    ok(`Flag ${r.flag.flag_key} → ${r.flag.state}`);
});

// ── audit tail ─────────────────────────────────────────────────────────────
program.command('audit tail').option('--limit <n>', 'Number of entries', '20').action(async (opts) => {
    const cfg = loadConfig();
    const r = await apiRequest(cfg, 'GET', `/audit?limit=${opts.limit}`).catch(e => err(e.message));
    if (!r.success) return err(r.error);
    for (const e of [...r.entries].reverse()) console.log(`  ${new Date(e.occurred_at).toISOString()}  ${e.event_type.padEnd(35)}  ${e.actor_display || e.actor_id || '—'}`);
});

// ── health ─────────────────────────────────────────────────────────────────
program.command('health').action(async () => {
    const cfg = loadConfig();
    const r = await apiRequest(cfg, 'GET', '/../health/ready').catch(e => err(e.message));
    print(r);
});

program.name('cortex').version('1.0.0').parse(process.argv);
