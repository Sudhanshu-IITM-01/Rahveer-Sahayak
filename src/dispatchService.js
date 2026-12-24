const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_LOG_PATH = path.join(__dirname, '..', 'data', 'dispatches.json');

// Simulated nearby trauma hospitals for PoC routing
const SIMULATED_HOSPITALS = [
  {
    name: 'District Government Trauma & Emergency Centre',
    latOffset: 0.012,
    lngOffset: -0.008,
    traumaLevel: 'Level-1 Trauma Center',
    distanceKm: 2.8,
  },
  {
    name: 'Janata Multispeciality & Highway Care Hospital',
    latOffset: -0.009,
    lngOffset: 0.014,
    traumaLevel: 'Emergency & Ortho Unit',
    distanceKm: 3.4,
  },
  {
    name: 'Metro Civil Medical College Emergency Wing',
    latOffset: 0.016,
    lngOffset: 0.011,
    traumaLevel: 'Level-1 Trauma Center',
    distanceKm: 4.1,
  },
];

class MockDispatchService {
  /**
   * @param {object} [options]
   * @param {string} [options.logFilePath] - Local JSON file acting as simulated 112 CAD dispatch DB
   */
  constructor({ logFilePath } = {}) {
    this.logFilePath = logFilePath || DEFAULT_LOG_PATH;
    this._writeQueue = Promise.resolve();
  }

  /**
   * Simulates an asynchronous parallel 112 ERSS + nearest hospital alert.
   *
   * REAL 112 / AMBULANCE API SEAM:
   *   Replace this method's body with an HTTP/webhook integration to:
   *     - State 112 ERSS CAD API (Emergency Response Support System)
   *     - 108 Ambulance Fleet Dispatch API
   *     - Nearest empanelled trauma hospital pre-arrival alert (HL7/FHIR bundle)
   *
   * @param {object} params
   * @param {string} params.callId
   * @param {object} params.location - { lat, lng, label, source }
   * @param {string} [params.priority]
   * @returns {Promise<object>}
   */
  async triggerParallelDispatch({ callId, location, priority = 'INITIAL_TRIAGE_ACTIVE' }) {
    const crashLat = Number((location?.lat ?? 12.9716).toFixed(6));
    const crashLng = Number((location?.lng ?? 77.5946).toFixed(6));

    // Deterministic-yet-realistic ambulance origin & hospital pick based on callId hash
    const hashByte = crypto.createHash('md5').update(callId).digest()[0];
    const hospitalTemplate = SIMULATED_HOSPITALS[hashByte % SIMULATED_HOSPITALS.length];
    const etaMinutes = 5 + (hashByte % 6); // 5 to 10 mins simulated ETA

    const ambulanceLat = Number((crashLat + (hashByte % 2 === 0 ? 0.0085 : -0.0075)).toFixed(6));
    const ambulanceLng = Number((crashLng + (hashByte % 3 === 0 ? -0.0092 : 0.0068)).toFixed(6));

    const record = {
      dispatchId: `ERSS-112-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      callId,
      status: 'AMBULANCE_DISPATCHED',
      priority,
      dispatchedAt: new Date().toISOString(),
      etaMinutes,
      ambulanceUnit: `KA-112-ALS-${100 + (hashByte % 90)}`,
      crashLocation: {
        lat: crashLat,
        lng: crashLng,
        label: location?.label || 'Reported Crash Site',
        source: location?.source || 'simulated',
      },
      ambulanceStartLocation: {
        lat: ambulanceLat,
        lng: ambulanceLng,
      },
      nearestHospital: {
        name: hospitalTemplate.name,
        traumaLevel: hospitalTemplate.traumaLevel,
        distanceKm: hospitalTemplate.distanceKm,
        lat: Number((crashLat + hospitalTemplate.latOffset).toFixed(6)),
        lng: Number((crashLng + hospitalTemplate.lngOffset).toFixed(6)),
        preArrivalNotified: true,
      },
      note: 'SIMULATED DISPATCH: Logged locally as proof-of-concept for 112 ERSS + Hospital Alert.',
    };

    await this._appendRecord(record);
    return record;
  }

  /**
   * Updates priority of an existing dispatch record once triage outcome is known.
   */
  async updateDispatchPriority(callId, priority, triageOutcome) {
    let updated = null;
    this._writeQueue = this._writeQueue.then(async () => {
      const records = await this._readRecordsUnlocked();
      const idx = records.findIndex((r) => r.callId === callId);
      if (idx !== -1) {
        records[idx].priority = priority;
        records[idx].triageOutcome = triageOutcome;
        records[idx].updatedAt = new Date().toISOString();
        updated = records[idx];
        await this._writeRecordsUnlocked(records);
      }
    });
    await this._writeQueue;
    return updated;
  }

  async listDispatches() {
    await this._writeQueue;
    return this._readRecordsUnlocked();
  }

  async _appendRecord(record) {
    this._writeQueue = this._writeQueue.then(async () => {
      const records = await this._readRecordsUnlocked();
      records.push(record);
      await this._writeRecordsUnlocked(records);
    });
    await this._writeQueue;
  }

  async _readRecordsUnlocked() {
    try {
      const raw = await fsp.readFile(this.logFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      if (err.code === 'ENOENT') {
        return [];
      }
      throw err;
    }
  }

  async _writeRecordsUnlocked(records) {
    const dir = path.dirname(this.logFilePath);
    if (!fs.existsSync(dir)) {
      await fsp.mkdir(dir, { recursive: true });
    }
    await fsp.writeFile(this.logFilePath, JSON.stringify(records, null, 2), 'utf8');
  }
}

module.exports = {
  MockDispatchService,
  SIMULATED_HOSPITALS,
};
