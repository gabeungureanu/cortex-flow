/**
 * Jubilee SSO - Cryptographic Services
 * PBKDF2 password hashing and HMAC-SHA256 token generation
 */

const crypto = require('crypto');

// PBKDF2 Configuration
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_KEY_LENGTH = 64;
const PBKDF2_DIGEST = 'sha512';
const SALT_LENGTH = 32;

// Token Configuration
const ACCESS_TOKEN_EXPIRY = 60 * 60 * 1000; // 1 hour
const REFRESH_TOKEN_EXPIRY = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Hash a password using PBKDF2
 * @param {string} password - Plain text password
 * @returns {Promise<string>} - Format: salt:hash (both hex encoded)
 */
async function hashPassword(password) {
    return new Promise((resolve, reject) => {
        const salt = crypto.randomBytes(SALT_LENGTH);

        crypto.pbkdf2(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LENGTH, PBKDF2_DIGEST, (err, derivedKey) => {
            if (err) reject(err);
            resolve(`${salt.toString('hex')}:${derivedKey.toString('hex')}`);
        });
    });
}

/**
 * Verify a password against a hash
 * @param {string} password - Plain text password
 * @param {string} storedHash - Format: salt:hash
 * @returns {Promise<boolean>}
 */
async function verifyPassword(password, storedHash) {
    return new Promise((resolve, reject) => {
        const [saltHex, hashHex] = storedHash.split(':');
        if (!saltHex || !hashHex) {
            return resolve(false);
        }

        const salt = Buffer.from(saltHex, 'hex');

        crypto.pbkdf2(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LENGTH, PBKDF2_DIGEST, (err, derivedKey) => {
            if (err) reject(err);
            resolve(derivedKey.toString('hex') === hashHex);
        });
    });
}

/**
 * Generate a secure random verification code
 * @param {number} length - Length of the code (default 6)
 * @returns {string} - Numeric code
 */
function generateVerificationCode(length = 6) {
    const digits = '0123456789';
    let code = '';
    const randomBytes = crypto.randomBytes(length);
    for (let i = 0; i < length; i++) {
        code += digits[randomBytes[i] % 10];
    }
    return code;
}

/**
 * Generate a secure random token
 * @param {number} bytes - Number of random bytes (default 32)
 * @returns {string} - Hex encoded token
 */
function generateRandomToken(bytes = 32) {
    return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Generate an access token with HMAC signature
 * @param {object} payload - Token payload (userId, email, etc.)
 * @param {string} secret - JWT secret
 * @returns {object} - { token, hash, expiresAt }
 */
function generateAccessToken(payload, secret) {
    const expiresAt = new Date(Date.now() + ACCESS_TOKEN_EXPIRY);
    const tokenData = {
        ...payload,
        type: 'access',
        exp: expiresAt.getTime(),
        iat: Date.now(),
        jti: generateRandomToken(16)
    };

    const tokenJson = JSON.stringify(tokenData);
    const tokenBase64 = Buffer.from(tokenJson).toString('base64url');
    const signature = crypto.createHmac('sha256', secret).update(tokenBase64).digest('base64url');
    const token = `${tokenBase64}.${signature}`;
    const hash = crypto.createHash('sha256').update(token).digest('hex');

    return { token, hash, expiresAt };
}

/**
 * Generate a refresh token with HMAC signature
 * @param {object} payload - Token payload (userId)
 * @param {string} secret - JWT secret
 * @returns {object} - { token, hash, expiresAt }
 */
function generateRefreshToken(payload, secret) {
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY);
    const tokenData = {
        ...payload,
        type: 'refresh',
        exp: expiresAt.getTime(),
        iat: Date.now(),
        jti: generateRandomToken(16)
    };

    const tokenJson = JSON.stringify(tokenData);
    const tokenBase64 = Buffer.from(tokenJson).toString('base64url');
    const signature = crypto.createHmac('sha256', secret).update(tokenBase64).digest('base64url');
    const token = `${tokenBase64}.${signature}`;
    const hash = crypto.createHash('sha256').update(token).digest('hex');

    return { token, hash, expiresAt };
}

/**
 * Verify and decode a token
 * @param {string} token - The token to verify
 * @param {string} secret - JWT secret
 * @returns {object|null} - Decoded payload or null if invalid
 */
function verifyToken(token, secret) {
    try {
        const [payloadBase64, signature] = token.split('.');
        if (!payloadBase64 || !signature) return null;

        // Verify signature
        const expectedSignature = crypto.createHmac('sha256', secret).update(payloadBase64).digest('base64url');
        if (signature !== expectedSignature) return null;

        // Decode payload
        const payload = JSON.parse(Buffer.from(payloadBase64, 'base64url').toString());

        // Check expiration
        if (payload.exp && payload.exp < Date.now()) return null;

        return payload;
    } catch (err) {
        return null;
    }
}

/**
 * Hash a token for storage
 * @param {string} token - Token to hash
 * @returns {string} - SHA-256 hash
 */
function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Generate a device ID from request info
 * @param {string} userAgent - User agent string
 * @param {string} ip - IP address (optional)
 * @returns {string} - Device ID hash
 */
function generateDeviceId(userAgent, ip = '') {
    const data = `${userAgent}|${ip}`;
    return crypto.createHash('sha256').update(data).digest('hex').substring(0, 32);
}

/**
 * Generate a trust token for device
 * @returns {string} - Random trust token
 */
function generateTrustToken() {
    return generateRandomToken(64);
}

module.exports = {
    hashPassword,
    verifyPassword,
    generateVerificationCode,
    generateRandomToken,
    generateAccessToken,
    generateRefreshToken,
    verifyToken,
    hashToken,
    generateDeviceId,
    generateTrustToken,
    ACCESS_TOKEN_EXPIRY,
    REFRESH_TOKEN_EXPIRY
};
