// End-to-end: headless Chrome on a temp port → MCP server over stdio → list + call live tools on probull.si (packs) and grafline.eu (WP Bridge).
import { spawn } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import assert from 'node:assert';
const PORT = '9444', dir = mkdtempSync(join(tmpdir(), 'webmcp-cdp-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 2500));
const srv = spawn('node', [new URL('../server.mjs', import.meta.url).pathname], { env: { ...process.env, WEBMCP_CDP_PORT: PORT }, stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', waiters = {}; srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) !== -1) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiters[m.id]?.(m); } });
let id = 0; const rpc = (method, params) => new Promise(res => { const i = ++id; waiters[i] = res; srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
const call = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); const t = r.result.content[0].text; assert.ok(!r.result.isError, t); try { return JSON.parse(t); } catch { return t; } };
try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18' }); assert.strictEqual(init.result.serverInfo.name, 'webmcp-cdp');
  assert.strictEqual((await rpc('tools/list', {})).result.tools.length, 4);
  await call('webmcp_navigate', { url: 'https://probull.si/ai-ready/' });
  const l = await call('webmcp_list_tools', {}); const names = l.tools.map(t => t.name);
  console.log('probull.si tools:', names.join(', '));
  for (const n of ['get_site_info', 'search_faq', 'request_quote', 'get_pricing', 'check_ai_readiness', 'check_website_ai_readiness']) assert.ok(names.includes(n), 'missing ' + n);
  const faq = await call('webmcp_call_tool', { name: 'search_faq', args: { query: 'WebMCP' } }); assert.ok(faq.found >= 1);
  const price = await call('webmcp_call_tool', { name: 'get_pricing', args: {} }); assert.strictEqual(price.pricing[0].tier, 'Start');
  const chk = await call('webmcp_call_tool', { name: 'check_ai_readiness', args: { url: 'grafline.eu' } }); assert.ok(chk.score > 0); console.log('check grafline.eu →', chk.score, chk.grade, 'webmcp:', chk.webmcp);
  await call('webmcp_navigate', { url: 'https://grafline.eu/' });
  await new Promise(r => setTimeout(r, 2500));
  const g = await call('webmcp_list_tools', {}); const gn = g.tools.map(t => t.name); console.log('grafline.eu tools:', gn.length, '→', gn.slice(0, 6).join(', '), '…');
  assert.ok(gn.includes('recommend_gifts') && gn.includes('woo_search_products'));
  const s = await call('webmcp_call_tool', { name: 'woo_search_products', args: { keyword: 'skodelica', limit: 3 } }); console.log('woo_search_products →', JSON.stringify(s).slice(0, 160));
  console.log('E2E OK');
} finally { srv.kill(); chrome.kill(); }
