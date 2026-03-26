'use strict';
const express = require('express');
const router = express.Router();
const { healthCheck } = require('../db/pool');

router.get(['/', '/live'], (req, res) => res.json({ status: 'ok', service: 'cortex-flow', timestamp: new Date().toISOString() }));

router.get('/ready', async (req, res) => {
    const db = await healthCheck();
    if (!db.healthy) return res.status(503).json({ status: 'unavailable', db: false });
    res.json({ status: 'ready', db: true, pool: db.pool });
});

module.exports = router;
