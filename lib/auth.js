const crypto = require('crypto');

/**
 * Creates the authentication headers required for HVV Geofox API requests.
 *
 * @param {Object} payload - The request payload to be signed.
 * @param {string} username - The Geofox API username.
 * @param {string} password - The Geofox API password.
 * @returns {Object} An object containing the authentication headers.
 */
function createHVVAuthHeaders(payload, username, password) {
	const payloadString = JSON.stringify(payload);
	const hmac = crypto.createHmac('sha1', Buffer.from(password, 'utf8'));
	hmac.update(payloadString, 'utf8');
	const signature = hmac.digest('base64');
	return {
		'geofox-auth-signature': signature,
		'geofox-auth-user': username,
	};
}

module.exports = { createHVVAuthHeaders };
