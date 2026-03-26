'use strict';
const https = require('https');
const { query } = require('../db/pool');

/**
 * Send a notification to all active channels for a platform and event.
 */
async function send(platformId, eventType, payload = {}, severity = 'info') {
    try {
        const { rows } = await query(
            `SELECT * FROM cortex_notification_channels WHERE (platform_id = $1 OR platform_id IS NULL) AND enabled = true`,
            [platformId]
        );
        for (const channel of rows) {
            if (!channel.notify_on.includes(eventType)) continue;
            if (channel.severity_filter === 'critical-only' && severity !== 'critical') continue;
            if (channel.severity_filter === 'warning-and-above' && severity === 'info') continue;

            try {
                if (channel.channel_type === 'slack') await sendSlack(channel.config, eventType, payload);
                else if (channel.channel_type === 'email') await sendEmail(channel.config, eventType, payload);
            } catch (err) {
                console.error(`[Cortex Notify] Channel ${channel.id} failed:`, err.message);
            }
        }
    } catch (err) {
        console.error('[Cortex Notify] Failed to dispatch notifications:', err.message);
    }
}

async function sendSlack(config, eventType, payload) {
    const webhookUrl = config.webhook_url;
    if (!webhookUrl) return;

    const emoji = { promotion_executed: ':rocket:', rollback_triggered: ':warning:', watchdog_alert: ':rotating_light:', snapshot_received: ':inbox_tray:', uat_deploy_complete: ':white_check_mark:' }[eventType] || ':bell:';
    const text = `${emoji} *Cortex Flow* | \`${eventType}\`\n${payload.message || JSON.stringify(payload, null, 2).slice(0, 500)}`;

    const body = JSON.stringify({ text });
    const url = new URL(webhookUrl);

    return new Promise((resolve, reject) => {
        const req = https.request({ hostname: url.hostname, path: url.pathname + url.search, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
            res.on('data', () => {});
            res.on('end', resolve);
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

async function sendEmail(config, eventType, payload) {
    // Placeholder — integrate with SES SMTP in production
    console.log(`[Cortex Notify] Email to ${config.to_address}: ${eventType} — ${payload.message || ''}`);
}

/**
 * Send a test ping to a specific channel.
 */
async function testChannel(channelId) {
    const { rows } = await query('SELECT * FROM cortex_notification_channels WHERE id = $1', [channelId]);
    if (!rows.length) throw new Error('Channel not found');
    const ch = rows[0];
    if (ch.channel_type === 'slack') await sendSlack(ch.config, 'test', { message: 'Cortex Flow notification test — channel is working.' });
    return { sent: true, type: ch.channel_type };
}

module.exports = { send, testChannel };
