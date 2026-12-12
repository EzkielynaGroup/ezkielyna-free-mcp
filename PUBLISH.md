# Publish notes (owner)

Built 12 Dec 2026. The GitHub repo is created and made public by Claude (account Ezekiel-Lieberthart, after the leak check).
npm and the MCP Registry are published by the owner with the maintainer script `publish_free_1212.sh` (kept outside this repo; npm 2FA).

- **GitHub repo:** `EzkielynaGroup/ezkielyna-free-mcp` (public)
- **Description (<= 120 chars):** MCP server: 6 free AI models (gpt-oss, Qwen3, Nemotron, Gemma) via Ezkielyna Free Models: ask, compare, quota
- **Homepage:** https://ezkielyna.store/free-models?utm_source=github&utm_medium=repo&utm_campaign=ezkielyna-free-mcp
- **Topics:** mcp, mcp-server, model-context-protocol, free-llm, free-ai-api, gpt-oss, qwen3, nemotron, gemma, openai-compatible, claude-code, cursor, opencode, indonesia

## Owner actions
1. `npm publish` + MCP Registry: run the script above in a terminal tab (it asks for the npm 2FA in the browser).
2. Live smoke test after the `:free` models are live on the gateway, with a Free Models key (maintainer script `uji_free.sh`, key read silently).
3. Smithery: `smithery.yaml` describes the classic stdio launch (npx). Smithery now distributes local servers as MCPB bundles
   (`smithery mcp publish ./server.mcpb -n EzkielynaGroup/ezkielyna-free-mcp`); listing there is a separate, optional step.
4. The homepage `ezkielyna.store/free-models` comes with web package `web-free-1212`; until it is live the link returns 404.
