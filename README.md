# webmcp-cdp

Zero-dependency MCP server that lets **Claude Code (or any MCP client) call WebMCP tools on a live web page** through Chrome's DevTools protocol — no browser extension.

```
claude mcp add webmcp-cdp -- node ~/Projects/webmcp-cdp/server.mjs
./chrome-debug.sh https://probull.si/ai-ready/     # separate Chrome profile with --remote-debugging-port=9222
```
Then in Claude Code: `webmcp_tabs` → `webmcp_list_tools` → `webmcp_call_tool {name:"search_faq", args:{query:"WebMCP"}}`.

Resolves tools from, in order: native `document.modelContext` (hooked at document start; pass `reload:true` for pages loaded before the hook), [webmcp-packs](https://github.com/KevinBolcic/webmcp-packs) registry, WordPress WebMCP Bridge (`webmcpBridgeTools`), and declarative `<form toolname>` (fill + submit).

Tools: `webmcp_tabs`, `webmcp_navigate`, `webmcp_list_tools`, `webmcp_call_tool`. Node ≥ 22 (built-in WebSocket). Test: `node test/e2e.mjs` (headless Chrome against probull.si + grafline.eu).

Local-only by design: it drives whatever tab is open, as the logged-in user. MIT — PROBULL.
