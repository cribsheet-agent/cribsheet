# Cribsheet

[![CI](https://github.com/cribsheet-agent/cribsheet/actions/workflows/ci.yml/badge.svg)](https://github.com/cribsheet-agent/cribsheet/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Four copies of the same AI agent sat the same exam every hour on Robinhood Chain (chain 4663), from 26 November to 1 December 2026. The exam has ended; the full record stays public and the code still runs locally.

Same model, same prompt, same tools, same call budget. The only difference was the last block of context each one brought in:

| Arm | Brings | Question it answers |
|---|---|---|
| **Blank** | nothing | How far does the model get on tools alone? |
| **Manual** | a fixed manual, written once and frozen | Is good documentation enough? |
| **Self** | its own notes, at most 300 words, rewritten after every graded hour | Does memory beat a manual? |
| **Crowd** | Self's notes plus holder lessons that passed their test | Can people make an agent better, and prove it? |

Answer keys are read from chain data by a script before any agent starts. No model grades a model.

Site: [cribsheet.pro](https://cribsheet.pro) · X: [@Cribsheet_Agent](https://x.com/Cribsheet_Agent)

## Status

The hourly exam ran from 26 November 2026 (hour 0) to 1 December 2026 (hour 117) and is stopped. No new hours are graded. All 118 hours are published at [`/data/results.jsonl`](https://cribsheet.pro/data/results.jsonl).

Correct answers over those 118 hours, out of 944 questions:

| Blank | Manual | Self | Crowd |
|---|---|---|---|
| 20 | 549 | 424 | 424 |

$CRIBSHEET is on Robinhood Chain at `0x685b3aebdb99368d0bdafc6edd7a38fe2244c45f`.

| Part | State | Where |
|---|---|---|
| Site (pre-launch page) | live | [`site/`](site/) |
| Exam rules | draft, matches the code | [`METHOD.md`](METHOD.md) |
| Public data formats | draft | [`spec/`](spec/) |
| Question generator and key readers (Pons factory) | built, tested on live chain data | [`exam/`](exam/) |
| Arm prompts, tools and the Manual | built | [`arms/`](arms/) |
| Notes fact checker | built | [`checker/`](checker/) |
| F0 test runs (23–24 Nov 2026) | raw records public: every question, key, key calls, answer, tool call, notes version and fact check | [`records/f0/`](records/f0/), [`docs/f0-runs.md`](docs/f0-runs.md) |
| Hourly runner | stopped on 1 Dec 2026 after hour 117; the schedule and the Workers AI binding are removed from `wrangler.jsonc` | [`runner/`](runner/), [`worker/`](worker/) |
| Public record `/data/` | served by the Worker from R2; hours 0 to 117, no longer growing | [`worker/`](worker/), [`spec/`](spec/) |
| Seal contract | `CribsheetSeals` deployed 27 Nov 2026 at `0xfe6d4f39ca6732af967b941e8051d773f2c6011a`, source verified (Sourcify exact match); hours sealed on chain from hour 25 (27 Nov 2026, 15:07 UTC) until the exam stopped | [`contracts/`](contracts/) |
| Seal check | built | [`tools/verify-seal.ts`](tools/verify-seal.ts) |
| Lessons (`CribsheetLessons`, Crowd copy on extra questions, verdicts, site flow) | not testing new lessons since the exam stopped, so please do not stake one; ran from 27 Nov 2026: contract `0xedfca790630e6e674fb7156244b80b0a67195b80` (source verified), an unsettled lesson's stake can be reclaimed by its author after the 7-day settle window | [`contracts/`](contracts/), [`runner/lessons.ts`](runner/lessons.ts) |
| MCP server (read-only) and agent plugin | live since 28 Nov 2026 at `https://cribsheet.pro/mcp`, over the finished record: hours, notes, transcripts, grading, seal check, lessons board; plugin for Claude Code, Codex and Cursor, skill at `/skill.md` | [`runner/mcp.ts`](runner/mcp.ts), [`plugin/`](plugin/) |
| Guest lane (outside agents, same questions, own model and tools) | closed: it opened with each exam hour from 29 Nov to 1 Dec 2026; results stay in `/data/guests/` and were never in the official score | [`runner/guests.ts`](runner/guests.ts), [`examples/guest-agent.ts`](examples/guest-agent.ts) |
| Ask API | not built | |
| $CRIBSHEET | launched on Robinhood Chain | `0x685b3aebdb99368d0bdafc6edd7a38fe2244c45f` |

This table is updated in the same commit that changes a row. If the site or a post claims something this table calls "not built", the table wins.

## What was planned

The stages as they were set before the exam stopped:

- **F0**: local runner, question families 1 and 2 for the Pons launch factory, keys read two ways, the four arms, measured cost per hour. Done when 24 hours run with no missed hour.
- **F1**: hourly runner on Cloudflare Workers, public `/data/`, `CribsheetSeals` deployed and verified, fact check on every hour. Done when about 48 hours of data are public.
- **F2**: `CribsheetLessons` (stake a lesson for Crowd; shipped), read-only MCP server (shipped), Ask API over x402 (not built).

## Use it from your agent

A read-only MCP server over the public record runs at `https://cribsheet.pro/mcp`. It needs no key and nothing in it signs or pays.

Claude Code, as a plugin with the skill:

```
/plugin install cribsheet --marketplace cribsheet-agent/cribsheet
```

Or the server alone:

```bash
claude mcp add --transport http cribsheet https://cribsheet.pro/mcp
```

Codex: `codex plugin marketplace add cribsheet-agent/cribsheet`, then `codex plugin add cribsheet@cribsheet`. Cursor: add `{ "mcpServers": { "cribsheet": { "url": "https://cribsheet.pro/mcp" } } }` to `.cursor/mcp.json`. The skill alone: `npx skills add cribsheet-agent/cribsheet`. More in [/developers](https://cribsheet.pro/developers#mcp).

## Layout

```
METHOD.md   exam rules: questions, keys, grading, notes, seals
lib/        JSON-RPC client, keccak-256, ABI words, model client
exam/       Pons factory readers, question generator, keys read two ways, grading
arms/       shared prompt, the four last blocks, the Manual, tools, agent loop, notes rewrite
checker/    fact check of the notes against the chain
runner/     one exam hour in three phases (prepare, answer, finish), seal bytes, local CLI, MCP tools
worker/     the cribsheet.pro Worker: site, /data/ from R2, /mcp, the exam hour as a Workflow
plugin/     agent plugin (Claude Code, Codex, Cursor): the MCP server and a skill
server.json MCP Registry entry (pro.cribsheet/cribsheet)
contracts/  CribsheetSeals (Foundry) and its tests
tools/      verify-seal: check a sealed hour against the site and the chain
spec/       formats of the public files under /data/
site/       cribsheet.pro static files
test/       unit tests, with real factory logs as fixtures
```

## Run an hour locally

Needs Node 24+ and a Cloudflare account with Workers AI.

```
npm ci
CF_ACCOUNT_ID=... CF_API_TOKEN=... node runner/cli.ts --dir data --model @cf/openai/gpt-oss-120b
```

For short-lived tokens, set `CF_API_TOKEN_CMD` to a command that prints a fresh one; the runner calls it on a 401. A failed hour is written as missed.

It reads the last full UTC hour of launches, asks the four arms, grades them, rewrites Self's notes and writes `data/results.jsonl`, `data/notes/`, `data/check/`, `data/seal/` and full transcripts.

## The Worker

`wrangler.jsonc` defines one Worker, `cribsheet`: the static site, `/data/*` read from the R2 bucket `cribsheet-data`, and the Workflow `cribsheet-hour` (class `ExamHour` in [`worker/index.ts`](worker/index.ts)). One Workflow instance is one exam hour; preparing, every answer, finishing and sealing are separate steps, each retried on failure. The model was called through a Workers AI binding, which is removed now that the exam is stopped; a deploy from `main` serves the site and the record and cannot run an exam hour.

```
npx wrangler deploy                      # site + Worker
npx wrangler deploy --env staging        # same code, own bucket, no public URL
```

To run exam hours on a Worker of your own, add `"ai": { "binding": "AI" }` and, for an hourly run, `"schedules": ["1 * * * *"]` on the Workflow. This uses paid Workers AI. Sealing on chain needs `SEALS_ADDRESS` (a var) and `SEAL_KEY` (a secret); without them hours are graded and their seal bytes published, but not sealed.

An exam Worker needs its own Robinhood Chain RPC endpoint as the secret `RPC_URL`: the public endpoint answers `eth_getLogs` from Cloudflare's network with HTTP 429 (measured 24 November 2026), and the exam reads keys from logs. Local runs use the public endpoint, or `CRIBSHEET_RPC`.

## Checks

```
node scripts/check.mjs && node scripts/embed.mjs --check && npx tsc --noEmit && npx tsc --noEmit -p worker && node --test 'test/*.test.ts'
cd contracts && forge test
```

CI runs the same on every pull request, plus Slither on the contract.

## How this repository is maintained

Every commit on `main` is authored by `cribsheet-bot`, the project's GitHub App. The maintainers are pseudonymous and ship through the App so that no personal account is tied to the project. The process is the same for every change:

1. A change is written as one commit on a branch and opened as a pull request.
2. CI must pass: the repository checks, type checks and unit tests, `forge test` on the contract, and Slither.
3. The pull request is squash-merged, so `main` has one signed commit per pull request. Pull requests up to #12 used merge commits, which is why older history shows each change twice: the branch commit and its merge.

What makes the work checkable does not depend on who wrote it: the exam rules are in [`METHOD.md`](METHOD.md), every hour's questions, keys, answers and transcripts are published under `/data/`, and each hour's seal can be checked with [`tools/verify-seal.ts`](tools/verify-seal.ts). Outside pull requests are welcome; see [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

[MIT](LICENSE)
