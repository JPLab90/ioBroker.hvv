// 'use strict';

/*
 * Created with @iobroker/create-adapter v3.1.2
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
const utils = require('@iobroker/adapter-core');
const { HVVApiClient } = require('./lib/hvv_api_client');
const cron = require('node-cron');

class Hvv extends utils.Adapter {
	/**
	 * @param {Partial<utils.AdapterOptions>} [options] - Adapter options
	 */
	constructor(options) {
		super({
			...options,
			name: 'hvv',
		});
		this.on('ready', this.onReady.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		// this.on('objectChange', this.onObjectChange.bind(this));
		this.on('message', this.onMessage.bind(this));
		this.on('unload', this.onUnload.bind(this));

		this.stations = []; // cache for stations list, will be loaded on startup
		this.departureJob = null; // reference to the cron job for loading departures, needed to stop it on unload
	}

	async load_departures(api_client) {
		try {
			const stations = [];

			for (const cur_stop of this.config.tableStops || []) {
				const stop = cur_stop.stop;

				if (stop) {
					try {
						const stopObj = JSON.parse(stop);
						stations.push({
							combinedname: stopObj.combinedName,
							id: stopObj.id,
							type: 'STATION',
						});
					} catch (e) {
						this.log.error(`Error parsing stop JSON: ${e}`);
					}
				} else {
					this.log.warn('No stop selected in tableStops configuration');
				}
			}

			// Zeitberechnung mit Offset
			const offsetMinutes = parseInt(this.config.offset_time, 10) || 0;
			const now = new Date();
			const target = new Date(now.getTime() + offsetMinutes * 60000);

			// Datum im Format YYYY-MM-DD
			const dateStr = target.toISOString().slice(0, 10);
			// Uhrzeit im Format HH:mm:ss
			const timeStr = target.toTimeString().slice(0, 8);

			const payload = {
				stations,
				time: { date: dateStr, time: timeStr },
				maxList: this.config.max_list || 10,
				maxTimeOffset: this.config.max_time || 0,
				useRealtime: this.config.use_realtime || true,
			};

			if (stations.length === 0) {
				this.log.error('No valid stations found in configuration, skipping departure load');
				return;
			}

			this.log.debug(`Requesting departures from HVV API with payload: ${JSON.stringify(payload)}`);

			const data = await api_client.post('departureList', payload);

			if (data && data.departures && Array.isArray(data.departures) && data.departures.length > 0) {
				this.log.info(`Got ${data.departures.length} departures from API`);

				// create html table
				let html = '<table class="hvv_list">';

				if (data.departures) {
					data.departures.forEach(departure => {
						const depTime = `${departure.timeOffset} Min`;

						const line = departure.line.name;
						const direction = departure.line.direction;
						const delay = departure.delay ?? 0;
						const delay_unknown = departure.delay === undefined || departure.delay === null;
						const cancelled = departure.cancelled ? true : false;

						html += '<tr class="hvv_list_tr">';

						// line icon
						html += `<td class="hvv_list_td_line"><img src="https://cloud.geofox.de/icon/linename?name=${line}&outlined=true&fileFormat=SVG&height=12&appearance=COLOURED"></td>`;

						html += `<td class="hvv_list_td_direction`;

						if (cancelled) {
							html += '  hvv_direction_cancelled';
						}

						if (!delay_unknown) {
							if (delay === 0) {
								html += '  hvv_direction_no_delay';
							} else {
								html += '  hvv_direction_delay';
							}
						}

						html += `">${direction}</td>`;

						html += `<td class="hvv_list_td_time">${depTime}</td>`;

						// Circle color based on delay and delay_unknown
						let circleClass = 'hvv_delay_unknown';

						if (!delay_unknown) {
							if (delay === 0) {
								circleClass = 'hvv_no_delay';
							} else {
								circleClass = 'hvv_delay';
							}
						}
						const circle = `<div class="${circleClass}"></div>`;

						html += `<td class="hvv_list_td_delay">${circle}</td>`;

						html += '</tr>';
					});
				}
				html += '</table>';

				// Set states
				this.setState('departures_json', { val: JSON.stringify(data.departures), ack: true });
				this.setState('updated', { val: new Date().toISOString(), ack: true });
				this.setState('departures_html', { val: html, ack: true });

				this.log.debug('Departures data has been set to states');
			} else {
				this.log.error('No data received from API');
			}
		} catch (err) {
			this.log.error(`Fehler bei der HVV-Abfrage: ${err}`);
		}
	}

	/**
	 * Is called when databases are connected and adapter received configuration.
	 */
	async onReady() {
		this.api_client = new HVVApiClient(this.config.geofox_username, this.config.geofox_password, this.log);

		this.stations = await this.api_client.load_stations();

		if (this.stations.length > 0) {
			this.log.info(`Loaded ${this.stations.length} stations from API`);
		} else {
			this.log.warn('No stations loaded from API, stopping adapter');
			if (typeof this.terminate === 'function') {
				this.terminate('No stations loaded from API, Adapter wird gestoppt.', 1);
			} else {
				this.stop();
			}
			return;
		}

		// Cron schedule validation
		const schedule = this.config.schedule;
		if (!schedule || !cron.validate(schedule)) {
			this.log.error(`Unknown cron schedule: ${schedule}`);
			// Adapter stoppen
			if (typeof this.terminate === 'function') {
				this.terminate('Invalid cron parameter, adapter will stop.', 1);
			} else {
				this.stop();
			}
			return;
		}

		// Cron Job einrichten
		this.departureJob = cron.schedule(schedule, () => {
			this.load_departures(this.api_client);
		});
		this.log.info(`Cron Job for load_departures set up with schedule: ${schedule}`);
		// Initial load
		this.load_departures(this.api_client);
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 *
	 * @param {() => void} callback - Callback function
	 */
	onUnload(callback) {
		try {
			// Clean up cron job
			if (this.departureJob) {
				this.log.info('Stopping departure cron job');
				this.departureJob.stop();
			}
			callback();
		} catch (error) {
			this.log.error(`Error during unloading: ${error.message}`);
			callback();
		}
	}

	// If you need to react to object changes, uncomment the following block and the corresponding line in the constructor.
	// You also need to subscribe to the objects with `this.subscribeObjects`, similar to `this.subscribeStates`.
	// /**
	//  * Is called if a subscribed object changes
	//  * @param {string} id
	//  * @param {ioBroker.Object | null | undefined} obj
	//  */
	// onObjectChange(id, obj) {
	// 	if (obj) {
	// 		// The object was changed
	// 		this.log.info(`object ${id} changed: ${JSON.stringify(obj)}`);
	// 	} else {
	// 		// The object was deleted
	// 		this.log.info(`object ${id} deleted`);
	// 	}
	// }

	/**
	 * Is called if a subscribed state changes
	 *
	 * @param {string} id - State ID
	 * @param {ioBroker.State | null | undefined} state - State object
	 */
	onStateChange(id, state) {
		if (state) {
			// The state was changed
			this.log.info(`state ${id} changed: ${state.val} (ack = ${state.ack})`);

			if (state.ack === false) {
				// This is a command from the user (e.g., from the UI or other adapter)
				// and should be processed by the adapter
				this.log.info(`User command received for ${id}: ${state.val}`);

				// TODO: Add your control logic here
			}
		} else {
			// The object was deleted or the state value has expired
			this.log.info(`state ${id} deleted`);
		}
	}
	// If you need to accept messages in your adapter, uncomment the following block and the corresponding line in the constructor.
	// /**
	//  * Some message was sent to this instance over message box. Used by email, pushover, text2speech, ...
	//  * Using this method requires "common.messagebox" property to be set to true in io-package.json
	//  * @param {ioBroker.Message} obj
	//  */
	async onMessage(obj) {
		
		this.log.debug(`Received message: ${JSON.stringify(obj)}`);

		if (typeof obj === 'object' && obj.command) {
			if (obj.command === 'searchStation') {
				let results = [];

				if (this.stations && Array.isArray(this.stations)) {
					try {
						// Mapping für vehicleTypes zu Abkürzungen
						const vehicleTypeShort = {
							REGIONALBUS: 'Bus',
							METROBUS: 'Bus',
							NACHTBUS: 'Bus',
							SCHNELLBUS: 'Bus',
							XPRESSBUS: 'Bus',
							AST: 'AST',
							SCHIFF: 'F',
							U_BAHN: 'U',
							S_BAHN: 'S',
							A_BAHN: 'A',
							R_BAHN: 'RB',
							F_BAHN: 'FB',
						};
						results = this.stations.map(s => {
							let types = Array.isArray(s.vehicleTypes)
								? s.vehicleTypes.map(t => vehicleTypeShort[t] || t)
								: [];
							// remove duplicates
							types = [...new Set(types)];
							let typeStr = types.length > 0 ? ` [${types.join(',')}]` : '';
							return {
								value: JSON.stringify({ id: s.id, combinedName: s.combinedName }),
								label: `${s.name}${typeStr}, ${s.city}, ${s.id}`,
							};
						});
					} catch (e) {
						this.log.error(`Error reading stations JSON: ${e}`);
					}
				}

				this.sendTo(obj.from, obj.command, results, obj.callback);
			}
		}
	}
}

if (require.main !== module) {
	// Export the constructor in compact mode
	/**
	 * @param {Partial<utils.AdapterOptions>} [options] - Adapter options
	 */
	module.exports = options => new Hvv(options);
} else {
	// otherwise start the instance directly
	new Hvv();
}
