'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = process.env.SNAPSHOT_STORE_PATH || path.join(__dirname, '..', 'snapshots');

function ensureDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function platformDir(platformSlug) {
    return path.join(BASE, platformSlug.replace(/[^a-z0-9-]/gi, '_'));
}

/**
 * Save an uploaded snapshot archive.
 * @param {string} platformSlug
 * @param {string} snapshotId - CTX-...
 * @param {Buffer|string} fileOrPath - Buffer content or existing file path
 * @returns {{ archivePath: string, manifestHash: string }}
 */
function saveArchive(platformSlug, snapshotId, fileOrPath) {
    const dir = platformDir(platformSlug);
    ensureDir(dir);
    const archivePath = path.join(dir, `${snapshotId}.tar.gz`);

    if (typeof fileOrPath === 'string') {
        // Already on disk (multer temp path) — move it
        fs.renameSync(fileOrPath, archivePath);
    } else {
        fs.writeFileSync(archivePath, fileOrPath);
    }

    const content = fs.readFileSync(archivePath);
    const manifestHash = crypto.createHash('sha256').update(content).digest('hex');
    return { archivePath, manifestHash };
}

/**
 * Check if an archive exists.
 */
function archiveExists(platformSlug, snapshotId) {
    return fs.existsSync(path.join(platformDir(platformSlug), `${snapshotId}.tar.gz`));
}

/**
 * Get archive file path.
 */
function getArchivePath(platformSlug, snapshotId) {
    return path.join(platformDir(platformSlug), `${snapshotId}.tar.gz`);
}

module.exports = { saveArchive, archiveExists, getArchivePath };
