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
  await test('header directives & lightweight size (<= 145 KB)', async () => {
    const src = fs.readFileSync(pluginPath, 'utf8');
    const bytes = Buffer.byteLength(src, 'utf8');
    assert.ok(bytes <= 145 * 1024, `Plugin size ${bytes} bytes exceeds 145 KB`);
    const head = src.slice(0, 500);
    assert.match(head, /^\/\/@name\s+araya/m);
    assert.match(head, /^\/\/@api\s+3\.0/m);
    assert.match(head, /^\/\/@version\s+0\.3\.0/m);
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

    const modelOut = await host.hooks.beforeRequest[0](sampleMsgs, 'model');
    assert.equal(rt.state.stats.handledModelRequests, 1);
    assert.match(modelOut[0].content, /ARAYA_MEMORY/);
    assert.match(modelOut[0].content, /ARAYA_PACKET_GUIDE/);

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

    // chatOutput with { char, chat } executes with zero additional getChat/getChar calls
    const beforeCalls = host.state.getCharCalls + host.state.getChatCalls;
    chat.message.push({ role: 'user', data: '2번째 질문' }, { role: 'char', data: '2번째 답변' });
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
    await rt.saveCfg({ excludeRecentTurns: 0 });

    const out = await host.hooks.beforeRequest[0]([
      { role: 'system', content: 'SYSTEM START\n[ARAYA.memory]\nSYSTEM END' },
      { role: 'user', content: '보물 찾아가자' }
    ], 'model');

    assert.match(out[0].content, /SYSTEM START\n<ARAYA_MEMORY>[\s\S]*<\/ARAYA_MEMORY>\nSYSTEM END/);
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
    assert.match(html, /주입 \(/);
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
    const memMsg = req.find(m => String(m.content).includes('<ARAYA_MEMORY>'));
    assert.ok(memMsg);
    assert.match(memMsg.content, /벚꽃 나무 아래/);
  });

  // 16. Slim 3-tab UI Viewer smoke test (viewer / regex / settings + XSS escape + no textarea/preview/tools)
  await test('slim 3-tab UI viewer smoke test', async () => {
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
    assert.match(root.innerHTML, /data-tab="regex"/);
    assert.match(root.innerHTML, /data-tab="settings"/);
    assert.doesNotMatch(root.innerHTML, /data-tab="(?:preview|tools)"/);

    const bodyEl = root.querySelector('.ll-body');
    assert.match(bodyEl.innerHTML, /인사 나눔/);
    assert.match(bodyEl.innerHTML, /★고정/);
    assert.match(bodyEl.innerHTML, /<details><summary>리콜·게이트 진단/);
    assert.doesNotMatch(bodyEl.innerHTML, /ll-json-io/);
    assert.doesNotMatch(bodyEl.innerHTML, /<script>alert\(1\)<\/script>/);

    for (const tab of ['regex', 'settings']) {
      rt.state.ui.activeTab = tab;
      await rt.renderUiBody();
      assert.ok(bodyEl.innerHTML.length > 50);
    }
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
      { role: 'system', content: 'PREFIX [ARAYA_PACKET_GUIDE]\nold guide\n[/ARAYA_PACKET_GUIDE]' },
      { role: 'assistant', content: '응답 A\n<!-- ARAYA_PKT\nS: 오래된 인라인 패킷\n-->' },
      { role: 'assistant', content: [{ type: 'text', text: '응답 B\n```xml\n<!-- ARAYA_PKT\nS: 멀티모달 패킷\n-->\n```' }] },
      { role: 'user', content: '현재 질문' }
    ];

    // In inline mode: stale blocks/empty wrapper removed; ONLY fresh ARAYA_MEMORY + ARAYA_PACKET_GUIDE injected
    const outInline = await host.hooks.beforeRequest[0](dirtyOutgoing, 'model');
    assert.ok(rt.state.stats.lastRecall.strippedArtifacts >= 4);
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('낡은 메모리')));
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('old guide')));
    assert.ok(!outInline.some(m => typeof m.content === 'string' && m.content.includes('오래된 인라인 패킷')));
    const multiMsg = outInline.find(m => Array.isArray(m.content));
    assert.equal(multiMsg.content[0].text, '응답 B');
    assert.equal(outInline.filter(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY>')).length, 1);
    assert.equal(outInline.filter(m => typeof m.content === 'string' && m.content.includes('[ARAYA_PACKET_GUIDE]')).length, 1);

    // In llm mode: ZERO ARAYA_PKT / ARAYA_PACKET_GUIDE anywhere in outgoing context
    await rt.saveCfg({ packetMode: 'llm' });
    const outLlm = await host.hooks.beforeRequest[0](dirtyOutgoing, 'model');
    const serialized = JSON.stringify(outLlm);
    assert.doesNotMatch(serialized, /ARAYA_PKT/);
    assert.doesNotMatch(serialized, /ARAYA_PACKET_GUIDE/);
    assert.equal(outLlm.filter(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY>')).length, 1);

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
    const injIdx = outMain.findIndex(m => typeof m.content === 'string' && m.content.includes('<ARAYA_MEMORY>'));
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
    assert.equal(rt.state.cfg.autoFallbackLlm, true);

    await host.hooks.afterRequest[0]('done', 'model');
    await new Promise(r => setTimeout(r, 20));
    const scope = await rt.resolveCurrentChatScope(true);
    let store = await rt.loadChatStore(scope.chatKey);
    const active = rt.getActiveRecords(store);
    assert.equal(active[0].packet.source, 'llm');
    assert.equal(active[0].packet.loc, '다락방');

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

  console.log(`ARAYA tests: ${results.length}/${results.length} PASS`);
  for (const r of results) console.log(`  - PASS: ${r}`);
}

runTests().catch(err => {
  console.error('ARAYA tests: FAIL\n', err);
  process.exitCode = 1;
});
