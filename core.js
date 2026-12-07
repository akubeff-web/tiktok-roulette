// Game logic shared by the dashboard, the widget and the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RouletteCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_PARTICIPANTS = 300;
  const MAX_NAME = 32;
  const SPIN_MS = 9000;

  function randomInt(max) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] % max;
  }

  function randomId(len = 16) {
    const abc = 'abcdefghijkmnopqrstuvwxyz23456789';
    let s = '';
    for (let i = 0; i < len; i++) s += abc[randomInt(abc.length)];
    return s;
  }

  function cleanNames(list) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const name = String(raw).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      out.push(name);
      if (out.length >= MAX_PARTICIPANTS) break;
    }
    return out;
  }

  function emptyState() {
    return { title: 'РОЗЫГРЫШ', wheel: 'wheel', elimination: false, participants: [], spin: null, winner: null };
  }

  function setParticipants(state, names) {
    const prev = new Map(state.participants.map((p) => [p.name, p.out]));
    state.participants = cleanNames(names).map((name) => ({ name, out: !!prev.get(name) }));
    state.spin = null;
    state.winner = null;
    return state;
  }

  function alive(state) {
    return state.participants.filter((p) => !p.out).map((p) => p.name);
  }

  function isSpinning(state, now = Date.now()) {
    return !!(state.spin && !state.spin.done && now < state.spin.endsAt);
  }

  function startSpin(state, now = Date.now(), rand = randomInt) {
    const items = alive(state);
    if (items.length < 2) throw new Error('Нужно минимум 2 участника в игре');
    if (isSpinning(state, now)) throw new Error('Рулетка ещё крутится');
    const targetIndex = rand(items.length);
    state.winner = null;
    state.spin = {
      id: randomId(8),
      wheel: state.wheel,
      elimination: state.elimination,
      items,
      targetIndex,
      target: items[targetIndex],
      offset: 0.2 + rand(600) / 1000,
      turns: 6 + rand(3),
      startedAt: now + 300,
      endsAt: now + 300 + SPIN_MS,
      duration: SPIN_MS,
      done: false,
    };
    return state.spin;
  }

  // Applies the result of a finished spin. Returns a new object; the input is not touched.
  function settle(state, now = Date.now()) {
    const spin = state.spin;
    if (!spin || spin.done || now < spin.endsAt) return state;
    const next = { ...state, spin: { ...spin, done: true } };
    if (spin.elimination) {
      next.participants = state.participants.map((p) => (p.name === spin.target ? { ...p, out: true } : p));
      const left = next.participants.filter((p) => !p.out);
      next.winner = left.length === 1 ? left[0].name : null;
    } else {
      next.winner = spin.target;
    }
    return next;
  }

  // Compact wire format: the relay caps a message at ~4 KB.
  function encode(state, now = Date.now()) {
    const out = [];
    state.participants.forEach((p, i) => { if (p.out) out.push(i); });
    const msg = { v: 1, t: state.title, w: state.wheel, e: state.elimination ? 1 : 0, p: state.participants.map((p) => p.name), o: out, win: state.winner };
    const s = state.spin;
    if (s) msg.s = { id: s.id, w: s.wheel, e: s.elimination ? 1 : 0, ti: s.targetIndex, tn: s.target, of: s.offset, tu: s.turns, st: s.startedAt, ago: now - s.startedAt, d: s.duration, dn: s.done ? 1 : 0 };
    return JSON.stringify(msg);
  }

  // `live`: the message just arrived, so its timing is taken relative to now (the two
  // devices' clocks may differ). Otherwise it is a replay and absolute times are kept.
  function decode(text, { live = false, now = Date.now() } = {}) {
    const m = JSON.parse(text);
    if (m.v !== 1 || !Array.isArray(m.p)) throw new Error('bad message');
    const outSet = new Set(m.o || []);
    const state = {
      title: String(m.t || 'РОЗЫГРЫШ'),
      wheel: m.w === 'tape' ? 'tape' : 'wheel',
      elimination: !!m.e,
      participants: m.p.map((name, i) => ({ name: String(name), out: outSet.has(i) })),
      winner: m.win || null,
      spin: null,
    };
    if (m.s) {
      // after an elimination spin the target is already out, but it still was a segment
      const items = state.participants.filter((p) => !p.out || (m.s.dn && m.s.e && p.name === m.s.tn)).map((p) => p.name);
      const startedAt = live ? now - m.s.ago : m.s.st;
      if (items[m.s.ti] !== undefined && (!m.s.tn || items[m.s.ti] === m.s.tn)) {
        state.spin = {
          id: m.s.id, wheel: m.s.w === 'tape' ? 'tape' : 'wheel', elimination: !!m.s.e, items,
          targetIndex: m.s.ti, target: items[m.s.ti], offset: m.s.of, turns: m.s.tu,
          startedAt, endsAt: startedAt + m.s.d, duration: m.s.d, done: !!m.s.dn,
        };
      }
    }
    return state;
  }

  return { MAX_PARTICIPANTS, SPIN_MS, randomId, cleanNames, emptyState, setParticipants, alive, isSpinning, startSpin, settle, encode, decode };
});
