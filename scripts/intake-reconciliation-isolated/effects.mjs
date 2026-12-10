import { randomUUID } from 'node:crypto';

export class IntakeEffects {
  constructor(db) {
    this.db = db;
  }

  async withOccurrence(identity, work) {
    // The advisory lock serializes the Airtable re-read and write decisions.
    // Effect receipts are committed through the pool separately, so they survive
    // the loss of the session that holds this lock.
    const connection = await this.db.connect();
    try {
      await connection.query('BEGIN');
      const { rows: [lock] } = await connection.query(
        'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 9140)) AS acquired',
        [JSON.stringify(identity)]);
      return lock.acquired ? await work() : { action: 'hold', reason: 'airtable_occurrence_busy' };
    } finally {
      try {
        await connection.query('ROLLBACK');
        connection.release();
      } catch (error) {
        connection.release(error);
        throw error;
      }
    }
  }

  async recordingInFlight(identity) {
    const { rowCount } = await this.db.query(
      `SELECT 1 FROM zoom_intake_effects WHERE identity = $1 AND status = 'in_flight'
       AND scope IN ('classify','transcript_document','airtable_final') LIMIT 1`,
      [JSON.stringify(identity)]);
    return rowCount === 1;
  }

  async completedExclusion(identity) {
    const { rowCount } = await this.db.query(
      `SELECT 1 FROM zoom_intake_effects WHERE scope = 'classify' AND identity = $1
       AND status = 'complete' AND (result -> 'applied' -> 'isSalesCall') = 'false'::jsonb`,
      [JSON.stringify(identity)]);
    return rowCount === 1;
  }

  async pendingState(identity) {
    const { rows: [row] } = await this.db.query(
      `SELECT status FROM zoom_intake_effects WHERE scope = 'airtable_pending' AND identity = $1`,
      [JSON.stringify(identity)]);
    return row?.status;
  }

  async finalInFlight(identity) {
    const { rowCount } = await this.db.query(
      `SELECT 1 FROM zoom_intake_effects WHERE scope = 'airtable_final' AND status = 'in_flight'
       AND (identity -> 0) = ($1::jsonb -> 0) AND (identity -> 1) = ($1::jsonb -> 1) LIMIT 1`,
      [JSON.stringify(identity)]);
    return rowCount > 0;
  }

  async reserve(scope, identity, version) {
    const key = JSON.stringify(identity);
    const owner = randomUUID();
    const { rows } = await this.db.query(
      `INSERT INTO zoom_intake_effects (scope, identity, input_version, owner, status)
       VALUES ($1, $2, $3, $4, 'in_flight') ON CONFLICT DO NOTHING RETURNING owner`,
      [scope, key, version, owner]);
    if (rows.length) return { state: 'owner', owner };
    const { rows: [prior] } = await this.db.query(
      `SELECT status, input_version, result FROM zoom_intake_effects WHERE scope = $1 AND identity = $2`,
      [scope, key]);
    if (!prior) return { state: 'retry_preflight' };
    if (prior.input_version !== version) return { state: 'input_conflict' };
    return { state: prior.status, result: prior.result };
  }

  async complete(scope, identity, owner, result) {
    if (!result || typeof result !== 'object') throw new TypeError('A work receipt is required');
    const { rowCount } = await this.db.query(
      `UPDATE zoom_intake_effects
       SET status = 'complete', result = $4, updated_at = now()
       WHERE scope = $1 AND identity = $2 AND owner = $3
       AND (status = 'in_flight' OR result = $4::jsonb)`,
      [scope, JSON.stringify(identity), owner, JSON.stringify(result)]);
    return rowCount === 1;
  }

  // Operators may settle an in-flight external write after reading back an
  // exact provider receipt. The caller must have independently verified it.
  async recoverConfirmed(scope, identity, version, result) {
    const sameSource = scope === 'manager_no_show'
      ? result?.bookingId === identity[0]
      : JSON.stringify(result?.source) === JSON.stringify(identity);
    if (!result?.id || !sameSource) throw new TypeError('An exact provider receipt is required');
    const { rows: [row] } = await this.db.query(
      `SELECT owner FROM zoom_intake_effects WHERE scope = $1 AND identity = $2 AND input_version = $3`,
      [scope, JSON.stringify(identity), version]);
    return row ? this.complete(scope, identity, row.owner, result) : false;
  }

  // Use only for a failure proven to have occurred before the external call.
  // A timeout, bad response, or missing receipt is not such proof.
  async releaseUndispatched(scope, identity, owner) {
    const { rowCount } = await this.db.query(
      `DELETE FROM zoom_intake_effects
       WHERE scope = $1 AND identity = $2 AND owner = $3 AND status = 'in_flight'`,
      [scope, JSON.stringify(identity), owner]);
    return rowCount === 1;
  }

  async run(scope, identity, version, perform) {
    const reservation = await this.reserve(scope, identity, version);
    if (reservation.state !== 'owner') return reservation;
    // Once dispatched, only a confirmed effect receipt may settle this claim.
    const result = await perform();
    if (!await this.complete(scope, identity, reservation.owner, result)) {
      throw new Error('Lost recording effect ownership');
    }
    return { state: 'complete', result };
  }
}
