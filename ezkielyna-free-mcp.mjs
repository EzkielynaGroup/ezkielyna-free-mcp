#!/usr/bin/env node
// Ezkielyna Free MCP: use the six free ":free" models of the Ezkielyna API (Free Models) from Claude Desktop, Claude Code,
// Cursor, OpenCode or any MCP client: ask one model, compare 2-3 models side by side, list the models, check your free quota.
// One file, no dependencies, Node >= 18. MCP over stdio (newline-delimited JSON-RPC). Logs go to stderr only; stdout
// carries protocol messages. The API key is never printed.
//
// Env:
//   EZKIELYNA_API_KEY         required for ask_free / compare_free / free_quota: a key in the "Free Models" group
//                             (EZKIELYNA_FREE_API_KEY is accepted too and wins when both are set)
//   EZKIELYNA_BASE_URL        default https://api.ezkielyna.store/v1
//   EZKIELYNA_FREE_MAX_CALLS  model calls per session (compare_free counts one per model), default 100
//   EZKIELYNA_MAX_TOKENS      upper limit for max_tokens, default 4096
//   EZKIELYNA_TIMEOUT_MS      request timeout, default 120000
//   EZKIELYNA_FREE_QUOTA_URL  quota endpoint, default <origin of BASE_URL>/ezk-account/free
import readline from 'node:readline';

const VERSION = '1.0.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL = '2025-06-18';
const UTM = '?utm_source=mcp&utm_medium=tool&utm_campaign=ezkielyna-free-mcp';
const DASHBOARD_URL = 'https://api.ezkielyna.store';
const FREE_PAGE_URL = DASHBOARD_URL + '/wallet#free-models';
const TOPUP_URL = 'https://ezkielyna.store/beli-api-key' + UTM;
const INFO_URL = 'https://ezkielyna.store/free-models' + UTM;

// Limits of the Free Models program (12 Dec 2026). The live numbers come from free_quota when the gateway reports them.
const DAILY_LIMIT = 30_000_000; // tokens per account per day, reset 00:00 WIB (UTC+7)
const GLOBAL_LIMIT = 5_000_000_000; // tokens per month for all users together, reset on the 1st
const MIN_TOPUP_USD = 3;

const MODELS = [
  { id: 'gpt-oss-120b:free', name: 'gpt-oss 120B', by: 'OpenAI (open-weight)', note: 'General purpose and coding; the default. Reasons briefly before answering (effort low).' },
  { id: 'gpt-oss-20b:free', name: 'gpt-oss 20B', by: 'OpenAI (open-weight)', note: 'Smaller and faster gpt-oss for simple tasks; also reasons briefly.' },
  { id: 'qwen3-235b:free', name: 'Qwen3 235B (2507 instruct)', by: 'Qwen (open-weight)', note: 'Large multilingual model, good for writing and Indonesian text; answers directly, no thinking mode.' },
  { id: 'nemotron-3-super-120b:free', name: 'Nemotron 3 Super 120B', by: 'NVIDIA (open-weight)', note: 'Large model for reasoning, analysis and agent-style tasks.' },
  { id: 'nemotron-3-nano-30b:free', name: 'Nemotron 3 Nano 30B', by: 'NVIDIA (open-weight)', note: 'Fast mixture-of-experts model for everyday questions.' },
  { id: 'gemma-4-e2b:free', name: 'Gemma 4 E2B', by: 'Google (open-weight)', note: 'Very small and quick: short summaries, classification, simple rewrites.' },
];
const MODEL_IDS = MODELS.map(m => m.id);
const DEFAULT_MODEL = MODEL_IDS[0];
const DEFAULT_COMPARE = ['gpt-oss-120b:free', 'qwen3-235b:free', 'nemotron-3-super-120b:free'];

const DEFAULT_MAX_TOKENS_WANTED = 1536;
const MAX_PROMPT_CHARS = 100000;
const MAX_ANSWER_CHARS = 60000;
const MAX_COMPARE_ANSWER_CHARS = 20000;

const env = process.env;
const API_KEY = (env.EZKIELYNA_FREE_API_KEY || env.EZKIELYNA_API_KEY || '').trim();
const BASE_URL = (env.EZKIELYNA_BASE_URL || 'https://api.ezkielyna.store/v1').trim().replace(/\/+$/, '');
const QUOTA_URL = (env.EZKIELYNA_FREE_QUOTA_URL || '').trim() || originOf(BASE_URL) + '/ezk-account/free';
const MAX_CALLS = positiveInt(env.EZKIELYNA_FREE_MAX_CALLS, 100);
const TOKEN_CAP = Math.max(1, positiveInt(env.EZKIELYNA_MAX_TOKENS, 4096));
const DEFAULT_MAX_TOKENS = Math.min(DEFAULT_MAX_TOKENS_WANTED, TOKEN_CAP);
const TIMEOUT_MS = Math.max(1000, positiveInt(env.EZKIELYNA_TIMEOUT_MS, 120000));

let used = 0; // model calls sent in this session
const sessionTokens = { prompt: 0, completion: 0, total: 0 };
let lastQuotaHeaders = null; // x-free-* / x-ezk-free-* headers from the last chat answer, if the gateway sends any

function positiveInt(v, dflt) {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}

function originOf(u) {
  try { return new URL(u).origin; } catch { return 'https://api.ezkielyna.store'; }
}

function log(...args) {
  process.stderr.write('[ezkielyna-free-mcp] ' + args.map(a => scrub(String(a))).join(' ') + '\n');
}

// Removes the key (and anything that looks like an API key) from text shown to the user or the log.
function scrub(text) {
  let t = String(text);
  if (API_KEY) t = t.split(API_KEY).join('sk-***');
  return t.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-***');
}

class ToolError extends Error {}
class GatewayError extends ToolError {} // the gateway answered with an error: the request was refused

const KEY_HOWTO = `Buat key baru dengan grup "Free Models" dan kuota tanpa batas (unlimited) di ${DASHBOARD_URL} (menu API Keys). Syarat: akun pernah top up minimal $${MIN_TOPUP_USD}. `
  + `/ Create a key in the "Free Models" group with unlimited quota at ${DASHBOARD_URL} (API Keys). Requires an account that has topped up at least $${MIN_TOPUP_USD} in total.`;
const UNLIMITED_HINT = 'Key ini punya batas kuota sendiri yang sudah habis. Untuk Free Models, edit key dan pilih kuota tanpa batas (unlimited); pemakaian tetap gratis. '
  + '/ This key has its own quota limit and it is used up. For Free Models, edit the key and set unlimited quota; usage stays free.';
const NO_KEY = `EZKIELYNA_API_KEY belum diisi di konfigurasi MCP / is not set in the MCP config. ${KEY_HOWTO} Top up: ${TOPUP_URL}`;

// ---------- tools ----------

const ASK = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: true };
const modelList = MODEL_IDS.join(', ');

const TOOLS = [
  {
    name: 'ask_free',
    title: 'Tanya model gratis / Ask a free model',
    description: 'Sends one prompt to one of the free ":free" models of the Ezkielyna API and returns its answer with tokens and latency. '
      + `Free of charge within the Free Models quota (${fmtTokens(DAILY_LIMIT)} tokens per account per day). Default model ${DEFAULT_MODEL}. `
      + `Models: ${modelList}. Counts toward the session cap.`,
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The question or task (include any code or context it needs; the model cannot see this conversation).' },
        model: { type: 'string', enum: MODEL_IDS, default: DEFAULT_MODEL, description: `Free model id (default ${DEFAULT_MODEL}). The ":free" suffix may be left out.` },
        system: { type: 'string', description: 'Optional system prompt, e.g. "Answer in Indonesian, briefly."' },
        max_tokens: { type: 'integer', minimum: 1, maximum: TOKEN_CAP, default: DEFAULT_MAX_TOKENS, description: `Maximum answer length in tokens (default ${DEFAULT_MAX_TOKENS}, cap ${TOKEN_CAP}). Reasoning models spend part of it thinking.` },
        temperature: { type: 'number', minimum: 0, maximum: 2, description: 'Optional sampling temperature (0-2). Leave empty for the model default.' },
      },
      required: ['prompt'],
    },
    annotations: { title: 'Ask a free model', ...ASK },
  },
  {
    name: 'compare_free',
    title: 'Bandingkan model gratis / Compare free models',
    description: 'Sends the same prompt to 2-3 free models in parallel and returns the answers side by side with tokens and latency. '
      + `Default models: ${DEFAULT_COMPARE.join(', ')}. Each model counts as one call toward the session cap and uses the daily free quota.`,
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The question or task (self-contained: the models cannot see this conversation).' },
        models: { type: 'array', items: { type: 'string', enum: MODEL_IDS }, minItems: 2, maxItems: 3, description: `2-3 different free model ids (default ${DEFAULT_COMPARE.join(', ')}).` },
        system: { type: 'string', description: 'Optional system prompt sent to every model.' },
        max_tokens: { type: 'integer', minimum: 1, maximum: TOKEN_CAP, default: DEFAULT_MAX_TOKENS, description: `Maximum answer length per model (default ${DEFAULT_MAX_TOKENS}, cap ${TOKEN_CAP}).` },
      },
      required: ['prompt'],
    },
    annotations: { title: 'Compare 2-3 free models', ...ASK },
  },
  {
    name: 'list_free_models',
    title: 'Daftar model gratis / List free models',
    description: 'Lists the six free ":free" models with what each is good at, the Free Models limits and how to get access. '
      + 'With a key set it also checks which of them the key can use (GET /v1/models). Works without a key.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { title: 'List free models', ...READ },
  },
  {
    name: 'free_quota',
    title: 'Sisa kuota gratis / Free quota left',
    description: `Shows the Free Models quota: tokens left today for your account (limit ${fmtTokens(DAILY_LIMIT)}, reset 00:00 WIB), `
      + `the shared monthly budget (${fmtTokens(GLOBAL_LIMIT)} tokens, reset on the 1st), whether your account qualifies (top up >= $${MIN_TOPUP_USD}), `
      + 'plus the tokens and calls used in this session. Does not use the quota.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { title: 'Free quota left', ...READ },
  },
];

async function callTool(name, args) {
  switch (name) {
    case 'ask_free': return askFree(args);
    case 'compare_free': return compareFree(args);
    case 'list_free_models': return listFreeModels();
    case 'free_quota': return freeQuota();
  }
  throw Object.assign(new Error(`Unknown tool: ${name}`), { rpcCode: -32602 });
}

// Accepts "gpt-oss-120b:free", "gpt-oss-120b" or a different letter case; anything else is refused before sending.
function freeModel(v, fallback) {
  const raw = optText(v);
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  const id = lower.endsWith(':free') ? lower : lower + ':free';
  if (!MODEL_IDS.includes(id)) {
    throw new ToolError(`"${scrub(raw).slice(0, 100)}" bukan model gratis / is not a free model. Pilih / choose: ${modelList}. `
      + 'Model berbayar ada di paket npm ezkielyna-mcp / paid models: the ezkielyna-mcp package.');
  }
  return id;
}

function chatPayload(model, prompt, system, maxTokens, temperature) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });
  const body = { model, messages, max_tokens: maxTokens, stream: false };
  if (temperature !== undefined) body.temperature = temperature;
  return body;
}

function readMaxTokens(v) {
  if (v === undefined || v === null || v === '') return { value: DEFAULT_MAX_TOKENS, note: '' };
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) throw new ToolError('max_tokens harus angka >= 1 / must be a number >= 1.');
  if (n > TOKEN_CAP) return { value: TOKEN_CAP, note: `max_tokens dibatasi ke / capped at ${TOKEN_CAP} (EZKIELYNA_MAX_TOKENS).` };
  return { value: n, note: '' };
}

// One chat completion. Returns { answer, usage, ms, finish } or throws ToolError/GatewayError.
async function chatOnce(body) {
  const t0 = Date.now();
  const r = await gateway('/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  rememberQuotaHeaders(r.headers);
  const v = await readJson(r);
  const ms = Date.now() - t0;
  const choice = Array.isArray(v?.choices) ? v.choices[0] : null;
  if (!choice) throw new ToolError('Jawaban gateway tidak berisi pilihan (choices) / The gateway answer has no choices. Coba lagi / Try again.');
  const msg = choice.message || {};
  let answer = typeof msg.content === 'string' ? msg.content
    : Array.isArray(msg.content) ? msg.content.map(p => (p && typeof p.text === 'string' ? p.text : '')).join('') : '';
  const finish = String(choice.finish_reason || '');
  const reasoning = (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim() !== '')
    || (typeof msg.reasoning === 'string' && msg.reasoning.trim() !== '');
  if (!answer.trim()) {
    answer = finish === 'length'
      ? `(Jawaban kosong: batas max_tokens habis${reasoning ? ' untuk proses berpikir model' : ''}. Naikkan max_tokens. / Empty answer: max_tokens ran out${reasoning ? ' during the model\'s reasoning' : ''}; raise max_tokens.)`
      : '(Jawaban kosong / Empty answer.)';
  }
  const u = v?.usage || {};
  const usage = {
    prompt: Number(u.prompt_tokens) || 0,
    completion: Number(u.completion_tokens) || 0,
    total: Number(u.total_tokens) || (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0),
  };
  sessionTokens.prompt += usage.prompt;
  sessionTokens.completion += usage.completion;
  sessionTokens.total += usage.total;
  return { answer, usage, ms, finish };
}

function rememberQuotaHeaders(h) {
  if (!h || typeof h.forEach !== 'function') return;
  const found = {};
  h.forEach((value, key) => { if (/^x-(ezk-)?free-/i.test(key)) found[key.toLowerCase()] = String(value).slice(0, 100); });
  if (Object.keys(found).length) lastQuotaHeaders = { at: new Date(), values: found };
}

async function askFree(args) {
  const prompt = requireText(args.prompt, 'prompt');
  const system = optLongText(args.system, 'system');
  const model = freeModel(args.model, DEFAULT_MODEL);
  const mt = readMaxTokens(args.max_tokens);
  let temperature;
  if (args.temperature !== undefined && args.temperature !== null && args.temperature !== '') {
    temperature = Number(args.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) throw new ToolError('temperature harus 0-2 / must be between 0 and 2.');
  }
  requireKey();
  reserve(1);
  let res;
  try {
    res = await chatOnce(chatPayload(model, prompt, system, mt.value, temperature));
  } catch (e) {
    if (e instanceof GatewayError) used--;
    throw e;
  }
  const lines = [
    clip(res.answer, MAX_ANSWER_CHARS),
    '',
    '---',
    `Model: ${model} | ${fmtUsage(res.usage)} | ${(res.ms / 1000).toFixed(1)} s | gratis / free (Free Models quota)`
      + (res.finish === 'length' ? ' | terpotong / cut off at max_tokens' : ''),
    sessionLine(),
  ];
  if (mt.note) lines.push(mt.note);
  return text(lines.join('\n'));
}

async function compareFree(args) {
  const prompt = requireText(args.prompt, 'prompt');
  const system = optLongText(args.system, 'system');
  let models;
  if (args.models === undefined || args.models === null) models = DEFAULT_COMPARE;
  else {
    if (!Array.isArray(args.models)) throw new ToolError('"models" harus daftar 2-3 model / must be a list of 2-3 free model ids.');
    models = [...new Set(args.models.map(m => freeModel(m, '')).filter(Boolean))];
  }
  if (models.length < 2 || models.length > 3) throw new ToolError(`Isi 2-3 model gratis yang berbeda / Give 2-3 different free models: ${modelList}.`);
  const mt = readMaxTokens(args.max_tokens);
  requireKey();
  reserve(models.length);
  const results = await Promise.allSettled(models.map(m => chatOnce(chatPayload(m, prompt, system, mt.value))));
  results.forEach(r => { if (r.status === 'rejected' && r.reason instanceof GatewayError) used--; });
  const sections = results.map((r, i) => {
    const m = models[i];
    if (r.status === 'rejected') {
      const msg = r.reason instanceof ToolError ? r.reason.message : 'Terjadi kesalahan / Unexpected error.';
      return `## ${i + 1}. ${m}\n\nGAGAL / FAILED: ${scrub(msg)}`;
    }
    const x = r.value;
    return `## ${i + 1}. ${m}\n${fmtUsage(x.usage)} | ${(x.ms / 1000).toFixed(1)} s`
      + (x.finish === 'length' ? ' | terpotong / cut off at max_tokens' : '') + `\n\n${clip(x.answer, MAX_COMPARE_ANSWER_CHARS)}`;
  });
  const ok = results.filter(r => r.status === 'fulfilled');
  const summary = ok.length
    ? 'Ringkasan / Summary: ' + results.map((r, i) => r.status === 'fulfilled'
      ? `${models[i]} ${(r.value.ms / 1000).toFixed(1)} s, ${r.value.usage.completion} out-tokens` : `${models[i]} failed`).join('; ')
    : 'Semua model gagal / All models failed.';
  const out = [sections.join('\n\n'), '', '---', summary + ' | gratis / free (Free Models quota)', sessionLine()];
  if (mt.note) out.push(mt.note);
  return text(out.join('\n'), ok.length === 0);
}

async function listFreeModels() {
  let avail = null;
  let availNote = '';
  if (API_KEY) {
    try {
      const v = await readJson(await gateway('/models', { method: 'GET' }, 'models'));
      avail = new Set((Array.isArray(v?.data) ? v.data : []).map(m => m && m.id).filter(id => typeof id === 'string'));
      const n = MODEL_IDS.filter(id => avail.has(id)).length;
      availNote = n
        ? `Key ini bisa memakai ${n} dari ${MODEL_IDS.length} model / This key can use ${n} of ${MODEL_IDS.length}.`
        : `Key ini belum bisa memakai model :free (bukan grup Free Models, atau program belum aktif untuk akun ini). / This key cannot use any :free model yet. ${KEY_HOWTO}`;
    } catch (e) {
      availNote = `Ketersediaan untuk key ini tidak bisa dicek / Could not check this key: ${scrub(e instanceof ToolError ? e.message : 'error')}`;
    }
  }
  const rows = MODELS.map(m => {
    const mark = avail ? (avail.has(m.id) ? ' [OK untuk key ini / usable]' : ' [tidak untuk key ini / not for this key]') : '';
    return `- ${m.id}${m.id === DEFAULT_MODEL ? ' (default)' : ''}${mark}\n  ${m.name}, ${m.by}. ${m.note}`;
  });
  const out = [
    `Free Models Ezkielyna: ${MODELS.length} model gratis / free models`,
    ...rows,
    '',
    `Batas / Limits: ${fmtTokens(DAILY_LIMIT)} token per akun per hari (reset 00:00 WIB), anggaran bersama ${fmtTokens(GLOBAL_LIMIT)} token per bulan (reset tanggal 1), `
      + 'plus batas jumlah request per menit. / ' + `${fmtTokens(DAILY_LIMIT)} tokens per account per day, a shared ${fmtTokens(GLOBAL_LIMIT)}-token monthly budget, plus a per-minute request limit.`,
    `Syarat / Access: akun yang pernah top up minimal $${MIN_TOPUP_USD} (total), lalu key grup "Free Models". / Accounts with at least $${MIN_TOPUP_USD} topped up in total, using a key in the "Free Models" group.`,
    `Info: ${INFO_URL} | Kuota di console / quota page: ${FREE_PAGE_URL}`,
  ];
  if (!API_KEY) out.push('', 'EZKIELYNA_API_KEY belum diisi: daftar di atas tidak dicek ke akun Anda. / No key set: the list above is not checked against your account.');
  else if (availNote) out.push('', availNote);
  return text(out.join('\n'));
}

// ---------- quota ----------

// Reads GET <QUOTA_URL> with the key. Field names accepted (any of them): see parseQuota. Returns null when the endpoint
// does not answer with usable JSON, so the tool can fall back to what this session knows.
async function fetchQuota() {
  let r;
  try {
    r = await fetch(QUOTA_URL, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + API_KEY, Accept: 'application/json', 'User-Agent': 'ezkielyna-free-mcp/' + VERSION },
      signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, 20000)),
    });
  } catch (e) {
    return { error: 'unreachable' };
  }
  const body = await r.text().catch(() => '');
  if (!r.ok) return { error: `HTTP ${r.status}`, status: r.status, body };
  let v;
  try { v = JSON.parse(body); } catch { return { error: 'not json' }; }
  const q = parseQuota(v);
  return q ? { quota: q } : { error: 'unknown shape' };
}

function num(...xs) {
  for (const x of xs) {
    const n = typeof x === 'string' && x.trim() !== '' ? Number(x) : x;
    if (typeof n === 'number' && Number.isFinite(n)) return n;
  }
  return undefined;
}

function bucket(o) {
  if (!o || typeof o !== 'object') return null;
  const used = num(o.used, o.used_tokens, o.tokens_used, o.usage);
  const limit = num(o.limit, o.limit_tokens, o.quota, o.total);
  let remaining = num(o.remaining, o.remaining_tokens, o.left);
  if (remaining === undefined && used !== undefined && limit !== undefined) remaining = Math.max(0, limit - used);
  if (used === undefined && remaining === undefined) return null;
  const reset = o.reset_at || o.resets_at || o.reset || o.next_reset;
  return { used, limit, remaining, reset: typeof reset === 'string' || typeof reset === 'number' ? String(reset) : '', paused: o.paused === true || o.exhausted === true };
}

// Accepts the console endpoint's flat shape (today_tokens, day_cap, month_tokens, month_cap, global_open, reset_day,
// reset_month as epoch seconds, paid_usd, min_usd, keys_paused) and nested daily/global buckets.
function parseQuota(raw) {
  const v = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : raw;
  if (!v || typeof v !== 'object') return null;
  const daily = bucket(v.daily || v.today || v.day || v.account)
    || bucket({ used: v.today_tokens, limit: v.day_cap, reset: v.reset_day });
  const global = bucket(v.global || v.monthly || v.month || v.budget)
    || bucket({ used: v.month_tokens, limit: v.month_cap, reset: v.reset_month, paused: v.global_open === false });
  if (!daily && !global) return null;
  const eligible = typeof v.eligible === 'boolean' ? v.eligible : (typeof v.access === 'boolean' ? v.access : undefined);
  const topup = num(v.paid_usd, v.topup_total_usd, v.topup_usd, v.total_topup_usd);
  const minTopup = num(v.min_usd, v.min_topup_usd, v.required_topup_usd) ?? MIN_TOPUP_USD;
  const keysPaused = num(v.keys_paused);
  return { daily, global, eligible, topup, minTopup, keysPaused };
}

// Epoch seconds (or milliseconds) become a WIB time; other strings are shown as they are.
function fmtReset(r) {
  const n = Number(r);
  if (r === '' || !Number.isFinite(n) || n <= 0) return String(r);
  const ms = n < 1e12 ? n * 1000 : n;
  return new Date(ms + 7 * 3600000).toISOString().slice(0, 16).replace('T', ' ') + ' WIB';
}

async function freeQuota() {
  requireKey();
  const got = await fetchQuota();
  const lines = [];
  if (got.quota) {
    const q = got.quota;
    lines.push('Kuota Free Models (dari gateway) / Free Models quota (reported by the gateway):');
    if (q.eligible !== undefined) {
      lines.push(q.eligible
        ? `- Akses / Access: aktif / active${q.topup !== undefined ? ` (total top up $${q.topup})` : ''}`
        : `- Akses / Access: BELUM / NOT YET: butuh top up minimal $${q.minTopup}${q.topup !== undefined ? ` (sekarang / now $${q.topup})` : ''}. Top up: ${TOPUP_URL}`);
    }
    if (q.daily) lines.push(`- Hari ini / Today: ${fmtBucket(q.daily, DAILY_LIMIT)}${q.daily.reset ? `, reset ${fmtReset(q.daily.reset)}` : ', reset 00:00 WIB'}`);
    if (q.keysPaused) lines.push(`- Key Free Models yang sedang dijeda / Free Models keys paused now: ${q.keysPaused} (aktif lagi setelah reset atau top up / back after the reset or a top-up)`);
    if (q.global) lines.push(`- Anggaran bersama bulan ini / Shared monthly budget: ${fmtBucket(q.global, GLOBAL_LIMIT)}${q.global.reset ? `, reset ${fmtReset(q.global.reset)}` : ', reset tanggal 1 / on the 1st'}`
      + (q.global.paused ? ' (HABIS: Free Models berhenti sampai reset / used up: paused until the reset)' : ''));
  } else {
    if ((got.status === 401 || got.status === 403) && await keyRefused()) {
      lines.push(`Gateway menolak key ini untuk cek kuota (HTTP ${got.status}). Key salah, ATAU key Free Models sedang dinonaktifkan karena kuota harian habis (aktif lagi 00:00 WIB) atau akun belum top up $${MIN_TOPUP_USD}. `
        + `/ The gateway refused this key for the quota check: a wrong key, or the Free Models key is paused because today's quota is used up (back at 00:00 WIB) or the account has not topped up $${MIN_TOPUP_USD}.`);
    } else {
      lines.push('Sisa kuota tidak bisa dibaca dari API saat ini / The quota could not be read from the API right now.');
    }
    lines.push(`Lihat angka pasti di console / Exact numbers in the console: ${FREE_PAGE_URL}`,
      `Batas / Limits: ${fmtTokens(DAILY_LIMIT)} token/akun/hari (reset 00:00 WIB), ${fmtTokens(GLOBAL_LIMIT)} token/bulan untuk semua (reset tanggal 1).`);
    if (lastQuotaHeaders) {
      lines.push(`Header kuota dari jawaban terakhir / Quota headers from the last answer (${lastQuotaHeaders.at.toISOString()}): `
        + Object.entries(lastQuotaHeaders.values).map(([k, val]) => `${k}=${val}`).join(', '));
    }
  }
  lines.push('', `Sesi MCP ini / This MCP session: ${fmtInt(sessionTokens.total)} token (${fmtInt(sessionTokens.prompt)} in + ${fmtInt(sessionTokens.completion)} out), `
    + `${used}/${MAX_CALLS} panggilan / calls.`);
  return text(lines.join('\n'));
}

// True only when the gateway itself refuses the key (GET /v1/models answers 401). A quota endpoint that does not accept
// API keys must not make a working key look wrong.
async function keyRefused() {
  try {
    const r = await fetch(BASE_URL + '/models', {
      headers: { Authorization: 'Bearer ' + API_KEY, 'User-Agent': 'ezkielyna-free-mcp/' + VERSION },
      signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, 20000)),
    });
    await r.text().catch(() => '');
    return r.status === 401;
  } catch { return false; }
}

function fmtBucket(b, dfltLimit) {
  const limit = b.limit ?? dfltLimit;
  const parts = [];
  if (b.remaining !== undefined) parts.push(`sisa / left ${fmtInt(b.remaining)}`);
  if (b.used !== undefined) parts.push(`terpakai / used ${fmtInt(b.used)}`);
  parts.push(`dari / of ${fmtInt(limit)} token`);
  if (b.used !== undefined && limit > 0) parts.push(`(${Math.min(100, (b.used / limit) * 100).toFixed(1)}%)`);
  return parts.join(' ');
}

// ---------- session cap ----------

function requireKey() {
  if (!API_KEY) throw new ToolError(NO_KEY);
}

function reserve(n) {
  if (used + n > MAX_CALLS) {
    throw new ToolError(`Batas ${MAX_CALLS} panggilan per sesi tercapai (EZKIELYNA_FREE_MAX_CALLS; terpakai ${used}, butuh ${n}). Mulai ulang MCP untuk lanjut. `
      + `/ Session limit of ${MAX_CALLS} calls reached (${used} used, ${n} needed): restart the MCP server or raise EZKIELYNA_FREE_MAX_CALLS.`);
  }
  used += n;
}

function sessionLine() {
  return `Sesi / Session: ${used}/${MAX_CALLS} panggilan / calls, ${fmtInt(sessionTokens.total)} token. Sisa kuota harian / daily quota left: free_quota`;
}

// ---------- gateway ----------

async function gateway(p, init, what = 'chat') {
  requireKey();
  const headers = { Authorization: 'Bearer ' + API_KEY, 'User-Agent': 'ezkielyna-free-mcp/' + VERSION, ...(init.headers || {}) };
  let r;
  try {
    r = await fetch(BASE_URL + p, { ...init, headers, signal: AbortSignal.timeout(what === 'models' ? Math.min(TIMEOUT_MS, 20000) : TIMEOUT_MS) });
  } catch (e) {
    const timeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new ToolError((timeout ? 'Gateway terlalu lama menjawab / Gateway timed out.' : 'Tidak bisa menghubungi gateway / Could not reach the gateway.')
      + ` (${BASE_URL}) Cek koneksi internet lalu coba lagi. / Check your connection and try again.`);
  }
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new GatewayError(friendlyError(r.status, body));
  }
  return r;
}

async function readJson(r) {
  const t = await r.text();
  try { return JSON.parse(t); } catch {
    throw new ToolError('Jawaban gateway bukan JSON / The gateway answer is not JSON. Coba lagi nanti / Try again later.');
  }
}

function friendlyError(status, body) {
  let msg = '';
  let code = '';
  try {
    const v = JSON.parse(body);
    const e = v && typeof v.error === 'object' ? v.error : v;
    msg = String((e && (e.message || e.msg)) || (typeof v.error === 'string' ? v.error : '') || '');
    code = String((e && (e.code || e.type)) || '');
  } catch { msg = body; }
  const all = (msg + ' ' + code).toLowerCase();
  const detail = scrub(msg).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200).replace(/[.\s]+$/, '');
  const tail = detail ? ` [${detail}]` : '';
  // The gateway's own Free Models messages (daily quota used up, top-up requirement) are already clear: show them first.
  if (/free models|kuota|top ?up/.test(all) && !/no available channel/.test(all)) {
    const daily = /harian|daily|hari ini|today/.test(all);
    return `${detail}. `
      + (daily ? 'Kuota harian aktif lagi 00:00 WIB. / The daily quota resets at 00:00 WIB.'
        : /top ?up|\$ ?3/.test(all) ? `Free Models butuh total top up minimal $${MIN_TOPUP_USD}: ${TOPUP_URL} / Free Models need at least $${MIN_TOPUP_USD} topped up in total.`
          : `Cek dengan free_quota atau ${FREE_PAGE_URL}. / Check free_quota.`);
  }
  if (/token quota|remain quota|额度已用尽|额度不足/.test(all)) return `${UNLIMITED_HINT}${tail}`;
  if (status === 401) {
    return `Key ditolak (401). Penyebab: key salah/nonaktif, ATAU key Free Models sedang dinonaktifkan karena kuota harian ${fmtTokens(DAILY_LIMIT)} token habis (aktif lagi 00:00 WIB), `
      + `atau akun belum pernah top up $${MIN_TOPUP_USD}. Jalankan free_quota. / Key refused: wrong or inactive key, or the Free Models key is paused because today's quota is used up `
      + `(back at 00:00 WIB) or the account has not topped up $${MIN_TOPUP_USD}. Run free_quota.${tail}`;
  }
  if (/no access to model|无权访问/.test(all)) {
    return 'Key ini dibatasi ke daftar model tertentu (pengaturan key: batas model) yang tidak memuat model ini. Ubah batas model key atau buat key baru grup Free Models. '
      + `/ This key has a model-limit list without this model: edit the key or create a new key in the "Free Models" group.${tail}`;
  }
  const noChannel = /no available channel|无可用渠道/.test(all);
  if (noChannel && /freemodel|free models/.test(all)) {
    return `Free Models sedang tidak tersedia: anggaran bersama bulan ini mungkin habis (reset tanggal 1) atau sedang gangguan. Coba lagi nanti, cek ${FREE_PAGE_URL}. `
      + `/ Free Models are unavailable right now: the shared monthly budget may be used up (reset on the 1st) or there is an outage.${tail}`;
  }
  const groupText = noChannel || /group|not allowed|forbidden|分组|无权|权限/.test(all);
  if (status === 403 || groupText) {
    return `Key ini bukan grup "Free Models", jadi tidak bisa memakai model :free. ${KEY_HOWTO}${tail}`;
  }
  if (status === 429) {
    return `Terlalu banyak permintaan dalam waktu singkat (batas request per menit Free Models). Tunggu sekitar 1 menit lalu coba lagi. / Too many requests in a short time (Free Models per-minute limit): wait a minute and retry.${tail}`;
  }
  if (status === 402 || /insufficient|余额|额度|balance|saldo/.test(all)) {
    return `Gateway meminta saldo untuk permintaan ini. Free Models seharusnya gratis untuk akun yang pernah top up $${MIN_TOPUP_USD}; pastikan key ada di grup "Free Models". `
      + `Jika tetap terjadi, hubungi support lewat console. / The gateway asked for balance: Free Models should be free for accounts with $${MIN_TOPUP_USD} topped up; check the key group.${tail}`;
  }
  if (status === 413) return 'Prompt terlalu besar untuk gateway. Persingkat. / The prompt is too large for the gateway: shorten it.';
  // A key of another group asking for a :free model gets 503/404 model_not_found: all six exist, so the group is the cause.
  if (status === 404 || /model_not_found|not found|不存在/.test(all)) {
    return `Model :free tidak tersedia untuk key ini: kemungkinan besar key bukan grup "Free Models". ${KEY_HOWTO}${tail}`;
  }
  if (status >= 500) return `Model gratis sedang sibuk atau gangguan. Tunggu sebentar lalu coba lagi, atau pilih model :free lain. / The free model is busy or failing: retry later or pick another :free model.${tail}`;
  if (status === 400) return `Permintaan ditolak / Request rejected${detail ? `: ${detail}` : ''}.`;
  return `Gateway error ${status}${detail ? `: ${detail}` : ''}. Coba lagi nanti / Try again later.`;
}

// ---------- formatting and argument helpers ----------

function fmtInt(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

function fmtTokens(n) {
  if (n >= 1e9 && n % 1e9 === 0) return `${n / 1e9}B`;
  if (n >= 1e6 && n % 1e6 === 0) return `${n / 1e6}M`;
  return fmtInt(n);
}

function fmtUsage(u) {
  return `tokens: ${u.prompt} in + ${u.completion} out = ${u.total}`;
}

function optText(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function requireText(v, name) {
  const t = optText(v);
  if (!t) throw new ToolError(`"${name}" wajib diisi / is required.`);
  if (t.length > MAX_PROMPT_CHARS) throw new ToolError(`"${name}" terlalu panjang (maks ${MAX_PROMPT_CHARS} karakter) / is too long (max ${MAX_PROMPT_CHARS} characters).`);
  return t;
}

function optLongText(v, name) {
  const t = optText(v);
  if (t.length > MAX_PROMPT_CHARS) throw new ToolError(`"${name}" terlalu panjang / is too long (max ${MAX_PROMPT_CHARS} characters).`);
  return t;
}

function clip(t, max) {
  return t.length > max ? t.slice(0, max) + `\n\n[... dipotong / truncated at ${max} characters]` : t;
}

function text(t, isError = false) {
  return isError ? { content: [{ type: 'text', text: t }], isError: true } : { content: [{ type: 'text', text: t }] };
}

// ---------- JSON-RPC over stdio ----------

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  if (typeof method !== 'string') {
    if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  if (!isRequest) return; // notifications (notifications/initialized, cancelled, ...) need no answer
  try {
    let result;
    switch (method) {
      case 'initialize': {
        const asked = params && params.protocolVersion;
        result = {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : DEFAULT_PROTOCOL,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'ezkielyna-free', title: 'Ezkielyna Free Models', version: VERSION },
          instructions: 'Free AI models through the Ezkielyna API (Free Models program): ask_free for one answer, compare_free for 2-3 answers '
            + 'side by side, list_free_models for the six :free models, free_quota for the tokens left today. Prompts must be self-contained: '
            + `the models cannot see this conversation. Quota: ${fmtTokens(DAILY_LIMIT)} tokens per account per day; calls count toward a per-session cap.`,
        };
        break;
      }
      case 'ping': result = {}; break;
      case 'tools/list': result = { tools: TOOLS }; break;
      case 'resources/list': result = { resources: [] }; break;
      case 'resources/templates/list': result = { resourceTemplates: [] }; break;
      case 'prompts/list': result = { prompts: [] }; break;
      case 'tools/call': {
        const name = params && params.name;
        if (!TOOLS.some(t => t.name === name)) {
          send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${scrub(String(name))}` } });
          return;
        }
        // Long answers take a while; progress notifications keep clients that reset their timeout on progress waiting.
        const token = params && params._meta && params._meta.progressToken;
        let tick = 0;
        const timer = token !== undefined && token !== null
          ? setInterval(() => send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++tick, message: 'Menunggu jawaban... / Waiting for the answer...' } }), 10000)
          : null;
        try {
          result = await callTool(name, (params && typeof params.arguments === 'object' && params.arguments) || {});
        } catch (e) {
          if (!(e instanceof ToolError)) log('tool failed:', e && e.stack || e);
          result = text(scrub(e instanceof ToolError ? e.message : 'Terjadi kesalahan / Unexpected error: ' + (e && e.message)), true);
        } finally {
          if (timer) clearInterval(timer);
        }
        break;
      }
      default:
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
        return;
    }
    send({ jsonrpc: '2.0', id, result });
  } catch (e) {
    log('request failed:', e && e.stack || e);
    send({ jsonrpc: '2.0', id, error: { code: e.rpcCode || -32603, message: scrub(e.message || 'Internal error') } });
  }
}

function main() {
  if (!API_KEY) log('warning: EZKIELYNA_API_KEY is not set; ask_free, compare_free and free_quota will answer with setup instructions.');
  log(`v${VERSION} ready; base ${BASE_URL}; session cap ${MAX_CALLS} calls; max_tokens cap ${TOKEN_CAP}`);
  const pending = new Set();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    const msgs = Array.isArray(msg) ? msg : [msg];
    for (const m of msgs) {
      const p = handle(m && typeof m === 'object' ? m : {}).catch(e => log('fatal handler error:', e && e.stack || e));
      pending.add(p);
      p.finally(() => pending.delete(p));
    }
  });
  rl.on('close', async () => {
    await Promise.allSettled([...pending]);
    process.exit(0);
  });
}

main();
