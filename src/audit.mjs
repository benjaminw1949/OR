import { createHash } from 'node:crypto';

export class Audit {
  #events = [];
  #previous = '0'.repeat(64);
  #sequence = 0;

  constructor(events = []) {
    if (!Array.isArray(events) || events.length > 1000) throw new Error('Invalid audit state');
    let previous;
    let sequence;
    for (const { hash, ...event } of events) {
      if (!Number.isSafeInteger(event.sequence) || event.sequence < 1 ||
          (previous !== undefined && (event.previous !== previous || event.sequence !== sequence + 1)) ||
          createHash('sha256').update(JSON.stringify(event)).digest('hex') !== hash) throw new Error('Audit chain verification failed');
      previous = hash;
      sequence = event.sequence;
    }
    this.#events = structuredClone(events);
    if (previous) { this.#previous = previous; this.#sequence = sequence; }
  }

  record(action, outcome, device = null) {
    const event = { sequence: ++this.#sequence, time: new Date().toISOString(), action, outcome, device, previous: this.#previous };
    const hash = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    this.#previous = hash;
    this.#events.push({ ...event, hash });
    if (this.#events.length > 1000) this.#events.shift();
  }

  list() { return structuredClone(this.#events); }
}
