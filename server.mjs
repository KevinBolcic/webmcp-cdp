#!/usr/bin/env node
/* webmcp-cdp — zero-dependency MCP server (stdio) that lets Claude Code call WebMCP tools in a running Chrome via the DevTools protocol.
 * Chrome must run with --remote-debugging-port (default 9222): see chrome-debug.sh.
 * Calls resolve in this order inside the page: WebMCPPacks.call → webmcpBridgeTools.call (WP plugin) → __webmcpRegistry (hook installed
 * by this server; needs a reload) → declarative <form toolname> fill+submit.
 * ponytail: single tab at a time, no auth; local-only tool. */
import { createInterface } from 'node:readline';

const PORT = process.env.WEBMCP_CDP_PORT || '9222';
const HOST = `http://127.0.0.1:${PORT}`;
let ws = null, wsTab = null, msgId = 0; const pending = new Map();

const HOOK = `(()=>{if(window.__webmcpHooked)return;window.__webmcpHooked=1;window.__webmcpRegistry={};
const wrap=(mc)=>{if(!mc||mc.__hooked)return;mc.__hooked=1;const rt=mc.registerTool&&mc.registerTool.bind(mc),pc=mc.provideContext&&mc.provideContext.bind(mc);
if(rt)mc.registerTool=(t,o)=>{try{window.__webmcpRegistry[t.name]=t}catch(e){}return rt(t,o)};
if(pc)mc.provideContext=(c)=>{try{(c&&c.tools||[]).forEach(t=>window.__webmcpRegistry[t.name]=t)}catch(e){}return pc(c)}};
wrap(document.modelContext);wrap(navigator.modelContext);})();`;

async function tabs() { const r = await fetch(`${HOST}/json`).catch(() => null); if (!r || !r.ok) throw new Error(`Chrome not reachable on ${HOST} (start it with --remote-debugging-port=${PORT})`); return (await r.json()).filter(t => t.type === 'page'); }
async function pick(tab) {
  const list = await tabs(); if (!list.length) throw new Error('no page tabs');
  if (!tab) return list[0];
  const t = list.find(t => t.id === tab || t.url.includes(tab) || t.title.includes(tab));
  if (!t) throw new Error(`tab not found: ${tab}`);
  return t;
}
async function connect(tab) {
  const t = await pick(tab);
  if (ws && wsTab === t.id && ws.readyState === 1) return;
  if (ws) { try { ws.close(); } catch {} }
  ws = new WebSocket(t.webSocketDebuggerUrl); wsTab = t.id;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
  ws.onclose = () => { ws = null; };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
  await evalJs(HOOK);
}
function cdp(method, params = {}) { return new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error(`timeout ${method}`)); } }, 60000); }); }
async function evalJs(expression) {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function waitLoad(ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evalJs('document.readyState') === 'complete') { await new Promise(r => setTimeout(r, 400)); return; } await new Promise(r => setTimeout(r, 200)); }
}

const LIST = `(async()=>{const mc=document.modelContext||navigator.modelContext;const out={url:location.href,native:!!(mc&&mc.registerTool),tools:[]};const seen=new Set();
const add=(t,src)=>{if(!t||!t.name||seen.has(t.name))return;seen.add(t.name);out.tools.push({name:t.name,description:t.description||'',inputSchema:t.inputSchema||{type:'object',properties:{}},annotations:t.annotations||{},source:src})};
try{if(mc&&mc.getTools){(await mc.getTools()).forEach(t=>add(t,'native'))}}catch(e){out.getToolsError=String(e)}
if(window.WebMCPPacks)WebMCPPacks.list().forEach(t=>add(t,'packs'));
if(window.webmcpBridgeTools)Object.keys(webmcpBridgeTools.tools).forEach(n=>add(Object.assign({name:n},webmcpBridgeTools.tools[n]),'wp-bridge'));
Object.values(window.__webmcpRegistry||{}).forEach(t=>add(t,'hook'));
document.querySelectorAll('form[toolname]').forEach(f=>{const props={};f.querySelectorAll('input[name],select[name],textarea[name]').forEach(i=>{if(i.type==='hidden'||i.type==='submit')return;props[i.name]={type:'string',description:i.getAttribute('toolparamdescription')||i.placeholder||''}});add({name:f.getAttribute('toolname'),description:f.getAttribute('tooldescription')||'',inputSchema:{type:'object',properties:props}},'declarative')});
return out})()`;

const CALL = (name, args) => `(async()=>{const a=${JSON.stringify(args || {})};const n=${JSON.stringify(name)};const txt=v=>typeof v==='string'?v:JSON.stringify(v);
if(window.WebMCPPacks&&WebMCPPacks.tools[n])return txt(await WebMCPPacks.call(n,a));
if(window.webmcpBridgeTools&&webmcpBridgeTools.tools[n])return txt(await webmcpBridgeTools.call(n,a));
const r=(window.__webmcpRegistry||{})[n];if(r&&r.execute){const v=await r.execute(a,{signal:new AbortController().signal});return txt(v&&v.content?v.content.map(c=>c.text||'').join('\\n'):v)}
const f=document.querySelector('form[toolname='+JSON.stringify(n)+']');if(f){Object.keys(a).forEach(k=>{const el=f.querySelector('[name='+JSON.stringify(k)+']');if(el){el.value=a[k];el.dispatchEvent(new Event('input',{bubbles:true}))}});if(f.hasAttribute('toolautosubmit')){f.requestSubmit();return 'form submitted'}return 'form filled (no toolautosubmit) — user must click submit'}
throw new Error('tool not callable: '+n+' (if it is a native tool registered before the hook, call again with reload=true)')})()`;

const TOOLS = [
  { name: 'webmcp_tabs', description: 'List open Chrome tabs (id, title, url) reachable over the DevTools port.', inputSchema: { type: 'object', properties: {} } },
  { name: 'webmcp_navigate', description: 'Open a URL in a tab (default: first tab) and wait for load.', inputSchema: { type: 'object', properties: { url: { type: 'string' }, tab: { type: 'string', description: 'tab id / url or title substring' } }, required: ['url'] } },
  { name: 'webmcp_list_tools', description: 'List WebMCP tools the current page exposes (native document.modelContext, webmcp-packs, WordPress WebMCP Bridge, declarative forms).', inputSchema: { type: 'object', properties: { tab: { type: 'string' }, reload: { type: 'boolean', description: 'reload the page first so the registration hook captures native tools' } } } },
  { name: 'webmcp_call_tool', description: 'Call a WebMCP tool on the current page with JSON arguments; returns the tool result text.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, args: { type: 'object' }, tab: { type: 'string' }, reload: { type: 'boolean' } }, required: ['name'] } },
];

async function run(name, a = {}) {
  if (name === 'webmcp_tabs') return (await tabs()).map(t => ({ id: t.id, title: t.title, url: t.url }));
  await connect(a.tab);
  if (name === 'webmcp_navigate') { await cdp('Page.navigate', { url: a.url }); await waitLoad(); return { url: await evalJs('location.href'), title: await evalJs('document.title') }; }
  if (a.reload) { await cdp('Page.reload'); await waitLoad(); }
  if (name === 'webmcp_list_tools') return await evalJs(LIST);
  if (name === 'webmcp_call_tool') return await evalJs(CALL(a.name, a.args));
  throw new Error('unknown tool ' + name);
}

// --- minimal MCP over stdio (JSON-RPC 2.0, newline-delimited)
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
createInterface({ input: process.stdin }).on('line', async line => {
  let req; try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'webmcp-cdp', version: '0.1.0' } } });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/call') {
    try { const r = await run(params.name, params.arguments || {}); send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r, null, 1) }] } }); }
    catch (e) { send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true } }); }
    return;
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } });
});
