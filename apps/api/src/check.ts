import { istDate, validateBoundary, type MultiPoly, type Op } from '@kshetra/core';
import type { SeatGeo } from './geo.ts';

const str = (x: unknown, max = 80): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
const int = (x: unknown, lo: number, hi: number): x is number => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;
const only = (o: object, keys: string[]) => Object.keys(o).find(k => !keys.includes(k));
const DAY = /^\d{4}-\d{2}-\d{2}$/, MODE = ['walk', 'auto', 'car'], STATUS = ['pending', 'active', 'done'];
const KEYS: Record<Op['type'], string[]> = {
  'assignment.create': ['id', 'date', 'member', 'booth', 'streets', 'mode', 'status', 'note', 'by', 'at', 'statusAt', 'statusOp'], 'assignment.status': ['id', 'status'],
  'track.add': ['id', 'date', 'member', 'mode', 'start', 'fixes'], 'visit.add': ['id', 'house', 'street', 'booth', 'member', 'at', 'outcome'],
  'boundary.save': ['layer', 'unit', 'name', 'g', 'issues'], 'boundary.publish': ['layer', 'unit', 'name', 'draft'], 'member.area': ['member', 'mandal', 'village', 'name'],
};

/** Shape and consistency checks on data from devices. Unknown fields are refused, so nobody can attach a voter's preference to a visit. */
export function checkOp(op: Op, { net, B, houses }: SeatGeo, now: number): string | null {
  if (!op || typeof op !== 'object' || !str(op.id) || !str(op.device) || !str(op.actor) || !Number.isSafeInteger(op.at) || !op.data || typeof op.data !== 'object') return 'malformed change';
  if (!Object.hasOwn(KEYS, op.type)) return 'unknown kind of change';
  const extra = only(op.data, KEYS[op.type]) ?? only(op, ['id', 'device', 'actor', 'at', 'type', 'data']); if (extra) return `field ${extra.slice(0, 40)} is not accepted`;
  const past = (t: unknown) => Number.isSafeInteger(t) && (t as number) > 1.6e12 && (t as number) <= now + 6e5, street = (e: unknown) => int(e, 0, net.n - 1), booth = (b: unknown) => int(b, 0, B.booths.length - 1);
  if (!past(op.at)) return 'the device clock is wrong';
  switch (op.type) {
    case 'assignment.create': { const d = op.data; if (!str(d.id) || !DAY.test(d.date) || !str(d.member) || !booth(d.booth) || !Array.isArray(d.streets) || !d.streets.length || d.streets.length > 2000 || !d.streets.every(street) || !MODE.includes(d.mode) || d.status !== 'pending' || typeof d.note !== 'string' || d.note.length > 500 || !past(d.at) || !past(d.statusAt)) return 'incomplete assignment'; return d.streets.every(e => net.booth[e] === d.booth) ? null : 'a street lies outside the booth'; }
    case 'assignment.status': return str(op.data.id) && STATUS.includes(op.data.status) ? null : 'incomplete status change';
    case 'track.add': {
      const d = op.data, [w, s, e, n] = B.ac.bbox, pad = 0.5;
      if (!str(d.id) || !MODE.includes(d.mode) || !past(d.start) || d.date !== istDate(d.start) || !Array.isArray(d.fixes) || d.fixes.length < 2 || d.fixes.length > 20000) return 'incomplete track';
      for (let i = 0; i < d.fixes.length; i++) { const f = d.fixes[i]; if (!Array.isArray(f) || f.length !== 4 || !f.every(Number.isFinite) || f[0] < w - pad || f[0] > e + pad || f[1] < s - pad || f[1] > n + pad || f[2] < 0 || f[2] > 86400 || f[3] < 0 || (i > 0 && f[2] < d.fixes[i - 1][2])) return `GPS point ${i + 1} is not usable`; }
      return null;
    }
    case 'visit.add': { const d = op.data; if (!str(d.id) || !street(d.street) || !booth(d.booth) || !past(d.at) || !['met', 'locked', 'revisit'].includes(d.outcome)) return 'incomplete visit'; const m = /^(\d+):(\d+)$/.exec(String(d.house)); return m && +m[1] === d.street && +m[2] < houses[d.street] && net.booth[d.street] === d.booth ? null : 'the house, street and booth do not match'; }
    case 'boundary.save': {
      const d = op.data; if (!['ac', 'mandal', 'village', 'ward', 'booth', 'custom'].includes(d.layer) || !int(d.unit, 0, 1e9) || !str(d.name, 120) || !int(d.issues, 0, 1e6) || !Array.isArray(d.g)) return 'incomplete boundary';
      try { if (d.g.flat(2).length > 60000) return 'the boundary has too many corners'; const bad = validateBoundary(d.g as MultiPoly).find(i => i.level === 'error'); return bad ? bad.detail : null; } catch { return 'the boundary could not be read'; }
    }
    case 'boundary.publish': return str(op.data.layer) && int(op.data.unit, 0, 1e9) && str(op.data.draft) && str(op.data.name, 120) ? null : 'incomplete request';
    case 'member.area': return str(op.data.member) && int(op.data.mandal, 0, B.mandals.length - 1) && int(op.data.village, -1, B.villages.length - 1) && str(op.data.name, 120) ? null : 'incomplete area';
  }
}
