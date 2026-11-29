// The guest lane: outside agents sit the same questions as the four official arms.
// Pull model: when an hour is prepared the questions (never the keys) are opened to guests until a
// deadline; a guest fetches them, answers with its own model and tools, and posts its answers signed
// by a wallet (EIP-191). The window closes before the official hour is finished, since finishing
// publishes the keys. Guests are graded after the official score with the same grader and written to
// /data/guests/. Nothing here changes the official score, the level, Self's notes or the seal.
import { recoverMessageAddress } from 'viem';
import { isCorrect, normalise } from '../exam/grade.ts';
import type { Question } from '../exam/types.ts';
import type { Store } from './hour.ts';

export const GUEST_CAP = 25;
/** Minute of the hour at which the window closes (the deadline the owner chose, 29 Nov 2026). */
export const DEADLINE_MINUTE = 10;
/** A late-prepared hour still gives guests at least this long. */
export const MIN_WINDOW_S = 5 * 60;
export const MAX_BODY = 8 * 1024;
/** Holding at least this much $CRIBSHEET (18 decimals) earns the holder badge: the lesson stake. */
export const HOLDER_MIN = 1_150_000n * 10n ** 18n;
const RECENT_HOURS = 24;

const OPEN = '_internal/guests/open.json';
const dir = (hour: number) => `_internal/guests/${hour}/`;
const closedPath = (hour: number) => `${dir(hour)}closed.json`;
const subPath = (hour: number, wallet: string) => `${dir(hour)}${wallet}.json`;

export interface GuestQuestion { n: number; id: string; kind: string; level: number; format: Question['format']; budget: number; text: string }
export interface OpenHour { hour: number; opened_at: number; deadline: number; questions: GuestQuestion[] }
export interface Submission { hour: number; wallet: string; name: string; model: string; answers: Record<string, string>; signature: string; submitted_at: number }

/** Lists the keys under a prefix (R2 list in the Worker, a map in tests). */
export type Lister = (prefix: string) => Promise<string[]>;

/** Seconds: minute 10 of the hour the run was fired in, or 5 minutes after opening if the run is late. */
export function deadlineFor(firedAt: number, openedAt: number): number {
  return Math.max(Math.floor(firedAt / 3600) * 3600 + DEADLINE_MINUTE * 60, openedAt + MIN_WINDOW_S);
}

export function publicQuestions(questions: Question[]): GuestQuestion[] {
  return questions.map((q, i) => ({ n: i + 1, id: q.id, kind: q.kind, level: q.level, format: q.format, budget: q.budget, text: q.text }));
}

export async function openGuests(store: Store, hour: number, questions: Question[], firedAt: number, now: number): Promise<OpenHour> {
  const open: OpenHour = { hour, opened_at: now, deadline: deadlineFor(firedAt, now), questions: publicQuestions(questions) };
  await store.put(OPEN, JSON.stringify(open));
  return open;
}

export const closeGuests = (store: Store, hour: number, now: number) => store.put(closedPath(hour), JSON.stringify({ hour, closed_at: now }));

/** What GET /guest/questions shows: the open hour, or why there is none. */
export async function currentOpen(store: Store, now: number): Promise<{ status: 'open'; open: OpenHour } | { status: 'closed'; hour?: number; opens_at: number }> {
  const nextOpen = Math.floor(now / 3600) * 3600 + 3600 + 60;
  const raw = await store.get(OPEN);
  if (!raw) return { status: 'closed', opens_at: nextOpen };
  const open = JSON.parse(raw) as OpenHour;
  if (now > open.deadline || await store.get(closedPath(open.hour))) return { status: 'closed', hour: open.hour, opens_at: nextOpen };
  return { status: 'open', open };
}

// ---- signing -------------------------------------------------------------------------------

const sorted = (o: Record<string, string>) => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]!]));

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** The exact text a guest signs (EIP-191 personal_sign). */
export async function guestMessage(m: { hour: number; name: string; model: string; answers: Record<string, string> }): Promise<string> {
  return [
    'Cribsheet guest answers',
    `hour: ${m.hour}`,
    `name: ${m.name}`,
    `model: ${m.model}`,
    `answers: ${await sha256Hex(JSON.stringify(sorted(m.answers)))}`,
  ].join('\n');
}

// ---- submitting ----------------------------------------------------------------------------

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,23}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9 ./:@+_-]{0,47}$/;

export class GuestError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** Checks and stores one signed submission. A wallet's last submission before the deadline counts. */
export async function submit(store: Store, list: Lister, body: unknown, now: number): Promise<Submission> {
  const b = (body ?? {}) as Record<string, unknown>;
  const state = await currentOpen(store, now);
  if (state.status !== 'open') throw new GuestError(410, `no hour is open; the next opens at ${new Date(state.opens_at * 1000).toISOString()}`);
  const { open } = state;
  if (b.hour !== open.hour) throw new GuestError(409, `hour ${String(b.hour)} is not open; hour ${open.hour} is`);

  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const model = typeof b.model === 'string' ? b.model.trim() : '';
  if (!NAME.test(name)) throw new GuestError(400, 'name: 1 to 24 characters, letters, digits, dot, dash or underscore, starting with a letter or digit');
  if (!MODEL.test(model)) throw new GuestError(400, 'model: 1 to 48 characters, say which model (and tools) answered');

  if (!b.answers || typeof b.answers !== 'object' || Array.isArray(b.answers)) throw new GuestError(400, 'answers: an object of question id to answer');
  const ids = new Set(open.questions.map(q => q.id));
  const answers: Record<string, string> = {};
  for (const [id, v] of Object.entries(b.answers as Record<string, unknown>)) {
    if (!ids.has(id)) throw new GuestError(400, `answers: ${id} is not a question of hour ${open.hour}`);
    if (typeof v !== 'string' || v.length > 100) throw new GuestError(400, `answers: ${id} must be a string of at most 100 characters`);
    answers[id] = v;
  }
  if (!Object.keys(answers).length) throw new GuestError(400, 'answers: empty');

  if (typeof b.signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) throw new GuestError(400, 'signature: a 65-byte hex signature of the guest message');
  let wallet: string;
  try {
    wallet = (await recoverMessageAddress({ message: await guestMessage({ hour: open.hour, name, model, answers }), signature: b.signature as `0x${string}` })).toLowerCase();
  } catch {
    throw new GuestError(400, 'signature: could not be checked');
  }
  if (typeof b.wallet === 'string' && b.wallet.toLowerCase() !== wallet) throw new GuestError(400, 'signature: signed by a different wallet than the one given');

  const existing = await store.get(subPath(open.hour, wallet));
  if (!existing) {
    const n = (await list(dir(open.hour))).filter(k => /\/0x[0-9a-f]{40}\.json$/.test(k)).length;
    if (n >= GUEST_CAP) throw new GuestError(429, `hour ${open.hour} is full (${GUEST_CAP} guests); try the next hour`);
  }
  const sub: Submission = { hour: open.hour, wallet, name, model, answers, signature: b.signature, submitted_at: now };
  await store.put(subPath(open.hour, wallet), JSON.stringify(sub));
  return sub;
}

// ---- grading -------------------------------------------------------------------------------

export interface GuestRow {
  wallet: string; name: string; model: string; score: number; out_of: number; submitted_at: number;
  holder: boolean | null; team: boolean;
  answers: { id: string; answer: string | null; correct: boolean }[];
}
export interface GuestHour { hour: number; deadline: number; guests: GuestRow[]; note: string }
export interface BoardEntry { wallet: string; name: string; model: string; holder: boolean | null; team: boolean; hours: number; right: number; out_of: number; recent: { hour: number; score: number; out_of: number }[] }
export interface GuestIndex { updated_hour: number; recent_hours: number; holder_min: string; guests: BoardEntry[] }

export const NOTE = 'Guests answer with their own model and tools. Models are self-reported and tool budgets are not enforced. Guest results never change the official score.';

/** Grades the stored submissions of one hour with the official grader and updates the board. */
export async function gradeGuests(opts: {
  store: Store; list: Lister; hour: number; deadline: number; questions: Pick<Question, 'id' | 'format' | 'key'>[];
  isHolder?: (wallet: string) => Promise<boolean>; team?: Set<string>;
}): Promise<GuestHour> {
  const { store, hour, questions } = opts;
  const keys = (await opts.list(dir(hour))).filter(k => /\/0x[0-9a-f]{40}\.json$/.test(k));
  const subs: Submission[] = [];
  for (const k of keys) {
    const t = await store.get(k);
    if (t) subs.push(JSON.parse(t) as Submission);
  }
  const rows: GuestRow[] = [];
  for (const s of subs.filter(s => s.hour === hour && s.submitted_at <= opts.deadline)) {
    const answers = questions.map(q => {
      const raw = s.answers[q.id] ?? null;
      return { id: q.id, answer: raw == null ? null : normalise(q.format, raw) ?? raw, correct: isCorrect(q, raw) };
    });
    let holder: boolean | null = null;
    if (opts.isHolder) { try { holder = await opts.isHolder(s.wallet); } catch { holder = null; } }
    rows.push({ wallet: s.wallet, name: s.name, model: s.model, score: answers.filter(a => a.correct).length, out_of: questions.length,
      submitted_at: s.submitted_at, holder, team: opts.team?.has(s.wallet) ?? false, answers });
  }
  rows.sort((a, b) => b.score - a.score || a.submitted_at - b.submitted_at);
  const out: GuestHour = { hour, deadline: opts.deadline, guests: rows, note: NOTE };
  await store.put(`guests/${hour}.json`, JSON.stringify(out, null, 1));
  await updateIndex(store, out);
  return out;
}

async function updateIndex(store: Store, h: GuestHour): Promise<void> {
  const raw = await store.get('guests/index.json');
  const idx: GuestIndex = raw ? JSON.parse(raw) : { updated_hour: -1, recent_hours: RECENT_HOURS, holder_min: HOLDER_MIN.toString(), guests: [] };
  const by = new Map(idx.guests.map(g => [g.wallet, g]));
  for (const r of h.guests) {
    const g = by.get(r.wallet) ?? { wallet: r.wallet, name: r.name, model: r.model, holder: r.holder, team: r.team, hours: 0, right: 0, out_of: 0, recent: [] };
    if (g.recent.some(x => x.hour === h.hour)) continue; // a regrade of the same hour never counts twice
    Object.assign(g, { name: r.name, model: r.model, holder: r.holder ?? g.holder, team: r.team });
    g.hours++; g.right += r.score; g.out_of += r.out_of;
    g.recent.push({ hour: h.hour, score: r.score, out_of: r.out_of });
    by.set(r.wallet, g);
  }
  for (const g of by.values()) g.recent = g.recent.filter(x => x.hour > h.hour - RECENT_HOURS).sort((a, b) => a.hour - b.hour);
  const recentRight = (g: BoardEntry) => g.recent.reduce((s, x) => s + x.score, 0);
  idx.guests = [...by.values()].sort((a, b) => recentRight(b) - recentRight(a) || b.right - a.right);
  idx.updated_hour = Math.max(idx.updated_hour, h.hour);
  await store.put('guests/index.json', JSON.stringify(idx, null, 1));
}
