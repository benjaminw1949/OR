import { createHash } from 'node:crypto';

export class Audit {
  #events = [];
  #previous = '0'.repeat(64);
  #sequence = 0;

  record(action, outcome, device = null) {
    const event = { sequence: ++this.#sequence, time: new Date().toISOString(), action, outcome, device, previous: this.#previous };
    const hash = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    this.#previous = hash;
    this.#events.push({ ...event, hash });
    if (this.#events.length > 1000) this.#events.shift();
  }

  list() { return structuredClone(this.#events); }
}
