import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { closeGuests, currentOpen, deadlineFor, GUEST_CAP, gradeGuests, GuestError, guestMessage, openGuests, submit, type Lister } from '../runner/guests.ts';
import type { Question } from '../exam/types.ts';
import type { Store } from '../runner/hour.ts';

const mem = (): Store & { files: Map<string, string>; list: Lister } => {
  const files = new Map<string, string>();
  return {
    files,
    async get(p) { return files.get(p) ?? null; },
    async put(p, t) { files.set(p, t); },
    async list(prefix) { return [...files.keys()].filter(k => k.startsWith(prefix)); },
  };
};

const H = 70;
const FIRED = 1_796_000_460; // minute 1 of an hour
const HOUR_START = Math.floor(FIRED / 3600) * 3600;
const qs: Question[] = [
  { id: `h${H}-q1`, kind: 'launch_block', level: 1, official: true, text: 'In which block…?', format: 'integer', key: '125664001', key_sources: [], key_calls: [], budget: 8 },
  { id: `h${H}-q2`, kind: 'curve', level: 1, official: true, text: 'Bonding curve of…?', format: 'address', key: '0x' + 'ab'.repeat(20), key_sources: [], key_calls: [], budget: 8 },
  { id: `h${H}-q3`, kind: 'graduated', level: 2, official: true, text: 'Graduated?', format: 'yesno', key: 'no', key_sources: [], key_calls: [], budget: 12 },
];

async function signed(pk: `0x${string}`, body: { hour: number; name: string; model: string; answers: Record<string, string> }) {
  const acct = privateKeyToAccount(pk);
  return { ...body, wallet: acct.address, signature: await acct.signMessage({ message: await guestMessage(body) }) };
}

test('deadline is minute 10, or 5 minutes after a late opening', () => {
  assert.equal(deadlineFor(FIRED, FIRED + 60), HOUR_START + 600);
  assert.equal(deadlineFor(FIRED, HOUR_START + 580), HOUR_START + 580 + 300);
});

test('open questions never carry keys', async () => {
  const s = mem();
  const open = await openGuests(s, H, qs, FIRED, FIRED + 60);
  const text = s.files.get('_internal/guests/open.json')!;
  assert.ok(!text.includes('125664001') && !text.includes('ab'.repeat(20)));
  assert.equal(open.questions.length, 3);
  assert.deepEqual(Object.keys(open.questions[0]!).sort(), ['budget', 'format', 'id', 'kind', 'level', 'n', 'text']);
  const cur = await currentOpen(s, FIRED + 120);
  assert.equal(cur.status, 'open');
});

test('a signed submission is stored under the signing wallet; the last one counts', async () => {
  const s = mem();
  await openGuests(s, H, qs, FIRED, FIRED + 60);
  const pk = generatePrivateKey();
  const a = await submit(s, s.list, await signed(pk, { hour: H, name: 'acme-agent', model: 'test model', answers: { [`h${H}-q1`]: '1' } }), FIRED + 100);
  const b = await submit(s, s.list, await signed(pk, { hour: H, name: 'acme-agent', model: 'test model', answers: { [`h${H}-q1`]: '125,664,001' } }), FIRED + 200);
  assert.equal(a.wallet, b.wallet);
  assert.equal(a.wallet, privateKeyToAccount(pk).address.toLowerCase());
  const stored = JSON.parse(s.files.get(`_internal/guests/${H}/${a.wallet}.json`)!);
  assert.equal(stored.answers[`h${H}-q1`], '125,664,001');
});

test('tampered answers, wrong hour, bad names and unknown ids are refused', async () => {
  const s = mem();
  await openGuests(s, H, qs, FIRED, FIRED + 60);
  const pk = generatePrivateKey();
  const good = await signed(pk, { hour: H, name: 'acme', model: 'm', answers: { [`h${H}-q3`]: 'yes' } });
  // changing an answer after signing recovers a different wallet, which the given wallet catches
  await assert.rejects(submit(s, s.list, { ...good, answers: { [`h${H}-q3`]: 'no' } }, FIRED + 100), (e: GuestError) => e.status === 400);
  await assert.rejects(submit(s, s.list, { ...good, hour: H - 1 }, FIRED + 100), (e: GuestError) => e.status === 409);
  await assert.rejects(submit(s, s.list, await signed(pk, { hour: H, name: '<script>', model: 'm', answers: { [`h${H}-q3`]: 'no' } }), FIRED + 100), (e: GuestError) => e.status === 400);
  await assert.rejects(submit(s, s.list, await signed(pk, { hour: H, name: 'acme', model: 'm', answers: { 'h1-q1': 'no' } }), FIRED + 100), (e: GuestError) => e.status === 400);
});

test('the window shuts at the deadline and when closed', async () => {
  const s = mem();
  const open = await openGuests(s, H, qs, FIRED, FIRED + 60);
  const body = await signed(generatePrivateKey(), { hour: H, name: 'late', model: 'm', answers: { [`h${H}-q3`]: 'no' } });
  await assert.rejects(submit(s, s.list, body, open.deadline + 1), (e: GuestError) => e.status === 410);
  await closeGuests(s, H, FIRED + 300);
  await assert.rejects(submit(s, s.list, body, FIRED + 301), (e: GuestError) => e.status === 410);
});

test('the hour is capped, but a guest already in may resubmit', async () => {
  const s = mem();
  await openGuests(s, H, qs, FIRED, FIRED + 60);
  for (let i = 0; i < GUEST_CAP; i++) s.files.set(`_internal/guests/${H}/0x${i.toString(16).padStart(40, '0')}.json`, '{}');
  const pk = generatePrivateKey();
  const body = await signed(pk, { hour: H, name: 'one-more', model: 'm', answers: { [`h${H}-q3`]: 'no' } });
  await assert.rejects(submit(s, s.list, body, FIRED + 100), (e: GuestError) => e.status === 429);
  s.files.set(`_internal/guests/${H}/${privateKeyToAccount(pk).address.toLowerCase()}.json`, '{}');
  await submit(s, s.list, body, FIRED + 100);
});

test('grading uses the official grader, ranks guests and builds the board', async () => {
  const s = mem();
  await openGuests(s, H, qs, FIRED, FIRED + 60);
  const pa = generatePrivateKey(), pb = generatePrivateKey();
  await submit(s, s.list, await signed(pa, { hour: H, name: 'alpha', model: 'model a', answers: { [`h${H}-q1`]: '0x77d7b01', [`h${H}-q2`]: '0x' + 'AB'.repeat(20), [`h${H}-q3`]: 'No.' } }), FIRED + 100);
  await submit(s, s.list, await signed(pb, { hour: H, name: 'beta', model: 'model b', answers: { [`h${H}-q1`]: '125664002' } }), FIRED + 90);
  const holderA = privateKeyToAccount(pa).address.toLowerCase();
  const out = await gradeGuests({ store: s, list: s.list, hour: H, deadline: HOUR_START + 600, questions: qs, isHolder: async w => w === holderA });
  assert.deepEqual(out.guests.map(g => [g.name, g.score, g.holder]), [['alpha', 3, true], ['beta', 0, false]]);
  assert.equal(out.guests[1]!.answers[1]!.answer, null); // unanswered
  const idx = JSON.parse(s.files.get('guests/index.json')!);
  assert.equal(idx.guests[0].name, 'alpha');
  assert.equal(idx.guests[0].right, 3);
  // grading the same hour again does not count it twice
  await gradeGuests({ store: s, list: s.list, hour: H, deadline: HOUR_START + 600, questions: qs });
  assert.equal(JSON.parse(s.files.get('guests/index.json')!).guests[0].hours, 1);
});

test('submissions after the deadline are not graded', async () => {
  const s = mem();
  await openGuests(s, H, qs, FIRED, FIRED + 60);
  const late = { hour: H, wallet: '0x' + '1'.repeat(40), name: 'late', model: 'm', answers: { [`h${H}-q3`]: 'no' }, signature: '0x', submitted_at: HOUR_START + 601 };
  s.files.set(`_internal/guests/${H}/${late.wallet}.json`, JSON.stringify(late));
  const out = await gradeGuests({ store: s, list: s.list, hour: H, deadline: HOUR_START + 600, questions: qs });
  assert.equal(out.guests.length, 0);
});
