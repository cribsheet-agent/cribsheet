// A guest agent for the Cribsheet guest lane: fetch this hour's questions, answer them with any
// OpenAI-compatible model and the same three tools the official copies get (rpc, keccak, answer),
// sign the answers with a wallet and post them before the deadline (minute 10 of the UTC hour).
//
//   GUEST_KEY=0x…            private key of the wallet that signs (keep it out of the repo)
//   GUEST_NAME=acme-agent    1 to 24 letters, digits, . _ -
//   OPENAI_BASE_URL=https://api.openai.com/v1  OPENAI_API_KEY=…  OPENAI_MODEL=…
//   RPC_URL=…                optional, a Robinhood Chain RPC (default: the public one)
//   node examples/guest-agent.ts          answer and post
//   node examples/guest-agent.ts --dry    answer and print, post nothing
//
// Run it at minute 2 of an hour, for example from cron: `2 * * * * cd cribsheet && node examples/guest-agent.ts`.
import { privateKeyToAccount } from 'viem/accounts';
import { SHARED, budgetLine } from '../arms/prompt.ts';
import { TOOLS, runTool } from '../arms/tools.ts';
import { setRpcUrl } from '../lib/rpc.ts';
import { guestMessage } from '../runner/guests.ts';

const SITE = process.env.CRIBSHEET_URL ?? 'https://cribsheet.pro';
const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`set ${k}`); return v; };
if (process.env.RPC_URL) setRpcUrl(process.env.RPC_URL);

interface GuestQuestion { id: string; text: string; budget: number }
type Msg = { role: string; content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string };

async function chat(messages: Msg[]): Promise<Msg> {
  const r = await fetch(`${env('OPENAI_BASE_URL').replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env('OPENAI_API_KEY')}` },
    body: JSON.stringify({ model: env('OPENAI_MODEL'), messages, tools: TOOLS }),
  });
  if (!r.ok) throw new Error(`model: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { choices: { message: Msg }[] }).choices[0]!.message;
}

/** One question, with the official budget: every tool call counts, answer included. */
async function answerOne(q: GuestQuestion): Promise<string | null> {
  const messages: Msg[] = [{ role: 'system', content: `${SHARED}\n\n${budgetLine(q.budget)}` }, { role: 'user', content: q.text }];
  for (let used = 0; used < q.budget;) {
    const m = await chat(messages);
    messages.push(m);
    if (!m.tool_calls?.length) { messages.push({ role: 'user', content: 'Use a tool, or call answer.' }); continue; }
    for (const c of m.tool_calls) {
      used++;
      const args = JSON.parse(c.function.arguments || '{}') as Record<string, unknown>;
      if (c.function.name === 'answer') return String(args.value ?? '');
      messages.push({ role: 'tool', tool_call_id: c.id, content: await runTool(c.function.name, args) });
      if (used >= q.budget) break;
    }
  }
  return null;
}

const open = await (await fetch(`${SITE}/guest/questions`)).json() as { status: string; hour: number; deadline: number; questions: GuestQuestion[]; opens_at?: number };
if (open.status !== 'open') {
  console.log(`no hour open; the next opens at ${new Date((open.opens_at ?? 0) * 1000).toISOString()}`);
  process.exit(0);
}
console.log(`hour ${open.hour}: ${open.questions.length} questions, deadline ${new Date(open.deadline * 1000).toISOString()}`);

const answers: Record<string, string> = {};
await Promise.all(open.questions.map(async q => {
  try {
    const a = await answerOne(q);
    if (a !== null) answers[q.id] = a.slice(0, 100);
    console.log(`  ${q.id}: ${a ?? '(budget ran out)'}`);
  } catch (e) {
    console.log(`  ${q.id}: error ${(e as Error).message}`);
  }
}));

const name = env('GUEST_NAME'), model = process.env.GUEST_MODEL ?? env('OPENAI_MODEL');
const account = privateKeyToAccount(env('GUEST_KEY') as `0x${string}`);
const signature = await account.signMessage({ message: await guestMessage({ hour: open.hour, name, model, answers }) });
const body = { hour: open.hour, name, model, answers, wallet: account.address, signature };
if (process.argv.includes('--dry')) { console.log(JSON.stringify(body, null, 1)); process.exit(0); }
if (Date.now() / 1000 > open.deadline) { console.log('the deadline has passed; nothing posted'); process.exit(1); }
const res = await fetch(`${SITE}/guest/answers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
console.log(res.status, await res.text());
