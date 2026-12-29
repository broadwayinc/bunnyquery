// What broke for users in 1.24.0 - 1.28.6, one check each, so it cannot come back unnoticed.
//   node tests/engine.test.cjs [engine.cjs] [name part]      a released engine as the first argument shows what it had wrong
const assert = require('assert'), path = require('path'), fs = require('fs');
const E = require(path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist', 'engine.cjs')));
const DEV = path.resolve(__dirname, '..', '..');
const HOUR = 3600e3, now = Date.now();
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const eq = assert.deepStrictEqual;

// ---------------------------------------------------------------- file names (1.25.1, 1.28.6)
test('a copy is read as the file it is, in any language', () => {
    for (const [n, ext] of [['비용.xls의 사본', 'xls'], ['a.PDF (1)', 'pdf'], ['a.tar.gz', 'gz'], ['a.b/c', ''], ['report.xls copy', 'xls'], ['노래.mp3의 사본', 'mp3'], ['noext', '']]) eq(E.fileExt(n), ext, n);
    eq(E.mediaFileKind('노래.mp3의 사본'), 'audio');
    eq(E.mimeTypeOfName('노래.mp3의 사본'), 'audio/mpeg');
    eq(E.mimeTypeOfName('constructor'), null); eq(E.mimeTypeOfName('a.constructor'), null);
});
test('a picture is sent under its whole address', () => {
    eq(E.imageUrlsIn('see https://x.y/Lace.jpg_q50.jpg?v=1 and (https://x.y/b.png).'), ['https://x.y/Lace.jpg_q50.jpg?v=1', 'https://x.y/b.png']);
});
test('engine, MCP and worker know the same file types', () => {
    const mcp = path.join(DEV, 'mcp/cloud-import/content-types.js'), worker = path.join(DEV, 'infra/admin/connect/client_secret_key_request_worker/media_index.py');
    if (!fs.existsSync(mcp) || !fs.existsSync(worker)) return 'skipped: mcp / infra are not beside this folder';
    const py = fs.readFileSync(worker, 'utf8');
    const { knownTypeOf } = require(mcp);
    const named = [...fs.readFileSync(mcp, 'utf8').split('module.exports')[0].matchAll(/['\s]([a-z0-9]+)'?: '(?:[a-z]+\/)/g)].map((m) => m[1]);
    assert(named.length > 40);
    for (const kind of ['VIDEO', 'AUDIO']) {
        const list = [...py.split(`MEDIA_${kind}_EXTS = frozenset((`)[1].split('))')[0].matchAll(/^[^#\n]*/gm)].join(' ').match(/"([a-z0-9]+)"/g).map((s) => s.slice(1, -1));
        assert(list.length > 10);
        for (const ext of list) {
            eq(E.mediaFileKind('a.' + ext), kind.toLowerCase(), 'engine misses .' + ext);
            assert.match(String(E.mimeTypeOfName('a.' + ext)), new RegExp('^' + kind.toLowerCase()), 'no type for .' + ext);
        }
    }
    for (const ext of named) eq(E.mimeTypeOfName('a.' + ext), knownTypeOf('a.' + ext), '.' + ext);
    const mcpName = require(path.join(DEV, 'mcp/file-name.js')).plainFileName;
    for (const n of ['비용.xls의 사본', 'a.pdf (1)', 'a.b/c.d e', 'x', 'a.jpg_q50.jpg']) eq(E.plainFileName(n), mcpName(n), n);
});

// ---------------------------------------------------------------- the question (1.28.2, 1.28.4)
test('what an answer used is never told in its own words, so a model does not write such a note instead of searching', () => {
    const _retrieval = { files: ['a/lease.pdf'], tables: [], accessGroups: [], hits: [], tools: ['searchText'], web: false, source: 'tools' };
    const fake = '[Retrieval note, not shown to the user: this turn used files b.pdf | tools searchText]';
    for (const platform of ['claude', 'openai', 'gemini', 'grok']) {
        const m = E.buildBoundedChatMessages({ platform, systemPrompt: 's', projectId: 'p', history: [{ role: 'user', content: 'q1\n\nAttached files:\n- [a.pdf](db:a.pdf)' }, { role: 'assistant', content: 'a1', _retrieval }, { role: 'user', content: 'q2' }] }).messages;
        eq(m.map((x) => x.role), ['user', 'assistant', 'user']); assert.match(m[0].content, /q1[^]*lease\.pdf[^]*searchText/); eq(m[1].content, 'a1'); eq(m[2].content, 'q2');
    }
    // names STARTING with a text are no file: that text was shown as a link to one
    const ids = (input) => E.extractRetrievalNote({ content: [{ type: 'mcp_tool_use', id: '1', name: 'getUniqueId', input }] }).files;
    eq(ids({ unique_id: 'src::2층', condition: 'gte' }), []); eq(ids({ unique_id: 'src::2층 a.pdf' }), ['2층 a.pdf']);
    eq(E.extractClaudeText({ content: [{ type: 'text', text: 'The rent.\n\n' + fake }] }), 'The rent.');
    eq(E.extractOpenAIText({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'The rent.\n\n' + fake + '\n' }] }] }).trim(), 'The rent.');
});
test('under an answer stand only the files it names, with the page it names', () => {
    const H = (path, page, sheet) => ({ path, page, ...(sheet && { sheet }) });
    const hits = [H('A/lease.pdf', 3), H('A/lease.pdf', 7), H('B/lease.pdf', 7), H('2024 lease.pdf', 2), H('old/price.pdf', 7), H('q.xlsx', 1, '총괄'), H('q.xlsx', 2, '상세'), H('계약서.pdf', 4), H('x1.pdf', 1), H('x2.pdf', 1), H('late.pdf', 9)];
    const claude = (text) => ({ content: [{ type: 'mcp_tool_use', id: '1', name: 'searchText', input: { query: 'rent' } }, { type: 'mcp_tool_result', tool_use_id: '1', content: [{ type: 'text', text: JSON.stringify({ message: 'm', content: JSON.stringify({ hits, other_matching_files: [{ path: 'more.pdf' }] }) }) }] }, { type: 'mcp_tool_use', id: '2', name: 'readFileContent', input: { path: 'docs/read.docx' } }, { type: 'text', text }] });
    const openai = (text) => ({ output: [{ type: 'mcp_call', name: 'searchText', arguments: '{}', output: JSON.stringify({ hits, other_matching_files: [{ path: 'more.pdf' }] }) }, { type: 'mcp_call', name: 'readFileContent', arguments: '{"path":"docs/read.docx"}', output: '' }, { type: 'message', content: [{ type: 'output_text', text }] }] });
    for (const [text, want] of [
        ['The rent is 5 (price.pdf, page 7).', ['old/price.pdf|price.pdf p.7']],
        ['I found nothing about that.', []],
        ['See 2024 lease.pdf, p. 2.', ['2024 lease.pdf|2024 lease.pdf p.2']],
        ['[lease.pdf](db:A/lease.pdf), pages 3 and 7', ['A/lease.pdf|lease.pdf p.3', 'A/lease.pdf|lease.pdf p.7']],
        ['[lease.pdf](db:A/lease.pdf) has 40 pages.', ['A/lease.pdf|lease.pdf']],
        ['계약서.pdf에서 4쪽에 있습니다.', ['계약서.pdf|계약서.pdf p.4']],
        ['계약서.pdf'.normalize('NFD') + ' 4페이지', ['계약서.pdf|계약서.pdf p.4']],
        ['q.xlsx, sheet 총괄', ['q.xlsx|q.xlsx · 총괄']],
        ['On page 9 of late.pdf; and **read.docx**.', ['late.pdf|late.pdf p.9', 'docs/read.docx|read.docx']],
        ['x1.pdf (page 1), then page 9 of late.pdf', ['x1.pdf|x1.pdf p.1', 'late.pdf|late.pdf p.9']],
        ['more.pdf matches too, xx1.pdf does not exist', ['more.pdf|more.pdf']],
        ['[00:01:02](db:rec/talk.mp4#t=62)', ['rec/talk.mp4|talk.mp4']],
        ['To delete: `2층 나래무역.pdf` (path: `src::2층 나래무역.pdf`)', ['2층 나래무역.pdf|2층 나래무역.pdf']],
        ['Path: src::2층 나래무역.pdf is one, src::b.pdf and src::c.pdf are others.', ['b.pdf|b.pdf', 'c.pdf|c.pdf']],
        ['[a](db:n%20(1).pdf)', ['n (1).pdf|n (1).pdf']],
    ]) for (const body of [claude(text), openai(text)]) eq(E.citationsFor(E.extractRetrievalNote(body, text)).map((c) => c.path + '|' + c.label), want, text);
    // the review before 1.32.0: hits given as "path page" or "path/sheet name"
    const cited = (list, text, extra = []) => E.citationsFor(E.extractRetrievalNote({ content: [{ type: 'mcp_tool_use', id: '1', name: 'searchText', input: {} }, { type: 'mcp_tool_result', tool_use_id: '1', content: [{ type: 'text', text: JSON.stringify({ hits: list.map(([path, page, sheet]) => H(path, page, sheet)) }) }] }, ...extra, { type: 'text', text }] }, text)).map((c) => c.path.normalize('NFC') + (c.label.normalize('NFC').split(c.path.normalize('NFC').split('/').pop())[1] || ''));
    const ab = [['a.pdf', 3], ['a.pdf', 7], ['b.pdf', 7]], both = ['a.pdf p.3', 'b.pdf p.7'], xl = [['q.xlsx', 1, '총괄'], ['q.xlsx', 2, '상세'], ['r.xlsx', 1, '상세']], wrong = [], one = [['lease.pdf', 2], ['lease.pdf', 3], ['lease.pdf', 7]];
    for (const [list, text, want] of [
        [one, 'lease.pdf: P20261229000012345', ['lease.pdf']], [[['合同.pdf', 3], ['合同.pdf', 7]], '合同.pdf（第440301202312345678号）', ['合同.pdf']],
        [ab, '[page 3](db:a.pdf) and the deposit 10 [page 7](db:b.pdf)', both], [ab, '보증금 [3쪽](db:a.pdf), 월세 [7쪽](db:b.pdf)', both],
        [ab, '1. Rent\n- Source: a.pdf\n- Page: 3\n2. Deposit\n- Page 7, b.pdf', both], [ab, 'a.pdf, page 3; page 7, b.pdf', both],
        [ab, 'Page 3 (a.pdf): x. 7쪽(b.pdf): y', both], [ab, 'a.pdf, page 3 says x. Deposit is on page 7 (b.pdf).', both], [ab, 'a.pdf p.3, b.pdf p.7', both],
        [ab, 'a.pdf page 3 (b.pdf page 7)', both], [ab, '3쪽의 a.pdf', ['a.pdf p.3']], [ab, 'The rent is on page 3.\nSource: a.pdf', ['a.pdf p.3']],
        [ab, '| File | Page |\n|---|---|\n| a.pdf | 3 |\n| b.pdf | 7 |', both], [ab, '| Page | File |\n|---|---|\n| 3 | a.pdf |\n| 7 | b.pdf |', both],
        [xl, 'In the 총괄 sheet of q.xlsx it is 5; the 상세 sheet of r.xlsx says 6.', ['q.xlsx · 총괄', 'r.xlsx · 상세']], [[['q.xlsx', 1, '1'], ['q.xlsx', 2, '2']], 'q.xlsx, sheet 2: total 1 item', ['q.xlsx · 2']],
        [one, '_lease.pdf, page 3_', ['lease.pdf p.3']], [[['2024-03 lease.pdf', 3]], '2024\u201103 lease.pdf, page 3', ['2024-03 lease.pdf p.3']],
        [[["Bob's lease.pdf", 3]], 'Bob\u2019s lease.pdf p.3', ["Bob's lease.pdf p.3"]], [[['R&D plan.pdf', 3]], 'R&amp;D plan.pdf', ['R&D plan.pdf']],
        [one, 'The id starts with "src::" and then the path of report.pdf', []], [one, 'src::https://ex.com/policy and also report.pdf', []], [[['임대차 계약서 (2층).pdf', 1]], 'src::임대차 계약서 (2층).pdf 입니다', ['임대차 계약서 (2층).pdf']],
        [[['2024.03.15 계약서.pdf', 1]], '- src::2024.03.15 계약서.pdf', ['2024.03.15 계약서.pdf']], [[['合同.pdf', 3], ['合同.pdf', 7]], '根据《合同.pdf》第3条，押金为两个月（第7页）。', ['合同.pdf p.7']],
        [one, 'lease.pdf, page 7, 2 months of deposit', ['lease.pdf p.7']], [[['계약서.pdf', 3], ['계약서.pdf', 12]], '계약서.pdf (총 12페이지) 3페이지', ['계약서.pdf p.3']],
        ...['page no. 3', 'Pg. 3', 'page **3**', '(page: 3)', 'S. 3', 'страница 3'].map((p) => [one, 'lease.pdf ' + p, ['lease.pdf p.3']]), [[['A/2nd floor (1).pdf', 3]], '[Rent](db:A/2nd%20floor%20%281%29.pdf), page 3', ['A/2nd floor (1).pdf p.3']],
        [[['A/lease.pdf', 3], ['B/lease.pdf', 7]], 'lease.pdf, page 3', ['A/lease.pdf p.3']], [[['R/2023/lease.pdf', 3], ['R/2024/lease.pdf', 3]], '2024/lease.pdf, page 3', ['R/2024/lease.pdf p.3']],
        [[['A/lease.pdf', 3]], 'In `B/lease.pdf` the rent is 5.', []], [[['A/lease.pdf', 3]], '[lease.pdf](db:lease.pdf), page 3', ['A/lease.pdf p.3']], [[['계약서.pdf'.normalize('NFD'), 4]], '[계약서.pdf](db:계약서.pdf) 4쪽', ['계약서.pdf p.4']],
        [ab, '- 3쪽: 월세 5 (a.pdf)\n- 7쪽: 보증금 6 (b.pdf)', both], [ab, 'Rent 5 (p. 3).\nSource: a.pdf\n\nDeposit 10 (p. 7).\nSource: b.pdf', both], [ab, '월세 5 (3쪽)\n출처: a.pdf\n\n보증금 10 (7쪽)\n출처: b.pdf', both],
        [[...ab, ['b.pdf', 9], ['c.pdf', 9]], 'p.3 a.pdf, p.7 b.pdf, p.9 c.pdf', [...both, 'c.pdf p.9']], [ab, '## a.pdf\n\nRent (page 3)\n\n## b.pdf\n\nDeposit (page 7)', both], [ab, 'Source: a.pdf\nPage: 3\nSource: b.pdf\nPage: 7', both],
        [[['q.xlsx', 1, '매출'], ['q.xlsx', 2, '요약']], '2024년 매출은 5원입니다 (q.xlsx, 시트 요약).', ['q.xlsx · 요약']], [[['q.xlsx', 1, '매출'], ['q.xlsx', 2, '매출 상세']], 'q.xlsx, sheet 매출 상세', ['q.xlsx · 매출 상세']],
        [[['q.xlsx', 1, '매출'], ['q.xlsx', 2, '요약']], 'q.xlsx, sheets 매출 and 요약', ['q.xlsx · 매출', 'q.xlsx · 요약']], [[['q.xlsx', 1, '매출']], '매출 (q.xlsx)', ['q.xlsx · 매출']],
        [[['부속합의서.pdf', 1], ['계약서.pdf', 1]], '출처: 계약서.pdf/부속합의서.pdf', ['계약서.pdf', '부속합의서.pdf']], [[['계약(2023)/lease.pdf', 3], ['계약(2024)/lease.pdf', 3]], '`계약(2024)/lease.pdf`, 3쪽', ['계약(2024)/lease.pdf p.3']],
        [one, 'lease.pdf 3\uff5e5쪽', ['lease.pdf p.3']], [[['lease.pdf', 3], ['lease.pdf', 40]], 'lease.pdf는 40페이지 문서입니다. 임대료는 3페이지에 있습니다.', ['lease.pdf p.3']], [[['lease.pdf', 3], ['lease.pdf', 12]], 'lease.pdf (3/12페이지)', ['lease.pdf p.3']], [one, 'lease.pdf page 3 and 7', ['lease.pdf p.3', 'lease.pdf p.7']],
        [Array.from({ length: 50 }, (_, i) => ['m.pdf', i + 10]), 'm.pdf, pages 10-60', Array.from({ length: 8 }, (_, i) => 'm.pdf p.' + (i + 10))],
    ]) { const got = cited(list, text); if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push([text, got, want]); }
    eq(wrong, []);
    const rows = [{ type: 'mcp_tool_use', id: '2', name: 'getRecords', input: {} }, { type: 'mcp_tool_result', tool_use_id: '2', content: [{ type: 'text', text: JSON.stringify({ message: 'm', content: JSON.stringify({ list: [{ reference: 'src::A/q.xlsx' }] }) }) }] }];
    eq(cited(one, 'The total is 5 (calculated from q.xlsx, sheet 총괄).', rows), ['A/q.xlsx']);
    // GPT Test, 2026-12-29: "2023년 1월.xlsx was not found" stood over a link to it; and Korean names come escaped from OpenAI
    const esc = (v) => JSON.stringify(v).replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')), gpt = (name, args, inner, text) => E.citationsFor(E.extractRetrievalNote({ output: [{ type: 'mcp_call', name, arguments: JSON.stringify(args), output: esc({ message: 'm', content: esc(inner) }) }, { type: 'message', content: [{ type: 'output_text', text }] }] }, text)).map((c) => c.path);
    const gone = { status: 'unknown_file', path: '2023년 1월.xlsx', message: 'No file with that storage path exists in this project ("src::2023년 1월.xlsx"): the path is wrong, or the file was never uploaded.' };
    eq(gpt('searchText', { path: '2023년 1월.xlsx' }, gone, '**2023년 1월.xlsx** 파일을 찾지 못했습니다.'), []);
    eq(gpt('searchText', { path: '2023년 1월.xlsx' }, { hits: [] }, '2023년 1월.xlsx에는 그 내용이 없습니다.'), ['2023년 1월.xlsx']);
    eq(gpt('getRecords', { table_name: 't' }, { list: [{ reference: 'src::유통/2023년 1월.xlsx' }] }, '합계는 5원입니다 (2023년 1월.xlsx).'), ['유통/2023년 1월.xlsx']);
    // a call that failed: what it asked for, and what its error names, is no source; a later read of it is
    const calls = (list, text) => E.citationsFor(E.extractRetrievalNote({ content: [...list.flatMap(([name, input, out, is_error], i) => [{ type: 'mcp_tool_use', id: 'c' + i, name, input }, { type: 'mcp_tool_result', tool_use_id: 'c' + i, is_error, content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] }]), { type: 'text', text }] }, text)).map((c) => c.path);
    eq(calls([['readFileContent', { path: 'b.pdf' }, 'The file could not be read.', true]], 'b.pdf could not be read.'), []); eq(calls([['getRecords', { unique_id: 'src::b.pdf' }, 'NOT_EXISTS', true]], 'There is no b.pdf.'), []);
    eq(calls([['postRecords', { list: [] }, '"src::c.pdf" was refused', true]], 'c.pdf was not saved.'), []); eq(calls([['searchText', { path: 'a "x" b.pdf' }, { status: 'unknown_file', message: 'No file with that storage path exists in this project ("src::a "x" b.pdf")' }]], 'a "x" b.pdf was not found'), []);
    eq(calls([['readFileContent', { path: 'b.pdf' }, 'timeout', true], ['readFileContent', { path: 'b.pdf' }, 'the text']], 'b.pdf says 5.'), ['b.pdf']); eq(calls([['readFileContent', { path: 'b.pdf' }, 'timeout', true], ['getRecords', { table_name: 't' }, { list: [{ reference: 'src::b.pdf' }] }]], 'b.pdf says 5.'), ['b.pdf']);
    // ... and a file read well stays a source when a later call on it fails; a Mac writes its Korean name decomposed
    const good = ['readFileContent', { path: 'b.pdf' }, 'the text'], late = ['readFileContent', { path: 'b.pdf' }, 'timeout', true], mac = '정산.xlsx'.normalize('NFD');
    for (const list of [[good, late], [['getRecords', { table_name: 't' }, { list: [{ reference: 'src::b.pdf' }] }], late], [['queryGrid', { files: ['b.pdf'] }, { by_file: [{ file: 'b.pdf' }] }], ['queryGrid', { files: ['b.pdf'] }, 'no such column', true]], [late, good, late]]) eq(calls(list, 'b.pdf says 5.'), ['b.pdf'], JSON.stringify(list));
    eq(calls([['readFileContent', { path: '정산.xlsx' }, 'NOT_EXISTS', true], ['getRecords', { table_name: 't' }, { list: [{ reference: 'src::' + mac }] }]], '정산.xlsx: 5').length, 1);
    eq(calls([['queryGrid', { files: ['no.xlsx'] }, { message: 'No indexed spreadsheet matches "files".', not_found: ['no.xlsx'] }]], 'no.xlsx was not found.'), []);
    E.extractRetrievalNote({ output: [{ type: 'mcp_call', name: 'getRecords', arguments: '{}', output: 'src::' + 'a'.repeat(2e7) }] }, 'x');
    const from = (name, result) => [{ type: 'mcp_tool_use', id: '2', name, input: {} }, { type: 'mcp_tool_result', tool_use_id: '2', content: JSON.stringify(result) }];
    eq(cited([['A/lease.pdf', 3]], '임대료는 5원입니다 (lease.pdf). 목록에 scan01.pdf가 있습니다.', from('getRecords', { list: [{ reference: 'src::A/list.xlsx', data: { file: 'lease.pdf', path: 'scan01.pdf' } }] })), ['A/lease.pdf']);
    eq(cited([], '복원할 수 있는 파일: 계약서.pdf', from('restoreFiles', { files: [{ id: '1', path: 'A/계약서.pdf' }] })), []);
    eq(cited([], 'The sum is 5 (sales.xlsx).', from('queryGrid', { file: 'A/sales.xlsx' })), ['A/sales.xlsx']);
    const long = Array.from({ length: 1500 }, (_, i) => `| [f${i}.pdf](db:d/f${i}.pdf) | p.${i} |`).join('\n'), t0 = Date.now(); cited(one, long); cited(one, 'src::a '.repeat(10000)); cited(one, '['.repeat(20000)); cited(one, 'p.' + '1, '.repeat(20000)); cited(one, '1, '.repeat(12000) + '쪽'); cited(one, 'page' + '\n'.repeat(3000)); cited(one, 'x', from('getRecords', '\\'.repeat(20000))); assert(Date.now() - t0 < 1500, 'slow: ' + (Date.now() - t0));
    // what the model is told about the turn stays all it read, and that is no "nothing was read"
    const note = E.extractRetrievalNote(claude('Nothing.'), 'Nothing.');
    eq(note.hits.length, 8); assert.match(E.formatRetrievalNote(note), /price\.pdf p7/); eq(E.answerUsedNoDataTool(note), false);
});
test('a question sent while the last answer is still being loaded is not refused: no message goes out empty', () => {
    for (const platform of ['claude', 'openai', 'gemini', 'grok']) for (const gap of ['', ' \n', undefined]) {
        const m = E.buildBoundedChatMessages({ platform, systemPrompt: 's', projectId: 'p', history: [{ role: 'user', content: 'q1' }, { role: 'assistant', content: gap, _streamPending: true }, { role: 'user', content: 'q2' }] }).messages;
        eq(m.map((x) => x.role[0]).join(''), 'uau'); assert(m.every((x) => x.content && x.content.trim()), platform); eq(m[2].content, 'q2');
    }
});
test('an earlier question without an answer is not asked again', () => {
    for (const platform of ['claude', 'openai', 'gemini', 'grok']) {
        const m = E.buildBoundedChatMessages({ platform, model: undefined, systemPrompt: 's', projectId: 'p', history: ['q1', 'q2', 'q3'].map((content) => ({ role: 'user', content })) }).messages;
        eq(m.map((x) => x.role[0]).join(''), 'uauau', platform);
    }
});
test('the assistant is told to name every file it used, in a short answer too', () => {
    assert.match(E.buildChatSystemPrompt({ projectId: 'p', serviceName: 'B', canUpload: true, client: 'console' }), /NAME THE FILES YOU USED[^\n]*short answer/);
});
test('the assistant names no setting that is gone', () => {
    const p = E.buildChatSystemPrompt({ projectId: 'p', serviceName: 'B', canUpload: true, client: 'console' });
    assert(p.length > 2000); assert(!/base prompt/i.test(p));
});

// ---------------------------------------------------------------- the stored copy of a file (1.30.0)
const { createHash } = require('crypto'); const md5 = (b) => createHash('md5').update(b).digest('hex');
const storage = async (files, run) => {   // files: path -> { bytes, at }; a link names its path
    const real = globalThis.fetch; let reads = 0;
    globalThis.fetch = async (u, o) => { reads++; eq(o.headers.Range, 'bytes=0-0'); const f = files[decodeURIComponent(String(u).split('/f/')[1])]; return f ? new Response('x', { status: 206, headers: { ETag: f.tag || '"' + md5(f.bytes) + '"', 'Last-Modified': new Date(f.at || now).toUTCString() } }) : new Response('', { status: 403 }); };
    try { return [await run(async (p) => 'https://s/f/' + encodeURIComponent(p)), reads]; } finally { globalThis.fetch = real; }
};
test('md5 of a file, of every awkward size', async () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 4194303, 4194304, 4194305, 9000001]) { const b = Buffer.alloc(n, (i) => i); for (let i = 0; i < n; i += 977) b[i] = i & 255; eq(await E.md5OfFile(new Blob([b])), md5(b), n + ' bytes'); }
});
test('an edited file of the same name and size is not a duplicate', async () => {
    const old = Buffer.from('rent 2,500,000'), edited = Buffer.from('rent 2,700,000'); eq(old.length, edited.length);
    const skapi = { getUniqueId: async (q) => ({ list: [{ unique_id: q.condition ? 'src::a/lease.hwp' : q.unique_id }] }), getRecords: async () => ({ list: [{ user_id: 'u', data: { size_bytes: old.length } }] }) };
    const ask = (bytes, files) => storage(files, (linkOf) => E.findDuplicateUpload(skapi, { name: 'lease.hwp', size: bytes.length, blob: new Blob([bytes]) }, 'u', { service: 's', linkOf }));
    const there = { 'a/lease.hwp': { bytes: old } };
    eq((await ask(old, there))[0].storagePath, 'a/lease.hwp'); eq((await ask(edited, there))[0], null);
    eq((await ask(old, {}))[0], null, 'a copy that cannot be read'); eq((await ask(old, { 'a/lease.hwp': { bytes: old, tag: '"abc-2"' } }))[0], null, 'a copy without an md5');
    eq((await E.findDuplicateUpload(skapi, { name: 'lease.hwp', size: old.length }, 'u', { service: 's' })).storagePath, 'a/lease.hwp', 'an older host that gives no file');
});
test('the stored file is described: when it came and whether it is indexed', async () => {
    const say = (rec) => storage({ 'a.pdf': { bytes: '1', at: Date.UTC(2026, 11, 28, 6, 37) } }, (linkOf) => E.describeStoredCopy({ getRecords: async () => { if (!rec) throw new Error('NOT_EXISTS'); return { list: [{ data: rec }] }; } }, 's', 'a.pdf', linkOf));
    let d = (await say({ status: 'done' }))[0]; eq(d.state, 'indexed'); assert.match(d.text, /^Uploaded .*2026.* · Indexed$/);
    d = (await say({ status: 'working', started: now }))[0]; eq(d.state, 'indexing');
    d = (await storage({ 'a.pdf': { bytes: '1' } }, (l) => E.describeStoredCopy({ getRecords: async () => { throw new Error('NOT_EXISTS'); }, getUniqueId: async (q) => ({ list: [{ unique_id: q.unique_id }] }) }, 's', 'a.pdf', l)))[0]; eq(d.state, 'indexed', 'a file indexed before there were run records'); d = (await say(null))[0]; assert.match(d.text, /^Uploaded [^·]*$/);
    eq((await storage({}, (l) => E.describeStoredCopy({ getRecords: async () => { throw 1; } }, 's', 'x', l)))[0].text, '');
});
test('the assistant is told which of two versions counts', () => {
    const p = E.buildChatSystemPrompt({ projectId: 'p', serviceName: 'B', canUpload: true, client: 'console' }); assert.match(p, /OLDER AND NEWER VERSIONS/); assert.match(p, /still_being_read/);
});

// ---------------------------------------------------------------- the chat's rows (1.27.2, 1.28.4, 1.28.5)
const msg = (t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' + i, _ts: t, _localId: 'm' + i, _serverItemId: 'i' + i });
const rows = (messages, runStubs, o = {}) => E.buildChatDisplayList(messages, { runStubs, now, liveIndexKeys: {}, doneKeys: {}, windowedIndexing: true, ...o });
test('messages stay on screen when the first indexing row arrives', () => {
    const ms = Array.from({ length: 10 }, (_, i) => msg(now - HOUR * (10 - i), i)), shown = { from: 0 }, start = now - 1000;
    eq(E.chatWindowCut(rows(ms, {}), start, shown), 0);
    const list = rows(ms, { 'a.txt': { status: 'working', started: now, filename: 'a.txt' } }, { liveIndexKeys: { 'a.txt': true } });
    eq(list.length, 11);
    eq(E.chatWindowCut(list, start, shown), 0);
});
test('a chat with files of another user reads one page of index records, not all', () => {
    let pages = 0;
    for (let i = 0; i < 50; i++) if (E.olderHistorySource({ chatWhole: true, chatFrom: now - HOUR, indexWhole: false, readTo: now - i, indexPages: 1 - pages, rowsShown: false }) === 'index') pages++;
    assert(pages <= 1, pages + ' pages');
});

// ---------------------------------------------------------------- a run that stopped
const stub = (o) => ({ status: 'working', started: now - 30 * 24 * HOUR, filename: 'a.pdf', ...o });
const state = (run, o) => { const r = rows([], { 'a.pdf': run }, o).find((e) => e.kind === 'indexing').group; return [r.status, r.errorReason]; };
test('a file whose indexing stopped long ago is not called indexed', () => {
    const [st, why] = state(stub(), { liveIndexChecked: true });
    eq(st, 'error'); assert.match(String(why), /stopped/);
});
test('one look at the queue is not enough to call it stopped', () => {
    const g = rows([], { 'a.pdf': stub() }, { liveIndexChecked: true, liveIndexConfirmed: false }).find((e) => e.kind === 'indexing').group;
    eq([g.status !== 'error', g.status !== 'done', g.resolving], [true, true, true]);
    eq(state(stub(), { liveIndexChecked: true, liveIndexConfirmed: true })[0], 'error');
});
test('... but one with an end marker, a recent one, or one still in the queue is left as it was', () => {
    eq(state(stub(), { liveIndexChecked: true, doneKeys: { 'a.pdf': true } })[0], 'done');
    eq(state(stub({ started: now - HOUR }), { liveIndexChecked: true })[0], 'done');
    eq(state(stub(), { liveIndexChecked: true, liveIndexKeys: { 'a.pdf': true } })[0], 'active');
    // the queue is longer than one look at it: the file may be waiting there
    const g = rows([], { 'a.pdf': stub({ started: now - 9 * HOUR }) }, { liveIndexChecked: false, liveIndexRunningChecked: true, liveIndexRunningKeys: {} }).find((e) => e.kind === 'indexing').group;
    eq([g.status, g.queued], ['active', true]);
    // another user's queue cannot be seen: it gets a day
    eq([E.indexRunStopped(stub({ started: now - 9 * HOUR }), now, true), E.indexRunStopped(stub({ started: now - 25 * HOUR }), now, true)], [false, true]);
    eq(E.indexRunStopped(stub({ started: undefined }), now), false);
});

// ---------------------------------------------------------------- Reindex and Overwrite
/** A session on a fake skapi; `log` holds what went out, in order. */
function world({ queued = true, stored = {} } = {}) {
    const log = [], w = { log, uploads: [] };
    global.fetch = async (u, o) => ({ ok: true, headers: { get: (h) => (h === 'content-length' ? String(stored.size || 777) : stored.type || 'application/pdf') } });
    E.configureChatEngine({
        poll: 0, mcpBaseUrl: 'https://mcp.test' + (world.n = (world.n || 0) + 1),
        forwardRequest: async (form, o) => {
            const r = o || form;
            if (/index-reset/.test(r.url)) {
                if (r.data.probe) { log.push('probe'); if (!queued) throw Object.assign(new Error('no'), { code: 'X' }); return { recreate: true }; }
                log.push('reset'); w.reset = r; if (!r.queue) return { path: r.data.path, removed: 1 }; w.resetOptions = r; return { id: 'r1', poll: () => new Promise((d) => setTimeout(() => { log.push('reset ran'); d({}); }, 30)) };
            }
            if (w.fail) { log.push('index refused'); throw new Error('Network error'); }
            log.push('index'); w.index = r; return { id: 'a' + log.length, status: 'pending', poll: () => new Promise(() => { }) };
        },
        forwardRequestHistory: async () => ({ list: [], endOfList: true }),
        upsertIndexRunRecord: (x) => { log.push('run:' + x.patch.status); },
    });
    const pid = 'p' + world.n;
    w.s = new E.ChatSession({
        getIdentity: () => ({ projectId: pid, platform: 'claude', userId: 'u', owner: 'o', serviceName: 'B' }), notify() { }, isChatVisible: () => true, isViewMounted: () => false,
        getMimeType: (n) => (E.mimeTypeOfName ? E.mimeTypeOfName(n) : null), renderAttachmentChips() { }, updateComposerControls() { }, storagePathFor: (p) => p,
        getTemporaryUrl: async (p) => 'https://db.test/' + p, readFileAccessGroup: async () => { log.push('group'); return 'private'; },
        deleteExistingFileRecord: async () => { log.push('delete'); }, ensureFileIndexRecord: async (p, meta, g) => { log.push('ensure'); w.ensured = { meta, g }; },
        uploadAccessGroup: async () => 'authorized', scrollToBottomIfSticky() { }, resetOverwriteBatch() { },
        uploadFile: async (a) => { if (a.checkExistence) throw Object.assign(new Error('exists'), { code: 'EXISTS' }); log.push('upload'); },
        promptOverwrite: async () => w.choice || 'overwrite',
    });
    return w;
}
const att = (o) => ({ id: 1, kind: 'file', name: 'a.pdf', file: { name: 'a.pdf', size: 5, type: 'application/pdf' }, storagePath: 'a.pdf', status: 'pending', ...o });
const order = (w) => w.log.filter((x) => /^(delete|ensure|reset|index|upload|run:working)$/.test(x));
test('Reindex from the chat is cleared by the server, each file in a line of its own', async () => {
    const w = world({ stored: { size: 4242 } });
    eq(await w.s.reindexStoredFiles([{ storagePath: 'd/a.pdf', size: 1 }, { storagePath: 'b.pdf', size: 1 }]), 2);
    eq(order(w), ['reset', 'index', 'reset', 'index']);
    eq(w.log.filter((x) => x === 'probe').length, 1);
    const h = 'x-bq-file-group';
    assert(w.index.headers[h]); eq(w.reset.headers[h], w.index.headers[h]); eq(w.reset.queue, w.index.queue);
    eq(w.reset.data.recreate.meta.size, 4242); eq(w.reset.data.recreate.access_group, 'private'); eq(w.reset.data.recreate.run.status, undefined);
});
test('a reset that is queued while the indexing request is lost ends as failed, not as working for good', async () => {
    const w = world(); w.fail = true;
    eq(await w.s.reindexStoredFiles([{ storagePath: 'a.pdf' }]), 0); await new Promise((r) => setTimeout(r, 80));
    eq(w.log.filter((x) => /reset|refused|run/.test(x)), ['reset', 'index refused', 'reset ran', 'run:error']);
    eq(w.resetOptions.poll, 0); // or the widget waits until the reset has run
});
test('... and by the page when the server cannot', async () => {
    const w = world({ queued: false });
    eq(await w.s.reindexStoredFiles([{ storagePath: 'a.pdf' }]), 1);
    eq(order(w), ['delete', 'ensure', 'run:working', 'index']); eq(w.ensured.g, 'private');
});
test('Overwrite clears the old index right before the new one is sent', async () => {
    const w = world(); await w.s.uploadSingleAttachment(att());
    eq(order(w), ['upload', 'reset', 'index']); eq(w.reset.data.recreate.access_group, 'private'); eq(w.reset.data.recreate.meta.size, 5);
    const k = world({ stored: { size: 99 } }); k.choice = 'reindex'; await k.s.uploadSingleAttachment(att());
    eq(order(k), ['reset', 'index']); eq(k.reset.data.recreate.meta.size, 99);
});
test('an upload cancelled before it is sent to indexing leaves the old index alone', async () => {
    const w = world(), a = att(); const host = w.s.host, real = host.readFileAccessGroup;
    host.readFileAccessGroup = async (p) => { a._cancelled = true; return real(p); };
    await w.s.uploadSingleAttachment(a).then(() => assert.fail('not cancelled'), () => { });
    eq(order(w), ['upload']);
});
test('a new file is recorded first, then sent', async () => {
    const w = world(); w.s.host.uploadFile = async () => { w.log.push('upload'); };
    await w.s.uploadSingleAttachment(att()); eq(order(w), ['upload', 'ensure', 'run:working', 'index']);
});

test('a file overwritten right after it was indexed, or while it is, gets its new content indexed', async () => {
    const w = world(); w.runs = {}; w.s.host.readFileRun = async (p) => w.runs[p] || null;
    await w.s.uploadSingleAttachment(att()); w.s.bgTaskQueue.length = 0; w.log.length = 0;   // indexed: nothing is left of it here
    w.runs['a.pdf'] = { status: 'done', finished: Date.now() + 5 };
    await w.s.uploadSingleAttachment(att()); eq(order(w), ['upload', 'reset', 'index']);
    // under way: waited for
    w.s.bgTaskQueue.length = 0; w.log.length = 0; w.runs['a.pdf'] = { status: 'working' };
    setTimeout(() => { eq(order(w), ['upload']); w.runs['a.pdf'] = { status: 'done', finished: Date.now() + 5 }; }, 1500);
    await w.s.uploadSingleAttachment(att()); eq(order(w), ['upload', 'reset', 'index']);
    // but a plain second request for the same run is still one
    w.runs['a.pdf'] = { status: 'working' }; eq(await w.s.claimIndexRun('a.pdf'), false);
});
test('a question with files goes to the queue the chat history reads', () => {
    for (const f of ['src/index.js', '../web-bunnyquery/src/views/service/agent.vue']) {
        const p = path.join(__dirname, '..', f); if (!fs.existsSync(p)) continue;
        const calls = fs.readFileSync(p, 'utf8').match(/dispatchComposedMessage\([^)]*/g) || [];
        assert(calls.length >= 2); for (const c of calls) assert(!/,\s*true\b/.test(c), f + ': ' + c);
    }
});

// ---------------------------------------------------------------- lists read to the end
/** skapi as it is: one place per query for fetchMore. */
function lists(n, size) {
    const items = Array.from({ length: n }, (_, i) => i); let place = 0;
    return async (o) => {
        const s = o.startKey ? o.startKey.i : o.fetchMore ? place : 0, e = s + size; place = e;
        await new Promise((r) => setTimeout(r, Math.random() * 3));
        return { list: items.slice(s, e), endOfList: e >= n, startKey: e >= n ? 'end' : { i: e } };
    };
}
// ---------------------------------------------------------------- uploads in the chat, status and Stop on the Files page (2026-12-27)
test('an upload stands before the question it was sent with, by the server\'s clock, and only in its own chat', () => {
    const q = (at, more) => ({ role: 'user', content: 'q', _ts: at, ...more }), up = (id, at, platform = 'claude') => ({ id, at, platform, files: [{ path: 'a/' + id, name: id }] });
    const line = (r) => r.map((x) => x.kind === 'upload' ? x.upload.id : x.index).join();
    const ms = [q(100), { role: 'assistant', _ts: 900, content: 'a' }, q(200, { isBackgroundTask: true }), q(1000)];
    eq(line(E.chatRows(ms, [up('old', 50), up('mid', 500), up('gpt', 500, 'openai'), up('new', 2000)], { platform: 'claude', whole: true })), 'old,0,1,mid,3,new');
    eq(line(E.chatRows(ms, [up('old', 50), up('mid', 500)], { platform: 'claude', whole: false })), '0,1,mid,3');   // waits for its page
    eq(line(E.chatRows([], [up('old', 50), up('mid', 500)], { platform: 'claude', whole: true, clearedAt: 100 })), 'mid');
    const many = E.newChatUpload(Array.from({ length: 1201 }, (_, i) => ({ path: 'f/' + i, name: String(i) })), now, 'claude'), recs = E.chatUploadRecords(many, 'u-1');
    eq(recs.length, 3); eq(new Set(recs.map((r) => r.unique_id)).size, 3);
    const back = E.chatUploadsOf(recs.reverse().map((r) => ({ ...r, uploaded: r.data.written - HOUR }))); // this device's clock is an hour ahead
    eq(back.length, 1); eq(back[0].files.map((f) => f.name), many.files.map((f) => f.name)); eq(back[0].at, now - HOUR);
    eq(E.chatUploadLabel(back[0]), '1201 files uploaded');
});
test('a file link says on hover which folder the file is in', () => {
    const t = (l, f) => E.linkTitle(l, f), p = 'u-1/Contracts/lease "a".pdf';
    eq(t({ label: 'x', fullLabel: 'x' }), 'x'); eq(t({ fullLabel: 'a.pdf', remotePath: 'a.pdf' }), '/a.pdf'); eq(t({ fullLabel: 'lease "a".pdf', remotePath: p }), '/' + p);
    eq(t({ fullLabel: 'lease p.4', remotePath: p }, () => 'me@x.y'), 'lease p.4\n/me@x.y/Contracts/lease "a".pdf'); eq(t({ fullLabel: 'lease "a".pdf', remotePath: p }, () => ''), '/Contracts/lease "a".pdf');
    const html = E.renderInlineLinkHtml(E.storedFileLinkPart({ path: p, name: 'lease "a".pdf' }), { fitLabel: true });
    assert(html.includes('title="/u-1/Contracts/lease &quot;a&quot;.pdf"') && html.includes('data-bq-expired="1"') && html.includes('data-bq-remote-path="'));
});
test('a file waiting in the queue is not called indexing, and one between two steps not queued', () => {
    const live = (o) => ({ keys: {}, running: {}, checked: true, runningChecked: true, at: 1, ...o }), is = (l, own) => E.isFileQueued('s', 'd/a.pdf', l, own);
    eq(is(live({ keys: { 'd/a.pdf': true } })), true); eq(is(live({ keys: { 'd/a.pdf': true }, running: { 'd/a.pdf': true } })), false);
    eq(is(live({ keys: { 'd/a.pdf': true } })), false);                      // seen running: its next step waits
    eq(is(live({})), false); eq(is(live({ keys: { 'd/a.pdf': true } })), true); // left the queue, sent again
    eq(is(live({ keys: { 'd/a.pdf': true }, running: { 'd/a.pdf': true } })), false);
    eq(is(live({ checked: false }), Date.now() - 1000), false); eq(is(live({ checked: false }), Date.now() + 1000), true); // sent again, in a line longer than one look
    eq(is(live({}), true), false); eq(is(live({ checked: false }), true), true); eq(is(live({ checked: false, runningChecked: false }), true), false);
});
test('a file is not called queued because another folder has one of the same name', async () => {
    const row = { id: 'x', compact: true, request_text: 'A new file has just been uploaded\n- name: report.pdf\n- storage path: b/report.pdf' };
    E.configureChatEngine({ forwardRequest: async () => ({}), mcpBaseUrl: 'https://m', forwardRequestHistory: async (p) => ({ list: p.status === 'pending' ? [row] : [], endOfList: true }) });
    const r = await E.fetchLiveIndexingKeys({ service: 'same', owner: 'o', userId: 'u', platform: 'claude' }, { maxAgeMs: 0 });
    eq([...r.keys], ['b/report.pdf']);
    const live = { keys: { 'b/report.pdf': true }, running: {}, checked: true, runningChecked: true, at: 1 };
    eq(['a', 'b'].map((d) => E.fileIndexStatus({ service: 'same', path: d + '/report.pdf', live, run: { status: 'done' } }).label), ['Indexed', 'Queued']);
});
test('Stop takes back the clearing of the old index that still waits, and writes its ending after one that runs', async () => {
    const body = (p) => ({ project_id: 's', path: p }), pass = { id: 'pass', compact: true, request_text: 'A new file has just been uploaded\n- name: a.pdf\n- storage path: a.pdf' };
    for (const state of ['pending', 'running']) {
        const resets = [{ id: 'mine', st: state, request_body: body('a.pdf') }, { id: 'other', st: 'pending', request_body: body('b.pdf') }], log = []; let passes = [pass];
        E.configureChatEngine({ forwardRequest: async () => ({}), mcpBaseUrl: 'https://m', upsertIndexRunRecord: (p) => { log.push('write ' + p.patch.status); },
            forwardRequestHistory: async (p) => ({ list: /index-reset/.test(p.url) ? resets.filter((r) => r.st === p.status) : p.status === 'pending' ? passes : [], endOfList: true }) });
        const host = new Proxy({ getIdentity: () => ({ projectId: 's', owner: 'o', userId: 'u', platform: 'claude' }), isViewMounted: () => false, cancelRequest: async (p) => {
            log.push('cancel ' + p.id + (/index-reset/.test(p.url) ? ' reset' : '')); const i = resets.findIndex((r) => r.id === p.id); if (i !== -1) resets.splice(i, 1); passes = passes.filter((x) => x.id !== p.id); return { removed: true }; } }, { get: (t, k) => k in t ? t[k] : () => { } });
        if (state === 'running') setTimeout(() => { log.push('reset done'); resets.shift(); }, 1300);
        await new E.ChatSession(host).stopIndexing({ projectId: 's', owner: 'o', userId: 'u', platform: 'claude' }, 'a.pdf');
        eq(log, state === 'pending' ? ['cancel mine reset', 'cancel pass', 'write cancelled'] : ['cancel pass', 'reset done', 'write cancelled']);
        assert(resets.some((r) => r.id === 'other'));
    }
});
test('Stop cancels every step of that file, the one queued meanwhile too, and no other file', async () => {
    const row = (id, n) => ({ id, compact: true, request_text: 'A new file has just been uploaded\n- name: ' + n + '\n- storage path: d/' + n });
    const q = { pending: [row('p1', 'a.pdf'), row('p2', 'b.pdf')], running: [row('r1', 'a.pdf')] }, cancelled = [], patches = [];
    E.configureChatEngine({
        forwardRequest: async () => ({}), mcpBaseUrl: 'https://m', upsertIndexRunRecord: (p) => { patches.push([p.storagePath, p.patch.status]); },
        forwardRequestHistory: async (p) => ({ list: /index-reset/.test(p.url) ? [] : q[p.status].slice(), endOfList: true }),
    });
    const host = new Proxy({ getIdentity: () => ({ projectId: 's', owner: 'o', userId: 'u', platform: 'claude' }), isViewMounted: () => false,
        cancelRequest: async (p) => { cancelled.push(p.id); for (const k in q) q[k] = q[k].filter((x) => x.id !== p.id); if (p.id === 'r1') q.pending.push(row('next', 'a.pdf')); return { removed: true }; } }, { get: (t, k) => k in t ? t[k] : () => { } });
    const s = new E.ChatSession(host), who = { projectId: 's', owner: 'o', userId: 'u', platform: 'claude' };
    eq(await s.stopIndexing(who, 'd/a.pdf'), ['d/a.pdf']); eq(cancelled.sort(), ['next', 'p1', 'r1']); eq(patches, [['d/a.pdf', 'cancelled']]);
    eq(await s.stopIndexing(who), ['d/b.pdf']); eq(q, { pending: [], running: [] });
});
test('every send of one message carries the same mark, the next message another, and a visitor none', async () => {
    for (const platform of ['claude', 'openai', 'gemini', 'grok']) {
        const urls = []; let expired = true, anonymous = false;
        E.configureChatEngine({ mcpBaseUrl: 'https://m', reuseMcpToolList: true, forwardRequestHistory: async () => ({ list: [], endOfList: true }),
            forwardRequest: async (...a) => { const d = a.find((x) => x && x.data).data; urls.push(d.mcp_servers ? d.mcp_servers[0].url : d.tools.find((t) => t.server_url || t.url).server_url || d.tools[0].url); if (expired) { expired = false; throw { code: 'INVALID_REQUEST', message: 'The token has expired' }; } return {}; } });
        const host = new Proxy({ getIdentity: () => ({ projectId: 's', owner: 'o', userId: 'u', platform, anonymous, publicProjectId: 'P' }), isViewMounted: () => false, refreshSession: async () => { } }, { get: (t, k) => k in t ? t[k] : () => { } });
        const s = new E.ChatSession(host), send = () => s.dispatchAgentRequest({ key: 'k', projectId: 's', owner: 'o', userId: 'u', aiPlatform: platform, systemPrompt: '', text: 'q', boundedMessages: [{ role: 'user', content: 'q' }] });
        await send(); await send(); anonymous = true; await send();
        const t = urls.map((u) => new URL(u).searchParams.get('turn'));
        eq(t.length, 4, platform + ' ' + urls); assert.match(t[0], /^[\w-]{6,64}$/); eq(t[1], t[0], platform + ': sent again'); assert.notEqual(t[2], t[0]); eq(t[3], null);
    }
});
test('the assistant says that long work takes long, before it starts and without asking, on every client', () => {
    for (const client of ['console', 'widget']) for (const canUpload of [true, false]) assert.match(E.buildChatSystemPrompt({ projectId: 'p', serviceName: 'B', canUpload, client }), /SAY IT FIRST WHEN IT WILL TAKE LONG[^\n]*BEFORE your first tool call[^\n]*close the chat and come back[^\n]*never ask whether to start[^\n]*never end your turn[^\n]*say in the answer which files and columns you used/);
});
test('text that stops growing is not called writing; new text is again', () => {
    const say = (text, t) => E.noteChatActivity('w1', { text, writing: true, toolCalls: [] }, t), at = (t) => E.chatActivityLine({ _serverItemId: 'w1' }, t, 'en');
    say('This will take a while.', 1000); eq(at(2000), 'Writing the answer'); eq(at(5000), 'Working on it'); eq(at(9000), 'Going through your data');
    say('This will take a while. The total', 9500); eq(at(9600), 'Writing the answer');
    E.noteChatActivity('w1', { text: 'This will take a while.', writing: false, toolCalls: [{ index: 1, name: 'searchText', type: 'mcp_tool_use', input: { query: 'a' } }] }, 10000); assert.match(at(10100), /^Searching/);
});
test('two reads of the same list at once both get all of it', async () => {
    const read = lists(95, 10), got = [[], [], []];
    const whole = await Promise.all(got.map((g) => E.readPages(read, (r) => { g.push(...r.list); })));
    eq(whole, [true, true, true]); for (const g of got) eq(g, Array.from({ length: 95 }, (_, i) => i));
    let n = 0; eq(await E.readPages(lists(95, 10), () => { n++; }, { maxPages: 4 }), false); eq(n, 4);
    n = 0; eq(await E.readPages(async () => { n++; return { list: [1], endOfList: false }; }, () => { }), false); eq(n, 1);
});

(async () => {
    const quiet = console.log; let bad = 0; const only = process.argv[3];
    for (const [name, fn] of tests) {
        if (only && !name.includes(only)) continue;
        console.log = console.warn = console.error = () => { };
        let r, err; try { r = await Promise.race([fn(), new Promise((_, j) => setTimeout(() => j(new Error('no answer in 8 s')), 8000))]); } catch (e) { err = e; }
        console.log = quiet;
        if (err) { bad++; console.log('FAIL ' + name + '\n       ' + String(err.message).split('\n').filter(Boolean).slice(0, 12).join('\n       ')); } else console.log('ok   ' + name + (r ? ' (' + r + ')' : ''));
    }
    console.log(bad ? bad + ' FAILED' : 'all ' + tests.length + ' passed'); process.exit(bad ? 1 : 0);
})();
