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
s.postRecord=async(f,c)=>{out.push('post '+String(c.unique_id||c.record_id).split('::')[0]);if(c.index&&c.index.name==='bq_upload')recs.unshift({...JSON.parse(JSON.stringify(c)),uploaded:Date.now(),user_id:'u1'});return{record_id:'r'}};s.deleteRecords=async c=>{out.push('delete '+String(c.unique_id).split('::')[0]);return'ok'};
if(q.get('running')){const at=Date.now()-60000,id=(BigInt(at)*2000000n).toString(32).toUpperCase().padStart(13,'0')+':0000000000001',ev=[{type:'message_start',message:{role:'assistant',content:[]}},{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'This will take a few minutes. You can close the chat and come back.'}},{type:'content_block_stop',index:0},{type:'content_block_start',index:1,content_block:{type:'mcp_tool_use',id:'t1',name:'searchText',input:{}}}];
 const hist=s.forwardRequestHistory,follow=(o)=>{const p=new Promise(()=>{setTimeout(()=>o&&o.onStream&&ev.forEach((e,i)=>o.onStream('event: '+e.type+'\\ndata: '+JSON.stringify(e)+'\\n\\n',i+1,'poll')),200)});p.stop=()=>{};return p};
 s.forwardRequestHistory=async(p,o={})=>{const r=await hist(p,o);if(!p.status&&!o.fetchMore)r.list.unshift({id,created:at,updated:at,status:'running',stream:true,request_body:{messages:[{role:'user',content:'Add up every file'}]},poll:follow});return r};
 s.forwardRequestStatus=async(l)=>({list:l.map(()=>({id,status:'running',stream:true}))});s.forwardRequestRead=async()=>({id,status:'running',stream:true});s.forwardRequestStream=(i,o)=>follow(o)}
const real=s.util.request;s.util.request=async(u,d)=>{if(u==='get-signed-url'){if(d.request==='get-db'){out.push('url '+d.contentType);return{url:'x/y'}}if(d.check_existence)throw Object.assign(new Error('File already exists.'),{code:'EXISTS'});out.push('upload '+d.contentType);return{url:'http://w.test/store',fields:{}}}return real(u,d)};
BunnyQuery.init(s,'c',{mcpBaseUrl:'http://w.test/mcp'})</script>`;
const b = await chromium.launch({ executablePath: process.env.CHROME || process.env.HOME + '/.cache/ms-playwright/chromium-1140/chrome-linux/chrome' });
const open = async (q, width = 900, ctx = null) => {
    const p = ctx ? await ctx.newPage() : await b.newPage({ viewport: { width, height: 800 } }); p.errs = [];
    p.on('pageerror', (e) => p.errs.push(String(e).slice(0, 200)));
    await p.route('**/*', (r) => { const u = new URL(r.request().url()); if (u.hostname !== 'w.test') return r.abort(); if (files[u.pathname]) return r.fulfill({ body: files[u.pathname], contentType: u.pathname.endsWith('css') ? 'text/css' : 'text/javascript' }); if (u.pathname === '/') return r.fulfill({ body: html, contentType: 'text/html' }); return r.fulfill({ status: u.pathname === '/store' ? 200 : 404, body: '{}' }); });
    await p.goto('http://w.test/?' + q); return p;
};
const seen = (p) => p.evaluate(() => { const x = document.querySelector('.bq-messages'); const k = [...x.querySelectorAll('[data-row-key]')]; return { rows: k.length, messages: k.filter((e) => /(question|answer) \d/.test(e.innerText)).length, atEnd: Math.round(x.scrollHeight - x.scrollTop - x.clientHeight) < 5, pages: calls.filter((c) => c.k === 'page').length }; });
const T = {
    async 'Stop response stops the answer while its text is being typed, once, with a mouse and with a finger'() {
        const got = [];
        for (const touch of [false, false, false, true, true]) {
            const p = await open('n=0&chats=1&lag=50', touch ? 390 : 900); await p.waitForSelector('[data-row-key]'); await p.waitForTimeout(400);
            await p.evaluate(() => { window.cancels = 0; FK.skapi.cancelForwardRequest = async () => { cancels++; return { removed: false }; }; });
            await p.locator('textarea').first().fill('Add up'); await p.keyboard.press('Enter'); await p.waitForFunction(() => window.turn); await p.waitForTimeout(400);
            const gap = () => p.evaluate(() => { const x = [...document.querySelectorAll('.bq-stop-btn')].pop(), r = x.getBoundingClientRect(), l = x.parentNode.querySelector('.bq-activity-text').getBoundingClientRect(); return [x.innerText, r.top >= l.bottom, r.height >= 32, Math.round(r.left - x.parentNode.querySelector('.bq-loader').getBoundingClientRect().left), Math.round(r.top - l.bottom)].join(); }); const g0 = await gap();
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
        const say = (...l) => p.evaluate((l) => l.forEach((e) => turn.say(e)), l), look = () => p.evaluate(() => { const b = [...document.querySelectorAll('.bq-message.is-assistant')].pop(), w = b.querySelector('.bq-working'), d = w && w.querySelector('.bq-loader'); return { text: b.innerText.replace(/\s+/g, ' ').trim(), line: w ? w.querySelector('.bq-activity-text').innerText : '', moving: !!d && getComputedStyle(d).animationName === 'bq-pulse' && d.offsetWidth > 5, stop: !!b.querySelector('.bq-stop-btn') }; });
        const start = (index, content_block) => ({ type: 'content_block_start', index, content_block }), text = (index, text) => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
        await say({ type: 'message_start', message: { role: 'assistant', content: [] } }, start(0, { type: 'text', text: '' }), text(0, 'This will take a while. Let me go through every file.')); await p.waitForTimeout(3500); const writing = await look();
        await say({ type: 'content_block_stop', index: 0 }, start(1, { type: 'mcp_tool_use', id: 't1', name: 'searchText', input: {} }), { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":"settlement"}' } }, { type: 'content_block_stop', index: 1 }); await p.waitForTimeout(2200); const working = await look();
        if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
        await say(start(2, { type: 'mcp_tool_result', tool_use_id: 't1', content: [] }), { type: 'content_block_stop', index: 2 }, start(3, { type: 'text', text: '' }), text(3, 'The total is 42.'), { type: 'content_block_stop', index: 3 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }); await p.waitForTimeout(400);
        await p.evaluate(() => turn.done({ status: 'resolved', id: 'x1', in_queue: 0 })); await p.waitForTimeout(3500); const over = await look();
        return [/^This will/.test(working.text) && /Searching your files for "settlement"|Checking every page/.test(working.line) && working.moving && working.stop && writing.moving && /42/.test(over.text) && !over.line && !over.stop && !p.errs.length, { writing, working, over }, p.errs];
    },
    async 'the button that stops the reply has its name on it, under the line, in English and Korean, wide and narrow'() {
        const got = [], errs = [];
        for (const [lang, width] of [['en-US', 900], ['ko-KR', 390]]) {
            const ctx = await b.newContext({ locale: lang, viewport: { width, height: 800 } }), p = await open('n=0&chats=1&lag=50', width, ctx); await p.waitForSelector('[data-row-key]'); await p.waitForTimeout(500);
            await p.evaluate(() => { window.cancels = 0; FK.skapi.cancelForwardRequest = () => { cancels++; return new Promise((ok) => { window.letGo = () => ok({ removed: true }); }); }; const st = document.createElement('style'); st.textContent = 'button:hover{background:#0069d9;transform:translateY(-1px)}'; document.head.appendChild(st); });
            await p.locator('textarea').first().fill(lang === 'ko-KR' ? '매출을 모두 더해줘' : 'Add up every file'); await p.keyboard.press('Enter'); await p.waitForFunction(() => window.turn); await p.waitForTimeout(700);
            const look = () => p.evaluate(() => { const x = document.querySelectorAll('.bq-stop-btn'); if (x.length !== 1) return x.length; const r = x[0].getBoundingClientRect(), l = x[0].parentNode.querySelector('.bq-activity-text').getBoundingClientRect(), m = document.querySelector('.bq-messages').getBoundingClientRect(); return [x[0].innerText.trim(), r.top >= l.bottom, r.right <= m.right, document.querySelectorAll('.bq-cancel-wait-btn').length].join(); });
            const thinking = await look(); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/widget-${lang}-${width}-thinking.png` });
            await p.evaluate((t) => { turn.say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); turn.say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }); }, lang === 'ko-KR' ? '현재 자료에서 라온테크는 501호 임차인으로 나옵니다. 나머지 자료도 검색하겠습니다. 약 2분 걸립니다.' : 'Raon Tech rents unit 501. I am going on through all files, about 2 minutes.'); await p.waitForTimeout(3500);
            const text = await look(); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/widget-${lang}-${width}-text.png` });
            await p.locator('.bq-stop-btn').focus(); await p.evaluate(() => turn.say({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' More.' } })); await p.waitForTimeout(400);
            const kept = await p.evaluate(() => document.activeElement.className.includes('bq-stop-btn')); await p.locator('.bq-stop-btn').hover(); const own = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('.bq-stop-btn')); return c.transform === 'none' && c.backgroundColor !== 'rgb(0, 105, 217)'; });
            await p.locator('.bq-stop-btn').click(); await p.waitForTimeout(600); const stopping = await look();
            // what the eye gets: every opacity from the button up
            const seen = await p.evaluate(() => { let o = 1; for (let e = document.querySelector('.bq-stop-btn'); e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o >= 0.7; }); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/widget-${lang}-${width}-stopping.png` });
            await p.evaluate(() => letGo && letGo()); await p.waitForTimeout(600);
            got.push([thinking, text, stopping, await look(), [kept, own, seen, await p.evaluate(() => cancels)].join()]); errs.push(...p.errs); await ctx.close();
        }
        const want = (a, z) => [a + ',true,true,0', a + ',true,true,0', z + ',true,true,0', 0, 'true,true,true,1'];
        return [JSON.stringify(got) === JSON.stringify([want('Stop response', 'Stopping...'), want('응답 중지', '중지하는 중...')]), got, errs];
    },
    async 'a reload while the answer is being worked on: "this will take a few minutes" is still there'() {
        const got = [];
        for (const width of [900, 390]) {
            // the turn as the server has it: running, its text so far in the chunk store
            const p = await open('n=0&chats=1&lag=50&running=1', width); await p.waitForSelector('[data-row-key]'); await p.waitForFunction(() => /This will take/.test(document.querySelector('.bq-messages').innerText), null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(1500);
            got.push([await p.evaluate(() => { const b = [...document.querySelectorAll('.bq-message.is-assistant')].pop(), w = b.querySelector('.bq-working'); return { text: b.innerText.replace(/\s+/g, ' ').trim(), line: w ? w.querySelector('.bq-activity-text').innerText : '' }; }), p.errs.length]);
            // ... and after another tab: in every frame, not gone and typed again
            await p.evaluate(() => { window.torn = []; let v = 'visible'; Object.defineProperty(document, 'visibilityState', { get: () => v }); Object.defineProperty(document, 'hidden', { get: () => v === 'hidden' }); window.vis = (x) => { v = x; document.dispatchEvent(new Event('visibilitychange')); }; const f = () => { const b = [...document.querySelectorAll('.bq-message.is-assistant')].pop(), t = b ? b.innerText.replace(/\s+/g, ' ').trim() : ''; if (!/^This will take a few minutes. You can close the chat and come back./.test(t)) torn.push(t.slice(0, 40)); requestAnimationFrame(f); }; f(); vis('hidden'); });
            await p.waitForTimeout(1500); await p.evaluate(() => vis('visible')); await p.waitForTimeout(2500); got.at(-1).push(await p.evaluate(() => [torn.length, torn[0]])); await p.close();
        }
        return [got.every(([g, e, torn]) => /^This will take a few minutes/.test(g.text) && g.line && !e && !torn[0]), got, []];
    },
    async 'indexing is not in the chat, and nothing of it is read'() { const got = []; for (const q of ['n=5000&chats=2&lag=60', 'n=5000&chats=2&lag=60&who=u2', 'n=300&work=100&chats=2&lag=60']) { const p = await open(q); await p.waitForSelector('[data-row-key]'); await p.waitForTimeout(1200); const s = await seen(p); got.push([s.rows, s.messages, s.pages, s.atEnd, await p.evaluate(() => /index/i.test(document.querySelector('.bq-messages').innerText)), p.errs.length]); await p.close(); } return [got.every((g) => JSON.stringify(g) === '[4,4,0,true,false,0]'), got, []]; },
    async 'files sent earlier are one line each, where they were sent, that opens to their names'() {
        const p = await open('n=0&chats=3&up=1&lag=60', +process.env.WIDTH || 900); await p.waitForSelector('.bq-uploads'); await p.waitForTimeout(800);
        const rows = () => p.evaluate(() => [...document.querySelectorAll('.bq-messages [data-row-key]')].map((e) => e.classList.contains('bq-uploads') ? e.innerText.replace(/[\s↗]+/g, ' ').trim() : e.innerText.slice(0, 10).trim()));
        const shut = await rows(), y = () => p.evaluate(() => Math.round(document.querySelectorAll('.bq-uploads-head')[1].getBoundingClientRect().top)), y0 = await y(); await p.locator('.bq-uploads-head').nth(1).click(); await p.waitForTimeout(300);
        const y1 = await y(), opened = await rows(), focus = await p.evaluate(() => document.activeElement.className); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace('.png', '-up.png') });
        const title = await p.evaluate(() => document.querySelector('.bq-uploads li a').title), tab = p.context().waitForEvent('page', { timeout: 5000 }).then(() => true, () => false); await p.locator('.bq-uploads li a').first().click(); const went = await tab;
        await p.locator('.bq-uploads-head').nth(1).click(); await p.waitForTimeout(200); const again = await rows();
        return [JSON.stringify(shut) === JSON.stringify(['1 file uploaded ▶', 'question 0', 'answer 0 l', 'question 1', 'answer 1 l', '3 files'.replace('3', '2') + ' uploaded ▶', 'question 2', 'answer 2 l']) && opened[5] === '2 files uploaded ▶ b1.pdf b2.xlsx' && Math.abs(y1 - y0) <= 2 && /bq-uploads-head/.test(focus) && title === '/docs/b1.pdf' && went && JSON.stringify(again) === JSON.stringify(shut), { shut, opened, moved: y1 - y0, focus, title, went }, p.errs];
    },
    async 'an opened list of files has no scroll bar of its own, however long it is'() {
        const p = await open('n=0&chats=3&up=1&lag=60', +process.env.WIDTH || 900); await p.waitForSelector('.bq-uploads'); await p.waitForTimeout(800); await p.locator('.bq-uploads-head').nth(1).click(); await p.waitForTimeout(200);
        const over = await p.evaluate(() => { const ul = document.querySelector('.bq-uploads-files'), li = ul.children[0]; return [2, 12, 13, 200].map((n) => { ul.replaceChildren(...Array.from({ length: n }, () => li.cloneNode(true))); return ul.scrollHeight - ul.clientHeight; }); });
        return [over.every((x) => x === 0), over, p.errs];
    },
    async 'File already exists: says when it came and that it is indexed; replaced: upload, then the server clears, then it is indexed; names are not translated'() {
        const p = await open('n=0&chats=2&lag=50', 390); await p.waitForSelector('[data-row-key]');
        await p.setInputFiles('input[type=file]', { name: '노래.mp3의 사본', mimeType: '', buffer: Buffer.from('abc') }); await p.waitForSelector('.bq-attachment-name');
        // storage tells the date and the md5 of the stored file (engine stored_copy.ts)
        await p.route('**/x/y', (r) => r.fulfill({ status: 206, body: 'x', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'ETag, Last-Modified', ETag: '"0123456789abcdef0123456789abcdef"', 'Last-Modified': new Date(Date.UTC(2026, 11, 28, 6, 37)).toUTCString() } }));
        await p.evaluate(() => { const g = FK.skapi.getRecords; FK.skapi.getRecords = async (q, o) => (String(q.unique_id || '').startsWith('run::') && !out.includes('index') ? { list: [{ unique_id: q.unique_id, data: { status: 'done' } }], endOfList: true } : g(q, o)); });
        const tr = await p.evaluate(() => document.querySelector('.bq-attachment-name').getAttribute('translate'));
        await p.evaluate(() => { out.length = 0; }); await p.locator('.bq-send-btn, button[type=submit], button[aria-label*=Send]').first().click();
        await p.waitForFunction(() => /Uploaded/.test(document.querySelector('.bq-overwrite-when')?.textContent || ''), null, { timeout: 6000 }); const about = await p.evaluate(() => document.querySelector('.bq-overwrite-about').innerText.replace(/\s+/g, ' '));
        if (process.env.DIALOG) { await p.screenshot({ path: process.env.DIALOG + "-phone.png" }); await p.setViewportSize({ width: 1100, height: 800 }); await p.waitForTimeout(200); await p.screenshot({ path: process.env.DIALOG + "-desktop.png" }); }
        await p.locator('button', { hasText: 'Replace with the new version' }).first().click({ timeout: 6000 }); await p.waitForFunction(() => out.includes('index'), null, { timeout: 8000 }); await p.waitForTimeout(300);
        const o = await p.evaluate(() => out.slice()); const i = (x) => o.findIndex((y) => y.startsWith(x)); await p.waitForSelector('.bq-uploads'); const line = await p.evaluate(() => [document.querySelector('.bq-uploads-label').innerText, recs.filter((r) => /^upl::/.test(r.unique_id)).map((r) => r.data.files)]);
        return [tr === 'no' && /^Uploaded .*2026.* · Indexed Show file$/.test(about) && i('upload audio/mpeg') >= 0 && i('upload') < i('queued reset') && i('queued reset') < i('index') && i('delete') < 0 && JSON.stringify(line) === JSON.stringify(['1 file uploaded', [[line[1][0]?.[0]]]]) && /노래/.test(line[1][0][0]), { translate: tr, about, sent: o, line }, p.errs];
    },
};
const res = await Promise.all(Object.entries(T).map(async ([n, f]) => { try { return [n, ...(await f())]; } catch (e) { return [n, false, String(e).slice(0, 500), []]; } }));
for (const [n, ok, ...rest] of res) console.log((ok ? 'ok   ' : 'FAIL ') + n + '\n       ' + JSON.stringify(rest));
await b.close(); process.exit(res.every((r) => r[1]) ? 0 : 1);
