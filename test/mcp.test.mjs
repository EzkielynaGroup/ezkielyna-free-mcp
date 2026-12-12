// End-to-end tests: a local mock gateway (http server) and the MCP server spawned over stdio. No network, no cost.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ezkielyna-free-mcp.mjs');
// Fake keys are built at runtime so no key-shaped string sits in the source.
const GOOD_KEY = 'sk-' + 'test-free-key-0001';
const PAID_GROUP_KEY = 'sk-' + 'test-paid-group-0002'; // a key in another group: :free models are refused
const PAUSED_KEY = 'sk-' + 'test-paused-0003'; // the quota gate disabled this key (401)
const SHAPE_KEY = 'sk-' + 'test-other-shape-0004'; // quota endpoint answers in the alternative field names
const FLAT_KEY = 'sk-' + 'test-flat-shape-0005'; // quota endpoint answers like the live console backend (flat fields)
const NOTFOUND_KEY = 'sk-' + 'test-model-not-found-0006'; // another group: 503 model_not_found
const LIMITED_KEY = 'sk-' + 'test-limited-quota-0007'; // a key with its own quota limit, used up
const FREE_IDS = ['gpt-oss-120b:free', 'gpt-oss-20b:free', 'qwen3-235b:free', 'nemotron-3-super-120b:free', 'nemotron-3-nano-30b:free', 'gemma-4-e2b:free'];

let gw;
let base;
const seen = [];
let active = 0;
let maxActive = 0;
let tmp;
const children = [];

function json(res, status, v, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(v));
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ezk-free-mcp-'));
  gw = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString();
    const rec = { method: req.method, url: req.url, auth: req.headers.authorization };
    seen.push(rec);
    const key = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (key === PAUSED_KEY) return json(res, 401, { error: { message: 'token is disabled', type: 'new_api_error' } });
    if (![GOOD_KEY, PAID_GROUP_KEY, SHAPE_KEY, FLAT_KEY, NOTFOUND_KEY, LIMITED_KEY].includes(key)) return json(res, 401, { error: { message: `invalid token ${key}` } });
    if (req.url === '/ezk-account/free') {
      if (key === PAID_GROUP_KEY) return json(res, 404, { error: 'not found' });
      if (key === FLAT_KEY) {
        return json(res, 200, { ok: true, uid: 7, group: 'freemodel', eligible: true, paid_usd: 12.5, min_usd: 3, admin: false, today_tokens: 3000000, day_cap: 30000000,
          month_tokens: 250000000, month_cap: 5000000000, global_open: true, reset_day: 1797094800, reset_month: 1798736400, now: 1797064800, keys: 2, keys_paused: 0 });
      }
      if (key === SHAPE_KEY) {
        return json(res, 200, { success: true, data: { access: false, total_topup_usd: '1.5', today: { used_tokens: 0, limit_tokens: 30000000 }, monthly: { tokens_used: 4990000000, quota: 5000000000, exhausted: true } } });
      }
      return json(res, 200, {
        eligible: true, topup_total_usd: 5, min_topup_usd: 3,
        daily: { used: 1250000, limit: 30000000, reset_at: '2026-12-13T00:00:00+07:00' },
        global: { used: 1000000000, limit: 5000000000, reset_at: '2027-01-01T00:00:00+07:00' },
      });
    }
    if (req.url === '/quota-401') return json(res, 401, { error: 'login required' });
    if (req.url === '/v1/models') {
      const ids = key === PAID_GROUP_KEY ? ['deepseek-v4.1-flash'] : [...FREE_IDS.slice(0, 5), 'other-model'];
      return json(res, 200, { object: 'list', data: ids.map(id => ({ id, object: 'model' })) });
    }
    if (req.url === '/v1/chat/completions') {
      rec.json = JSON.parse(body);
      const { model } = rec.json;
      if (key === PAID_GROUP_KEY) return json(res, 503, { error: { message: `no available channel for model ${model} under group default`, type: 'new_api_error' } });
      if (key === NOTFOUND_KEY) return json(res, 503, { error: { message: 'model not available', code: 'model_not_found' } });
      if (key === LIMITED_KEY) return json(res, 403, { error: { message: 'token quota is not enough, token remain quota: 0, need quota: 3000' } });
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(r => setTimeout(r, 150));
      active--;
      const prompt = rec.json.messages.at(-1).content;
      if (prompt === 'rate') return json(res, 429, { error: { message: 'rate limit exceeded' } });
      if (prompt === 'daily') return json(res, 429, { error: { message: 'Kuota Free Models harian habis, reset 00:00 WIB' } });
      if (prompt === 'topup') return json(res, 403, { error: { message: 'Free Models butuh top up minimal $3' } });
      if (prompt === 'budget') return json(res, 503, { error: { message: `no available channel for model ${model} under group freemodel` } });
      if (model === 'gemma-4-e2b:free') return json(res, 503, { error: { message: 'upstream error' } });
      if (prompt === 'empty') {
        return json(res, 200, { model, choices: [{ message: { role: 'assistant', content: '', reasoning: 'thinking...' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 50, total_tokens: 60 } });
      }
      return json(res, 200, {
        model,
        choices: [{ message: { role: 'assistant', content: `Answer from ${model}: ${prompt.slice(0, 30)}` }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }, { 'X-Free-Daily-Remaining': '29998500' });
    }
    json(res, 404, { error: { message: 'not found' } });
  });
  await new Promise(r => gw.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${gw.address().port}`;
});

after(() => {
  for (const c of children) if (c.exitCode === null) c.kill();
  gw.closeAllConnections();
  gw.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// Spawns the MCP server and talks to it line by line.
function startMcp(extraEnv = {}) {
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH, HOME: tmp, EZKIELYNA_API_KEY: GOOD_KEY, EZKIELYNA_BASE_URL: `${base}/v1`, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(child);
  let buf = '';
  let stdout = '';
  let stderr = '';
  let nextId = 1;
  const waiting = new Map();
  child.stdout.on('data', d => {
    stdout += d;
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const msg = JSON.parse(line); // every stdout line must be JSON-RPC
      waiting.get(msg.id)?.(msg);
      waiting.delete(msg.id);
    }
  });
  child.stderr.on('data', d => { stderr += d; });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 10000);
    waiting.set(id, m => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  const call = async (name, args) => (await request('tools/call', { name, arguments: args })).result;
  const stop = () => new Promise(r => { child.on('exit', r); child.stdin.end(); });
  return { child, request, notify, call, stop, logs: () => stdout + stderr };
}

async function initialized(env) {
  const mcp = startMcp(env);
  await mcp.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  mcp.notify('notifications/initialized');
  return mcp;
}

const textOf = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
const chats = () => seen.filter(s => s.url === '/v1/chat/completions');
const lastChat = () => chats().at(-1);

test('handshake, ping, tools/list with schemas, enums and annotations', async () => {
  const mcp = startMcp();
  const init = await mcp.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'ezkielyna-free');
  mcp.notify('notifications/initialized');
  assert.deepEqual((await mcp.request('ping')).result, {});
  assert.equal((await mcp.request('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
  const { tools } = (await mcp.request('tools/list', {})).result;
  assert.deepEqual(tools.map(t => t.name).sort(), ['ask_free', 'compare_free', 'free_quota', 'list_free_models']);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(typeof t.annotations.readOnlyHint, 'boolean', t.name);
    assert.equal(t.annotations.openWorldHint, true, t.name);
  }
  const ask = tools.find(t => t.name === 'ask_free');
  assert.deepEqual(ask.inputSchema.properties.model.enum, FREE_IDS);
  assert.equal(ask.inputSchema.properties.max_tokens.maximum, 4096);
  assert.equal(tools.find(t => t.name === 'compare_free').inputSchema.properties.models.maxItems, 3);
  assert.equal((await mcp.request('no/such')).error.code, -32601);
  assert.equal((await mcp.request('tools/call', { name: 'nope', arguments: {} })).error.code, -32602);
  await mcp.stop();
});

test('ask_free sends the default model, system prompt and max_tokens; shows tokens and "free"', async () => {
  const mcp = await initialized();
  const r = await mcp.call('ask_free', { prompt: 'Jelaskan REST API', system: 'Jawab singkat.' });
  assert.ok(!r.isError, textOf(r));
  const t = textOf(r);
  assert.match(t, /^Answer from gpt-oss-120b:free: Jelaskan REST API/);
  assert.match(t, /tokens: 100 in \+ 50 out = 150/);
  assert.match(t, /gratis \/ free/);
  assert.match(t, /Session: 1\/100 panggilan \/ calls, 150 token/);
  assert.doesNotMatch(t, /\$0\.\d/, 'no price shown for free models');
  const req = lastChat();
  assert.equal(req.auth, `Bearer ${GOOD_KEY}`);
  assert.deepEqual(req.json, { model: 'gpt-oss-120b:free', messages: [{ role: 'system', content: 'Jawab singkat.' }, { role: 'user', content: 'Jelaskan REST API' }], max_tokens: 1536, stream: false });
  // The ":free" suffix may be left out and letter case does not matter.
  const r2 = await mcp.call('ask_free', { prompt: 'hi', model: 'Qwen3-235B', max_tokens: 99999, temperature: 0.3 });
  assert.ok(!r2.isError, textOf(r2));
  assert.deepEqual([lastChat().json.model, lastChat().json.max_tokens, lastChat().json.temperature], ['qwen3-235b:free', 4096, 0.3]);
  assert.match(textOf(r2), /capped at 4096/);
  await mcp.stop();
  assert.ok(!mcp.logs().includes(GOOD_KEY));
});

test('ask_free refuses non-free models and bad input before sending anything', async () => {
  const mcp = await initialized();
  const before = seen.length;
  const paid = await mcp.call('ask_free', { prompt: 'x', model: 'deepseek-v4.1-flash' });
  assert.ok(paid.isError);
  assert.match(textOf(paid), /is not a free model.*gpt-oss-120b:free/s);
  assert.match(textOf(paid), /ezkielyna-mcp/);
  assert.ok((await mcp.call('ask_free', { prompt: '  ' })).isError);
  assert.ok((await mcp.call('ask_free', { prompt: 'x', max_tokens: 0 })).isError);
  assert.ok((await mcp.call('ask_free', { prompt: 'x', temperature: 5 })).isError);
  assert.ok((await mcp.call('ask_free', { prompt: 'x'.repeat(100001) })).isError);
  assert.equal(seen.length, before, 'nothing was sent');
  await mcp.stop();
});

test('ask_free explains an empty answer cut off during reasoning', async () => {
  const mcp = await initialized();
  const r = await mcp.call('ask_free', { prompt: 'empty', max_tokens: 50 });
  assert.ok(!r.isError);
  assert.match(textOf(r), /max_tokens ran out during the model's reasoning; raise max_tokens/);
  assert.match(textOf(r), /cut off at max_tokens/);
  await mcp.stop();
});

test('compare_free runs the default trio in parallel; a failing model does not hide the others', async () => {
  const mcp = await initialized();
  maxActive = 0;
  const r = await mcp.call('compare_free', { prompt: 'Apa itu MCP?' });
  assert.ok(!r.isError, textOf(r));
  const t = textOf(r);
  assert.ok(maxActive >= 2, `requests overlapped (max ${maxActive})`);
  assert.match(t, /## 1\. gpt-oss-120b:free\n.*\n\nAnswer from gpt-oss-120b:free: Apa itu MCP\?/);
  assert.match(t, /## 2\. qwen3-235b:free\n/);
  assert.match(t, /## 3\. nemotron-3-super-120b:free\n/);
  assert.match(t, /Session: 3\/100/);
  const r2 = await mcp.call('compare_free', { prompt: 'x', models: ['gpt-oss-20b', 'gemma-4-e2b:free'] });
  assert.ok(!r2.isError);
  assert.match(textOf(r2), /## 2\. gemma-4-e2b:free\n\nGAGAL \/ FAILED: .*busy or failing/);
  assert.match(textOf(r2), /gemma-4-e2b:free failed/);
  assert.match(textOf(r2), /Session: 4\/100/, 'the refused call gave its slot back');
  await mcp.stop();
});

test('compare_free validates 2-3 distinct free models', async () => {
  const mcp = await initialized();
  const before = seen.length;
  for (const models of [['gpt-oss-120b:free'], ['gpt-oss-120b', 'gpt-oss-120b:free'], FREE_IDS.slice(0, 4), 'gpt-oss-120b:free']) {
    const r = await mcp.call('compare_free', { prompt: 'x', models });
    assert.ok(r.isError, JSON.stringify(models));
    assert.match(textOf(r), /2-3/);
  }
  const bad = await mcp.call('compare_free', { prompt: 'x', models: ['gpt-oss-120b:free', 'claude-sonnet-5.5'] });
  assert.match(textOf(bad), /is not a free model/);
  assert.equal(seen.length, before, 'nothing was sent');
  await mcp.stop();
});

test('session cap counts each model call and is checked before sending', async () => {
  const mcp = await initialized({ EZKIELYNA_FREE_MAX_CALLS: '3' });
  assert.ok(!(await mcp.call('ask_free', { prompt: 'one' })).isError);
  const before = seen.length;
  const cmp = await mcp.call('compare_free', { prompt: 'x' });
  assert.ok(cmp.isError);
  assert.match(textOf(cmp), /1 used, 3 needed/);
  assert.equal(seen.length, before);
  assert.ok(!(await mcp.call('compare_free', { prompt: 'x', models: ['gpt-oss-20b', 'qwen3-235b'] })).isError);
  const four = await mcp.call('ask_free', { prompt: 'four' });
  assert.match(textOf(four), /Session limit of 3 calls reached/);
  assert.ok(!(await mcp.call('list_free_models', {})).isError, 'list still works at the cap');
  await mcp.stop();
});

test('gateway errors become clear Free Models messages; refused calls give the slot back', async () => {
  const mcp = await initialized({ EZKIELYNA_FREE_MAX_CALLS: '1' });
  const cases = [
    ['rate', /per-minute limit\): wait a minute/],
    ['daily', /Kuota Free Models harian habis.*resets at 00:00 WIB/s],
    ['topup', /Free Models butuh top up minimal \$3.*at least \$3/s],
    ['budget', /shared monthly budget may be used up/],
  ];
  for (const [prompt, re] of cases) {
    const r = await mcp.call('ask_free', { prompt });
    assert.ok(r.isError, prompt);
    assert.match(textOf(r), re, prompt);
  }
  assert.ok(!(await mcp.call('ask_free', { prompt: 'still one slot' })).isError);
  await mcp.stop();
  const paused = await initialized({ EZKIELYNA_API_KEY: PAUSED_KEY });
  const p = await paused.call('ask_free', { prompt: 'x' });
  assert.match(textOf(p), /today's quota is used up.*Run free_quota/s);
  await paused.stop();
  assert.ok(!paused.logs().includes(PAUSED_KEY));
  const other = await initialized({ EZKIELYNA_API_KEY: PAID_GROUP_KEY });
  const o = await other.call('ask_free', { prompt: 'x' });
  assert.match(textOf(o), /bukan grup "Free Models".*API Keys/s);
  await other.stop();
  const nf = await initialized({ EZKIELYNA_API_KEY: NOTFOUND_KEY });
  assert.match(textOf(await nf.call('ask_free', { prompt: 'x' })), /bukan grup "Free Models".*unlimited quota/s);
  await nf.stop();
  const lim = await initialized({ EZKIELYNA_API_KEY: LIMITED_KEY });
  assert.match(textOf(await lim.call('ask_free', { prompt: 'x' })), /set unlimited quota/);
  await lim.stop();
});

test('EZKIELYNA_FREE_API_KEY wins over EZKIELYNA_API_KEY', async () => {
  const mcp = await initialized({ EZKIELYNA_API_KEY: PAID_GROUP_KEY, EZKIELYNA_FREE_API_KEY: GOOD_KEY });
  assert.ok(!(await mcp.call('ask_free', { prompt: 'x' })).isError);
  assert.equal(lastChat().auth, `Bearer ${GOOD_KEY}`);
  await mcp.stop();
});

test('list_free_models works without a key and marks usable models with one', async () => {
  const anon = await initialized({ EZKIELYNA_API_KEY: '' });
  const a = await anon.call('list_free_models', {});
  assert.ok(!a.isError, textOf(a));
  const t = textOf(a);
  for (const id of FREE_IDS) assert.match(t, new RegExp(`- ${id.replace(/[.:]/g, '\\$&')}`));
  assert.match(t, /30M token per akun per hari/);
  assert.match(t, /5B token per bulan/);
  assert.match(t, /minimal \$3/);
  assert.match(t, /No key set/);
  await anon.stop();
  const mcp = await initialized();
  const k = textOf(await mcp.call('list_free_models', {}));
  assert.match(k, /- gpt-oss-120b:free \(default\) \[OK untuk key ini/);
  assert.match(k, /- gemma-4-e2b:free \[tidak untuk key ini/);
  assert.match(k, /can use 5 of 6/);
  await mcp.stop();
  const other = await initialized({ EZKIELYNA_API_KEY: PAID_GROUP_KEY });
  assert.match(textOf(await other.call('list_free_models', {})), /cannot use any :free model yet/);
  await other.stop();
});

test('free_quota reads the quota endpoint with the key', async () => {
  const mcp = await initialized();
  await mcp.call('ask_free', { prompt: 'x' });
  const r = await mcp.call('free_quota', {});
  assert.ok(!r.isError, textOf(r));
  const t = textOf(r);
  const req = seen.filter(s => s.url === '/ezk-account/free').at(-1);
  assert.equal(req.auth, `Bearer ${GOOD_KEY}`);
  assert.match(t, /Access: aktif \/ active \(total top up \$5\)/);
  assert.match(t, /Today: sisa \/ left 28,750,000 terpakai \/ used 1,250,000 dari \/ of 30,000,000 token \(4\.2%\), reset 2026-12-13T00:00:00\+07:00/);
  assert.match(t, /Shared monthly budget: sisa \/ left 4,000,000,000 .*\(20\.0%\)/);
  assert.match(t, /This MCP session: 150 token \(100 in \+ 50 out\), 1\/100/);
  await mcp.stop();
  const flat = await initialized({ EZKIELYNA_API_KEY: FLAT_KEY });
  const f = textOf(await flat.call('free_quota', {}));
  assert.match(f, /Access: aktif \/ active \(total top up \$12\.5\)/);
  assert.match(f, /Today: sisa \/ left 27,000,000 terpakai \/ used 3,000,000 dari \/ of 30,000,000 token \(10\.0%\), reset 2026-12-13 00:00 WIB/);
  assert.match(f, /Shared monthly budget: sisa \/ left 4,750,000,000 .*\(5\.0%\), reset 2027-01-01 00:00 WIB/);
  assert.doesNotMatch(f, /paused until the reset/);
  await flat.stop();
  const alt = await initialized({ EZKIELYNA_API_KEY: SHAPE_KEY });
  const a = textOf(await alt.call('free_quota', {}));
  assert.match(a, /BELUM \/ NOT YET: butuh top up minimal \$3 \(sekarang \/ now \$1\.5\)/);
  assert.match(a, /Today: sisa \/ left 30,000,000/);
  assert.match(a, /used up: paused until the reset/);
  await alt.stop();
});

test('free_quota falls back to limits, session usage and quota headers when the endpoint is not there', async () => {
  const mcp = await initialized({ EZKIELYNA_API_KEY: GOOD_KEY, EZKIELYNA_FREE_QUOTA_URL: `${base}/missing` });
  await mcp.call('ask_free', { prompt: 'x' });
  const r = await mcp.call('free_quota', {});
  assert.ok(!r.isError, textOf(r));
  const t = textOf(r);
  assert.match(t, /could not be read from the API/);
  assert.match(t, /wallet#free-models/);
  assert.match(t, /x-free-daily-remaining=29998500/);
  assert.match(t, /150 token/);
  await mcp.stop();
  const paused = await initialized({ EZKIELYNA_API_KEY: PAUSED_KEY });
  assert.match(textOf(await paused.call('free_quota', {})), /refused this key for the quota check/);
  await paused.stop();
  // The quota endpoint refuses API keys (401) but the key itself works: neutral fallback, no "wrong key" text.
  const ok = await initialized({ EZKIELYNA_FREE_QUOTA_URL: `${base}/quota-401` });
  const t2 = textOf(await ok.call('free_quota', {}));
  assert.match(t2, /could not be read from the API/);
  assert.doesNotMatch(t2, /refused this key|wrong key/);
  assert.ok(seen.some(s => s.url === '/quota-401'));
  await ok.stop();
});

test('missing key and unreachable gateway give setup help instead of crashing', async () => {
  const mcp = await initialized({ EZKIELYNA_API_KEY: '' });
  for (const [name, args] of [['ask_free', { prompt: 'x' }], ['compare_free', { prompt: 'x' }], ['free_quota', {}]]) {
    const r = await mcp.call(name, args);
    assert.ok(r.isError, name);
    assert.match(textOf(r), /EZKIELYNA_API_KEY.*Free Models/s);
  }
  await mcp.stop();
  const down = await initialized({ EZKIELYNA_BASE_URL: 'http://127.0.0.1:9/v1', EZKIELYNA_TIMEOUT_MS: '2000' });
  const r = await down.call('ask_free', { prompt: 'x' });
  assert.ok(r.isError);
  assert.match(textOf(r), /Could not reach the gateway|timed out/);
  const l = await down.call('list_free_models', {});
  assert.ok(!l.isError, 'the static list still shows');
  assert.match(textOf(l), /Could not check this key/);
  const q = await down.call('free_quota', {});
  assert.ok(!q.isError);
  assert.match(textOf(q), /could not be read/);
  await down.stop();
  assert.ok(!down.logs().includes(GOOD_KEY));
});
