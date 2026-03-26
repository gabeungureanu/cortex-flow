'use strict';
const express = require('express');
const router = express.Router();
const { query } = require('../db/pool');
const notifier = require('../services/notifier');
const { requireAuth, requireRole, asyncHandler } = require('../middleware/auth');

router.use(requireAuth);

router.get('/channels', asyncHandler(async (req, res) => {
    const { platformId } = req.query;
    const vals = platformId ? [platformId] : [];
    const where = platformId ? 'WHERE platform_id = $1' : '';
    const { rows } = await query(`SELECT id, platform_id, channel_name, channel_type, severity_filter, enabled, notify_on, created_at FROM cortex_notification_channels ${where} ORDER BY channel_name`, vals);
    res.json({ success: true, channels: rows });
}));

router.post('/channels', requireRole('admin'), asyncHandler(async (req, res) => {
    const { platformId, channelName, channelType, config, severityFilter = 'all', notifyOn } = req.body;
    if (!channelType || !config) return res.status(400).json({ success: false, error: 'channelType and config required' });
    const { rows } = await query(`INSERT INTO cortex_notification_channels (platform_id, channel_name, channel_type, config, severity_filter, notify_on) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, channel_name, channel_type, severity_filter, enabled`,
        [platformId, channelName, channelType, JSON.stringify(config), severityFilter, notifyOn || ['snapshot_received','conflict_detected','uat_deploy_complete','promotion_executed','watchdog_alert','rollback_triggered','feature_flag_changed']]);
    res.status(201).json({ success: true, channel: rows[0] });
}));

router.patch('/channels/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    const { enabled, channelName, severityFilter, notifyOn } = req.body;
    const fields = [], vals = [];
    if (enabled !== undefined) { fields.push(`enabled = $${fields.length+1}`); vals.push(enabled); }
    if (channelName !== undefined) { fields.push(`channel_name = $${fields.length+1}`); vals.push(channelName); }
    if (severityFilter !== undefined) { fields.push(`severity_filter = $${fields.length+1}`); vals.push(severityFilter); }
    if (notifyOn !== undefined) { fields.push(`notify_on = $${fields.length+1}`); vals.push(notifyOn); }
    if (!fields.length) return res.status(400).json({ success: false, error: 'Nothing to update' });
    vals.push(req.params.id);
    const { rows } = await query(`UPDATE cortex_notification_channels SET ${fields.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
    res.json({ success: true, channel: rows[0] });
}));

router.delete('/channels/:id', requireRole('admin'), asyncHandler(async (req, res) => {
    await query('DELETE FROM cortex_notification_channels WHERE id = $1', [req.params.id]);
    res.json({ success: true });
}));

router.post('/test/:channelId', requireRole('admin'), asyncHandler(async (req, res) => {
    const result = await notifier.testChannel(req.params.channelId);
    res.json({ success: true, ...result });
}));

module.exports = router;
