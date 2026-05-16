import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { convert, offsetFor, listZones } from '../src/server.js';

test('converts UTC to NY wall-clock (winter, EST -05:00)', () => {
  const r = convert('2024-01-15T12:34:56Z', 'America/New_York');
  assert.equal(r.zone, 'America/New_York');
  assert.equal(r.wallclock, '2024-01-15T07:34:56-05:00');
  assert.equal(r.offset, '-05:00');
});

test('converts UTC to NY wall-clock (summer, EDT -04:00)', () => {
  const r = convert('2024-07-15T12:34:56Z', 'America/New_York');
  assert.equal(r.wallclock, '2024-07-15T08:34:56-04:00');
  assert.equal(r.offset, '-04:00');
});

test('UTC offset is +00:00', () => {
  const r = convert('2024-01-15T12:00:00Z', 'UTC');
  assert.equal(r.offset, '+00:00');
});

test('positive offset zones (Tokyo +09:00)', () => {
  const off = offsetFor(new Date('2024-01-15T00:00:00Z'), 'Asia/Tokyo');
  assert.equal(off, 9 * 60);
});

test('rejects unknown zone', () => {
  assert.throws(() => convert('2024-01-15T00:00:00Z', 'Mars/Curiosity'));
});

test('list returns many zones including UTC', () => {
  const zones = listZones();
  assert.ok(zones.length > 100);
  assert.ok(zones.includes('UTC'));
  assert.ok(zones.includes('America/New_York'));
});
