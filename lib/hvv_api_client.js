const axios = require('axios');
const crypto = require('crypto');

/**
 * HVV Geofox API Client
 */
class HVVApiClient {
	/**
	 * @param {string} username - Geofox API username
	 * @param {string} password - Geofox API password
	 * @param {object} logger - Logger instance
	 */
	constructor(username, password, logger) {
		if (!username || typeof username !== 'string') {
			throw new Error('HVVApiClient: username is required and must be a string');
		}
		if (!password || typeof password !== 'string') {
			throw new Error('HVVApiClient: password is required and must be a string');
		}
		if (!logger || typeof logger !== 'object' || typeof logger.info !== 'function') {
			throw new Error('HVVApiClient: logger is required and must have an info method');
		}
		this.username = username;
		this.password = password;
		this.baseUrl = 'https://gti.geofox.de/gti/public/';
		this.version = 63;
		this.language = 'de';
		this.log = logger;
	}

	/**
	 * Generate authentication headers for HVV Geofox API
	 *
	 * @param {object} payload - Request payload
	 * @returns {object} - Auth headers
	 */
	create_auth_header(payload) {
		if (!this.password || !this.username) {
			throw new Error('HVVApiClient: Missing credentials for auth header');
		}
		const payloadString = JSON.stringify(payload);
		let hmac;
		try {
			hmac = crypto.createHmac('sha1', Buffer.from(this.password, 'utf8'));
		} catch (err) {
			throw new Error(`HVVApiClient: Failed to create HMAC: ${err.message}`);
		}
		hmac.update(payloadString, 'utf8');
		const signature = hmac.digest('base64');
		return {
			'geofox-auth-signature': signature,
			'geofox-auth-user': this.username,
		};
	}

	/**
	 * Send a POST request to the Geofox API
	 *
	 * @param {string} endpoint - API endpoint (e.g. 'listStations')
	 * @param {object} payload - Request payload
	 * @returns {Promise<object>} - API response
	 */
	async post(endpoint, payload) {
		const url = this.baseUrl + endpoint;

		payload.version = this.version;
		payload.language = this.language;

		let headers;
		try {
			headers = {
				'Content-Type': 'application/json',
				...this.create_auth_header(payload),
			};
		} catch (err) {
			throw new Error(`HVVApiClient: Auth header error: ${err.message}`);
		}

		this.log.debug(`Sending POST request to ${url} with payload: ${JSON.stringify(payload)}`);

		try {
			const response = await axios.post(url, payload, { headers });
			return response.data;
		} catch (err) {
			if (err.response) {
				throw new Error(
					`HVVApiClient: API error ${err.response.status} - ${err.response.statusText}: ${JSON.stringify(err.response.data)}`,
				);
			} else if (err.request) {
				throw new Error('HVVApiClient: No response received from API');
			} else {
				throw new Error(`HVVApiClient: Request error: ${err.message}`);
			}
		}
	}

	/**
	 * Fetch all stations and return as JSON
	 *
	 * @returns {Promise<any[]>} - Stations list
	 */
	async load_stations() {
		try {
			const payload = { filterEquivalent: true };
			const data = await this.post('listStations', payload);

			if (!Array.isArray(data.stations)) {
				return [];
			}

			let filtered = data.stations.map(s => ({
				combinedName: s.combinedName,
				id: s.id,
				city: s.city,
				name: s.name,
				vehicleTypes: s.vehicleTypes,
			}));

			filtered.sort((a, b) => a.name.localeCompare(b.name));

			return filtered;
		} catch (err) {
			throw new Error(`HVVApiClient: Failed to load stations: ${err.message}`);
		}
	}
}

module.exports = { HVVApiClient };
