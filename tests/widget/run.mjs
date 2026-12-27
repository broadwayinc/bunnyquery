// The real widget in a browser on a made-up skapi (fake-skapi.js).   node tests/widget/run.mjs [bunnyquery.js]
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const noGrant = (s) => { if (s.split('mcpGrantNeedsRefresh(user)').length < 3) throw new Error('mcpGrantNeedsRefresh has moved'); return s.replace(/function mcpGrantNeedsRefresh\(user\)/, 'function __x(user)').replaceAll('mcpGrantNeedsRefresh(user)', 'false'); };
const files = { '/fk.js': fs.readFileSync(here + '/fake-skapi.js', 'utf8'), '/bq.js': noGrant(fs.readFileSync(process.argv[2] || root + '/bunnyquery.js', 'utf8')), '/bq.css': fs.readFileSync(root + '/bunnyquery.css', 'utf8') };
const html = `<!doctype html><meta charset=utf-8><link rel=stylesheet href=/bq.css><style>body{margin:0}#c{height:100vh}</style><div id=c></div>
<script>window.marked={parse:s=>'<p>'+s+'</p>',use(){},setOptions(){}}</script><script src=/fk.js></script><script src=/bq.js></script><script>
const s=FK.skapi,q=new URLSearchParams(location.search);s.service='svc1';s.owner='own1';s.version=()=>'2.9.8';window.out=[];
s.getConnectionInfo=async()=>({service:'svc1',owner:'own1',ai_agent:'claude#claude-sonnet-4-5',service_name:'B'});
s.forwardRequest=async(f,o)=>{const u=String(o.url);if(/index-reset/.test(u)){if(o.data.probe){out.push('probe');return{recreate:true}}out.push(o.queue?'queued reset':'reset');return o.queue?{id:'r'}:{path:o.data.path,removed:1}}
 out.push((JSON.stringify(o.data).includes('storage path')?'index':'chat'));return{id:'x'+out.length,status:'pending',poll:(o)=>new Promise((done)=>{if(o&&o.onStream)window.turn={say:(e)=>o.onStream('event: '+e.type+'\\ndata: '+JSON.stringify(e)+'\\n\\n',++window.seq,'socket'),done}})}};window.seq=0;s.forwardRequestFinalize=async()=>({});s.forwardRequestStream=async()=>({chunks:[]});
s.postRecord=async(f,c)=>{out.push('post '+String(c.unique_id||c.record_id).split('::')[0]);return{record_id:'r'}};s.deleteRecords=async c=>{out.push('delete '+String(c.unique_id).split('::')[0]);return'ok'};
const real=s.util.request;s.util.request=async(u,d)=>{if(u==='get-signed-url'){if(d.request==='get-db'){out.push('url '+d.contentType);return{url:'x/y'}}if(d.check_existence)throw Object.assign(new Error('File already exists.'),{code:'EXISTS'});out.push('upload '+d.contentType);return{url:'http://w.test/store',fields:{}}}return real(u,d)};
if(q.get('dead'))addFile('docs/file-7777.txt',Date.now()-30*864e5,'working');
BunnyQuery.init(s,'c',{mcpBaseUrl:'http://w.test/mcp'})</script>`;
const b = await chromium.launch({ executablePath: process.env.CHROME || process.env.HOME + '/.cache/ms-playwright/chromium-1140/chrome-linux/chrome' });
const open = async (q, width = 900) => {
    const p = await b.newPage({ viewport: { width, height: 800 } }); p.errs = [];
    p.on('pageerror', (e) => p.errs.push(String(e).slice(0, 200)));
    await p.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.hostname !== 'w.test') return r.abort(); if (files[u.pathname]) return r.fulfill({ body: files[u.pathname], contentType: u.pathname.endsWith('css') ? 'text/css' : 'text/javascript' }); if (u.pathname === '/') return r.fulfill({ body: html, contentType: 'text/html' }); return r.fulfill({ status: u.pathname === '/store' ? 200 : 404, body: '{}' }); });
    await p.goto('http://w.test/?' + q); return p;
};
const seen = (p) => p.evaluate(() => { const x = document.querySelector('.bq-messages'); const k = [...x.querySelectorAll('[data-row-key]')]; return { rows: k.length, messages: k.filter((e) => /(question|answer) \d/.test(e.innerText)).length, atEnd: Math.round(x.scrollHeight - x.scrollTop - x.clientHeight) < 5, pages: calls.filter((c) => c.k === 'page').length }; });
const T = {
    async 'the × stops the answer while its text is being typed, once, with a mouse and with a finger'() {
        const got = [];
        for (const touch of [false, false, false, true, true]) {
            const p = await open('n=0&chats=1&lag=50', touch ? 390 : 900); await p.waitForSelector('[data-row-key]'); await p.waitForTimeout(400);
            await p.evaluate(() => { window.cancels = 0; FK.skapi.cancelForwardRequest = async () => { cancels++; return { removed: false }; }; });
            await p.locator('textarea').first().fill('Add up'); await p.keyboard.press('Enter'); await p.waitForFunction(() => window.turn); await p.waitForTimeout(400);
            const gap = () => p.evaluate(() => { const x = [...document.querySelectorAll('.bq-cancel-wait-btn')].pop(); return Math.round(x.getBoundingClientRect().left - x.parentNode.querySelector('.bq-activity-text').getBoundingClientRect().right); }); const g0 = await gap();
            await p.evaluate(() => { turn.say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); turn.say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'word and '.repeat(110) } }); }); await p.waitForTimeout(700);
            const g1 = await gap(); const len = await p.evaluate(() => document.querySelector('.bq-working').parentNode.innerText.length);
            // pressed in the page itself, where the button is at that moment: the row moves down as the text grows
            await p.evaluate(async (touch) => { const x = document.querySelector('.bq-working button'), r = x.getBoundingClientRect(), o = { bubbles: true, pointerId: touch ? 7 : 1, pointerType: touch ? 'touch' : 'mouse', button: 0, clientX: r.x + 5, clientY: r.y + 5 }; x.dispatchEvent(new PointerEvent('pointerdown', o)); await new Promise((d) => setTimeout(d, 90)); window.rebuilt = !x.isConnected; (document.elementFromPoint(o.clientX, o.clientY) || document.body).dispatchEvent(new PointerEvent('pointerup', o)); }, touch); await p.waitForTimeout(300);
            got.push([await p.evaluate(() => [cancels, rebuilt]), g0 === g1, len, p.errs].flat(2)); await p.close();
        }
        return [got.every((g) => g[0] === 1 && g[1] === true && g[2] === true && g.length === 4), got, []];
    },
    async 'a turn that says "this will take a while" and works on keeps its progress line'() {
        const p = await open('n=0&chats=1&lag=50', +process.env.WIDTH || 900); await p.waitForSelector('[data-row-key]'); await p.waitForTimeout(600);
        await p.locator('textarea').first().fill('Add up every file'); await p.keyboard.press('Enter'); await p.waitForFunction(() => window.turn);
        const say = (...l) => p.evaluate((l) => l.forEach((e) => turn.say(e)), l), look = () => p.evaluate(() => { const b = [...document.querySelectorAll('.bq-message.is-assistant')].pop(), w = b.querySelector('.bq-working'), d = w && w.querySelector('.bq-loader'); return { text: b.innerText.replace(/\s+/g, ' ').trim(), line: w ? w.querySelector('.bq-activity-text').innerText : '', moving: !!d && getComputedStyle(d).animationName === 'bq-pulse' && d.offsetWidth > 5, stop: !!b.querySelector('.bq-cancel-wait-btn') }; });
        const start = (index, content_block) => ({ type: 'content_block_start', index, content_block }), text = (index, text) => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
        await say({ type: 'message_start', message: { role: 'assistant', content: [] } }, start(0, { type: 'text', text: '' }), text(0, 'This will take a while. Let me go through every file.')); await p.waitForTimeout(3500); const writing = await look();
        await say({ type: 'content_block_stop', index: 0 }, start(1, { type: 'mcp_tool_use', id: 't1', name: 'searchText', input: {} }), { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":"settlement"}' } }, { type: 'content_block_stop', index: 1 }); await p.waitForTimeout(2200); const working = await look();
        if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
        await say(start(2, { type: 'mcp_tool_result', tool_use_id: 't1', content: [] }), { type: 'content_block_stop', index: 2 }, start(3, { type: 'text', text: '' }), text(3, 'The total is 42.'), { type: 'content_block_stop', index: 3 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }); await p.waitForTimeout(400);
        await p.evaluate(() => turn.done({ status: 'resolved', id: 'x1', in_queue: 0 })); await p.waitForTimeout(3500); const over = await look();
        return [/^This will/.test(working.text) && /Searching your files for "settlement"|Checking every page/.test(working.line) && working.moving && working.stop && writing.moving && /42/.test(over.text) && !over.line && !over.stop && !p.errs.length, { writing, working, over }, p.errs];
    },
    async 'a bucket of 3000 files opens at the newest rows with one page read'() { const p = await open('n=3000&chats=2&lag=100'); await p.waitForSelector('.bq-index-group'); await p.waitForTimeout(1200); const s = await seen(p); return [s.rows <= 45 && s.pages === 1 && s.atEnd && !p.errs.length, s, p.errs]; },
    async 'files of another user do not read the whole table'() { const p = await open('n=5000&chats=2&lag=60&who=u2'); await p.waitForSelector('[data-row-key]'); await p.waitForTimeout(3000); const s = await seen(p); return [s.pages <= 2 && s.messages === 4, s, p.errs]; },
    async 'indexing that stopped a month ago is not called indexed'() { const p = await open('n=0&chats=0&dead=1&lag=50'); await p.waitForSelector('.bq-index-group'); const first = Date.now(), seen = new Set(); while (Date.now() - first < 12000) { seen.add(await p.evaluate(() => document.querySelector('.bq-index-group').innerText.trim().split(/[:\s]/)[0])); if (seen.has('Indexing')) break; await p.waitForTimeout(100); } if (seen.has('Indexed')) return [false, [...seen]]; const t = await p.evaluate(() => document.querySelector('.bq-index-group').innerText.replace(/\s+/g, ' ')); return [/failed/i.test(t) && /stopped/.test(t), t, 'after ' + (Date.now() - first) + ' ms', p.errs]; },
    async 'Overwrite: upload, then the server clears, then it is indexed; names are not translated'() {
        const p = await open('n=0&chats=2&lag=50', 390); await p.waitForSelector('[data-row-key]');
        await p.setInputFiles('input[type=file]', { name: '노래.mp3의 사본', mimeType: '', buffer: Buffer.from('abc') }); await p.waitForSelector('.bq-attachment-name');
        const tr = await p.evaluate(() => document.querySelector('.bq-attachment-name').getAttribute('translate'));
        await p.evaluate(() => { out.length = 0; }); await p.locator('.bq-send-btn, button[type=submit], button[aria-label*=Send]').first().click();
        await p.locator('button', { hasText: 'Overwrite' }).first().click({ timeout: 6000 }); await p.waitForFunction(() => out.includes('index'), null, { timeout: 8000 }); await p.waitForTimeout(300);
        const o = await p.evaluate(() => out.slice()); const i = (x) => o.findIndex((y) => y.startsWith(x));
        return [tr === 'no' && i('upload audio/mpeg') >= 0 && i('upload') < i('queued reset') && i('queued reset') < i('index') && i('delete') < 0, { translate: tr, sent: o }, p.errs];
    },
};
const res = await Promise.all(Object.entries(T).map(async ([n, f]) => { try { return [n, ...(await f())]; } catch (e) { return [n, false, String(e).slice(0, 500), []]; } }));
for (const [n, ok, ...rest] of res) console.log((ok ? 'ok   ' : 'FAIL ') + n + '\n       ' + JSON.stringify(rest));
await b.close(); process.exit(res.every((r) => r[1]) ? 0 : 1);
