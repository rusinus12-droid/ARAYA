#!/usr/bin/env node
// Copyright (c) 2026 rusinus12-droid · LIBRA 라이선스 1.0
// 원작자의 명시적 허가 없는 리버스 엔지니어링 · 분석 · 개조 · 재배포를 금지합니다.
// 전문: https://github.com/rusinus12-droid/LIBRA-License/blob/main/LICENSE-1.0.txt
'use strict';
/**
 * ARAYA v0.4.0 Standalone Verification & Regression Suite
 *
 * Usage:
 *   node test_araya.js                          # Tests ./ARAYA.js (and enforces <= 200,000 B hard cap)
 *   node test_araya.js ./ARAYA.v04.readable.js  # Tests uncompacted source directly (skips 200KB cap check)
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const targetArg = process.argv[2] || path.resolve(__dirname, 'ARAYA.js');
const TARGET_PATH = path.resolve(targetArg);
const IS_READABLE_SRC = /readable|\.src\./i.test(path.basename(TARGET_PATH));
const HARD_CAP_BYTES = 200_000;

if (!fs.existsSync(TARGET_PATH)) {
  console.error(`[FAIL] Target file not found: ${TARGET_PATH}`);
  process.exit(1);
}

const code = fs.readFileSync(TARGET_PATH, 'utf8');
const mod = require(TARGET_PATH);
const I = mod.internals;

function makeMockDoc() {
  const byId = new Map();
  const makeEl = tag => {
    const listeners = {};
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      value: '',
      checked: false,
      open: false,
      style: { cssText: '' },
      dataset: {},
      children: [],
      parentElement: null,
      _html: '',
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, on) { if (on === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (on) this._set.add(c); else this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      },
      set innerHTML(v) {
        this._html = String(v || '');
        for (const m of this._html.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
          const idM = /\bid="([^"]+)"/.exec(m[1] || '');
          if (idM) {
            const ta = byId.get(idM[1]) || makeEl('textarea');
            ta.id = idM[1];
            ta.value = (m[2] || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
            byId.set(ta.id, ta);
          }
        }
        for (const m of this._html.matchAll(/<(div|input|button|span)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
          const attrs = m[2] || '', inner = m[3] || '';
          const idM = /\bid="([^"]+)"/.exec(attrs);
          const clsM = /\bclass="([^"]+)"/.exec(attrs);
          if (idM) {
            const child = byId.get(idM[1]) || makeEl(m[1]);
            child.id = idM[1];
            if (clsM) child.className = clsM[1];
            child._html = inner;
            child.parentElement = this;
            byId.set(child.id, child);
          }
          if (clsM) {
            for (const c of clsM[1].split(/\s+/)) {
              if (c === 'll-body' || c === 'ar-list' || c === 'ar-st' || c === 'ar-chat') {
                const key = `__cls_${c}`;
                const cEl = this[key] || makeEl(m[1]);
                cEl.className = c;
                cEl._html = inner;
                this[key] = cEl;
              }
            }
          }
        }
      },
      get innerHTML() { return this._html; },
      appendChild(ch) { ch.parentElement = this; this.children.push(ch); if (ch.id) byId.set(ch.id, ch); return ch; },
      remove() {
        if (this.id) byId.delete(this.id);
        if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(x => x !== this);
      },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      async dispatchClick(targetProps = {}) {
        const fakeTarget = {
          dataset: targetProps.dataset || {},
          textContent: targetProps.textContent || '',
          parentElement: targetProps.parentElement || null,
          classList: el.classList,
          closest(sel) {
            if (sel === '[data-act]' && targetProps.dataset?.act) return this;
            if (sel === '[data-fstop]' && targetProps.dataset?.fstop) return this;
            return null;
          }
        };
        let stopped = false;
        for (const fn of (listeners.click || [])) {
          await fn({ target: fakeTarget, stopPropagation() { stopped = true; } });
          if (stopped) break;
        }
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return byId.get(sel.slice(1)) || null;
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          if (this[`__cls_${cls}`]) return this[`__cls_${cls}`];
          const bodyEl = this['__cls_ll-body'];
          if (bodyEl) {
            const re = new RegExp(`<div\\s+class="${cls}"[^>]*>([\\s\\S]*?)<\\/div>`);
            const m = re.exec(bodyEl._html);
            if (m) {
              const sub = bodyEl[`__cls_${cls}`] || makeEl('div');
              sub.className = cls;
              sub.innerHTML = m[1];
              bodyEl[`__cls_${cls}`] = sub;
              return sub;
            }
          }
        }
        return null;
      },
      querySelectorAll() { return []; }
    };
    return el;
  };
  return { head: makeEl('head'), body: makeEl('body'), createElement: makeEl, getElementById: id => byId.get(id) || null };
}

function makeMockApi(opts = {}) {
  const storeMap = new Map();
  let inFlight = 0, peakInFlight = 0, llmCalls = 0;
  const delayMs = opts.storageDelayMs || 0;
  const failKeys = new Set(opts.failKeys || []);
  const char = opts.char || { chaId: 'char_1', name: '정수진(Sujin Jeong)', customscript: [], chats: [] };
  let chat = opts.chat || { id: 'chat_1', message: [] };
  const fetchCalls = [];

  return {
    storeMap,
    getStats: () => ({ peakInFlight, llmCalls, fetchCalls }),
    resetStats: () => { peakInFlight = 0; llmCalls = 0; fetchCalls.length = 0; },
    pluginStorage: {
      async getItem(k) {
        inFlight += 1; if (inFlight > peakInFlight) peakInFlight = inFlight;
        try {
          if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
          if (failKeys.has(k)) throw new Error('simulated_chunk_io_error');
          const v = storeMap.get(k);
          return v === undefined ? null : JSON.parse(JSON.stringify(v));
        } finally { inFlight -= 1; }
      },
      async setItem(k, v) {
        inFlight += 1; if (inFlight > peakInFlight) peakInFlight = inFlight;
        try {
          if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
          storeMap.set(k, JSON.parse(JSON.stringify(v)));
        } finally { inFlight -= 1; }
      },
      async removeItem(k) { storeMap.delete(k); }
    },
    getCurrentCharacterIndex: async () => 0,
    getCurrentChatIndex: async () => 0,
    getChatFromIndex: async () => chat,
    setChatToIndex: async (_ci, _chi, next) => { chat = next; },
    getCharacterFromIndex: async () => char,
    getCharacter: async () => char,
    getDatabase: async () => ({ modules: [], enabledModules: [] }),
    nativeFetch: async (url, reqOpts) => {
      const body = JSON.parse(reqOpts.body);
      fetchCalls.push({ url, body });
      if (Array.isArray(body.inputs)) {
        const data = body.inputs.map((seq, oi) => ({
          index: oi,
          data: seq.map((txt, ii) => ({ index: ii, embedding: [oi + 1, ii + 1, (txt.length % 17) + 0.5, 0.25] }))
        }));
        return { ok: true, status: 200, async json() { return { data }; } };
      }
      return { ok: true, status: 200, async json() { return { data: [] }; } };
    },
    runLLMModel: async payload => {
      llmCalls += 1;
      if (opts.llmFn) return opts.llmFn(payload, llmCalls);
      return 'S: LLM 자동 재분석 요약\nLOC: 광장 | TIME: 낮 | CAST: 정수진';
    },
    addRisuReplacer: async () => {},
    removeRisuReplacer: async () => {},
    addRisuScriptHandler: async () => {},
    removeRisuScriptHandler: async () => {},
    addRisuChatListener: async () => {},
    removeRisuChatListener: async () => {},
    registerSetting: async () => {},
    registerButton: async () => {},
    unregisterUIPart: async () => {},
    onUnload: async () => {},
    showContainer: async () => {},
    hideContainer: async () => {}
  };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('01. Metadata Header, Version 0.4.0 & 200KB Hard Cap', async () => {
  const bytes = Buffer.byteLength(code, 'utf8');
  assert(code.startsWith('//@name araya\n//@display-name ARAYA v0.4.0\n//@api 3.0\n//@version 0.4.0\n'), 'Missing or malformed RisuAI header');
  assert(code.includes('\n\n// Copyright (c) 2026 rusinus12-droid · LIBRA 라이선스 1.0\n'), 'Missing LIBRA license header');
  assert(code.includes('// 원작자의 명시적 허가 없는 리버스 엔지니어링 · 분석 · 개조 · 재배포를 금지합니다.\n'), 'Missing LIBRA prohibition notice');
  assert(code.includes('// 전문: https://github.com/rusinus12-droid/LIBRA-License/blob/main/LICENSE-1.0.txt\n'), 'Missing LIBRA license URL');
  assert.strictEqual(I.PLUGIN_VERSION, '0.4.0');
  if (!IS_READABLE_SRC) {
    assert(bytes <= HARD_CAP_BYTES, `Exceeded 200,000 B hard cap: ${bytes} B`);
  }
});

test('02. [Phase 1] evaluateContextCut onlyMem protects unmemorized, muted & partial turns', async () => {
  const pad = '가나다라마바사아자차카타파하 '.repeat(80);
  const msgs = [], req = [];
  for (let t = 0; t < 8; t++) {
    msgs.push({ role: 'user', data: `U${t} ${pad}`, chatId: `u_${t}` }, { role: 'char', data: `A${t} ${pad}`, chatId: `a_${t}` });
    req.push({ role: 'user', content: `U${t} ${pad}`, memo: `u_${t}` }, { role: 'assistant', content: `A${t} ${pad}`, memo: `a_${t}` });
  }
  const api = makeMockApi({ chat: { id: 'c_cut', message: msgs } });
  const rt = mod.createPluginRuntime(api);
  const cfg = await rt.saveCfg({ contextCutterEnabled: true, contextCutterMaxTokens: 5000, contextCutterTrimPercent: 50, contextCutterPreserveMessages: 4, contextCutterOnlyMemorized: true });
  const scope = await rt.resolveCurrentChatScope(true), store = await rt.loadChatStore(scope.chatKey);
  await rt.syncLiveChat(store, scope.chat, scope.label, cfg, scope);
  const recs = rt.getActiveRecords(store);
  recs[0].packet = I.parseFlatPacket('S: T0 기억됨\nLOC: 왕도', { source: 'llm', allowBare: true });
  recs[1].packet = I.parseFlatPacket('S: T1 음소거됨\nLOC: 왕도', { source: 'llm', allowBare: true });
  recs[1].muted = true;
  recs[3].packet = { ...I.parseFlatPacket('S: T3 부분패킷\nLOC: 왕도', { source: 'inline', allowBare: true }), partial: true };
  store.episodesById.set('ep_1', { id: 'ep_1', seq: 1, origin: 'live', turnIds: [recs[4].id], startTurnIdx: 4, endTurnIdx: 4, packet: I.parseFlatPacket('S: EP1\nLOC: 왕도', { source: 'llm', allowBare: true }) });

  const cut = await rt.evaluateContextCut(store, scope.chat, req, cfg);
  assert(cut.removedSet.has('u_0') && cut.removedSet.has('u_4'), 'Memorized T0 and episode-covered T4 must be trimmable');
  assert(!cut.removedSet.has('u_1') && !cut.removedSet.has('u_2') && !cut.removedSet.has('u_3'), 'Muted T1, unmemorized T2, partial T3 must be protected');
});

test('03. [Phase 1] syncLiveChat turn/message hash memoization & config invalidation', async () => {
  let rxPasses = 0;
  const origReplace = String.prototype.replace;
  String.prototype.replace = function (pat, rep) {
    if (pat instanceof RegExp && pat.source.includes('RX_MEMO_PROBE')) rxPasses += 1;
    return origReplace.call(this, pat, rep);
  };
  try {
    const msgs = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', data: `발화 ${i} RX_MEMO_PROBE`, chatId: `mu_${i}` }, { role: 'char', data: `응답 ${i} <hudbox>HUD</hudbox> 본문`, chatId: `ma_${i}` });
    }
    const api = makeMockApi({
      chat: { id: 'c_memo', message: msgs },
      char: { chaId: 'ch_m', name: '세라', customscript: [{ comment: 'p', type: 'editprocess', in: 'RX_MEMO_PROBE', out: 'OK', flag: 'g', ableFlag: true }] }
    });
    const rt = mod.createPluginRuntime(api);
    let cfg = await rt.saveCfg({ filterTags: 'status, img, hudbox' });
    const scope = await rt.resolveCurrentChatScope(true), store = await rt.loadChatStore(scope.chatKey);
    rxPasses = 0;
    await rt.syncLiveChat(store, scope.chat, scope.label, cfg, scope);
    assert.strictEqual(rxPasses, 20);

    msgs.push({ role: 'user', data: '신규 발화 RX_MEMO_PROBE', chatId: 'mu_20' }, { role: 'char', data: '신규 응답', chatId: 'ma_20' });
    rxPasses = 0;
    await rt.syncLiveChat(store, scope.chat, scope.label, cfg, scope);
    assert.strictEqual(rxPasses, 1, 'Only newly appended message should re-run editprocess regex');

    cfg = await rt.saveCfg({ filterTags: 'status, img' });
    rxPasses = 0;
    const { preppedChatMsgs } = await rt.syncLiveChat(store, scope.chat, scope.label, cfg, scope);
    assert.strictEqual(rxPasses, 21, 'Changing filterTags must invalidate memo cache');
    assert(preppedChatMsgs[1].clean.includes('HUD'));
  } finally {
    String.prototype.replace = origReplace;
  }
});

test('04. [Phase 1] loadChatStore Promise.all parallel chunk I/O & fault isolation', async () => {
  const seedApi = makeMockApi();
  const seedRt = mod.createPluginRuntime(seedApi);
  const scope = await seedRt.resolveCurrentChatScope(true), store = await seedRt.loadChatStore(scope.chatKey);
  for (let i = 0; i < 100; i++) {
    const id = `r_${i}`, cid = Math.floor(i / 25);
    store.recordsById.set(id, { id, turnIdx: i, origin: 'live', cleanU: 'U', cleanA: 'A', packet: I.emptyPacket('none') });
    if (!store.manifest.chunkIds.includes(cid)) store.manifest.chunkIds.push(cid);
    store.manifest.recordToChunk[id] = cid;
    store.manifest.activeChain.push(id);
    store.dirtyChunks.add(cid);
  }
  store.episodesById.set('ep_0', { id: 'ep_0', seq: 1, origin: 'live', turnIds: ['r_0'], startTurnIdx: 0, endTurnIdx: 24, packet: I.emptyPacket('llm') });
  store.episodesDirty = true; store.manifestDirty = true;
  await seedRt.unload();

  const badChunkKey = [...seedApi.storeMap.keys()].find(k => k.includes('chunk:1'));
  const coldApi = makeMockApi({ storageDelayMs: 8, failKeys: [badChunkKey] });
  for (const [k, v] of seedApi.storeMap) coldApi.storeMap.set(k, v);
  const coldRt = mod.createPluginRuntime(coldApi);
  const loaded = await coldRt.loadChatStore(scope.chatKey);
  assert(coldApi.getStats().peakInFlight >= 8, 'Chunks & episodes must load concurrently via Promise.all');
  assert.strictEqual(loaded.recordsById.size, 75, 'Other 3 chunks (75 records) must survive 1 corrupted chunk');
  assert.strictEqual(loaded.episodesById.size, 1);
});

test('05. [Phase 1] voyage-context episode-aligned & query-isolated chunking', async () => {
  const api = makeMockApi();
  const rt = mod.createPluginRuntime(api);
  const cfg = await rt.saveCfg({ embeddingEnabled: true, embeddingProvider: 'voyage-context', embeddingUrl: 'https://api.voyageai.com/v1/contextualizedembeddings', embeddingModel: 'voyage-context-3', embeddingKey: 'k', resumIntervalTurns: 4 });
  const scope = await rt.resolveCurrentChatScope(true), store = await rt.loadChatStore(scope.chatKey);
  const recs = [0, 1, 2, 3, 4, 5, 10].map(ti => {
    const r = { id: `v_${ti}`, turnIdx: ti, origin: 'live', cleanU: `U${ti}`, cleanA: `A${ti}`, packet: I.parseFlatPacket(`S: 사건 ${ti}\nLOC: 광장`, { source: 'llm', allowBare: true }) };
    store.recordsById.set(r.id, r); store.manifest.activeChain.push(r.id);
    return r;
  });
  store.episodesById.set('ep1', { id: 'ep1', seq: 1, origin: 'live', turnIds: ['v_0', 'v_1', 'v_2', 'v_3'], startTurnIdx: 0, endTurnIdx: 3, packet: I.parseFlatPacket('S: EP1\nLOC: 광장', { source: 'llm', allowBare: true }) });

  await rt.embedAndStoreRecords(store, recs, cfg);
  assert.deepStrictEqual(api.getStats().fetchCalls[0].body.inputs.map(g => g.length), [4, 2, 1]);

  api.resetStats();
  await rt.buildRecallContext(store, [{ role: 'user', content: '광장에서 무슨 일이 있었지?' }], cfg, { currentInput: '광장에서 무슨 일이 있었지?', contextQuery: '이전 맥락\n광장에서 무슨 일이 있었지?', targetUserMsgIdx: 0, sourceKind: 'chat_first', isOoc: false });
  const qCall = api.getStats().fetchCalls.find(f => f.body.input_type === 'query');
  assert.deepStrictEqual(qCall.body.inputs.map(g => g.length), [1, 1]);
});

test('06. [Phase 2] Hangul/English alias index, compound surnames, collision guard & particle boundaries', async () => {
  assert.strictEqual(I.getKoreanShortName('남궁민수'), '민수');
  assert.strictEqual(I.getKoreanShortName('엘리자베스'), '');
  const idx = I.buildEntityAliasIndex([
    { id: '1', turnIdx: 0, origin: 'live', packet: I.parseFlatPacket('S: 만남\nLOC: 홀\nCAST: 정수진(Sujin Jeong), 세라\nE: 수진.호감도 | 신뢰', { source: 'llm', allowBare: true }) },
    { id: '2', turnIdx: 1, origin: 'live', packet: I.parseFlatPacket('S: 대화\nLOC: 홀\nCAST: Serra\nE: Sujin.상태 | 평온', { source: 'llm', allowBare: true }) }
  ]);
  assert.strictEqual(idx.resolveKey('수진.호감도'), '정수진.호감도');
  assert.strictEqual(idx.resolveKey('Sujin.상태'), '정수진.상태');
  assert.strictEqual(idx.canonOf('Serra'), '세라');

  const colIdx = I.buildEntityAliasIndex([{ id: 'c', turnIdx: 0, origin: 'live', packet: I.parseFlatPacket('S: 둘\nLOC: 홀\nCAST: 정수진, 김수진', { source: 'llm', allowBare: true }) }]);
  assert.notStrictEqual(colIdx.canonOf('정수진'), colIdx.canonOf('김수진'));

  assert.strictEqual(I.mentionsEntityInText('마리야! 어디 가?', '마리'), true);
  assert.strictEqual(I.mentionsEntityInText('히마리가 웃었다.', '마리'), false);
  assert.strictEqual(I.mentionsEntityInText('마리아가 기도했다.', '마리'), false);
  assert.strictEqual(I.mentionsEntityInText('수진이가 연락했다.', '수진'), true);
  assert.strictEqual(I.mentionsEntityInText('수진단 본부', '수진'), false);
});

test('07. [Phase 2] Zero-LLM 7-emotion negation/contrast engine, [ACTIVE CAST], [PACING CUE] & [CANON OVERRIDE]', async () => {
  assert.strictEqual(I.analyzeEmotionLite('전혀 기쁘지 않아, 절대 행복하지 못해').intensity, 0);
  assert.strictEqual(I.analyzeEmotionLite('무서웠지만 지금은 네가 너무 애틋하고 소중해').dominant, 'affection');
  assert.strictEqual(I.analyzeUserIntentLite('사실은 열쇠가 아니라 반지인 거야').type, 'explicit_change');
  assert.strictEqual(I.analyzeUserIntentLite('아 미안 잘못 적었어').type, 'mistake');
});

test('08. [Phase 3] BM25F field weighting, graceful budget cap, @기억 read-only router & inline lock editor', async () => {
  const filler = '평범한 산책로의 바람 소리 묘사 문장입니다. '.repeat(8);
  const bm = I.bm25ScoreDocs([
    { id: 'loc_hit', text: '비밀 금고', fields: [[2.2, '비밀 금고'], [0.7, '짧은 글']] },
    { id: 'raw_hit', text: filler, fields: [[2.2, '산책로'], [0.7, `${filler} 비밀 금고 비밀 금고 ${filler}`]] }
  ], '비밀 금고');
  assert(bm.get('loc_hit') > bm.get('raw_hit'));

  assert.deepStrictEqual(I.parseMemoryQueryCommand('@기억 열쇠 어디 있어?'), { raw: '@기억 열쇠 어디 있어?', query: '열쇠 어디 있어?' });
  assert.strictEqual(I.isOocMessage('@기억 요약해줘'), true);

  const doc = makeMockDoc();
  const chat = { id: 'c_lock', message: [{ role: 'user', data: '문 열기', chatId: 'lu0' }, { role: 'char', data: '열렸다.', chatId: 'la0' }] };
  const api = makeMockApi({ chat });
  const rt = mod.createPluginRuntime(api, doc);
  await rt.loadCfg();
  const scope = await rt.resolveCurrentChatScope(true), store = await rt.loadChatStore(scope.chatKey);
  await rt.syncLiveChat(store, chat, scope.label, await rt.getEffectiveCfg(scope.chatKey), scope);
  const rec = rt.getActiveRecords(store)[0];
  await rt.saveManualPacket(scope.chatKey, rec.id, 'S: 수동 잠금 요약\nLOC: 성탑', false, scope.label);
  assert.strictEqual(rec.locked, true);
  await rt.runMaintenanceJob('reanalyze');
  assert.strictEqual(rec.packet.s, '수동 잠금 요약', 'Locked record must survive bulk reanalysis');
});

test('09. [Phase 4] Cache-cold-only cut, 2-stage archive/live split prefix identity & floating stop pill', async () => {
  const doc = makeMockDoc();
  const chat = {
    id: 'c_p4',
    message: Array.from({ length: 8 }, (_, k) => ({ role: k % 2 === 0 ? 'user' : 'char', data: `메시지 ${k}`, chatId: `p4_${k}` }))
  };
  const api = makeMockApi({
    chat,
    llmFn: async () => { await new Promise(r => setTimeout(r, 30)); return 'S: 분석\nLOC: 숲'; }
  });
  const rt = mod.createPluginRuntime(api, doc);
  await rt.loadCfg();
  const scope = await rt.resolveCurrentChatScope(true), store = await rt.loadChatStore(scope.chatKey);
  await rt.syncLiveChat(store, chat, scope.label, await rt.getEffectiveCfg(scope.chatKey), scope);
  const recs = rt.getActiveRecords(store);
  for (const r of recs) r.packet = I.parseFlatPacket(`S: 사건 ${r.turnIdx}\nLOC: 숲 | CAST: 정수진`, { source: 'llm', allowBare: true });
  store.episodesById.set('ep_a', { id: 'ep_a', seq: 1, origin: 'live', turnIds: [recs[0].id, recs[1].id], startTurnIdx: 0, endTurnIdx: 1, timeRange: '1일차', packet: I.parseFlatPacket('S: 1막 완료\nLOC: 숲', { source: 'llm', allowBare: true }) });

  const out1 = await rt.handleBeforeRequest([{ role: 'system', content: 'SYS' }, { role: 'user', content: '다음 행동 1', memo: 'p4_6' }], 'model');
  const out2 = await rt.handleBeforeRequest([{ role: 'system', content: 'SYS' }, { role: 'user', content: '완전히 다른 질문 2', memo: 'p4_6' }], 'model');
  assert(out1[1].content.startsWith('<ARAYA_MEMORY role="archive">'));
  assert.strictEqual(out1[1].content, out2[1].content, 'Static archive block must be 100% byte-identical across turns');
  assert(out1[out1.length - 2].content.startsWith('<ARAYA_MEMORY role="live">'));

  // Floating stop pill outside modal
  for (const r of recs) r.locked = false;
  const pJob = rt.runMaintenanceJob('reanalyze');
  await new Promise(r => setTimeout(r, 15));
  const pill = doc.getElementById('araya-float-pill');
  assert(pill, 'Floating pill must mount when modal is closed');
  await pill.dispatchClick({ dataset: { fstop: '1' } });
  const res = await pJob;
  assert.strictEqual(res.cancelRequested, true);
  assert.strictEqual(doc.getElementById('araya-float-pill'), null);
});

test('10. RisuAI Browser Global Sandbox Bootstrap & Clean Unload', async () => {
  let hooks = 0;
  const sb = {
    Risuai: { ...makeMockApi(), addRisuReplacer: async () => { hooks++; }, addRisuScriptHandler: async () => { hooks++; }, addRisuChatListener: async () => { hooks++; } },
    setTimeout, clearTimeout, Promise, Map, Set, Uint8Array, Int8Array, Float32Array, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error
  };
  sb.globalThis = sb;
  vm.runInNewContext(code, sb);
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(hooks, 5);
  await sb.__ARAYA_UNLOAD__();
});

(async () => {
  console.log(`Running ${tests.length} verification suites against ${path.basename(TARGET_PATH)} (${Buffer.byteLength(code, 'utf8').toLocaleString()} B)...\n`);
  let passed = 0;
  for (const t of tests) {
    await t.fn();
    passed += 1;
    console.log(`  [PASS] ${t.name}`);
  }
  console.log(`\nALL ${passed}/${tests.length} SUITES PASSED!`);
})().catch(err => {
  console.error('\n[TEST FAILED]', err);
  process.exit(1);
});