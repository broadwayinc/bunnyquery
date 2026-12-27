var FK = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // ../../../.claude/jobs/0942c800/tmp/h/fake-main.ts
  var fake_main_exports = {};
  __export(fake_main_exports, {
    ENDPOINTS: () => ENDPOINTS,
    T0: () => T0,
    addFile: () => addFile,
    app: () => app,
    onLoginHanger: () => onLoginHanger,
    skapi: () => skapi
  });
  var q = new URLSearchParams(location.search);
  var N = +(q.get("n") || 3e3);
  var CHATS = +(q.get("chats") || 2);
  var WORK = +(q.get("work") || 0);
  var LAG = +(q.get("lag") || 400);
  var T0 = Date.now() - N * 1e3 - 36e5;
  var WHO = q.get("who") || "u1";
  var w = window;
  w.calls = [];
  w.recs = [];
  var addFile = (p, t, status = "done") => {
    w.recs.unshift({ unique_id: "src::" + p, uploaded: t - 1, user_id: WHO, data: {} });
    w.recs.unshift({ unique_id: "run::" + p, uploaded: t, user_id: WHO, data: { status, started: t, filename: p.split("/").pop(), platform: "claude", ...status !== "working" ? { finished: t + 400 } : {} } });
    if (status === "done") w.recs.unshift({ unique_id: "done::" + p, uploaded: t + 400, user_id: WHO, data: {} });
  };
  for (let i = 0; i < N; i++) addFile(`docs/file-${String(i).padStart(4, "0")}.txt`, T0 + i * 1e3, i >= N - WORK ? "working" : "done");
  w.addFile = addFile;
  var wait = (ms) => new Promise((r) => setTimeout(r, ms));
  var turns = [];
  for (let i = 0; i < CHATS; i++) {
    const t = q.get("at") === "mix" ? T0 + Math.floor((i + 0.5) * N / CHATS) * 1e3 + 300 : T0 - 6e5 + i * 1e3;
    const id = (BigInt(Math.floor(t)) * 2000000n).toString(32).toUpperCase().padStart(13, "0") + ":" + String(i).padStart(13, "0");
    turns.push({ id, created: t, updated: t + 200, status: "resolved", request_body: { messages: [{ role: "user", content: `question ${i}` }] }, response_body: { content: [{ type: "text", text: `answer ${i} ` + "lorem ipsum ".repeat(20) }] } });
  }
  if (q.get("up")) {
    const add = (id, at, files, who = "u1", platform = "claude") => w.recs.unshift({ unique_id: `upl::${who}::${id}::0`, uploaded: at, user_id: who, index: { name: "bq_upload", value: who }, data: { upload: id, at, written: at, platform, files } });
    const at = (i) => turns[i].created - 300;
    add("A", at(0), ["docs/first.pdf"]);
    add("B", at(CHATS - 1), ["docs/b1.pdf", "docs/b2.xlsx"]);
    add("C", at(CHATS - 1), ["other-user.pdf"], "u2");
    add("D", at(CHATS - 1), ["other-ai.pdf"], "u1", "openai");
  }
  turns.reverse();
  w.turns = turns;
  w.live = { running: [], pending: [] };
  var base = {
    service: "adm",
    owner: "own",
    user: { user_id: "u1", email: "a@b.c" },
    getRecords: async (query, o = {}) => {
      w.calls.push({ k: query.index || query.tag ? "some" : query.table ? "page" : "one", id: query.unique_id, at: performance.now() });
      await wait(query.table ? LAG : 60);
      if (query.unique_id) {
        const r = w.recs.find((x) => x.unique_id === query.unique_id);
        if (!r) throw Object.assign(new Error("not exist"), { code: "NOT_EXISTS" });
        return { list: [structuredClone(r)], endOfList: true };
      }
      if (w.failPages) throw new Error("network");
      if (query.index || query.tag) return { list: structuredClone(w.recs.filter((r) => query.index ? r.index && r.index.name === query.index.name && r.index.value === query.index.value : r.data && r.data.status === "working")), endOfList: true };
      let s = o.startKey ? w.recs.findIndex((x) => x === w.keys[o.startKey.n]) : o.fetchMore ? w.cur || 0 : 0;
      const e = s + (o.limit || 50);
      w.cur = e;
      w.keys = w.keys || [];
      w.keys.push(w.recs[e]);
      return { list: structuredClone(w.recs.slice(s, e)), endOfList: e >= w.recs.length, startKey: e >= w.recs.length ? "end" : { n: w.keys.length - 1 } };
    },
    getUniqueId: async () => ({ list: [], endOfList: true }),
    forwardRequestHistory: async (p, o = {}) => {
      w.calls.push({ k: "hist", st: p.status });
      await wait(150);
      if (p.status) return { list: (w.live[p.status] || []).map((x) => ({ ...x })), endOfList: true };
      const L = 20;
      const s = o.fetchMore ? w.hc || 0 : 0;
      w.hc = s + L;
      return { list: structuredClone(turns.slice(s, s + L)), endOfList: s + L >= turns.length, startKeyHistory: [] };
    },
    util: { request: async () => ({ list: [] }), terminatePendingRequests() {
    } },
    getProfile: async () => base.user,
    version() {
    }
  };
  var skapi = new Proxy(base, { get: (t, k) => k in t ? t[k] : k === "then" ? void 0 : void 0 });
  var ENDPOINTS = Promise.resolve({ admin_private_endpoint: "", admin_public_endpoint: "", record_private_endpoint: "", record_public_endpoint: "" });
  var onLoginHanger = {};
  var app = {};
  return __toCommonJS(fake_main_exports);
})();
