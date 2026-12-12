# Ezkielyna Free MCP

<!-- ezk:badges -->
[![npm](https://img.shields.io/npm/v/ezkielyna-free-mcp?color=c2410c)](https://www.npmjs.com/package/ezkielyna-free-mcp) [![CI](https://github.com/EzkielynaGroup/ezkielyna-free-mcp/actions/workflows/test.yml/badge.svg)](https://github.com/EzkielynaGroup/ezkielyna-free-mcp/actions/workflows/test.yml) [![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.EzkielynaGroup%2Fezkielyna--free--mcp-1f6feb)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.EzkielynaGroup/ezkielyna-free-mcp) [![Glama score](https://glama.ai/mcp/servers/EzkielynaGroup/ezkielyna-free-mcp/badges/score.svg)](https://glama.ai/mcp/servers/EzkielynaGroup/ezkielyna-free-mcp) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Powered by Ezkielyna API](https://ezkielyna.store/badge/powered-by-ezkielyna.svg)](https://ezkielyna.store/)
<!-- /ezk:badges -->

An [MCP](https://modelcontextprotocol.io) server for the **six free AI models** of the [Ezkielyna API](https://ezkielyna.store/free-models?utm_source=github&utm_medium=readme&utm_campaign=ezkielyna-free-mcp) (Free Models program): ask one model, compare 2-3 models side by side, list them, and check how much of today's free quota is left. Works in Claude Code, Claude Desktop, Cursor, OpenCode and any other MCP client that runs local stdio servers.

Example (in Claude Code): *"Ask qwen3-235b:free and gpt-oss-120b:free to write an Indonesian product description for this listing, then pick the better one."*

> 🇮🇩 Bahasa Indonesia: lihat [bagian di bawah](#bahasa-indonesia).

- **One file, no dependencies**: only Node.js 18 or newer. No `npm install`.
- **No charge** for calls within the Free Models quota: **30M tokens per account per day** (reset 00:00 WIB, UTC+7).
- Calls are capped per session, `max_tokens` is capped, and the API key is never printed.

## The free models

| Model id | Model | Good for |
|---|---|---|
| `gpt-oss-120b:free` (default) | gpt-oss 120B, OpenAI open-weight | general questions and coding; reasons briefly (effort low) |
| `gpt-oss-20b:free` | gpt-oss 20B, OpenAI open-weight | faster gpt-oss for simple tasks |
| `qwen3-235b:free` | Qwen3 235B (2507 instruct) | writing and multilingual text, including Indonesian; answers directly |
| `nemotron-3-super-120b:free` | NVIDIA Nemotron 3 Super 120B | reasoning, analysis, agent-style tasks |
| `nemotron-3-nano-30b:free` | NVIDIA Nemotron 3 Nano 30B | fast everyday questions |
| `gemma-4-e2b:free` | Google Gemma 4 E2B | very small and quick: summaries, classification, rewrites |

## Who can use it (read this first)

1. **Your account must have topped up at least $3 in total** on Ezkielyna. Accounts that never topped up cannot use Free Models. Bonuses, gacha and referral credit do not count. Buy API Credit at [ezkielyna.store/beli-api-key](https://ezkielyna.store/beli-api-key?utm_source=github&utm_medium=readme&utm_campaign=ezkielyna-free-mcp) (QRIS/DANA/GoPay/USDT) and redeem it under **Wallet** at [api.ezkielyna.store](https://api.ezkielyna.store).
2. **Create a key in the "Free Models" group with unlimited quota** at [api.ezkielyna.store](https://api.ezkielyna.store) → **API Keys**. Usage stays free; a key with its own quota limit stops when that limit reaches 0. A key in another group (Standard, Auto, Premium...) cannot call `:free` models.
3. **Limits:**
   - 30M tokens per account per day (input + output), reset at 00:00 WIB;
   - a shared budget of 5B tokens per month for all users together, reset on the 1st (when it runs out, Free Models pause until the reset);
   - a per-minute request limit.
4. **Node.js 18+** (`node -v`). Get the LTS from [nodejs.org](https://nodejs.org).

`list_free_models` works without a key, so you can look first. The live quota is shown in the console at [api.ezkielyna.store/wallet#free-models](https://api.ezkielyna.store/wallet#free-models). If the quota service does not accept API keys yet, `free_quota` shows the limits, this session's usage and that link instead of a number.

## Tools

| Tool | What it does | Quota |
|---|---|---|
| `ask_free` | Sends a prompt (optional `system`) to one free model. `model` default `gpt-oss-120b:free` (the `:free` suffix may be left out), `max_tokens` default 1536 (cap 4096), optional `temperature`. Returns the answer, tokens and latency. | 1 call |
| `compare_free` | Same prompt to 2-3 free `models` **in parallel** (default `gpt-oss-120b:free`, `qwen3-235b:free`, `nemotron-3-super-120b:free`); answers side by side with tokens and latency each. A failing model is reported without hiding the others. | 1 call per model |
| `list_free_models` | The six models, what each is good at, the limits and how to get access. With a key it also marks which models the key can use (`GET /v1/models`). | none |
| `free_quota` | Tokens left today for your account, the shared monthly budget, whether your account qualifies, plus tokens and calls used in this session. | none |

The models **cannot see your conversation**: the assistant must put the code or context into the prompt. Only `:free` models are accepted; for paid models (DeepSeek, GLM, Claude, GPT...) use [ezkielyna-mcp](https://github.com/EzkielynaGroup/ezkielyna-mcp).

## Install

**With npx (recommended):** nothing to install. The configs below run `npx -y ezkielyna-free-mcp`, which downloads the package (one file) on first start.

**From source:**

```bash
git clone https://github.com/EzkielynaGroup/ezkielyna-free-mcp.git
cd ezkielyna-free-mcp
node --test test/mcp.test.mjs   # optional: local mock server, no network
```

Then use `"command": "node"` with `"args": ["/full/path/to/ezkielyna-free-mcp.mjs"]` instead of `npx`.

**Windows:** if the app cannot start `npx`, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "ezkielyna-free-mcp"]`.

## Add it to your app

Replace `sk-...` with your **Free Models** key.

**Claude Code**

```bash
claude mcp add ezkielyna-free -e EZKIELYNA_API_KEY=sk-... -- npx -y ezkielyna-free-mcp
```

Add `--scope user` to make it available in every project. Check with `claude mcp list`.

**Claude Desktop**: Settings → Developer → Edit Config (`claude_desktop_config.json`), then quit and reopen Claude Desktop.

```json
{
  "mcpServers": {
    "ezkielyna-free": {
      "command": "npx",
      "args": ["-y", "ezkielyna-free-mcp"],
      "env": { "EZKIELYNA_API_KEY": "sk-..." }
    }
  }
}
```

**Cursor**: `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project), same JSON as Claude Desktop.

**OpenCode**: `opencode.json` in the project, or `~/.config/opencode/opencode.json`.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "ezkielyna-free": {
      "type": "local",
      "command": ["npx", "-y", "ezkielyna-free-mcp"],
      "enabled": true,
      "environment": { "EZKIELYNA_API_KEY": "sk-..." }
    }
  }
}
```

**Any OpenAI-compatible tool** can use the same models without MCP: base URL `https://api.ezkielyna.store/v1`, your Free Models key, model `gpt-oss-120b:free`.

## Configuration (environment)

| Variable | Required | Default | Notes |
|---|---|---|---|
| `EZKIELYNA_API_KEY` | yes (except `list_free_models`) | | key in the **Free Models** group. `EZKIELYNA_FREE_API_KEY` is accepted too and wins when both are set. |
| `EZKIELYNA_BASE_URL` | no | `https://api.ezkielyna.store/v1` | API address |
| `EZKIELYNA_FREE_MAX_CALLS` | no | `100` | model calls per session (`compare_free` counts one per model). A guard against runaway agent loops; restart the app to reset. |
| `EZKIELYNA_MAX_TOKENS` | no | `4096` | upper limit for `max_tokens` |
| `EZKIELYNA_TIMEOUT_MS` | no | `120000` | request timeout |
| `EZKIELYNA_FREE_QUOTA_URL` | no | `https://api.ezkielyna.store/ezk-account/free` | where `free_quota` reads the quota |

## Safety and limits

- The key is only sent in the `Authorization` header to the Ezkielyna API; it is scrubbed from every answer and log line. Logs go to stderr; stdout carries only MCP messages.
- The session cap is checked **before** anything is sent. Calls the gateway clearly refused (quota used up, rate limit, wrong key) give their slot back.
- Prompts are limited to 100,000 characters; answers longer than 60,000 characters (20,000 per model in `compare_free`) are truncated.
- No files are read or written. Every request has a timeout.
- When the gateway refuses a call, the tool says why in plain words: daily quota used up (back at 00:00 WIB), account below the $3 top-up, key not in the Free Models group, shared budget used up, or the per-minute request limit.
- If the quota endpoint cannot be read, `free_quota` says so, shows the limits and this session's usage, and links to the console page. It never guesses a number.

## FAQ

**Is there a free AI API I can use in Claude Code or Cursor?**
Yes. With an Ezkielyna account that has topped up at least $3, a "Free Models" key gives six models (gpt-oss 120B/20B, Qwen3 235B, Nemotron 3 Super/Nano, Gemma 4 E2B) at no charge, up to 30M tokens per day. This MCP server makes them available as tools.

**Why do I need to top up $3 if the models are free?**
The top-up requirement keeps the shared free budget for real users instead of throwaway accounts. The $3 stays in your wallet as normal API Credit for paid models.

**How do I know how much free quota I have left?**
Ask the assistant to run `free_quota`, or open Free Models in the console at api.ezkielyna.store.

**What happens when the daily quota runs out?**
The gateway pauses your Free Models key until 00:00 WIB; the tools tell you so. Paid models keep working with a normal key.

**Can I call the free models without MCP?**
Yes. They are OpenAI-compatible: base URL `https://api.ezkielyna.store/v1`, your Free Models key, model `gpt-oss-120b:free` (or another id from the table).

**Is Ezkielyna affiliated with OpenAI, Qwen, NVIDIA or Google?**
No. Ezkielyna is an independent API gateway and is not affiliated with the model vendors or the MCP client makers.

## Development

```bash
node --test test/mcp.test.mjs
```

The tests spawn the server over stdio against a local mock gateway: no internet, no cost. Issues and pull requests are welcome.

## License

MIT, see [LICENSE](LICENSE). The Free Models limits above are those of 12 Dec 2026 and can change; the console page shows the current ones.

---

## Bahasa Indonesia

Server MCP untuk **enam model AI gratis** dari [Ezkielyna API](https://ezkielyna.store/free-models?utm_source=github&utm_medium=readme&utm_campaign=ezkielyna-free-mcp) (program Free Models): tanya satu model, bandingkan 2-3 model berdampingan, lihat daftarnya, dan cek sisa kuota gratis hari ini. Bisa dipakai di Claude Code, Claude Desktop, Cursor, OpenCode, dan klien MCP lain.

Contoh (di Claude Code): *"Minta qwen3-235b:free dan gpt-oss-120b:free menulis deskripsi produk untuk listing ini, lalu pilih yang lebih bagus."*

### Model gratis

`gpt-oss-120b:free` (default), `gpt-oss-20b:free`, `qwen3-235b:free`, `nemotron-3-super-120b:free`, `nemotron-3-nano-30b:free`, `gemma-4-e2b:free`. Penjelasan tiap model ada di tabel bagian Inggris di atas.

### Siapa yang bisa memakai

1. **Akun yang pernah top up minimal $3 (total).** Akun yang belum pernah top up tidak bisa memakai Free Models. Bonus, gacha, dan komisi referral tidak dihitung. Beli API Credit di [ezkielyna.store/beli-api-key](https://ezkielyna.store/beli-api-key?utm_source=github&utm_medium=readme&utm_campaign=ezkielyna-free-mcp) (QRIS/DANA/GoPay/USDT), tukarkan di menu **Wallet** di [api.ezkielyna.store](https://api.ezkielyna.store).
2. **Buat key grup "Free Models" dengan kuota tanpa batas (unlimited)** di menu **API Keys**. Pemakaian tetap gratis; key dengan batas kuota sendiri akan berhenti saat batas itu habis. Key grup lain (Standard, Auto, Premium...) tidak bisa memanggil model `:free`.
3. **Batas:**
   - 30 juta token per akun per hari (input + output), reset 00:00 WIB;
   - anggaran bersama 5 miliar token per bulan untuk semua pengguna, reset tanggal 1 (jika habis, Free Models berhenti sampai reset);
   - batas jumlah request per menit.
4. **Node.js 18+**. Cukup satu file, tanpa `npm install`.

### Tool

| Tool | Fungsi |
|---|---|
| `ask_free` | Kirim prompt ke satu model gratis. Default `gpt-oss-120b:free`, `max_tokens` 1536 (maks 4096). |
| `compare_free` | Prompt yang sama ke 2-3 model gratis **sekaligus (paralel)**, jawaban berdampingan. |
| `list_free_models` | Enam model, kegunaannya, batas, dan cara mendapat akses. Bisa tanpa key. |
| `free_quota` | Sisa token hari ini, anggaran bersama bulan ini, status akses akun, dan pemakaian sesi ini. |

Model **tidak melihat percakapan Anda**: asisten harus menyertakan kode/konteks di dalam prompt. Untuk model berbayar, pakai [ezkielyna-mcp](https://github.com/EzkielynaGroup/ezkielyna-mcp).

### Pemasangan

Claude Code:

```bash
claude mcp add ezkielyna-free -e EZKIELYNA_API_KEY=sk-... -- npx -y ezkielyna-free-mcp
```

Claude Desktop, Cursor dan OpenCode: pakai contoh JSON di bagian Inggris di atas, cukup ganti `sk-...` dengan key grup Free Models. Di Windows, jika `npx` tidak jalan, pakai `"command": "cmd"` dan `"args": ["/c", "npx", "-y", "ezkielyna-free-mcp"]`.

### Pengaturan dan keamanan

- `EZKIELYNA_FREE_MAX_CALLS` (default 100): batas panggilan model per sesi, dicek **sebelum** permintaan dikirim. Mulai ulang aplikasi untuk mereset.
- `EZKIELYNA_MAX_TOKENS` (default 4096): batas atas `max_tokens`.
- Key tidak pernah ditampilkan di jawaban maupun log. Tidak ada file yang dibaca atau ditulis.
- Jika gateway menolak, tool menjelaskan sebabnya: kuota harian habis (aktif lagi 00:00 WIB), akun belum top up $3, key bukan grup Free Models, anggaran bersama habis, atau batas request per menit.

### Tanya jawab

**Apakah ada API AI gratis yang bisa dipakai di Claude Code atau Cursor?**
Ada. Akun Ezkielyna yang pernah top up minimal $3 bisa membuat key "Free Models" untuk enam model gratis, sampai 30 juta token per hari. Server MCP ini menjadikannya tool.

**Kenapa harus top up $3 kalau modelnya gratis?**
Agar anggaran gratis bersama dipakai pengguna sungguhan, bukan akun sekali pakai. Saldo $3 tetap ada di Wallet sebagai API Credit biasa untuk model berbayar.

**Bagaimana cek sisa kuota?**
Minta asisten menjalankan `free_quota`, atau buka menu Free Models di console api.ezkielyna.store.

**Apakah Ezkielyna berafiliasi dengan OpenAI, Qwen, NVIDIA atau Google?**
Tidak. Ezkielyna adalah API gateway independen.
