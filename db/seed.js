'use strict';
require('dotenv').config();
const { query, initPool } = require('./pool');
const crypto = require('../services/crypto');

async function seed() {
    await initPool();

    // Default super-admin user
    const hash = await crypto.hashPassword('CortexAdmin2026!');
    await query(`
        INSERT INTO cortex_users (email, password_hash, display_name, role)
        VALUES ($1, $2, 'Gabriel', 'superadmin')
        ON CONFLICT (email) DO NOTHING
    `, ['gabe.ungureanu@outlook.com', hash]);
    console.log('[seed] Admin user: gabe.ungureanu@outlook.com / CortexAdmin2026!');

    // Register default systems
    const systems = [
        { slug: 'gabriel-workstation', displayName: "Gabriel's Workstation", trustLevel: 'admin', allowedActions: ['submit','reconcile','promote','rollback'], deploymentRole: 'primary', authMethod: 'ssh-key' },
        { slug: 'offshore-team', displayName: 'Offshore Team', trustLevel: 'contributor', allowedActions: ['submit'], deploymentRole: 'none', authMethod: 'api-token' },
        { slug: 'ai-workspace', displayName: 'AI Workspace', trustLevel: 'audit-required', allowedActions: ['submit'], deploymentRole: 'none', authMethod: 'service-account' },
        { slug: 'uat-server', displayName: 'UAT Server', trustLevel: 'deploy-target', allowedActions: ['receive-deploy'], deploymentRole: 'uat', authMethod: 'ssh-key' },
        { slug: 'production-server', displayName: 'Production Server', trustLevel: 'deploy-target', allowedActions: ['receive-promote'], deploymentRole: 'production', authMethod: 'ssh-key' },
    ];
    for (const s of systems) {
        await query(`INSERT INTO cortex_systems (slug, display_name, trust_level, allowed_actions, deployment_role, auth_method) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (slug) DO NOTHING`,
            [s.slug, s.displayName, s.trustLevel, s.allowedActions, s.deploymentRole, s.authMethod]);
        console.log(`[seed] System: ${s.slug}`);
    }

    // Register governed platforms
    const platforms = [
        { slug: 'jubilee-inspire', displayName: 'JubileeInspire.com', baseUrl: 'https://jubileeinspire.com', serviceName: 'jubileeinspire' },
        { slug: 'bornagain-dna', displayName: 'BornAgainDNA.com', baseUrl: 'https://bornagaindna.com', serviceName: 'bornagaindna' },
        { slug: 'fivefold-test', displayName: 'FiveFoldTest.com', baseUrl: 'https://fivefoldtest.com', serviceName: 'fivefoldtest' },
        { slug: 'jubilee-verse', displayName: 'JubileeVerse.com', baseUrl: 'https://jubileeverse.com', serviceName: 'jubileeverse' },
    ];
    for (const p of platforms) {
        await query(`INSERT INTO cortex_platforms (slug, display_name, base_url, service_name) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO NOTHING`,
            [p.slug, p.displayName, p.baseUrl, p.serviceName]);
        console.log(`[seed] Platform: ${p.slug}`);
    }

    console.log('\n[seed] Complete. Login at http://localhost:4200/cortex/');
    process.exit(0);
}

seed().catch(err => { console.error(err); process.exit(1); });
