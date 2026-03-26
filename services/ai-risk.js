'use strict';

// Files that trigger high risk scores when touched by AI
const SECURITY_FILES = [/auth/i, /\.env$/i, /secret/i, /password/i, /credential/i, /token/i, /session/i, /jwt/i, /oauth/i, /payment/i, /stripe/i, /encrypt/i, /\.pem$/i, /\.key$/i, /nginx.*conf/i];
const SCHEMA_FILES = [/\.sql$/i, /migration/i, /schema/i, /seed\.js/i];
const CONFIG_FILES = [/\.env/i, /config\./i, /server\.js$/i, /package\.json$/i, /nginx/i, /systemd/i, /Dockerfile/i, /docker-compose/i];
const TEST_FILES = [/\.test\./i, /\.spec\./i, /tests?\//i, /__tests__/i];

/**
 * Compute AI risk score (0-100) from snapshot manifest.
 * @param {Array} files - Array of { path, size } objects
 * @param {Object} opts - { totalCodebaseFiles, systemSlug, historicalConflictRate }
 * @returns {{ score: number, breakdown: object }}
 */
function scoreSnapshot(files, opts = {}) {
    const { totalCodebaseFiles = 0, historicalConflictRate = 0 } = opts;
    const fileCount = files.length;

    // Security file touches (weight: 30 points max)
    const securityTouched = files.filter(f => SECURITY_FILES.some(r => r.test(f.path)));
    const securityScore = Math.min(30, securityTouched.length * 15);

    // Schema/migration file touches (weight: 25 points max)
    const schemaTouched = files.filter(f => SCHEMA_FILES.some(r => r.test(f.path)));
    const schemaScore = Math.min(25, schemaTouched.length * 12);

    // Config file touches (weight: 15 points max)
    const configTouched = files.filter(f => CONFIG_FILES.some(r => r.test(f.path)));
    const configScore = Math.min(15, configTouched.length * 5);

    // Codebase coverage (weight: 15 points max)
    const coveragePct = totalCodebaseFiles > 0 ? (fileCount / totalCodebaseFiles) : 0;
    const coverageScore = Math.min(15, Math.round(coveragePct * 100));

    // Historical conflict rate (weight: 10 points max)
    const conflictScore = Math.min(10, Math.round(historicalConflictRate * 10));

    // Test coverage delta (weight: 5 points max — deducted if AI removed tests)
    const testFiles = files.filter(f => TEST_FILES.some(r => r.test(f.path)));
    const testScore = testFiles.length === 0 && fileCount > 5 ? 5 : 0;

    const total = Math.min(100, securityScore + schemaScore + configScore + coverageScore + conflictScore + testScore);

    return {
        score: total,
        breakdown: {
            security: securityScore,
            schema: schemaScore,
            config: configScore,
            codebase_coverage: coverageScore,
            conflict_rate: conflictScore,
            test_coverage_delta: testScore,
            security_files: securityTouched.map(f => f.path),
            schema_files: schemaTouched.map(f => f.path),
            config_files: configTouched.map(f => f.path),
        }
    };
}

/**
 * Classify risk level from score.
 */
function classifyRisk(score) {
    if (score >= 70) return 'critical';
    if (score >= 40) return 'high';
    if (score >= 20) return 'medium';
    return 'low';
}

module.exports = { scoreSnapshot, classifyRisk };
