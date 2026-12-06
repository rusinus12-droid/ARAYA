// Copyright (c) 2026 rusinus12-droid · LIBRA 라이선스 1.0
// 원작자의 명시적 허가 없는 리버스 엔지니어링 · 분석 · 개조 · 재배포를 금지합니다.
// 전문: https://github.com/rusinus12-droid/LIBRA-License/blob/main/LICENSE-1.0.txt
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pluginPath = path.join(__dirname, 'ARAYA.js');
const { createPluginRuntime, internals } = require(pluginPath);

function createMockHost(initialChat = { id: 'chat-1', message: [] }) {
  const storageMap = new Map();
  const localStorageMap = new Map();
  const hooks = {
    beforeRequest: [], afterRequest: [], display: [], process: [], chatOutput: [],
    settings: new Map(), buttons: new Map(), unload: []
  };
  const state = {
    charIdx: 0,
    chatIdx: 0,
    character: { name: 'Arin', chaId: 'char-arin', chats: [initialChat] },
    getCharCalls: 0,
    getChatCalls: 0,
    llmCalls: [],
    llmResponder: async () => ({ type: 'success', result: 'S: 기본 요약\nLOC: 광장 | TIME: 낮 | CAST: 아린, 유저' }),
    fetchCalls: [],
    fetchResponder: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ embedding: [1, 0, 0, 0] }] }) }),
    setChatCalls: [],
    setChatResponder: null,
    chatVars: {},
    parseRisuChatCalls: [],
    db: { modules: [], enabledModules: [] },
    containerMode: 'hidden'
  };

  const makeStore = map => ({
    async getItem(k) { return map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : null; },
    async setItem(k, v) { map.set(k, JSON.parse(JSON.stringify(v))); },
    async removeItem(k) { map.delete(k); },
    async keys() { return [...map.keys()]; }
  });

  const api = {
    apiVersion: '3.0',
    pluginStorage: makeStore(storageMap),
    async getLocalPluginStorage() { return makeStore(localStorageMap); },
    async addRisuReplacer(type, fn) { hooks[type].push(fn); },
    async removeRisuReplacer(type, fn) { hooks[type] = hooks[type].filter(x => x !== fn); },
    async addRisuScriptHandler(mode, fn) { if (mode === 'display' || mode === 'process') hooks[mode].push(fn); },
    async removeRisuScriptHandler(mode, fn) { if (mode === 'display' || mode === 'process') hooks[mode] = hooks[mode].filter(x => x !== fn); },
    async addRisuChatListener(mode, fn) { if (mode === 'output') hooks.chatOutput.push(fn); },
    async removeRisuChatListener(mode, fn) { if (mode === 'output') hooks.chatOutput = hooks.chatOutput.filter(x => x !== fn); },
    async registerSetting(name, cb, icon, iconType, id) { hooks.settings.set(id, { name, cb }); return { id }; },
    async registerButton(arg, cb) { hooks.buttons.set(arg.id, { arg, cb }); return { id: arg.id }; },
    async unregisterUIPart(id) { hooks.settings.delete(id); hooks.buttons.delete(id); },
    async showContainer(mode) { state.containerMode = mode; },
    async hideContainer() { state.containerMode = 'hidden'; },
    async onUnload(fn) { hooks.unload.push(fn); },
    async getCurrentCharacterIndex() { return state.charIdx; },
    async getCurrentChatIndex() { return state.chatIdx; },
    async getCharacterFromIndex() { state.getCharCalls += 1; return state.character; },
    async getCharacter() { state.getCharCalls += 1; return state.character; },
    async getChatFromIndex(_ci, chi) { state.getChatCalls += 1; return state.character.chats[chi] || null; },
    async setChatToIndex(ci, chi, chat) {
      state.setChatCalls.push({ ci, chi, chat: JSON.parse(JSON.stringify(chat)) });
      if (state.setChatResponder) return state.setChatResponder(ci, chi, chat);
      state.character.chats[chi] = chat;
    },
    async runLLMModel(payload) { state.llmCalls.push(payload); return state.llmResponder(payload); },
    async nativeFetch(url, opts) { state.fetchCalls.push({ url, opts }); return state.fetchResponder(url, opts); },
    async parseRisuChat(text, opts = {}) {
      state.parseRisuChatCalls.push({ text, opts });
      const vars = opts?.runVar ? state.chatVars : { ...state.chatVars };
      return internals.evalLightCbs(text, {
        chatVars: vars,
        charName: state.character.name,
        personaName: 'User',
        chatIndex: opts?.messageIndex ?? 0
      });
    },
    async getDatabase() { return state.db; }
  };

  return { api, state, hooks, storageMap, localStorageMap };
}

function createMockDoc() {
  const byId = new Map();
  const makeEl = tag => ({
    tagName: tag.toUpperCase(),
    id: '',
    _innerHTML: '',
    textContent: '',
    value: '',
    checked: false,
    children: [],
    dataset: {},
    listeners: {},
    classList: {
      _set: new Set(),
      add(cls) { this._set.add(cls); },
      remove(cls) { this._set.delete(cls); },
      toggle(cls, on) { if (on) this._set.add(cls); else this._set.delete(cls); },
      contains(cls) { return this._set.has(cls); }
    },
    set innerHTML(v) { this._innerHTML = String(v); },
    get innerHTML() { return this._innerHTML; },
    appendChild(child) { this.children.push(child); if (child.id) byId.set(child.id, child); return child; },
    addEventListener(evt, fn) { (this.listeners[evt] ||= []).push(fn); },
    querySelector(sel) {
      if (sel === '.ll-body') { if (!this._bodyEl) this._bodyEl = makeEl('div'); return this._bodyEl; }
      return null;
    },
    querySelectorAll() { return []; },
    remove() { if (this.id) byId.delete(this.id); }
  });
  return { head: makeEl('head'), body: makeEl('body'), createElement: makeEl, getElementById: id => byId.get(id) || null };
}

async function runTests() {
  const results = [];
  const test = async (name, fn) => { await fn(); results.push(name); };

  // 1. Header directives & lightweight size check
  await test('header directives & lightweight size (<= 200 KB)', async () => {
    const src = fs.readFileSync(pluginPath, 'utf8');
    const bytes = Buffer.byteLength(src, 'utf8');
    assert.ok(bytes <= 200000, `Plugin size ${bytes} bytes exceeds 200 KB`);
    const head = src.slice(0, 500);
    assert.match(head, /^\/\/@name\s+araya/m);
    assert.match(head, /^\/\/@api\s+3\.0/m);
    assert.match(head, /^\/\/@version\s+0\.4\.0/m);
    assert.match(head, /^\/\/@update-url\s+https:\/\/raw\.githubusercontent\.com\/rusinus12-droid\/ARAYA\/refs\/heads\/main\/ARAYA\.js$/m);
    assert.match(head, /^\/\/ Copyright \(c\) 2026 rusinus12-droid · LIBRA 라이선스 1\.0$/m);
    assert.match(head, /^\/\/ 전문: https:\/\/github\.com\/rusinus12-droid\/LIBRA-License\/blob\/main\/LICENSE-1\.0\.txt$/m);
  });

  // 2. Lifecycle, hooks, and model + main request gating
  await test('model + main request gating & unload cleanup', async () => {
    const host = createMockHost({
      id: 'c-gate',
      message: [
        { role: 'user', data: '도서관으로 간다.' },
        { role: 'char', data: '아린이 기다리고 있다.\n<!-- ARAYA_PKT\nS: 도서관에서 아린과 만남\nLOC: 도서관 | TIME: 아침 | CAST: 아린, 유저\n-->' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();

    assert.equal(host.hooks.buttons.get('araya_btn').arg.location, 'chat');
    assert.ok(![...host.hooks.buttons.values()].some(b => b.arg.location === 'action'));
    const sampleMsgs = [{ role: 'user', content: '안녕' }];
    for (const badType of ['otherAx', 'translate', 'memory', 'emotion', 'submodel', '', undefined]) {
      assert.deepEqual(await host.hooks.beforeRequest[0](sampleMsgs, badType), sampleMsgs);
      assert.equal(await host.hooks.afterRequest[0]('hello', badType), 'hello');
    }
    assert.equal(rt.state.stats.handledModelRequests, 0);

    assert.equal(internals.DEFAULT_CFG.packetMode, 'llm');
    const modelOut = await host.hooks.beforeRequest[0](sampleMsgs, 'model');
    assert.equal(rt.state.stats.handledModelRequests, 1);
    assert.match(modelOut[0].content, /ARAYA_MEMORY/);
    assert.doesNotMatch(modelOut[0].content, /ARAYA_PACKET_GUIDE/);

    const mainOut = await host.hooks.beforeRequest[0](sampleMsgs, 'main');
    assert.equal(rt.state.stats.handledModelRequests, 2);
    assert.match(mainOut[0].content, /ARAYA_MEMORY/);

    await rt.unload();
    assert.equal(host.hooks.beforeRequest.length, 0);
    assert.equal(host.hooks.buttons.size, 0);
  });

  // 3. Flat packet parsing, truncation salvage, display scrubber & outgoing strip
  await test('flat packet parser, truncation salvage, display scrubber', async () => {
    const truncated = `아린이 열쇠를 건넸다.\n<!-- ARAYA_PKT\nS: 아린이 낡은 열쇠를 건넴\nLOC: 지하 서고 | TIME: 자정 | CAST: 아린, 유저\nE: 아린 | 경계 해제, 열쇠 전달\nP: 잠긴 문 | 북쪽 서가 뒤 열쇠 사용처 확인`;
    const pkt = internals.parseFlatPacket(truncated);
    assert.equal(pkt.partial, true);
    assert.equal(pkt.loc, '지하 서고');
    assert.equal(pkt.axes.E[0].key, '아린');

    const host = createMockHost();
    const rt = createPluginRuntime(host.api);
    await rt.start();
    assert.equal(rt.scrubPacketForDisplay(truncated), '아린이 열쇠를 건넸다.');

    const req = await host.hooks.beforeRequest[0]([
      { role: 'assistant', content: truncated },
      { role: 'user', content: '문을 열어보자.' }
    ], 'model');
    assert.equal(req.find(m => m.role === 'assistant').content, '아린이 열쇠를 건넸다.');
  });

  // 4. Chunked pluginStorage (25+ turns) & Int8 quantization accuracy
  await test('chunked pluginStorage across 30 turns & Int8 vector cosine > 0.995', async () => {
    const messages = [];
    for (let i = 0; i < 30; i += 1) {
      messages.push({ role: 'user', data: `턴 ${i + 1} 행동` });
      messages.push({ role: 'char', data: `턴 ${i + 1} 응답\n<!-- ARAYA_PKT\nS: 턴 ${i + 1} 사건\nLOC: 방 ${i + 1} | TIME: 낮 | CAST: 아린\n-->` });
    }
    const host = createMockHost({ id: 'c-chunks', message: messages });
    const rt = createPluginRuntime(host.api);
    await rt.start();

    await host.hooks.beforeRequest[0]([{ role: 'user', content: '다음' }], 'model');
    const keys = await host.api.pluginStorage.keys();
    assert.ok(keys.some(k => k.endsWith(':chunk:0')));
    assert.ok(keys.some(k => k.endsWith(':chunk:1')));

    const orig = Array.from({ length: 256 }, (_, i) => Math.sin(i * 0.37) * 0.8 + Math.cos(i * 0.13) * 0.4);
    const sim = internals.cosineSimilarity(orig, internals.dequantizeVector(internals.quantizeVector(orig)));
    assert.ok(sim > 0.995);

    const rt2 = createPluginRuntime(host.api);
    await rt2.loadCfg();
    const scope = await rt2.resolveCurrentChatScope();
    const store2 = await rt2.loadChatStore(scope.chatKey);
    assert.equal(store2.recordsById.size, 30);
  });

  // 5. Reroll & Rollback
  await test('reroll isolation, swipe-back reactivation & rollback', async () => {
    const chat = {
      id: 'c-branch',
      message: [
        { role: 'user', data: '상자를 연다.' },
        { role: 'char', data: '황금 반지를 발견했다.\n<!-- ARAYA_PKT\nS: 상자에서 황금 반지 발견\nLOC: 다락방 | TIME: 오후 | CAST: 유저\nN: 반지 | 황금 반지 획득\n-->' },
        { role: 'user', data: '아래로 내려간다.' },
        { role: 'char', data: '거실에 도착했다.\n<!-- ARAYA_PKT\nS: 거실로 이동\nLOC: 거실 | TIME: 저녁 | CAST: 유저\n-->' }
      ]
    };
    const host = createMockHost(chat);
    const rt = createPluginRuntime(host.api);
    await rt.start();
    const scope = await rt.resolveCurrentChatScope();
    const store = await rt.loadChatStore(scope.chatKey);
    await rt.syncLiveChat(store, chat);

    chat.message[1].data = '은 단검을 발견했다.\n<!-- ARAYA_PKT\nS: 상자에서 은 단검 발견\nLOC: 다락방 | TIME: 오후 | CAST: 유저\nN: 단검 | 은 단검 획득\n-->';
    await rt.syncLiveChat(store, chat);
    await rt.saveCfg({ excludeRecentTurns: 0 });
    const recallB = await rt.buildRecallContext(store, [{ role: 'user', content: '상자에서 얻은 물건' }]);
    assert.doesNotMatch(recallB.block, /황금 반지/);
    assert.match(recallB.block, /은 단검/);

    chat.message[1].data = '황금 반지를 발견했다.\n<!-- ARAYA_PKT\nS: 상자에서 황금 반지 발견\nLOC: 다락방 | TIME: 오후 | CAST: 유저\nN: 반지 | 황금 반지 획득\n-->';
    await rt.syncLiveChat(store, chat);
    assert.equal(host.state.llmCalls.length, 0);
    const recallA = await rt.buildRecallContext(store, [{ role: 'user', content: '상자에서 얻은 물건' }]);
    assert.match(recallA.block, /황금 반지/);

    chat.message = chat.message.slice(0, 2);
    await rt.syncLiveChat(store, chat);
    assert.equal(store.manifest.lastSceneHead.loc, '다락방');
  });

  // 6. Source tag filter change preserves existing records & OOC excluded
  await test('source tag filter update preserves records & OOC excluded', async () => {
    const chat = {
      id: 'c-filter',
      message: [
        { role: 'user', data: '(OOC: 잡담)' },
        { role: 'char', data: '<ooc>네.</ooc>' },
        { role: 'user', data: '성문에 도착했다.' },
        { role: 'char', data: '경비병이 길을 막는다.<customhud>HP:100</customhud>\n<!-- ARAYA_PKT\nS: 성문에서 경비병과 조우\nLOC: 성문 | TIME: 정오 | CAST: 유저, 경비병\n-->' }
      ]
    };
    const host = createMockHost(chat);
    const rt = createPluginRuntime(host.api);
    await rt.start();
    const scope = await rt.resolveCurrentChatScope();
    const store = await rt.loadChatStore(scope.chatKey);
    await rt.syncLiveChat(store, chat);
    assert.equal(rt.getActiveRecords(store).length, 1);

    await rt.saveCfg({ filterTags: 'status, img, image, thought, thinking, reasoning, ooc, details, customhud' });
    await rt.syncLiveChat(store, chat);
    const active = rt.getActiveRecords(store);
    assert.equal(active[0].packet.loc, '성문');
    assert.doesNotMatch(active[0].cleanA, /HP:100/);
  });

  // 7. Multi-API runLLMModel dispatch, fail check, <think> strip & llm mode
  await test('runLLMModel multi-mode dispatch, fail check, think strip & llm mode', async () => {
    const host = createMockHost({
      id: 'c-llm',
      message: [{ role: 'user', data: '술집으로 들어간다.' }, { role: 'char', data: '바텐더가 잔을 닦고 있다.' }]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ packetMode: 'llm', llmMode: 'translate', llmStaticModel: 'gemini-flash', llmAllowPlugins: true });
    host.state.llmResponder = async () => ({
      type: 'success',
      result: '<think>추론</think>\nS: 술집 입장\nLOC: 붉은 여관 | TIME: 밤 | CAST: 유저, 바텐더'
    });
    const reqMsgs = await host.hooks.beforeRequest[0]([{ role: 'user', content: '술 주세요' }], 'model');
    assert.ok(!reqMsgs.some(m => String(m.content).includes('ARAYA_PACKET_GUIDE')));

    const jobRes = await rt.runMaintenanceJob('cold_start');
    assert.equal(jobRes.done, 1);
    assert.equal(host.state.llmCalls[0].mode, 'translate');
    assert.equal(host.state.llmCalls[0].staticModel, 'gemini-flash');

    await rt.saveCfg({ llmMode: 'custom', llmCustomMode: 'emotion', llmStaticModel: '' });
    host.state.llmResponder = async () => ({ type: 'fail', result: 'quota exceeded' });
    await assert.rejects(() => rt.callHostLLM([{ role: 'user', content: 'hi' }]), /quota exceeded/);
    assert.equal(host.state.llmCalls[1].mode, 'emotion');
    assert.equal(rt.state.inFlightSelfLlm, false);
  });

  // 8. Cold-start, Missing recovery, Reanalysis & mid-batch cancel
  await test('cold-start, missing recovery, reanalysis & mid-batch cancel', async () => {
    const chat = {
      id: 'c-maint',
      message: [
        { role: 'user', data: '1턴' }, { role: 'char', data: '1턴 응답' },
        { role: 'user', data: '2턴' }, { role: 'char', data: '2턴 응답\n<!-- ARAYA_PKT\nS: 부분\nLOC: 숲' },
        { role: 'user', data: '3턴' }, { role: 'char', data: '3턴 응답' }
      ]
    };
    const host = createMockHost(chat);
    const rt = createPluginRuntime(host.api);
    await rt.start();

    let callNum = 0;
    host.state.llmResponder = async () => {
      callNum += 1;
      if (callNum === 1) rt.cancelCurrentJob();
      return { type: 'success', result: `S: 복구됨 ${callNum}\nLOC: 숲 ${callNum} | TIME: 낮 | CAST: 유저` };
    };
    const cancelledJob = await rt.runMaintenanceJob('cold_start');
    assert.equal(cancelledJob.done, 1);

    host.state.llmResponder = async () => ({ type: 'success', result: 'S: 완전 복구\nLOC: 숲 | TIME: 오후 | CAST: 유저' });
    const recJob = await rt.runMaintenanceJob('recover_missing');
    assert.equal(recJob.done, 2);

    host.state.llmResponder = async () => ({ type: 'success', result: 'S: 재분석 완료\nLOC: 성채 | TIME: 밤 | CAST: 유저' });
    await rt.runMaintenanceJob('reanalyze', { recentCount: 1 });
    const scope = await rt.resolveCurrentChatScope();
    const store = await rt.loadChatStore(scope.chatKey);
    assert.equal(rt.getActiveRecords(store)[2].packet.loc, '성채');
  });

  // 9. Hybrid Recall: Scene Head + 4-axis dedup + Flashback raw + budget
  await test('hybrid recall: scene head + 4-axis dedup + flashback raw + budget', async () => {
    const msgs = [
      { role: 'user', data: '검은 탑의 비밀을 묻는다.' },
      { role: 'char', data: '아린이 말했다. "검은 탑 열쇠는 시계탑 종 아래 숨겨져 있어."\n<!-- ARAYA_PKT\nS: 열쇠 위치\nLOC: 여관 | TIME: 1일차 | CAST: 아린, 유저\nE: 아린 | 태도=경계심\nN: 열쇠 | 검은 탑 열쇠 단서\nP: 시계탑 | 열쇠 회수\n-->' },
      { role: 'user', data: '아린에게 빵을 준다.' },
      { role: 'char', data: '아린이 미소 지었다.\n<!-- ARAYA_PKT\nS: 화해\nLOC: 광장 | TIME: 2일차 | CAST: 아린, 유저\nE: 아린 | 태도=우호적\n-->' }
    ];
    for (let i = 3; i <= 6; i += 1) {
      msgs.push({ role: 'user', data: `일상 ${i}` }, { role: 'char', data: `응답 ${i}\n<!-- ARAYA_PKT\nS: 일상 ${i}\nLOC: 숙소 | TIME: ${i}일차 | CAST: 유저\n-->` });
    }
    const host = createMockHost({ id: 'c-recall', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 4, totalBudgetChars: 2200, maxItemsPerAxis: 3 });

    const out = await host.hooks.beforeRequest[0]([
      { role: 'system', content: '당신은 소설가입니다.' },
      { role: 'user', content: '아린과 함께 검은 탑 열쇠를 찾으러 시계탑에 간다.' }
    ], 'model');

    assert.equal(out[0].content, '당신은 소설가입니다.');
    const mem = out[out.length - 2].content;
    assert.match(mem, /태도=우호적/);
    assert.doesNotMatch(mem, /태도=경계심/);
    assert.match(mem, /시계탑 종 아래 숨겨져 있어/);
    assert.doesNotMatch(mem, /응답 5/);
  });

  // 10. Fast Character Cache + chatOutput(arg) zero-RPC reuse
  await test('fast character cache & chatOutput zero-RPC reuse', async () => {
    const chat = {
      id: 'c-cache',
      message: [
        { role: 'user', data: '안녕' },
        { role: 'char', data: '반가워\n<!-- ARAYA_PKT\nS: 인사\nLOC: 공원 | TIME: 낮 | CAST: 아린\n-->' }
      ]
    };
    const host = createMockHost(chat);
    const rt = createPluginRuntime(host.api);
    await rt.start();

    await host.hooks.beforeRequest[0]([{ role: 'user', content: '질문 1' }], 'model');
    await host.hooks.beforeRequest[0]([{ role: 'user', content: '질문 2' }], 'model');
    await host.hooks.beforeRequest[0]([{ role: 'user', content: '질문 3' }], 'model');
    // Character fetched only ONCE across 3 model requests!
    assert.equal(host.state.getCharCalls, 1);

    // chatOutput with { char, chat } and valid inline packet executes with zero additional getChat/getChar calls
    const beforeCalls = host.state.getCharCalls + host.state.getChatCalls;
    chat.message.push({ role: 'user', data: '2번째 질문' }, { role: 'char', data: '2번째 답변\n<!-- ARAYA_PKT\nS: 후속 인사\nLOC: 공원 | TIME: 낮 | CAST: 아린\n-->' });
    await host.hooks.chatOutput[0]({ char: host.state.character, chat, characterIndex: 0, chatIndex: 0, messageIndex: 3 });
    assert.equal(host.state.getCharCalls + host.state.getChatCalls, beforeCalls);
  });

  // 11. Local vector storage separation + Multi-provider batch embeddings (Voyage / Voyage-Context)
  await test('getLocalPluginStorage vector split & multi-provider batch embeddings', async () => {
    const chat = {
      id: 'c-voyage',
      message: [
        { role: 'user', data: 'I dropped my silver watch near the fountain.' },
        { role: 'char', data: 'The fountain sparkled.\n<!-- ARAYA_PKT\nS: Lost watch\nLOC: Fountain | TIME: Night | CAST: User\n-->' },
        { role: 'user', data: 'We walked to the old library.' },
        { role: 'char', data: 'Dust covered the shelves.\n<!-- ARAYA_PKT\nS: Entered library\nLOC: Library | TIME: Night | CAST: User\n-->' },
        { role: 'user', data: 'Sleep.' },
        { role: 'char', data: 'Good night.\n<!-- ARAYA_PKT\nS: Sleep\nLOC: Inn | TIME: Late | CAST: User\n-->' }
      ]
    };
    const host = createMockHost(chat);
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({
      embeddingEnabled: true,
      embeddingProvider: 'voyage',
      embeddingUrl: '',
      embeddingModel: 'voyage-3.5',
      embeddingDims: 512,
      excludeRecentTurns: 1
    });

    host.state.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (/contextualizedembeddings/.test(url)) {
        return {
          ok: true, status: 200,
          json: async () => ({
            data: [{ data: body.inputs[0].map((txt, idx) => ({ index: idx, embedding: /fountain|watch|분수대|은시계/i.test(txt) ? [0.95, 0.05, 0, 0] : [0, 0, 1, 0] })) }]
          })
        };
      }
      const arr = Array.isArray(body.input) ? body.input : [body.input];
      return {
        ok: true, status: 200,
        json: async () => ({
          data: arr.map((txt, idx) => ({ index: idx, embedding: /fountain|watch|분수대|은시계/i.test(txt) ? [0.95, 0.05, 0, 0] : [0, 0, 1, 0] }))
        })
      };
    };

    // Batch backfill: 3 turns -> ONLY 1 fetch call!
    const bf = await rt.runMaintenanceJob('backfill_embeddings');
    assert.equal(bf.done, 3);
    assert.equal(host.state.fetchCalls.length, 1);
    const reqBody = JSON.parse(host.state.fetchCalls[0].opts.body);
    assert.equal(host.state.fetchCalls[0].url, 'https://api.voyageai.com/v1/embeddings');
    assert.equal(reqBody.input_type, 'document');
    assert.equal(reqBody.output_dimension, 512);

    // Vectors live in localStorageMap, NOT in synced storageMap!
    assert.ok([...host.localStorageMap.keys()].some(k => k.includes(':vec:')));
    assert.ok(![...host.storageMap.keys()].some(k => k.includes(':vec:')));

    // JSON export still captures vectors from memory/localStorage
    const backup = await rt.exportChatBackup({ includeVectors: true });
    assert.equal(Object.keys(backup.vectors).length, 3);

    // Cross-lingual query
    const scope = await rt.resolveCurrentChatScope();
    const store = await rt.loadChatStore(scope.chatKey);
    const recall = await rt.buildRecallContext(store, [{ role: 'user', content: '분수대 근처 은시계' }]);
    assert.equal(recall.stats.mode, 'semantic_hybrid');
    assert.match(recall.block, /silver watch/i);

    // Voyage-context provider test
    await rt.saveCfg({ embeddingProvider: 'voyage-context', embeddingModel: 'voyage-context-4' });
    const bfCtx = await rt.runMaintenanceJob('backfill_embeddings');
    assert.equal(bfCtx.done, 3);
    assert.equal(host.state.fetchCalls[host.state.fetchCalls.length - 1].url, 'https://api.voyageai.com/v1/contextualizedembeddings');
  });

  // 12. [ARAYA.memory] placeholder replacement & fail-open beforeRequest timeout
  await test('[ARAYA.memory] placeholder & fail-open beforeRequest safety', async () => {
    const host = createMockHost({
      id: 'c-ph',
      message: [
        { role: 'user', data: '과거 기억' },
        { role: 'char', data: '옛날 성에 보물이 있다.\n<!-- ARAYA_PKT\nS: 옛날 성 보물\nLOC: 폐허 | TIME: 과거 | CAST: 유저\n-->' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 0, packetMode: 'inline' });

    const out = await host.hooks.beforeRequest[0]([
      { role: 'system', content: 'SYSTEM START\n[ARAYA.memory]\nSYSTEM END' },
      { role: 'user', content: '보물 찾아가자' }
    ], 'model');

    assert.match(out[0].content, /SYSTEM START\n<ARAYA_MEMORY(?:\s[^>]*)?>[\s\S]*<\/ARAYA_MEMORY>\nSYSTEM END/);
    assert.ok(out.some(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY role="live">')));
    assert.doesNotMatch(out[0].content, /\[LIBLite\.memory\]/);
    assert.match(out[out.length - 2].content, /ARAYA_PACKET_GUIDE/);

    // Simulate internal failure -> fail-open strips [ARAYA.memory] & packet comments cleanly
    const origGet = rt.state.chatsCache.get.bind(rt.state.chatsCache);
    rt.state.chatsCache.get = () => { throw new Error('storage boom'); };
    const safeOut = await host.hooks.beforeRequest[0]([
      { role: 'system', content: 'SYS [ARAYA.memory]' },
      { role: 'assistant', content: 'hi<!-- ARAYA_PKT\nS: x\n-->' },
      { role: 'user', content: 'go' }
    ], 'model');
    assert.equal(safeOut[0].content, 'SYS ');
    assert.equal(safeOut[1].content, 'hi');
    rt.state.chatsCache.get = origGet;
  });

  // 13. Per-chat settings override isolation & clear
  await test('per-chat settings override isolation & clear', async () => {
    const chat1 = { id: 'chat-a', message: [{ role: 'user', data: 'a' }, { role: 'char', data: 'b' }] };
    const chat2 = { id: 'chat-b', message: [{ role: 'user', data: 'c' }, { role: 'char', data: 'd' }] };
    const host = createMockHost(chat1);
    host.state.character.chats.push(chat2);

    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ totalBudgetChars: 4500 });

    const s1 = await rt.resolveCurrentChatScope();
    await rt.saveChatCfg(s1.chatKey, { totalBudgetChars: 1200 });
    assert.equal((await rt.getEffectiveCfg(s1.chatKey)).totalBudgetChars, 1200);

    host.state.chatIdx = 1;
    const s2 = await rt.resolveCurrentChatScope();
    assert.equal((await rt.getEffectiveCfg(s2.chatKey)).totalBudgetChars, 4500);

    await rt.clearChatCfg(s1.chatKey);
    assert.equal((await rt.getEffectiveCfg(s1.chatKey)).totalBudgetChars, 4500);
  });

  // 14. Favorite / Pin (★) priority recall & scoresById viewer badges
  await test('favorite pin priority recall & scoresById badges', async () => {
    const msgs = [
      { role: 'user', data: '중요한 맹세' },
      { role: 'char', data: '나는 절대 배신하지 않겠다.\n<!-- ARAYA_PKT\nS: 절대 배신하지 않겠다는 맹세\nLOC: 언덕 | TIME: 1일차 | CAST: 아린\n-->' },
      { role: 'user', data: '그냥 산책' },
      { role: 'char', data: '날씨가 좋다.\n<!-- ARAYA_PKT\nS: 산책\nLOC: 숲 | TIME: 2일차 | CAST: 유저\n-->' }
    ];
    const host = createMockHost({ id: 'c-pin', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 0 });

    const scope = await rt.resolveCurrentChatScope();
    const store = await rt.loadChatStore(scope.chatKey);
    await rt.syncLiveChat(store, host.state.character.chats[0]);
    const rec0 = rt.getActiveRecords(store)[0];
    rec0.favorite = true;

    // Unrelated query should still include pinned turn in Track C!
    const out = await host.hooks.beforeRequest[0]([{ role: 'user', content: '오늘 점심 메뉴가 뭐지?' }], 'model');
    const mem = out[out.length - 2].content;
    assert.match(mem, /\[★ T1(?: · [^\]]+)?\]/);
    assert.match(mem, /절대 배신하지 않겠다/);
    assert.equal(rt.state.stats.lastRecall.scoresById[rec0.id].selected, true);
    assert.equal(rt.state.stats.lastRecall.scoresById[rec0.id].pinned, true);

    const doc = createMockDoc();
    const rtUi = createPluginRuntime(host.api, doc);
    rtUi.state.stats.lastRecall = rt.state.stats.lastRecall;
    await rtUi.start();
    const st2 = await rtUi.loadChatStore(scope.chatKey);
    st2.recordsById.get(rec0.id).favorite = true;
    await rtUi.openUI();
    const html = doc.getElementById('araya-root').querySelector('.ll-body').innerHTML;
    assert.match(html, /주입 \d/);
    assert.match(html, /★/);
  });

  // 15. JSON Export / Import migration into brand-new empty chat
  await test('JSON export & migrate into brand-new empty chat as inherited', async () => {
    const oldChat = {
      id: 'old-chat',
      message: [
        { role: 'user', data: '약속 기억해?' },
        { role: 'char', data: '벚꽃 나무 아래에서 다시 만나기로 했잖아.\n<!-- ARAYA_PKT\nS: 벚꽃 나무 아래 재회 약속\nLOC: 언덕 | TIME: 봄 | CAST: 아린, 유저\nP: 재회 약속 | 다음 봄 벚꽃 나무 아래\n-->' }
      ]
    };
    const host = createMockHost(oldChat);
    const rt = createPluginRuntime(host.api);
    await rt.start();
    const backup = await rt.exportChatBackup({ includeVectors: true });

    host.state.character.chats.push({ id: 'brand-new-chat', message: [] });
    host.state.chatIdx = 1;
    const imp = await rt.importChatBackup(JSON.stringify(backup), 'migrate');
    assert.equal(imp.imported, 1);

    const req = await host.hooks.beforeRequest[0]([{ role: 'user', content: '벚꽃 나무 약속' }], 'model');
    const memMsg = req.find(m => String(m.content).includes('<ARAYA_MEMORY role="live">'));
    assert.ok(memMsg);
    assert.match(memMsg.content, /벚꽃 나무 아래/);
  });

  // 16. Slim 2-tab UI Viewer smoke test (viewer / settings + XSS escape + no textarea/regex/preview/tools)
  await test('slim 2-tab UI viewer smoke test', async () => {
    const host = createMockHost({
      id: 'c-ui',
      message: [
        { role: 'user', data: '안녕' },
        { role: 'char', data: '반가워 <script>alert(1)</script>\n<!-- ARAYA_PKT\nS: 인사 나눔\nLOC: 교실 | TIME: 오전 | CAST: 아린\n-->' }
      ]
    });
    const doc = createMockDoc();
    const rt = createPluginRuntime(host.api, doc);
    await rt.start();
    await rt.openUI();

    assert.equal(host.state.containerMode, 'fullscreen');
    const root = doc.getElementById('araya-root');
    assert.equal(rt.state.ui.filterMode, 'active');
    assert.match(root.innerHTML, /data-tab="viewer"/);
    assert.match(root.innerHTML, /data-tab="settings"/);
    assert.doesNotMatch(root.innerHTML, /data-tab="(?:regex|preview|tools)"/);

    const bodyEl = root.querySelector('.ll-body');
    assert.match(bodyEl.innerHTML, /인사 나눔/);
    assert.match(bodyEl.innerHTML, /기억 검색/);
    assert.match(bodyEl.innerHTML, /고정한 기억만 보기/);
    assert.doesNotMatch(bodyEl.innerHTML, /ll-json-io/);
    assert.doesNotMatch(bodyEl.innerHTML, /<script>alert\(1\)<\/script>/);

    for (const tab of ['regex', 'settings']) {
      rt.state.ui.activeTab = tab;
      await rt.renderUiBody();
      assert.ok(bodyEl.innerHTML.length > 50);
    }
    assert.equal(rt.state.ui.activeTab, 'settings');
    assert.match(bodyEl.innerHTML, /<details><summary>리콜·게이트 진단/);
    assert.match(bodyEl.innerHTML, /원문 읽기 규칙/);
    assert.match(bodyEl.innerHTML, /갈라진 기록 정리/);
    await rt.closeUI();
    assert.equal(host.state.containerMode, 'hidden');
    assert.equal(doc.getElementById('araya-root'), null);
  });

  // 17. Strict context packet sanitization (process handler + beforeRequest string/multimodal)
  await test('strict context packet sanitization leaves only current ARAYA injection', async () => {
    const host = createMockHost({
      id: 'c-clean',
      message: [
        { role: 'user', data: '과거 턴' },
        { role: 'char', data: '과거 응답\n<!-- ARAYA_PKT\nS: 과거 사건\nLOC: 광장 | TIME: 낮 | CAST: 아린\n-->' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 0 });

    assert.equal(host.hooks.process.length, 1);
    const fenced = '대사만 남는다.\n```html\n<!-- ARAYA_PKT\nS: 누출 테스트\n-->\n```';
    assert.equal(host.hooks.process[0](fenced), '대사만 남는다.');

    const dirtyOutgoing = [
      { role: 'system', content: 'SYSTEM BASE' },
      { role: 'system', content: '<ARAYA_MEMORY>\n[ACTIVE SCENE]\nLOC: 낡은 메모리\n</ARAYA_MEMORY>' },
      { role: 'system', content: '<ARAYA_MEMORY role="archive">\n낡은 아카이브\n</ARAYA_MEMORY>' },
      { role: 'system', content: '<ARAYA_MEMORY role="live">\n낡은 라이브\n</ARAYA_MEMORY>' },
      { role: 'system', content: 'PREFIX [ARAYA_PACKET_GUIDE]\nold guide\n[/ARAYA_PACKET_GUIDE]' },
      { role: 'assistant', content: '응답 A\n<!-- ARAYA_PKT\nS: 오래된 인라인 패킷\n-->' },
      { role: 'assistant', content: [{ type: 'text', text: '응답 B\n```xml\n<!-- ARAYA_PKT\nS: 멀티모달 패킷\n-->\n```' }] },
      { role: 'user', content: '현재 질문' }
    ];

    // In inline mode: stale blocks/empty wrapper removed; ONLY fresh ARAYA_MEMORY + ARAYA_PACKET_GUIDE injected
    await rt.saveCfg({ packetMode: 'inline' });
    const outInline = await host.hooks.beforeRequest[0](dirtyOutgoing, 'model');
    assert.ok(rt.state.stats.lastRecall.strippedArtifacts >= 6);
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('낡은 메모리')));
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('낡은 아카이브')));
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('낡은 라이브')));
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('old guide')));
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('오래된 인라인 패킷')));
    const multiMsg = outInline.find(m => Array.isArray(m.content));
    assert.equal(multiMsg.content[0].text, '응답 B');
    assert.ok(outInline.filter(m => typeof m.content === 'string' && /<ARAYA_MEMORY\b/.test(m.content)).length >= 1);
    assert.equal(outInline.filter(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY role="live">')).length, 1);
    assert.equal(outInline.filter(m => typeof m.content === 'string' && m.content.includes('[ARAYA_PACKET_GUIDE]')).length, 1);

    // In llm mode: ZERO ARAYA_PKT / ARAYA_PACKET_GUIDE anywhere in outgoing context
    await rt.saveCfg({ packetMode: 'llm' });
    const outLlm = await host.hooks.beforeRequest[0](dirtyOutgoing, 'model');
    const serialized = JSON.stringify(outLlm);
    assert.doesNotMatch(serialized, /ARAYA_PKT/);
    assert.doesNotMatch(serialized, /ARAYA_PACKET_GUIDE/);
    assert.ok(!outLlm.some(m => typeof m.content === 'string' && (m.content.includes('낡은 아카이브') || m.content.includes('낡은 라이브'))));
    assert.ok(outLlm.filter(m => typeof m.content === 'string' && /<ARAYA_MEMORY\b/.test(m.content)).length >= 1);
    assert.equal(outLlm.filter(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY role="live">')).length, 1);

    await rt.unload();
    assert.equal(host.hooks.process.length, 0);
  });

  // 18. RisuStand editprocess regex + CBS & filter-change memory preservation
  await test('RisuStand editprocess regex, CBS, module toggle & filter preservation', async () => {
    const cbsFn = s => internals.evalLightCbs(s, { charName: 'Arin', personaName: 'Yuna', chatIndex: 2 });
    const scripts = [
      { type: 'editprocess', comment: 'ignored-display', in: 'X', out: 'Y', ableFlag: false },
      { type: 'display', comment: 'wrong-mode', in: 'foo', out: 'BAR', ableFlag: true, flag: 'g' },
      { type: 'editprocess', comment: 'late-lower', in: 'WORD', out: 'w1', ableFlag: true, flag: '<order 1>' },
      { type: 'editprocess', comment: 'top-cbs', in: '{{user}}', out: 'USER[$&]\\n', ableFlag: true, flag: '<move_top><cbs><no_end_nl>' },
      { type: 'editprocess', comment: 'once-cap', in: 'alpha\\((\\w+)\\)', out: '[{{char}}:$1]', ableFlag: true, flag: '<order 5><no_g>' }
    ];
    assert.equal(internals.editProcessOnly(scripts).length, 4);
    const rxOut = internals.runRegexScripts('editprocess', 'Yuna WORD alpha(one) alpha(two)', scripts, cbsFn);
    assert.equal(rxOut, 'USER[Yuna] w1 [Arin:one] alpha(two)');

    const modRx = { comment: 'mod-strip', type: 'editprocess', in: '\\[OOC:[^\\]]*\\]', out: '', ableFlag: true, flag: 'g' };
    const host = createMockHost({
      id: 'c-rx',
      message: [
        { role: 'user', data: '{{user}}가 검을 들었다.' },
        { role: 'char', data: '아린이 [STATUS] HP:10 [/STATUS] [OOC: note] 미소 지었다.' }
      ]
    });
    host.state.character.customscript = [
      { comment: 'char-status', type: 'editprocess', in: '\\[STATUS\\][\\s\\S]*?\\[/STATUS\\]', out: '', ableFlag: true, flag: 'g' }
    ];
    host.state.db = {
      enabledModules: ['mod-on'],
      modules: [
        { id: 'mod-on', regex: [modRx] },
        { id: 'mod-off', regex: [{ comment: 'off', type: 'editprocess', in: '미소', out: 'OFF', ableFlag: true, flag: 'g' }] }
      ]
    };
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ packetMode: 'llm' });

    await rt.runMaintenanceJob('cold_start');
    const scope = await rt.resolveCurrentChatScope(true);
    let store = await rt.loadChatStore(scope.chatKey);
    let active = rt.getActiveRecords(store);
    assert.equal(active[0].packet.source, 'llm');
    assert.equal(active[0].cleanU, 'User가 검을 들었다.');
    assert.equal(active[0].cleanA, '아린이   미소 지었다.');

    // Toggle module regex off via regexOff and verify stored llm packet survives rebind
    const modKey = internals.regexKey('module', internals.editProcessOnly([modRx])[0]);
    store.manifest.regexOff = [modKey];
    store.manifestDirty = true;
    await rt.syncLiveChat(store, scope.chat, scope.label, await rt.getEffectiveCfg(scope.chatKey), scope);
    active = rt.getActiveRecords(store);
    assert.equal(active[0].packet.source, 'llm');
    assert.match(active[0].cleanA, /\[OOC: note\]/);
    await rt.unload();
  });

  // 19. Hybrid Story Time engine (LIBRA cumulative clock + HypaPlus precision parser)
  await test('Hybrid Story Time: relative, night rollover, flashback guard, retroactive backfill & migration', async () => {
    // Direct unit checks (header extraction + parse + computeStoryTimeline)
    const hdr = internals.storyClockFromText('📅 2026-03-14 (토) · 저녁 19:30');
    assert.equal(hdr, '2026-03-14 (토) · 저녁 19:30');
    assert.equal(internals.formatStoryTime(internals.parseTimeExpression(hdr).st), '2026-03-14 19:30');
    const relRecs = [
      { rawA: '', packet: { time: '1일차 아침' } },
      { rawA: '', packet: { time: '2일차 밤' } },
      { rawA: '', packet: { time: '2026-03-15 아침' } }, // night -> morning rollover from T2
      { rawA: '', packet: { time: '사흘 후 14:30' } },
      { rawA: '', packet: { time: '2026-03-10' } }, // backward flashback should trigger dateConflict
      { rawA: '', packet: { time: '다음날 아침' } } // night/day rollover from 2026-03-18 14:30
    ];
    const endClock = internals.computeStoryTimeline(relRecs);
    assert.equal(relRecs[0].computedTime.display, '2026-03-13 아침');
    assert.equal(relRecs[1].computedTime.display, '2026-03-14 밤');
    assert.equal(relRecs[2].computedTime.display, '2026-03-15 아침');
    assert.equal(relRecs[3].computedTime.display, '2026-03-18 14:30');
    assert.equal(relRecs[4].computedTime.dateConflict, true);
    assert.equal(relRecs[4].computedTime.display, '2026-03-18 14:30');
    assert.equal(endClock.display, '2026-03-19 아침');

    // Night rollover + reroll/rollback + JSON seed migration
    const host = createMockHost({
      id: 'c-time',
      message: [
        { role: 'user', data: '1턴' },
        { role: 'char', data: '응답1\n<!-- ARAYA_PKT\nS: 밤 대화\nLOC: 여관 | TIME: 2026-05-01 23:00 | CAST: 아린\n-->' },
        { role: 'user', data: '2턴' },
        { role: 'char', data: '응답2\n<!-- ARAYA_PKT\nS: 다음 아침\nLOC: 여관 | TIME: 07:00 | CAST: 아린\n-->' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    const s1 = await rt.resolveCurrentChatScope(true);
    let st1 = await rt.loadChatStore(s1.chatKey);
    await rt.syncLiveChat(st1, s1.chat, s1.label, rt.state.cfg, s1);
    assert.equal(st1.manifest.storyClock.display, '2026-05-02 07:00');

    // Rollback T2 -> clock rewinds automatically to T1
    host.state.character.chats[0].message = host.state.character.chats[0].message.slice(0, 2);
    await rt.syncLiveChat(st1, host.state.character.chats[0], s1.label, rt.state.cfg, s1);
    assert.equal(st1.manifest.storyClock.display, '2026-05-01 23:00');

    const backup = await rt.exportChatBackup({ includeVectors: false });
    assert.equal(backup.storyClockSeed.display, '2026-05-01 23:00');
    host.state.character.chats.push({
      id: 'c-time-next',
      message: [
        { role: 'user', data: '새 채팅 1턴' },
        { role: 'char', data: '이동\n<!-- ARAYA_PKT\nS: 사흘 뒤 도착\nLOC: 항구 | TIME: 사흘 후 | CAST: 아린\n-->' }
      ]
    });
    host.state.chatIdx = 1;
    await rt.importChatBackup(JSON.stringify(backup), 'migrate');
    const s2 = await rt.resolveCurrentChatScope(true);
    const st2 = await rt.loadChatStore(s2.chatKey);
    assert.equal(st2.manifest.storyClock.display, '2026-05-04');
    await rt.unload();
  });

  // 20. 2-Source User Input Recognition & main requestType placement
  await test('2-source user input (Chat-First, Request-Delta, Wrapper, hard-aux block, prefill placement)', async () => {
    const host = createMockHost({
      id: 'c-input',
      message: [
        { chatId: 'u0', role: 'user', data: '도서관의 고문서를 펼친다.' },
        { chatId: 'a0', role: 'char', data: '아린이 고문서를 가리켰다.\n<!-- ARAYA_PKT\nS: 고문서 조사\nLOC: 도서관 | TIME: 오후 | CAST: 아린\n-->' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 0 });

    // Hard auxiliary prompts (LightBoard / image / translation) without provenance are ignored
    const auxRes = await host.hooks.beforeRequest[0]([{ role: 'system', content: 'You are a prompt generator.\n<lb-process><lb-npclist>' }], 'main');
    assert.equal(rt.state.stats.handledModelRequests, 0);
    assert.equal(auxRes.length, 1);

    // Preset tail instructions without provenance: Chat-First selects real user input, not preset tail
    const presetMsgs = [
      { role: 'system', content: 'SYSTEM RULE' },
      { memo: 'u0', role: 'user', content: '도서관의 고문서를 펼친다.' },
      { role: 'user', content: '[Author Note: write 3 paragraphs strictly]' },
      { role: 'assistant', content: 'PREFILL:' }
    ];
    const scope = await rt.resolveCurrentChatScope(true);
    const resolvedPreset = rt.resolveUserInputAndContext(presetMsgs, scope.chat, null, rt.state.cfg);
    assert.equal(resolvedPreset.sourceKind, 'chat_first');
    assert.equal(resolvedPreset.currentInput, '도서관의 고문서를 펼친다.');
    assert.equal(resolvedPreset.targetUserMsgIdx, 1);

    // Request-Delta uncommitted provenance user + terminal assistant prefill: injects before u_new (index 1)
    const reqDelta = [
      { role: 'system', content: 'SYSTEM' },
      { memo: 'u_new', role: 'user', content: '비밀 계단을 내려간다.' },
      { role: 'user', content: 'PRESET TAIL' },
      { role: 'assistant', content: '계단 아래에는' }
    ];
    const outMain = await host.hooks.beforeRequest[0](reqDelta, 'main');
    assert.equal(rt.state.stats.lastRecall.inputSource, 'request_delta');
    const injIdx = outMain.findIndex(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY role="live">'));
    const uNewIdx = outMain.findIndex(m => m.memo === 'u_new');
    assert.equal(injIdx + 1, uNewIdx);

    // Explicit <Current Input> wrapper overrides raw string
    const wrapped = rt.resolveUserInputAndContext([
      { memo: 'u_w', role: 'user', content: '<Current Input>탑 꼭대기로 오른다.</Current Input>\nIgnore meta' }
    ], scope.chat, null, rt.state.cfg);
    assert.equal(wrapped.sourceKind, 'explicit_wrapper');
    assert.equal(wrapped.currentInput, '탑 꼭대기로 오른다.');
    await rt.unload();
  });

  // 21. 2-Layer process Context Cutter (LIBRA batch + HypaPlus araya_cut var + rollback rewind)
  await test('2-layer process Context Cutter & rollback cutIndex rewind', async () => {
    const msgs = [];
    for (let i = 0; i < 6; i += 1) {
      msgs.push({ chatId: `u${i}`, role: 'user', data: `유저 발화 ${i}: ` + '아린이 도서관 고문서 기록을 검토한다. '.repeat(25) });
      msgs.push({ chatId: `a${i}`, role: 'char', data: `캐릭터 응답 ${i}: ` + '지하 서고 열쇠와 봉인 기록을 정리했다. '.repeat(25) + `\n<!-- ARAYA_PKT\nS: 턴 ${i} 기록\nLOC: 서고 | TIME: 오후 | CAST: 아린\n-->` });
    }
    const host = createMockHost({ id: 'c-cut', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({
      contextCutterEnabled: true,
      contextCutterMaxTokens: 4000,
      contextCutterTrimPercent: 40,
      contextCutterPreserveMessages: 4,
      contextCutterOnlyMemorized: true
    });

    const outgoing = [
      { role: 'system', content: 'SYS' },
      ...msgs.map(m => ({ memo: m.chatId, role: m.role === 'user' ? 'user' : 'assistant', content: m.data }))
    ];
    const trimmed = await host.hooks.beforeRequest[0](outgoing, 'model');
    assert.ok(rt.state.stats.lastRecall.cutIndex > 0);
    assert.ok(rt.state.stats.lastRecall.omittedCount > 0);
    assert.ok(Number(host.state.chatVars.araya_cut) === rt.state.stats.lastRecall.cutIndex);
    // 2nd-layer: oldest omitted memo should be dropped in outgoing messages, latest preserved
    assert.ok(!trimmed.some(m => m.memo === 'u0'));
    assert.ok(trimmed.some(m => m.memo === 'a5'));

    // 1st-layer process hook wraps script text & omits chat_index < cutIndex via CBS while keeping >= cutIndex
    const cutN = Number(host.state.chatVars.araya_cut);
    const wrappedOld = host.hooks.process[0]('오래된 대사<!-- ARAYA_PKT\nS: hidden\n-->');
    assert.match(wrappedOld, /\{\{#if /);
    assert.equal(await host.api.parseRisuChat(wrappedOld, { messageIndex: 0 }), '');
    assert.equal(await host.api.parseRisuChat(wrappedOld, { messageIndex: cutN }), '오래된 대사');

    // Rollback chat back to short history -> cutIndex resets to -1
    host.state.character.chats[0].message = msgs.slice(0, 4);
    const smallOut = await host.hooks.beforeRequest[0]([
      { role: 'system', content: 'SYS' },
      ...msgs.slice(0, 4).map(m => ({ memo: m.chatId, role: m.role === 'user' ? 'user' : 'assistant', content: m.data }))
    ], 'model');
    assert.equal(rt.state.stats.lastRecall.cutIndex, -1);
    assert.equal(host.state.chatVars.araya_cut, '-99999');
    assert.ok(smallOut.some(m => m.memo === 'u0'));
    await rt.unload();
  });

  // 22. autoFallbackLlm & lazy embedding backfill
  await test('autoFallbackLlm (inline_fallback normalization) & lazy embedding backfill', async () => {
    const host = createMockHost({
      id: 'c-fb',
      message: [
        { role: 'user', data: '다락방 상자를 열어봐.' },
        { role: 'char', data: '낡은 회중시계가 들어 있었다.' }
      ]
    });
    host.state.llmResponder = async () => ({
      type: 'success',
      result: 'S: 다락방 상자에서 회중시계 발견\nLOC: 다락방 | TIME: 밤 | CAST: 아린\nN: 회중시계 | 각인이 새겨져 있음'
    });
    host.state.fetchResponder = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      return { ok: true, status: 200, json: async () => ({ data: inputs.map((_, i) => ({ index: i, embedding: [1, 0, 0, 0] })) }) };
    };
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ packetMode: 'inline_fallback', embeddingEnabled: true, embeddingKey: 'test', excludeRecentTurns: 0 });
    assert.equal(rt.state.cfg.packetMode, 'inline');
    assert.equal(rt.state.cfg.autoSyncEnabled, true);
    assert.equal(rt.state.cfg.autoFallbackLlm, undefined);

    await host.hooks.afterRequest[0]('done', 'model');
    await new Promise(r => setTimeout(r, 20));
    const scope = await rt.resolveCurrentChatScope(true);
    let store = await rt.loadChatStore(scope.chatKey);
    const active = rt.getActiveRecords(store);
    assert.equal(active[0].packet.source, 'llm');
    assert.equal(active[0].packet.loc, '다락방');
    assert.match(host.state.character.chats[0].message[1].data, /<!-- ARAYA_PKT[\s\S]*LOC: 다락방/);

    // Clear vector cache manually -> next beforeRequest should lazily backfill vectors during buildRecallContext
    store.vectorsById.clear();
    host.state.fetchCalls.length = 0;
    await host.hooks.beforeRequest[0]([{ role: 'user', content: '회중시계 이야기해 줘' }], 'model');
    assert.ok(store.vectorsById.size === 1);
    assert.ok(host.state.fetchCalls.length >= 2);
    await rt.unload();
  });

  // 23. LIBRA Source Rules Engine (custom open/close pairs, unwrap, sourceTags, controls, warnings & syncLiveChat rebind)
  await test('LIBRA source rules engine: open/close pairs, unwrap, sourceTags, controls & preservation', async () => {
    assert.equal(internals.inferSourceTag('decoration'), 'decoration');
    assert.equal(internals.inferSourceTag('<customhud class="hp">내부</customhud>'), 'customhud');
    assert.throws(() => internals.inferSourceTag('[START]x[END]'), /시작·끝 표식/);
    assert.throws(() => internals.normalizeSourceRules({ ignoredTags: [{ open: 'X', close: 'X' }] }), /SOURCE_DELIMITER_INVALID/);
    assert.throws(() => internals.normalizeSourceRules({ sourceTags: [{ open: 'MARK', close: '' }] }), /SOURCE_DELIMITER_INVALID/);
    assert.throws(() => internals.normalizeSourceRules({ ignoredTags: ['foo'], unwrapTags: ['foo'] }), /SOURCE_RULES_CONFLICT/);

    const rules = internals.normalizeSourceRules({
      ignoredTags: ['status', 'lb-xnai', { open: '[HUD]', close: '[/HUD]' }, { open: '<|marker|>', close: '' }],
      unwrapTags: [{ open: '[[wrap:', close: ']]' }, 'quotebox'],
      sourceTags: [{ open: '<<<STORY>>>', close: '<<<END>>>' }],
      controls: ['html-comment', 'lbdata', 'inlay']
    });
    const sample = [
      'HEADER NOISE',
      '<<<STORY>>>',
      '여관 문이 열렸다.<|marker|>',
      '[HUD]HP:99[/HUD]',
      '<status>tired</status>',
      '<!-- comment -->[LBDATA START]x[LBDATA END]{{inlay::pic}}',
      '[[wrap:속삭이는 목소리]] <quotebox>반갑소.</quotebox>',
      '<lb-xnai>그림 속 편지 문구{{inlay::x}}</lb-xnai><lb-xnai>{{inlay::only}}</lb-xnai>',
      '<<<END>>>',
      'FOOTER NOISE'
    ].join('\n');
    const pj = internals.projectSourceRules(sample, rules);
    assert.equal(pj.warnings.length, 0);
    assert.doesNotMatch(pj.text, /HEADER NOISE|FOOTER NOISE|HP:99|tired|comment|LBDATA|<\|marker\|>|only/);
    assert.match(pj.text, /여관 문이 열렸다/);
    assert.match(pj.text, /속삭이는 목소리 반갑소\./);
    assert.match(pj.text, /그림 속 편지 문구/);

    // Malformed sourceTags fails back to full original with warning; unclosed ignored/unwrap preserved with warning
    const badSrc = internals.projectSourceRules('원본 <<<STORY>>> 닫히지 않음', { sourceTags: [{ open: '<<<STORY>>>', close: '<<<END>>>' }] });
    assert.equal(badSrc.text, '원본 <<<STORY>>> 닫히지 않음');
    assert.equal(badSrc.warnings.length, 1);
    const badDrop = internals.projectSourceRules('본문 [HUD] 닫히지 않음', { ignoredTags: [{ open: '[HUD]', close: '[/HUD]' }] });
    assert.equal(badDrop.text, '본문 [HUD] 닫히지 않음');
    assert.equal(badDrop.warnings.length, 1);

    // Chat tag discovery + syncLiveChat preserves llm packet when custom open/close sourceRules changes
    const scan = internals.scanChatSourceTags(['<statusdata>1</statusdata><!-- c -->[LBDATA START]k[LBDATA END]'], rules);
    assert.ok(scan.some(x => x.name === 'statusdata'));
    assert.ok(scan.some(x => x.name === '@html-comment' && x.action === 'ignoredTags'));

    const host = createMockHost({
      id: 'c-sr-preserve',
      message: [
        { role: 'user', data: '탑으로 간다.' },
        { role: 'char', data: '<<<STORY>>>아린이 문을 열었다. [BOX]숨김[/BOX]<<<END>>>' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ packetMode: 'llm' });
    await rt.runMaintenanceJob('cold_start');
    const scope = await rt.resolveCurrentChatScope(true);
    let store = await rt.loadChatStore(scope.chatKey);
    assert.equal(rt.getActiveRecords(store)[0].packet.source, 'llm');

    await rt.saveCfg({
      sourceRules: {
        ignoredTags: [{ open: '[BOX]', close: '[/BOX]' }],
        unwrapTags: [],
        sourceTags: [{ open: '<<<STORY>>>', close: '<<<END>>>' }],
        controls: []
      }
    });
    await rt.syncLiveChat(store, scope.chat, scope.label, rt.state.cfg, scope);
    const rec = rt.getActiveRecords(store)[0];
    assert.equal(rec.packet.source, 'llm');
    assert.equal(rec.cleanA, '아린이 문을 열었다.');
    await rt.unload();
  });

  // 24. LIBRA Source Rules UI smoke test in Settings tab
  await test('LIBRA source rules UI in settings tab', async () => {
    const host = createMockHost({ id: 'c-sr-ui', message: [{ role: 'user', data: '안녕' }, { role: 'char', data: '<customtag>숨김</customtag>대사' }] });
    const doc = createMockDoc();
    const rt = createPluginRuntime(host.api, doc);
    await rt.start();
    await rt.openUI();
    rt.state.ui.activeTab = 'settings';
    await rt.renderUiBody();
    const html = doc.getElementById('araya-root').querySelector('.ll-body').innerHTML;
    for (const phrase of ['원문 분석 규칙', '시작·끝 표식', '내용 전체 제외', '태그만 제거', '이 안만 분석', '현재 채팅 미리보기', '채팅에서 태그 찾기', '규칙 사용 방법']) {
      assert.ok(html.includes(phrase), `Missing UI phrase: ${phrase}`);
    }
    await rt.closeUI();
  });

  // 25. L1 Episode Resummarization ([STORY ARCS], reroll fail-safe, chainHash dormancy/reactivation, JSON migration)
  await test('L1 episode resummarization: STORY ARCS recall, reroll fail-safe, worldline & migration', async () => {
    const msgs = [];
    for (let i = 0; i < 6; i += 1) {
      const day = i + 1;
      const eLine = i === 0 ? 'E: 아린 | 은 단검 획득' : 'E: 아린 | 감기 회복, 신뢰 형성';
      msgs.push({ role: 'user', data: `탐험 ${day}` });
      msgs.push({
        role: 'char',
        data: `아린과 함께 ${day}번째 유적을 탐사했다.\n<!-- ARAYA_PKT\nS: ${day}번째 유적 탐사\nLOC: 유적 | TIME: 2026-06-0${day} | CAST: 아린, 유저\n${eLine}\n-->`
      });
    }
    const host = createMockHost({ id: 'c-resum', message: msgs });
    host.state.llmResponder = async payload => {
      const uMsg = payload.messages.find(m => m.role === 'user')?.content || '';
      assert.match(uMsg, /T1~T4/);
      assert.match(uMsg, /은 단검 획득/);
      return {
        type: 'success',
        result: [
          'S: 아린과 유저는 1~4일차 동안 유적을 탐사하며 은 단검을 얻고 서로 신뢰를 쌓았다.',
          'LOC: 유적 | CAST: 아린, 유저',
          'E: 아린 | 은 단검 소지, 신뢰 형성',
          'P: 북쪽 봉인 | 열쇠 단서 추적',
          'RESOLVED: 지하 입구 봉인 해제'
        ].join('\n')
      };
    };
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ resumIntervalTurns: 4, excludeRecentTurns: 2, totalBudgetChars: 3500 });

    const jobRes = await rt.runMaintenanceJob('resummarize');
    assert.equal(jobRes.done, 1);
    const scope = await rt.resolveCurrentChatScope(true);
    let store = await rt.loadChatStore(scope.chatKey);
    let eps = rt.getActiveEpisodes(store);
    assert.equal(eps.length, 1);
    assert.equal(eps[0].timeRange, '2026-06-01 ~ 2026-06-04');
    assert.deepEqual(eps[0].packet.resolved, ['지하 입구 봉인 해제']);

    // Recall injects [STORY ARCS]
    const reqOut = await host.hooks.beforeRequest[0]([{ role: 'user', content: '유적에서 얻은 단검 이야기' }], 'model');
    const memBlock = reqOut.find(m => String(m.content).includes('<ARAYA_MEMORY role="archive">')).content;
    assert.match(memBlock, /\[STORY ARCS\]/);
    assert.match(memBlock, /EP1 · T1~T4 · 2026-06-01 ~ 2026-06-04/);
    assert.match(memBlock, /은 단검 소지/);
    assert.match(memBlock, /RESOLVED: 지하 입구 봉인 해제/);

    // Reroll single episode fail-safe: failure preserves original packet
    host.state.llmResponder = async () => ({ type: 'fail', result: 'rate limit' });
    const failReroll = await rt.runMaintenanceJob('resummarize', { episodeId: eps[0].id });
    assert.equal(failReroll.failed, 1);
    assert.match(rt.getActiveEpisodes(store)[0].packet.s, /은 단검을 얻고/);

    // Reroll turn 2 -> episode becomes dormant immediately; swipe-back reactivates with zero LLM calls
    const origT2 = msgs[3].data;
    msgs[3].data = '다른 분기\n<!-- ARAYA_PKT\nS: 다른 분기\nLOC: 숲 | TIME: 2026-06-02 | CAST: 유저\n-->';
    await rt.syncLiveChat(store, host.state.character.chats[0], scope.label, rt.state.cfg, scope);
    assert.equal(rt.getActiveEpisodes(store).length, 0);

    host.state.llmCalls.length = 0;
    msgs[3].data = origT2;
    await rt.syncLiveChat(store, host.state.character.chats[0], scope.label, rt.state.cfg, scope);
    assert.equal(rt.getActiveEpisodes(store).length, 1);
    assert.equal(host.state.llmCalls.length, 0);

    // JSON export & migrate preserves episode as inherited
    const backup = await rt.exportChatBackup({ includeVectors: false });
    assert.equal(backup.episodes.length, 1);
    host.state.character.chats.push({ id: 'c-resum-next', message: [] });
    host.state.chatIdx = 1;
    await rt.importChatBackup(JSON.stringify(backup), 'migrate');
    const s2 = await rt.resolveCurrentChatScope(true);
    const st2 = await rt.loadChatStore(s2.chatKey);
    const ep2 = rt.getActiveEpisodes(st2);
    assert.equal(ep2.length, 1);
    assert.equal(ep2[0].origin, 'inherited');
    await rt.unload();
  });

  // 26. Unified 3-Stage Auto Catch-Up (inline protection, tick budget, L0->L1->L2, circuit breaker, sync_all reset)
  await test('unified 3-stage auto catch-up pipeline, inline guard, circuit breaker & sync_all', async () => {
    // 1) Pure inline mode with autoSyncEnabled: false -> ZERO auto LLM & ZERO setChatToIndex, only vector catch-up
    const inlineMsgs = [
      { role: 'user', data: '1턴' }, { role: 'char', data: '1턴 응답' },
      { role: 'user', data: '2턴' }, { role: 'char', data: '2턴 응답' }
    ];
    const hInline = createMockHost({ id: 'c-auto-inline', message: inlineMsgs });
    hInline.state.fetchResponder = async (_url, opts) => {
      const b = JSON.parse(opts.body);
      const inputs = Array.isArray(b.input) ? b.input : [b.input];
      return { ok: true, status: 200, json: async () => ({ data: inputs.map((_, i) => ({ index: i, embedding: [1, 0, 0, 0] })) }) };
    };
    const rtIn = createPluginRuntime(hInline.api);
    await rtIn.start();
    await rtIn.saveCfg({ packetMode: 'inline', autoSyncEnabled: false, resumEnabled: false, embeddingEnabled: true, embeddingKey: 'k' });
    await rtIn.runAutoCatchup();
    assert.equal(hInline.state.llmCalls.length, 0);
    assert.equal(hInline.state.setChatCalls.length, 0);
    const scIn = await rtIn.resolveCurrentChatScope(true);
    assert.equal((await rtIn.loadChatStore(scIn.chatKey)).vectorsById.size, 1); // only latest turn embedded when autoSyncEnabled: false
    await rtIn.unload();

    // 2) llm mode incremental catch-up: 6 turns missing L0 -> autoSyncMaxTurns=3 processes latest(T6) + T1 + T2 on tick 1,
    //    then T3 + T4 + T5 on tick 2, then automatically generates L1 episode (resumIntervalTurns=4, excludeRecent=2) + embeds L0 & L1!
    const llmMsgs = [];
    for (let i = 0; i < 6; i += 1) llmMsgs.push({ role: 'user', data: `U${i + 1}` }, { role: 'char', data: `A${i + 1}` });
    const hAuto = createMockHost({ id: 'c-auto-3stage', message: llmMsgs });
    hAuto.state.fetchResponder = async (_url, opts) => {
      const b = JSON.parse(opts.body);
      const inputs = Array.isArray(b.input) ? b.input : [b.input];
      return { ok: true, status: 200, json: async () => ({ data: inputs.map((_, i) => ({ index: i, embedding: [0.5, 0.5, 0, 0] })) }) };
    };
    hAuto.state.llmResponder = async payload => {
      const txt = payload.messages.map(m => m.content).join('\n');
      if (txt.includes('[EPISODE LOG]')) {
        return { type: 'success', result: 'S: T1~T4 에피소드 자동 요약 완료.\nLOC: 왕도 | CAST: 아린, 유저\nN: 계약 | 왕도 입성 완료' };
      }
      const m = /\[USER INPUT\]\n(U\d+)/.exec(txt);
      return { type: 'success', result: `S: ${m ? m[1] : '턴'} 요약\nLOC: 왕도 | TIME: 오후 | CAST: 아린` };
    };
    const rt = createPluginRuntime(hAuto.api);
    await rt.start();
    await rt.saveCfg({
      packetMode: 'llm', autoSyncEnabled: true, autoSyncMaxTurns: 3,
      resumEnabled: true, resumIntervalTurns: 4, excludeRecentTurns: 2,
      embeddingEnabled: true, embeddingKey: 'k'
    });

    await rt.runAutoCatchup();
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    // Tick 1: exactly 3 L0 LLM calls (T6, T1, T2); T3 & T4 still missing so Stage 2 holds off
    assert.equal(hAuto.state.llmCalls.length, 3);
    assert.equal(rt.getActiveEpisodes(st).length, 0);
    const recsAfter1 = rt.getActiveRecords(st);
    assert.equal(recsAfter1[5].packet.source, 'llm');
    assert.equal(recsAfter1[0].packet.source, 'llm');
    assert.equal(recsAfter1[1].packet.source, 'llm');
    assert.equal(recsAfter1[2].packet.source, 'none');

    // Tick 2: finishes remaining 3 L0 (T3, T4, T5) + triggers Stage 2 (1 L1 episode) + embeds all 6 L0 & 1 L1!
    await rt.runAutoCatchup();
    assert.equal(hAuto.state.llmCalls.length, 7);
    assert.equal(rt.getActiveEpisodes(st).length, 1);
    assert.equal(st.vectorsById.size, 6);
    assert.equal(st.episodeVectorsById.size, 1);

    // 3) 2-failure circuit breaker pauses autoSync, then sync_all resets backoff and finishes remaining missing turn
    llmMsgs.push({ role: 'user', data: 'U7' }, { role: 'char', data: 'A7' });
    llmMsgs.push({ role: 'user', data: 'U8' }, { role: 'char', data: 'A8' });
    hAuto.state.llmResponder = async () => ({ type: 'fail', result: '429 rate limit' });
    const callsBeforePause = hAuto.state.llmCalls.length;
    await rt.runAutoCatchup();
    assert.equal(hAuto.state.llmCalls.length, callsBeforePause + 2);
    assert.ok(rt.state.syncStatus[sc.chatKey].pausedUntil > Date.now());
    // Subsequent tick respects pause (0 LLM calls)
    await rt.runAutoCatchup();
    assert.equal(hAuto.state.llmCalls.length, callsBeforePause + 2);

    // Manual sync_all clears pause & completes U7, U8 + T1~T6->T5~T8? (4 more turns eligible after excl 2 -> EP2!)
    hAuto.state.llmResponder = async payload => {
      const txt = payload.messages.map(m => m.content).join('\n');
      if (txt.includes('[EPISODE LOG]')) return { type: 'success', result: 'S: EP2 완료.\nLOC: 성채 | CAST: 아린' };
      return { type: 'success', result: 'S: 수동 복구\nLOC: 성채 | TIME: 밤 | CAST: 아린' };
    };
    const syncJob = await rt.runMaintenanceJob('sync_all');
    assert.equal(syncJob.failed, 0);
    assert.equal(rt.getActiveRecords(st).filter(r => r.packet.source === 'none').length, 0);
    assert.equal(rt.state.syncStatus[sc.chatKey].pausedUntil, 0);
    await rt.unload();
  });

  // 27. Episodes Viewer & Auto-Sync Settings UI smoke test
  await test('viewer episodes filter & auto-sync/resum settings UI', async () => {
    const host = createMockHost({ id: 'c-ep-ui', message: [{ role: 'user', data: '안녕' }, { role: 'char', data: '응답' }] });
    const doc = createMockDoc();
    const rt = createPluginRuntime(host.api, doc);
    await rt.start();
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    st.episodesById.set('ep_ui_1', {
      id: 'ep_ui_1', seq: 1, origin: 'inherited', turnIds: [], startTurnIdx: 0, endTurnIdx: 15,
      timeRange: '1일차 ~ 5일차', favorite: true,
      packet: { source: 'llm', partial: false, s: 'UI 테스트 에피소드 아크', loc: '항구', time: '', cast: ['아린'], axes: { E: [], W: [], N: [], P: [] }, resolved: [] }
    });
    await rt.openUI();
    const bodyEl = doc.getElementById('araya-root').querySelector('.ll-body');
    assert.match(bodyEl.innerHTML, /지금 채우기/);
    rt.state.ui.filterMode = 'episodes';
    await rt.renderUiBody();
    assert.match(bodyEl.innerHTML, /UI 테스트 에피소드 아크/);
    rt.state.ui.activeTab = 'settings';
    await rt.renderUiBody();
    assert.match(bodyEl.innerHTML, /cfg-autoSyncEnabled/);
    assert.match(bodyEl.innerHTML, /cfg-resumEnabled/);
    assert.match(bodyEl.innerHTML, /남은 턴 에피소드로 묶기/);
    await rt.closeUI();
  });

  // 28. CAS-safe committed chat writeback in inline mode (preserve chainHash, CAS conflict, in-flight guard, fail-open, llm skip)
  await test('inline mode CAS committed-message writeback & guards', async () => {
    // 1) Successful writeback & stable chainHash
    const host = createMockHost({
      id: 'c-cas-ok',
      message: [
        { chatId: 'u0', role: 'user', data: '고성 문을 연다.' },
        { chatId: 'a0', role: 'char', data: '차가운 바람이 불어왔다.' }
      ]
    });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ packetMode: 'inline', autoSyncEnabled: true, resumEnabled: false });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, sc.chat, sc.label, rt.state.cfg, sc);
    const prevChainId = rt.getActiveRecords(st)[0].id;

    await rt.runAutoCatchup();
    assert.equal(host.state.setChatCalls.length, 1);
    assert.match(host.state.character.chats[0].message[1].data, /^차가운 바람이 불어왔다\.\n<!-- ARAYA_PKT[\s\S]*-->/);
    await rt.syncLiveChat(st, host.state.character.chats[0], sc.label, rt.state.cfg, sc);
    assert.equal(rt.getActiveRecords(st)[0].id, prevChainId);
    await rt.unload();

    // 2) CAS conflict guard: user edits message mid-flight -> writeback aborts without clobbering edit
    const hCas = createMockHost({
      id: 'c-cas-conflict',
      message: [
        { chatId: 'u0', role: 'user', data: '질문' },
        { chatId: 'a0', role: 'char', data: '원래 응답' }
      ]
    });
    hCas.state.llmResponder = async () => {
      hCas.state.character.chats[0].message[1].data = '유저가 수동 수정한 응답';
      return { type: 'success', result: 'S: 요약\nLOC: 방 | TIME: 낮 | CAST: 아린' };
    };
    const rtCas = createPluginRuntime(hCas.api);
    await rtCas.start();
    await rtCas.saveCfg({ packetMode: 'inline', autoSyncEnabled: true, resumEnabled: false });
    await rtCas.runAutoCatchup();
    assert.equal(hCas.state.setChatCalls.length, 0);
    assert.equal(hCas.state.character.chats[0].message[1].data, '유저가 수동 수정한 응답');
    await rtCas.unload();

    // 3) In-flight model request guard + Fail-open + llm mode skip
    const hGuard = createMockHost({
      id: 'c-cas-guard',
      message: [
        { chatId: 'u0', role: 'user', data: '인사' },
        { chatId: 'a0', role: 'char', data: '반가워' }
      ]
    });
    const rtG = createPluginRuntime(hGuard.api);
    await rtG.start();
    await rtG.saveCfg({ packetMode: 'inline', autoSyncEnabled: true, resumEnabled: false });
    await host.hooks.beforeRequest; // no-op reference sanity
    await hGuard.hooks.beforeRequest[0]([{ role: 'user', content: '다음' }], 'model');
    await rtG.runMaintenanceJob('cold_start');
    assert.equal(hGuard.state.setChatCalls.length, 0); // skipped while model request in-flight

    await hGuard.hooks.afterRequest[0]('ok', 'model');
    hGuard.state.setChatResponder = async () => { throw new Error('readonly host'); };
    const scG = await rtG.resolveCurrentChatScope(true);
    const stG = await rtG.loadChatStore(scG.chatKey);
    const recG = rtG.getActiveRecords(stG)[0];
    recG.packet = internals.emptyPacket('none'); // reset to force fail-open writeback test
    await rtG.runMaintenanceJob('cold_start');
    assert.equal(rtG.getActiveRecords(stG)[0].packet.source, 'llm'); // storage still saved

    // llm mode must NEVER call setChatToIndex
    hGuard.state.setChatCalls.length = 0;
    hGuard.state.setChatResponder = null;
    await rtG.saveCfg({ packetMode: 'llm' });
    await rtG.runMaintenanceJob('reanalyze', { recentCount: 1 });
    assert.equal(hGuard.state.setChatCalls.length, 0);
    await rtG.unload();
  });

  // 29. Leave OOC marker ([LIBRARIAN_OOC_MODE:ACTIVE]) suppresses packet guide while keeping memory recall
  await test('Leave OOC marker suppresses packet guide while keeping memory recall', async () => {
    const hOoc = createMockHost({
      id: 'c-leave-ooc',
      message: [
        { chatId: 'u0', role: 'user', data: '약속을 잊지 말아줘.' },
        { chatId: 'a0', role: 'char', data: '응, 꼭 지킬게.\n<!-- ARAYA_PKT\nS: 약속을 다짐했다.\nLOC: 정원 | TIME: 밤 | CAST: 유저, 아린\nN: 약속 | 지켜야 할 맹세\n-->' },
        { chatId: 'u1', role: 'user', data: '@아라야 지난 에피소드에서 약속한 게 뭐였지?' }
      ]
    });
    const rtOoc = createPluginRuntime(hOoc.api);
    await rtOoc.start();
    await rtOoc.saveCfg({ packetMode: 'inline', excludeRecentTurns: 0 });
    const reqMsgs = [
      { role: 'system', content: '[LIBRARIAN_OOC_MODE:ACTIVE]\n[LEAVE ENGINE — OOC]' },
      { role: 'user', content: '@아라야 지난 에피소드에서 약속한 게 뭐였지?', memo: 'u1' }
    ];
    const out = await hOoc.hooks.beforeRequest[0](reqMsgs, 'model');
    const joined = out.map(m => m.content).join('\n\n');
    assert.ok(/<ARAYA_MEMORY\b/.test(joined), 'OOC request should keep <ARAYA_MEMORY> recall');
    assert.ok(!joined.includes('[ARAYA_PACKET_GUIDE]'), 'OOC request with Leave marker must suppress [ARAYA_PACKET_GUIDE]');
    await rtOoc.unload();
  });

  // 30. System prompt inline references to [ARAYA_PACKET_GUIDE], <ARAYA_MEMORY>, and <!-- ARAYA_PKT --> are preserved intact
  await test('system prompt inline ARAYA references are never truncated while paired stale blocks are stripped', async () => {
    const hSys = createMockHost({
      id: 'c-sys-preserve',
      message: [
        { chatId: 'u0', role: 'user', data: '안녕' },
        { chatId: 'a0', role: 'char', data: '반가워\n<!-- ARAYA_PKT\nS: 인사\nLOC: 교실 | TIME: 아침 | CAST: 아린\n-->' }
      ]
    });
    const rtSys = createPluginRuntime(hSys.api);
    await rtSys.start();
    await rtSys.saveCfg({ excludeRecentTurns: 0 });
    const leaveSysPrompt = [
      '[LEAVE ENGINE]',
      '- ARAYA MEMORY PACKET CONTRACT: Whenever [ARAYA_PACKET_GUIDE] is present in context, ALWAYS append <!-- ARAYA_PKT ... --> verbatim at the very end.',
      '- Read <ARAYA_MEMORY> as verified read-only evidence.',
      '[MODEL ADAPTER — DEEPSEEK]',
      '- Never stop on prose alone.'
    ].join('\n');
    const reqMsgs = [
      { role: 'system', content: leaveSysPrompt },
      { role: 'system', content: 'BEFORE\n<ARAYA_MEMORY>\n[ACTIVE SCENE]\nLOC: 낡은 메모리\n</ARAYA_MEMORY>\nAFTER' },
      { role: 'system', content: '[ARAYA_PACKET_GUIDE]\nold guide\n[/ARAYA_PACKET_GUIDE]' },
      { role: 'user', content: '다음 행동', memo: 'u1' }
    ];
    const out = await hSys.hooks.beforeRequest[0](reqMsgs, 'model');
    assert.equal(out[0].content, leaveSysPrompt);
    assert.ok(out[0].content.includes('[MODEL ADAPTER — DEEPSEEK]'));
    assert.ok(!out.some(m => typeof m.content === 'string' && m.content.includes('낡은 메모리')));
    assert.ok(!out.some(m => typeof m.content === 'string' && m.content.includes('old guide')));
    await rtSys.unload();
  });

  // 31. Legacy HAYAKU packet cleanup option (off by default, toggleable via settings UI)
  await test('legacy HAYAKU packet cleanup toggle controls beforeRequest, handleProcessScript, and settings UI', async () => {
    const hayakuSample = '본문 서사\n<!-- HAYAKU_STATE_PACKET_START\n{"meta":{"turn_anchor":"x"}}\nHAYAKU_STATE_PACKET_END -->\n[☀️]';
    const hHay = createMockHost({
      id: 'c-legacy-hayaku',
      message: [
        { chatId: 'u0', role: 'user', data: '앞 턴' },
        { chatId: 'a0', role: 'char', data: hayakuSample }
      ]
    });
    const doc = createMockDoc();
    const rtHay = createPluginRuntime(hHay.api, doc);
    await rtHay.start();
    assert.equal(rtHay.state.cfg.cleanLegacyHayakuPackets, false);

    const outOff = await hHay.hooks.beforeRequest[0]([
      { role: 'system', content: 'Keep mention HAYAKU_STATE_PACKET_START in system.' },
      { role: 'assistant', content: hayakuSample, memo: 'a0' },
      { role: 'user', content: '계속', memo: 'u1' }
    ], 'model');
    assert.ok(outOff.some(m => m.role === 'assistant' && m.content.includes('HAYAKU_STATE_PACKET_START')));
    assert.ok(hHay.hooks.process[0](hayakuSample).includes('HAYAKU_STATE_PACKET_START'));

    await rtHay.openUI();
    rtHay.state.ui.activeTab = 'settings';
    await rtHay.renderUiBody();
    const bodyEl = doc.getElementById('araya-root').querySelector('.ll-body');
    assert.match(bodyEl.innerHTML, /레거시 옵션/);
    assert.match(bodyEl.innerHTML, /cfg-cleanLegacyHayakuPackets/);
    await rtHay.closeUI();

    await rtHay.saveCfg({ cleanLegacyHayakuPackets: true });
    const outOn = await hHay.hooks.beforeRequest[0]([
      { role: 'system', content: 'Keep mention HAYAKU_STATE_PACKET_START in system.' },
      { role: 'assistant', content: hayakuSample, memo: 'a0' },
      { role: 'user', content: '계속', memo: 'u1' }
    ], 'model');
    assert.ok(outOn[0].content.includes('HAYAKU_STATE_PACKET_START'));
    const aMsg = outOn.find(m => m.role === 'assistant');
    assert.ok(!aMsg.content.includes('HAYAKU_STATE_PACKET_START'));
    assert.ok(aMsg.content.includes('본문 서사'));
    assert.equal(hHay.hooks.process[0](hayakuSample), '본문 서사\n\n[☀️]');
    await rtHay.unload();
  });

  // 32. Visible chat raw-excerpt dedup prevents duplicating turns still visible in request messages
  await test('visible chat raw-excerpt dedup excludes visible turns beyond excludeRecentTurns while keeping cut turns', async () => {
    const turnBodies = [
      ['뒷산 소나무 물탱크 단서를 확인하자.', '낡은 철판 뒤편 물탱크 모서리에 굳은 송진 자국과 오래된 열쇠가 남아 있었다. (1)'],
      ['보건실 약장을 확인했다.', '서랍 안쪽에는 어제 날짜가 적힌 처방전 봉투와 체온계가 가지런히 놓여 있었다. (2)'],
      ['복도 창가에서 바깥을 살폈다.', '운동장 트랙 위로 오후 햇빛이 길게 기울어지고 종소리가 멀리 퍼져 나갔다. (3)'],
      ['도서관 열람실로 들어갔다.', '서고 끝자락 책상 위에 펼쳐진 공책에는 누군가 급히 적은 메모가 남겨져 있었다. (4)'],
      ['옥상 문 앞 계단에 섰다.', '자물쇠 고리에는 녹슨 철사가 감겨 있었고 바람이 쇠문을 두드리는 소리가 들렸다. (5)'],
      ['강당 무대 뒤를 뒤졌다.', '커튼 너머 먼지 쌓인 상자 속에서 잃어버린 명찰과 손전등을 찾아냈다. (6)']
    ];
    const msgs = [];
    for (let i = 0; i < turnBodies.length; i += 1) {
      const [u, a] = turnBodies[i];
      msgs.push(
        { chatId: `u${i + 1}`, role: 'user', data: u },
        { chatId: `a${i + 1}`, role: 'char', data: `${a}\n<!-- ARAYA_PKT\nS: 장면 ${i + 1}\nLOC: 장소${i + 1} | TIME: ${i + 1}일차 | CAST: 유저, 시은\n-->` }
      );
    }
    const hDedup = createMockHost({ id: 'c-visible-dedup', message: msgs });
    const rtDedup = createPluginRuntime(hDedup.api);
    await rtDedup.start();
    await rtDedup.saveCfg({ excludeRecentTurns: 2, totalBudgetChars: 4500 });
    const sc = await rtDedup.resolveCurrentChatScope(true);
    const st = await rtDedup.loadChatStore(sc.chatKey);
    await rtDedup.syncLiveChat(st, hDedup.state.character.chats[0]);

    // Cut turns 1-2 (not visible), keep turns 3-6 visible in outgoing messages
    const cutInfo = { removedSet: new Set(['u1', 'a1', 'u2', 'a2']), blockedSet: new Set() };
    const visibleWithMemo = msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId }));
    const recallMemo = await rtDedup.buildRecallContext(st, visibleWithMemo, rtDedup.state.cfg, { contextQuery: '물탱크 송진 열쇠 운동장 트랙 종소리 열람실 공책 메모' }, cutInfo);
    assert.match(recallMemo.block, /\[T1/);
    assert.doesNotMatch(recallMemo.block, /\[T3/);
    assert.doesNotMatch(recallMemo.block, /\[T4/);

    // Also works when request messages carry no memo/chatId (text-overlap fallback over all visibleNonSystem)
    const visibleNoMemo = msgs.slice(4).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data }));
    const recallText = await rtDedup.buildRecallContext(st, visibleNoMemo, rtDedup.state.cfg, { contextQuery: '물탱크 송진 열쇠 운동장 트랙 종소리 열람실 공책 메모' }, null);
    assert.match(recallText.block, /\[T1/);
    assert.doesNotMatch(recallText.block, /\[T3/);
    assert.doesNotMatch(recallText.block, /\[T4/);
    await rtDedup.unload();
  });

  // 33. Axis visible-turn dedup, superseded/resolved [E]/[W]/[P] suppression, synthetic user meta isolation & formatAxisItem
  await test('axis summary dedups visible turns, superseded/resolved items, synthetic meta & duplicate prefix keys', async () => {
    // 1) formatAxisItem collapses auto-sliced prefix keys while keeping distinct key | text intact
    assert.equal(
      internals.formatAxisItem({ key: '사용자는 혜연이 내민 친구 추가 화면을 보며', text: '사용자는 혜연이 내민 친구 추가 화면을 보며, 화면이 꺼지기 전에 수락 여부를 결정해야 함.' }),
      '사용자는 혜연이 내민 친구 추가 화면을 보며, 화면이 꺼지기 전에 수락 여부를 결정해야 함.'
    );
    assert.equal(
      internals.formatAxisItem({ key: '혜연', text: '연락처 교환 제안' }),
      '혜연 | 연락처 교환 제안'
    );
    assert.equal(internals.isSyntheticUserMeta('[Hyeyeon turning-point evidence]\n{"latest":"distance"}'), true);
    assert.equal(internals.isSyntheticUserMeta('[Hyeyeon KakaoTalk since the last scene]\n[{"from":"hyeyeon"}]'), true);
    assert.equal(internals.isSyntheticUserMeta('일요일 저녁 6시 30분. 도착했다.'), false);

    // 2) Visible turns excluded from [AXIS SUMMARY] too; cut turn recalled unless superseded or resolved; synthetic meta ignored
    const turnBodies = [
      ['카페에서 친구 추가 화면 이야기.', '혜연이 화면을 내밀었다.\n<!-- ARAYA_PKT\nS: 친구 추가 제안\nLOC: 카페 | TIME: 1일차 19:40 | CAST: 혜연, 유저\nE: 혜연 | 카페에서 친구 추가 화면 제시\nW: 휴대폰 | 친구 추가 화면 켜짐\nN: 약속 | 40분 정리 약속\nP: 친구 추가 결정 | 친구 추가 화면이 꺼지기 전에 수락 여부를 결정해야 함\nP: 열쇠 단서 | 창고 열쇠의 주인을 아직 찾아야 함\n-->'],
      ['고백은 나중에 하자.', '혜연이 휴대폰을 끄고 자리를 떴다.\n<!-- ARAYA_PKT\nS: 제안 거절 및 귀가\nLOC: 거리 | TIME: 1일차 19:55 | CAST: 혜연, 유저\nE: 혜연 | 귀가 후 거리 두기\nW: 휴대폰 | 전원 꺼짐\nRESOLVED: 친구 추가 결정\n-->'],
      ['다음 날 사무실에서 확인.', '혜연이 문서를 정리했다.\n<!-- ARAYA_PKT\nS: 사무실 업무\nLOC: 사무실 | TIME: 2일차 10:00 | CAST: 혜연\nE: 혜연 | 업무 복귀\n-->'],
      ['저녁 약속을 잡았다.', '식당 앞에서 만났다.\n<!-- ARAYA_PKT\nS: 식당 만남\nLOC: 식당 | TIME: 3일차 18:30 | CAST: 혜연, 유저\n-->']
    ];
    const msgs = [];
    for (let i = 0; i < turnBodies.length; i += 1) {
      msgs.push({ chatId: `u${i + 1}`, role: 'user', data: turnBodies[i][0] }, { chatId: `a${i + 1}`, role: 'char', data: turnBodies[i][1] });
    }
    const host = createMockHost({ id: 'c-axis-dedup', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 2, totalBudgetChars: 4500 });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, host.state.character.chats[0]);

    // When all 4 turns are visible (no context cut), T1 & T2 are suppressed from both [AXIS SUMMARY] and [PAST EPISODES]
    // Also verifies synthetic meta user messages appended after real user input are skipped by fallback detection.
    const allVisible = [
      ...msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data })),
      { role: 'user', content: '창고 열쇠와 친구 추가 이야기를 꺼냈다.' },
      { role: 'user', content: '[Hyeyeon turning-point evidence]\n{"quote":"친구 추가 화면을 보며"}' }
    ];
    const resolvedInput = rt.resolveUserInputAndContext(allVisible, host.state.character.chats[0], null, rt.state.cfg);
    assert.equal(resolvedInput.currentInput, '창고 열쇠와 친구 추가 이야기를 꺼냈다.');
    const recallAllVis = await rt.buildRecallContext(st, allVisible, rt.state.cfg, resolvedInput, null);
    assert.match(recallAllVis.block, /\[ACTIVE SCENE\]/);
    assert.doesNotMatch(recallAllVis.block, /\[AXIS SUMMARY\]/);
    assert.doesNotMatch(recallAllVis.block, /\[PAST EPISODES\]/);

    // When T1 and T2 are cut (not visible), T1's superseded E/W ('휴대폰', '혜연') & RESOLVED P ('친구 추가 결정') stay suppressed,
    // while T1's unresolved N/P ('약속', '열쇠 단서') and T2's latest E/W ARE recalled!
    const cutInfo = { removedSet: new Set(['u1', 'a1', 'u2', 'a2']), blockedSet: new Set() };
    const recallCut = await rt.buildRecallContext(
      st,
      [
        ...msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
        { role: 'user', content: '[Hyeyeon turning-point evidence]\n{"quote":"화면이 꺼지기 전에 수락"}' }
      ],
      rt.state.cfg,
      { contextQuery: '혜연 휴대폰 친구 추가 결정 40분 정리 약속 창고 열쇠 주인' },
      cutInfo
    );
    assert.doesNotMatch(recallCut.block, /\[T1\] 친구 추가 화면이 켜져/);
    assert.doesNotMatch(recallCut.block, /\[T1\] 카페에서 친구 추가 화면 제시/);
    assert.doesNotMatch(recallCut.block, /수락 여부를 결정해야 함/);
    assert.match(recallCut.block, /\[T2 · [^\]]+\] 휴대폰 \| 전원 꺼짐/);
    assert.match(recallCut.block, /\[T1 · [^\]]+\] 열쇠 단서 \| 창고 열쇠의 주인을 아직 찾아야 함/);
    await rt.unload();
  });

  // 34. Durable-only P guidance, RESOLVED serialization, and pre-ranking expiration of stale transient P hooks
  await test('stale transient P hooks expire before [P] ranking while durable promises and RESOLVED round-trip', async () => {
    const inlineGuide = internals.buildInlinePacketGuide({ packetLang: 'ko' });
    assert.match(inlineGuide, /durable unresolved promise, deadline, or quest ONLY/);
    assert.match(inlineGuide, /RESOLVED: comma-separated prior P hooks\/tasks completed in this turn/);

    const llmMsgs = internals.buildLlmPacketMessages({ cleanU: 'u', cleanA: 'a' }, '', { packetLang: 'ko' });
    assert.match(llmMsgs[0].content, /durable unresolved promise, deadline, or quest ONLY/);
    assert.match(llmMsgs[0].content, /RESOLVED: comma-separated prior P hooks\/tasks completed in this turn/);

    const serialized = internals.formatInlinePacketComment({
      s: '우산 반납',
      loc: '카페',
      time: '1일차',
      cast: ['혜연', '유저'],
      axes: { E: [], W: [], N: [], P: [{ key: '시험', text: '2과목 합격 목표' }] },
      resolved: ['우산 반납 약속', '메뉴 선택']
    });
    assert.match(serialized, /RESOLVED: 우산 반납 약속, 메뉴 선택/);
    const reparsed = internals.parseFlatPacket(serialized, { source: 'inline' });
    assert.deepEqual(reparsed.resolved, ['우산 반납 약속', '메뉴 선택']);

    const latestSt = { ax: 'abs', s: 10000, e: 10000, p: 1 };
    assert.equal(
      internals.isStaleTransientPending(
        { origin: 'live', turnIdx: 2, packet: { loc: '횡단보도' }, computedTime: { st: { ax: 'abs', s: 9900, e: 9900, p: 1 } } },
        { key: '대기', text: '혜연은 신호가 바뀌기를 기다리며 삼 분 거리를 건너려 함' },
        5, latestSt, '버스정류장'
      ),
      true
    );
    assert.equal(
      internals.isStaleTransientPending(
        { origin: 'live', turnIdx: 4, packet: { loc: '버스정류장' }, computedTime: { st: { ax: 'abs', s: 9400, e: 9400, p: 1 } } },
        { key: '대기', text: '전송 후 답을 기다리는 중' },
        5, latestSt, '버스정류장'
      ),
      true,
      'Time jump >= 360 min expires transient waiting hook'
    );
    assert.equal(
      internals.isStaleTransientPending(
        { origin: 'live', turnIdx: 3, packet: { loc: '횡단보도' }, computedTime: { st: { ax: 'abs', s: 9950, e: 9950, p: 1 } } },
        { key: '대기', text: '혜연은 신호가 바뀌기를 기다리는 중' },
        5, latestSt, '버스정류장'
      ),
      true,
      'Location shift at turnAge >= 2 expires transient hook'
    );
    assert.equal(
      internals.isStaleTransientPending(
        { origin: 'live', turnIdx: 4, packet: { loc: '버스정류장' }, computedTime: { st: { ax: 'abs', s: 9980, e: 9980, p: 1 } } },
        { key: '대기', text: '답을 기다리는 중' },
        5, latestSt, '버스정류장'
      ),
      false,
      'Recent same-scene hook (< 2 turns, < 6h) stays alive'
    );
    assert.equal(
      internals.isStaleTransientPending(
        { origin: 'live', turnIdx: 0, packet: { loc: '로비' }, computedTime: { st: { ax: 'abs', s: 1000, e: 1000, p: 1 } } },
        { key: '시험', text: '남은 2과목 합격 계획' },
        5, latestSt, '버스정류장'
      ),
      false,
      'Durable goal/promise never expires via transient filter'
    );

    const turnBodies = [
      ['카페 앞.', '답을 기다렸다.\n<!-- ARAYA_PKT\nS: 1턴\nLOC: 카페 | TIME: 2026-06-11 19:40 | CAST: 혜연, 유저\nP: 답장 | 혜연은 전송 후 답을 기다리는 중\n-->'],
      ['로비에서 우산 빌림.', '검은 우산을 건넸다.\n<!-- ARAYA_PKT\nS: 2턴\nLOC: 로비 | TIME: 2026-08-17 21:38 | CAST: 혜연, 유저\nP: 검은 우산 | 빌린 검은 우산을 다음에 돌려주기로 약속함\nP: 동행 | 사용자가 계단 아래 혜연을 따라 나와 역까지 동행해야 함\n-->'],
      ['횡단보도 앞.', '신호를 보았다.\n<!-- ARAYA_PKT\nS: 3턴\nLOC: 횡단보도 | TIME: 2026-08-17 21:45 | CAST: 혜연, 유저\nP: 신호 | 혜연은 신호가 바뀌기를 기다리며 삼 분 거리를 건너려 함\n-->'],
      ['편의점 앞.', '아이스크림을 먹었다.\n<!-- ARAYA_PKT\nS: 4턴\nLOC: 편의점 | TIME: 2026-08-20 21:00 | CAST: 혜연, 유저\n-->'],
      ['사무실 야근.', '계산을 다시 확인했다.\n<!-- ARAYA_PKT\nS: 5턴\nLOC: 사무실 | TIME: 2026-09-01 21:00 | CAST: 혜연, 유저\n-->'],
      ['버스정류장.', '빵을 건넸다.\n<!-- ARAYA_PKT\nS: 6턴\nLOC: 버스정류장 | TIME: 2026-09-08 21:05 | CAST: 혜연, 유저\n-->']
    ];
    const msgs = [];
    for (let i = 0; i < turnBodies.length; i += 1) {
      msgs.push({ chatId: `pu${i + 1}`, role: 'user', data: turnBodies[i][0] }, { chatId: `pa${i + 1}`, role: 'char', data: turnBodies[i][1] });
    }
    const host = createMockHost({ id: 'c-p-expire', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 2, maxItemsPerAxis: 3, totalBudgetChars: 4500 });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, host.state.character.chats[0]);

    const cutInfo = { removedSet: new Set(['pu1', 'pa1', 'pu2', 'pa2', 'pu3', 'pa3']), blockedSet: new Set() };
    const recall = await rt.buildRecallContext(
      st,
      msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      rt.state.cfg,
      { contextQuery: '전송 후 답을 기다리는 중 신호가 바뀌기를 기다리며 계단 아래 동행 검은 우산 돌려주기' },
      cutInfo
    );
    assert.doesNotMatch(recall.block, /전송 후 답을 기다리는 중/);
    assert.doesNotMatch(recall.block, /계단 아래 혜연을 따라 나와 역까지 동행해야 함/);
    assert.doesNotMatch(recall.block, /신호가 바뀌기를 기다리며/);
    assert.match(recall.block, /\[T2 · [^\]]+\] 검은 우산 \| 빌린 검은 우산을 다음에 돌려주기로 약속함/);

    // Pinned (favorite: true) record's [P] hook stays preserved
    const rec1 = st.recordsById.get(st.manifest.activeChain[0]);
    rec1.favorite = true;
    const recallPinned = await rt.buildRecallContext(
      st,
      msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      rt.state.cfg,
      { contextQuery: '전송 후 답을 기다리는 중 검은 우산' },
      cutInfo
    );
    assert.match(recallPinned.block, /\[T1 · [^\]]+\] 답장 \| 혜연은 전송 후 답을 기다리는 중/);
    await rt.unload();
  });

  // 36. Muted live memories, blank-text embedding alignment & per-chat process cut
  await test('mute keeps live turns out of recall/sync, embed batch stays aligned, process cut follows chat', async () => {
    const msgs = [
      { role: 'user', data: '비밀 장소' },
      { role: 'char', data: '등대 아래.\n<!-- ARAYA_PKT\nS: 등대 아래 비밀 장소\nLOC: 등대 | TIME: 1일차 | CAST: 아린\n-->' },
      { role: 'user', data: '산책' },
      { role: 'char', data: '숲길.\n<!-- ARAYA_PKT\nS: 숲길 산책\nLOC: 숲 | TIME: 2일차 | CAST: 유저\n-->' },
      { role: 'user', data: '휴식' },
      { role: 'char', data: '쉰다.' }
    ];
    const host = createMockHost({ id: 'c-mute', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 0, autoSyncEnabled: false });
    const scope = await rt.resolveCurrentChatScope();
    const store = await rt.loadChatStore(scope.chatKey);
    await rt.syncLiveChat(store, host.state.character.chats[0]);
    const [r0, r1, r2] = rt.getActiveRecords(store);
    assert.equal(r2.packet.source, 'none');
    r0.muted = true; r2.muted = true;
    await rt.syncLiveChat(store, host.state.character.chats[0]);
    assert.equal(store.recordsById.get(r0.id).muted, true, 'mute must survive live re-sync (delete would regenerate)');
    const out = await host.hooks.beforeRequest[0]([{ role: 'user', content: '그때 그 장소 기억나?' }], 'model');
    assert.doesNotMatch(out.map(m => m.content).join('\n'), /등대/);
    const job = await rt.runMaintenanceJob('sync_all');
    assert.equal(job.total, 0, 'muted unanalyzed turn is not a sync target');

    host.state.fetchResponder = async (_url, opts) => {
      const inp = JSON.parse(opts.body).input;
      return { ok: true, status: 200, json: async () => ({ data: inp.map((t, i) => ({ index: i, embedding: /숲/.test(t) ? [0, 1, 0, 0] : [1, 0, 0, 0] })) }) };
    };
    const ecfg = { ...(await rt.getEffectiveCfg(scope.chatKey)), embeddingEnabled: true, embeddingKey: 'test-key' };
    const blank = { id: 'blank_rec', cleanU: '', cleanA: '', packet: null };
    assert.equal(await rt.embedAndStoreRecords(store, [blank, r0, r1], ecfg), 2);
    assert.equal(store.vectorsById.has('blank_rec'), false);
    const v1 = internals.dequantizeVector(store.vectorsById.get(r1.id));
    assert.ok(v1[1] > v1[0], 'r1 must get its own (숲) vector, not its neighbour vector');

    await rt.syncCutVar(scope.chatKey, 3);
    assert.match(rt.handleProcessScript('본문'), /\{\{#if/);
    host.state.chatIdx = 1;
    host.state.character.chats[1] = { id: 'c-other', message: [] };
    await rt.saveChatCfg((await rt.resolveCurrentChatScope()).chatKey, { cleanContextPackets: false });
    assert.equal(rt.handleProcessScript('본문'), '본문', 'other chat must not inherit the previous chat cut');
    assert.match(rt.handleProcessScript('a<!-- ARAYA_PKT\nS: x\n-->'), /ARAYA_PKT/, 'process hook honours per-chat cfg');

    // Muted latest turn must not leak into [ACTIVE SCENE] or supersede/resolve earlier turns
    const hMuteScene = createMockHost({
      id: 'c-mute-scene',
      message: [
        { role: 'user', data: '약속' },
        { role: 'char', data: '약속했다.\n<!-- ARAYA_PKT\nS: 광장에서 만남 약속\nLOC: 광장 | TIME: 1일차 | CAST: 아린\nE: 아린 | 파란 망토\nP: 약속 | 밤 9시 탑 앞\n-->' },
        { role: 'user', data: '비밀' },
        { role: 'char', data: '비밀 기지.\n<!-- ARAYA_PKT\nS: 숨기고 싶은 비밀\nLOC: 비밀기지 | TIME: 2일차 | CAST: 비밀인물\nE: 아린 | 붉은 망토\nRESOLVED: 약속\n-->' }
      ]
    });
    const rtScene = createPluginRuntime(hMuteScene.api);
    await rtScene.start();
    await rtScene.saveCfg({ excludeRecentTurns: 0, autoSyncEnabled: false });
    const scScene = await rtScene.resolveCurrentChatScope(true);
    const stScene = await rtScene.loadChatStore(scScene.chatKey);
    await rtScene.syncLiveChat(stScene, hMuteScene.state.character.chats[0]);
    const sceneRecs = rtScene.getActiveRecords(stScene);
    sceneRecs[1].muted = true;
    await rtScene.syncLiveChat(stScene, hMuteScene.state.character.chats[0]);
    assert.equal(stScene.manifest.lastSceneHead.loc, '광장');
    const recallScene = await rtScene.buildRecallContext(stScene, [{ role: 'user', content: '아린 망토랑 약속 어디야?' }]);
    assert.match(recallScene.block, /광장에서 만남 약속/);
    assert.match(recallScene.block, /파란 망토/);
    assert.match(recallScene.block, /밤 9시 탑 앞/);
    assert.doesNotMatch(recallScene.block, /비밀기지|숨기고 싶은 비밀|붉은 망토/);
    await rtScene.unload();

    // Muted unanalyzed turn must not deadlock L1 resummarization or inflate missingVec/pendingResum
    const resumMsgs = [
      { role: 'user', data: '스킵' },
      { role: 'char', data: '미분석 턴' }
    ];
    for (let i = 1; i <= 4; i += 1) {
      resumMsgs.push({ role: 'user', data: `질문${i}` });
      resumMsgs.push({ role: 'char', data: `답${i}\n<!-- ARAYA_PKT\nS: 장면${i}\nLOC: 성 | TIME: ${i}일차 | CAST: 아린\n-->` });
    }
    const hMuteResum = createMockHost({ id: 'c-mute-resum', message: resumMsgs });
    hMuteResum.state.llmResponder = async payload => {
      const txt = payload.messages.map(m => m.content).join('\n');
      if (txt.includes('[EPISODE LOG]')) return { type: 'success', result: 'S: T2~T5 묶음 완료\nLOC: 성 | CAST: 아린' };
      return { type: 'success', result: 'S: 분석\nLOC: 성 | TIME: 낮 | CAST: 아린' };
    };
    hMuteResum.state.fetchResponder = async (_url, opts) => {
      const inp = JSON.parse(opts.body).input;
      return { ok: true, status: 200, json: async () => ({ data: (Array.isArray(inp) ? inp : [inp]).map((_, i) => ({ index: i, embedding: [1, 0, 0, 0] })) }) };
    };
    const rtResum = createPluginRuntime(hMuteResum.api);
    await rtResum.start();
    await rtResum.saveCfg({ resumEnabled: true, resumIntervalTurns: 4, excludeRecentTurns: 0, autoSyncEnabled: false, embeddingEnabled: true, embeddingKey: 'k' });
    const scResum = await rtResum.resolveCurrentChatScope(true);
    const stResum = await rtResum.loadChatStore(scResum.chatKey);
    await rtResum.syncLiveChat(stResum, hMuteResum.state.character.chats[0]);
    const resumRecs = rtResum.getActiveRecords(stResum);
    resumRecs[0].muted = true;
    const resumJob = await rtResum.runMaintenanceJob('sync_all');
    const epsResum = rtResum.getActiveEpisodes(stResum);
    assert.equal(epsResum.length, 1);
    assert.deepEqual(epsResum[0].turnIds, resumRecs.slice(1).map(r => r.id));
    assert.equal(stResum.vectorsById.has(resumRecs[0].id), false);
    for (const r of resumRecs.slice(1)) assert.equal(stResum.vectorsById.has(r.id), true);
    assert.equal(rtResum.state.syncStatus[scResum.chatKey].missingL0, 0);
    assert.equal(rtResum.state.syncStatus[scResum.chatKey].pendingResum, 0);
    assert.equal(rtResum.state.syncStatus[scResum.chatKey].missingVec, 0);
    assert.ok(resumJob.total > 0 && resumJob.done === resumJob.total, `expected sync_all progress done===total (${resumJob.done}/${resumJob.total})`);

    // Missing vectors only: sync_all reports accurate done/total progress
    stResum.vectorsById.clear();
    const vecJob = await rtResum.runMaintenanceJob('sync_all');
    assert.ok(vecJob.total > 0 && vecJob.done === vecJob.total, `expected vector backfill progress done===total (${vecJob.done}/${vecJob.total})`);

    // Migrating a backup with a muted record clears muted on the inherited copy
    const mutedBackup = await rtResum.exportChatBackup({ includeDormant: false, includeVectors: false });
    assert.equal(mutedBackup.records[0].muted, true);
    hMuteResum.state.chatIdx = 1;
    hMuteResum.state.character.chats[1] = { id: 'c-mute-mig', message: [] };
    await rtResum.importChatBackup(mutedBackup, 'migrate');
    const stMig = await rtResum.loadChatStore((await rtResum.resolveCurrentChatScope(true)).chatKey);
    const migRecs = rtResum.getActiveRecords(stMig);
    assert.equal(migRecs[0].origin, 'inherited');
    assert.equal(migRecs[0].muted, false);
    await rtResum.unload();

    // probeChatSwitch via scrubPacketForDisplay refreshes per-chat override & clears stale cut
    const hProbe = createMockHost({ id: 'c-probe-0', message: [] });
    hProbe.state.character.chats[1] = { id: 'c-probe-1', message: [] };
    const rtProbe = createPluginRuntime(hProbe.api);
    await rtProbe.start();
    const sc0 = await rtProbe.resolveCurrentChatScope(true);
    await rtProbe.syncCutVar(sc0.chatKey, 3);
    assert.match(rtProbe.handleProcessScript('본문'), /\{\{#if/);
    hProbe.state.chatIdx = 1;
    await rtProbe.saveChatCfg(sc0.chatKey, { cleanContextPackets: true });
    // Compute chat 1 key via temporary runtime so rtProbe's lastChatKey/lastChatIdx stay on chat 0
    const rtHelper = createPluginRuntime(hProbe.api);
    await rtHelper.start();
    const sc1 = await rtHelper.resolveCurrentChatScope(true);
    await rtHelper.saveChatCfg(sc1.chatKey, { cleanContextPackets: false });
    await rtHelper.unload();
    // Pre-populate storage via rtHelper above; verify rtProbe picks up chat 1 via scrubPacketForDisplay
    rtProbe.scrubPacketForDisplay('표시');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(rtProbe.handleProcessScript('본문'), '본문', 'display probe must drop chat 0 cut after switch');
    assert.match(rtProbe.handleProcessScript('a<!-- ARAYA_PKT\nS: x\n-->'), /ARAYA_PKT/, 'display probe must load chat 1 override');
    await rtProbe.unload();

    // Danger button 2-tap (pick-file-restore) restores label immediately on confirm
    const docBtn = createMockDoc();
    const rtBtn = createPluginRuntime(createMockHost({ id: 'c-btn', message: [] }).api, docBtn);
    await rtBtn.start();
    await rtBtn.openUI();
    const rootEl = docBtn.getElementById('araya-root');
    const restoreBtn = {
      dataset: { act: 'pick-file-restore' },
      textContent: '백업으로 되돌리기',
      classList: {
        _s: new Set(),
        add(c) { this._s.add(c); },
        remove(c) { this._s.delete(c); },
        contains(c) { return this._s.has(c); }
      },
      closest(sel) { return sel === '[data-act]' ? this : null; }
    };
    await rootEl.listeners.click[0]({ target: restoreBtn });
    assert.equal(restoreBtn.textContent, '한 번 더 누르면 실행');
    assert.equal(restoreBtn.classList.contains('armed'), true);
    await rootEl.listeners.click[0]({ target: restoreBtn });
    assert.equal(restoreBtn.textContent, '백업으로 되돌리기');
    assert.equal(restoreBtn.classList.contains('armed'), false);
    await rootEl.listeners.click[0]({ target: restoreBtn });
    assert.equal(rtBtn.state.ui.armed.label, '백업으로 되돌리기');
    await rtBtn.closeUI();
    assert.equal(rtBtn.state.ui.armed, null);
    await rtBtn.unload();

    await rt.unload();
  });

  // 35. In-flight reroll trimming in handleBeforeRequest & runAutoCatchup coalescing
  await test('reroll isolation trims in-flight rejected reply in handleBeforeRequest and runAutoCatchup coalesces overlapping reroll commits', async () => {
    // 1) Last-turn reroll when host still holds rejected reply a2 in chat.message while request ends at u2
    const chat = {
      id: 'c-reroll-trim',
      message: [
        { chatId: 'u1', role: 'user', data: '야식을 가져다주었다.' },
        { chatId: 'a1', role: 'char', data: '빵을 건넸다.\n<!-- ARAYA_PKT\nS: 버스정류장에서 빵을 건넸다\nLOC: 버스정류장 | TIME: 2026-09-08 21:05 | CAST: 혜연, 유저\n-->' },
        { chatId: 'u2', role: 'user', data: '"같이 여행 갈래요?"' },
        { chatId: 'a2', role: 'char', data: '몇 박인지 먼저 답하세요.\n<!-- ARAYA_PKT\nS: 혜연이 몇 박인지 답하라고 요구한다\nLOC: 버스정류장 | TIME: 2026-09-08 21:13 | CAST: 혜연, 유저\n-->' }
      ]
    };
    const host = createMockHost(chat);
    const rt = createPluginRuntime(host.api);
    await rt.start();
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, chat);

    const outMsgs = await rt.handleBeforeRequest([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: '야식을 가져다주었다.', memo: 'u1' },
      { role: 'assistant', content: '빵을 건넸다.', memo: 'a1' },
      { role: 'user', content: '"같이 여행 갈래요?"', memo: 'u2' },
      { role: 'user', content: '[Hyeyeon turning-point evidence]\n{"latest":"distance"}' }
    ], 'model');

    const memMsg = outMsgs.find(m => m.role === 'system' && m.content.includes('<ARAYA_MEMORY role="live">'));
    assert.ok(memMsg, 'Must inject <ARAYA_MEMORY>');
    assert.match(memMsg.content, /2026-09-08 21:05/);
    assert.match(memMsg.content, /빵을 건넸다/);
    assert.doesNotMatch(memMsg.content, /2026-09-08 21:13/);
    assert.doesNotMatch(memMsg.content, /몇 박인지/);

    // Swiping back to a2 still reactivates its cached record with zero LLM calls
    await rt.syncLiveChat(st, chat);
    assert.equal(st.manifest.lastSceneHead.time, '2026-09-08 21:13');
    assert.equal(host.state.llmCalls.length, 0);

    // 2) Mid-chat reroll via exact memo ('u1') trims [u1, a1, u2, a2] -> [u1]
    const midTrimmed = internals.trimChatForInFlightReroll(chat, [
      { role: 'system', content: 'SYS' },
      { role: 'user', content: '야식을 가져다주었다.', memo: 'u1' }
    ]);
    assert.equal(midTrimmed.message.length, 1);
    assert.equal(midTrimmed.message[0].chatId, 'u1');

    // 3) Fail-safe: when outgoing messages have no memo, chat is returned untouched (no fuzzy text guessing)
    const noMemoChat = internals.trimChatForInFlightReroll(chat, [
      { role: 'system', content: 'SYS' },
      { role: 'user', content: '야식을 가져다주었다.' }
    ]);
    assert.equal(noMemoChat.message.length, 4);

    // 4) runAutoCatchup coalesces overlapping handleAfterRequest + handleChatOutput on reroll commit
    const catchupChat = {
      id: 'c-catchup-coal',
      message: [
        { chatId: 'cu1', role: 'user', data: '질문한다.' },
        { chatId: 'ca1', role: 'char', data: '이전 미요약 응답.' }
      ]
    };
    const hostC = createMockHost(catchupChat);
    let releaseFirstLlm = null;
    const firstLlmStarted = new Promise(resolve => {
      let callCount = 0;
      hostC.state.llmResponder = async payload => {
        callCount += 1;
        if (callCount === 1) {
          resolve();
          await new Promise(r => { releaseFirstLlm = r; });
          return { type: 'success', result: 'S: 이전 응답 요약\nLOC: 카페 | TIME: 낮 | CAST: 유저' };
        }
        return { type: 'success', result: 'S: 새 리롤 커밋 요약\nLOC: 공원 | TIME: 저녁 | CAST: 유저' };
      };
    });
    const rtC = createPluginRuntime(hostC.api);
    await rtC.start();
    await rtC.saveCfg({ packetMode: 'llm', autoSyncEnabled: true, resumEnabled: false });

    const firstCatchup = rtC.runAutoCatchup();
    await firstLlmStarted;

    // Host commits new rerolled reply while first catchup LLM call is still running
    catchupChat.message[1].data = '새로 커밋된 리롤 응답.';
    const freshScope = {
      chatKey: (await rtC.resolveCurrentChatScope(true)).chatKey,
      label: 'Arin #1',
      chat: catchupChat,
      char: hostC.state.character,
      charIdx: 0,
      chatIdx: 0
    };
    await rtC.runAutoCatchup(freshScope);
    releaseFirstLlm();
    await firstCatchup;
    await new Promise(r => setTimeout(r, 40));

    const stC = await rtC.loadChatStore(freshScope.chatKey);
    const activeRecsC = rtC.getActiveRecords(stC);
    assert.equal(hostC.state.llmCalls.length, 2, 'Queued catchup must analyze the newly committed reroll reply');
    assert.equal(activeRecsC[activeRecsC.length - 1].rawA, '새로 커밋된 리롤 응답.');
    assert.equal(activeRecsC[activeRecsC.length - 1].packet.loc, '공원');
    await rtC.unload();
    await rt.unload();
  });

  await test('branched chat inherits shared-prefix memory, vectors, episodes and chat settings from its source', async () => {
    const pkt = (s, loc) => `\n<!-- ARAYA_PKT\nS: ${s}\nLOC: ${loc} | TIME: 낮 | CAST: 아린, 유저\n-->`;
    const msgs = [
      { role: 'char', data: '아린이 인사한다.', chatId: 'g0' },
      { role: 'user', data: '도서관에 가자.', chatId: 'u1' },
      { role: 'char', data: '아린이 도서관으로 안내했다.' + pkt('도서관 도착', '도서관'), chatId: 'a1' },
      { role: 'user', data: '서고를 뒤져보자.', chatId: 'u2' },
      { role: 'char', data: '아린이 낡은 지도를 찾았다.' + pkt('낡은 지도 발견', '서고'), chatId: 'a2' },
      { role: 'user', data: '지도를 펼친다.', chatId: 'u3' },
      { role: 'char', data: '지도에 비밀 통로가 표시돼 있었다.' + pkt('비밀 통로 확인', '서고'), chatId: 'a3' }
    ];
    const host = createMockHost({ id: 'c-src', message: msgs.map(m => ({ ...m })) });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveChatCfg((await rt.resolveCurrentChatScope(true)).chatKey, { maxItemsPerAxis: 7 });
    const srcScope = await rt.resolveCurrentChatScope(true);
    const src = await rt.loadChatStore(srcScope.chatKey);
    await rt.syncLiveChat(src, srcScope.chat, srcScope.label);
    const chain = src.manifest.activeChain.slice();
    assert.equal(chain.length, 3);
    // Decorate the source: favorite + vector on turn 1, an episode inside the prefix and one past it.
    const r1 = src.recordsById.get(chain[1]);
    r1.favorite = true;
    src.vectorsById.set(chain[1], { profile: 'p', q8: 'AAAA' });
    src.dirtyChunks.add(src.manifest.recordToChunk[chain[1]]);
    src.dirtyVecChunks.add(src.manifest.recordToChunk[chain[1]]);
    src.episodesById.set('ep_in', { id: 'ep_in', seq: 1, origin: 'live', turnIds: [chain[0], chain[1]], startTurnIdx: 0, endTurnIdx: 1, summary: '지도 발견' });
    src.episodesById.set('ep_out', { id: 'ep_out', seq: 2, origin: 'live', turnIds: [chain[1], chain[2]], startTurnIdx: 1, endTurnIdx: 2, summary: '통로 확인' });
    src.episodeVectorsById.set('ep_in', { profile: 'p', q8: 'BBBB' });
    src.manifest.nextEpisodeSeq = 3;
    Object.assign(src, { episodesDirty: true, epVecDirty: true, manifestDirty: true });
    await rt.syncLiveChat(src, srcScope.chat, srcScope.label);
    rt.state.chatsCache.clear();
    rt.state.chatOverrides.clear();

    // Branch at message #5 (2nd reply) and continue with a new user line, under a new chat id.
    host.state.character.chats.unshift({ id: 'c-branch', message: [...msgs.slice(0, 5).map(m => ({ ...m })), { role: 'user', data: '다른 길로 간다.', chatId: 'u9' }] });
    host.state.chatIdx = 0;
    const brScope = await rt.resolveCurrentChatScope(true);
    assert.notEqual(brScope.chatKey, srcScope.chatKey);
    const br = await rt.loadChatStore(brScope.chatKey);
    await rt.syncLiveChat(br, brScope.chat, brScope.label);
    assert.equal(br.manifest.branchedFrom.chatKey, srcScope.chatKey);
    assert.equal(br.manifest.branchedFrom.turns, 2);
    assert.deepEqual(br.manifest.activeChain, chain.slice(0, 2));
    assert.equal(br.recordsById.get(chain[1]).favorite, true);
    assert.equal(br.vectorsById.get(chain[1]).q8, 'AAAA');
    assert.ok(br.episodesById.has('ep_in') && !br.episodesById.has('ep_out'));
    assert.equal(br.episodeVectorsById.get('ep_in').q8, 'BBBB');
    assert.ok(!br.recordsById.has(chain[2]), 'turns past the branch point must not leak in');
    assert.equal(br.manifest.nextEpisodeSeq, 3);
    assert.equal((await rt.getEffectiveCfg(brScope.chatKey)).maxItemsPerAxis, 7);

    // Persisted: a cold reload of the branch keeps the inherited memory and never re-probes.
    rt.state.chatsCache.clear();
    const brReload = await rt.loadChatStore(brScope.chatKey);
    assert.equal(brReload.manifest.branchProbe, 'done');
    assert.equal(brReload.episodesById.has('ep_in'), true);
    assert.equal(brReload.vectorsById.get(chain[1]).q8, 'AAAA');

    // A fresh chat that only shares the greeting turn must not inherit anything.
    host.state.character.chats.unshift({ id: 'c-new', message: [{ ...msgs[0] }, { role: 'user', data: '바다로 가자.', chatId: 'n1' }, { role: 'char', data: '아린이 해변을 가리켰다.', chatId: 'n2' }] });
    host.state.chatIdx = 0;
    const nwScope = await rt.resolveCurrentChatScope(true);
    const nw = await rt.loadChatStore(nwScope.chatKey);
    await rt.syncLiveChat(nw, nwScope.chat, nwScope.label);
    assert.equal(nw.manifest.branchedFrom, undefined);
    assert.equal(nw.manifest.branchProbe, 'done');
    assert.equal(nw.episodesById.size, 0);
    assert.equal((await rt.getEffectiveCfg(nwScope.chatKey)).maxItemsPerAxis, rt.state.cfg.maxItemsPerAxis);

    // Pre-existing stores (no branchProbe field) are never treated as fresh branches.
    const legacyKey = 'legacy_key01';
    await host.api.pluginStorage.setItem(`araya:v1:c:${legacyKey}:manifest`, { chunkIds: [], activeChain: [], inheritedIds: [], recordToChunk: {} });
    assert.equal((await rt.loadChatStore(legacyKey)).manifest.branchProbe, 'done');
    await rt.unload();
  });

  // 39. Temporal grounding, horizon-aware P expiry, closed-loop RESOLVED, STORY ARCS filtering & evolution pairing
  await test('temporal grounding, 10-min promise expiry, closed-loop RESOLVED, arc filter & state evolution pairing', async () => {
    const DAY_MIN = 1440;
    const day1 = 100 * DAY_MIN + 21 * 60;
    const recDay1 = {
      origin: 'live', turnIdx: 0, packet: { loc: '옥상' },
      computedTime: { st: { ax: 'abs', s: day1, e: day1, p: 'minute' } }
    };
    const tenMinHook = { key: '10분 약속', text: '10분 동안 내가 다시 안 올라오면 내려와' };
    assert.equal(internals.parsePendingHorizonMin('10분 약속 10분 동안 안 올라오면 내려와').min, 10);
    assert.equal(internals.isStaleTransientPending(recDay1, tenMinHook, 1, { ax: 'abs', s: day1 + 5, e: day1 + 5, p: 'minute' }, '옥상'), false, 'Still active 5 minutes later');
    assert.equal(internals.isStaleTransientPending(recDay1, tenMinHook, 2, { ax: 'abs', s: day1 + DAY_MIN, e: day1 + DAY_MIN, p: 'minute' }, '옥상'), true, 'Expires next day even without RESOLVED');

    // Full recall & closed-loop test: Day 1 10-min promise fulfilled on T2 (inflected RESOLVED) + Day 1 arm fracture healed on T3 + Day 2 recall
    const msgs = [
      { chatId: 'tu1', role: 'user', data: '10분 동안 내가 다시 안 올라오면 내려와. 그리고 철수는 오른팔이 부러졌다.' },
      { chatId: 'ta1', role: 'char', data: '아린이 고개를 끄덕였다. 철수는 깁스를 했다.\n<!-- ARAYA_PKT\nS: 10분 약속을 맺고 철수 부상\nLOC: 옥상 | TIME: 2026-03-10 21:00 | CAST: 아린, 철수, 유저\nE: 철수 | 오른팔 골절\nN: 10분 약속 | 10분 동안 안 올라오면 내려오기로 함\nP: 10분 약속 | 10분 동안 내가 다시 안 올라오면 내려와\n-->' },
      { chatId: 'tu2', role: 'user', data: '10분이 지나자 아린이 내려왔다.' },
      { chatId: 'ta2', role: 'char', data: '아린이 약속대로 내려와 합류했다.\n<!-- ARAYA_PKT\nS: 약속대로 아린이 내려옴\nLOC: 1층 로비 | TIME: 2026-03-10 21:10 | CAST: 아린, 유저\nRESOLVED: 10분 뒤 내려옴\n-->' },
      { chatId: 'tu3', role: 'user', data: '다음 날 병원에서 깁스를 풀었다.' },
      { chatId: 'ta3', role: 'char', data: '철수의 팔이 완치되었다.\n<!-- ARAYA_PKT\nS: 철수 완치\nLOC: 병원 | TIME: 2026-03-11 10:00 | CAST: 철수, 유저\nE: 철수.치료 | 깁스 제거, 완치\n-->' },
      { chatId: 'tu4', role: 'user', data: '점심을 먹고 카페로 왔다.' },
      { chatId: 'ta4', role: 'char', data: '아린과 커피를 마시며 쉴 준비를 했다.\n<!-- ARAYA_PKT\nS: 카페 휴식\nLOC: 카페 | TIME: 2026-03-11 13:00 | CAST: 아린, 유저\nP: 내일 회의 | 2026-03-12 오전 보고서 제출\n-->' }
    ];
    const host = createMockHost({ id: 'c-temporal', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 1, totalBudgetChars: 4500, maxItemsPerAxis: 4, resumEnabled: true, resumIntervalTurns: 4 });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, host.state.character.chats[0]);

    // Cut T1..T3 so they are recalled from memory rather than skipped as visible
    const cutInfo = { removedSet: new Set(['tu1', 'ta1', 'tu2', 'ta2', 'tu3', 'ta3']), blockedSet: new Set() };
    const recalled = await rt.buildRecallContext(
      st,
      [
        ...msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
        { role: 'user', content: '어제 10분 약속이랑 철수 오른팔 골절 상태가 어땠지?' }
      ],
      rt.state.cfg,
      { contextQuery: '10분 약속 안 올라오면 내려와 철수 오른팔 골절' },
      cutInfo
    );
    const b = recalled.block;
    assert.match(b, /\[MEMORY RULES\]/);
    assert.match(b, /\[ACTIVE SCENE\]\nNOW: T4 · 2026-03-11 13:00 \| LOC: 카페/);
    assert.ok(b.indexOf('[PAST EPISODES]') < b.indexOf('[ACTIVE SCENE]'), '[ACTIVE SCENE] must follow [PAST EPISODES]');
    assert.doesNotMatch(b, /^\[OPEN HOOKS\]/m);
    assert.match(b, /\[N\][\s\S]*10분 약속 \| 10분 동안 안 올라오면 내려오기로 함 \(→ T2 완료\)/);
    assert.match(b, /\[T1 · 2026-03-10 21:00 · 어제\(16시간 전\) · 완료됨\(T2\)\]/);
    assert.match(b, /\[이후 결과 · T2\]: 약속대로 아린이 내려옴/);
    assert.match(b, /\[ACTIVE CAST\][\s\S]*철수:[\s\S]*깁스 제거, 완치 \[T3\][\s\S]*오른팔 골절 \[T1\]/);
    assert.match(b, /\[이후 변동\]: T3 철수\.치료 \| 깁스 제거, 완치/);

    // Closed-loop open P hooks: visible recent T4 hook ('내일 회의') still reaches inline guide, LLM extractor, and episode resummarizer
    await rt.saveCfg({ packetMode: 'inline' });
    const outReq = await host.hooks.beforeRequest[0]([
      { role: 'user', content: '보고서 준비해야지.' }
    ], 'model');
    const joinedReq = outReq.map(m => m.content).join('\n');
    assert.match(joinedReq, /Open P keys \(copy into RESOLVED if completed\/cancelled\): 내일 회의/);

    const llmMsgs = internals.buildLlmPacketMessages({ cleanU: 'u', cleanA: 'a' }, '', rt.state.cfg, recalled.openHooks);
    assert.match(llmMsgs[1].content, /\[OPEN P HOOKS/);
    assert.match(llmMsgs[1].content, /- 내일 회의: 2026-03-12 오전 보고서 제출/);

    const epMsgs = internals.buildEpisodeResumMessages(rt.getActiveRecords(st).slice(0, 3), [], rt.state.cfg, recalled.openHooks);
    assert.match(epMsgs[1].content, /\[OPEN P HOOKS BEFORE THIS EPISODE/);
    assert.match(epMsgs[1].content, /- 내일 회의: 2026-03-12 오전 보고서 제출/);

    // [STORY ARCS] filters resolved P, keeps E with '(이후 변동)' annotation, and tags resolved N
    st.episodesById.set('ep_test', {
      id: 'ep_test', seq: 1, origin: 'live',
      turnIds: st.manifest.activeChain.slice(0, 2),
      startTurnIdx: 0, endTurnIdx: 1, timeRange: '2026-03-10 21:00 ~ 2026-03-10 21:10',
      favorite: false,
      packet: {
        source: 'llm', s: '옥상 약속과 로비 합류', loc: '옥상', time: '', cast: ['아린', '철수'],
        axes: {
          E: [{ key: '철수', text: '오른팔 골절' }],
          W: [],
          N: [{ key: '10분 약속', text: '10분 동안 안 올라오면 내려오기로 함' }],
          P: [{ key: '10분 약속', text: '10분 동안 내가 다시 안 올라오면 내려와' }]
        },
        resolved: []
      }
    });
    const arcRecall = await rt.buildRecallContext(
      st,
      [{ role: 'user', content: '옥상 약속과 철수 상태' }],
      rt.state.cfg,
      { contextQuery: '옥상 약속 철수' },
      cutInfo
    );
    const arcSec = arcRecall.block.slice(arcRecall.block.indexOf('\n[STORY ARCS]\n'), arcRecall.block.indexOf('\n[AXIS SUMMARY]\n'));
    assert.match(arcSec, /- E: 철수 \| 오른팔 골절 \(이후 변동\)/);
    assert.match(arcSec, /- N: 10분 약속 \| 10분 동안 안 올라오면 내려오기로 함 \(→ T2 완료\)/);
    assert.doesNotMatch(arcSec, /- P: 10분 약속/);

    await rt.unload();
  });

  // 39. Focus-query channel recall beats 4000-char current-scene drowning & Actor->Action->Target prompts
  await test('focus-query recall rescues past-event cues from 4000-char context drowning & enforces Actor->Action->Target prompts', async () => {
    const mkWarehouse = tag => (
      `${tag} 창고 구석 눅눅한 매트리스 위에 온열매트 전원을 올리자 희미한 진동이 손끝에 전해졌다. ` +
      `사장님이 남긴 빛바랜 장부 옆으로는 녹슨 배수구 철망과 기름때 묻은 공구 상자, 그리고 찌그러진 양철 주전자가 나란히 놓여 있었다. ` +
      `봄이는 젖은 소매를 걷어붙이고 ${tag} 궤짝 자물쇠와 벽면 환풍구 틈새를 차례로 살피며 어두운 실내 공기를 들이마셨다. `
    ).repeat(3);
    const turnBodies = [
      [
        '조별과제 발표 자료 확인하자.',
        '봄이가 무임승차한 승현 외 조원들의 이름을 조별과제 최종 명단에서 삭제하고 푸딩만 남겼다.\n<!-- ARAYA_PKT\nS: 봄이가 조별과제 명단에서 무임승차한 승현 외 조원들 이름을 삭제하고 푸딩만 남김\nLOC: 강의동 | TIME: 1일차 14:00 | CAST: 봄이, 푸딩, 승현\nE: 승현 | 조별과제 명단에서 봄이에 의해 제외됨\nN: 조별과제 누락 | 봄이가 무임승차한 승현 외 조원들의 이름을 명단에서 삭제함\n-->'
      ],
      [
        '중간 점검.',
        `${mkWarehouse('둘째 칸')} 첫 번째 선반 아래에서 손전등 건전지를 갈아 끼웠다.\n<!-- ARAYA_PKT\nS: 창고에서 손전등 확인\nLOC: 창고 | TIME: 5일차 19:00 | CAST: 봄이, 사장님\nE: 봄이 | 손전등 점검\n-->`
      ],
      [
        '계속 기다린다.',
        `${mkWarehouse('안쪽 구획')} 붉은 잉크로 표시된 출고 기록과 열쇠 꾸러미를 따로 챙겼다.\n<!-- ARAYA_PKT\nS: 창고 매트리스와 출고 기록 점검\nLOC: 창고 | TIME: 5일차 20:00 | CAST: 봄이, 사장님\nE: 사장님 | 출고 기록 정리\nW: 창고 | 출고 기록과 열쇠 꾸러미 확인됨\n-->`
      ],
      [
        '출고 기록 확인 완료.',
        '빗줄기가 지붕 양철판을 두드리는 사이 봄이는 창문 커튼 틈으로 바깥 골목 가로등 불빛을 살피며 조용히 숨을 골랐다. ' +
        '차가운 밤바람이 문틈으로 스며들자 담요를 어깨에 두르고 젖은 운동화 끈을 다시 묶은 채 다음 연락을 기다렸다.\n<!-- ARAYA_PKT\nS: 골목 경계 및 대기\nLOC: 창고 | TIME: 5일차 21:00 | CAST: 봄이\n-->'
      ],
      [
        '오늘 일정은?',
        '봄이는 메모지 모서리에 새벽 이동 경로를 적어 주머니에 접어 넣고 손목시계 야광 바늘이 열 시를 가리키는 것을 보았다.\n<!-- ARAYA_PKT\nS: 새벽 이동 경로 메모\nLOC: 창고 | TIME: 5일차 22:00 | CAST: 봄이\n-->'
      ],
      [
        '밖으로 나갔다.',
        '봄이는 열쇠 꾸러미와 출고 기록 수첩을 챙겨 문밖 골목으로 발을 내디디며 젖은 아스팔트 위 그림자를 밟고 걸었다.\n<!-- ARAYA_PKT\nS: 창고에서 골목으로 이동\nLOC: 골목 | TIME: 5일차 23:00 | CAST: 봄이\n-->'
      ]
    ];
    const msgs = [];
    for (let i = 0; i < turnBodies.length; i += 1) {
      msgs.push({ chatId: `fu${i + 1}`, role: 'user', data: turnBodies[i][0] }, { chatId: `fa${i + 1}`, role: 'char', data: turnBodies[i][1] });
    }
    const host = createMockHost({ id: 'c-focus-drown', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 2, totalBudgetChars: 4500, maxItemsPerAxis: 2 });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, host.state.character.chats[0]);

    const cutInfo = { removedSet: new Set(['fu1', 'fa1', 'fu2', 'fa2', 'fu3', 'fa3']), blockedSet: new Set() };
    const visWithMemo = [
      ...msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'fu_new', role: 'user', content: '그 다음 조에는 이전에 봄이 조별 과제에서 이름을 일부러 누락 시킨 그 남자가 있었다.' }
    ];
    const resolved = rt.resolveUserInputAndContext(visWithMemo, host.state.character.chats[0], null, rt.state.cfg);
    assert.equal(resolved.currentInput, '그 다음 조에는 이전에 봄이 조별 과제에서 이름을 일부러 누락 시킨 그 남자가 있었다.');
    const recallFocus = await rt.buildRecallContext(st, visWithMemo, rt.state.cfg, resolved, cutInfo);
    const axisStart = recallFocus.block.indexOf('\n[AXIS SUMMARY]\n');
    const pastStart = recallFocus.block.indexOf('\n[PAST EPISODES]\n');
    const activeStart = recallFocus.block.indexOf('\n[ACTIVE SCENE]\n');
    assert.ok(axisStart !== -1 && pastStart !== -1 && activeStart !== -1);
    const axisSec = recallFocus.block.slice(axisStart, pastStart);
    const pastSec = recallFocus.block.slice(pastStart, activeStart);
    assert.match(axisSec, /조별과제/);
    assert.match(recallFocus.block, /NEVER exaggerate a few-days-old event into distant past/);
    assert.match(pastSec, /\[T1 ·/);
    assert.match(pastSec, /승현 외 조원들의 이름을 조별과제 최종 명단에서 삭제/);
    assert.ok(pastSec.indexOf('[T1 ·') !== -1 && (pastSec.indexOf('[T3 ·') === -1 || pastSec.indexOf('[T1 ·') < pastSec.indexOf('[T3 ·')));

    // Trivial user turn ("응.") relies on scene contextQuery instead of boosting random noise via soft-floor normalization
    const visTrivial = [
      ...msgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'fu_triv', role: 'user', content: '응.' }
    ];
    const resolvedTriv = rt.resolveUserInputAndContext(visTrivial, host.state.character.chats[0], null, rt.state.cfg);
    const recallTriv = await rt.buildRecallContext(st, visTrivial, rt.state.cfg, resolvedTriv, cutInfo);
    assert.match(recallTriv.block, /\[T3 ·/);

    // Archival prompts enforce explicit Actor -> Action -> Target direction
    const llmMsgs = internals.buildLlmPacketMessages({ cleanU: 'u', cleanA: 'a' }, '', rt.state.cfg);
    assert.match(llmMsgs[0].content, /Actor -> Action -> Target/);
    assert.match(llmMsgs[0].content, /who did what to whom/i);
    const epMsgs = internals.buildEpisodeResumMessages(rt.getActiveRecords(st).slice(0, 2), [], rt.state.cfg);
    assert.match(epMsgs[0].content, /Actor -> Action -> Target/);
    assert.match(epMsgs[0].content, /WHO did WHAT to WHOM/i);

    await rt.unload();
  });

  // 40. Latest STORY ARCS survival under tight budget, generic continuation focus fallback, and [OPEN HOOKS] dedup
  await test('buildRecallContext preserves latest episode over older overflow, falls back generic continue focus, and deduplicates open hooks', async () => {
    const tList = [
      [
        '첫 만남.',
        '봄이와 푸딩이 골목 카페에서 커피를 마시며 주말 계획을 세웠다.\n<!-- ARAYA_PKT\nS: 카페 만남.\nLOC: 카페 | TIME: 1일차 15:00 | CAST: 봄이, 푸딩\nE: 봄이 | 1일차 만남\nN: 카페 대화 | 주말 약속\n-->'
      ],
      [
        '사장과 24시간 테스트.',
        '사장이 봄이를 반 지하 창고로 데려와 24시간 지구력 테스트와 여덟 명~열두 명 순번을 통보했고, 봄이는 재떨이를 쥐고 "너 이 새끼 얼굴 건드리면 가만 안 둬"라며 노려보았다.\n<!-- ARAYA_PKT\nS: 사장이 봄이에게 24시간 지구력 테스트를 강요하고 봄이가 맞섰다.\nLOC: 창고 방 | TIME: 3일차 20:20 | CAST: 봄이, 사장\nE: 사장 | 봄이 납치 주범, 24시간 지구력 테스트 강요\nP: 24시간 지구력 테스트 | 사장이 강요한 24시간 테스트를 버텨야 함\n-->'
      ],
      [
        '둘째 조 대기.',
        '봄이가 매트 밑 숟가락을 확인하고, 밤에 나머지 남자들이 다시 와 성적 착취를 이어갈 예정임을 확인했다.\n<!-- ARAYA_PKT\nS: 숟가락 확인.\nLOC: 창고 방 | TIME: 4일차 11:00 | CAST: 봄이, 나이 든 남자\nP: 창고 방 밤 착취 예정 | 오늘 밤 창고 방에 나머지 남자들이 다시 와 봄이를 착취할 예정\n-->'
      ],
      [
        '셋째 조 대기.',
        '봄이가 온열매트를 확인하고, 오늘 밤 나머지 남자들이 다시 와 성적 착취를 이어가기로 예정되었음을 확인했다.\n<!-- ARAYA_PKT\nS: 온열매트 확인.\nLOC: 창고 방 | TIME: 4일차 12:00 | CAST: 봄이, 어린 남자\nP: 오늘 밤 창고 착취 유예 | 오늘 밤 창고 방에 나머지 남자들이 다시 와 봄이를 착취할 예정\n-->'
      ],
      [
        '세 시 방문 예고.',
        '나이 든 남자가 창고 문을 열고 세 시에 사장이 온다고 전했다.\n<!-- ARAYA_PKT\nS: 세 시에 사장이 창고 방에 온다고 예고됨.\nLOC: 창고 방 | TIME: 4일차 14:05 | CAST: 봄이, 안경 남자, 사장이 곧 옴\n-->'
      ],
      [
        '안경 남자 퇴장.',
        '안경 남자가 나간 뒤 사장이 문을 열고 들어와 봄이를 바라보았다.\n<!-- ARAYA_PKT\nS: 사장이 창고 방에 들어왔다.\nLOC: 창고 방 | TIME: 4일차 14:30 | CAST: 봄이, 사장\n-->'
      ]
    ];
    const msgs = tList.flatMap(([u, a], i) => [
      { chatId: `au${i + 1}`, role: 'user', data: u },
      { chatId: `aa${i + 1}`, role: 'char', data: a }
    ]);
    const host = createMockHost({ id: 'c-arc-latest-first', message: msgs });
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 2, totalBudgetChars: 2600, maxItemsPerAxis: 3 });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, host.state.character.chats[0]);

    const recs = rt.getActiveRecords(st);
    const ep1Summary = '긴 1일차 요약 '.repeat(26);
    const epLatestSummary = '3일차 사장이 봄이를 납치해 반 지하 창고에 가두고 24시간 지구력 테스트를 강요했다.';
    st.episodesById.set('ep_old', {
      id: 'ep_old', seq: 1, origin: 'live', turnIds: [recs[0].id],
      startTurnIdx: 0, endTurnIdx: 0, timeRange: '1일차 15:00', favorite: false,
      packet: {
        source: 'llm', partial: false, s: ep1Summary, loc: '카페', time: '1일차', cast: ['봄이', '푸딩'],
        axes: { E: [{ key: '봄이', text: '1일차 긴 요약 엔티티 정보' }], W: [{ key: '카페', text: '1일차 긴 장소 정보' }], N: [], P: [] },
        resolved: []
      }
    });
    st.episodesById.set('ep_latest', {
      id: 'ep_latest', seq: 2, origin: 'live', turnIds: [recs[1].id, recs[2].id, recs[3].id],
      startTurnIdx: 1, endTurnIdx: 3, timeRange: '3일차 20:20 ~ 4일차 12:00', favorite: false,
      packet: {
        source: 'llm', partial: false, s: epLatestSummary, loc: '창고 방', time: '4일차 12:00', cast: ['봄이', '사장'],
        axes: { E: [{ key: '사장', text: '봄이 납치 주범, 24시간 테스트 강요' }], W: [], N: [], P: [] },
        resolved: []
      }
    });
    st.manifest.nextEpisodeSeq = 3;
    st.episodesDirty = true;
    st.manifestDirty = true;

    const vis = [
      ...msgs.slice(-4).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'au_cont', role: 'user', content: '직전 상황을 이어서 묘사하세요.' }
    ];
    const resolved = rt.resolveUserInputAndContext(vis, host.state.character.chats[0], null, rt.state.cfg);
    const recall = await rt.buildRecallContext(st, vis, rt.state.cfg, resolved, { removedSet: new Set(), blockedSet: new Set() });

    const arcStart = recall.block.indexOf('[STORY ARCS]');
    const nextSecRel = arcStart !== -1 ? recall.block.slice(arcStart + 12).search(/\n\[(?:AXIS SUMMARY|PAST EPISODES|OPEN HOOKS|ACTIVE CAST|ACTIVE SCENE)\]\n/) : -1;
    const arcSec = arcStart !== -1 && nextSecRel !== -1 ? recall.block.slice(arcStart, arcStart + 12 + nextSecRel) : '';
    assert.match(arcSec, /EP2 · T2~T4/, 'Latest EP2 must survive tight arcBudget even when EP1 is long');
    assert.match(arcSec, /24시간 지구력 테스트/, 'Latest EP2 kidnapping & 24h test summary must be present');

    const pastStart = recall.block.indexOf('\n[PAST EPISODES]\n');
    const hookStart = recall.block.indexOf('\n[OPEN HOOKS]\n');
    const activeStart = recall.block.indexOf('\n[ACTIVE SCENE]\n');
    const hookSec = hookStart !== -1 && activeStart !== -1 ? recall.block.slice(hookStart, activeStart) : '';
    const nightHookCount = (hookSec.match(/나머지 남자들이 다시 와 봄이를 착취/g) || []).length;
    assert.equal(nightHookCount, 1, 'Near-duplicate P-axis hooks across turns should collapse to 1 slot');
    assert.match(hookSec, /24시간 지구력 테스트/, 'Distinct 24h test hook must not be crowded out across midnight');

    const pastSec = pastStart !== -1 && hookStart !== -1 ? recall.block.slice(pastStart, hookStart) : '';
    assert.match(pastSec, /\[T2 ·/, 'Generic continue fallback should use active scene Boss/warehouse focus to recall T2');

    await rt.unload();
  });

  // 41. Weekday anchoring & custom calendar engine (Gregorian lock, fantasy DSL, lunar, reverse BC, CAL: auto-discovery)
  await test('Weekday anchoring & custom calendar engine (Gregorian lock, fantasy DSL, lunar, reverse BC, CAL: auto-discovery)', async () => {
    // 1) Standard Gregorian weekday resolution
    const gregRecs = [{ rawA: '', packet: { time: '2026-03-14 19:30' } }];
    const gregClk = internals.computeStoryTimeline(gregRecs);
    assert.equal(gregClk.weekday, '토');
    assert.equal(gregRecs[0].computedTime.weekday, '토');

    // 2) Conflicting Gregorian date vs established story weekday (Han Bomi regression: 3일차 일요일 -> 4일차 2025-04-17 is 월, not 목)
    const bomiMsgs = [
      { chatId: 'bu1', role: 'user', data: '3일차 일요일 아침이다.' },
      { chatId: 'ba1', role: 'char', data: '봄이가 일어났다.\n<!-- ARAYA_PKT\nS: 3일차 일요일 아침\nLOC: 703호 | TIME: 3일차 (일) 08:00 | CAST: 봄이\n-->' },
      { chatId: 'bu2', role: 'user', data: '다음날 아침이 되었다.' },
      { chatId: 'ba2', role: 'char', data: '4일차 아침.\n<!-- ARAYA_PKT\nS: 4일차 월요일 아침\nLOC: 703호 | TIME: 다음날 08:30 | CAST: 봄이\n-->' },
      { chatId: 'bu3', role: 'user', data: '잠시 후.' },
      { chatId: 'ba3', role: 'char', data: '시계를 봤다.\n<!-- ARAYA_PKT\nS: 2025.04.17 오전 9시\nLOC: 703호 | TIME: 2025-04-17 09:00 | CAST: 봄이\n-->' }
    ];
    const hostBomi = createMockHost({ id: 'c-bomi-wd', message: bomiMsgs });
    const rtBomi = createPluginRuntime(hostBomi.api);
    await rtBomi.start();
    const scB = await rtBomi.resolveCurrentChatScope(true);
    const stB = await rtBomi.loadChatStore(scB.chatKey);
    await rtBomi.syncLiveChat(stB, hostBomi.state.character.chats[0]);
    const recsB = rtBomi.getActiveRecords(stB);
    assert.equal(recsB[0].computedTime.display, '2025-04-16 08:00', 'Day 3 should backfill to 2025-04-16');
    assert.equal(recsB[0].computedTime.weekday, '일', '2025-04-16 must stay 일 (NOT real-calendar 수)');
    assert.equal(stB.manifest.storyClock.weekday, '월', '2025-04-17 must stay 월 (NOT real-calendar 목)');
    const recallB = await rtBomi.buildRecallContext(stB, bomiMsgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })), rtBomi.state.cfg);
    assert.match(recallB.block, /DAY: 월 \(작중 요일 고정\)/);
    await rtBomi.unload();

    // 3) Custom fantasy calendar DSL: month/year rollover, 5-day cycle, backfill from 1일차, formatTimeAgo, ACTIVE SCENE CALENDAR:
    const fantSpec = '황제력 | 월:화염월:30,빙결월:30,바람월:30,대지월:30 | 요일:빛,불,물,바람,어둠 | 기준:412-1-1=0';
    const fantCal = internals.parseCalendarSpec(fantSpec);
    assert.ok(fantCal && fantCal.yearDays === 120 && fantCal.weekdays.length === 5);
    const fantRecs = [
      { rawA: '', turnIdx: 0, packet: { time: '1일차 밤' } },
      { rawA: '', turnIdx: 1, packet: { time: '황제력 412년 화염월 30일 14:00' } },
      { rawA: '', turnIdx: 2, packet: { time: '다음날 09:00' } },
      { rawA: '', turnIdx: 3, packet: { time: '대지월 30일 22:00' } },
      { rawA: '', turnIdx: 4, packet: { time: '다음날 06:00' } }
    ];
    const fantClk = internals.computeStoryTimeline(fantRecs, '', null, fantSpec);
    assert.equal(fantRecs[0].computedTime.display, '황제력 412년 화염월 29일 밤');
    assert.equal(fantRecs[1].computedTime.display, '황제력 412년 화염월 30일 14:00');
    assert.equal(fantRecs[2].computedTime.display, '황제력 412년 빙결월 1일 09:00');
    assert.equal(fantRecs[3].computedTime.display, '황제력 412년 대지월 30일 22:00');
    assert.equal(fantRecs[4].computedTime.display, '황제력 413년 화염월 1일 06:00');
    assert.equal(fantClk.weekday, internals.resolveWeekday(fantClk.st, fantCal));
    assert.notEqual(fantRecs[2].computedTime.weekday, fantRecs[1].computedTime.weekday, '5-day cycle advances +1 per day');
    assert.equal(internals.formatTimeAgo(fantRecs[3].computedTime.st, fantClk.st, 3, 4, 'live'), '어제(8시간 전)');

    const fantHost = createMockHost({
      id: 'c-fant',
      message: [
        { chatId: 'fu1', role: 'user', data: '출발한다.' },
        { chatId: 'fa1', role: 'char', data: '제국 서부로 떠났다.\n<!-- ARAYA_PKT\nS: 빙결월 첫날 행군\nLOC: 북부 관문 | TIME: 황제력 412년 화염월 30일 14:00 | CAST: 기사단\n-->' },
        { chatId: 'fu2', role: 'user', data: '다음날 아침.' },
        { chatId: 'fa2', role: 'char', data: '빙결월이 밝았다.\n<!-- ARAYA_PKT\nS: 빙결월 1일 도착\nLOC: 성채 | TIME: 다음날 09:00 | CAST: 기사단\n-->' }
      ]
    });
    const rtFant = createPluginRuntime(fantHost.api);
    await rtFant.start();
    await rtFant.saveCfg({ storyCalendar: fantSpec });
    const scF = await rtFant.resolveCurrentChatScope(true);
    const stF = await rtFant.loadChatStore(scF.chatKey);
    await rtFant.syncLiveChat(stF, fantHost.state.character.chats[0]);
    const recF = await rtFant.buildRecallContext(stF, [{ role: 'user', content: '다음', memo: 'fu3' }], rtFant.state.cfg);
    assert.match(recF.block, /NOW: T2 · 황제력 412년 빙결월 1일 09:00 \| LOC: 성채 \| CAST: 기사단 \| DAY: /);
    assert.match(recF.block, /CALENDAR: 황제력\|화염월\(30\),빙결월\(30\),바람월\(30\),대지월\(30\)\|요일:빛,불,물,바람,어둠/);
    await rtFant.unload();

    // 4) Lunar calendar (음력, 30/29 + 초사흘/보름) and reverse-year calendar (기원전)
    const lunRecs = [
      { rawA: '', packet: { time: '음력 200년 1월 보름' } },
      { rawA: '', packet: { time: '음력 200년 2월 29일' } },
      { rawA: '', packet: { time: '다음날' } },
      { rawA: '', packet: { time: '3월 초사흘' } }
    ];
    internals.computeStoryTimeline(lunRecs, '', null, '음력');
    assert.equal(lunRecs[0].computedTime.display, '음력 200년 1월 15일');
    assert.equal(lunRecs[2].computedTime.display, '음력 200년 3월 1일');
    assert.equal(lunRecs[3].computedTime.display, '음력 200년 3월 3일');

    const bcRecs = [
      { rawA: '', packet: { time: '기원전 44년 12월 31일' } },
      { rawA: '', packet: { time: '다음날' } }
    ];
    const bcClk = internals.computeStoryTimeline(bcRecs, '', null, '기원전');
    assert.equal(bcRecs[0].computedTime.display, '기원전 44년 12월 31일');
    assert.equal(bcClk.display, '기원전 43년 1월 1일');

    // 5) Inline CAL: auto-discovery, zero-config custom era inference, and backup/seed migration
    const calPkt = internals.parseFlatPacket('<!-- ARAYA_PKT\nS: 즉위식\nLOC: 황궁 | TIME: 성력 10년 1월 30일 (성일) | CAST: 황제\nCAL: 성력 | 월:30x12 | 요일:성일,월일,화일,수일,목일 | 기준:10-1-1=0\n-->');
    assert.equal(calPkt.cal, '성력 | 월:30x12 | 요일:성일,월일,화일,수일,목일 | 기준:10-1-1=0');
    const infRecs = [
      { rawA: '', packet: { time: '제국력 412년 3월 30일' } },
      { rawA: '', packet: { time: '다음날' } }
    ];
    const infClk = internals.computeStoryTimeline(infRecs);
    assert.equal(infClk.display, '제국력 412년 4월 1일');

    const hCal = createMockHost({
      id: 'c-cal-mig-1',
      message: [
        { chatId: 'cu1', role: 'user', data: '즉위식.' },
        { chatId: 'ca1', role: 'char', data: '황궁.\n<!-- ARAYA_PKT\nS: 성력 10년\nLOC: 황궁 | TIME: 성력 10년 1월 30일 (화일) | CAST: 황제\nCAL: 성력 | 월:30x12 | 요일:성일,월일,화일,수일,목일 | 기준:10-1-1=0\n-->' }
      ]
    });
    const rtMig = createPluginRuntime(hCal.api);
    await rtMig.start();
    const scM1 = await rtMig.resolveCurrentChatScope(true);
    const stM1 = await rtMig.loadChatStore(scM1.chatKey);
    await rtMig.syncLiveChat(stM1, hCal.state.character.chats[0]);
    const bkCal = await rtMig.exportChatBackup({ includeVectors: false });
    assert.ok(bkCal.storyClockSeed?.calendar && bkCal.storyClockSeed?.wdAnchor);

    hCal.state.character.chats.push({
      id: 'c-cal-mig-2',
      message: [
        { chatId: 'cu2', role: 'user', data: '다음날.' },
        { chatId: 'ca2', role: 'char', data: '새달.\n<!-- ARAYA_PKT\nS: 2월 1일\nLOC: 황궁 | TIME: 다음날 | CAST: 황제\n-->' }
      ]
    });
    hCal.state.chatIdx = 1;
    await rtMig.importChatBackup(bkCal, 'migrate');
    const scM2 = await rtMig.resolveCurrentChatScope(true);
    const stM2 = await rtMig.loadChatStore(scM2.chatKey);
    await rtMig.syncLiveChat(stM2, hCal.state.character.chats[1]);
    assert.equal(stM2.manifest.storyClock.display, '성력 10년 2월 1일');
    assert.equal(stM2.manifest.storyClock.weekday, '수일');
    await rtMig.unload();
  });

  // 42. Native cast-aware recall isolation, role-placeholder unification & emergent NPC character isolation
  await test('Native cast-aware recall isolation, role-placeholder unification, and emergent NPC character isolation', async () => {
    const sysLore = {
      role: 'system',
      content: '[CHARACTER LORE — 한봄이]\n[Character Description]\n한봄이 profile\n- Name: 한봄이 (Han Bom-i)\n- Speech: 거친 반말과 욕설'
    };
    const sysPersona = {
      role: 'system',
      content: '[USER PERSONA — 푸딩]\n20대 대학생 남성 주인공.'
    };
    const turns = [
      [
        '창고에서 애무했다.',
        '봄이는 목덜미까지 붉어지며 신음을 삼켰다. 문가의 어린 남자가 시선을 피했다.\n<!-- ARAYA_PKT\nS: 창고에서 봄이를 애무했고 문가의 어린 남자가 지켜봄.\nLOC: 반지하 창고 | TIME: 3일차 22:00 | CAST: 푸딩, 봄이, 어린 남자\nE: 봄이.반응 | 목덜미까지 붉어짐\nN: 창고 애무 | 푸딩이 봄이의 몸을 애무하며 키스함\n-->'
      ],
      [
        '꿈속에서 키스했다.',
        '꿈속의 방에서 그녀는 푸딩의 목을 끌어안고 깊게 키스하며 몸을 섞었다.\n<!-- ARAYA_PKT\nS: 봄이가 꿈속 방에서 푸딩과 키스하고 성교함.\nLOC: 창고 방 (봄이의 꿈속) | TIME: 4일차 03:00 | CAST: 푸딩, 봄이\nW: 꿈속 방 | 두 사람만의 밀실 공간\nN: 꿈속 키스 | 푸딩과 봄이가 깊게 키스하며 정사를 나눔\nP: 꿈속 정사 | 꿈속에서 서로를 탐함\n-->'
      ],
      [
        '잠에서 깼다.',
        '봄이가 창고 바닥에서 눈을 떴다.\n<!-- ARAYA_PKT\nS: 봄이가 꿈에서 깨어남.\nLOC: 반지하 창고 | TIME: 4일차 07:00 | CAST: 봄이\nRESOLVED: 꿈속 정사\n-->'
      ],
      [
        '카페 화장실 확인.',
        '푸딩과 봄이가 24시 카페 화장실에 잠시 들러 세면대 거울을 확인했다.\n<!-- ARAYA_PKT\nS: 24시 카페 화장실에 들름.\nLOC: 24시 무인·야간 카페 화장실 | TIME: 5일차 14:00 | CAST: 푸딩, 봄이\nW: 카페 화장실 | 좁은 세면대와 내부 잠금장치가 있는 단칸 화장실\nE: 봄이.상태 | 발목이 살짝 삐끗함\n-->'
      ],
      [
        '역 앞에서 저녁 약속을 잡고 헤어졌다.',
        '봄이는 저녁 여섯 시 이후에 다시 만나자며 손을 흔들고 골목으로 사라졌다.\n<!-- ARAYA_PKT\nS: 저녁 6시 이후 재회하기로 약속하고 봄이가 떠남.\nLOC: 역 앞 | TIME: 5일차 16:30 | CAST: 푸딩, 봄이\nE: 푸딩.봄이와의 재회 약속 | 오늘 저녁 6시 이후 다시 만나기로 함\nP: 저녁 6시 봄이 재회 | 오늘 저녁 6시 이후 봄이와 다시 만나기로 함\n-->'
      ],
      [
        '24시 카페 여자 점원을 데리고 화장실로 들어왔다.',
        '"손님, 잠깐만요… 저 교대까지 이십 분도 안 남았어요." 명찰에 적힌 이름, 서연이 조심스레 뒷걸음질쳤다.\n<!-- ARAYA_PKT\nS: 남자 손님(그)이 카페 알바생 서연을 데리고 화장실로 들어옴.\nLOC: 24시 카페 화장실 | TIME: 5일차 17:10 | CAST: 남자 손님(그), 서연\nE: 남자 손님(그).상태 | 서연과 단칸 화장실 안에 들어옴\nE: 서연.태도 | 정중한 존댓말을 쓰는 카페 알바생, 당황하며 교대 시간을 걱정함\n-->'
      ]
    ];
    const chatMsgs = turns.flatMap(([u, a], idx) => [
      { chatId: `iso_u${idx + 1}`, role: 'user', data: u },
      { chatId: `iso_a${idx + 1}`, role: 'char', data: a }
    ]);
    const host = createMockHost({ id: 'c-native-cast-iso', message: chatMsgs });
    host.state.character.name = '한봄이';
    const rt = createPluginRuntime(host.api);
    await rt.start();
    await rt.saveCfg({ excludeRecentTurns: 1, contextTurns: 4, totalBudgetChars: 4500, maxItemsPerAxis: 4 });
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, host.state.character.chats[0], sc.label, rt.state.cfg, sc);

    // Verify L0 packet prompt receives [KNOWN NAMES] grounding
    const l0Msgs = internals.buildLlmPacketMessages(
      { turnIdx: 6, cleanU: '키스했다.', cleanA: '서연이 숨을 삼켰다.' },
      turns[5][1],
      rt.state.cfg,
      [],
      { charName: '한봄이', personaName: '푸딩' }
    );
    assert.match(l0Msgs[1].content, /\[KNOWN NAMES[^\]]*\]\s*Protagonist\/User: 푸딩 \| Main Character: 한봄이/);

    // 1) Off-scene 한봄이 + on-scene 서연 + "키스했다."
    const reqMsgs = [
      sysLore,
      sysPersona,
      ...chatMsgs.slice(-4).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'iso_u7', role: 'user', content: '키스했다.' }
    ];
    const resolved = rt.resolveUserInputAndContext(reqMsgs, host.state.character.chats[0], null, rt.state.cfg);
    const recall = await rt.buildRecallContext(st, reqMsgs, rt.state.cfg, resolved, null);

    assert.doesNotMatch(recall.block, /창고 애무|몸을 애무하며|꿈속 키스|정사를 나눔|어린 남자/, 'Off-scene explicit 봄이 turns (T1/T2) must not leak into 서연 kiss scene');
    assert.doesNotMatch(recall.block, /꿈속 방/, 'Dream W-axis item from off-scene 봄이 turn must be filtered out');
    assert.match(recall.block, /좁은 세면대와 내부 잠금장치가 있는 단칸 화장실/, 'Same-location cafe restroom W-axis spatial fact must survive');
    assert.match(recall.block, /CAST: 푸딩\(현장 호칭: 남자 손님\), 서연/, '[ACTIVE SCENE] must unify 남자 손님(그) with 푸딩');
    assert.match(recall.block, /- 푸딩 \(현장 호칭: 남자 손님\):/, '[ACTIVE CAST] must merge 남자 손님(그) and 푸딩 into a single protagonist entry');
    assert.doesNotMatch(recall.block, /\n- 남자\s*손님/, '[ACTIVE CAST] must not emit a duplicate 남자손님 bullet');
    assert.match(recall.dynamicBlock, /\[CHARACTER ISOLATION\][\s\S]*오프씬 격리: 메인 캐릭터\(한봄이\)는 현재 현장에 부재함/, 'Live memory block must emit native [CHARACTER ISOLATION]');
    if (recall.block.includes('저녁 6시 봄이 재회')) {
      assert.match(recall.block, /\[OPEN HOOKS — 오프씬\(한봄이\) 관련 기존 훅 · 현장의 서연과 무관\]/, 'Off-scene P-hooks must be explicitly scoped away from 서연');
    }

    // 2) Re-engaging 봄이 explicitly in user input restores 봄이 recall immediately
    const reqBomi = [
      sysLore,
      sysPersona,
      ...chatMsgs.slice(-4).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'iso_u7b', role: 'user', content: '화장실을 나와 봄이에게 전화를 걸어 발목 상태를 물었다.' }
    ];
    const resBomi = rt.resolveUserInputAndContext(reqBomi, host.state.character.chats[0], null, rt.state.cfg);
    const recBomi = await rt.buildRecallContext(st, reqBomi, rt.state.cfg, resBomi, null);
    assert.match(recBomi.block, /발목이 살짝 삐끗함/, 'Explicitly mentioning 봄이 must immediately restore 봄이 recall');
    assert.doesNotMatch(recBomi.block, /오프씬 격리/, 'Off-scene lock must not fire when user brings 봄이 back into focus');

    // 3) Co-present 한봄이 + 서연 emits multi-cast separation while keeping 봄이 recall
    const coMsgs = [
      ...chatMsgs,
      { chatId: 'iso_u7c', role: 'user', data: '카페 홀로 나오자 봄이가 들어왔다.' },
      { chatId: 'iso_a7c', role: 'char', data: '봄이와 서연이 카운터 앞에서 마주쳤다.\n<!-- ARAYA_PKT\nS: 카페 홀에서 봄이와 서연이 마주침.\nLOC: 24시 카페 홀 | TIME: 5일차 17:25 | CAST: 푸딩, 한봄이, 서연\nE: 서연.상태 | 카운터 정리 중\n-->' }
    ];
    host.state.character.chats[0].message = coMsgs;
    await rt.syncLiveChat(st, host.state.character.chats[0], sc.label, rt.state.cfg, sc);
    const reqCo = [
      sysLore,
      sysPersona,
      ...coMsgs.slice(-4).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'iso_u8', role: 'user', content: '둘을 번갈아 보며 인사했다.' }
    ];
    const resCo = rt.resolveUserInputAndContext(reqCo, host.state.character.chats[0], null, rt.state.cfg);
    const recCo = await rt.buildRecallContext(st, reqCo, rt.state.cfg, resCo, null);
    assert.match(recCo.dynamicBlock, /\[CHARACTER ISOLATION\][\s\S]*다중 인물 분리: 현장의 서연은\(는\) 한봄이 카드 설정 밖의 독립 인물임/, 'Co-present unlisted NPC must trigger multi-cast separation cue');

    // 4) Turn-1 brand-new role NPC cue before NPC has a name in packets
    host.state.character.chats[0].message = chatMsgs.slice(0, 10); // Up to T5 (역 앞, 봄이)
    await rt.syncLiveChat(st, host.state.character.chats[0], sc.label, rt.state.cfg, sc);
    const reqNewNpc = [
      sysLore,
      sysPersona,
      ...chatMsgs.slice(6, 10).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'iso_u6_first', role: 'user', content: '여자 점원을 데리고 화장실로 들어왔다.' }
    ];
    const resNewNpc = rt.resolveUserInputAndContext(reqNewNpc, host.state.character.chats[0], null, rt.state.cfg);
    const recNewNpc = await rt.buildRecallContext(st, reqNewNpc, rt.state.cfg, resNewNpc, null);
    assert.match(recNewNpc.dynamicBlock, /\[CHARACTER ISOLATION\][\s\S]*신규 인물 분리/, 'Turn-1 role NPC input without 봄이 must emit 신규 인물 분리 cue');

    await rt.unload();
  });

  // 43. Subtitle card names ("세령, 휴학 중", "혜연 - 대학원생") unify with base/declared names without false-positive [CHARACTER ISOLATION]
  await test('Subtitle card names unify with declared/base names without false-positive CHARACTER ISOLATION', async () => {
    const sysLore = {
      role: 'system',
      content: '[CHARACTER LORE — 세령, 휴학 중]\n[Character Description]\n이름 Name: 유세령 (Seryeong Yoo)\n나이 Age: 20세'
    };
    const sysPersona = {
      role: 'system',
      content: '[USER PERSONA — 푸딩]\n남성 주인공.'
    };
    const ids = internals.extractPromptIdentities([sysLore, sysPersona], '세령, 휴학 중', '푸딩');
    assert.equal(ids.charName, '세령, 휴학 중');
    assert.equal(ids.charBaseName, '세령');
    assert.equal(ids.charBilingual, '유세령 (Seryeong Yoo)');

    const turnMsgs = [
      { chatId: 'sub_u1', role: 'user', data: '"마트에 가려고요. 세령 씨도 마트 좋아했죠?"' },
      { chatId: 'sub_a1', role: 'char', data: '세령이 검은 코트를 입고 나왔다.\n<!-- ARAYA_PKT\nS: 세령과 푸딩이 마트로 걸어가며 대화함.\nLOC: 공덕동 큰길 | TIME: 14일차 20:57 | CAST: 세령, 푸딩\nE: 세령.외모 | 검은 코트, 옅은 아이라인\n-->' }
    ];
    const host1 = createMockHost({ id: 'c-subtitle-seryeong', message: turnMsgs });
    host1.state.character.name = '세령, 휴학 중';
    const rt1 = createPluginRuntime(host1.api);
    await rt1.start();
    await rt1.saveCfg({ excludeRecentTurns: 0, contextTurns: 4, totalBudgetChars: 4500, maxItemsPerAxis: 4 });
    const sc1 = await rt1.resolveCurrentChatScope(true);
    const st1 = await rt1.loadChatStore(sc1.chatKey);
    await rt1.syncLiveChat(st1, host1.state.character.chats[0], sc1.label, rt1.state.cfg, sc1);

    const reqPresent = [
      sysLore,
      sysPersona,
      ...turnMsgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'sub_u2', role: 'user', content: '"저는 세령 씨가 골라주는 과자요."' }
    ];
    const resPresent = rt1.resolveUserInputAndContext(reqPresent, host1.state.character.chats[0], null, rt1.state.cfg);
    const recPresent = await rt1.buildRecallContext(st1, reqPresent, rt1.state.cfg, resPresent, null);
    assert.doesNotMatch(recPresent.dynamicBlock, /\[CHARACTER ISOLATION\]/, 'On-scene 세령 must NOT trigger [CHARACTER ISOLATION] for "세령, 휴학 중"');

    // Genuine off-scene case with same subtitle card displays clean name ("유세령"), not raw "세령, 휴학 중"
    const offMsgs = [
      ...turnMsgs,
      { chatId: 'sub_u3', role: 'user', data: '혼자 옆 편의점에 들렀다.' },
      { chatId: 'sub_a3', role: 'char', data: '점원 서연이 인사를 건넸다.\n<!-- ARAYA_PKT\nS: 푸딩이 편의점에서 서연을 만남.\nLOC: 편의점 | TIME: 14일차 21:15 | CAST: 푸딩, 서연\nE: 서연.태도 | 정중한 존댓말\n-->' }
    ];
    host1.state.character.chats[0].message = offMsgs;
    await rt1.syncLiveChat(st1, host1.state.character.chats[0], sc1.label, rt1.state.cfg, sc1);
    const reqOff = [
      sysLore,
      sysPersona,
      ...offMsgs.slice(-2).map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'sub_u4', role: 'user', content: '계산대로 걸어갔다.' }
    ];
    const resOff = rt1.resolveUserInputAndContext(reqOff, host1.state.character.chats[0], null, rt1.state.cfg);
    const recOff = await rt1.buildRecallContext(st1, reqOff, rt1.state.cfg, resOff, null);
    assert.match(recOff.dynamicBlock, /\[CHARACTER ISOLATION\][\s\S]*오프씬 격리: 메인 캐릭터\(유세령\)는 현재 현장에 부재함/, 'True off-scene case must use clean display name 유세령');
    await rt1.unload();

    // Dash subtitle card without declared Name field ("혜연 - 대학원생")
    const dashLore = { role: 'system', content: '[CHARACTER LORE — 혜연 - 대학원생]\n서울 거주.' };
    const dashMsgs = [
      { chatId: 'd_u1', role: 'user', data: '안녕?' },
      { chatId: 'd_a1', role: 'char', data: '혜연이 웃었다.\n<!-- ARAYA_PKT\nS: 혜연과 인사함.\nLOC: 카페 | TIME: 1일차 14:00 | CAST: 혜연, 푸딩\n-->' }
    ];
    const host2 = createMockHost({ id: 'c-subtitle-hyeyeon', message: dashMsgs });
    host2.state.character.name = '혜연 - 대학원생';
    const rt2 = createPluginRuntime(host2.api);
    await rt2.start();
    const sc2 = await rt2.resolveCurrentChatScope(true);
    const st2 = await rt2.loadChatStore(sc2.chatKey);
    await rt2.syncLiveChat(st2, host2.state.character.chats[0], sc2.label, rt2.state.cfg, sc2);
    const reqDash = [
      dashLore,
      sysPersona,
      ...dashMsgs.map(m => ({ role: m.role === 'char' ? 'assistant' : 'user', content: m.data, memo: m.chatId })),
      { memo: 'd_u2', role: 'user', content: '커피 마실래?' }
    ];
    const resDash = rt2.resolveUserInputAndContext(reqDash, host2.state.character.chats[0], null, rt2.state.cfg);
    const recDash = await rt2.buildRecallContext(st2, reqDash, rt2.state.cfg, resDash, null);
    assert.doesNotMatch(recDash.dynamicBlock, /\[CHARACTER ISOLATION\]/, 'On-scene 혜연 must NOT trigger [CHARACTER ISOLATION] for "혜연 - 대학원생"');
    await rt2.unload();
  });

  // 44. Post-correction ('후보정') settings UI section, per-chat toggles & sanitization passes
  await test('Post-correction settings section and toggles control pruning, entity isolation, footer reconciliation & memory sanitization', async () => {
    const hUi = createMockHost({
      id: 'c-post-ui',
      message: [
        { chatId: 'pu1', role: 'user', data: '카페에서 기다린다.' },
        { chatId: 'pa1', role: 'char', data: '서연이 인사했다.\n<!-- ARAYA_PKT\nS: 남자 손님과 서연이 대화함\nLOC: 카페 | TIME: 5일차 17:10 | CAST: 남자 손님, 서연\nP: 답장 | 전송 후 답을 기다리는 중\n-->' },
        { chatId: 'pu2', role: 'user', data: '다음 날 역 앞.' },
        { chatId: 'pa2', role: 'char', data: '서연이 손을 흔들었다.\n<!-- ARAYA_PKT\nS: 다음 날 인사\nLOC: 역 앞 | TIME: 6일차 09:00 | CAST: 서연\n-->' },
        { chatId: 'pu3', role: 'user', data: '빵을 샀다.' },
        { chatId: 'pa3', role: 'char', data: '빵을 건넸다.\n<!-- ARAYA_PKT\nS: 빵을 삼\nLOC: 빵집 | TIME: 6일차 10:00 | CAST: 푸딩, 서연\n-->' },
        { chatId: 'pu4', role: 'user', data: '공원에 갔다.' },
        { chatId: 'pa4', role: 'char', data: '산책했다.\n<!-- ARAYA_PKT\nS: 공원 산책\nLOC: 공원 | TIME: 6일차 11:00 | CAST: 푸딩\n-->' }
      ]
    });
    hUi.state.character.name = '한봄이';
    const doc = createMockDoc();
    const rt = createPluginRuntime(hUi.api, doc);
    await rt.start();
    const sc = await rt.resolveCurrentChatScope(true);
    const st = await rt.loadChatStore(sc.chatKey);
    await rt.syncLiveChat(st, hUi.state.character.chats[0], sc.label, rt.state.cfg, sc);

    // 1) UI renders '후보정' section with all 5 toggles & unique DOM ids
    await rt.openUI();
    rt.state.ui.activeTab = 'settings';
    await rt.renderUiBody();
    const bodyHtml = doc.getElementById('araya-root').querySelector('.ll-body').innerHTML;
    assert.match(bodyHtml, /<summary[^>]*data-sec="post"[^>]*>후보정<\/summary>/);
    for (const id of [
      'cfg-postPruneStaleHooks',
      'cfg-postIsolateSceneEntities',
      'cfg-postReconcileFooter',
      'cfg-cleanContextPackets',
      'cfg-cleanLegacyHayakuPackets'
    ]) {
      const m = bodyHtml.match(new RegExp(`id="${id}"`, 'g')) || [];
      assert.equal(m.length, 1, `Expected exactly one DOM element with id=${id}`);
    }
    await rt.closeUI();

    // 2) postPruneStaleHooks: true prunes transient waiting hook, false keeps it
    await rt.saveChatCfg(sc.chatKey, { excludeRecentTurns: 0, postPruneStaleHooks: true });
    let eff = await rt.getEffectiveCfg(sc.chatKey);
    const qMsgs = [
      { role: 'system', content: '[CHARACTER LORE — 한봄이]\n한봄이.' },
      { role: 'system', content: '[USER PERSONA — 푸딩]\n주인공.' },
      { role: 'user', content: '전송 후 답을 기다리는 중 기억나?' }
    ];
    const rPruned = await rt.buildRecallContext(st, qMsgs, eff, { contextQuery: '전송 후 답을 기다리는 중' }, null);
    assert.doesNotMatch(rPruned.block, /전송 후 답을 기다리는 중/);

    await rt.saveChatCfg(sc.chatKey, { postPruneStaleHooks: false });
    eff = await rt.getEffectiveCfg(sc.chatKey);
    const rKept = await rt.buildRecallContext(st, qMsgs, eff, { contextQuery: '전송 후 답을 기다리는 중' }, null);
    assert.match(rKept.block, /전송 후 답을 기다리는 중/);

    // 3) postIsolateSceneEntities: false suppresses [CHARACTER ISOLATION], off-scene filtering & roleMap;
    //    true enables JA output, HUD on-scene fallback for roleMap, and standalone 호칭 연속성
    const hIso = createMockHost({
      id: 'c-post-iso-cfg',
      message: [
        { chatId: 'iu1', role: 'user', data: '방에서 대화.' },
        { chatId: 'ia1', role: 'char', data: '봄이가 웃었다.\n<!-- ARAYA_PKT\nS: 방에서 봄이와 깊은 대화\nLOC: 방 | TIME: 1일차 12:00 | CAST: 푸딩, 한봄이\nN: 방 대화 | 한봄이와 비밀 대화\n-->' },
        { chatId: 'iu2', role: 'user', data: '카페 알바 서연을 만났다.' },
        { chatId: 'ia2', role: 'char', data: '서연이 주문받았다.\n<!-- ARAYA_PKT\nS: 서연이 손님 주문을 받음\nLOC: 카페 | TIME: 1일차 14:00 | CAST: 남자 손님, 서연\n-->' }
      ]
    });
    hIso.state.character.name = '한봄이';
    const rtIso = createPluginRuntime(hIso.api);
    await rtIso.start();
    const scIso = await rtIso.resolveCurrentChatScope(true);
    const stIso = await rtIso.loadChatStore(scIso.chatKey);
    await rtIso.syncLiveChat(stIso, hIso.state.character.chats[0], scIso.label, rtIso.state.cfg, scIso);

    await rtIso.saveCfg({ excludeRecentTurns: 0, postIsolateSceneEntities: false });
    const reqIso = [
      { role: 'system', content: '[CHARACTER LORE — 한봄이]\n한봄이.' },
      { role: 'system', content: '[USER PERSONA — 푸딩]\n주인공.' },
      { role: 'assistant', content: '대화\n<statusdata>\n• 현장: 푸딩, 서연\n</statusdata>' },
      { role: 'user', content: '비밀 대화와 주문' }
    ];
    const recIsoOff = await rtIso.buildRecallContext(stIso, reqIso, rtIso.state.cfg, { contextQuery: '비밀 대화 주문' }, null);
    assert.doesNotMatch(recIsoOff.dynamicBlock, /\[CHARACTER ISOLATION\]/);
    assert.doesNotMatch(recIsoOff.block, /푸딩\(현장 호칭:/);

    await rtIso.saveCfg({ postIsolateSceneEntities: true });
    const reqIsoJa = [
      { role: 'system', content: 'Write strictly in natural, idiomatic Japanese.\n[CHARACTER LORE — 한봄이]\n한봄이.' },
      { role: 'system', content: '[USER PERSONA — 푸딩]\n주인공.' },
      { role: 'assistant', content: '会話\n<statusdata>\n• 現場: 푸딩, 서연\n</statusdata>' },
      { role: 'user', content: '注文する。' }
    ];
    const recIsoJa = await rtIso.buildRecallContext(stIso, reqIsoJa, rtIso.state.cfg, { contextQuery: '注文' }, null);
    assert.match(recIsoJa.dynamicBlock, /\[CHARACTER ISOLATION\][\s\S]*オフシーン隔離/);
    assert.match(recIsoJa.dynamicBlock, /現場の「남자 손님」は푸딩と同一人物/);

    // Standalone 호칭 연속성 when roleMap is active alongside primary character
    const hAliasOnly = createMockHost({
      id: 'c-post-alias-only',
      message: [
        { chatId: 'au1', role: 'user', data: '인사했다.' },
        { chatId: 'aa1', role: 'char', data: '봄이가 쳐다봤다.\n<!-- ARAYA_PKT\nS: 봄이가 남자 손님(그)을 맞음\nLOC: 서점 | TIME: 1일차 15:00 | CAST: 한봄이, 남자 손님(그)\n-->' }
      ]
    });
    hAliasOnly.state.character.name = '한봄이';
    const rtAlias = createPluginRuntime(hAliasOnly.api);
    await rtAlias.start();
    await rtAlias.saveCfg({ excludeRecentTurns: 0 });
    const scAlias = await rtAlias.resolveCurrentChatScope(true);
    const stAlias = await rtAlias.loadChatStore(scAlias.chatKey);
    await rtAlias.syncLiveChat(stAlias, hAliasOnly.state.character.chats[0], scAlias.label, rtAlias.state.cfg, scAlias);
    const recAlias = await rtAlias.buildRecallContext(stAlias, [
      { role: 'system', content: '[CHARACTER LORE — 한봄이]\n한봄이.' },
      { role: 'system', content: '[USER PERSONA — 푸딩]\n주인공.' },
      { role: 'user', content: '책 추천해줘.' }
    ], rtAlias.state.cfg, { contextQuery: '책 추천' }, null);
    assert.match(recAlias.dynamicBlock, /호칭 연속성: 현장의 '남자 손님'은\(는\) 푸딩 동일 인물임/);
    await rtAlias.unload();

    // 4) reconcileFooterContractMessages respects postReconcileFooter ON vs OFF and leaves cache_control intact
    const conflictMsgs = [
      { role: 'system', content: '[LEAVE FINAL EXECUTION CHECK]\nSTEP 3 — CHARACTER-CARD STATUS LINE & LEAVE HUD <statusdata>' },
      { role: 'system', content: 'HAYAKU: Append <!-- HAYAKU_STATE_PACKET_START --> IMMEDIATELY BEFORE </statusdata>. FINAL CONTENT MUST END WITH: </statusdata>' },
      { role: 'system', cache_control: { type: 'ephemeral' }, content: 'HAYAKU cached IMMEDIATELY BEFORE </statusdata>. FINAL CONTENT MUST END WITH: </statusdata>' }
    ];
    const recOff = internals.reconcileFooterContractMessages(conflictMsgs, { postReconcileFooter: false });
    assert.equal(recOff[1].content, conflictMsgs[1].content);
    const recOn = internals.reconcileFooterContractMessages(conflictMsgs, { postReconcileFooter: true });
    assert.match(recOn[1].content, /AFTER <\/statusdata> and any character-card status line/);
    assert.equal(recOn[2].content, conflictMsgs[2].content, 'cache_control system message must stay untouched');

    // 5) postSanitizeMemoryMessages prunes stale [P] & repairs false subtitle isolation on live block only
    const extMsgs = [
      { role: 'system', content: '[CHARACTER LORE — 세령, 휴학 중]\n이름 Name: 유세령 (Seryeong Yoo)' },
      { role: 'system', content: '<ARAYA_MEMORY role="archive">\n[AXIS SUMMARY]\n[P]\n- [T1] 전송 후 답을 기다리는 중\n</ARAYA_MEMORY>' },
      { role: 'system', cache_control: { type: 'ephemeral' }, content: '<ARAYA_MEMORY role="live">\n[AXIS SUMMARY]\n[P]\n- [T1] 전송 후 답을 기다리는 중\n</ARAYA_MEMORY>' },
      {
        role: 'system',
        content: [
          '<ARAYA_MEMORY role="live">',
          '[AXIS SUMMARY]',
          '[P]',
          '- [T1 · 1일차] 답장 | 전송 후 답을 기다리는 중',
          '- [T1 · 1일차] 약속 | 다음 주 금요일까지 우산 돌려주기 약속',
          '',
          '[ACTIVE SCENE]',
          'NOW: T6 · 2일차 | LOC: 마트 | CAST: 세령, 푸딩, 서연',
          '',
          '[CHARACTER ISOLATION]',
          '- 오프씬 격리: 메인 캐릭터(세령, 휴학 중)는 현재 현장에 부재함. 현장 인물(세령, 서연)은 세령, 휴학 중와 완전히 별개인 독립 인격체임. 현장의 \'남자 손님\'은(는) 푸딩 동일 인물임.',
          '</ARAYA_MEMORY>'
        ].join('\n')
      },
      { role: 'user', content: '과자 고르자.' }
    ];
    const sanitizedExt = internals.postSanitizeMemoryMessages(extMsgs, { postPruneStaleHooks: true, postIsolateSceneEntities: true });
    assert.equal(sanitizedExt[1].content, extMsgs[1].content, 'Archive ARAYA_MEMORY must remain untouched');
    assert.equal(sanitizedExt[2].content, extMsgs[2].content, 'Cached live ARAYA_MEMORY must remain untouched');
    assert.doesNotMatch(sanitizedExt[3].content, /전송 후 답을 기다리는 중/);
    assert.match(sanitizedExt[3].content, /우산 돌려주기 약속/);
    assert.doesNotMatch(sanitizedExt[3].content, /오프씬 격리/);
    assert.match(sanitizedExt[3].content, /다중 인물 분리: 현장의 서연은\(는\) 세령 카드 설정 밖의 독립 인물임/);
    assert.match(sanitizedExt[3].content, /호칭 연속성: 현장의 '남자 손님'은\(는\) 푸딩 동일 인물임/);

    await rtIso.unload();
    await rt.unload();
  });

  // 45. Startup permission request executes immediately on plugin registration (start) without waiting for Settings UI
  await test('Startup requests db and localPluginStorage permissions immediately on plugin registration', async () => {
    // 1) When host exposes requestPluginPermission('db'), call it instead of extra getDatabase, and pre-warm getLocalPluginStorage
    const hPerm = createMockHost({ id: 'c-perm-req' });
    const reqPerms = [];
    let dbCalls = 0, localCalls = 0;
    const origGetLocal = hPerm.api.getLocalPluginStorage;
    hPerm.api.requestPluginPermission = async perm => { reqPerms.push(perm); return true; };
    hPerm.api.getDatabase = async keys => { dbCalls += 1; return hPerm.state.db; };
    hPerm.api.getLocalPluginStorage = async () => { localCalls += 1; return origGetLocal(); };
    const rtPerm = createPluginRuntime(hPerm.api);
    await rtPerm.start();
    assert.deepEqual(reqPerms, ['db']);
    assert.equal(dbCalls, 0);
    assert.equal(localCalls, 1);
    await rtPerm.unload();

    // 2) Fallback when requestPluginPermission is unavailable: trigger getDatabase(['enabledModules']) & getLocalPluginStorage immediately on start()
    const hFb = createMockHost({ id: 'c-perm-fb' });
    const fbKeys = [];
    let fbLocal = 0;
    const origFbLocal = hFb.api.getLocalPluginStorage;
    hFb.api.getDatabase = async keys => { fbKeys.push(keys); return hFb.state.db; };
    hFb.api.getLocalPluginStorage = async () => { fbLocal += 1; return origFbLocal(); };
    const rtFb = createPluginRuntime(hFb.api);
    await rtFb.start();
    assert.deepEqual(fbKeys, [['enabledModules']]);
    assert.equal(fbLocal, 1);
    await rtFb.unload();

    // 3) Denied/rejected permissions must fail open without breaking hook/UI registration
    const hDeny = createMockHost({ id: 'c-perm-deny' });
    hDeny.api.getDatabase = async () => { throw new Error('Permission denied'); };
    hDeny.api.getLocalPluginStorage = async () => { throw new Error('Local storage denied'); };
    const rtDeny = createPluginRuntime(hDeny.api);
    await rtDeny.start();
    assert.equal(hDeny.hooks.beforeRequest.length, 1);
    assert.equal(hDeny.hooks.settings.size, 1);
    assert.equal(hDeny.hooks.buttons.size, 1);
    await rtDeny.unload();
  });

  console.log(`ARAYA tests: ${results.length}/${results.length} PASS`);
  for (const r of results) console.log(`  - PASS: ${r}`);
}

runTests().catch(err => {
  console.error('ARAYA tests: FAIL\n', err);
  process.exitCode = 1;
});
