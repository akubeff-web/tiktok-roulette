'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../site/core.js');

const fresh = (names) => C.setParticipants(C.emptyState(), names);

test('names are cleaned and deduplicated', () => {
  assert.deepStrictEqual(C.cleanNames(['alice', ' Alice ', '', '  bob   x ', 'a'.repeat(50)]), ['alice', 'bob x', 'a'.repeat(32)]);
});

test('elimination knocks out one per spin until a single winner', () => {
  let s = fresh(['a', 'b', 'c', 'd']);
  s.elimination = true;
  let now = 1000;
  for (let i = 0; i < 3; i++) {
    const spin = C.startSpin(s, now);
    assert.strictEqual(spin.items[spin.targetIndex], spin.target);
    assert.throws(() => C.startSpin(s, now + 1), /крутится/);
    now = spin.endsAt;
    s = C.settle(s, now);
    assert.ok(s.participants.find((p) => p.name === spin.target).out);
  }
  assert.strictEqual(C.alive(s).length, 1);
  assert.strictEqual(s.winner, C.alive(s)[0]);
  assert.throws(() => C.startSpin(s, now), /минимум 2/);
});

test('classic spin picks a winner and knocks no one out', () => {
  let s = fresh(['a', 'b', 'c']);
  const spin = C.startSpin(s, 0);
  s = C.settle(s, spin.endsAt);
  assert.strictEqual(s.winner, spin.target);
  assert.ok(s.participants.every((p) => !p.out));
});

test('wire format survives a round trip, before and after the spin ends', () => {
  let s = fresh(['кот', 'пёс', 'ёж', 'лис']);
  s.elimination = true;
  s.participants[0].out = true;
  const spin = C.startSpin(s, 5000);

  const live = C.decode(C.encode(s, 5000), { live: true, now: 90000 });
  assert.strictEqual(live.spin.target, spin.target);
  assert.strictEqual(live.spin.startedAt, 90000 + 300);
  assert.deepStrictEqual(live.participants, s.participants);

  const done = C.settle(s, spin.endsAt);
  const replay = C.decode(C.encode(done));
  assert.strictEqual(replay.spin.target, spin.target);
  assert.deepStrictEqual(replay.spin.items, spin.items);
  assert.deepStrictEqual(replay.participants, done.participants);
});

test('a typical list fits one relay message without compression', () => {
  const s = fresh(Array.from({ length: 150 }, (_, i) => 'user_' + i));
  assert.ok(C.encode(s).length < 3800);
});
