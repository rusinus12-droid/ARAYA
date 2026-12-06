//@name araya
//@display-name ARAYA v0.4.0
//@api 3.0
//@version 0.4.0
//@update-url https://raw.githubusercontent.com/rusinus12-droid/ARAYA/refs/heads/main/ARAYA.js

// Copyright (c) 2026 rusinus12-droid · LIBRA 라이선스 1.0
// 원작자의 명시적 허가 없는 리버스 엔지니어링 · 분석 · 개조 · 재배포를 금지합니다.
// 전문: https://github.com/rusinus12-droid/LIBRA-License/blob/main/LICENSE-1.0.txt
(function (globalScope) {
'use strict';
// ═══════════════════════════════════════════════════════════════════════
// [01] Constants, Default Config & Core Utilities
// ═══════════════════════════════════════════════════════════════════════
const PLUGIN_NAME = 'ARAYA';
const PLUGIN_VERSION = '0.4.0';
const FLOAT_PILL_ID = 'araya-float-pill';
const CHUNK_SIZE = 25;
const MAX_DORMANT_RECORDS = 200;
const CHAR_TTL_MS = 60000;
const BEFORE_REQ_TIMEOUT_MS = 25000;
const RECALL_EMB_TIMEOUT_MS = 6000;
const DAY_MIN = 1440;
const DEFAULT_YEAR = 2000;
const STORAGE_PREFIX = 'araya:v1:';
const CFG_KEY = `${STORAGE_PREFIX}cfg`;
const CHATS_KEY = `${STORAGE_PREFIX}chats`;
const PH_MEMORY = '[ARAYA.memory]';
const CUT_VAR = 'araya_cut';
const VOYAGE_EMBED_URL = 'https://api.voyageai.com/v1/embeddings';
const VOYAGE_CONTEXT_URL = 'https://api.voyageai.com/v1/contextualizedembeddings';
const UI_PART_BUTTON_ID = 'araya_btn';
const UI_PART_SETTING_ID = 'araya_setting';
const UI_ROOT_ID = 'araya-root';
const AXES = ['E', 'W', 'N', 'P'];
const FENCED_PKT_REGEX = /```(?:[a-z0-9_-]+)?\s*\r?\n?\s*<!--\s*ARAYA_PKT[\s\S]*?(?:-->|$)\s*\r?\n?```/gi;
const PKT_REGEX = /<!--\s*ARAYA_PKT[\s\S]*?(?:-->|$)/gi;
const STALE_MEMORY_REGEX = /<ARAYA_MEMORY(?:\s[^>]*)?>[\s\S]*?<\/ARAYA_MEMORY>/gi;
const STALE_GUIDE_REGEX = /\[ARAYA_PACKET_GUIDE\][\s\S]*?\[\/ARAYA_PACKET_GUIDE\]/gi;
const LEGACY_HAYAKU_FENCED_REGEX = /```(?:[a-z0-9_-]+)?\s*\r?\n?\s*(?:<!--\s*)?HAYAKU_STATE_PACKET_START(?:\s*-->)?[\s\S]*?(?:(?:<!--\s*)?HAYAKU_STATE_PACKET_END(?:\s*-->)?|$)\s*\r?\n?```/gi;
const LEGACY_HAYAKU_PKT_REGEX = /(?:<!--\s*)?HAYAKU_STATE_PACKET_START(?:\s*-->)?[\s\S]*?(?:(?:<!--\s*)?HAYAKU_STATE_PACKET_END(?:\s*-->)?|$)/gi;
const STARTUP_API = globalScope.Risuai || globalScope.risuai || globalScope.RisuAI || globalScope.risuApi || globalScope.risuAPI || null;
const isCommonJs = typeof module !== 'undefined' && Boolean(module.exports);
const DEFAULT_CFG = Object.freeze({
	enabled: true, cleanContextPackets: true, cleanLegacyHayakuPackets: false,
	postPruneStaleHooks: true, postIsolateSceneEntities: true, postReconcileFooter: true,
	packetMode: 'llm', packetLang: 'source',
	llmMode: 'otherAx', llmCustomMode: '', llmStaticModel: '', llmAllowPlugins: false, llmTimeoutMs: 60000,
	totalBudgetChars: 4500, maxItemsPerAxis: 3, contextTurns: 4, excludeRecentTurns: 4, maxExcerptChars: 900,
	filterTags: 'status, img, image, thought, thinking, reasoning, ooc, details', sourceRules: null,
	useCharRegex: true, useModuleRegex: true, storyAnchorDate: '', storyCalendar: '',
	contextCutterEnabled: true, contextCutterMaxTokens: 40000, contextCutterTrimPercent: 30, contextCutterPreserveMessages: 6, contextCutterOnlyMemorized: true, contextCutterCacheTtlSec: 300, splitMemoryInjection: true,
	autoSyncEnabled: true, autoSyncMaxTurns: 3, resumEnabled: true, resumIntervalTurns: 16, resumMaxRecall: 2, resumInputMode: 'packet',
	embeddingEnabled: false, embeddingProvider: 'openai', embeddingUrl: 'https://api.openai.com/v1/embeddings', embeddingKey: '', embeddingModel: 'text-embedding-3-small', embeddingDims: 0, embeddingTimeoutMs: 3000
});
const clampInt = (v, min, max, fallback) => {
	const n = Number(v);
	return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
};
const isArr = Array.isArray;
const asArr = x => isArr(x) ? x : [];
const isFn = f => typeof f === 'function';
const isStr = v => typeof v === 'string';
const str = v => String(v ?? '');
const trim = v => str(v).trim();
const lc = v => str(v).toLowerCase();
const errMsg = e => String(e?.message || e);
const chatMsgsOf = c => asArr(c?.message);
const msgIdOf = (m, i) => m?.chatId ? String(m.chatId) : `__idx_${i}`;
const msgMemo = m => isStr(m?.memo) ? m.memo.trim() : '';
const isMissingRec = r => !r.muted && !r.locked && (r.packet?.source === 'none' || Boolean(r.packet?.partial));
const cmpEpisode = (a, b) => (a.origin === 'inherited' ? 0 : 1) - (b.origin === 'inherited' ? 0 : 1) || (a.startTurnIdx - b.startTurnIdx) || (a.seq - b.seq);
const splitList = (s, re = /[,、]/) => s.split(re).map(x => x.trim()).filter(Boolean);
const sceneMetaLine = (p, t, d = '') => `LOC: ${p.loc || d} | TIME: ${t || d} | CAST: ${(p.cast || []).join(', ') || d}`;
const pushAxisLines = (lines, p, pfx = '', lim = 99) => { for (const ax of AXES) for (const it of (p?.axes?.[ax] || []).slice(0, lim)) lines.push(`${pfx}${ax}: ${formatAxisItem(it)}`); };
const TAG_NAME_RE = /^[a-z][a-z0-9:_-]{0,63}$/i;
const HTML_TAG_RE_SRC = '<!--[\\s\\S]*?(?:-->|$)|<(\\/?)([a-z][a-z0-9:_-]*)(?=[\\s/>])(?:"[^"]*"|\'[^\']*\'|[^\'">])*?>';
class Lru {
	constructor(max = 64) { this.max = max; this.map = new Map(); }
	get(k) {
	if (!this.map.has(k)) return undefined;
	const v = this.map.get(k);
	this.map.delete(k);
	this.map.set(k, v);
	return v;
	}
	set(k, v) {
	this.map.delete(k);
	this.map.set(k, v);
	if (this.map.size > this.max) {
	const first = this.map.keys().next().value;
	if (first !== undefined) this.map.delete(first);
	}
	}
	clear() { this.map.clear(); }
}
const withTimeout = (promise, ms, label = '작업') => {
	let timer = null;
	return Promise.race([
	promise,
	new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} 시간 초과 (${ms}ms)`)), ms); })
	]).finally(() => { if (timer !== null) clearTimeout(timer); });
};
const fnv1a64 = input => {
	let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
	const str = String(input ?? '');
	for (let i = 0; i < str.length; i += 1) {
	const c = str.charCodeAt(i);
	h1 ^= c; h1 = Math.imul(h1, 0x01000193);
	h2 ^= (c + i) & 0xffff; h2 = Math.imul(h2, 0x85ebca6b);
	}
	return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
};
const estimateTokens = text => {
	const s = String(text || '');
	if (!s) return 0;
	let t = 0;
	for (let i = 0; i < s.length; i += 1) {
	const c = s.charCodeAt(i);
	if (c >= 0xac00 && c <= 0xd7af) t += 0.8;
	else if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3040 && c <= 0x30ff)) t += 0.9;
	else t += 0.25;
	}
	return Math.ceil(t);
};
const stripReasoningBlocks = text => String(text ?? '')
	.replace(/<(thoughts?|think|reasoning|analysis)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi, '').trim();
const stripPair = (t, a, b) => String(t ?? '').replace(a, '').replace(b, '').replace(/\n{3,}/g, '\n\n').trim();
const stripPacketComments = text => stripPair(text, FENCED_PKT_REGEX, PKT_REGEX);
const stripLegacyHayakuPackets = text => stripPair(text, LEGACY_HAYAKU_FENCED_REGEX, LEGACY_HAYAKU_PKT_REGEX);
const stripPlaceholders = text => String(text ?? '').split(PH_MEMORY).join('');
const stripArayaContextArtifacts = (text, opts = {}) => {
	const { isSystem = false, stripAraya = true, stripLegacyHayaku = false } = opts;
	let removedCount = 0, out = String(text ?? '');
	const res = [
	...(stripAraya ? [...(!isSystem ? [FENCED_PKT_REGEX, PKT_REGEX] : []), STALE_MEMORY_REGEX, STALE_GUIDE_REGEX] : []),
	...(stripLegacyHayaku && !isSystem ? [LEGACY_HAYAKU_FENCED_REGEX, LEGACY_HAYAKU_PKT_REGEX] : [])
	];
	for (const re of res) out = out.replace(re, () => { removedCount += 1; return ''; });
	return { text: out.replace(/\n{3,}/g, '\n\n').trim(), removedCount };
};
const escRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MEM_QUERY_RE = /^(?:@(?:기억|memory|araya)|\/(?:기억|memory))(?=$|[\s:：-])/i;
const parseMemoryQueryCommand = text => {
	const t = trim(text), m = MEM_QUERY_RE.exec(t);
	if (!m) return null;
	return { raw: t, query: trim(t.slice(m[0].length).replace(/^[:：-]\s*/, '')) || '지금까지 주요 사건, 인물 상태, 미해결 목표를 정리해줘.' };
};
const isOocMessage = text => {
	const t = trim(text);
	if (!t) return false;
	if (MEM_QUERY_RE.test(t) || /^(?:\(ooc\b|\[ooc\b|ooc\s*:)/i.test(t)) return true;
	const stripped = t.replace(/<ooc(?:\s[^>]*)?>[\s\S]*?<\/ooc\s*>/gi, '').trim();
	return !stripped.length && /<ooc/i.test(t);
};
// ═══════════════════════════════════════════════════════════════════════
// [02] Source Tag Projection & Filtering Rules
// ═══════════════════════════════════════════════════════════════════════
const SOURCE_CONTROL_FORMS = {
	'html-comment': { open: '<!--', close: '-->', label: 'HTML 주석', re: /<!--([\s\S]*?)-->/g },
	lbdata: { open: '[LBDATA START]', close: '[LBDATA END]', label: 'LBDATA 제어 블록', re: /\[LBDATA START\]([\s\S]*?)\[LBDATA END\]/gi },
	inlay: { open: '{{inlay::', close: '}}', label: '삽화 호출', re: /\{\{inlay::([^{}\r\n]+)\}\}/gi }
};
const SOURCE_CONTROL_HINTS = { img: '이미지', 'lb-xnai': 'LightBoard 삽화', 'lb-lazy': 'LightBoard 지연 표식', 'lb-stage': 'LightBoard 무대 표식', 'lb-stage-marker': 'LightBoard 무대 표식', thoughts: '생각 블록' };
const defaultSourceRules = () => ({
	version: 1,
	ignoredTags: ['analysis', 'chainofthought', 'details', 'image', 'img', 'lb-lazy', 'lb-stage', 'lb-stage-marker', 'lb-xnai', 'ooc', 'reasoning', 'sot-memo', 'status', 'statusdata', 'think', 'thinking', 'thought', 'thoughts'],
	unwrapTags: [],
	sourceTags: [],
	controls: ['html-comment', 'lbdata']
});
const inferSourceTag = input => {
	const v = trim(input);
	if (TAG_NAME_RE.test(v)) return v.toLowerCase();
	const tag = /^<([a-z][a-z0-9:_-]{0,63})(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/i.exec(v);
	if (tag) {
	const rest = v.slice(tag[0].length);
	if (!rest.trim() || new RegExp(`</${escRegex(tag[1])}\\s*>$`, 'i').test(rest)) return tag[1].toLowerCase();
	}
	throw new Error('태그 이름 또는 짝이 맞는 XML 예시를 입력하세요. 태그가 아닌 표식은 ‘시작·끝 표식’을 켜 주세요.');
};
const normalizeSourceEntries = (input, key) => {
	const items = isStr(input) ? input.split(/\r?\n/) : (input ?? []);
	if (!isArr(items) || items.length > 128) throw new Error('SOURCE_RULES_INVALID: 규칙은 각 최대 128개입니다.');
	const out = [];
	for (const item of items) {
	if (isStr(item)) {
	const name = item.trim().toLowerCase();
	if (!name) continue;
	if (!TAG_NAME_RE.test(name)) throw new Error('SOURCE_IGNORE_TAGS_INVALID: 꺾쇠 없이 태그 이름만 입력하세요.');
	out.push(name);
	continue;
	}
	if (!item || !isStr(item.open) || !isStr(item.close)) throw new Error('SOURCE_DELIMITER_INVALID');
	const { open, close } = item;
	if (!open.trim() || (close !== '' && !close.trim()) || open.length > 256 || close.length > 256 || open === close || (key === 'sourceTags' && !close.trim())) {
	throw new Error('SOURCE_DELIMITER_INVALID: 여는 표식과 서로 다른 닫는 표식을 입력하세요. 단일 표식은 원문 선택에 사용할 수 없습니다.');
	}
	const tag = /^<([a-z][a-z0-9:_-]*)>$/i.exec(open);
	if (tag && close.toLowerCase() === `</${tag[1].toLowerCase()}>`) out.push(tag[1].toLowerCase());
	else out.push({ open, close });
	}
	return [...new Map(out.map(x => [JSON.stringify(x), x])).values()];
};
const normalizeSourceRules = input => {
	if (!input || typeof input !== 'object' || isArr(input) || (input.version != null && input.version !== 1) || (input.controls != null && !isArr(input.controls))) {
	throw new Error('SOURCE_RULES_INVALID');
	}
	const rawIgnored = isStr(input.ignoredTags) ? input.ignoredTags.split(/\r?\n/) : (input.ignoredTags ?? []);
	if (!isArr(rawIgnored)) throw new Error('SOURCE_RULES_INVALID');
	const special = rawIgnored.map(String).map(x => x.trim()).filter(x => x.startsWith('@')).map(x => x.slice(1));
	const res = {
	version: 1,
	ignoredTags: normalizeSourceEntries(rawIgnored.filter(x => !isStr(x) || !x.trim().startsWith('@')), 'ignoredTags'),
	unwrapTags: normalizeSourceEntries(input.unwrapTags ?? [], 'unwrapTags'),
	sourceTags: normalizeSourceEntries(input.sourceTags ?? [], 'sourceTags'),
	controls: [...new Set([...(input.controls ?? []), ...special])].sort()
	};
	if (res.controls.some(x => !SOURCE_CONTROL_FORMS[x])) throw new Error('SOURCE_RULES_CONTROL_INVALID');
	const all = [...res.ignoredTags, ...res.unwrapTags, ...res.sourceTags];
	if (new Set(all.map(x => JSON.stringify(x))).size !== all.length) {
	throw new Error('SOURCE_RULES_CONFLICT: 같은 태그를 여러 규칙에 지정할 수 없습니다.');
	}
	const markers = new Set();
	for (const entry of all) {
	const f = isStr(entry) ? { open: `<${entry}>`, close: `</${entry}>` } : entry;
	for (const mk of [f.open, f.close].filter(Boolean)) {
	if (markers.has(mk)) throw new Error('SOURCE_RULES_CONFLICT: 같은 여는/닫는 표식을 여러 규칙에 사용할 수 없습니다.');
	markers.add(mk);
	}
	if (typeof entry === 'object') {
	for (const ctrl of res.controls) {
	const cf = SOURCE_CONTROL_FORMS[ctrl];
	if (entry.open === cf.open && entry.close === cf.close) throw new Error('SOURCE_RULES_CONFLICT: 같은 기본 규칙이 이미 등록되어 있습니다.');
	}
	}
	}
	return res;
};
const foldRangeTok = (stack, ranges, tok, key, isSelf) => {
	if (tok.close) {
	const open = stack.pop();
	if (!open || open[key] !== tok[key]) { stack.length = 0; return true; }
	if (!stack.length) ranges.push({ start: open.start, end: tok.end, innerStart: open.end, innerEnd: tok.start });
	} else if (isSelf) {
	if (!stack.length) ranges.push({ start: tok.start, end: tok.end, innerStart: tok.end, innerEnd: tok.end });
	} else stack.push(tok);
	return false;
};
const sourceTagRanges = (body, names) => {
	const wanted = new Set(names), stack = [], ranges = [], tokens = [];
	let invalid = false, m;
	const re = new RegExp(HTML_TAG_RE_SRC, 'gi');
	while ((m = re.exec(body))) {
	const name = m[2]?.toLowerCase();
	if (!name || !wanted.has(name)) continue;
	const tok = { start: m.index, end: re.lastIndex, name, close: Boolean(m[1]), self: /\/\s*>$/.test(m[0]) };
	tokens.push(tok);
	if (foldRangeTok(stack, ranges, tok, 'name', tok.self || (name === 'img' && !/<\/img\s*>/i.test(body.slice(tok.end))))) invalid = true;
	}
	return { ranges, tokens, invalid: invalid || stack.length > 0 };
};
const literalRanges = (body, rules) => {
	const types = rules.filter(x => x && typeof x === 'object'), stack = [], ranges = [], tokens = [];
	let pos = 0, invalid = false;
	const markers = types.flatMap((r, id) => [{ text: r.open, id, close: false }, ...(r.close ? [{ text: r.close, id, close: true }] : [])]);
	while (pos < body.length && markers.length) {
	let next = null;
	for (const mk of markers) {
	const start = body.indexOf(mk.text, pos);
	if (start < 0) continue;
	if (!next || start < next.start || (start === next.start && mk.text.length > next.text.length)) {
	next = { ...mk, start, end: start + mk.text.length };
	}
	}
	if (!next) break;
	pos = next.end; tokens.push(next);
	if (foldRangeTok(stack, ranges, next, 'id', !types[next.id].close)) invalid = true;
	}
	return { ranges, tokens, invalid: invalid || stack.length > 0 };
};
const sourceRanges = (body, entries) => {
	const tags = sourceTagRanges(body, entries.filter(isStr));
	const lit = literalRanges(body, entries);
	return { ranges: [...tags.ranges, ...lit.ranges].sort((a, b) => a.start - b.start), tokens: [...tags.tokens, ...lit.tokens], invalid: tags.invalid || lit.invalid };
};
const eraseSourceRanges = (body, ranges) => {
	const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end), parts = [];
	let pos = 0;
	for (const r of sorted) { if (r.start > pos) parts.push(body.slice(pos, r.start)); pos = Math.max(pos, r.end); }
	parts.push(body.slice(pos));
	return parts.join('');
};
const projectSourceRules = (value, rawRules) => {
	const rules = normalizeSourceRules(rawRules || defaultSourceRules());
	let body = String(value ?? '');
	const warnings = [];
	if (rules.sourceTags.length) {
	const parsed = sourceRanges(body, rules.sourceTags);
	if (parsed.tokens.length) {
	const r = parsed.ranges[0];
	if (parsed.invalid || parsed.ranges.length !== 1 || parsed.tokens.length !== 2 || !body.slice(r?.innerStart, r?.innerEnd).trim()) {
	return { text: String(value ?? ''), warnings: ['원문 영역이 비어 있거나 불완전·중복되어 전체 본문을 사용합니다.'] };
	}
	body = body.slice(r.innerStart, r.innerEnd);
	}
	}
	const collect = (list, prop) => {
	let inv = false;
	const out = [];
	for (const entry of list) {
	const part = sourceRanges(body, [entry]);
	if (part.invalid) inv = true;
	else out.push(...part[prop]);
	}
	return [out, inv];
	};
	const [dropRanges, dropInvalid] = collect(rules.ignoredTags, 'ranges');
	if (dropInvalid) warnings.push('닫히지 않거나 짝이 맞지 않는 제외 태그는 보존합니다.');
	if (dropRanges.length) {
	body = eraseSourceRanges(body, dropRanges.filter(r => {
	const opening = body.slice(r.start, r.innerStart);
	return !(/^<lb-xnai\b/i.test(opening) && body.slice(r.innerStart, r.innerEnd).replace(SOURCE_CONTROL_FORMS.inlay.re, '').trim());
	}));
	}
	const [unwrapTokens, unwrapInvalid] = collect(rules.unwrapTags, 'tokens');
	if (unwrapInvalid) warnings.push('닫히지 않거나 짝이 맞지 않는 제거 표식은 보존합니다.');
	if (unwrapTokens.length) body = eraseSourceRanges(body, unwrapTokens);
	for (const ctrl of rules.controls) if (SOURCE_CONTROL_FORMS[ctrl]) body = body.replace(SOURCE_CONTROL_FORMS[ctrl].re, '');
	return { text: body, warnings };
};
const resolveEffectiveSourceRules = cfg => {
	if (cfg?.sourceRules && typeof cfg.sourceRules === 'object') {
	try { return normalizeSourceRules(cfg.sourceRules); } catch (_) {}
	}
	const def = defaultSourceRules();
	const customNames = String(cfg?.filterTags ?? '').split(',').map(s => s.trim().toLowerCase()).filter(s => TAG_NAME_RE.test(s));
	return normalizeSourceRules({ ...def, ignoredTags: [...def.ignoredTags, ...customNames] });
};
const scanChatSourceTags = (texts, rules) => {
	const r = normalizeSourceRules(rules || defaultSourceRules()), found = new Map();
	const clip = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 80);
	const note = (name, kind, ex) => {
	const row = found.get(name) || { name, kind, count: 0, messages: 0, example: '' };
	row.count += 1; if (!row.example && ex) row.example = ex;
	found.set(name, row);
	};
	for (const raw of asArr(texts).slice(0, 40)) {
	const body = stripPacketComments(String(raw || '')), seen = new Set();
	const re = new RegExp(HTML_TAG_RE_SRC, 'gi');
	let m;
	while ((m = re.exec(body))) {
	if (m[1] || !m[2]) continue;
	const name = m[2].toLowerCase();
	const cl = new RegExp(`</${escRegex(name)}\\s*>`, 'i').exec(body.slice(re.lastIndex));
	const inner = /\/\s*>$/.test(m[0]) || !cl ? '' : body.slice(re.lastIndex, re.lastIndex + cl.index);
	note(name, 'tag', clip(inner) || clip(m[0])); seen.add(name);
	}
	for (const [ctrl, cf] of Object.entries(SOURCE_CONTROL_FORMS)) {
	for (const hit of body.matchAll(cf.re)) { note(`@${ctrl}`, 'control', clip(hit[1]) || clip(hit[0])); seen.add(`@${ctrl}`); }
	}
	for (const k of seen) found.get(k).messages += 1;
	}
	const actionOf = (k, kind) => {
	if (kind === 'control') return r.controls.includes(k.slice(1)) ? 'ignoredTags' : '';
	for (const act of ['sourceTags', 'ignoredTags', 'unwrapTags']) if (r[act].includes(k)) return act;
	return '';
	};
	return [...found.values()].map(x => ({ ...x, action: actionOf(x.name, x.kind), hint: SOURCE_CONTROL_HINTS[x.name] || SOURCE_CONTROL_FORMS[x.name.slice(1)]?.label || '' })).sort((a, b) => b.messages - a.messages || b.count - a.count);
};
const applySourceFilter = (rawText, cfg = DEFAULT_CFG) => {
	const stripped = String(rawText ?? '').replace(FENCED_PKT_REGEX, '').replace(PKT_REGEX, '');
	const projected = projectSourceRules(stripped, resolveEffectiveSourceRules(cfg)).text;
	return projected.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};
// ═══════════════════════════════════════════════════════════════════════
// [03] Light CBS Evaluator & RisuAI Regex Runner
// ═══════════════════════════════════════════════════════════════════════
const evalLightCbs = (input, ctx = {}, depth = 0) => {
	const str = String(input ?? '');
	if (!str || depth > 16 || !str.includes('{{')) return str;
	const chatVars = ctx.chatVars || (ctx.chatVars = {});
	const globalVars = ctx.globalVars || {};
	const evalSimple = expr => {
	const inner = trim(expr);
	const parts = inner.split('::');
	const cmd = lc(trim(parts[0]));
	if (cmd === 'user') return String(ctx.personaName || 'User');
	if (cmd === 'char') return String(ctx.charName || 'Character');
	if (cmd === 'chat_index') return String(ctx.chatIndex ?? 0);
	if (cmd === 'getvar' || cmd === 'var') return String(chatVars[parts[1]] ?? 'null');
	if (cmd === 'getglobalvar') return String(globalVars[parts[1]] ?? 'null');
	if (cmd === 'setvar') { chatVars[parts[1]] = String(parts[2] ?? ''); return ''; }
	if (cmd === 'equal') return String(evalLightCbs(parts[1] || '', ctx, depth + 1) === evalLightCbs(parts[2] || '', ctx, depth + 1));
	if (cmd === 'greater_equal') return String(Number(evalLightCbs(parts[1] || '0', ctx, depth + 1)) >= Number(evalLightCbs(parts[2] || '0', ctx, depth + 1)));
	if (cmd === 'or') return String(parts.slice(1).some(p => { const v = evalLightCbs(p, ctx, depth + 1); return v === 'true' || v === '1'; }));
	return `{{${inner}}}`;
	};
	let out = '';
	for (let i = 0; i < str.length;) {
	const m = str.slice(i).match(/^\{\{#(if|when)(?:::|\s+)/i);
	if (m) {
	let bd = 1, p = i + 2;
	while (p < str.length && bd > 0) {
	if (str[p] === '{' && str[p + 1] === '{') { bd += 1; p += 2; }
	else if (str[p] === '}' && str[p + 1] === '}') { bd -= 1; if (bd === 0) break; p += 2; }
	else p += 1;
	}
	const closeTag = `{{/${m[1].toLowerCase()}}}`;
	const endIdx = bd === 0 ? str.toLowerCase().indexOf(closeTag, p + 2) : -1;
	if (bd === 0 && endIdx >= 0) {
	const cond = str.slice(i + m[0].length, p);
	const body = str.slice(p + 2, endIdx);
	const val = evalLightCbs(cond, ctx, depth + 1).trim().toLowerCase();
	if (val && val !== 'false' && val !== '0' && val !== 'null') out += evalLightCbs(body, ctx, depth + 1).replace(/^\r?\n|\r?\n$/g, '');
	i = endIdx + closeTag.length;
	continue;
	}
	}
	out += str[i]; i += 1;
	}
	for (let pass = 0; pass < 4 && out.includes('{{'); pass += 1) {
	const next = out.replace(/\{\{([^{}]+)\}\}/g, (_, inner) => evalSimple(inner));
	if (next === out) break;
	out = next;
	}
	return out;
};
const normalizeRegexEntry = e => {
	if (!e || typeof e !== 'object') return null;
	return {
	comment: String(e.comment ?? ''),
	in: String(e.in ?? ''),
	out: String(e.out ?? ''),
	type: String(e.type ?? ''),
	ableFlag: Boolean(e.ableFlag),
	flag: isStr(e.flag) ? e.flag : ''
	};
};
const editProcessOnly = list => isArr(list)
	? list.map(normalizeRegexEntry).filter(e => e && e.type === 'editprocess' && e.in)
	: [];
const regexKey = (source, e) => `${source}:${fnv1a64(`${e.in}\u0000${e.out}\u0000${e.ableFlag ? e.flag || '' : 'g'}`).slice(0, 8)}`;
const runRegexScripts = (mode, text, scripts, cbsFn) => {
	let cur = str(text).replace(/\r\n/g, '\n');
	if (!isArr(scripts) || !scripts.length) return cur;
	const bucketOf = f => f.includes('<move_top>') ? 0 : (f.includes('<move_bottom>') ? 2 : 1);
	const orderOf = f => Number(/<order\s+(-?\d+)>/i.exec(f)?.[1] || 0);
	const matching = [];
	for (let i = 0; i < scripts.length; i += 1) {
	const s = scripts[i];
	if (!s || s.type !== mode || !s.in || str(s.out).startsWith('@@')) continue;
	const flagText = s.ableFlag ? String(s.flag || 'g') : 'g';
	matching.push({ s, flagText, bucket: bucketOf(flagText), order: orderOf(flagText), idx: i });
	}
	matching.sort((a, b) => (a.bucket - b.bucket) || (b.order - a.order) || (a.idx - b.idx));
	for (const { s, flagText } of matching) {
	try {
	const inPat = (s.ableFlag && flagText.includes('<cbs>') && isFn(cbsFn)) ? String(cbsFn(s.in)) : s.in;
	if (!inPat) continue;
	let meta = '';
	for (const [k, ch] of [['<ignore_case>', 'i'], ['<multiline>', 'm'], ['<dotall>', 's'], ['<global>', 'g']]) if (flagText.includes(k)) meta += ch;
	let flags = Array.from(new Set((flagText.replace(/<[^>]+>/g, '').replace(/[^dgimsuvy]/g, '') + meta).split(''))).join('');
	if (!flags.includes('g') && !flagText.includes('<no_g>')) flags += 'g';
	const re = new RegExp(inPat, flags);
	if (!re.test(cur)) continue;
	re.lastIndex = 0;
	let rawOut = str(s.out).replace(/\\n/g, '\n');
	if (flagText.includes('<no_end_nl>') && rawOut.endsWith('\n')) rawOut = rawOut.slice(0, -1);
	cur = cur.replace(re, (...args) => {
	const whole = args[0], hasG = args.length >= 4 && typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null && isStr(args[args.length - 2]);
	const groups = hasG ? args[args.length - 1] : null, inputStr = hasG ? args[args.length - 2] : args[args.length - 1], offset = hasG ? args[args.length - 3] : args[args.length - 2];
	const caps = hasG ? args.slice(1, -3) : args.slice(1, -2);
	const sub = rawOut.replace(/\$(?:\$|&|`|'|<([^>]+)>|(\d{1,2}))/g, (tok, gn, ns) => {
	if (tok === '$$') return '$'; if (tok === '$&') return whole;
	if (tok === '$`') return isStr(inputStr) ? inputStr.slice(0, offset) : '';
	if (tok === "$'") return isStr(inputStr) ? inputStr.slice(offset + whole.length) : '';
	if (gn !== undefined) return groups?.[gn] !== undefined ? String(groups[gn]) : '';
	const n = parseInt(ns, 10);
	return n === 0 ? whole : ((n >= 1 && n <= caps.length && caps[n - 1] !== undefined) ? String(caps[n - 1]) : '');
	});
	return (sub.includes('{{') && isFn(cbsFn)) ? String(cbsFn(sub)) : sub;
	});
	} catch (_) {}
	}
	return cur;
};
const STORY_CLOCK_HEADER_RE = /\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}[^\S\n]*(?:\([^)\n]{1,18}\))?[·|,\s]*(?:오전|오후|아침|점심|저녁|밤|새벽|AM|PM)?[^\S\n]*\d{1,2}:\d{2}(?:[^\S\n]*(?:AM|PM))?|\b\d{1,2}\/\d{1,2}\|[^|\n]{1,12}\|[^\S\n]*(?:AM|PM)?[^\S\n]*\d{1,2}:\d{2}|(?:(?:기원전|BCE?|음력|[가-힣A-Za-z]{1,8}(?:력|기원|연호|년호))\s*)?(?:\d{1,4}\s*년[^\S\n]*)?(?:\d{1,2}\s*월|[가-힣]{1,5}월)[^\S\n]*(?:\d{1,2}\s*일|초[가-힣]{1,2}|보름)[^\S\n]*(?:\([^)\n]{1,18}\))?(?:[·|,\s]*(?:오전|오후|아침|점심|저녁|밤|새벽)?[^\S\n]*\d{1,2}(?::\d{2}|시(?:[^\S\n]*\d{1,2}분)?)?)?/i;
const storyClockFromText = value => {
	const src = String(value ?? ''), scan = new RegExp(STORY_CLOCK_HEADER_RE.source, STORY_CLOCK_HEADER_RE.flags + 'g');
	for (const m of src.matchAll(scan)) {
	const ls = src.lastIndexOf('\n', m.index - 1) + 1, bef = src.slice(ls, m.index), aft = src.slice(m.index + m[0].length);
	if (/^\p{L}/u.test(aft) || /["“”'‘’]/.test(bef)) continue;
	const head = bef.split(/[\[|【<]/)[0];
	if (!/\p{L}/u.test(head) || /^[^\p{L}]*[\p{L} ]{1,12}[:：]\s*$/u.test(head)) return m[0].replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
	}
	return '';
};
// ═══════════════════════════════════════════════════════════════════════
// [04] Story Clock & Custom Calendar Engine
// ═══════════════════════════════════════════════════════════════════════
const PART_OF_DAY = [[/한밤중|자정|midnight/i, 0, 119, '자정 무렵'], [/새벽|동틀|dawn/i, 0, 359, '새벽'], [/아침|morning/i, 360, 599, '아침'], [/오전|forenoon/i, 360, 719, '오전'], [/점심|정오|한낮|noon|midday/i, 660, 839, '점심'], [/오후|afternoon/i, 720, 1079, '오후'], [/저녁|황혼|노을|dusk|sunset|evening/i, 1020, 1259, '저녁'], [/심야|늦은\s*밤|late\s*night/i, 1320, 1439, '심야'], [/밤|night/i, 1140, 1439, '밤'], [/낮|daytime/i, 600, 1019, '낮']];
const KOR_NUM = { 한: 1, 하루: 1, 두: 2, 이틀: 2, 세: 3, 사흘: 3, 네: 4, 나흘: 4, 다섯: 5, 닷새: 5, 여섯: 6, 엿새: 6, 일곱: 7, 이레: 7, 여덟: 8, 여드레: 8, 아홉: 9, 열: 10, 열흘: 10, 몇: 3, 며칠: 3, 수: 3 };
const GREG_WD=['일','월','화','수','목','금','토'],WD_KO='일월화수목금토',WD_JP='日月火水木金土',LUNAR_D={초하루:1,초이틀:2,초사흘:3,초나흘:4,초닷새:5,초엿새:6,초이레:7,초여드레:8,초아흐레:9,초열흘:10,보름:15};
const NON_CMON=/^(?:정|동짓달|섣달|세|개|매|반|내|전|익|당|작|연|생|대|만|초|한|두|세|네|몇|수|이|그|저)월$/;
const eMod=(a,n)=>((a%n)+n)%n,spL=v=>str(v).split(/[,/]+/).map(trim).filter(Boolean);
const mkCal=c=>{
const ms=isArr(c.months)&&c.months.length?c.months.map((m,i)=>typeof m==='object'?{name:trim(m.name)||`${i+1}월`,days:Math.max(1,+m.days||30)}:{name:c.monthNames?.[i]||`${i+1}월`,days:Math.max(1,+m||30)}):Array.from({length:clampInt(c.monthCount,1,60,12)},(_,i)=>({name:c.monthNames?.[i]||`${i+1}월`,days:clampInt(c.daysPerMonth,1,200,30)}));
const w=isArr(c.weekdays)?c.weekdays.map(trim).filter(Boolean):isStr(c.weekdays)?spL(c.weekdays):GREG_WD,e=c.epoch||{};
return{name:trim(c.name)||'작중력',era:c.era!==undefined?trim(c.era):(trim(c.name)||'작중력'),yearDir:c.yearDir<0||c.reverse?-1:1,months:ms,yearDays:ms.reduce((s,x)=>s+x.days,0),weekdays:w,epoch:{y:Number.isFinite(+e.y)?+e.y:1,m:clampInt(e.m,1,ms.length,1),d:clampInt(e.d,1,200,1),wd:Math.max(0,+e.wd||0)},...(c.inferred?{inferred:true}:{})};
};
const parseCalendarSpec=sp=>{
if(!sp)return null;if(typeof sp==='object'&&sp.months)return mkCal(sp);const s=trim(sp);
if(!s||/^(gregorian|그레고리력?|서력|양력|default)$/i.test(s))return null;
if(/^(음력|lunar)$/i.test(s))return mkCal({name:'음력',era:'음력',months:[30,29,30,29,30,29,30,29,30,29,30,29]});
if(/^(기원전|bc|bce)$/i.test(s))return mkCal({name:'기원전',era:'기원전',yearDir:-1,months:[31,28,31,30,31,30,31,31,30,31,30,31]});
if(/^(360|fantasy|판타지)$/i.test(s))return mkCal({name:'판타지력',era:''});
if(s[0]==='{'){try{const o=JSON.parse(s);if(o&&(o.months||o.weekdays||o.name))return mkCal(o);}catch(_){}}
const o={name:'',yearDir:1,months:Array(12).fill(30),weekdays:GREG_WD,epoch:{y:1,m:1,d:1,wd:0}};
for(const g of s.split('|').map(trim).filter(Boolean)){let m,x;
if(/^(?:역행|reverse|bc|bce)$/i.test(g))o.yearDir=-1;
else if(/^(?:연호없음|무연호)$/i.test(g))o.era='';
else if((m=g.match(/^(?:월|months?)\s*[:=]\s*(.+)$/i)))o.months=(x=trim(m[1]).match(/^(\d{1,3})\s*[x×*]\s*(\d{1,2})$/i))?Array(clampInt(x[2],1,60,12)).fill(clampInt(x[1],1,200,30)):spL(m[1]).map(v=>(x=v.match(/^(.+?)\s*[:=]\s*(\d{1,3})$/))?{name:trim(x[1]),days:clampInt(x[2],1,200,30)}:/^\d+$/.test(v)?+v:{name:v,days:30});
else if((m=g.match(/^(?:요일|주기|weekdays?|cycles?)\s*[:=]\s*(.+)$/i)))o.weekdays=/^(?:없음|none)$/i.test(trim(m[1]))?[]:m[1];
else if((m=g.match(/^(?:기준|epoch)\s*[:=]\s*(-?\d+)[-.](\d+)[-.](\d+)(?:=(\d+))?$/i)))o.epoch={y:+m[1],m:+m[2],d:+m[3],wd:+(m[4]||0)};
else if(!o.name)o.name=g;
}
return mkCal(o);
};
const calOff=(c,m,d)=>c.months.slice(0,m-1).reduce((s,x)=>s+x.days,d-1);
const calToDayIdx=(c,y,m,d)=>(c.yearDir<0?c.epoch.y-y:y-c.epoch.y)*c.yearDays+calOff(c,m,d)-calOff(c,c.epoch.m,c.epoch.d);
const dayIdxToCal=(c,di)=>{const e=c.epoch,tot=di+calOff(c,e.m,e.d),yd=Math.floor(tot/c.yearDays);let r=eMod(tot,c.yearDays),m=1;for(let i=0;i<c.months.length;i++){if(r<c.months[i].days){m=i+1;break;}r-=c.months[i].days;}return{y:c.yearDir<0?e.y-yd:e.y+yd,m,d:r+1,mName:c.months[m-1]?.name||`${m}월`};};
const formatCalendarDate=(c,di,o=null)=>{const x=dayIdxToCal(c,di),rp=c.yearDir<0&&x.y<=0,b=o?.noYear?`${x.mName} ${x.d}일`:`${rp?'기원후 ':(c.era?`${c.era} `:'')}${rp?1-x.y:x.y}년 ${x.mName} ${x.d}일`,w=o?.withWeekday?resolveWeekday({ax:'cal',s:di*DAY_MIN},c,o.wdAnchor):'';return w?`${b} (${w})`:b;};
const calSummary=c=>`${c.name}${c.yearDir<0?'·역행':''}|${c.months.some((m,i)=>m.name!==`${i+1}월`)?c.months.map(m=>`${m.name}(${m.days})`).join(','):`${c.months.length}개월(${c.months[0].days===c.months[1]?.days?c.months[0].days:c.months.map(m=>m.days).join('/')})`}|요일:${c.weekdays?.length?c.weekdays.join(','):'없음'}`;
const extractWeekday=(s,c=null)=>{
const t=trim(s);if(!t)return null;
if(c?.weekdays?.length){const h=[...c.weekdays.entries()].filter(([,n])=>n).sort((a,b)=>b[1].length-a[1].length).find(([,n])=>new RegExp(`(?:^|[\\s·|((\\[/,])${n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:$|[\\s·|)\\]/,])`).test(t));if(h)return{idx:h[0],names:c.weekdays};}
let m;if((m=t.match(/([일월화수목금토])요일|([日月火水木金土])曜日|\(\s*([일월화수목금토日月火水木金土])\s*(?:요일|曜日)?(?:\s*[·|,/\s]\s*\d+\s*(?:일\s*차|日\s*目))?\s*\)/))){const ch=m[1]||m[2]||m[3],i=WD_KO.indexOf(ch);return{idx:i>=0?i:WD_JP.indexOf(ch),names:GREG_WD};}
if((m=t.match(/\b(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday)?\b/i)))return{idx:['sun','mon','tue','wed','thu','fri','sat'].indexOf(lc(m[1])),names:GREG_WD};
return null;
};
const resolveWeekday=(st,c=null,wA=null)=>{if(!st)return'';const d=Math.floor(st.s/DAY_MIN);if(wA?.names?.length)return wA.names[eMod(d-wA.dayIdx+wA.wdIdx,wA.names.length)];if(c)return c.weekdays?.length?c.weekdays[eMod(d+(c.epoch?.wd||0),c.weekdays.length)]:'';return st.ax==='abs'?GREG_WD[new Date(d*DAY_MIN*60000).getUTCDay()]:'';};
const inferCal=(raw,cur=null)=>{
const s=trim(raw),eM=s.match(/^(기원전|BCE?|음력|[가-힣A-Za-z]{1,8}(?:력|기원|연호|년호))(?=\s)/i),nM=s.match(/(?:^|[\s년])([가-힣]{1,5}월)(?=\s*(?:\d{1,2}\s*일|초|보름))/),nm=nM&&!NON_CMON.test(nM[1])?nM[1]:'',dm=s.match(/(?:(\d{1,2})\s*월|[가-힣]{1,5}월)\s*(\d{1,2})\s*일?/),mo=+(dm?.[1]||0),d=+(dm?.[2]||0);
if(!s||(!eM&&!nm&&mo<=12&&d<=31))return null;
if(eM&&/^음력$/i.test(eM[1]))return cur?.name==='음력'?cur:parseCalendarSpec('음력');
if(eM&&/^(기원전|BCE?)$/i.test(eM[1]))return cur?.name==='기원전'?cur:parseCalendarSpec('기원전');
const era=eM?trim(eM[1]):(cur?.era||cur?.name||'작중력');
if(!cur)return mkCal({name:era,era,months:nm?[{name:nm,days:Math.max(30,d)}]:Array(Math.max(12,mo)).fill(Math.max(30,d)),inferred:true});
if(!cur.inferred)return cur;
const ms=cur.months.map(x=>({...x}));let ch=Boolean(eM&&!cur.era);
if(nm&&!ms.some(x=>x.name===nm)){ms.push({name:nm,days:Math.max(30,d)});ch=true;}
while(mo>ms.length){ms.push({name:`${ms.length+1}월`,days:30});ch=true;}
const ti=mo>0?mo-1:ms.findIndex(x=>x.name===nm);if(ti>=0&&d>ms[ti].days){ms[ti].days=d;ch=true;}
return ch?mkCal({...cur,era:cur.era||era,months:ms,inferred:true}):cur;
};
const absMin=(y,mo,d,h=0,mi=0)=>{if(mo<1||mo>12||d<1||d>31)return null;const dt=new Date(Date.UTC(2000,0,1));dt.setUTCFullYear(y,mo-1,d);dt.setUTCHours(h,mi,0,0);return(dt.getUTCMonth()!==mo-1||dt.getUTCDate()!==d)?null:Math.floor(dt.getTime()/60000);};
const relOffsetMinutes=(s,yD=365)=>{
if(/다음\s*날|이튿날|익일|next\s*day|following\s*day|tomorrow|내일/i.test(s))return DAY_MIN;
if(/전날|전일|어제|previous\s*day|yesterday/i.test(s))return-DAY_MIN;
if(/같은\s*날|당일|그날|same\s*day|유지|same/i.test(s))return 0;
const kd=s.match(/(하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|열흘|며칠)\s*(후|뒤|만에|지나|째|가\s*지나)/);if(kd)return(KOR_NUM[kd[1]]??1)*DAY_MIN;
const m=s.match(/(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|몇|수)\s*(분|시간|일|주일?|달|개월|년|minutes?|hours?|days?|weeks?|months?|years?)\s*(후|뒤|만에|지나|later|after)/i);
if(m){const n=/^\d+$/.test(m[1])?+m[1]:(KOR_NUM[m[1]]??1),u=lc(m[2]),f=[['분',1],['minute',1],['시간',60],['hour',60],['일',DAY_MIN],['day',DAY_MIN],['주',7*DAY_MIN],['week',7*DAY_MIN],['달',30*DAY_MIN],['개월',30*DAY_MIN],['month',30*DAY_MIN]].find(([k])=>u.startsWith(k));return n*(f?f[1]:yD*DAY_MIN);}
return/직후|잠시\s*(후|뒤)|얼마\s*(후|뒤)|곧이어|shortly|moments?\s*later/i.test(s)?30:null;
};
const todMin=m=>((m%DAY_MIN)+DAY_MIN)%DAY_MIN;
const formatStoryTime=(t,cal=null,opts=null)=>{
if(!t)return'불명';const p2=n=>String(n).padStart(2,'0'),ck=m=>`${p2(Math.floor(todMin(m)/60))}:${p2(todMin(m)%60)}`;
const ds=m=>t.ax==='rel'?`${Math.floor(m/DAY_MIN)+1}일차`:(t.ax==='cal'&&cal)?formatCalendarDate(cal,Math.floor(m/DAY_MIN),{noYear:Boolean(t.ny)}):(()=>{const d=new Date(m*60000),md=`${p2(d.getUTCMonth()+1)}-${p2(d.getUTCDate())}`;return t.ny?md:`${d.getUTCFullYear()}-${md}`;})();
let out=ds(t.s);if(t.p==='minute')out=t.s===t.e?`${out} ${ck(t.s)}`:`${out} ${ck(t.s)} → ${ck(t.e)}`;
else if(t.p==='hour')out=`${out} ${Math.floor(todMin(t.s)/60)}시경`;
else if(t.p==='part'){const h=PART_OF_DAY.find(([,a,b])=>a===todMin(t.s)&&b===todMin(t.e));out=`${out} ${h?h[3]:`${ck(t.s)}~${ck(t.e)}`}`;}
else if(t.p==='day'&&t.e-t.s>=2*DAY_MIN)out=`${out} ~ ${ds(t.e)}`;
if(opts?.withWeekday){const wd=resolveWeekday(t,cal,opts.wdAnchor);if(wd)out+=` (${wd})`;}return out;
};
const parseTimeExpression=(raw,base=null,cal=null)=>{
const s=trim(raw);if(!s||/^(불명|미상|알\s*수\s*없음|모름|없음|unknown|n\/?a|\?+|-+)$/i.test(s))return null;
if(/^(유지|same|계속)$/i.test(s)&&base)return{st:{...base},isRelative:true,isSame:true};
const ic=inferCal(s,cal),ec=ic||cal,wdHit=extractWeekday(s,ec);let ny=false,hr=null,mn=0,cp=0,cm;
if((cm=s.match(/(\d{1,2}):(\d{2})/))){hr=+cm[1];mn=+cm[2];cp=1;}
else if((cm=s.match(/(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분|\s*(반))?/))){hr=+cm[1];mn=cm[2]?+cm[2]:(cm[3]?30:0);cp=(cm[2]||cm[3])?1:0;}
else if((cm=s.match(/\b(\d{1,2})\s*(am|pm)\b/i)))hr=+cm[1];
if(hr!==null){const pm=/오후|저녁|밤|\bpm\b/i.test(s),am=/오전|새벽|아침|\bam\b/i.test(s);if(hr===12&&/밤|자정|midnight/i.test(s))hr=0;else if(pm&&hr<12)hr+=12;if((am&&hr===12)||hr===24)hr=0;if(hr>23||mn>59)hr=null;}
const pt=hr===null?PART_OF_DAY.find(([re])=>re.test(s)):null;let ax=ec?'cal':'abs',ds=null,m,rel=false;
const bY=ec?(base?.ax==='cal'?dayIdxToCal(ec,Math.floor(base.s/DAY_MIN)).y:ec.epoch.y):(base?.ax==='abs'?new Date(base.s*60000).getUTCFullYear():DEFAULT_YEAR);
const toD=(y,mo,d)=>ec?(mo>=1&&mo<=ec.months.length&&d>=1&&d<=ec.months[mo-1].days?calToDayIdx(ec,y,mo,d)*DAY_MIN:null):absMin(y,mo,d);
const nm=ec?.months.map((x,i)=>({n:x.name,i:i+1})).sort((a,b)=>b.n.length-a.n.length).find(x=>s.includes(x.n)),dw=Object.keys(LUNAR_D).find(k=>s.includes(k)),yM=s.match(/(-?\d{1,4})\s*년/);
if((m=s.match(/(-?\d{1,4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?/)))ds=toD(+m[1],+m[2],+m[3]);
else if(nm){const dm=s.slice(s.indexOf(nm.n)+nm.n.length).match(/^\s*(\d{1,2})\s*일?/),d=dm?+dm[1]:(dw?LUNAR_D[dw]:null);if(d!==null){ny=!yM&&(base?.ax!==ax||Boolean(base.ny));ds=toD(yM?+yM[1]:bY,nm.i,d);}}
else if((m=s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일?/))||(m=s.match(/(?:^|[^\d:])(\d{1,2})[-/](\d{1,2})(?![\d:])/))){ny=!yM&&(base?.ax!==ax||Boolean(base.ny));ds=toD(yM?+yM[1]:bY,+m[1],+m[2]);if(!yM&&ds!==null&&base?.ax===ax&&ds<base.s-Math.floor((ec?.yearDays||365)*0.5)*DAY_MIN)ds=toD(bY+(ec?.yearDir||1),+m[1],+m[2]);}
else if(ec&&dw&&(m=s.match(/(\d{1,2})\s*월/))){ny=!yM&&(base?.ax!=='cal'||Boolean(base.ny));ds=toD(yM?+yM[1]:bY,+m[1],LUNAR_D[dw]);}
if(ds===null&&(m=s.match(/(\d+)\s*일\s*차|(?:day|D)\s*\+?\s*(\d+)/i))){ax='rel';ds=(Math.max(1,+(m[1]??m[2]))-1)*DAY_MIN;}
const tag=t=>ny?{...t,ny:true}:t;
if(ds===null&&base){
const bD=base.e-todMin(base.e),off=relOffsetMinutes(s,ec?.yearDays||365);if(off!==null||hr!==null||pt){rel=true;ny=Boolean(base.ny);}
if(off!==null&&(Math.abs(off)>=DAY_MIN||!off)){ax=base.ax;ds=bD+Math.round(off/DAY_MIN)*DAY_MIN;if(hr===null&&!pt)return{st:tag({ax,s:ds,e:ds+(Math.abs(off)>=30*DAY_MIN?7*DAY_MIN:DAY_MIN)-1,p:'day'}),isRelative:rel,cal:ic,wdHit};}
else if(off!==null)return{st:tag({ax:base.ax,s:base.e+off,e:base.e+off+59,p:'hour'}),isRelative:rel,cal:ic,wdHit};
else if(hr!==null||pt){ax=base.ax;ds=bD+(hr!==null?hr*60+mn:pt[1])<base.s-60?bD+DAY_MIN:bD;}
}else if(ds===null&&!base&&(hr!==null||pt)){ax='rel';ds=0;rel=true;}
if(ds===null)return null;
return{st:hr!==null?tag({ax,s:ds+hr*60+mn,e:ds+hr*60+mn+(cp?0:59),p:cp?'minute':'hour'}):pt?tag({ax,s:ds+pt[1],e:ds+pt[2],p:'part'}):tag({ax,s:ds,e:ds+DAY_MIN-1,p:'day'}),isRelative:rel,cal:ic,wdHit};
};
const timeConfidence=st=>!st?0:({minute:1,hour:0.95,part:0.85,day:0.75,unknown:0.15}[st.p]||0.2);
const computeStoryTimeline=(recs,anc='',seed=null,calSp='')=>{
let cal=parseCalendarSpec(calSp)||(seed?.calendar?parseCalendarSpec(seed.calendar):null),wdA=seed?.wdAnchor?{...seed.wdAnchor}:null,cur=seed?.st?{...seed.st}:null;
if(cur&&cal&&cur.ax==='abs')cur=null;
if(!cur&&trim(anc)){const ae=trim(anc),ap=(cal||/^\d{4}-\d{2}-\d{2}$/.test(ae))?parseTimeExpression(ae,null,cal):null;if(ap?.st){cur=ap.st;if(ap.cal&&!calSp)cal=ap.cal;}}
let fRef=cur&&cur.ax!=='rel'&&!cur.ny?cur:null;const res=[];
for(const rec of recs){
if(!calSp&&trim(rec.packet?.cal))cal=parseCalendarSpec(rec.packet.cal)||cal;
const pt=trim(rec.packet?.time),raw=pt||storyClockFromText(rec.rawA||'');let dc=false,pr=raw?parseTimeExpression(raw,cur,cal):null;
if(pr?.cal&&!calSp)cal=pr.cal;
if(pr?.st){if(cur&&cur.ax===pr.st.ax&&!cur.ny&&cur.ax!=='rel'&&!pr.st.ny&&pr.st.s<cur.s-60){dc=true;pr=null;}else{cur=pr.st;if(!fRef&&cur.ax!=='rel'&&!cur.ny)fRef=cur;if(pr.wdHit&&!wdA)wdA={dayIdx:Math.floor(cur.s/DAY_MIN),wdIdx:pr.wdHit.idx,names:pr.wdHit.names,ax:cur.ax};}}
res.push({rec,st:cur?{...cur}:null,inherited:!pr&&Boolean(cur),dateConflict:dc,display:cur?formatStoryTime(cur,cal):(raw||'불명')});
}
if(fRef){const aAx=fRef.ax,aIdx=res.findIndex(e=>e.st?.ax===aAx&&!e.st.ny);if(aIdx>0){const aDay=fRef.s-todMin(fRef.s),pe=res[aIdx-1],aRel=(pe?.st?.ax==='rel'?Math.floor(pe.st.s/DAY_MIN):0)+(pe?.st?.ax==='rel'&&todMin(fRef.s)<todMin(pe.st.s)-60?1:0);if(wdA?.ax==='rel'){wdA.dayIdx=Math.floor(aDay/DAY_MIN)+(wdA.dayIdx-aRel);wdA.ax=aAx;}for(let i=0;i<aIdx;i++){const e=res[i];if(e.st?.ax==='rel'){const sh=aDay+(Math.floor(e.st.s/DAY_MIN)-aRel)*DAY_MIN;e.st={ax:aAx,s:sh+todMin(e.st.s),e:sh+todMin(e.st.e),p:e.st.p};e.display=formatStoryTime(e.st,cal);}}}}
for(const e of res)e.rec.computedTime={display:e.display,st:e.st,weekday:resolveWeekday(e.st,cal,wdA),inherited:e.inherited,dateConflict:e.dateConflict};
const lat=res[res.length-1];return lat?{display:lat.display,st:lat.st,weekday:resolveWeekday(lat.st,cal,wdA),calendar:cal,wdAnchor:wdA,anchorDate:anc||''}:null;
};
const formatTimeAgo = (rSt, lSt, rIdx = 0, lIdx = 0, org = 'live') => {
	const tGap = org === 'inherited' ? null : Math.max(0, lIdx - (rIdx ?? 0));
	if (lSt && rSt && lSt.ax === rSt.ax) {
	const dd = Math.floor(lSt.s / DAY_MIN) - Math.floor(rSt.s / DAY_MIN), gm = Math.max(0, lSt.s - rSt.e);
	if (dd === 1) return gm >= 60 && gm < 2160 ? `어제(${Math.round(gm / 60)}시간 전)` : '어제';
	if (dd >= 2) return `${dd}일 전`;
	if (dd === 0) return gm >= 60 ? `같은 날 ${Math.round(gm / 60)}시간 전` : (gm >= 5 ? `같은 날 ${gm}분 전` : (tGap > 0 ? `${tGap}턴 전` : ''));
	}
	return tGap > 0 ? `${tGap}턴 전` : (org === 'inherited' ? '이전 채팅' : '');
};
const formatTurnStamp = (rec, lSt = null, lIdx = 0) => {
	const t = trim(rec?.computedTime?.display || rec?.packet?.time);
	const ago = formatTimeAgo(rec?.computedTime?.st, lSt, rec?.turnIdx, lIdx, rec?.origin);
	return [rec?.origin === 'inherited' ? 'Past' : `T${(rec?.turnIdx ?? 0) + 1}`, t && t !== '불명' ? t : '', ago].filter(Boolean).join(' · ');
};
// ═══════════════════════════════════════════════════════════════════════
// [05] Flat Packet Parser, Formatter & Inline Editor Serializer
// ═══════════════════════════════════════════════════════════════════════
const emptyPacket = (source = 'none') => ({
	source, partial: false, s: '', loc: '', time: '', cal: '', cast: [], axes: { E: [], W: [], N: [], P: [] }, resolved: []
});
const hasValidPacket = pkt => Boolean(
	pkt && pkt.source !== 'none' && (
	pkt.s || pkt.loc || pkt.time || pkt.cal || (pkt.cast && pkt.cast.length) || pkt.resolved?.length ||
	(pkt.axes && AXES.some(a => pkt.axes[a]?.length))
	)
);
const normalizeKey = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const formatAxisItem = it => {
	const k = trim(it?.key), t = trim(it?.text);
	if (!k) return t;
	if (!t) return k;
	const nk = normalizeKey(k), nt = normalizeKey(t);
	if (nk === nt || (nk.length >= 6 && nt.startsWith(nk))) return t;
	return `${k} | ${t}`;
};
const parseFlatPacket = (rawText, options = {}) => {
	const allowBare = options.allowBare === true, sourceLabel = options.source || 'inline';
	let body = stripReasoningBlocks(rawText);
	const fence = /```(?:[a-z0-9_-]+)?\s*\r?\n([\s\S]*?)```/i.exec(body);
	if (fence && (allowBare || /ARAYA_PKT/i.test(fence[1]))) body = fence[1];
	const startMatch = /<!--\s*ARAYA_PKT\b/i.exec(body);
	let inner = '', partial = false;
	if (startMatch) {
	const after = body.slice(startMatch.index + startMatch[0].length);
	const endIdx = after.indexOf('-->');
	if (endIdx >= 0) inner = after.slice(0, endIdx);
	else { inner = after; partial = true; }
	} else if (allowBare) inner = body;
	else return emptyPacket('none');
	const pkt = emptyPacket(sourceLabel); pkt.partial = partial;
	const axisMap = { E: 'E', ENTITY: 'E', CHARACTER: 'E', W: 'W', WORLD: 'W', LOCATION: 'W', N: 'N', NARRATIVE: 'N', EVENT: 'N', P: 'P', PLANNER: 'P', HOOK: 'P', GOAL: 'P' };
	for (const rawLine of inner.split(/\r?\n/)) {
	const line = rawLine.trim().replace(/^[-*•]\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').trim();
	const cm = /^([A-Z_]+)\s*:\s*(.+)$/i.exec(line);
	if (!cm) continue;
	const tag = cm[1].toUpperCase(), val = cm[2].trim();
	if (!val) continue;
	if (tag === 'S' || tag === 'SUMMARY') pkt.s = pkt.s ? `${pkt.s} ${val}` : val;
	else if (tag === 'LOC') {
	for (const seg of val.split('|').map(x => x.trim()).filter(Boolean)) {
	const kv = /^(LOC|TIME|CAL|CAST)\s*[:=]\s*(.+)$/i.exec(seg);
	if (kv) {
	const k = kv[1].toUpperCase();
	if (k === 'LOC') pkt.loc = kv[2].trim();
	else if (k === 'TIME') pkt.time = kv[2].trim();
	else if (k === 'CAL') pkt.cal = kv[2].trim();
	else if (k === 'CAST') pkt.cast = splitList(kv[2]);
	} else if (!pkt.loc) pkt.loc = seg;
	}
	} else if (tag === 'TIME') pkt.time = val;
	else if (tag === 'CAL') pkt.cal = val;
	else if (tag === 'CAST') pkt.cast = splitList(val);
	else if (tag === 'RESOLVED') pkt.resolved.push(...splitList(val, /[,;|、]/));
	else if (axisMap[tag]) {
	const pipeIdx = val.indexOf('|');
	let key = '', text = val;
	if (pipeIdx > 0) { key = val.slice(0, pipeIdx).trim(); text = val.slice(pipeIdx + 1).trim(); }
	else { const sc = val.indexOf(':'); if (sc > 0 && sc < 36) { key = val.slice(0, sc).trim(); text = val.slice(sc + 1).trim(); } }
	if (text) pkt.axes[axisMap[tag]].push({ key: key || text.slice(0, 24), text });
	}
	}
	return hasValidPacket(pkt) ? pkt : emptyPacket('none');
};
const packetBodyLines = p => {
	const ln = [];
	if (p?.s) ln.push(`S: ${p.s}`);
	if (p?.loc || p?.time || p?.cast?.length) ln.push(sceneMetaLine(p, p.time, '-'));
	if (p?.cal) ln.push(`CAL: ${p.cal}`);
	pushAxisLines(ln, p);
	if (p?.resolved?.length) ln.push(`RESOLVED: ${p.resolved.join(', ')}`);
	return ln;
};
const packetToEditText = pkt => packetBodyLines(pkt || {}).join('\n');
const formatInlinePacketComment = pkt => ['<!-- ARAYA_PKT', ...packetBodyLines(pkt || {}), '-->'].join('\n');
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = (() => {
	const t = new Int16Array(128).fill(-1);
	for (let i = 0; i < B64_CHARS.length; i += 1) t[B64_CHARS.charCodeAt(i)] = i;
	return t;
})();
const b64EncodeBytes = bytes => {
	let out = '';
	for (let i = 0; i < bytes.length; i += 3) {
	const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
	out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] + (i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64_CHARS[n & 63] : '=');
	}
	return out;
};
const b64DecodeBytes = b64 => {
	const clean = String(b64 ?? '').replace(/[^A-Za-z0-9+/=]/g, '');
	const len = clean.length;
	if (!len || len % 4 !== 0) return new Uint8Array(0);
	const pad = (clean[len - 1] === '=' ? 1 : 0) + (clean[len - 2] === '=' ? 1 : 0);
	const out = new Uint8Array((len / 4) * 3 - pad);
	let p = 0;
	const v = idx => clean[idx] === '=' ? 0 : B64_LUT[clean.charCodeAt(idx)];
	for (let i = 0; i < len; i += 4) {
	const n = (v(i) << 18) | (v(i + 1) << 12) | (v(i + 2) << 6) | v(i + 3);
	out[p++] = (n >> 16) & 255;
	if (clean[i + 2] !== '=') out[p++] = (n >> 8) & 255;
	if (clean[i + 3] !== '=') out[p++] = n & 255;
	}
	return out;
};
// ═══════════════════════════════════════════════════════════════════════
// [06] Int8 Vector Quantization (q8) & BM25F Field-Weighted Search
// ═══════════════════════════════════════════════════════════════════════
const quantizeVector = floatArr => {
	if (!isArr(floatArr) && !(floatArr instanceof Float32Array)) return null;
	const dim = floatArr.length;
	if (!dim) return null;
	let maxAbs = 0;
	for (let i = 0; i < dim; i += 1) { const v = Math.abs(Number(floatArr[i]) || 0); if (v > maxAbs) maxAbs = v; }
	const scale = maxAbs > 0 ? maxAbs / 127 : 1;
	const u8 = new Uint8Array(dim);
	for (let i = 0; i < dim; i += 1) { const q = Math.round((Number(floatArr[i]) || 0) / scale) + 128; u8[i] = q < 1 ? 1 : q > 255 ? 255 : q; }
	return { dim, scale, q8: b64EncodeBytes(u8) };
};
const dequantizeVector = entry => {
	if (!entry || !entry.q8 || !entry.dim) return null;
	const u8 = b64DecodeBytes(entry.q8);
	if (u8.length !== entry.dim) return null;
	const out = new Float32Array(entry.dim);
	const scale = Number(entry.scale) || 1;
	for (let i = 0; i < entry.dim; i += 1) out[i] = (u8[i] - 128) * scale;
	return out;
};
const cosineSimilarity = (a, b) => {
	if (!a || !b || a.length !== b.length || !a.length) return 0;
	let dot = 0, na = 0, nb = 0;
	for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
	return na > 0 && nb > 0 ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
};
const detectEmbeddingProvider = (url = '', model = '') => {
	if (/contextualizedembeddings/i.test(url) || /^voyage-context/i.test(model)) return 'voyage-context';
	if (/voyageai\.com/i.test(url) || /^voyage-/i.test(model)) return 'voyage';
	return 'openai';
};
const resolveEmbUrl = cfg => {
	const provider = cfg.embeddingProvider || 'openai';
	let url = trim(cfg.embeddingUrl);
	const vMap = {
	voyage: [VOYAGE_EMBED_URL, '/embeddings', /\/contextualizedembeddings$/i],
	'voyage-context': [VOYAGE_CONTEXT_URL, '/contextualizedembeddings', /\/embeddings$/i]
	};
	const spec = vMap[provider];
	if (!spec) return url;
	if (!url || url === DEFAULT_CFG.embeddingUrl) return spec[0];
	url = url.replace(/\/+$/, '');
	if (spec[2].test(url)) return url.replace(spec[2], spec[1]);
	return /\/v\d+$/i.test(url) ? `${url}${spec[1]}` : url;
};
const resolveEmbModel = cfg => {
	const m = trim(cfg.embeddingModel);
	if (m && !(cfg.embeddingProvider !== 'openai' && m === DEFAULT_CFG.embeddingModel)) return m;
	return cfg.embeddingProvider === 'voyage' ? 'voyage-3.5' : (cfg.embeddingProvider === 'voyage-context' ? 'voyage-context-4' : m);
};
const embeddingProfileKey = cfg => (!cfg || !cfg.embeddingEnabled) ? '' : fnv1a64(`${cfg.embeddingProvider || 'openai'}|${resolveEmbUrl(cfg)}|${resolveEmbModel(cfg)}|${Number(cfg.embeddingDims) || 0}`);
const tokenizeSearchTerms = value => {
	const result = [];
	for (const word of String(value || '').normalize('NFKC').toLocaleLowerCase('und').match(/[\p{L}\p{N}_]+/gu) || []) {
	result.push(`w:${word}`);
	const letters = Array.from(word);
	for (let i = 1; i < letters.length; i += 1) result.push(`g:${letters[i - 1]}${letters[i]}`);
	}
	return result;
};
const bm25ScoreDocs = (docs, queryText) => {
	if (!docs.length || !trim(queryText)) return new Map();
	const queryTerms = [...new Set(tokenizeSearchTerms(queryText))];
	if (!queryTerms.length) return new Map();
	const parsed = docs.map(d => {
	const tf = new Map(); let len = 0;
	const flds = isArr(d.fields) && d.fields.length ? d.fields : [[1, d.text]];
	for (const [w, txt] of flds) {
	if (!w || !txt) continue;
	const tks = tokenizeSearchTerms(txt);
	len += tks.length * w;
	for (const t of tks) tf.set(t, (tf.get(t) || 0) + w);
	}
	return { id: d.id, tf, len };
	});
	const df = new Map();
	for (const d of parsed) for (const term of d.tf.keys()) df.set(term, (df.get(term) || 0) + 1);
	const avgLen = parsed.reduce((s, d) => s + d.len, 0) / Math.max(1, parsed.length);
	const scores = new Map();
	for (const d of parsed) {
	let score = 0;
	const norm = 0.25 + 0.75 * (d.len / Math.max(1, avgLen));
	for (const term of queryTerms) {
	const tf = d.tf.get(term) || 0;
	if (!tf) continue;
	const freq = df.get(term) || 0;
	score += Math.log(1 + (parsed.length - freq + 0.5) / (freq + 0.5)) * ((tf * 2.2) / (tf + 1.2 * norm));
	}
	if (score > 0) scores.set(d.id, score);
	}
	return scores;
};
const textOverlapRatio = (a, b, pfx = 'w:') => {
	const aW = new Set(tokenizeSearchTerms(a).filter(t => t.startsWith(pfx)));
	if (!aW.size) return 0;
	const bW = new Set(tokenizeSearchTerms(b).filter(t => t.startsWith(pfx)));
	let hit = 0; for (const w of aW) if (bW.has(w)) hit += 1;
	return hit / aW.size;
};
const isSyntheticUserMeta = raw => /^\[[^\]\r\n]{2,80}\]\s*(?:\r?\n\s*)?[\[{]/.test(trim(raw));
const hasChatProvenance = msg => Boolean(msg && typeof msg === 'object' && (
	msg.memo || msg.chatId || msg.chat_id || msg.messageId || msg.message_id || msg.saying ||
	(msg.generationInfo && typeof msg.generationInfo === 'object' && Object.keys(msg.generationInfo).length > 0)
));
const CURRENT_INPUT_TAGS = ['Current\\s+Input', 'Latest\\s+User\\s+Input\\s+to\\s+Continue\\s+From', 'Physis', 'Writing\\s+Cue', 'current_message'];
const extractWrappedCurrentInput = text => {
	const body = stripPacketComments(String(text || ''));
	for (const tagRe of CURRENT_INPUT_TAGS) {
	const m = body.match(new RegExp(`<\\s*${tagRe}\\b[^>]*>([\\s\\S]*?)<\\s*\\/\\s*${tagRe}\\s*>`, 'i'));
	if (m?.[1]) {
	const inner = m[1].replace(/^```[a-z0-9_-]*\s*|\s*```$/gi, '').trim();
	if (inner && !/\{\{[\s\S]{0,120}?\}\}/.test(inner)) return inner;
	}
	}
	const md = /^#\s*Current\s+Input\b([\s\S]*)$/im.exec(body);
	if (md?.[1]) {
	const fence = /```[a-z0-9_-]*\s*([\s\S]*?)\s*```/.exec(md[1]);
	const val = (fence?.[1] || md[1]).trim();
	if (val && !/\{\{[\s\S]{0,120}?\}\}/.test(val)) return val;
	}
	return '';
};
const isHardAuxiliaryPrompt = messages => {
	const list = asArr(messages);
	if (list.some(hasChatProvenance)) return false;
	const combined = list.map(m => isStr(m?.content) ? m.content : '').join('\n');
	if (!combined.trim()) return false;
	return /(?:<\/?\s*lb-process\b|\blb-xnai-editing\b|<lb-npclist>|\[LBDATA START\][\s\S]*?(?:lb-rerolling|lb-pending|lb-xnai)|\b(?:positive|negative)\s+prompt\b|stable\s*diffusion|comfyui|translate\s+(?:the\s+following|to\b)|번역\s*(?:요청|전용))/i.test(combined);
};
const extractMessageText = msg => !msg ? '' : (isStr(msg) ? msg : (isStr(msg.data) ? msg.data : (isStr(msg.content) ? msg.content : '')));
const extractMessageRole = msg => {
	const r = lc(msg?.role);
	return r === 'user' ? 'user' : (r === 'char' || r === 'assistant' || r === 'model' ? 'assistant' : (r || 'assistant'));
};
const extractLiveTurns = (chat, cfg = DEFAULT_CFG, prepFn = null) => {
	const msgs = chatMsgsOf(chat);
	const turns = [];
	let pendingU = [], pendingA = [], pendingIds = [], prevChain = 'genesis';
	const flushTurn = () => {
	if (!pendingU.length && !pendingA.length) return;
	const rawU = pendingU.map(x => x.text).join('\n').trim();
	const rawA = pendingA.map(x => x.text).join('\n').trim();
	const msgChatIds = pendingIds.slice();
	const preCleanU = pendingU.map(x => x.clean).join('\n').trim();
	const preCleanA = pendingA.map(x => x.clean).join('\n').trim();
	pendingU = []; pendingA = []; pendingIds = [];
	if ((!rawA && !rawU) || isOocMessage(rawU) || isOocMessage(rawA)) return;
	const cleanU = applySourceFilter(preCleanU || rawU, cfg);
	const cleanA = applySourceFilter(preCleanA || rawA, cfg);
	if (!cleanU && !cleanA) return;
	const contentHash = fnv1a64(`${cleanU}\u0000${cleanA}`);
	const chainHash = fnv1a64(`${prevChain}\u0001${contentHash}`);
	prevChain = chainHash;
	turns.push({
	turnIdx: turns.length, msgChatIds, rawU, rawA, cleanU, cleanA, contentHash, chainHash,
	inlinePacket: parseFlatPacket(rawA, { source: 'inline', allowBare: false })
	});
	};
	for (let i = 0; i < msgs.length; i += 1) {
	const role = extractMessageRole(msgs[i]);
	const text = extractMessageText(msgs[i]);
	const cid = msgIdOf(msgs[i], i);
	const clean = prepFn ? prepFn(text, i, role) : text;
	if (role === 'user') {
	if (pendingA.length) flushTurn();
	pendingU.push({ text, clean });
	pendingIds.push(cid);
	} else {
	if (!pendingU.length && i === 0) continue;
	pendingA.push({ text, clean });
	pendingIds.push(cid);
	}
	}
	if (pendingA.length) flushTurn();
	return turns;
};
const langInstruction = lang => ({
	ko: 'Write all packet values in Korean (한국어).',
	en: 'Write all packet values in English.',
	ja: 'Write all packet values in Japanese (日本語).',
	zh: 'Write all packet values in Chinese (中文).'
}[lang] || 'Write packet values in the same language as the conversation.');
const TRANSIENT_P_RE = /답을 기다|전송 후.*기다|기다리는 중|신호가 바뀌|건너려 함|따라 나와|동행해야|메뉴를 골라|화면 꺼지기 전|수락 여부|선택해야|고르[고며]|waiting for (?:a )?reply|waiting for the (?:signal|light)|about to cross|follow (?:her|him) down|before the screen turns off/i;
const DURABLE_P_RE = /시험|합격|마감|기한|돌려주|비밀|빚|약속|계약|목표|계획|열쇠|단서|주인|범인|조사|추적|exam|deadline|promise|secret|return|plan|quest|clue|mystery/i;
const HORIZON_NUM = { ...KOR_NUM, 삼: 3, 십: 10 };
const parsePendingHorizonMin = text => {
	const s = trim(text);
	if (!s) return null;
	const numOf = tok => /^\d+$/.test(tok) ? +tok : (HORIZON_NUM[tok] ?? 5);
	for (const [re, kind, mult] of [
	[/(\d+|한|두|세|삼|네|다섯|십|몇)\s*분(?:\s*(?:동안|후|뒤|이내|안에|만|거리))?|\b(\d+)\s*min(?:ute)?s?\b/i, 'min', 1],
	[/(\d+|한|두|세|네|다섯|몇)\s*시간(?:\s*(?:동안|후|뒤|이내|안에|만))?|\b(\d+)\s*hours?\b/i, 'hour', 60]
	]) {
	const m = s.match(re);
	if (m) return { kind, min: Math.max(1, numOf(m[1] || m[2])) * mult };
	}
	if (/잠시\s*(?:후|뒤|만)|곧(?:\s|$)|이따가|조금\s*(?:후|뒤)|안\s*(?:올라오면|내려오면|돌아오면|오면)|before\s+long|in\s+a\s+(?:moment|bit|minute)|shortly/i.test(s)) return { kind: 'moment', min: 30 };
	if (/오늘\s*(?:밤|저녁|중|안|까지|이내)|이따\s*밤|tonight|later\s+today|by\s+tonight/i.test(s)) return { kind: 'today', min: DAY_MIN };
	return null;
};
const isStaleTransientPending = (rec, it, latestTurnIdx = 0, latestSt = null, activeLoc = '') => {
	const text = `${it?.key || ''} ${it?.text || ''}`.trim();
	if (!text) return false;
	const hz = parsePendingHorizonMin(text), age = rec?.origin === 'inherited' ? 99 : Math.max(0, latestTurnIdx - (rec?.turnIdx ?? 0));
	const rSt = rec?.computedTime?.st, sameAx = Boolean(latestSt && rSt && latestSt.ax === rSt.ax);
	const elap = sameAx ? Math.max(0, latestSt.s - rSt.e) : -1;
	const rl = normalizeKey(rec?.packet?.loc), cl = normalizeKey(activeLoc);
	const locChg = Boolean(rl && cl && rl !== cl && !cl.includes(rl) && !rl.includes(cl));
	if (hz) {
	if (sameAx && (hz.kind !== 'hour' || hz.min <= 360) && Math.floor(latestSt.s / DAY_MIN) > Math.floor(rSt.s / DAY_MIN)) return true;
	if (hz.kind === 'min' || hz.kind === 'moment') return elap >= Math.max(60, hz.min * 3) || (!sameAx && age >= 4) || (age >= 2 && locChg);
	if (hz.kind === 'hour') return elap >= Math.max(180, hz.min * 2) || (!sameAx && age >= 6);
	return hz.kind === 'today' && !sameAx && age >= 8;
	}
	return TRANSIENT_P_RE.test(text) && !DURABLE_P_RE.test(text) && (age >= 3 || (sameAx && elap >= 360) || (age >= 2 && locChg));
};
// ═══════════════════════════════════════════════════════════════════════
// [07] Entity Alias Unification, Particle Matcher, 7-Emotion & User Intent
// ═══════════════════════════════════════════════════════════════════════
const KR_COMP_SUR = /^(?:남궁|황보|제갈|사공|선우|서문|독고|동방)/;
const ROLE_PRO_TAG_RE = /\s*\((?:그|그녀|남|여|he|she|him|her|彼|彼女)\)\s*$/i;
const ROLE_PH_RE = /^(?:남자\s*손님|남자손님|여자\s*손님|여자손님|손님|남성\s*손님|여성\s*손님|남자|여자|청년|학생|고객|그|그녀|(?:male|female)\s+(?:customer|guest|client)|customer|guest|client|man|woman|男性客|女性客|お客さん|客)$/i;
const CROWD_CAST_RE = /^(?:none|없음|—|-|사람들|행인들|손님들|남자들|여자들|학생들|시민들|점원들|직장인들|crowd|people|passersby|customers|students)$/i;
const STANDING_REL_RE = /관계|relationship|약속|재회|기한|시까지|시\s*이후|만나기로|기다리|promise|appointment|meet|deadline|約束|再会/i;
const NEW_ROLE_NPC_RE = /(?:여자\s*|남자\s*)?(?:점원|알바(?:생)?|직원|점주|선배|후배|동료|교수|기사|간호사|의사|경비|관리인)|낯선\s*(?:남자|여자|사람)|새로운\s*인물|\b(?:clerk|barista|waiter|waitress|cashier|staff|stranger)\b/i;
const stripEntityTitles = v => trim(str(v).replace(/[“”"'`‘’]/g, '')).replace(ROLE_PRO_TAG_RE, '').replace(/^(?:mr\.?|mrs\.?|ms\.?|miss|dr\.?|prof\.?|sir|lady|lord|saint)\s+/i, '').replace(/\s+(?:씨|님|군|양|선배|선생|교수|박사)$|-(?:san|sama|kun|chan)$/i, '').trim();
const extractPromptIdentities = (messages = [], fbChar = '', fbPersona = '') => {
	let charName = '', charBilingual = '', charDeclaredName = '', charLoreBody = '', personaName = '', explicitChar = false, outLang = '', hudOnScene = '';
	const charExtraAliases = [], pushEx = v => { const t = stripEntityTitles(v); if (t.length >= 2 && t.length <= 48 && !charExtraAliases.includes(t)) charExtraAliases.push(t); };
	for (const m of asArr(messages)) {
	if (!m) continue;
	const r = lc(m.role), s = isStr(m.content) ? m.content : '';
	if (!s) continue;
	if (r === 'assistant') {
	const sm = /<statusdata\b[^>]*>([\s\S]*?)(?:<\/statusdata>|$)/i.exec(s);
	const om = sm && /^\s*[•·\-*]\s*(?:현장|On-Scene|現場)\s*:\s*(.+)$/m.exec(sm[1]);
	if (om) hudOnScene = trim(om[1]);
	continue;
	}
	if (r !== 'system') continue;
	if (!outLang) {
	if (s.includes('strictly in natural, idiomatic English')) outLang = 'en';
	else if (s.includes('strictly in natural, idiomatic Japanese')) outLang = 'ja';
	}
	if (!charName) {
	const cm = /\[(?:CHARACTER LORE\s*[—\-:]\s*|Character:\s*)([^\]\r\n]+)\]/i.exec(s) || /\[Character Description\]\s*(?:#+\s*)?([^\r\n]+?)(?:\s+profile)?\s*(?:\r?\n|$)/i.exec(s);
	const cand = trim(cm?.[1]);
	if (cand && lc(cand) !== 'character' && !cand.includes('{{')) {
	charName = cand; charLoreBody = s; explicitChar = true;
	const nm = /(?:^|\n)\s*(?:[-*•]\s*)?(?:이름\s*(?:Name)?|성명|Name|名前)\s*:\s*([^\r\n]+)/i.exec(s);
	if (nm) {
	const rawNm = trim(nm[1]);
	if (extractBilingualNameParts(rawNm)) charBilingual = rawNm;
	else {
	const dn = stripEntityTitles(rawNm.replace(/\([^()\n]{2,32}\)/g, ''));
	if (dn.length >= 2 && dn.length <= 48) charDeclaredName = dn;
	for (const pm of rawNm.matchAll(/\(([^()\n]{2,32})\)/g)) pushEx(pm[1]);
	}
	}
	}
	}
	if (!personaName) {
	const pm = /\[(?:USER PERSONA\s*[—\-:]\s*|User Persona:\s*|User:\s*)([^\]\r\n]+)\]/i.exec(s);
	const cand = trim(pm?.[1]);
	if (cand && lc(cand) !== 'user' && !cand.includes('{{')) personaName = cand;
	}
	}
	const effChar = charName || trim(fbChar);
	return { charName: effChar, charBaseName: extractCardBaseName(effChar), charBilingual, charDeclaredName, charExtraAliases, charLoreBody, personaName: personaName || trim(fbPersona), explicitChar, outLang, hudOnScene };
};
const CARD_SUBTITLE_SEP_RE = /\s*(?:,|—|–|\s-\s|\/|\|)\s*/;
const extractCardBaseName = name => {
	const s = trim(str(name).replace(/[“”"'`‘’]/g, ''));
	if (!s) return '';
	const bi = extractBilingualNameParts(s);
	if (bi) return bi.primary;
	const noParen = s.replace(/\s*\([^()]+\)\s*$/, '').trim();
	if (noParen === s && !CARD_SUBTITLE_SEP_RE.test(noParen)) return '';
	const base = stripEntityTitles(noParen.split(CARD_SUBTITLE_SEP_RE)[0] || '');
	return base.length >= 2 ? base : '';
};
const extractBilingualNameParts = name => {
	const m = trim(str(name).replace(/[“”"'`‘’]/g, '')).match(/^([^()[\]]+?)\s*\(([^()]+?)\)\s*$/);
	if (!m) return null;
	const primary = stripEntityTitles(m[1]), secondary = stripEntityTitles(m[2]);
	return (primary && secondary && /[가-힣]/.test(primary) !== /[가-힣]/.test(secondary)) ? { primary, secondary } : null;
};
const normalizeIdentityToken = v => str(v).normalize('NFKC').trim().toLowerCase().replace(/[._'`’\-·・\s]+/g, '');
const CHO_ROM = 'g,kk,n,d,tt,r,m,b,pp,s,ss,,j,jj,ch,k,t,p,h'.split(',');
const JUNG_ROM = 'a,ae,ya,yae,eo,e,yeo,ye,o,wa,wae,oe,yo,u,wo,we,wi,yu,eu,ui,i'.split(',');
const JONG_ROM = ',k,k,ks,n,nj,nh,t,l,lk,lm,lb,ls,lt,lp,lh,m,p,ps,t,t,ng,t,t,k,t,p,h'.split(',');
const romanizeHangulText = v => {
	const t = trim(v);
	if (!t || !/[가-힣]/.test(t)) return '';
	let o = '';
	for (const ch of t) { const c = ch.charCodeAt(0), s = c - 0xac00; o += (c < 0xac00 || c > 0xd7a3) ? ch.toLowerCase() : CHO_ROM[Math.floor(s / 588)] + JUNG_ROM[Math.floor((s % 588) / 28)] + JONG_ROM[s % 28]; }
	return normalizeIdentityToken(o);
};
const getKoreanShortName = name => {
	const b = extractBilingualNameParts(name)?.primary || stripEntityTitles(name);
	return (/^[가-힣]{3}$/.test(b) && !KR_COMP_SUR.test(b)) ? b.slice(1) : (/^[가-힣]{4}$/.test(b) && KR_COMP_SUR.test(b)) ? b.slice(2) : '';
};
const buildEntityMentionRegex = name => {
	const c = trim(name);
	if (!c) return null;
	const esc = escRegex(c);
	if (/^[a-z0-9 .'-]+$/i.test(c)) return new RegExp(`(?:^|[^a-z0-9])${esc}(?=$|[^a-z0-9])`, 'i');
	const lc0 = c.charCodeAt(c.length - 1), hg = lc0 >= 0xac00 && lc0 <= 0xd7a3, jg = hg && ((lc0 - 0xac00) % 28 > 0);
	return new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:${jg ? '이(?:가|는|를|도|의|랑|만|한테|에게|야|라)?|' : ''}으로|로|에게|한테|께서|부터|까지|마저|조차|보다|처럼|하고|이랑|이란|님|씨|양|군|선배|언니|오빠|누나|형|[이가은는을를와과랑도의께만란${hg ? (jg ? '아' : '야') : '아야'}])?(?=$|[^\\p{L}\\p{N}])`, 'iu');
};
const mentionsEntityInText = (text, names) => Boolean(trim(text)) && (isArr(names) ? names : [names]).some(n => trim(n).length >= 2 && buildEntityMentionRegex(n)?.test(text));
const splitSubjectAspect = rawKey => {
	const s = trim(rawKey);
	const bi = s.match(/^([^./:→()]+?\s*\([^()]+\))(?:\s*(->|[./:→])\s*(.*))?$/);
	if (bi && extractBilingualNameParts(bi[1])) return { sub: trim(bi[1]), aspect: trim(bi[3] || '') };
	if (bi && ROLE_PRO_TAG_RE.test(bi[1])) return { sub: stripEntityTitles(bi[1]), aspect: trim(bi[3] || '') };
	const m = /^([^./(:→]+?)(?:\s*(->|[./(:→])\s*(.*))?$/.exec(s);
	return m ? { sub: trim(m[1]), aspect: trim(m[3] || '').replace(/\)$/, '') } : { sub: s, aspect: '' };
};
const subjectOfKey = (nk, aliasIdx = null) => {
	const sub = splitSubjectAspect(nk).sub;
	return aliasIdx ? aliasIdx.canonOf(sub) : normalizeKey(sub);
};
const buildEntityAliasIndex = (active = [], activeEps = [], extraNames = [], equivGroups = []) => {
	const raws = [], seen = new Set(), addF = r => { const s = splitSubjectAspect(r).sub; if (s && s !== '-' && s.length <= 48 && !seen.has(s)) { seen.add(s); raws.push(s); } };
	for (const n of asArr(extraNames)) addF(n);
	for (const grp of asArr(equivGroups)) for (const n of asArr(grp)) addF(n);
	for (const x of [...active, ...activeEps]) if (!x.muted && hasValidPacket(x.packet)) { for (const c of asArr(x.packet.cast)) addF(c); for (const it of asArr(x.packet.axes?.E)) addF(it.key); }
	const ph = s => s.length >= 4 ? s.replace(/(.)\1+/g, '$1') : s, sFam = new Map(), rawIdx = new Map();
	raws.forEach((r, i) => { rawIdx.set(r, i); const nk = normalizeKey(r); if (nk && !rawIdx.has(nk)) rawIdx.set(nk, i); });
	const nodes = raws.map(raw => {
	const bi = extractBilingualNameParts(raw), parts = bi ? [bi.primary, bi.secondary] : [stripEntityTitles(raw)];
	const ko = parts.find(x => /[가-힣]/.test(x)) || '', display = ko || parts[0] || raw, sk = ko ? getKoreanShortName(ko) : '', sigs = new Set([normalizeKey(raw)]);
	if (sk) { const f = sFam.get(sk) || new Set(); f.add(ko.slice(0, ko.length - sk.length)); sFam.set(sk, f); }
	for (const p of parts) {
	const nk = normalizeKey(p), id = normalizeIdentityToken(p), rm = romanizeHangulText(p);
	if (nk) sigs.add(nk); if (id) { sigs.add(id); if (!ko && id.length >= 4) sigs.add('r:' + ph(id)); }
	if (rm.length >= 3) { sigs.add('r:' + rm); sigs.add('r:' + ph(rm)); }
	const sp = p.split(/[\s·・]+/).map(normalizeIdentityToken).filter(x => x.length >= 2);
	if (sp.length >= 2) for (const j of [sp.join(''), sp[sp.length - 1] + sp[0]]) { sigs.add(j); sigs.add('r:' + ph(j)); }
	}
	return { display, parts, ko, sk, sigs };
	});
	const par = nodes.map((_, i) => i), find = i => (par[i] === i ? i : (par[i] = find(par[i]))), own = new Map();
	nodes.forEach((nd, i) => {
	if (nd.sk && sFam.get(nd.sk)?.size === 1) { nd.uSk = nd.sk; nd.sigs.add(normalizeKey(nd.sk)); const sr = romanizeHangulText(nd.sk); if (sr.length >= 3) { nd.sigs.add('r:' + sr); nd.sigs.add('r:' + ph(sr)); } }
	else if (!nd.ko) for (const tok of nd.parts[0].split(/[\s·・-]+/).map(normalizeIdentityToken)) if (tok.length >= 3) nd.sigs.add('r:' + ph(tok));
	for (const sg of nd.sigs) { const pv = own.get(sg); if (pv === undefined) own.set(sg, i); else if (!sg.startsWith('r:') || Boolean(nodes[pv].ko) !== Boolean(nd.ko) || (!nodes[pv].ko && !nd.ko)) par[find(i)] = find(pv); }
	});
	for (const grp of asArr(equivGroups)) {
	let first = -1;
	for (const item of asArr(grp)) {
	const sub = splitSubjectAspect(item).sub;
	const idx = rawIdx.get(sub) ?? rawIdx.get(normalizeKey(sub));
	if (idx !== undefined) { if (first < 0) first = idx; else par[find(idx)] = find(first); }
	}
	}
	const grps = new Map(); nodes.forEach((nd, i) => { const r = find(i); if (!grps.has(r)) grps.set(r, []); grps.get(r).push(nd); });
	const a2c = new Map(), cDisp = new Map(), cAlts = new Map(), dSc = s => (/[가-힣]{3,4}/.test(s) ? 40 : /[가-힣]/.test(s) ? 30 : /[A-Z]/.test(s) ? 20 : 10) + Math.min(12, s.length) - ((CARD_SUBTITLE_SEP_RE.test(s) || (/\([^()]+\)\s*$/.test(s) && !extractBilingualNameParts(s))) ? 40 : 0);
	for (const g of grps.values()) {
	const best = [...g].sort((a, b) => dSc(b.display) - dSc(a.display))[0], c = normalizeKey(best.display), sf = new Set([best.display]);
	cDisp.set(c, best.display);
	for (const nd of g) { for (const p of nd.parts) if (p) sf.add(p); if (nd.uSk) sf.add(nd.uSk); for (const sg of nd.sigs) a2c.set(sg.startsWith('r:') ? sg.slice(2) : sg, c); }
	cAlts.set(c, [...sf]);
	}
	const canonOf = raw => { const sub = splitSubjectAspect(raw).sub, nk = normalizeKey(sub); if (!nk) return ''; const id = normalizeIdentityToken(sub), rm = romanizeHangulText(sub); return a2c.get(nk) || a2c.get(id) || (id.length >= 4 && a2c.get(ph(id))) || (rm && a2c.get(rm)) || nk; };
	const resolveKey = rk => { const { sub, aspect } = splitSubjectAspect(rk), c = canonOf(sub); return !c ? normalizeKey(rk) : (aspect ? `${c}.${normalizeKey(aspect)}` : c); };
	const toPlainObject = () => { const o = {}; for (const [c, ls] of cAlts) { const d = cDisp.get(c) || c; for (const a of ls) if (normalizeKey(a) !== normalizeKey(d)) o[a] = d; } return o; };
	return { canonOf, resolveKey, displayOf: c => cDisp.get(c) || c, aliasesOf: c => cAlts.get(c) || [c], canons: () => [...cAlts.keys()], toPlainObject };
};
const EMO_NEG_KO = '않|안 |안하|안 해|못|없|아니|별로|전혀|절대'.split('|'), EMO_NEG_JA = 'ない|じゃない|ではない|ません|ぬ|ず|なかった'.split('|');
const EMO_NEG_EN_RE = /\b(?:not|no|never|neither|hardly|barely|cannot|can't|don't|doesn't|didn't|won't|isn't|aren't)\b/i;
const EMO_CONTRAST = '지만|는데|그러나|하지만|근데|다만|but|however|though|although|yet|still|けど|けれど|しかし|でも|ただ'.split('|');
const EMO_PRIO = ['affection', 'joy', 'sadness', 'fear', 'surprise', 'anger', 'disgust'];
const EMO_LEX = [
	['affection', 1.2, '애틋|다정|따뜻|포근|소중|아끼|그리워|보고 싶|보고싶|안아|껴안|손잡|키스|사랑|설레|두근|애정|위로|집착|울컥|tender|affection|longing|cherish|gentle|caring|hug|embrace|love|fond|切な|愛し|恋し|会いた|抱きし|優し|大切'],
	['joy', 1.0, '기쁘|행복|좋아|웃|미소|즐거|후련|벅차|안도|happy|joy|glad|smile|laugh|delighted|relieved|嬉し|幸せ|好き|笑|楽しい'],
	['sadness', 1.0, '슬프|우울|눈물|먹먹|허전|쓸쓸|비참|sad|depressed|tears|cry|hollow|heartbroken|grief|悲し|つら|辛い|涙|泣|寂し'],
	['anger', 0.9, '화나|분노|짜증|열받|살기|격분|울분|angry|furious|rage|annoyed|livid|resentful|怒|腹立|苛立|むかつ'],
	['fear', 1.0, '무서|두려|공포|불안|서늘|오싹|섬뜩|겁|scared|afraid|fear|anxious|terrified|dread|怖|恐|不安|怯え|震え'],
	['surprise', 0.9, '놀라|충격|깜짝|경악|당혹|멍해|surprised|shocked|astonished|startled|stunned|驚|びっくり|ショック'],
	['disgust', 1.0, '역겨|혐오|싫어|질색|메스껍|불쾌|disgusted|hate|loathe|gross|repulsed|嫌|気持ち悪|吐き気|最悪']
].map(([k, w, s]) => [k, w, s.split('|')]);
const analyzeEmotionLite = text => {
	const low = lc(text);
	if (!low) return { dominant: 'neutral', intensity: 0, scores: {} };
	const sc = { affection: 0, joy: 0, sadness: 0, anger: 0, fear: 0, surprise: 0, disgust: 0 };
	let tot = 0;
	for (const [emo, w, words] of EMO_LEX) for (const wd of words) {
	const asc = /^[a-z ]+$/.test(wd);
	for (let i = low.indexOf(wd); i !== -1; i = low.indexOf(wd, i + 1)) {
	if (asc && ((i > 0 && /[a-z]/.test(low[i - 1])) || (i + wd.length < low.length && /[a-z]/.test(low[i + wd.length])))) continue;
	const ctx = low.slice(Math.max(0, i - 10), Math.min(low.length, i + 10));
	if (EMO_NEG_KO.some(n => ctx.includes(n)) || EMO_NEG_JA.some(n => ctx.includes(n)) || EMO_NEG_EN_RE.test(ctx)) continue;
	const left = low.slice(Math.max(0, i - 40), i);
	let cp = -1;
	for (const m of EMO_CONTRAST) { const p = left.lastIndexOf(m); if (p > cp) cp = p; }
	const d = cp < 0 ? 99 : left.length - cp, v = w * (d <= 16 ? 1.2 : d <= 36 ? 1.1 : 1);
	sc[emo] += v; tot += v;
	}
	}
	if (sc.affection > 0) { if (sc.anger > 0 && sc.affection >= sc.anger) sc.anger = Math.max(0, sc.anger - sc.affection * 0.75); sc.joy += sc.affection * 0.35; sc.sadness += sc.affection * 0.25; }
	if (sc.fear > 0 && sc.anger > 0) sc.surprise += Math.min(sc.fear, sc.anger) * 0.18;
	if (sc.sadness > 0 && sc.affection > 0) sc.affection += sc.sadness * 0.12;
	const dom = Object.entries(sc).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || EMO_PRIO.indexOf(a[0]) - EMO_PRIO.indexOf(b[0]))[0];
	const vals = Object.values(sc).filter(v => v > 0).sort((a, b) => b - a), div = vals.length >= 2 ? Math.min(0.15, (vals[1] / Math.max(vals[0], 0.001)) * 0.15) : 0;
	return { dominant: dom ? dom[0] : 'neutral', intensity: Number(Math.min(1, tot / 5 + div).toFixed(3)), scores: sc };
};
const analyzeUserIntentLite = userMsg => {
	const t = trim(userMsg);
	if (!t) return { type: 'empty', confidence: 1 };
	if (/아\s*미안|잘못\s*(?:말했|적었|썼)|아니\s*그게\s*아니라|정정할게|oh\s*sorry\b|my\s*(?:bad|mistake)\b|i\s*meant\b|no\s*,?\s*that'?s\s*not/i.test(t)) return { type: 'mistake', confidence: 0.85 };
	if (/사실은\s*.+인\s*거야|알고\s*보니\s*.+|(?:세계관|설정)\s*(?:바꿔|바꾸|변경|수정)|이제부터\s*.+|.+[이가]\s*아니라\s*.+|actually\s+.+\bis\b|turns?\s*out\b|change\s+(?:the\s+)?(?:world|setting)|from\s+now\s+on\b|it'?s\s+not\s+.+\bbut\b/i.test(t)) return { type: 'explicit_change', confidence: 0.9 };
	if (/새로운\s*.+|처음\s*(?:보는|듣는)\s*.+|.+라는\s*(?:것이|존재가|장소가)\s*있|first\s*time\s*(?:seeing|hearing)|there\s+(?:is|are|exists?)\s+a\s+new\b/i.test(t)) return { type: 'implicit_expand', confidence: 0.65 };
	return { type: 'narrative', confidence: 0.5 };
};
const buildMemoryLifecycle = (active, activeEps = [], latestSt = null, activeLoc = '', aliasIdx = null, pruneStale = true) => {
	const aliases = aliasIdx || buildEntityAliasIndex(active, activeEps);
	const activePosById = new Map(active.map((r, i) => [r.id, i]));
	const latestTurnIdx = active.reduce((mx, r) => (r.origin === 'live' && r.turnIdx > mx ? r.turnIdx : mx), 0);
	const latestActivePosByKey = { E: new Map(), W: new Map(), P: new Map() }, latestBySubject = { E: new Map(), W: new Map() }, resolved = [];
	const addRes = (arr, turnIdx, origin, summary = '') => { for (const res of asArr(arr)) { const norm = normalizeKey(res); if (norm) resolved.push({ turnIdx, origin, text: res, norm, summary }); } };
	for (let aPos = 0; aPos < active.length; aPos += 1) {
	const r = active[aPos], p = r.packet;
	if (r.muted || !hasValidPacket(p)) continue;
	for (const ax of ['E', 'W', 'P']) for (const it of (p.axes?.[ax] || [])) {
	const nk = ax === 'E' ? aliases.resolveKey(it.key) : normalizeKey(it.key);
	if (nk) latestActivePosByKey[ax].set(nk, aPos);
	const sub = ax === 'E' ? aliases.canonOf(it.key) : (ax === 'W' ? subjectOfKey(nk) : '');
	if (sub) latestBySubject[ax].set(sub, { aPos, turnIdx: r.turnIdx, rec: r, key: it.key, normKey: nk, rawLine: formatAxisItem(it) });
	}
	addRes(p.resolved, r.turnIdx, r.origin, p.s || '');
	}
	for (const ep of activeEps) if (!ep.muted) addRes(ep.packet?.resolved, ep.endTurnIdx, ep.origin, ep.packet?.s || '');
	const findResolver = (origin, turnIdx, it) => {
	const nk = normalizeKey(it?.key), nt = normalizeKey(it?.text), full = `${it?.key || ''} ${it?.text || ''}`.trim();
	return resolved.find(r => ((r.origin === 'live' && origin === 'inherited') || (r.origin === origin && r.turnIdx >= turnIdx)) && (
	r.norm === nk || (r.norm.length >= 4 && nt.includes(r.norm)) || (nk.length >= 4 && r.norm.includes(nk))
	|| textOverlapRatio(r.text, it?.text) >= 0.45 || (r.norm.length >= 4 && textOverlapRatio(r.text, full, 'g:') >= 0.5)
	)) || null;
	};
	const openHooks = [], seen = new Set();
	for (let aPos = active.length - 1; aPos >= 0 && openHooks.length < 8; aPos -= 1) {
	const r = active[aPos], p = r.packet;
	if (r.muted || !hasValidPacket(p)) continue;
	for (const it of (p.axes?.P || [])) {
	const nk = normalizeKey(it.key), dk = nk || normalizeKey(it.text);
	if (!dk || seen.has(dk) || (nk && latestActivePosByKey.P.get(nk) > aPos)) continue;
	if (findResolver(r.origin, r.turnIdx, it) || (pruneStale !== false && isStaleTransientPending(r, it, latestTurnIdx, latestSt, activeLoc))) continue;
	seen.add(dk);
	openHooks.push({ key: trim(it.key) || trim(it.text).slice(0, 24), text: trim(it.text), turnIdx: r.turnIdx, origin: r.origin, rec: r });
	if (openHooks.length >= 8) break;
	}
	}
	return { activePosById, latestTurnIdx, latestActivePosByKey, latestBySubject, resolvedEntries: resolved, findResolver, openHooks, aliasIdx: aliases };
};
const trimChatForInFlightReroll = (chat, messages) => {
	const chatMsgs = chatMsgsOf(chat);
	if (chatMsgs.length < 2 || !isArr(messages) || extractMessageRole(chatMsgs[chatMsgs.length - 1]) === 'user') return chat;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
	const m = messages[i], r = lc(m?.role);
	if (r === 'system' || (r === 'user' && isSyntheticUserMeta(m?.content))) continue;
	if ((r === 'assistant' || r === 'model') && !hasChatProvenance(m)) continue;
	const memo = r === 'user' ? msgMemo(m) : '';
	if (!memo) return chat;
	for (let k = chatMsgs.length - 2; k >= 0; k -= 1) {
	if (extractMessageRole(chatMsgs[k]) === 'user' && trim(chatMsgs[k]?.chatId) === memo) {
	return { ...chat, message: chatMsgs.slice(0, k + 1) };
	}
	}
	return chat;
	}
	return chat;
};
// ═══════════════════════════════════════════════════════════════════════
// [08] L0 / L1 Archivist Prompts & Embedding Inputs
// ═══════════════════════════════════════════════════════════════════════
const PKT_FLAT_RULE = 'Output ONLY the flat packet lines below (no preamble, no markdown code fence):';
const PKT_DIR_RULE = 'explicit Actor -> Action -> Target with proper nouns (who did what to whom)';
const packetSpecLines = mode => {
	const inl = mode === 'inline', ep = mode === 'ep';
	return ep ? [
	`S: 3-5 sentences summarizing major plot events & outcomes in past tense using ${PKT_DIR_RULE} (NO pronouns; never omit perpetrator or target)`,
	'LOC: key locations visited | CAST: key characters involved',
	'E: character_name | consolidated state, relationship, or inventory change across this episode',
	'W: place_or_element | established or updated world fact',
	`N: topic | key plot reveal, oath, or turning point with ${PKT_DIR_RULE}`,
	'P: goal_or_hook | ONLY hooks still unresolved at the END of this episode (omit fulfilled/expired ones)',
	'RESOLVED: comma-separated prior P hooks/quests completed in this episode (omit if none)'
	] : [
	`S: 1-2 sentence concise summary of this turn (state ${PKT_DIR_RULE})`,
	`LOC: current location | TIME: in-story time or change as written${inl ? ' (e.g. 밤, 14:30, 다음날 아침, 2026-03-15 (토), 제국력 412년 3월 1일, 유지)' : ''} | CAST: characters present`,
	'CAL: (optional; ONLY for non-Gregorian/custom calendar) name | 월:spec | 요일:list',
	`E: character_name | state, relationship, or inventory change (use Subject.Aspect key${inl ? '; 0-3 lines' : ''})`,
	`W: place_or_element | world or scene fact${inl ? ' (0-2 lines)' : ''}`,
	`N: topic | completed event, reveal, or secret in past tense with ${PKT_DIR_RULE} (anchor relative times to story date; put open promises in P${inl ? '; 0-2 lines' : ''})`,
	`P: goal_or_hook | durable unresolved promise, deadline, or quest ONLY (${inl ? '0-2 lines; ' : ''}omit 1-turn waiting/reply/movement beats; state date/time if time-bound)`,
	'RESOLVED: comma-separated prior P hooks/tasks completed in this turn (omit if none)'
	];
};
const fmtOpenHooks = (hooks, hdr) => hooks?.length ? `${hdr}\n${hooks.slice(0, 8).map(h => `- ${h.key}: ${h.text.slice(0, 80)}`).join('\n')}` : '';
const buildInlinePacketGuide = (cfg, openHooks = []) => [
	'[ARAYA_PACKET_GUIDE]',
	`At the very end of your response, append a hidden memory packet in this exact flat format (${langInstruction(cfg.packetLang)}):`,
	'<!-- ARAYA_PKT', ...packetSpecLines('inline'),
	...(openHooks?.length ? [`Open P keys (copy into RESOLVED if completed/cancelled): ${openHooks.slice(0, 8).map(h => h.key).join(', ')}`] : []),
	'-->', '[/ARAYA_PACKET_GUIDE]'
].join('\n');
const buildLlmPacketMessages = (turn, prevAnchor, cfg, openHooks = [], knownIds = null) => {
	const sys = ['You are a precise narrative memory archivist.', `Extract ONLY facts directly grounded in the provided turn. ${langInstruction(cfg.packetLang)}`, 'Use canonical proper names for known protagonists even when dialogue uses role titles (e.g. 손님/선배) or prose uses pronouns (그/그녀); keep newly met NPCs strictly separate from existing characters.', PKT_FLAT_RULE, ...packetSpecLines('llm'), 'Omit empty axes except S and LOC.'].join('\n');
	const idLine = [knownIds?.personaName ? `Protagonist/User: ${knownIds.personaName}` : '', knownIds?.charName ? `Main Character: ${knownIds.charName}` : ''].filter(Boolean).join(' | ');
	const parts = [idLine ? `[KNOWN NAMES — use canonical name when identifiable; NEVER merge a new NPC with Main Character]\n${idLine}` : '', prevAnchor ? `[PREVIOUS SCENE ANCHOR]\n${prevAnchor}` : '', fmtOpenHooks(openHooks, '[OPEN P HOOKS — copy matching key into RESOLVED if completed/cancelled/expired in this turn]'), `[USER INPUT]\n${turn.cleanU || '(none)'}`, `[ASSISTANT RESPONSE]\n${turn.cleanA || '(none)'}`].filter(Boolean);
	return [{ role: 'system', content: sys }, { role: 'user', content: parts.join('\n\n') }];
};
const buildEmbeddingInput = record => {
	const p = record.packet || emptyPacket('none'), lines = [], tDisp = record.computedTime?.display || p.time || '';
	if (p.s) lines.push(`S: ${p.s}`);
	if (p.loc || tDisp || p.cast?.length) lines.push(sceneMetaLine(p, tDisp));
	pushAxisLines(lines, p);
	const rawSnippet = `${record.cleanU ? 'U: ' + record.cleanU : ''}\n${record.cleanA ? 'A: ' + record.cleanA : ''}`.trim().slice(0, 1800);
	return (lines.length ? lines.join('\n') + '\n---\n' : '') + rawSnippet;
};
const computeEpisodeTimeRange = turnRecs => {
	const times = (turnRecs || []).map(r => trim(r?.computedTime?.display || r?.packet?.time)).filter(t => t && t !== '불명');
	if (!times.length) return '';
	const first = times[0], last = times[times.length - 1];
	return first === last ? first : `${first} ~ ${last}`;
};
const buildEpisodeResumMessages = (turnRecs, prevEpisodes = [], cfg = DEFAULT_CFG, openHooks = []) => {
	const sys = ['You are a macro narrative archivist consolidating a multi-turn episode into ONE concise episode memory.', `Merge routine actions into overarching plot arcs. ${langInstruction(cfg.packetLang)}`, PKT_FLAT_RULE, ...packetSpecLines('ep')].join('\n');
	const parts = [];
	const prev = (prevEpisodes || []).slice(-2);
	if (prev.length) {
	parts.push('[PREVIOUS ARCS (reference only — do NOT repeat already covered background unless status changed)]\n' +
	prev.map(e => `- [EP${e.seq}${e.timeRange ? ` · ${e.timeRange}` : ''}] ${e.packet?.s || ''}`).join('\n'));
	}
	const oh = fmtOpenHooks(openHooks, '[OPEN P HOOKS BEFORE THIS EPISODE — record any fulfilled/expired ones in RESOLVED]');
	if (oh) parts.push(oh);
	const tr = computeEpisodeTimeRange(turnRecs);
	const t0 = turnRecs[0]?.turnIdx ?? 0, t1 = turnRecs[turnRecs.length - 1]?.turnIdx ?? t0;
	parts.push(`[TURN SPAN: T${t0 + 1}~T${t1 + 1}${tr ? ` · ${tr}` : ''}]`);
	const useRaw = cfg.resumInputMode === 'raw';
	const logLines = turnRecs.map(rec => {
	const p = rec.packet, td = rec.computedTime?.display || p?.time || '-';
	const hdr = `[T${rec.turnIdx + 1} · ${td}${p?.loc ? ` · ${p.loc}` : ''}]`;
	if (!useRaw && hasValidPacket(p)) {
	const ax = AXES.flatMap(a => (p.axes?.[a] || []).map(it => `${a}:${it.key}=${it.text}`));
	return `${hdr} S:${p.s || '-'}${ax.length ? ' | ' + ax.join(' ; ') : ''}`;
	}
	const snip = `${rec.cleanU ? 'U:' + rec.cleanU.slice(0, 180) : ''} / ${rec.cleanA ? 'A:' + rec.cleanA.slice(0, 270) : ''}`.trim();
	return `${hdr} ${snip}`;
	});
	parts.push(`[EPISODE LOG]\n${logLines.join('\n')}`);
	return [{ role: 'system', content: sys }, { role: 'user', content: parts.join('\n\n') }];
};
const buildEpisodeEmbeddingInput = ep => {
	const p = ep?.packet || emptyPacket('llm'), lines = [];
	if (ep?.timeRange || p.loc || p.cast?.length) lines.push(sceneMetaLine(p, ep?.timeRange));
	if (p.s) lines.push(`S: ${p.s}`);
	pushAxisLines(lines, p);
	if (p.resolved?.length) lines.push(`RESOLVED: ${p.resolved.join(', ')}`);
	return lines.join('\n').slice(0, 2400);
};
const ARAYA_BLOCK_RE = /<ARAYA_MEMORY\b([^>]*)>\r?\n([\s\S]*?)\r?\n<\/ARAYA_MEMORY>/;
const ARCHIVE_ATTR_RE = /role\s*=\s*["']archive["']/i;
const reconcileFooterContractMessages = (messages, cfg = DEFAULT_CFG) => {
	if (cfg?.postReconcileFooter === false || !isArr(messages) || !messages.length) return asArr(messages);
	const hasLeave = messages.some(m => isStr(m?.content) && /(?:\[LEAVE FINAL EXECUTION CHECK\b|<statusdata>)/i.test(m.content) && /(?:STEP 3\s*—\s*CHARACTER-CARD STATUS LINE|LEAVE HUD)/i.test(m.content));
	if (!hasLeave) return messages;
	const rep = 'Place the entire side-write memory packet at the very bottom AFTER </statusdata> and any character-card status line.';
	const endRep = 'FINAL CONTENT MUST END WITH THE MEMORY PACKET AFTER </statusdata> AND ANY STATUS LINE';
	return messages.map(m => {
	if (!m || m.role !== 'system' || m.cache_control || !isStr(m.content) || !/<\/?statusdata>/i.test(m.content) || !/(?:HAYAKU|ARAYA_PKT|\[ARAYA_PACKET_GUIDE\])/i.test(m.content)) return m;
	const s1 = m.content.replace(/IMMEDIATELY BEFORE <\/statusdata>\.\s*FINAL CONTENT MUST END WITH:\s*<\/statusdata>/gi, rep)
	.replace(/(?:place|emit|output|put|append)\b[^.\n]*?\binside\s*<statusdata>[^.\n]*?<\/statusdata>/gi, rep);
	const next = s1 === m.content ? m.content.replace(/FINAL CONTENT MUST END WITH:\s*<\/statusdata>/gi, endRep) : s1;
	return next === m.content ? m : { ...m, content: next };
	});
};
const repairFalseNativeIsolation = (inner, charAliases, charLoreBody) => {
	const m = /(?:^|\n)\[CHARACTER ISOLATION\](?:\r?\n[ \t]*-[^\n]*)*(?=\r?\n|$)/.exec(inner);
	if (!m) return null;
	const sec = m[0], koRe = /메인 캐릭터\((.+?)\)는 현재 현장에 부재함\. 현장 인물\((.+?)\)은 .+?와 완전히 별개인 독립 인격체임\.(?: 현장의 '([^'\n]+)'은\(는\) (.+?) 동일 인물임\.)?/;
	const enRe = /Off-scene lock: (.+?) is NOT in the active scene\. (.+?) is an independent character(?:; '([^'\n]+)' is (.+?))?\.(?=[ \t]*(?:\r?\n|$))/;
	const koM = koRe.exec(sec), caps = koM || enRe.exec(sec);
	if (!caps) return null;
	const ko = Boolean(koM), absent = trim(caps[1]), onScene = trim(caps[2]), roleLbl = caps[3] ? trim(caps[3]) : '', roleWho = caps[4] ? trim(caps[4]) : '';
	const stripP = s => str(s).replace(/\s*\([^()\n]*\)\s*/g, '').trim();
	const pNames = [], addN = s => { const t = trim(s); if (t.length >= 2 && !pNames.some(x => lc(x) === lc(t))) pNames.push(t); };
	addN(absent); const bare = stripP(absent); addN(bare);
	for (const pm of absent.matchAll(/\(([^()\n]*)\)/g)) addN(pm[1]);
	for (const pt of bare.split(CARD_SUBTITLE_SEP_RE)) addN(pt);
	if (pNames.some(n => charAliases.some(a => lc(a) === lc(n)))) for (const a of charAliases) addN(a);
	const isPrim = n => { const cl = lc(stripP(n)), rw = lc(trim(n)); return pNames.some(a => lc(a) === cl || lc(a) === rw); };
	const castM = /^\[ACTIVE SCENE\]\r?\n[^\n]*\|\s*CAST:\s*([^|\r\n]+)/m.exec(inner);
	if (!castM) return null;
	const mainOn = stripP(castM[1]).split(/[,·]/).map(trim).find(t => t && isPrim(t));
	if (!mainOn) return null;
	const cleanedOn = absent.includes(', ') ? onScene.split(absent).join('') : onScene;
	const genuine = [];
	for (const rw of cleanedOn.split(', ')) {
	const cl = stripP(rw);
	if (!cl || isPrim(rw) || (charLoreBody && charLoreBody.includes(cl)) || (roleWho && cl === roleWho) || genuine.some(g => lc(g) === lc(cl))) continue;
	genuine.push(cl);
	}
	const lines = [];
	if (genuine.length) lines.push(ko ? `- 다중 인물 분리: 현장의 ${genuine.join(', ')}은(는) ${mainOn} 카드 설정 밖의 독립 인물임. ${mainOn}의 말투·욕설·신체 반응·기억·전용 에셋을 ${genuine.join(', ')}에게 섞지 말고 각자의 호칭과 어조(존댓말/반말)를 엄격히 분리할 것.` : `- Multi-cast lock: ${genuine.join(', ')} is distinct from ${mainOn}. Keep each character's speech register, habits, memories, and assets strictly separate.`);
	if (roleLbl && roleWho) lines.push(ko ? `- 호칭 연속성: 현장의 '${roleLbl}'은(는) ${roleWho} 동일 인물임.` : `- Alias continuity: '${roleLbl}' is ${roleWho}.`);
	const rep = lines.length ? `[CHARACTER ISOLATION]\n${lines.join('\n')}` : '';
	const start = m.index + (sec.startsWith('\n') ? 1 : 0);
	return (inner.slice(0, start) + rep + inner.slice(m.index + sec.length)).replace(/\n{3,}/g, '\n\n').trim();
};
const postSanitizeMemoryMessages = (messages, cfg = DEFAULT_CFG) => {
	if (!isArr(messages) || !messages.length) return asArr(messages);
	const pruneOn = cfg?.postPruneStaleHooks !== false, isoOn = cfg?.postIsolateSceneEntities !== false;
	if (!pruneOn && !isoOn) return messages;
	let sawU = false, asstTurn = 0, idInfo = null;
	for (const m of messages) {
	if (!m) continue;
	if (m.role === 'user') sawU = true; else if (m.role === 'assistant' && sawU) asstTurn += 1;
	}
	return messages.map(m => {
	if (!m || m.role !== 'system' || m.cache_control || !isStr(m.content) || !m.content.includes('<ARAYA_MEMORY')) return m;
	const bm = ARAYA_BLOCK_RE.exec(m.content);
	if (!bm || ARCHIVE_ATTR_RE.test(bm[1] || '')) return m;
	let inner = bm[2];
	if (pruneOn && inner.includes('[AXIS SUMMARY]')) {
	let maxT = asstTurn;
	for (const tm of inner.matchAll(/(?:\[T(\d+)\b[^\]]*\]|\bNOW:\s*T(\d+)\b)/g)) maxT = Math.max(maxT, +(tm[1] || tm[2] || 0));
	const aStart = inner.indexOf('[AXIS SUMMARY]'), nxtM = /\n\[(?:ACTIVE SCENE|ACTIVE CAST|OPEN HOOKS|STORY ARCS|PAST EPISODES)\]/.exec(inner.slice(aStart + 14));
	const aEnd = nxtM ? aStart + 14 + nxtM.index : inner.length, aSeg = inner.slice(aStart, aEnd);
	const pm = /(?:^|\n)\[P\]\r?\n([\s\S]*?)(?=\n\[(?:E|W|N|P)\]|$)/.exec(aSeg);
	if (pm) {
	let pruned = false; const kept = [];
	for (const ln of pm[1].split(/\r?\n/)) {
	const im = /^\s*-\s*\[T(\d+)\b[^\]]*\]\s*(.+)$/.exec(ln);
	if (im && maxT - (+im[1] || 0) >= 3 && TRANSIENT_P_RE.test(im[2]) && !DURABLE_P_RE.test(im[2])) { pruned = true; continue; }
	if (ln.trim()) kept.push(ln);
	}
	if (pruned) {
	const pRep = kept.length ? `${pm[0].startsWith('\n') ? '\n' : ''}[P]\n${kept.join('\n')}` : '';
	let nextAx = aSeg.slice(0, pm.index) + pRep + aSeg.slice(pm.index + pm[0].length);
	if (!/\n?\[(?:E|W|N|P)\]\r?\n/.test(nextAx)) nextAx = '';
	inner = (inner.slice(0, aStart) + nextAx + inner.slice(aEnd)).replace(/\n{3,}/g, '\n\n').trim();
	}
	}
	}
	if (isoOn && inner.includes('[CHARACTER ISOLATION]')) {
	idInfo ||= extractPromptIdentities(messages);
	const aliases = [idInfo.charName, idInfo.charBaseName, idInfo.charBilingual, idInfo.charDeclaredName, ...(idInfo.charExtraAliases || [])].filter(Boolean);
	const fixed = repairFalseNativeIsolation(inner, aliases, idInfo.charLoreBody);
	if (fixed !== null) inner = fixed;
	}
	if (inner === bm[2]) return m;
	const repBlk = `<ARAYA_MEMORY${bm[1] || ''}>\n${inner}\n</ARAYA_MEMORY>`;
	return { ...m, content: m.content.slice(0, bm.index) + repBlk + m.content.slice(bm.index + bm[0].length) };
	});
};
const escHtml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// ═══════════════════════════════════════════════════════════════════════
// [09] Plugin Runtime, Chunked Store, Context Cutter, Recall & Viewer UI
// ═══════════════════════════════════════════════════════════════════════
function createPluginRuntime(injectedApi = null, injectedDoc = null) {
const getApi = () => injectedApi || STARTUP_API || globalScope.Risuai || globalScope.risuai || globalScope.RisuAI || null;
const getDoc = () => injectedDoc || (typeof document !== 'undefined' ? document : null);
const charCache = new Map();
const chatOwner = new Map();
const moduleRegexCache = new Map();
const cbsCache = new Lru(2000);
const queryEmbCache = new Lru(64);
const vectorMemo = new Lru(4096);
const cutWritten = new Map();
const syncBackoff = new Map();
const autoSyncInFlight = new Set();
const pendingCatchup = new Map();
let localStoragePromise = null;
let cutMode = null; // 'var' | 'literal'
const cutByChat = new Map();
let lastChatKey = '', lastChatIdx = '', lastIdxProbe = 0, probeInFlight = false;
let modelReqActiveUntil = 0;
const state = {
	started: false,
	unloaded: false,
	cfg: { ...DEFAULT_CFG },
	chatOverrides: new Map(),
	chatsCache: new Map(),
	inFlightSelfLlm: false,
	llmQueue: Promise.resolve(),
	activeJob: null, autoJob: null,
	stats: { handledModelRequests: 0, ignoredRequests: {}, lastRecall: null },
	syncStatus: {},
	ui: {
	open: false, activeTab: 'viewer', scope: 'global',
	filterMode: 'active', searchQuery: '', expandedId: '', pendingFileMode: 'migrate',
	srDraft: null, srPreview: null, srScan: null, srStatus: '',
	favOnly: false, limit: 80, editingId: '', secs: {}, armed: null, undo: null
	},
	handles: { beforeReq: null, afterReq: null, display: null, process: null, chatOutput: null }
};
const storage = () => getApi()?.pluginStorage || null;
const localVecStorage = async () => {
	const api = getApi();
	if (!api) return null;
	if (isFn(api.getLocalPluginStorage)) {
	localStoragePromise ||= api.getLocalPluginStorage().catch(() => null);
	const ls = await localStoragePromise;
	if (ls) return ls;
	}
	return storage();
};
const chatCfgKey = k => `${STORAGE_PREFIX}c:${k}:cfg`;
const manifestKey = k => `${STORAGE_PREFIX}c:${k}:manifest`;
const chunkKey = (k, cid) => `${STORAGE_PREFIX}c:${k}:chunk:${cid}`;
const vecKey = (k, cid) => `${STORAGE_PREFIX}c:${k}:vec:${cid}`;
const episodesKey = k => `${STORAGE_PREFIX}c:${k}:episodes`;
const epVecKey = k => `${STORAGE_PREFIX}c:${k}:epvec`;
const normalizeCfg = raw => {
	const out = { ...DEFAULT_CFG, ...(raw || {}) };
	if (out.packetMode === 'inline_fallback') { out.packetMode = 'inline'; out.autoSyncEnabled = true; }
	if (raw?.autoFallbackLlm === true && raw?.autoSyncEnabled === undefined) out.autoSyncEnabled = true;
	delete out.autoFallbackLlm;
	if (out.sourceRules && typeof out.sourceRules === 'object') {
	try { out.sourceRules = normalizeSourceRules(out.sourceRules); } catch (_) { out.sourceRules = null; }
	} else out.sourceRules = null;
	return out;
};
const cleanPatch = patch => {
	const p = { ...(patch || {}) };
	if (p.filterTags !== undefined && p.sourceRules === undefined) p.sourceRules = null;
	return p;
};
const loadCfg = async () => {
	const st = storage();
	if (!st) return state.cfg;
	try {
	const saved = await st.getItem(CFG_KEY);
	if (saved && typeof saved === 'object') state.cfg = normalizeCfg(saved);
	} catch (_) {}
	return state.cfg;
};
const saveCfg = async patch => {
	state.cfg = normalizeCfg({ ...state.cfg, ...cleanPatch(patch) });
	queryEmbCache.clear();
	await storage()?.setItem(CFG_KEY, state.cfg);
	return state.cfg;
};
const loadChatOverride = async chatKey => {
	if (state.chatOverrides.has(chatKey)) return state.chatOverrides.get(chatKey);
	const st = storage();
	let ov = {};
	if (st) {
	try {
	const saved = await st.getItem(chatCfgKey(chatKey));
	if (saved && typeof saved === 'object') ov = saved;
	} catch (_) {}
	}
	state.chatOverrides.set(chatKey, ov);
	return ov;
};
const getEffectiveCfg = async chatKey => chatKey ? normalizeCfg({ ...state.cfg, ...(await loadChatOverride(chatKey)) }) : { ...state.cfg };
const saveChatCfg = async (chatKey, patch) => {
	const ov = { ...(await loadChatOverride(chatKey)), ...cleanPatch(patch) };
	state.chatOverrides.set(chatKey, ov);
	queryEmbCache.clear();
	await storage()?.setItem(chatCfgKey(chatKey), ov);
	return getEffectiveCfg(chatKey);
};
const clearChatCfg = async chatKey => {
	state.chatOverrides.set(chatKey, {});
	queryEmbCache.clear();
	await storage()?.removeItem(chatCfgKey(chatKey));
};
const liteChar = char => !char ? null : ({
	chaId: char.chaId, name: char.name,
	customscript: char.customscript, customScripts: char.customScripts, modules: char.modules
});
const rememberChar = (char, chatId = '') => {
	const lite = liteChar(char);
	if (lite?.chaId) {
	charCache.set(String(lite.chaId), { char: lite, at: Date.now() });
	if (chatId) chatOwner.set(String(chatId), String(lite.chaId));
	}
	return lite;
};
const charForChat = async (ci, chatObj, fresh = false) => {
	const api = getApi(), chatId = String(chatObj?.id || ''), ownerId = chatId ? chatOwner.get(chatId) : '';
	const cached = ownerId ? charCache.get(ownerId) : null;
	if (!fresh && cached && Date.now() - cached.at < CHAR_TTL_MS) return cached.char;
	let rawChar = isFn(api?.getCharacterFromIndex) ? await api.getCharacterFromIndex(ci).catch(() => null) : null;
	if (!rawChar && isFn(api?.getCharacter)) rawChar = await api.getCharacter().catch(() => null);
	return rawChar ? rememberChar(rawChar, chatId) : null;
};
const makeChatKey = (charObj, chatObj, ci = 0, chi = 0) => {
	const rawKey = (charObj?.chaId && chatObj?.id)
	? `${charObj.chaId}_${chatObj.id}`
	: (chatObj?.id || `${charObj?.chaId || charObj?.name || 'char'}_${ci}_${chi}`);
	return fnv1a64(rawKey).slice(0, 12);
};
const resolveCurrentChatScope = async (fresh = false) => {
	const api = getApi();
	if (!api) return { chatKey: 'default', label: 'Default Chat', chat: null, char: null };
	let ci = 0, chi = 0;
	try {
	const [a, b] = await Promise.all([
	isFn(api.getCurrentCharacterIndex) ? api.getCurrentCharacterIndex() : 0,
	isFn(api.getCurrentChatIndex) ? api.getCurrentChatIndex() : 0
	]);
	ci = Number(a) || 0; chi = Number(b) || 0;
	} catch (_) {}
	let chatObj = isFn(api.getChatFromIndex) ? await api.getChatFromIndex(ci, chi).catch(() => null) : null;
	const charObj = await charForChat(ci, chatObj, fresh);
	if (!chatObj && isFn(api.getCharacter)) {
	const fullChar = await api.getCharacter().catch(() => null);
	if (fullChar && isArr(fullChar.chats)) chatObj = fullChar.chats[chi] || fullChar.chats[0] || null;
	}
	lastChatKey = makeChatKey(charObj, chatObj, ci, chi); lastChatIdx = `${ci}:${chi}`;
	return { chatKey: lastChatKey, label: `${charObj?.name || 'Character'} #${chi + 1}`, chat: chatObj, char: charObj, charIdx: ci, chatIdx: chi };
};
const loadScopeCtx = async (fresh = true, sync = true, preScope = null) => {
	const scope = preScope || await resolveCurrentChatScope(fresh);
	const cfg = await getEffectiveCfg(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	if (sync) await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	return { scope, cfg, store };
};
const parseCBS = async (chatKey, text, opts = {}, fallbackCtx = {}) => {
	const src = String(text ?? '');
	if (!src || !src.includes('{{')) return src;
	const runVar = opts.runVar === true;
	const ck = runVar ? '' : `${chatKey}\u0000${opts.messageIndex ?? -1}\u0000${opts.role || ''}\u0000${fnv1a64(src)}`;
	if (ck) { const hit = cbsCache.get(ck); if (hit !== undefined) return hit; }
	const api = getApi();
	let res = '';
	if (isFn(api?.parseRisuChat)) {
	try {
	const out = await api.parseRisuChat(src, opts);
	res = isStr(out) ? out : String(out ?? '');
	} catch (_) { res = evalLightCbs(src, fallbackCtx); }
	} else res = evalLightCbs(src, fallbackCtx);
	if (ck) cbsCache.set(ck, res);
	return res;
};
const loadModuleRegex = async (chatKey, charObj, chatObj, force = false) => {
	if (!force && moduleRegexCache.has(chatKey)) return moduleRegexCache.get(chatKey);
	const out = [], api = getApi();
	try {
	if (isFn(api?.getDatabase)) {
	const db = await api.getDatabase(['modules', 'enabledModules']);
	if (db?.modules) {
	const enabled = new Set([...asArr(db.enabledModules), ...asArr(chatObj?.modules), ...asArr(charObj?.modules)]);
	for (const m of db.modules) if (m && enabled.has(m.id)) out.push(...editProcessOnly(m.regex || m.customScripts));
	}
	}
	} catch (_) {}
	moduleRegexCache.set(chatKey, out);
	return out;
};
const collectRegexEntries = async (scope, store, cfg, forceModRefresh = false) => {
	const chatUpload = isArr(store.manifest.chatRegex) && store.manifest.chatRegex.length > 0;
	const charList = chatUpload
	? editProcessOnly(store.manifest.chatRegex)
	: (cfg.useCharRegex ? editProcessOnly(scope.char?.customscript || scope.char?.customScripts) : []);
	const modList = cfg.useModuleRegex
	? await loadModuleRegex(scope.chatKey, scope.char, scope.chat, forceModRefresh)
	: [];
	const off = new Set(store.manifest.regexOff || []);
	const charSrc = chatUpload ? 'upload' : 'char';
	const activeEntries = [
	...charList.filter(e => !off.has(regexKey(charSrc, e))),
	...modList.filter(e => !off.has(regexKey('module', e)))
	];
	return { charList, modList, chatUpload, charSrc, activeEntries };
};
const prepareMessagesWithCbsRegex = async (scope, store, cfg, rawItems) => {
	const { activeEntries } = await collectRegexEntries(scope, store, cfg);
	const fallbackCtx = { charName: scope.char?.name || 'Character', personaName: 'User' };
	const cbsSync = s => evalLightCbs(s, fallbackCtx);
	const preppedScripts = [];
	for (const s of activeEntries) {
	const inPat = (s.ableFlag && s.flag.includes('<cbs>') && s.in.includes('{{')) ? await parseCBS(scope.chatKey, s.in, {}, fallbackCtx) : s.in;
	const groupDep = /\$(\d|&|<|`|\')/.test(s.out) && s.out.includes('{{');
	const outPat = (!groupDep && s.out.includes('{{')) ? await parseCBS(scope.chatKey, s.out, {}, fallbackCtx) : s.out;
	preppedScripts.push({ ...s, in: inPat, out: outPat, flag: s.flag.replace(/<cbs>/gi, '') });
	}
	const memo = store?.prepMemo;
	if (memo) {
	const sig = fnv1a64(JSON.stringify([fallbackCtx.charName, cfg.filterTags, cfg.sourceRules, preppedScripts.map(s => [s.in, s.out, s.flag, s.ableFlag])]));
	if (store.prepSig !== sig) { store.prepSig = sig; memo.clear(); }
	}
	const out = [];
	for (const item of rawItems) {
	let t = stripPacketComments(item.text);
	if (t.includes('{{')) t = await parseCBS(scope.chatKey, t, { messageIndex: item.index, role: item.role }, fallbackCtx);
	const mk = memo ? fnv1a64(t) : '', hit = mk ? memo.get(mk) : undefined;
	let clean = hit?.t === t ? hit.clean : undefined;
	if (clean === undefined) {
	clean = applySourceFilter(preppedScripts.length ? runRegexScripts('editprocess', t, preppedScripts, cbsSync) : t, cfg);
	if (mk) memo.set(mk, { t, clean });
	}
	out.push({ ...item, clean });
	}
	return out;
};
const emptyChatStore = chatKey => ({
	chatKey,
	manifest: {
	schema: 'araya.manifest.v1', chatKey, updatedAt: Date.now(),
	activeChain: [], inheritedIds: [], chunkIds: [], recordToChunk: {},
	totalRecords: 0, dormantCount: 0, lastSceneHead: null, nextEpisodeSeq: 1,
	chatRegex: [], regexOff: [], storyClock: null, storyClockSeed: null,
	cutter: { cutIndex: -1, removedIds: [], omittedCount: 0 }, aliases: {}, branchProbe: 'pending'
	},
	recordsById: new Map(), vectorsById: new Map(),
	episodesById: new Map(), episodeVectorsById: new Map(),
	dirtyChunks: new Set(), dirtyVecChunks: new Set(), manifestDirty: false,
	episodesDirty: false, epVecDirty: false, prepSig: '', prepMemo: new Lru(1024)
});
const fetchVecDoc = async (st, vecSt, key) => {
	let doc = vecSt ? await vecSt.getItem(key).catch(() => null) : null;
	if (!doc && vecSt !== st) doc = await st.getItem(key).catch(() => null);
	return doc;
};
const putVecEntries = (doc, map) => {
	if (doc?.entries && typeof doc.entries === 'object') for (const [id, entry] of Object.entries(doc.entries)) if (entry) map.set(id, entry);
};
const loadChatStore = async chatKey => {
	if (state.chatsCache.has(chatKey)) return state.chatsCache.get(chatKey);
	const store = emptyChatStore(chatKey), st = storage(), vecSt = await localVecStorage();
	if (st) {
	try {
	const manifest = await st.getItem(manifestKey(chatKey)).catch(() => null);
	const cids = manifest && isArr(manifest.chunkIds) ? manifest.chunkIds : null;
	if (cids) store.manifest = { ...store.manifest, ...manifest, branchProbe: manifest.branchProbe || 'done' };
	const [chunkPairs, epDoc, epVecDoc] = await Promise.all([
	cids ? Promise.all(cids.map(cid => Promise.all([st.getItem(chunkKey(chatKey, cid)).catch(() => null), fetchVecDoc(st, vecSt, vecKey(chatKey, cid))]))) : [],
	st.getItem(episodesKey(chatKey)).catch(() => null),
	fetchVecDoc(st, vecSt, epVecKey(chatKey))
	]);
	for (const [ch, vDoc] of chunkPairs) {
	for (const rec of asArr(ch?.records)) if (rec?.id) store.recordsById.set(rec.id, rec);
	putVecEntries(vDoc, store.vectorsById);
	}
	for (const ep of asArr(epDoc?.episodes)) if (ep?.id) store.episodesById.set(ep.id, ep);
	putVecEntries(epVecDoc, store.episodeVectorsById);
	} catch (_) {}
	}
	state.chatsCache.set(chatKey, store);
	return store;
};
// Branch/copy of a chat = same message prefix under a new chat id (new chatKey). Turn ids are content-chained,
// so the source store already holds the shared prefix: adopt its records, vectors, episodes and per-chat settings.
const inheritBranchMemory = async (store, turns) => {
	const st = storage(), m = store.manifest, ids = turns.map(t => t.chainHash), cl = o => JSON.parse(JSON.stringify(o));
	m.branchProbe = 'done'; store.manifestDirty = true;
	const reg = st ? (await st.getItem(CHATS_KEY).catch(() => null)) || {} : {};
	let best = null, bestLen = 0;
	for (const key of Object.keys(reg)) {
	if (key === store.chatKey) continue;
	const known = (state.chatsCache.get(key)?.manifest || await st.getItem(manifestKey(key)).catch(() => null))?.recordToChunk;
	if (!known) continue;
	let n = 0;
	while (n < ids.length && known[ids[n]] !== undefined) n += 1;
	const at = reg[key]?.updatedAt || 0;
	if (n > bestLen || (n === bestLen && best && at > best.at)) { best = { key, at }; bestLen = n; }
	}
	if (!best) return 0;
	const src = await loadChatStore(best.key), sm = src.manifest;
	const copy = id => {
	const r = src.recordsById.get(id), v = src.vectorsById.get(id);
	if (!r) return false;
	store.recordsById.set(id, cl(r));
	if (v) store.vectorsById.set(id, v);
	markRecordDirty(store, id, Boolean(v));
	return true;
	};
	m.inheritedIds = [...new Set([...m.inheritedIds, ...(sm.inheritedIds || []).filter(copy)])];
	const prefix = new Set(ids.slice(0, bestLen).filter(copy));
	for (const ep of src.episodesById.values()) {
	if (ep.origin !== 'inherited' && !(ep.turnIds?.length && ep.turnIds.every(id => prefix.has(id)))) continue;
	store.episodesById.set(ep.id, cl(ep)); store.episodesDirty = true;
	const v = src.episodeVectorsById.get(ep.id);
	if (v) { store.episodeVectorsById.set(ep.id, v); store.epVecDirty = true; }
	}
	Object.assign(m, {
	nextEpisodeSeq: Math.max(m.nextEpisodeSeq || 1, sm.nextEpisodeSeq || 1),
	storyClockSeed: m.storyClockSeed || sm.storyClockSeed || null,
	chatRegex: m.chatRegex?.length ? m.chatRegex : cl(sm.chatRegex || []),
	regexOff: m.regexOff?.length ? m.regexOff : [...(sm.regexOff || [])],
	branchedFrom: { chatKey: best.key, turns: prefix.size, at: Date.now() }
	});
	const ov = await loadChatOverride(best.key);
	if (Object.keys(ov).length && !Object.keys(await loadChatOverride(store.chatKey)).length) await saveChatCfg(store.chatKey, cl(ov));
	return prefix.size;
};
const assignChunkForRecord = (store, recordId) => {
	const m = store.manifest;
	if (m.recordToChunk[recordId] !== undefined) return m.recordToChunk[recordId];
	let targetCid = m.chunkIds.length ? m.chunkIds[m.chunkIds.length - 1] : 0;
	const count = Object.values(m.recordToChunk).filter(cid => cid === targetCid).length;
	if (!m.chunkIds.length) m.chunkIds.push(0);
	else if (count >= CHUNK_SIZE) { targetCid = Math.max(...m.chunkIds) + 1; m.chunkIds.push(targetCid); }
	m.recordToChunk[recordId] = targetCid;
	return targetCid;
};
const markRecordDirty = (store, recordId, vectorDirty = false) => {
	const cid = assignChunkForRecord(store, recordId);
	store.dirtyChunks.add(cid);
	if (vectorDirty) store.dirtyVecChunks.add(cid);
	store.manifestDirty = true;
};
const saveChatStore = async (store, label = '') => {
	const st = storage(), vecSt = await localVecStorage();
	if (!st) return;
	const m = store.manifest;
	const chunkWrites = [...store.dirtyChunks].map(cid => {
	const recs = [];
	for (const [id, rCid] of Object.entries(m.recordToChunk)) if (rCid === cid && store.recordsById.has(id)) recs.push(store.recordsById.get(id));
	return st.setItem(chunkKey(store.chatKey, cid), { chunkId: cid, records: recs });
	});
	store.dirtyChunks.clear();
	const vecWrites = vecSt ? [...store.dirtyVecChunks].map(cid => {
	const entries = {};
	for (const [id, rCid] of Object.entries(m.recordToChunk)) if (rCid === cid && store.vectorsById.has(id)) entries[id] = store.vectorsById.get(id);
	return vecSt.setItem(vecKey(store.chatKey, cid), { chunkId: cid, entries });
	}) : [];
	store.dirtyVecChunks.clear();
	if (chunkWrites.length || vecWrites.length) await Promise.all([...chunkWrites, ...vecWrites]);
	if (store.episodesDirty) {
	await st.setItem(episodesKey(store.chatKey), { episodes: [...store.episodesById.values()] });
	store.episodesDirty = false;
	}
	if (store.epVecDirty && vecSt) {
	const entries = {};
	for (const [id, v] of store.episodeVectorsById.entries()) if (store.episodesById.has(id)) entries[id] = v;
	await vecSt.setItem(epVecKey(store.chatKey), { entries });
	store.epVecDirty = false;
	}
	if (store.manifestDirty) {
	m.updatedAt = Date.now();
	m.totalRecords = store.recordsById.size;
	await st.setItem(manifestKey(store.chatKey), m);
	store.manifestDirty = false;
	const registry = (await st.getItem(CHATS_KEY)) || {};
	registry[store.chatKey] = {
	label: label || registry[store.chatKey]?.label || store.chatKey,
	updatedAt: m.updatedAt, activeCount: m.inheritedIds.length + m.activeChain.length, dormantCount: m.dormantCount
	};
	await st.setItem(CHATS_KEY, registry);
	}
};
const dropRecord = (store, id, dropChains = false) => {
	const m = store.manifest, cid = m.recordToChunk[id];
	if (cid !== undefined) { store.dirtyChunks.add(cid); if (store.vectorsById.has(id)) store.dirtyVecChunks.add(cid); }
	delete m.recordToChunk[id];
	if (dropChains) {
	m.inheritedIds = m.inheritedIds.filter(x => x !== id);
	m.activeChain = m.activeChain.filter(x => x !== id);
	}
	store.recordsById.delete(id); store.vectorsById.delete(id);
};
const pruneDormantInStore = async (store, maxKeep = 0) => {
	const m = store.manifest, activeSet = new Set([...m.inheritedIds, ...m.activeChain]);
	const dormant = [...store.recordsById.values()].filter(r => !activeSet.has(r.id));
	if (dormant.length <= maxKeep) return 0;
	dormant.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
	const toDrop = dormant.slice(maxKeep);
	for (const rec of toDrop) dropRecord(store, rec.id);
	for (const [eid, ep] of [...store.episodesById.entries()]) {
	if (ep.origin !== 'inherited' && !(ep.turnIds || []).every(id => activeSet.has(id))) {
	store.episodesById.delete(eid);
	if (store.episodeVectorsById.delete(eid)) store.epVecDirty = true;
	store.episodesDirty = true;
	}
	}
	m.dormantCount = maxKeep; store.manifestDirty = true;
	await saveChatStore(store);
	return toDrop.length;
};
const getActiveRecords = store => {
	const out = [];
	for (const id of [...store.manifest.inheritedIds, ...store.manifest.activeChain]) { const r = store.recordsById.get(id); if (r) out.push(r); }
	return out;
};
const getActiveEpisodes = store => {
	const activeSet = new Set(store.manifest.activeChain), out = [];
	for (const ep of store.episodesById.values()) {
	if (ep.origin === 'inherited' || (ep.turnIds?.length > 0 && ep.turnIds.every(id => activeSet.has(id)))) out.push(ep);
	}
	return out.sort(cmpEpisode);
};
const syncLiveChat = async (store, chat, label = '', cfgOverride = null, scopeObj = null) => {
	const cfg = cfgOverride || await getEffectiveCfg(store.chatKey), msgs = chatMsgsOf(chat), m = store.manifest;
	const scope = scopeObj || { chatKey: store.chatKey, chat, char: null };
	const rawItems = msgs.map((x, idx) => ({ index: idx, role: extractMessageRole(x), text: extractMessageText(x) }));
	const prepped = rawItems.length ? await prepareMessagesWithCbsRegex(scope, store, cfg, rawItems) : [];
	const cleanByIdx = new Map(prepped.map(p => [p.index, p.clean]));
	const liveTurns = chat ? extractLiveTurns(chat, cfg, (_t, idx) => cleanByIdx.get(idx) ?? _t) : [];
	if (m.branchProbe === 'pending' && liveTurns.length) {
	const first = !store.branchProbeP;
	store.branchProbeP ||= inheritBranchMemory(store, liveTurns).catch(() => 0);
	const n = await store.branchProbeP;
	if (first && n) showToast(`ARAYA: 분기 원본의 기억 ${n}턴을 이어받았습니다.`);
	}
	const newChain = [], byTurnIdx = new Map(), now = Date.now();
	for (const rec of store.recordsById.values()) {
	if (rec.origin === 'inherited') continue;
	if (!byTurnIdx.has(rec.turnIdx)) byTurnIdx.set(rec.turnIdx, []);
	byTurnIdx.get(rec.turnIdx).push(rec);
	}
	const rebindClean = async rawTxt => (await prepareMessagesWithCbsRegex(scope, store, cfg, [{ index: -1, role: 'assistant', text: rawTxt }]))[0]?.clean ?? applySourceFilter(rawTxt, cfg);
	for (const t of liveTurns) {
	let rec = store.recordsById.get(t.chainHash);
	if (!rec) {
	let matched = null;
	for (const c of (byTurnIdx.get(t.turnIdx) || [])) {
	if ((c.rawU === t.rawU && c.rawA === t.rawA) || ((await rebindClean(c.rawU)) === t.cleanU && (await rebindClean(c.rawA)) === t.cleanA)) { matched = c; break; }
	}
	if (!matched) for (const c of store.recordsById.values()) if (c.origin !== 'inherited' && c.contentHash === t.contentHash && c.turnIdx === t.turnIdx) { matched = c; break; }
	if (matched) {
	rec = { ...matched, id: t.chainHash, msgChatIds: t.msgChatIds, rawU: t.rawU, rawA: t.rawA, cleanU: t.cleanU, cleanA: t.cleanA, contentHash: t.contentHash, favorite: Boolean(matched.favorite), updatedAt: now };
	store.recordsById.set(rec.id, rec);
	const ov = store.vectorsById.get(matched.id);
	if (ov) store.vectorsById.set(rec.id, ov);
	markRecordDirty(store, rec.id, Boolean(ov));
	}
	}
	const stampEmo = r => { const em = analyzeEmotionLite(`${r.cleanU || ''}\n${r.cleanA || ''}`); r.emo = Number(em.intensity.toFixed(2)); r.emoDom = em.dominant === 'neutral' ? '' : em.dominant; };
	if (!rec) {
	rec = { id: t.chainHash, turnIdx: t.turnIdx, msgChatIds: t.msgChatIds, origin: 'live', favorite: false, rawU: t.rawU, rawA: t.rawA, cleanU: t.cleanU, cleanA: t.cleanA, contentHash: t.contentHash, packet: t.inlinePacket, createdAt: now, updatedAt: now };
	stampEmo(rec); store.recordsById.set(rec.id, rec); markRecordDirty(store, rec.id, false);
	} else {
	let chg = false;
	if (rec.cleanU !== t.cleanU || rec.cleanA !== t.cleanA) { rec.cleanU = t.cleanU; rec.cleanA = t.cleanA; stampEmo(rec); chg = true; }
	else if (rec.emo === undefined) stampEmo(rec);
	if (JSON.stringify(rec.msgChatIds || []) !== JSON.stringify(t.msgChatIds)) { rec.msgChatIds = t.msgChatIds; chg = true; }
	if (!rec.locked && hasValidPacket(t.inlinePacket) && (rec.packet?.source === 'none' || (rec.packet?.partial && !t.inlinePacket.partial))) { rec.packet = t.inlinePacket; chg = true; }
	if (chg) { rec.updatedAt = now; markRecordDirty(store, rec.id, false); }
	}
	newChain.push(rec.id);
	}
	if (m.activeChain.length !== newChain.length || m.activeChain.some((id, i) => id !== newChain[i])) { m.activeChain = newChain; store.manifestDirty = true; }
	const activeSet = new Set([...m.inheritedIds, ...newChain]);
	const dormantCount = [...store.recordsById.keys()].filter(id => !activeSet.has(id)).length;
	if (m.dormantCount !== dormantCount) { m.dormantCount = dormantCount; store.manifestDirty = true; }
	const orderedActive = getActiveRecords(store);
	m.storyClock = computeStoryTimeline(orderedActive, cfg.storyAnchorDate, m.storyClockSeed, cfg.storyCalendar);
	for (const ep of getActiveEpisodes(store)) {
	if (ep.origin !== 'inherited' && isArr(ep.turnIds)) {
	const nextTr = computeEpisodeTimeRange(ep.turnIds.map(id => store.recordsById.get(id)).filter(Boolean));
	if (nextTr && nextTr !== ep.timeRange) { ep.timeRange = nextTr; store.episodesDirty = true; }
	}
	}
	let head = null;
	for (let i = orderedActive.length - 1; i >= 0; i -= 1) {
	const r = orderedActive[i], p = r.packet;
	if (!r.muted && hasValidPacket(p)) { head = { id: r.id, turnIdx: r.turnIdx, s: p.s, loc: p.loc, time: r.computedTime?.display || p.time, cast: p.cast }; break; }
	}
	m.lastSceneHead = head;
	if (scope?.char?.name && m.charName !== scope.char.name) { m.charName = scope.char.name; store.manifestDirty = true; }
	const scChar = scope?.char?.name || m.charName || '', scBase = extractCardBaseName(scChar);
	const nextAliases = buildEntityAliasIndex(orderedActive, getActiveEpisodes(store), [scChar, scBase, m.personaName].filter(Boolean), scBase ? [[scChar, scBase]] : []).toPlainObject();
	if (JSON.stringify(m.aliases || {}) !== JSON.stringify(nextAliases)) { m.aliases = nextAliases; store.manifestDirty = true; }
	await saveChatStore(store, label);
	if (dormantCount > MAX_DORMANT_RECORDS) await pruneDormantInStore(store, MAX_DORMANT_RECORDS);
	return { store, preppedChatMsgs: prepped };
};
const cbsSelfTest = async () => {
	const api = getApi();
	if (!isFn(api?.parseRisuChat)) { cutMode = 'literal'; return cutMode; }
	try {
	const probe = await api.parseRisuChat(`{{getvar::__araya_probe_${Date.now().toString(36)}}}`);
	const t = async expr => (await api.parseRisuChat(`{{#if ${expr}}}\nY\n{{/if}}`)).includes('Y');
	const ok = trim(probe) === 'null' &&
	await t('{{or::{{equal::null::null}}::{{greater_equal::1::5}}}}') &&
	!(await t('{{or::{{equal::3::null}}::{{greater_equal::1::5}}}}')) &&
	await t('{{or::{{equal::3::null}}::{{greater_equal::5::3}}}}');
	cutMode = ok ? 'var' : 'literal';
	} catch (_) { cutMode = 'literal'; }
	return cutMode;
};
const syncCutVar = async (chatKey, cutIdx) => {
	cutByChat.set(chatKey, cutIdx);
	if (cutMode === null) await cbsSelfTest();
	if (cutMode === 'var') {
	const val = cutIdx < 0 ? -99999 : cutIdx;
	if (cutWritten.get(chatKey) !== val) {
	const api = getApi();
	if (isFn(api?.parseRisuChat)) {
	await api.parseRisuChat(`{{setvar::${CUT_VAR}::${val}}}`, { runVar: true }).catch(() => {});
	cutWritten.set(chatKey, val);
	}
	}
	}
};
const evaluateContextCut = async (store, chat, messages, cfg, opts = {}) => {
	const msgs = chatMsgsOf(chat), prior = store.manifest.cutter || { cutIndex: -1, removedIds: [], omittedCount: 0, lastAt: 0 };
	if (!cfg.contextCutterEnabled || !msgs.length || !isArr(messages) || !messages.length) {
	if (!opts.readOnly) await syncCutVar(store.chatKey, -1);
	return { removedSet: new Set(), cutIndex: -1, omittedCount: 0, cacheFrozen: false };
	}
	const maxTok = clampInt(cfg.contextCutterMaxTokens, 4000, 200000, 40000), trimPct = clampInt(cfg.contextCutterTrimPercent, 5, 80, 30);
	const keepN = clampInt(cfg.contextCutterPreserveMessages, 2, 50, 6), onlyMem = cfg.contextCutterOnlyMemorized !== false;
	const ttlMs = clampInt(cfg.contextCutterCacheTtlSec, 0, 3600, 300) * 1000, now = Number(opts.now) || Date.now();
	const liveIds = new Set(msgs.map(msgIdOf)), order = [], costs = new Map(), blocked = new Set();
	for (const m of messages) {
	const memo = msgMemo(m), r = lc(m?.role);
	if (!memo) continue;
	if (!costs.has(memo)) order.push(memo);
	costs.set(memo, (costs.get(memo) || 0) + estimateTokens(isStr(m.content) ? m.content : ''));
	if (r === 'tool' || r === 'function' || m?.tool_calls || m?.function_call) blocked.add(memo);
	}
	const orderIds = order.length ? order : [...liveIds], latest = new Set(orderIds.slice(-keepN));
	const removed = new Set((prior.removedIds || []).filter(id => !latest.has(id) && (liveIds.has(id) || order.includes(id))));
	let kept = 0;
	for (const m of messages) { const memo = msgMemo(m); if (!memo || !removed.has(memo) || blocked.has(memo)) kept += estimateTokens(isStr(m?.content) ? m.content : ''); }
	const cacheWarm = ttlMs > 0 && prior.lastAt > 0 && (now - prior.lastAt) < ttlMs && removed.size > 0;
	const hardCap = Math.floor(maxTok * 1.15);
	let cacheFrozen = false;
	if (!opts.readOnly && kept > maxTok && orderIds.length > keepN) {
	if (cacheWarm && kept <= hardCap) cacheFrozen = true;
	else {
	const memIds = new Set();
	if (onlyMem) {
	const epCov = new Set(getActiveEpisodes(store).filter(e => !e.muted && hasValidPacket(e.packet)).flatMap(e => asArr(e.turnIds)));
	for (const r of getActiveRecords(store)) if (r.origin === 'live' && !r.muted && ((hasValidPacket(r.packet) && !r.packet.partial) || epCov.has(r.id))) for (const id of asArr(r.msgChatIds)) memIds.add(id);
	}
	const target = Math.max(1000, Math.floor(maxTok * (1 - trimPct / 100))), cands = []; let sim = kept;
	for (const memo of orderIds) {
	if (sim <= target) break;
	if (removed.has(memo) || latest.has(memo) || blocked.has(memo) || (onlyMem && !memIds.has(memo))) continue;
	cands.push(memo);
	sim = Math.max(0, sim - (costs.get(memo) || estimateTokens(extractMessageText(msgs.find((x, i) => msgIdOf(x, i) === memo)))));
	}
	if (cands.length && (sim <= target || kept > maxTok * 1.1 || (kept - sim) >= Math.max(1, kept - target) * 0.5)) { for (const memo of cands) removed.add(memo); kept = sim; }
	}
	}
	let cutIndex = -1;
	for (let i = 0; i < msgs.length; i += 1) { const id = msgIdOf(msgs[i], i); if (removed.has(id) && !blocked.has(id)) cutIndex = i + 1; else break; }
	const nextRemoved = [...removed];
	if (!opts.readOnly) {
	const nextCutter = { cutIndex, removedIds: nextRemoved, omittedCount: nextRemoved.length, estimatedAfter: kept, lastAt: now };
	if (prior.cutIndex !== cutIndex || JSON.stringify(prior.removedIds || []) !== JSON.stringify(nextRemoved) || !prior.lastAt || now - prior.lastAt >= 15000) {
	store.manifest.cutter = nextCutter; store.manifestDirty = true; await saveChatStore(store);
	} else store.manifest.cutter = nextCutter;
	await syncCutVar(store.chatKey, cutIndex);
	}
	return { removedSet: removed, blockedSet: blocked, cutIndex, omittedCount: nextRemoved.length, cacheFrozen };
};
const resolveLlmMode = cfg => cfg.llmMode === 'custom'
	? (trim(cfg.llmCustomMode) || 'otherAx')
	: (trim(cfg.llmMode) || 'otherAx');
const drainStreamText = async stream => {
	const reader = stream.getReader();
	const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
	let text = '';
	while (true) {
	const step = await reader.read();
	if (step.done) break;
	if (isStr(step.value)) text += step.value;
	else if (step.value && decoder) text += decoder.decode(step.value, { stream: true });
	}
	if (decoder) text += decoder.decode();
	return text;
};
const extractLlmText = async response => {
	if (!response) return '';
	if (isStr(response)) return stripReasoningBlocks(response);
	if (isFn(response?.getReader)) return stripReasoningBlocks(await drainStreamText(response));
	if (response.type === 'fail') throw new Error(String(response.result || response.error || 'host_llm_failed'));
	const candidates = [
	response.result, response.content, response.text, response.message?.content,
	response.choices?.[0]?.message?.content,
	response.candidates?.[0]?.content?.parts?.filter(p => p?.thought !== true).map(p => p?.text).filter(Boolean).join('\n')
	];
	for (const val of candidates) {
	if (isStr(val) && val.trim()) return stripReasoningBlocks(val);
	if (isFn(val?.getReader)) return stripReasoningBlocks(await drainStreamText(val));
	}
	return '';
};
const callHostLLM = (messages, options = {}) => {
	const task = async () => {
	const api = getApi();
	if (!isFn(api?.runLLMModel)) throw new Error('runLLMModel API를 사용할 수 없습니다.');
	const cfg = options.cfg || state.cfg;
	const mode = options.mode || resolveLlmMode(cfg);
	const staticModel = trim(options.staticModel ?? cfg.llmStaticModel);
	const allowPlugins = options.allowPlugins !== undefined ? Boolean(options.allowPlugins) : Boolean(cfg.llmAllowPlugins);
	const timeoutMs = clampInt(options.timeoutMs ?? cfg.llmTimeoutMs, 5000, 300000, 60000);
	const payload = {
	messages: messages.map(m => ({ role: String(m.role || 'user'), content: String(m.content || '') })),
	mode, allowPlugins
	};
	if (staticModel) payload.staticModel = staticModel;
	state.inFlightSelfLlm = true;
	try {
	const res = await withTimeout(Promise.resolve().then(() => api.runLLMModel(payload)), timeoutMs, 'LLM 호출');
	const txt = await extractLlmText(res);
	if (!txt) throw new Error('LLM이 빈 응답을 반환했습니다.');
	return txt;
	} finally { state.inFlightSelfLlm = false; }
	};
	const queued = state.llmQueue.catch(() => undefined).then(task);
	state.llmQueue = queued.catch(() => undefined);
	return queued;
};
const postEmbJson = async (url, key, body, timeoutMs) => {
	const api = getApi();
	const fetchFn = isFn(api?.nativeFetch) ? api.nativeFetch.bind(api) : (isFn(typeof fetch !== 'undefined' && fetch) ? fetch : null);
	if (!fetchFn) throw new Error('Fetch API를 사용할 수 없습니다.');
	const headers = { 'Content-Type': 'application/json' };
	const k = trim(key);
	if (k) headers.Authorization = `Bearer ${k}`;
	const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
	const reqPromise = fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body), ...(controller ? { signal: controller.signal } : {}) });
	let res;
	try { res = await withTimeout(reqPromise, timeoutMs, '임베딩 요청'); }
	catch (err) { try { controller?.abort(); } catch (_) {} throw err; }
	if (!res || res.ok === false) throw new Error(`Embedding HTTP ${res?.status || 'error'}`);
	return isFn(res.json) ? res.json() : res;
};
const embedBatch = async (texts, inputType = 'document', cfg = state.cfg, timeoutOverrideMs = null, groups = null) => {
	if (!cfg?.embeddingEnabled) return [];
	const cleanTexts = texts.map(t => trim(t).slice(0, 6000)).filter(Boolean);
	if (!cleanTexts.length) return [];
	const provider = cfg.embeddingProvider || 'openai';
	const url = resolveEmbUrl(cfg), model = resolveEmbModel(cfg);
	if (!url || !model) return [];
	const dims = clampInt(cfg.embeddingDims, 0, 8192, 0);
	const timeoutMs = clampInt(timeoutOverrideMs ?? cfg.embeddingTimeoutMs, 500, 60000, 3000);
	const out = [];
	if (provider === 'voyage-context') {
	const step = clampInt(cfg.resumIntervalTurns, 4, 32, 16);
	const seqs = inputType === 'query' ? cleanTexts.map(t => [t]) : (isArr(groups) && groups.length ? groups : Array.from({ length: Math.ceil(cleanTexts.length / step) }, (_, k) => cleanTexts.slice(k * step, (k + 1) * step)));
	let batch = [], batchCnt = 0;
	const flush = async () => {
	if (!batch.length) return;
	const body = { inputs: batch, model, input_type: inputType };
	if (dims > 0) body.output_dimension = dims;
	const json = await postEmbJson(url, cfg.embeddingKey, body, timeoutMs);
	const outer = isArr(json?.data) ? [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : [];
	const flat = outer.length && isArr(outer[0]?.data) ? outer.flatMap(d => [...asArr(d.data)].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) : outer;
	if (flat.length !== batchCnt) throw new Error('Contextual embedding count mismatch');
	for (const item of flat) out.push(item.embedding.map(Number));
	batch = []; batchCnt = 0;
	};
	for (const seq of seqs) {
	if (!seq.length) continue;
	if (batchCnt + seq.length > 32 && batch.length) await flush();
	batch.push(seq); batchCnt += seq.length;
	}
	await flush();
	return out;
	}
	const isVoyage = provider === 'voyage' || /voyageai\.com/i.test(url);
	for (let i = 0; i < cleanTexts.length; i += 32) {
	const slice = cleanTexts.slice(i, i + 32);
	const body = { model, input: slice.length === 1 && !isVoyage ? slice[0] : slice };
	if (isVoyage) { body.input_type = inputType; if (dims > 0) body.output_dimension = dims; }
	else if (dims > 0) body.dimensions = dims;
	const json = await postEmbJson(url, cfg.embeddingKey, body, timeoutMs);
	if (isArr(json?.data)) {
	for (const item of [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) out.push(item.embedding.map(Number));
	} else {
	const single = json?.embedding?.values || json?.embedding;
	if (!isArr(single)) throw new Error('Invalid embedding payload');
	out.push(single.map(Number));
	}
	}
	return out;
};
const embedText = async (text, timeoutOverrideMs = null, cfg = state.cfg) => {
	if (!cfg?.embeddingEnabled) return null;
	const clean = trim(text).slice(0, 6000);
	if (!clean) return null;
	const ck = `${embeddingProfileKey(cfg)}\u0000${fnv1a64(clean)}`;
	const cached = queryEmbCache.get(ck);
	if (cached) return cached;
	const vecs = await embedBatch([clean], 'query', cfg, timeoutOverrideMs);
	if (!vecs.length || !vecs[0]?.length) return null;
	queryEmbCache.set(ck, vecs[0]);
	return vecs[0];
};
const embedQueryVecs = async (texts, timeoutOverrideMs = null, cfg = state.cfg) => {
	const out = texts.map(() => null);
	if (!cfg?.embeddingEnabled) return out;
	const prof = embeddingProfileKey(cfg), missIdx = [], missTxt = [], missCk = [];
	for (let i = 0; i < texts.length; i += 1) {
	const clean = trim(texts[i]).slice(0, 6000);
	if (!clean) continue;
	const ck = `${prof}\u0000${fnv1a64(clean)}`;
	const cached = queryEmbCache.get(ck);
	if (cached) out[i] = cached;
	else { missIdx.push(i); missTxt.push(clean); missCk.push(ck); }
	}
	if (!missTxt.length) return out;
	const vecs = await embedBatch(missTxt, 'query', cfg, timeoutOverrideMs);
	for (let k = 0; k < missIdx.length; k += 1) {
	if (vecs[k]?.length) { queryEmbCache.set(missCk[k], vecs[k]); out[missIdx[k]] = vecs[k]; }
	}
	return out;
};
const buildVoyageGroups = (store, valid, cfg, isEp) => {
	const step = clampInt(cfg.resumIntervalTurns, 4, 32, 16), groups = [];
	if (isEp) return valid.map(x => [x.text.slice(0, 6000)]);
	const epByTurn = new Map();
	for (const ep of getActiveEpisodes(store)) for (const tid of asArr(ep.turnIds)) epByTurn.set(tid, ep.id);
	let cur = [], prev = null, prevEp = null;
	for (const x of valid) {
	const txt = x.text.slice(0, 6000), r = x.it, epId = epByTurn.get(r.id) || '';
	const same = prev && cur.length < step && r.origin === prev.origin && Number.isInteger(r.turnIdx) && r.turnIdx === prev.turnIdx + 1 && (epId ? epId === prevEp : (!prevEp && Math.floor(r.turnIdx / step) === Math.floor(prev.turnIdx / step)));
	if (!same && cur.length) { groups.push(cur); cur = []; }
	cur.push(txt); prev = r; prevEp = epId;
	}
	if (cur.length) groups.push(cur);
	return groups;
};
const embedAndStore = async (store, items, cfg, isEp = false, timeoutMs = 30000) => {
	if (!cfg?.embeddingEnabled || !items.length) return 0;
	const profile = embeddingProfileKey(cfg);
	const vecMap = isEp ? store.episodeVectorsById : store.vectorsById;
	const textFn = isEp ? buildEpisodeEmbeddingInput : buildEmbeddingInput;
	const valid = items.map(it => ({ it, text: trim(textFn(it)) })).filter(x => x.text);
	if (!valid.length) return 0;
	const groups = cfg.embeddingProvider === 'voyage-context' ? buildVoyageGroups(store, valid, cfg, isEp) : null;
	try {
	const vecs = await embedBatch(valid.map(x => x.text), 'document', cfg, timeoutMs, groups);
	if (!isArr(vecs) || vecs.length !== valid.length) return 0;
	let stored = 0;
	for (let i = 0; i < valid.length; i += 1) {
	const q = quantizeVector(vecs[i]);
	if (!q) continue;
	vecMap.set(valid[i].it.id, { profileKey: profile, ...q });
	if (isEp) store.epVecDirty = true; else markRecordDirty(store, valid[i].it.id, true);
	stored += 1;
	}
	return stored;
	} catch (_) { return 0; }
};
const embedAndStoreRecords = (s, r, c, ms) => embedAndStore(s, r, c, false, ms);
const embedAndStoreEpisodes = (s, e, c, ms) => embedAndStore(s, e, c, true, ms);
const resolveUserInputAndContext = (messages, chat, preppedChatMsgs, cfg) => {
	const list = asArr(messages), chatMsgs = chatMsgsOf(chat);
	const cleanList = isArr(preppedChatMsgs) && preppedChatMsgs.length === chatMsgs.length
	? preppedChatMsgs.map((p, idx) => ({ role: extractMessageRole(chatMsgs[idx]), text: p.clean }))
	: chatMsgs.map(m => ({ role: extractMessageRole(m), text: applySourceFilter(extractMessageText(m), cfg) }));
	let prefillIdx = -1;
	for (let i = list.length - 1; i >= 0; i -= 1) {
	const r = lc(list[i]?.role);
	if (r === 'assistant' || r === 'model') { if (!hasChatProvenance(list[i]) && isStr(list[i]?.content) && list[i].content.trim()) prefillIdx = i; break; }
	if (r === 'user') break;
	}
	let provU = null, wrap = null, fbIdx = -1, fbSynIdx = -1;
	for (let i = prefillIdx >= 0 ? prefillIdx - 1 : list.length - 1; i >= 0; i -= 1) {
	const m = list[i], r = lc(m?.role), raw = isStr(m?.content) ? m.content : '';
	if (!wrap && raw) { const w = extractWrappedCurrentInput(raw); if (w) wrap = { idx: i, text: applySourceFilter(w, cfg) }; }
	if (r === 'user') {
	if (!isSyntheticUserMeta(raw)) { if (fbIdx < 0) fbIdx = i; } else if (fbSynIdx < 0) fbSynIdx = i;
	if (!provU && hasChatProvenance(m)) provU = { idx: i, text: applySourceFilter(raw, cfg) };
	}
	}
	if (fbIdx < 0) fbIdx = fbSynIdx;
	const anyProv = list.some(hasChatProvenance), lastU = [...cleanList].reverse().find(x => x.role === 'user')?.text || '';
	let currentInput = lastU, sourceKind = 'chat_first';
	if (wrap?.text && (!provU || wrap.idx >= provU.idx)) { currentInput = wrap.text; sourceKind = 'explicit_wrapper'; }
	else if (provU?.text && provU.text !== lastU) { currentInput = provU.text; sourceKind = 'request_delta'; }
	else if (!anyProv && fbIdx >= 0) {
	const fbText = applySourceFilter(isStr(list[fbIdx]?.content) ? list[fbIdx].content : '', cfg);
	if (fbText) { currentInput = fbText; sourceKind = fbText === lastU ? 'chat_first' : 'legacy_user'; }
	}
	const tail = cleanList.slice(-(clampInt(cfg.contextTurns, 1, 12, 4) * 2)).map(x => x.text).filter(Boolean);
	if (currentInput && tail[tail.length - 1] !== currentInput) tail.push(currentInput);
	const memQuery = parseMemoryQueryCommand(currentInput);
	return {
	currentInput: memQuery ? memQuery.query : currentInput,
	contextQuery: (memQuery ? [...tail.slice(0, -1), memQuery.query] : tail).join('\n').slice(-4000),
	targetUserMsgIdx: provU ? provU.idx : fbIdx, sourceKind, memQuery,
	isOoc: Boolean(memQuery) || isOocMessage(currentInput) || list.some(m => isStr(m?.content) && /\[LIBRARIAN_OOC_MODE:ACTIVE\]/i.test(m.content))
	};
};
const decodeCachedVector = (chatKey, recId, vEntry) => {
	if (!vEntry || !vEntry.q8) return null;
	const mk = `${chatKey}\u0000${recId}\u0000${vEntry.q8.slice(0, 16)}`;
	let dv = vectorMemo.get(mk);
	if (!dv) { dv = dequantizeVector(vEntry); if (dv) vectorMemo.set(mk, dv); }
	return dv;
};
const filterCutMessages = (messages, cutInfo) => {
	const cutRemoved = cutInfo?.removedSet, cutBlocked = cutInfo?.blockedSet;
	if (!cutRemoved?.size) return messages;
	return messages.filter(m => { const memo = msgMemo(m); return !(memo && cutRemoved.has(memo) && !cutBlocked?.has(memo)); });
};
const unembedded = (items, vecMap, prof) => items.filter(x => !x.muted && vecMap.get(x.id)?.profileKey !== prof);
const rankMap = m => new Map([...m.entries()].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i + 1]));
// Reciprocal-rank fusion scaled to 0..1 (rank 1 in both lists = 1) so time-decay/axis/favorite bonuses stay tie-breakers.
const rrfScore = (semRank, lexRank = 0) => (1 / (60 + semRank) + (lexRank ? 1 / (60 + lexRank) : 0)) * 30.5;
const blendLexScores = (focusMap, ctxMap, focusWeight = 2.4) => {
	if (!focusMap?.size) return ctxMap;
	let fMax = 0, cMax = 0;
	for (const v of focusMap.values()) if (v > fMax) fMax = v;
	for (const v of ctxMap.values()) if (v > cMax) cMax = v;
	const fDen = Math.max(fMax, 3.0), cDen = Math.max(cMax, 1.0), out = new Map();
	const keys = new Set([...focusMap.keys(), ...ctxMap.keys()]);
	for (const id of keys) {
	const sc = ((focusMap.get(id) || 0) / fDen) * focusWeight + ((ctxMap.get(id) || 0) / cDen);
	if (sc > 0) out.set(id, sc);
	}
	return out;
};
const isGenericContinueInput = s => {
	const t = trim(s).replace(/^[.!?,~…·\s]+|[.!?,~…·\s]+$/g, '');
	return Boolean(t) && /^(?:(?:직전|이전|방금)\s*(?:상황|장면|내용|이야기)(?:을|를|은|는)?\s*)?(?:계속|이어서|이어|진행|계속해|계속\s*써|계속\s*묘사|이어서\s*묘사|이어서\s*써|계속\s*진행|다음|넘겨|패스|continue|keep\s*going|go\s*on|next|proceed)(?:\s*(?:묘사|진행|작성|서술)?\s*(?:해\s*줘|해줘|하세요|해주세요|해|줘|보여줘|써\s*줘|써줘|하기)?)?$/i.test(t);
};
const buildActiveCastBlock = (active, aliasIdx, latestCast, ctxText, budget, seenSet, roleMap = null) => {
	if (budget < 80 || !active.length) return '';
	const mc = c => (roleMap && c === roleMap.fromCanon) ? roleMap.toCanon : c;
	const targets = [], addT = c => { if (c && !targets.includes(c) && targets.length < 4) targets.push(c); };
	for (const c of asArr(latestCast)) { const st = stripEntityTitles(c); if (st && !CROWD_CAST_RE.test(st)) addT(mc(aliasIdx.canonOf(c))); }
	if (targets.length < 4 && ctxText) for (let i = active.length - 1; i >= 0 && targets.length < 4; i -= 1) {
	const r = active[i], p = r.packet;
	if (!r.muted && hasValidPacket(p)) for (const k of [...asArr(p.cast), ...asArr(p.axes?.E).map(x => x.key)]) { const c = mc(aliasIdx.canonOf(k)); if (c && !targets.includes(c) && mentionsEntityInText(ctxText, aliasIdx.aliasesOf(c))) addT(c); }
	}
	const lines = []; let used = 14;
	for (const c of targets) {
	const picked = [], seenAsp = new Set();
	for (let i = active.length - 1; i >= 0 && picked.length < 2; i -= 1) {
	const r = active[i];
	if (r.muted || !hasValidPacket(r.packet)) continue;
	for (const it of asArr(r.packet.axes?.E)) {
	const ic = mc(aliasIdx.canonOf(it.key)), { aspect } = splitSubjectAspect(it.key), rk = aspect ? `${c}.${normalizeKey(aspect)}` : c, rawIt = formatAxisItem(it);
	if (ic !== c || seenAsp.has(rk) || seenSet?.has('E:' + rawIt)) continue;
	seenAsp.add(rk);
	picked.push({ s: aspect ? `${aspect}: ${trim(it.text)}` : trim(it.text || rawIt), t: r.turnIdx, rk: `E:${rawIt}` });
	if (picked.length >= 2) break;
	}
	}
	if (!picked.length) continue;
	const disp = aliasIdx.displayOf(c), alts = aliasIdx.aliasesOf(c).filter(a => normalizeKey(a) !== normalizeKey(disp)).slice(0, 2);
	const altStr = [roleMap && c === roleMap.toCanon ? `현장 호칭: ${roleMap.label}` : '', alts.join('/')].filter(Boolean).join(' · ');
	const ln = `- ${disp}${altStr ? ` (${altStr})` : ''}: ${picked.map(x => `${x.s.slice(0, 56)} [T${x.t + 1}]`).join(' · ')}`;
	if (used + ln.length + 1 > budget) break;
	lines.push(ln); used += ln.length + 1; for (const x of picked) seenSet?.add(x.rk);
	}
	return lines.length ? `[ACTIVE CAST]\n${lines.join('\n')}` : '';
};
const buildRecallContext = async (store, messages, cfgOverride = null, resolvedQuery = null, cutInfo = null) => {
	const cfg = cfgOverride || await getEffectiveCfg(store.chatKey), startedAt = Date.now(), active = getActiveRecords(store);
	if (!active.length) return { block: '', openHooks: [], stats: { mode: 'empty', latencyMs: 0, totalChars: 0, budgetChars: cfg.totalBudgetChars, activeTurns: 0, axisCount: 0, rawCount: 0, scoresById: {} } };
	const totalBudget = clampInt(cfg.totalBudgetChars, 800, 20000, 4500), maxPerAxis = clampInt(cfg.maxItemsPerAxis, 1, 12, 3);
	const excludeRecent = clampInt(cfg.excludeRecentTurns, 0, 20, 4), maxExcerptChars = clampInt(cfg.maxExcerptChars, 240, 3000, 900);
	const activeEps = getActiveEpisodes(store).filter(e => !e.muted), curProf = embeddingProfileKey(cfg);
	const pruneStale = cfg.postPruneStaleHooks !== false, isoOn = cfg.postIsolateSceneEntities !== false;
	const idInfo = extractPromptIdentities(messages, store.manifest.charName, store.manifest.personaName);
	const charEq = [idInfo.charName, idInfo.charBaseName, idInfo.charBilingual, idInfo.charDeclaredName, ...(idInfo.charExtraAliases || [])].filter(Boolean);
	const aliasIdx = buildEntityAliasIndex(active, activeEps, [...charEq, idInfo.personaName].filter(Boolean), charEq.length > 1 ? [charEq] : []);
	const personaCanon = idInfo.personaName ? aliasIdx.canonOf(idInfo.personaName) : '', primaryCanon = idInfo.charName ? aliasIdx.canonOf(idInfo.charName) : '';
	const hasEntInAct = c => Boolean(c && active.some(r => !r.muted && hasValidPacket(r.packet) && (asArr(r.packet.cast).some(x => aliasIdx.canonOf(x) === c) || asArr(r.packet.axes?.E).some(it => aliasIdx.canonOf(it.key) === c))));
	const hudHasPersona = Boolean(idInfo.hudOnScene && personaCanon && mentionsEntityInText(idInfo.hudOnScene, aliasIdx.aliasesOf(personaCanon)));
	const primaryValid = Boolean(primaryCanon && primaryCanon !== personaCanon && (idInfo.explicitChar || hasEntInAct(primaryCanon)));
	let headBlock = '', activeLoc = '', headFocusText = '', latestCast = [], roleMap = null;
	const headBudget = Math.floor(totalBudget * (activeEps.length ? 0.16 : 0.20));
	const sc = store.manifest.storyClock;
	const activeCal = parseCalendarSpec(cfg.storyCalendar) || sc?.calendar || null;
	const wdAnchor = sc?.wdAnchor || null;
	for (let i = active.length - 1; i >= 0; i -= 1) {
	const r = active[i], p = r.packet;
	if (!r.muted && hasValidPacket(p)) {
	activeLoc = p.loc || ''; latestCast = asArr(p.cast);
	if (isoOn && personaCanon && !latestCast.some(c => aliasIdx.canonOf(c) === personaCanon)) {
	const rCands = latestCast.filter(c => ROLE_PH_RE.test(stripEntityTitles(c)));
	const rt = rCands.find(c => ROLE_PRO_TAG_RE.test(c)) || (rCands.length === 1 && (hasEntInAct(personaCanon) || hudHasPersona) ? rCands[0] : '');
	if (rt) { const fc = aliasIdx.canonOf(rt); if (fc && fc !== personaCanon) roleMap = { raw: rt, label: stripEntityTitles(rt), fromCanon: fc, toCanon: personaCanon }; }
	}
	const dispCast = (p.cast || []).map(c => (roleMap && aliasIdx.canonOf(c) === roleMap.fromCanon) ? `${aliasIdx.displayOf(personaCanon)}(현장 호칭: ${roleMap.label})` : c);
	const td = r.computedTime?.display || p.time || '-', nt = r.origin === 'inherited' ? 'Past' : `T${r.turnIdx + 1}`;
	const wd = r.computedTime?.weekday || resolveWeekday(r.computedTime?.st, activeCal, wdAnchor);
	const gregMismatch = wd && r.computedTime?.st?.ax === 'abs' && !activeCal && wd !== GREG_WD[new Date(Math.floor(r.computedTime.st.s / DAY_MIN) * DAY_MIN * 60000).getUTCDay()];
	const dayTag = wd ? ` | DAY: ${wd}${gregMismatch ? ' (작중 요일 고정)' : ''}` : '';
	const parts = [`NOW: ${nt}${td !== '-' ? ` · ${td}` : ''}${(p.loc || dispCast.length) ? ` | LOC: ${p.loc || '-'} | CAST: ${dispCast.join(', ') || '-'}` : ''}${dayTag}`];
	if (activeCal) parts.push(`CALENDAR: ${calSummary(activeCal)}`);
	if (p.s) parts.push(`LATEST: ${p.s}`);
	headBlock = `[ACTIVE SCENE]\n${parts.join('\n')}`.slice(0, headBudget);
	headFocusText = [p.loc || '', dispCast.join(' '), p.s || ''].filter(Boolean).join(' ').slice(0, 800);
	break;
	}
	}
	const mapCanon = c => (roleMap && c === roleMap.fromCanon) ? roleMap.toCanon : c;
	const nonSys = messages.filter(m => m && m.role !== 'system'), vis = filterCutMessages(nonSys, cutInfo), visIds = new Set();
	for (const m of vis) for (const k of ['memo', 'chatId', 'chat_id', 'messageId', 'message_id']) if (isStr(m?.[k]) && m[k].trim()) visIds.add(m[k].trim());
	const cleanVis = m => stripPlaceholders(stripLegacyHayakuPackets(stripPacketComments(isStr(m?.content) ? m.content : extractMessageText(m))))
	.replace(/<statusdata\b[^>]*>[\s\S]*?<\/statusdata>|<img\b[^>]*>/gi, '').trim();
	const convVis = vis.filter(m => !(lc(m?.role) === 'user' && isSyntheticUserMeta(m?.content)));
	const qSrc = convVis.length ? convVis : (vis.length ? vis : nonSys);
	const qParts = qSrc.slice(-(clampInt(cfg.contextTurns, 1, 12, 4) * 2 + 1)).map(m => ({ role: lc(m?.role), txt: cleanVis(m) })).filter(x => x.txt);
	const qNonGen = qParts.filter(x => !(x.role === 'user' && isGenericContinueInput(x.txt))), qBase = qNonGen.length ? qNonGen : qParts;
	const rawFocus = trim(resolvedQuery ? (resolvedQuery.currentInput || '') : (qSrc.length ? cleanVis(qSrc[qSrc.length - 1]) : '')).slice(-800);
	const isMemQ = Boolean(resolvedQuery?.memQuery), splitMode = cfg.splitMemoryInjection !== false && !isMemQ;
	const focusProbe = rawFocus || trim(resolvedQuery?.contextQuery || '') || (qSrc.length ? cleanVis(qSrc[qSrc.length - 1]) : '');
	const presentSet = new Set();
	for (const c of latestCast) { const st = stripEntityTitles(c); if (st && !CROWD_CAST_RE.test(st)) { const mc = mapCanon(aliasIdx.canonOf(c)); if (mc) presentSet.add(mc); } }
	if (personaCanon) presentSet.add(personaCanon);
	if (focusProbe) for (const c of aliasIdx.canons()) if (!presentSet.has(c) && mentionsEntityInText(focusProbe, aliasIdx.aliasesOf(c))) presentSet.add(c);
	const activeNpcCanons = [...presentSet].filter(c => c && c !== personaCanon && (!roleMap || c !== roleMap.fromCanon));
	const primAltList = primaryValid ? aliasIdx.aliasesOf(primaryCanon) : [], npcAltList = activeNpcCanons.flatMap(c => aliasIdx.aliasesOf(c));
	const primaryOffScene = Boolean(isoOn && !isMemQ && !resolvedQuery?.isOoc && primaryValid && !presentSet.has(primaryCanon) && activeNpcCanons.length > 0);
	let queryText = resolvedQuery?.contextQuery || qBase.map(x => x.txt).join('\n').slice(-4000);
	if (primaryOffScene && primAltList.length && (!resolvedQuery?.contextQuery || resolvedQuery.sourceKind)) {
	const postShift = [];
	for (let i = qBase.length - 1; i >= 0; i -= 1) {
	if (postShift.length && mentionsEntityInText(qBase[i].txt, primAltList) && (!npcAltList.length || !mentionsEntityInText(qBase[i].txt, npcAltList))) break;
	postShift.unshift(qBase[i]);
	}
	if (rawFocus && (!postShift.length || postShift[postShift.length - 1].txt !== rawFocus)) postShift.push({ role: 'user', txt: rawFocus });
	if (postShift.length) queryText = postShift.map(x => x.txt).join('\n').slice(-4000);
	}
	const focusText = (!rawFocus || isGenericContinueInput(rawFocus)) ? headFocusText : rawFocus;
	const useFocus = Boolean(focusText && focusText !== queryText);
	const visWin = (convVis.length ? convVis : vis).map(cleanVis).filter(Boolean).join('\n');
	const exclSet = new Set(excludeRecent > 0 ? store.manifest.activeChain.slice(-excludeRecent) : []);
	const cand = active.filter(r => !r.muted && (r.origin === 'inherited' || !exclSet.has(r.id)));
	const recallCand = cand.filter(r => {
	if (r.origin !== 'live' || r.favorite) return true;
	if (isArr(r.msgChatIds) && r.msgChatIds.some(id => visIds.has(id))) return false;
	const pb = `${r.cleanU || ''}\n${r.cleanA || ''}`.trim();
	return !(pb && textOverlapRatio(pb, visWin) >= 0.75) && !(r.cleanA && r.cleanA.length >= 40 && textOverlapRatio(r.cleanA, visWin) >= 0.78);
	});
	let queryVec = null, focusVec = null;
	if (cfg.embeddingEnabled && curProf && queryText.trim()) {
	// Runs inside beforeRequest (25s cap): bound each embedding call; runAutoCatchup does the full backfill.
	const ms = Math.min(clampInt(cfg.embeddingTimeoutMs, 500, 60000, 3000), RECALL_EMB_TIMEOUT_MS);
	const lazy = async (items, vm, cap, isEp) => { const miss = unembedded(items, vm, curProf).slice(0, cap); if (miss.length) { await embedAndStore(store, miss, cfg, isEp, ms); await saveChatStore(store); } };
	await lazy(cand, store.vectorsById, 16, false);
	await lazy(activeEps, store.episodeVectorsById, 8, true);
	const qList = (useFocus && focusText.length >= 6) ? [queryText, focusText] : [queryText];
	try { const vecs = await embedQueryVecs(qList, ms, cfg); queryVec = vecs[0] || null; focusVec = vecs[1] || null; } catch (_) { queryVec = null; focusVec = null; }
	}
	const scoreSim = (items, vm) => {
	const out = new Map();
	if ((!queryVec && !focusVec) || !curProf) return out;
	for (const it of items) {
	const ve = vm.get(it.id);
	if (ve?.profileKey !== curProf) continue;
	const dv = decodeCachedVector(store.chatKey, it.id, ve);
	if (!dv) continue;
	const cSim = (queryVec && dv.length === queryVec.length) ? cosineSimilarity(queryVec, dv) : 0;
	const fSim = (focusVec && dv.length === focusVec.length) ? cosineSimilarity(focusVec, dv) : 0;
	const s = Math.max(cSim, fSim > 0.25 ? fSim * 1.15 : fSim);
	if (s > 0.15) out.set(it.id, s);
	}
	return out;
	};
	const turnSim = scoreSim(cand, store.vectorsById), epSim = scoreSim(activeEps, store.episodeVectorsById);
	const hasEpSem = Boolean((queryVec || focusVec) && epSim.size > 0), hasTurnSem = Boolean((queryVec || focusVec) && turnSim.size > 0);
	const latestSt = store.manifest.storyClock?.st || null;
	const { activePosById, latestTurnIdx, latestActivePosByKey, latestBySubject, findResolver, openHooks } = buildMemoryLifecycle(active, activeEps, latestSt, activeLoc, aliasIdx, pruneStale);
	const qEmo = analyzeEmotionLite(focusText || queryText), emoBoost = rec => {
	const ei = rec?.emo !== undefined ? rec.emo : analyzeEmotionLite(`${rec?.cleanU || ''}\n${rec?.cleanA || ''}`).intensity;
	return (ei >= 0.35 ? 0.06 * ei : 0) + (qEmo.intensity >= 0.35 && rec?.emoDom && rec.emoDom === qEmo.dominant ? 0.04 : 0);
	};
	const rawUserInput = trim(resolvedQuery ? (resolvedQuery.currentInput || '') : ''), userIntent = analyzeUserIntentLite(rawUserInput);
	const isCont = !resolvedQuery?.isOoc && (!rawUserInput || isGenericContinueInput(rawUserInput)) && (resolvedQuery !== null || qParts.some(x => x.role === 'user' && isGenericContinueInput(x.txt)));
	const sceneHook = primaryOffScene ? openHooks.find(h => !primAltList.length || !mentionsEntityInText(`${h.key} ${h.text}`, primAltList) || (npcAltList.length && mentionsEntityInText(`${h.key} ${h.text}`, npcAltList))) : openHooks[0];
	const baseCue = isMemQ
	? '[MEMORY QUERY MODE — READ-ONLY]\nAnswer the user\'s question strictly using <ARAYA_MEMORY> & visible chat. Cite turn/episode stamps (e.g. [T2], [EP1]), state clearly if unrecorded, and do NOT advance the roleplay scene.'
	: isCont
	? `[PACING CUE]\nAdvance active scene by 1 concrete beat without repeating prior dialogue.${sceneHook ? ` Keep open hook in view: ${sceneHook.key} (${sceneHook.text.slice(0, 64)}).` : ''}`
	: (!resolvedQuery?.isOoc && (userIntent.type === 'explicit_change' || userIntent.type === 'mistake'))
	? `[CANON OVERRIDE]\nUser ${userIntent.type === 'mistake' ? 'corrected a prior statement' : 'updated canon/settings'}: prioritize current user input over conflicting past memory.` : '';
	const resIsoLang = probe => idInfo.outLang || (cfg.packetLang === 'ko' || cfg.packetLang === 'en' || cfg.packetLang === 'ja' ? cfg.packetLang : (/[가-힣]/.test(probe) ? 'ko' : /[ぁ-ゟ゠-ヿ]/.test(probe) ? 'ja' : 'en'));
	let isoCue = '';
	if (isoOn && !isMemQ && !resolvedQuery?.isOoc && (primaryValid || roleMap)) {
	const pDisp = primaryValid ? aliasIdx.displayOf(primaryCanon) : '', uDisp = personaCanon ? aliasIdx.displayOf(personaCanon) : '';
	const coUnlisted = (primaryValid && !primaryOffScene && idInfo.charLoreBody) ? activeNpcCanons.filter(c => c !== primaryCanon && !mentionsEntityInText(idInfo.charLoreBody, aliasIdx.aliasesOf(c))) : [];
	if (primaryOffScene) {
	const nDisp = activeNpcCanons.map(c => aliasIdx.displayOf(c)).join(', '), lg = resIsoLang(pDisp + nDisp + rawFocus);
	isoCue = lg === 'ko'
	? `[CHARACTER ISOLATION]\n- 오프씬 격리: 메인 캐릭터(${pDisp})는 현재 현장에 부재함. 현장 인물(${nDisp})은 ${pDisp}와 완전히 별개인 독립 인격체임.${roleMap && uDisp ? ` 현장의 '${roleMap.label}'은(는) ${uDisp} 동일 인물임.` : ''}\n- 페르소나·어조·지식 경계 잠금: ${pDisp}의 말투(반말·욕설)·신체 버릇·기억·전용 에셋을 ${nDisp}에게 절대 전이하지 말 것. ${nDisp} 고유의 거리감·입장·지식 경계(소개받기 전까지 ${uDisp || '상대'}의 본명과 ${pDisp}의 사생활을 모름)와 현재 어조(존댓말/반말)를 유지하고, ${pDisp} 전용 상태창에는 ${nDisp}의 현장 상태·시간을 섞지 말 것.`
	: lg === 'ja'
	? `[CHARACTER ISOLATION]\n- オフシーン隔離: メインキャラ(${pDisp})は現在現場に不在。現場の人物(${nDisp})は${pDisp}とは全く別の独立した人物である${roleMap && uDisp ? `(現場の「${roleMap.label}」は${uDisp}と同一人物)` : ''}。\n- 口調・知識境界ロック: ${pDisp}の口調(タメ口・罵倒語)・癖・記憶・専用アセットを${nDisp}へ絶対に転移しないこと。${nDisp}固有の距離感・立場・知識境界(名乗る前の本名や${pDisp}の私生活を知らない)と現在の敬語/口調を維持し、${pDisp}専用ステータス欄に${nDisp}の現場状態を混ぜないこと。`
	: `[CHARACTER ISOLATION]\n- Off-scene lock: ${pDisp} is NOT in the active scene. ${nDisp} is an independent character${roleMap && uDisp ? `; '${roleMap.label}' is ${uDisp}` : ''}.\n- Never transfer ${pDisp}'s speech register, profanity, physical tells, memories, or assets onto ${nDisp}; preserve ${nDisp}'s own social distance and knowledge boundaries (unaware of ${uDisp || 'the protagonist'}'s name unless introduced and unaware of ${pDisp}'s private life), and keep ${nDisp}'s scene state out of ${pDisp}'s status block.`;
	} else if (coUnlisted.length) {
	const nDisp = coUnlisted.map(c => aliasIdx.displayOf(c)).join(', '), lg = resIsoLang(pDisp + nDisp + rawFocus);
	isoCue = lg === 'ko'
	? `[CHARACTER ISOLATION]\n- 다중 인물 분리: 현장의 ${nDisp}은(는) ${pDisp} 카드 설정 밖의 독립 인물임. ${pDisp}의 말투·욕설·신체 반응·기억·전용 에셋을 ${nDisp}에게 섞지 말고 각자의 호칭과 어조(존댓말/반말)를 엄격히 분리할 것.`
	: lg === 'ja'
	? `[CHARACTER ISOLATION]\n- 複数人物の分離: 現場の${nDisp}は${pDisp}とは別の独立した人物である。${pDisp}の口調・罵倒語・癖・記憶・専用アセットを${nDisp}に混ぜず、それぞれの呼称と敬語/タメ口を厳格に分離すること。`
	: `[CHARACTER ISOLATION]\n- Multi-cast lock: ${nDisp} is distinct from ${pDisp}. Keep each character's speech register, habits, memories, and assets strictly separate.`;
	} else if (primaryValid && !isCont && rawFocus && !mentionsEntityInText(rawFocus, primAltList) && NEW_ROLE_NPC_RE.test(rawFocus)) {
	const lg = resIsoLang(pDisp + rawFocus);
	isoCue = lg === 'ko'
	? `[CHARACTER ISOLATION]\n- 신규 인물 분리: 이번 입력의 현장 상대는 ${pDisp}와 별개인 독립 인물임. ${pDisp}의 말투(반말·욕설)·신체 버릇·기억·전용 에셋을 신규 인물에게 전이하지 말고 역할에 맞는 고유 어조를 유지할 것.`
	: lg === 'ja'
	? `[CHARACTER ISOLATION]\n- 新規人物の分離: 今回の相手は${pDisp}とは別の独立した人物である。${pDisp}の口調・癖・記憶・専用アセットを転移せず、役割固有の口調と距離感を維持すること。`
	: `[CHARACTER ISOLATION]\n- New NPC lock: Treat the newly encountered role NPC as completely independent from ${pDisp}; never transfer ${pDisp}'s speech, habits, memories, or assets.`;
	} else if (roleMap && uDisp) {
	const lg = resIsoLang(uDisp + roleMap.label + rawFocus);
	isoCue = lg === 'ko'
	? `[CHARACTER ISOLATION]\n- 호칭 연속성: 현장의 '${roleMap.label}'은(는) ${uDisp} 동일 인물임(상대가 아직 본명을 모르는 상태).`
	: lg === 'ja'
	? `[CHARACTER ISOLATION]\n- 呼称連続性: 現場の「${roleMap.label}」は${uDisp}と同一人物である(相手はまだ本名を知らない状態)。`
	: `[CHARACTER ISOLATION]\n- Alias continuity: '${roleMap.label}' in the active scene is ${uDisp} (whose real name the counterpart does not yet know).`;
	}
	}
	const cueBlock = [baseCue, isoCue].filter(Boolean).join('\n\n');
	const shortRules = '[MEMORY RULES]\nPast blocks are point-in-time snapshots (anchor relative times & elapsed gap to each stamp vs NOW; never inflate a few-days-old event into distant past). Prefer [ACTIVE SCENE] & recent chat; past promises outside [OPEN HOOKS] are done/expired.';
	let rulesBlock = totalBudget <= 1600 ? shortRules : '[MEMORY RULES]\n- [STORY ARCS], [AXIS SUMMARY], [PAST EPISODES] are past snapshots; relative times inside ("10분 후", "내일") anchor to each item\'s timestamp, NOT NOW. Honor each item\'s day/date stamp & elapsed gap vs [ACTIVE SCENE] NOW (e.g. 1일차 vs 4일차 = 3일 전) — NEVER exaggerate a few-days-old event into distant past ("지난 학기", "몇 달 전", "작년"), and never confuse an older backstory remark mentioned inside a turn with when the event itself occurred.\n- Treat [ACTIVE SCENE] & recent chat as current truth; past promises/states outside [OPEN HOOKS] are resolved, expired, or superseded.';
	const arcAxisSeen = new Set();
	const rulesCost = rulesBlock.length + 2 + Math.min(300, Math.floor(totalBudget * 0.10)) + (cueBlock ? cueBlock.length + 2 : 0);
	const blendBm = docs => blendLexScores(useFocus ? bm25ScoreDocs(docs, focusText) : null, bm25ScoreDocs(docs, queryText));
	const hybridSc = (hasSem, sem, lex, sR, lR, id, sId = id) => (hasSem && (sem > 0 || lex > 0)) ? rrfScore(sem > 0 ? (sR.get(sId) || 9999) : 9999, lex > 0 ? (lR.get(id) || 9999) : 0) : lex;
	const isClosedP = (rec, it) => Boolean(findResolver(rec.origin, rec.turnIdx, it) || (pruneStale && isStaleTransientPending(rec, it, latestTurnIdx, latestSt, activeLoc)));
	const turnHasNpc = rec => activeNpcCanons.length > 0 && (asArr(rec.packet?.cast).some(c => activeNpcCanons.includes(mapCanon(aliasIdx.canonOf(c)))) || (npcAltList.length > 0 && mentionsEntityInText(`${rec.packet?.s || ''}\n${rec.cleanU || ''}\n${rec.cleanA || ''}`, npcAltList)));
	const turnHasAbsent = rec => asArr(rec.packet?.cast).some(c => { const st = stripEntityTitles(c); if (!st || CROWD_CAST_RE.test(st)) return false; const mc = mapCanon(aliasIdx.canonOf(c)); return mc && !presentSet.has(mc); }) || (primAltList.length > 0 && mentionsEntityInText(`${rec.packet?.s || ''}\n${rec.cleanA || ''}`, primAltList));
	let arcBlock = '', arcCount = 0;
	if (activeEps.length) {
	const arcBudget = Math.floor(Math.max(0, totalBudget - rulesCost) * (activeEps.length >= 2 ? 0.28 : 0.24));
	const epDocs = activeEps.map((ep, pos) => {
	const p = ep.packet || {};
	return { id: ep.id, ep, pos, text: buildEpisodeEmbeddingInput(ep), fields: [[3.0, [p.loc, ...asArr(p.cast)].filter(Boolean).join(' ')], [2.2, ep.timeRange || ''], [1.8, p.s || ''], [1.2, AXES.flatMap(a => asArr(p.axes?.[a]).map(formatAxisItem)).join(' ')]] };
	});
	const maxRec = clampInt(cfg.resumMaxRecall, 1, 6, 2), picked = new Map(), latestEp = activeEps[activeEps.length - 1];
	let epScoreById = new Map();
	if (splitMode) {
	for (const ep of activeEps) if (ep.favorite) picked.set(ep.id, ep);
	for (let i = activeEps.length - 1; i >= 0 && picked.size < maxRec + [...picked.values()].filter(x => x.favorite).length; i -= 1) picked.set(activeEps[i].id, activeEps[i]);
	} else {
	const epBm = blendBm(epDocs), epBmR = rankMap(epBm), epSemR = rankMap(epSim), totEp = Math.max(1, epDocs.length);
	const scoredEps = epDocs.map(d => ({ ...d, score: hybridSc(hasEpSem, epSim.get(d.id) || 0, epBm.get(d.id) || 0, epSemR, epBmR, d.id) + 0.08 / Math.sqrt(1 + Math.max(0, totEp - 1 - d.pos) / 10) + (d.ep.favorite ? 0.5 : 0) }));
	epScoreById = new Map(scoredEps.map(d => [d.id, d.score]));
	for (const d of scoredEps) if (d.ep.favorite) picked.set(d.id, d.ep);
	if (latestEp) picked.set(latestEp.id, latestEp);
	for (const d of [...scoredEps].sort((a, b) => b.score - a.score || b.pos - a.pos)) {
	if (picked.size >= maxRec + [...picked.values()].filter(x => x.favorite).length) break;
	if (!picked.has(d.id)) picked.set(d.id, d.ep);
	}
	}
	const prioEps = [...picked.values()].sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.id === latestEp?.id ? 1 : 0) - (a.id === latestEp?.id ? 1 : 0) || (epScoreById.get(b.id) || 0) - (epScoreById.get(a.id) || 0) || cmpEpisode(b, a));
	const selectedArcs = [];
	let arcUsed = 0;
	for (const ep of prioEps) {
	const p = ep.packet || emptyPacket('llm'), epEndRec = asArr(ep.turnIds).map(id => store.recordsById.get(id)).filter(Boolean).pop() || null;
	const epEndPos = epEndRec ? (activePosById.get(epEndRec.id) ?? -1) : -1, epAgo = (!splitMode && epEndRec) ? formatTimeAgo(epEndRec.computedTime?.st, latestSt, epEndRec.turnIdx, latestTurnIdx, ep.origin) : '';
	const hdr = `[${ep.favorite ? '★ ' : ''}${ep.origin === 'inherited' ? 'Past-' : ''}EP${ep.seq} · T${ep.startTurnIdx + 1}~T${ep.endTurnIdx + 1}${ep.timeRange ? ` · ${ep.timeRange}` : ''}${epAgo ? ` · ${epAgo}` : ''}]`;
	const summaryStr = [hdr, p.s || ''].filter(Boolean).join('\n'), extraLines = [];
	for (const ax of AXES) {
	let added = 0;
	for (const it of (p.axes?.[ax] || [])) {
	if (added >= 2) break;
	const nk = ax === 'E' ? aliasIdx.resolveKey(it.key) : normalizeKey(it.key), subK = ax === 'E' ? aliasIdx.canonOf(it.key) : subjectOfKey(nk);
	if (!ep.favorite && (arcAxisSeen.has(ax + ':' + formatAxisItem(it)) || (ax === 'P' && isClosedP(epEndRec || { origin: ep.origin, turnIdx: ep.endTurnIdx, packet: p }, it)))) continue;
	const chg = !ep.favorite && (ax === 'E' || ax === 'W') && nk && epEndPos >= 0 && (latestActivePosByKey[ax].get(nk) > epEndPos || latestBySubject[ax].get(subK)?.aPos > epEndPos);
	const res = ax === 'N' ? findResolver(ep.origin, ep.endTurnIdx, it) : null, rawIt = formatAxisItem(it);
	extraLines.push({ rawKey: `${ax}:${rawIt}`, ln: `- ${ax}: ${rawIt}${chg ? ' (이후 변동)' : ''}${res ? ` (→ T${res.turnIdx + 1} 완료)` : ''}` });
	added += 1;
	}
	}
	if (p.resolved?.length) extraLines.push({ rawKey: '', ln: `- RESOLVED: ${p.resolved.join(', ')}` });
	const sep = selectedArcs.length ? 2 : 0;
	if (arcUsed + sep + summaryStr.length <= arcBudget) {
	selectedArcs.push({ ep, lines: [summaryStr], extraLines }); arcUsed += sep + summaryStr.length;
	} else if (!selectedArcs.length || ep.id === latestEp?.id || ep.favorite || (arcBudget - arcUsed - sep) >= Math.max(hdr.length + 60, 140)) {
	const sc = summaryStr.slice(0, Math.max(0, arcBudget - arcUsed - sep));
	if (sc.length > hdr.length + 8) { selectedArcs.push({ ep, lines: [sc], extraLines: [] }); arcUsed += sep + sc.length; }
	}
	}
	for (const ent of selectedArcs) for (const ex of ent.extraLines) {
	if (arcUsed + ex.ln.length + 1 > arcBudget) break;
	ent.lines.push(ex.ln); arcUsed += ex.ln.length + 1;
	if (ex.rawKey) arcAxisSeen.add(ex.rawKey);
	}
	arcCount = selectedArcs.length;
	if (arcCount) { selectedArcs.sort((a, b) => cmpEpisode(a.ep, b.ep)); arcBlock = `[STORY ARCS]\n${selectedArcs.map(x => x.lines.join('\n')).join('\n\n')}`; }
	}
	const totCand = Math.max(1, recallCand.length);
	const timeDecay = (rec, pos) => {
	const ord = 1 / Math.sqrt(1 + Math.max(0, totCand - 1 - pos) / 120), rSt = rec.computedTime?.st;
	if (latestSt && rSt && latestSt.ax === rSt.ax) {
	const gap = rSt.e < latestSt.s ? latestSt.s - rSt.e : (rSt.s > latestSt.e ? rSt.s - latestSt.e : 0), conf = rec.computedTime?.inherited ? 0.15 : timeConfidence(rSt);
	return conf / Math.sqrt(1 + gap / DAY_MIN / 15) + (1 - conf) * ord;
	}
	return ord;
	};
	const castBlock = buildActiveCastBlock(active, aliasIdx, latestCast, `${rawFocus}\n${queryText.slice(-600)}`, Math.min(420, Math.floor(totalBudget * 0.12)), arcAxisSeen, roleMap);
	const axisDocs = [];
	for (let pos = 0; pos < recallCand.length; pos += 1) {
	const rec = recallCand[pos], p = rec.packet;
	if (!hasValidPacket(p)) continue;
	const aPos = activePosById.get(rec.id) ?? -1;
	for (const axis of AXES) (p.axes?.[axis] || []).forEach((it, j) => {
	const nk = axis === 'E' ? aliasIdx.resolveKey(it.key) : normalizeKey(it.key), rawLine = formatAxisItem(it);
	if (!rec.favorite && (arcAxisSeen.has(`${axis}:${rawLine}`) || (nk && latestActivePosByKey[axis]?.get(nk) > aPos) || (axis === 'P' && isClosedP(rec, it)))) return;
	const alts = axis === 'E' ? aliasIdx.aliasesOf(aliasIdx.canonOf(it.key)).join(' ') : '';
	axisDocs.push({ id: `${rec.id}::${axis}::${j}`, recordId: rec.id, rec, aPos, turnIdx: rec.turnIdx, orderPos: pos, favorite: Boolean(rec.favorite), axis, key: it.key, normKey: nk, text: `${axis}: ${rawLine}${alts ? ' ' + alts : ''}`, fields: [[3.0, `${it.key || ''} ${alts}`], [2.2, `${p.loc || ''} ${rec.computedTime?.display || p.time || ''}`], [1.5, it.text || ''], [0.9, p.s || '']], rawLine });
	});
	}
	const axisBm = blendBm(axisDocs), bmR = rankMap(axisBm), semR = rankMap(turnSim), hitTurns = new Set();
	const sel = { E: [], W: [], N: [], P: [] }, axisBudget = Math.floor(Math.max(0, totalBudget - rulesCost - headBlock.length - arcBlock.length) * (activeEps.length ? 0.45 : 0.48));
	let axisUsed = 0;
	const scoredAxis = axisDocs.map(d => {
	let sc = hybridSc(hasTurnSem, turnSim.get(d.recordId) || 0, axisBm.get(d.id) || 0, semR, bmR, d.id, d.recordId);
	if (sc > 0 || d.favorite) {
	const hasNpc = !isMemQ && turnHasNpc(d.rec);
	sc += 0.08 * timeDecay(d.rec, d.orderPos) + emoBoost(d.rec) + (d.axis === 'P' ? 0.12 : 0) + (d.favorite ? 0.25 : 0) + (hasNpc ? 0.30 : 0);
	if (primaryOffScene && !d.favorite && !hasNpc) {
	if (d.axis === 'E') { const ec = mapCanon(aliasIdx.canonOf(d.key)); if (!activeNpcCanons.includes(ec) && !(ec === personaCanon && STANDING_REL_RE.test(d.rawLine))) sc = 0; }
	else if (d.axis === 'N') { if (turnHasAbsent(d.rec)) sc = 0; }
	else if (d.axis === 'W') {
	const rLoc = d.rec.packet?.loc || '', sameLoc = activeLoc && rLoc && !/꿈|환상|회상|dream|illusion/i.test(`${rLoc} ${d.rawLine}`) && (!primAltList.length || !mentionsEntityInText(d.rawLine, primAltList)) && Math.max(textOverlapRatio(rLoc, activeLoc, 'g:'), textOverlapRatio(activeLoc, rLoc, 'g:'), textOverlapRatio(d.key, activeLoc, 'g:')) >= 0.4;
	if (!sameLoc && turnHasAbsent(d.rec)) sc = 0;
	}
	}
	}
	return { ...d, score: sc };
	});
	for (const axis of AXES) {
	let pool = scoredAxis.filter(d => d.axis === axis && d.score > 0);
	if (axis !== 'N') {
	const lm = new Map();
	for (const it of pool) { const p = lm.get(it.normKey); if (!p || it.orderPos > p.orderPos) lm.set(it.normKey, it); }
	pool = [...lm.values()];
	}
	const pickedRaw = [];
	for (const it of pool.sort((a, b) => b.score - a.score || b.orderPos - a.orderPos)) {
	if (sel[axis].length >= maxPerAxis) break;
	if (axis === 'P' && pickedRaw.some(prev => textOverlapRatio(it.rawLine, prev, 'g:') >= 0.55)) continue;
	let line = `- [${formatTurnStamp(it.rec, latestSt, latestTurnIdx)}] ${it.rawLine}`;
	if (axis === 'E' || axis === 'W') {
	const ls = latestBySubject[axis].get(axis === 'E' ? aliasIdx.canonOf(it.key) : subjectOfKey(it.normKey));
	if (ls && ls.aPos > it.aPos && ls.normKey !== it.normKey) line += ` ↳ 이후 갱신(T${ls.turnIdx + 1}): ${ls.rawLine.slice(0, 64)}`;
	} else if (axis === 'N') {
	const res = findResolver(it.rec.origin, it.rec.turnIdx, { key: it.key, text: it.text });
	if (res) line += ` (→ T${res.turnIdx + 1} 완료)`;
	else if (pruneStale && it.rec.packet?.axes?.P?.some(pit => isStaleTransientPending(it.rec, pit, latestTurnIdx, latestSt, activeLoc) && textOverlapRatio(`${pit.key} ${pit.text}`, it.rawLine, 'g:') >= 0.4)) line += ' (시한 경과)';
	}
	if (axisUsed + line.length + 16 > axisBudget) break;
	sel[axis].push(line); axisUsed += line.length + 1; hitTurns.add(it.recordId); pickedRaw.push(it.rawLine);
	}
	}
	const axisLines = ['E', 'W', 'N'].flatMap(a => sel[a].length ? [`[${a}]`, ...sel[a]] : []);
	const axisBlock = axisLines.length ? `[AXIS SUMMARY]\n${axisLines.join('\n')}` : '';
	let openHooksHdr = '[OPEN HOOKS]';
	if (primaryOffScene && sel.P.length && primAltList.length && sel.P.every(ln => mentionsEntityInText(ln, primAltList) && (!npcAltList.length || !mentionsEntityInText(ln, npcAltList)))) {
	const pDisp = aliasIdx.displayOf(primaryCanon), nDisp = activeNpcCanons.map(c => aliasIdx.displayOf(c)).join(', '), lg = resIsoLang(pDisp + nDisp);
	openHooksHdr = lg === 'ko'
	? `[OPEN HOOKS — 오프씬(${pDisp}) 관련 기존 훅 · 현장의 ${nDisp}과 무관]`
	: lg === 'ja'
	? `[OPEN HOOKS — 場面外(${pDisp})の既存フック · 現場の${nDisp}とは無関係]`
	: `[OPEN HOOKS — Off-scene (${pDisp}) only; unrelated to ${nDisp}]`;
	}
	const openHooksBlock = sel.P.length ? `${openHooksHdr}\n${sel.P.join('\n')}` : '';
	const rawDocs = recallCand.map((rec, pos) => {
	const p = rec.packet || {}, castAlts = asArr(p.cast).flatMap(c => aliasIdx.aliasesOf(aliasIdx.canonOf(c))).join(' ');
	const bt = `${isGenericContinueInput(rec.cleanU) ? '' : (rec.cleanU || '')}\n${rec.cleanA || ''}`.trim();
	return { id: rec.id, rec, pos, text: bt ? `${bt}${castAlts ? '\n' + castAlts : ''}` : '', fields: bt ? [[3.0, `${asArr(p.cast).join(' ')} ${castAlts}`], [2.2, `${p.loc || ''} ${rec.computedTime?.display || p.time || ''}`], [1.8, p.s || ''], [1.2, AXES.flatMap(a => asArr(p.axes?.[a]).map(formatAxisItem)).join(' ')], [0.7, bt]] : [] };
	}).filter(d => d.text.length);
	const rawBm = blendBm(rawDocs), rawBmR = rankMap(rawBm), scoresById = {}, pinnedRaw = [], scoredRaw = [];
	for (const d of rawDocs) {
	const sem = turnSim.get(d.id) || 0, lex = rawBm.get(d.id) || 0, lb = hitTurns.has(d.id) ? 0.12 : 0, hasNpc = !isMemQ && turnHasNpc(d.rec);
	const base = hasTurnSem ? (sem > 0 || lex > 0 ? hybridSc(true, sem, lex, semR, rawBmR, d.id) + lb : 0) : (lex > 0 ? lex + lb * 2 : 0);
	let sc = (base > 0 ? base + 0.08 * timeDecay(d.rec, d.pos) + emoBoost(d.rec) + (hasNpc ? 0.30 : 0) : 0) + (d.rec.favorite ? 1 : 0);
	if (primaryOffScene && !d.rec.favorite && !hasNpc && turnHasAbsent(d.rec)) sc = 0;
	scoresById[d.id] = { score: Number(sc.toFixed(3)), selected: false, pinned: Boolean(d.rec.favorite) };
	if (d.rec.favorite) pinnedRaw.push({ ...d, score: sc });
	else if (sc > 0) scoredRaw.push({ ...d, score: sc });
	}
	scoredRaw.sort((a, b) => b.score - a.score || b.pos - a.pos);
	const rem = totalBudget - rulesCost - headBlock.length - arcBlock.length - axisBlock.length - openHooksBlock.length - (openHooksBlock ? 2 : 0) - 48;
	const rawExcerpts = [], rawExcerptIds = [], axisRef = [...axisLines, ...sel.P].join('\n');
	let rawUsed = 0;
	for (const hit of [...pinnedRaw, ...scoredRaw]) {
	if (rem - rawUsed < 240) break;
	const body = `${hit.rec.cleanU ? 'U: ' + hit.rec.cleanU : ''}\n${hit.rec.cleanA ? 'A: ' + hit.rec.cleanA : ''}`.trim();
	if (!hit.rec.favorite && axisRef && body.length < 300 && textOverlapRatio(body, axisRef) >= 0.8) continue;
	const hp = hit.rec.packet || {}, hitPos = activePosById.get(hit.id) ?? -1, notes = [];
	let firstRes = null, anyExpP = false;
	for (const pit of (hp.axes?.P || [])) {
	const res = findResolver(hit.rec.origin, hit.rec.turnIdx, pit);
	if (res) firstRes ||= res; else if (pruneStale && isStaleTransientPending(hit.rec, pit, latestTurnIdx, latestSt, activeLoc)) anyExpP = true;
	}
	const statusTag = firstRes ? ` · 완료됨(T${firstRes.turnIdx + 1})` : (anyExpP ? ' · 시한 경과' : '');
	if (firstRes?.summary) notes.push(`[이후 결과 · T${firstRes.turnIdx + 1}]: ${firstRes.summary.slice(0, 72)}`);
	const seenUpd = new Set(), updates = [];
	const chkSub = (ax, key) => {
	const later = latestBySubject[ax].get(ax === 'E' ? aliasIdx.canonOf(key) : subjectOfKey(normalizeKey(key)));
	if (!later || later.aPos <= hitPos || updates.length >= 2) return;
	const uk = `${later.rec.id}:${later.rawLine}`;
	if (!seenUpd.has(uk)) { seenUpd.add(uk); updates.push(`T${later.turnIdx + 1} ${later.rawLine.slice(0, 36)}`); }
	};
	for (const it of (hp.axes?.E || [])) chkSub('E', it.key);
	for (const c of (hp.cast || [])) chkSub('E', c);
	for (const it of (hp.axes?.W || [])) chkSub('W', it.key);
	if (updates.length) notes.push(`[이후 변동]: ${updates.join(' / ')}`);
	const noteStr = notes.join('\n'), hdr = `[${hit.rec.favorite ? '★ ' : ''}${formatTurnStamp(hit.rec, latestSt, latestTurnIdx)}${statusTag}]`;
	const footer = noteStr && (rem - rawUsed - hdr.length - noteStr.length - 4 >= 140) ? `\n${noteStr}` : '';
	const cap = Math.min(maxExcerptChars, rem - rawUsed - hdr.length - footer.length - 4);
	if (cap < 100) continue;
	const excerpt = body.length > cap ? `${body.slice(0, Math.max(80, cap - 3))}...` : body, fmt = `${hdr}\n${excerpt}${footer}`;
	if (rawUsed + fmt.length > rem) continue;
	rawExcerpts.push(fmt); rawExcerptIds.push(hit.id); rawUsed += fmt.length + 2; scoresById[hit.id].selected = true;
	}
	const mkAxisBlk = () => { const ls = ['E', 'W', 'N'].flatMap(a => sel[a].length ? [`[${a}]`, ...sel[a]] : []); return ls.length ? `[AXIS SUMMARY]\n${ls.join('\n')}` : ''; };
	const mkRawBlk = () => rawExcerpts.length ? `[PAST EPISODES]\n${rawExcerpts.join('\n\n')}` : '';
	let curAxisBlk = mkAxisBlk(), curRawBlk = mkRawBlk();
	const calcLen = () => {
	const hp = Boolean(arcBlock || curAxisBlk || curRawBlk || openHooksBlock);
	const parts = [hp ? rulesBlock : '', arcBlock, curAxisBlk, curRawBlk, openHooksBlock, castBlock, headBlock, cueBlock].filter(Boolean);
	return parts.length ? parts.join('\n\n').length + 31 : 0;
	};
	while (calcLen() > totalBudget && rawExcerpts.length > pinnedRaw.length) {
	rawExcerpts.pop();
	const poppedId = rawExcerptIds.pop();
	if (poppedId && scoresById[poppedId]) scoresById[poppedId].selected = false;
	curRawBlk = mkRawBlk();
	}
	if (calcLen() > totalBudget && rulesBlock !== shortRules) rulesBlock = shortRules;
	for (const dropAx of ['W', 'N', 'E']) while (calcLen() > totalBudget && sel[dropAx].length > 1) { sel[dropAx].pop(); curAxisBlk = mkAxisBlk(); }
	const hasPast = Boolean(arcBlock || curAxisBlk || curRawBlk || openHooksBlock);
	const fullParts = [hasPast ? rulesBlock : '', arcBlock, curAxisBlk, curRawBlk, openHooksBlock, castBlock, headBlock, cueBlock].filter(Boolean);
	const block = fullParts.length ? `<ARAYA_MEMORY>\n${fullParts.join('\n\n')}\n</ARAYA_MEMORY>` : '';
	let staticBlock = '', dynamicBlock = '';
	if (splitMode && block) {
	const sParts = [hasPast ? rulesBlock : '', arcBlock].filter(Boolean);
	const dParts = [curAxisBlk, curRawBlk, openHooksBlock, castBlock, headBlock, cueBlock].filter(Boolean);
	if (sParts.length) staticBlock = `<ARAYA_MEMORY role="archive">\n${sParts.join('\n\n')}\n</ARAYA_MEMORY>`;
	if (dParts.length) dynamicBlock = `<ARAYA_MEMORY role="live">\n${dParts.join('\n\n')}\n</ARAYA_MEMORY>`;
	}
	return {
	block, staticBlock, dynamicBlock, split: Boolean(staticBlock || dynamicBlock), openHooks,
	stats: {
	mode: isMemQ ? 'memory_query' : ((turnSim.size > 0 || epSim.size > 0) ? 'semantic_hybrid' : 'bm25_lexical'),
	latencyMs: Date.now() - startedAt, totalChars: block.length, budgetChars: totalBudget,
	activeTurns: active.length, episodeCount: arcCount, axisCount: AXES.reduce((s, a) => s + sel[a].length, 0),
	rawCount: rawExcerpts.length, castShown: Boolean(castBlock), split: Boolean(staticBlock && dynamicBlock),
	intent: isMemQ ? 'memory_query' : (isCont ? 'continue' : userIntent.type),
	block, scoresById, inputSource: resolvedQuery?.sourceKind || 'fallback'
	}
	};
};
const cancelCurrentJob = () => {
	if (state.activeJob?.running) state.activeJob.cancelRequested = true;
	if (state.autoJob?.running) state.autoJob.cancelRequested = true;
	syncFloatPill();
};
const writeInlinePacketToCommittedChat = async (scope, store, rec, pkt) => {
	const api = getApi();
	if (state.unloaded || Date.now() < modelReqActiveUntil || !rec || !hasValidPacket(pkt) || !isFn(api?.getChatFromIndex) || !isFn(api?.setChatToIndex) || !Number.isInteger(scope?.charIdx) || !Number.isInteger(scope?.chatIdx)) return false;
	try {
	const freshChat = await api.getChatFromIndex(scope.charIdx, scope.chatIdx);
	if (!freshChat || !isArr(freshChat.message) || (scope.chat?.id && freshChat.id !== scope.chat.id)) return false;
	const idSet = new Set(asArr(rec.msgChatIds));
	const targetMsg = [...freshChat.message].reverse().find((m, ri) => extractMessageRole(m) === 'assistant' && idSet.has(msgIdOf(m, freshChat.message.length - 1 - ri)));
	if (!targetMsg) return false;
	const liveStripped = stripPacketComments(extractMessageText(targetMsg)), recStripped = stripPacketComments(rec.rawA);
	if (liveStripped !== recStripped && !(liveStripped && recStripped && recStripped.endsWith(liveStripped))) return false;
	const updated = `${liveStripped}${liveStripped ? '\n' : ''}${formatInlinePacketComment(pkt)}`;
	if (isStr(targetMsg.data)) targetMsg.data = updated; else targetMsg.content = updated;
	await api.setChatToIndex(scope.charIdx, scope.chatIdx, freshChat);
	if (liveStripped === recStripped) { rec.rawA = updated; markRecordDirty(store, rec.id, false); }
	return true;
	} catch (_) { return false; }
};
const analyzeTurnWithLlm = async (scope, store, rec, prevRec, cfg) => {
	if (rec?.locked) return rec;
	let anchor = '';
	if (prevRec && hasValidPacket(prevRec.packet)) {
	const p = prevRec.packet;
	anchor = `${sceneMetaLine({ ...p, loc: p.loc || '-' }, prevRec.computedTime?.display || p.time || '-', '')}\nS: ${p.s || ''}`;
	}
	const prepped = await prepareMessagesWithCbsRegex(scope, store, cfg, [
	{ index: -1, role: 'user', text: rec.rawU },
	{ index: -1, role: 'assistant', text: rec.rawA }
	]);
	rec.cleanU = prepped[0].clean;
	rec.cleanA = prepped[1].clean;
	const curActive = getActiveRecords(store), rIdx = curActive.indexOf(rec);
	const priorActive = rIdx > 0 ? curActive.slice(0, rIdx) : [];
	const openHooks = priorActive.length ? buildMemoryLifecycle(priorActive, getActiveEpisodes(store), prevRec?.computedTime?.st || null, prevRec?.packet?.loc || '').openHooks : [];
	const knownIds = { personaName: store.manifest.personaName || '', charName: scope?.char?.name || store.manifest.charName || '' };
	const outText = await callHostLLM(buildLlmPacketMessages(rec, anchor, cfg, openHooks, knownIds), { cfg });
	const parsed = parseFlatPacket(outText, { source: 'llm', allowBare: true });
	if (!hasValidPacket(parsed)) throw new Error('패킷 파싱 실패');
	rec.packet = parsed; rec.updatedAt = Date.now();
	markRecordDirty(store, rec.id, false);
	if (cfg.packetMode === 'inline') await writeInlinePacketToCommittedChat(scope, store, rec, parsed);
	store.manifest.storyClock = computeStoryTimeline(getActiveRecords(store), cfg.storyAnchorDate, store.manifest.storyClockSeed, cfg.storyCalendar);
	return rec;
};
const uncoveredResumTurns = (store, cfg) => {
	const excl = clampInt(cfg.excludeRecentTurns, 0, 20, 4);
	const covered = new Set(getActiveEpisodes(store).flatMap(e => asArr(e.turnIds)));
	const live = getActiveRecords(store).filter(r => r.origin === 'live');
	const eligible = excl > 0 ? live.slice(0, Math.max(0, live.length - excl)) : live;
	return eligible.filter(r => !r.muted && !covered.has(r.id));
};
const findNextResumBatch = (store, cfg, allowIncompleteL0 = false) => {
	const interval = clampInt(cfg.resumIntervalTurns, 4, 40, 16);
	const uncovered = uncoveredResumTurns(store, cfg);
	if (uncovered.length < interval) return null;
	const batch = uncovered.slice(0, interval);
	return (!allowIncompleteL0 && batch.some(r => !hasValidPacket(r.packet) || r.packet.partial)) ? null : batch;
};
const generateEpisodeForTurns = async (store, batch, prevEps, cfg, scopeLabel, existingEp = null) => {
	if (existingEp?.locked) return existingEp;
	const batchIds = new Set(batch.map(r => r.id)), allActive = getActiveRecords(store);
	const firstIdx = allActive.findIndex(r => batchIds.has(r.id)), priorRecs = firstIdx > 0 ? allActive.slice(0, firstIdx) : [];
	const lastPrior = priorRecs[priorRecs.length - 1];
	const openHooks = priorRecs.length ? buildMemoryLifecycle(priorRecs, prevEps, lastPrior?.computedTime?.st || null, lastPrior?.packet?.loc || '').openHooks : [];
	const parsed = parseFlatPacket(await callHostLLM(buildEpisodeResumMessages(batch, prevEps, cfg, openHooks), { cfg }), { source: 'llm', allowBare: true });
	if (!hasValidPacket(parsed)) throw new Error('에피소드 패킷 파싱 실패');
	const turnIds = batch.map(r => r.id), timeRange = computeEpisodeTimeRange(batch);
	let ep = existingEp;
	if (ep) {
	ep.packet = parsed; ep.timeRange = timeRange; ep.updatedAt = Date.now();
	} else {
	const seq = Number(store.manifest.nextEpisodeSeq) || 1;
	store.manifest.nextEpisodeSeq = seq + 1;
	store.manifestDirty = true;
	ep = {
	id: `ep_${fnv1a64(turnIds.join(','))}`, seq, origin: 'live', turnIds,
	startTurnIdx: batch[0].turnIdx, endTurnIdx: batch[batch.length - 1].turnIdx,
	timeRange, favorite: false, packet: parsed, updatedAt: Date.now()
	};
	store.episodesById.set(ep.id, ep);
	}
	store.episodesDirty = true;
	if (cfg.embeddingEnabled) await embedAndStoreEpisodes(store, [ep], cfg);
	await saveChatStore(store, scopeLabel);
	return ep;
};
const resumPending = (store, cfg) => Math.floor(uncoveredResumTurns(store, cfg).length / clampInt(cfg.resumIntervalTurns, 4, 40, 16));
const missingVecCount = (store, active, eps, prof) => prof ? unembedded(active, store.vectorsById, prof).length + unembedded(eps, store.episodeVectorsById, prof).length : 0;
const computeSyncStatusSnapshot = (store, cfg) => {
	const active = getActiveRecords(store), activeEps = getActiveEpisodes(store);
	const missingL0 = active.filter(r => r.origin === 'live' && isMissingRec(r)).length;
	const pendingResum = cfg.resumEnabled ? resumPending(store, cfg) : 0;
	const missingVec = missingVecCount(store, active, activeEps, embeddingProfileKey(cfg));
	const bo = syncBackoff.get(store.chatKey);
	const snap = { missingL0, pendingResum, missingVec, pausedUntil: bo?.pausedUntil || 0, lastError: bo?.lastError || '' };
	state.syncStatus[store.chatKey] = snap;
	return snap;
};
const runMaintenanceJob = async (kind, options = {}) => {
	if (state.activeJob?.running) throw new Error('이미 실행 중인 작업이 있습니다.');
	const { scope, cfg, store } = await loadScopeCtx(true, true), active = getActiveRecords(store), curProf = embeddingProfileKey(cfg);
	if (kind === 'sync_all') syncBackoff.delete(scope.chatKey);
	let targets = [], singleEp = null, resumBatches = 0;
	if (kind === 'cold_start') targets = active.filter(r => r.origin === 'live' && !r.muted && r.packet?.source === 'none');
	else if (kind === 'recover_missing' || kind === 'sync_all') targets = active.filter(r => r.origin === 'live' && isMissingRec(r));
	else if (kind === 'reanalyze') {
	if (options.targetId) {
	const one = active.find(r => r.id === options.targetId) || store.recordsById.get(options.targetId);
	if (one?.locked) throw new Error('잠긴 기억입니다. 먼저 잠금을 해제해 주세요.');
	targets = one ? [one] : [];
	} else targets = (options.recentCount > 0 ? active.slice(-Number(options.recentCount)) : active.slice()).filter(r => !r.locked);
	} else if (kind === 'backfill_embeddings') {
	if (!curProf) throw new Error('임베딩이 꺼져 있거나 설정되지 않았습니다.');
	targets = unembedded(active, store.vectorsById, curProf);
	} else if (kind === 'resummarize') {
	if (options.episodeId) {
	singleEp = store.episodesById.get(options.episodeId) || null;
	if (singleEp?.locked) throw new Error('잠긴 에피소드입니다. 먼저 잠금을 해제해 주세요.');
	} else resumBatches = resumPending(store, cfg);
	}
	const syncResum = cfg.resumEnabled ? resumPending(store, cfg) : 0;
	const syncVec = cfg.embeddingEnabled ? missingVecCount(store, active, getActiveEpisodes(store), curProf) : 0;
	const totalWork = kind === 'resummarize' ? (singleEp ? 1 : resumBatches) : (kind === 'sync_all' ? targets.length + syncResum + syncVec : targets.length);
	const job = { kind, running: true, cancelRequested: false, done: 0, total: Math.max(targets.length, totalWork), failed: 0, currentTurnIdx: -1, lastError: '' };
	state.activeJob = job;
	const emit = () => { if (isFn(options.onProgress)) try { options.onProgress({ ...job }); } catch (_) {} uiJobTick(); };
	emit();
	const drainResum = async allowInc => {
	while (!job.cancelRequested && !state.unloaded) {
	const batch = findNextResumBatch(store, cfg, allowInc);
	if (!batch) break;
	job.currentTurnIdx = batch[0].turnIdx; emit();
	try { await generateEpisodeForTurns(store, batch, getActiveEpisodes(store), cfg, scope.label); job.done += 1; }
	catch (err) { job.failed += 1; job.lastError = errMsg(err); break; }
	emit();
	}
	};
	const backfill = async (items, step, fn) => {
	for (let i = 0; i < items.length; i += step) {
	if (job.cancelRequested || state.unloaded) break;
	job.currentTurnIdx = items[i]?.turnIdx ?? items[i]?.startTurnIdx ?? -1; emit();
	const n = await fn(items.slice(i, i + step));
	if (kind === 'backfill_embeddings' || kind === 'sync_all') {
	job.done += n; if (job.done > job.total) job.total = job.done;
	if (kind === 'backfill_embeddings') job.failed += Math.min(step, items.length - i) - n;
	}
	await saveChatStore(store, scope.label); emit();
	}
	};
	try {
	const embStep = cfg.embeddingProvider === 'voyage-context' ? clampInt(cfg.resumIntervalTurns, 4, 32, 16) : 16;
	if (kind === 'backfill_embeddings') await backfill(targets, embStep, b => embedAndStoreRecords(store, b, cfg));
	else if (kind === 'resummarize') {
	if (singleEp) {
	try {
	const batch = (singleEp.turnIds || []).map(id => store.recordsById.get(id)).filter(Boolean);
	if (!batch.length) throw new Error('대상 턴이 없습니다.');
	await generateEpisodeForTurns(store, batch, getActiveEpisodes(store).filter(e => e.seq < singleEp.seq), cfg, scope.label, singleEp);
	job.done = 1;
	} catch (err) { job.failed = 1; job.lastError = errMsg(err); }
	} else await drainResum(true);
	} else {
	for (const rec of targets) {
	if (job.cancelRequested || state.unloaded) break;
	job.currentTurnIdx = rec.turnIdx; emit();
	try {
	const cur = getActiveRecords(store), idx = cur.indexOf(rec);
	await analyzeTurnWithLlm(scope, store, rec, idx > 0 ? cur[idx - 1] : null, cfg);
	if (cfg.embeddingEnabled && kind !== 'sync_all') await embedAndStoreRecords(store, [rec], cfg);
	await saveChatStore(store, scope.label); job.done += 1;
	} catch (err) { job.failed += 1; job.lastError = errMsg(err); }
	emit();
	}
	if (kind === 'sync_all' && cfg.resumEnabled) await drainResum(false);
	if (kind === 'sync_all' && cfg.embeddingEnabled && curProf) {
	await backfill(unembedded(getActiveRecords(store), store.vectorsById, curProf), embStep, b => embedAndStoreRecords(store, b, cfg));
	await backfill(unembedded(getActiveEpisodes(store), store.episodeVectorsById, curProf), 8, b => embedAndStoreEpisodes(store, b, cfg));
	}
	}
	computeSyncStatusSnapshot(store, cfg);
	} finally { job.running = false; emit(); }
	return { ...job };
};
const saveManualPacket = async (chatKey, targetId, rawPacketText, isEp = false, label = '') => {
	const parsed = parseFlatPacket(rawPacketText, { source: 'manual', allowBare: true });
	if (!hasValidPacket(parsed)) throw new Error('패킷 형식을 확인해 주세요 (예: S: 요약).');
	const store = await loadChatStore(chatKey), cfg = await getEffectiveCfg(chatKey);
	const x = (isEp ? store.episodesById : store.recordsById).get(targetId);
	if (!x) throw new Error('대상을 찾을 수 없습니다.');
	x.packet = parsed; x.locked = true; x.updatedAt = Date.now();
	if (isEp) {
	store.episodesDirty = true;
	if (store.episodeVectorsById.delete(x.id)) store.epVecDirty = true;
	} else {
	const vecDel = store.vectorsById.delete(x.id);
	markRecordDirty(store, x.id, vecDel);
	store.manifest.storyClock = computeStoryTimeline(getActiveRecords(store), cfg.storyAnchorDate, store.manifest.storyClockSeed, cfg.storyCalendar);
	store.manifest.aliases = buildEntityAliasIndex(getActiveRecords(store), getActiveEpisodes(store)).toPlainObject();
	}
	await saveChatStore(store, label);
	computeSyncStatusSnapshot(store, cfg);
	return x;
};
const exportChatBackup = async (options = {}) => {
	const { scope, store } = await loadScopeCtx(true, true);
	const activeIds = new Set([...store.manifest.inheritedIds, ...store.manifest.activeChain]);
	const records = [...getActiveRecords(store)];
	if (options.includeDormant) for (const rec of store.recordsById.values()) if (!activeIds.has(rec.id)) records.push(rec);
	const episodes = options.includeDormant ? [...store.episodesById.values()] : [...getActiveEpisodes(store)];
	const vectors = {}, episodeVectors = {};
	if (options.includeVectors !== false) {
	for (const rec of records) if (store.vectorsById.has(rec.id)) vectors[rec.id] = store.vectorsById.get(rec.id);
	for (const ep of episodes) if (store.episodeVectorsById.has(ep.id)) episodeVectors[ep.id] = store.episodeVectorsById.get(ep.id);
	}
	return {
	schema: 'araya.backup.v1', version: PLUGIN_VERSION, exportedAt: new Date().toISOString(),
	sourceChatKey: scope.chatKey, sourceLabel: scope.label,
	storyClockSeed: store.manifest.storyClock || store.manifest.storyClockSeed || null,
	records, vectors, episodes, episodeVectors
	};
};
const importChatBackup = async (rawInput, mode = 'migrate') => {
	const payload = isStr(rawInput) ? JSON.parse(rawInput) : rawInput;
	if (!payload || payload.schema !== 'araya.backup.v1' || !isArr(payload.records)) throw new Error('올바른 ARAYA JSON 백업 형식이 아닙니다.');
	const { scope, cfg, store } = await loadScopeCtx(true, false), m = store.manifest, now = Date.now(), isMig = mode === 'migrate';
	const vecs = payload.vectors && typeof payload.vectors === 'object' ? payload.vectors : {};
	const epVecs = payload.episodeVectors && typeof payload.episodeVectors === 'object' ? payload.episodeVectors : {};
	if (isMig && payload.storyClockSeed) { m.storyClockSeed = payload.storyClockSeed; store.manifestDirty = true; }
	let imported = 0;
	for (const r of payload.records) {
	if (!r?.id) continue;
	const rec = { ...r, favorite: Boolean(r.favorite), locked: Boolean(r.locked), muted: isMig ? false : Boolean(r.muted), origin: isMig ? 'inherited' : (r.origin || 'live'), cleanU: applySourceFilter(r.rawU ?? r.cleanU ?? '', cfg), cleanA: applySourceFilter(r.rawA ?? r.cleanA ?? '', cfg), updatedAt: now };
	store.recordsById.set(rec.id, rec);
	if (rec.origin === 'inherited' && !m.inheritedIds.includes(rec.id)) m.inheritedIds.push(rec.id);
	const v = vecs[r.id];
	if (v?.q8) store.vectorsById.set(rec.id, v);
	markRecordDirty(store, rec.id, Boolean(v?.q8)); imported += 1;
	}
	if (isArr(payload.episodes)) {
	let maxSeq = Number(m.nextEpisodeSeq) || 1;
	for (const r of payload.episodes) {
	if (!r?.id) continue;
	const ep = { ...r, favorite: Boolean(r.favorite), locked: Boolean(r.locked), muted: isMig ? false : Boolean(r.muted), origin: isMig ? 'inherited' : (r.origin || 'live'), updatedAt: now };
	store.episodesById.set(ep.id, ep); store.episodesDirty = true;
	if (Number(ep.seq) >= maxSeq) maxSeq = Number(ep.seq) + 1;
	if (epVecs[r.id]?.q8) { store.episodeVectorsById.set(ep.id, epVecs[r.id]); store.epVecDirty = true; }
	}
	m.nextEpisodeSeq = maxSeq; store.manifestDirty = true;
	}
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope); computeSyncStatusSnapshot(store, cfg);
	return { imported, mode, chatKey: scope.chatKey };
};
const isModelRequest = requestType => {
	const r = lc(trim(requestType));
	return r === 'model' || r === 'main';
};
const recordIgnored = requestType => {
	const k = lc(trim(requestType)) || 'empty';
	state.stats.ignoredRequests[k] = (state.stats.ignoredRequests[k] || 0) + 1;
};
const cleanMessageContent = (content, opts = {}) => {
	const stripAraya = opts.stripArtifacts !== false, stripLegacy = opts.stripLegacyHayaku === true;
	const stripPh = opts.stripPlaceholder === true, isSystem = opts.isSystem === true;
	let removed = 0;
	const cleanStr = s => {
	let out = s;
	if (stripAraya || stripLegacy) {
	const r = stripArayaContextArtifacts(out, { isSystem, stripAraya, stripLegacyHayaku: stripLegacy });
	out = r.text;
	removed += r.removedCount;
	}
	if (stripPh) out = stripPlaceholders(out);
	return out;
	};
	if (isStr(content)) return { content: cleanStr(content), removed };
	if (isArr(content)) {
	let changed = false;
	const nextParts = [];
	for (const part of content) {
	if (isStr(part)) {
	const c = cleanStr(part);
	if (c !== part) changed = true;
	if (c) nextParts.push(c);
	} else if (part && typeof part === 'object') {
	let nextPart = part;
	for (const key of ['text', 'content']) {
	if (isStr(part[key])) {
	const c = cleanStr(part[key]);
	if (c !== part[key]) { if (nextPart === part) nextPart = { ...part }; nextPart[key] = c; changed = true; }
	}
	}
	if ((nextPart.type === 'text' || isStr(nextPart.text)) && !nextPart.text && !nextPart.content && Object.keys(nextPart).length <= 2) {
	changed = true; continue;
	}
	nextParts.push(nextPart);
	} else nextParts.push(part);
	}
	return { content: changed ? nextParts : content, removed };
	}
	return { content, removed: 0 };
};
const sanitizeOutgoingMessages = (messages, opts = { stripArtifacts: true, stripPlaceholder: true }) => {
	let strippedCount = 0;
	const out = [];
	for (const m of messages) {
	if (!m) { out.push(m); continue; }
	const res = cleanMessageContent(m.content, { ...opts, isSystem: m.role === 'system' });
	strippedCount += res.removed;
	const isEmptyStr = isStr(res.content) && !res.content.trim();
	const isEmptyArr = isArr(res.content) && !res.content.length;
	if (m.role === 'system' && res.removed > 0 && (isEmptyStr || isEmptyArr)) continue;
	out.push(res.content === m.content ? m : { ...m, content: res.content });
	}
	return { messages: out, strippedCount };
};
const injectIntoMessages = (messages, memoryInput, packetGuide, cfg = state.cfg, targetUserIdx = -1, cutInfo = null) => {
	const cutRemoved = cutInfo?.removedSet, filteredMsgs = filterCutMessages(messages, cutInfo);
	const isObj = memoryInput && typeof memoryInput === 'object';
	const useSplit = Boolean(isObj && memoryInput.split && (memoryInput.staticBlock || memoryInput.dynamicBlock));
	const memoryBlock = isObj ? (memoryInput.block || '') : str(memoryInput);
	const staticBlk = useSplit ? (memoryInput.staticBlock || '') : memoryBlock;
	const dynBlk = useSplit ? (memoryInput.dynamicBlock || '') : '';
	const queryRewrite = isObj ? trim(memoryInput.queryRewrite || '') : '';
	const sanitized = sanitizeOutgoingMessages(filteredMsgs, {
	stripArtifacts: cfg.cleanContextPackets !== false,
	stripLegacyHayaku: cfg.cleanLegacyHayakuPackets === true,
	stripPlaceholder: false
	});
	const cleanMsgs = sanitized.messages, hasPh = cleanMsgs.some(m => isStr(m?.content) && m.content.includes(PH_MEMORY));
	let replacedPh = false;
	const out = cleanMsgs.map(m => {
	if (!m || !isStr(m.content) || !hasPh || !m.content.includes(PH_MEMORY)) return m;
	let c = m.content;
	if (!replacedPh && staticBlk) {
	const idx = c.indexOf(PH_MEMORY);
	c = c.slice(0, idx) + staticBlk + c.slice(idx + PH_MEMORY.length);
	replacedPh = true;
	}
	c = stripPlaceholders(c);
	return c === m.content ? m : { ...m, content: c };
	}).filter(m => !(m?.role === 'system' && isStr(m.content) && !m.content.trim()));
	if (useSplit && staticBlk && !replacedPh) {
	let pIdx = out.findIndex(m => m && (m.role === 'user' || m.role === 'assistant' || hasChatProvenance(m)));
	if (pIdx < 0) pIdx = out.length;
	out.splice(pIdx, 0, { role: 'system', content: staticBlk });
	}
	const findTargetUser = () => {
	if (targetUserIdx >= 0 && !(cutRemoved?.size > 0) && !useSplit && out[targetUserIdx]?.role === 'user') return targetUserIdx;
	for (let i = out.length - 1; i >= 0; i -= 1) if (out[i]?.role === 'user' && hasChatProvenance(out[i])) return i;
	for (let i = out.length - 1; i >= 0; i -= 1) if (out[i]?.role === 'user') return i;
	return -1;
	};
	if (queryRewrite) {
	const uIdx = findTargetUser();
	if (uIdx >= 0) out[uIdx] = { ...out[uIdx], content: queryRewrite };
	}
	const insertBeforeTargetUser = content => {
	if (!content) return;
	const idx = findTargetUser(), msg = { role: 'system', content };
	if (idx >= 0) out.splice(idx, 0, msg); else out.push(msg);
	};
	const tailMem = useSplit ? dynBlk : (!hasPh ? memoryBlock : '');
	if (tailMem && packetGuide) insertBeforeTargetUser(`${tailMem}\n\n${packetGuide}`);
	else {
	if (tailMem) insertBeforeTargetUser(tailMem);
	if (packetGuide) insertBeforeTargetUser(packetGuide);
	}
	let finalOut = cfg.cleanContextPackets === false ? postSanitizeMemoryMessages(out, cfg) : out;
	if (cfg.postReconcileFooter !== false) finalOut = reconcileFooterContractMessages(finalOut, cfg);
	return { messages: finalOut, strippedCount: sanitized.strippedCount };
};
const handleBeforeRequest = async (messages = [], requestType = '') => {
	if (state.unloaded) return messages;
	if (!isModelRequest(requestType) || state.inFlightSelfLlm || isHardAuxiliaryPrompt(messages)) {
	recordIgnored(requestType);
	return messages;
	}
	const list = asArr(messages);
	modelReqActiveUntil = Date.now() + 90000;
	try {
	return await withTimeout((async () => {
	const { scope, cfg, store } = await loadScopeCtx(false, false);
	if (!cfg.enabled) return sanitizeOutgoingMessages(list).messages;
	state.stats.handledModelRequests += 1;
	const effectiveChat = trimChatForInFlightReroll(scope.chat, list);
	const effectiveScope = effectiveChat === scope.chat ? scope : { ...scope, chat: effectiveChat };
	const { preppedChatMsgs } = await syncLiveChat(store, effectiveChat, effectiveScope.label, cfg, effectiveScope);
	const pIds = extractPromptIdentities(list, effectiveScope.char?.name || store.manifest.charName, store.manifest.personaName);
	if (pIds.personaName && store.manifest.personaName !== pIds.personaName) { store.manifest.personaName = pIds.personaName; store.manifestDirty = true; }
	if (pIds.charName && store.manifest.charName !== pIds.charName) { store.manifest.charName = pIds.charName; store.manifestDirty = true; }
	const resolvedQuery = resolveUserInputAndContext(list, effectiveChat, preppedChatMsgs, cfg);
	const isMemQ = Boolean(resolvedQuery.memQuery);
	const cutInfo = await evaluateContextCut(store, effectiveChat, list, cfg, { readOnly: isMemQ });
	const recallCfg = isMemQ ? {
	...cfg,
	totalBudgetChars: Math.min(20000, clampInt(cfg.totalBudgetChars, 800, 20000, 4500) * 2),
	maxItemsPerAxis: Math.min(12, clampInt(cfg.maxItemsPerAxis, 1, 12, 3) + 3),
	excludeRecentTurns: 0,
	splitMemoryInjection: false
	} : cfg;
	const recall = await buildRecallContext(store, list, recallCfg, resolvedQuery, cutInfo);
	const guide = (!resolvedQuery.isOoc && cfg.packetMode === 'inline') ? buildInlinePacketGuide(cfg, recall.openHooks) : '';
	const memPayload = {
	block: recall.block, staticBlock: recall.staticBlock, dynamicBlock: recall.dynamicBlock, split: recall.split,
	queryRewrite: isMemQ ? `[ARAYA MEMORY QUERY]\n${resolvedQuery.memQuery.query}` : ''
	};
	const injected = injectIntoMessages(list, memPayload, guide, cfg, resolvedQuery.targetUserMsgIdx, cutInfo);
	state.stats.lastRecall = {
	...recall.stats, strippedArtifacts: injected.strippedCount,
	cutIndex: cutInfo.cutIndex, omittedCount: cutInfo.omittedCount, cacheFrozen: Boolean(cutInfo.cacheFrozen),
	at: Date.now(), chatKey: scope.chatKey
	};
	return injected.messages;
	})(), BEFORE_REQ_TIMEOUT_MS, '기억 주입');
	} catch (_) {
	return sanitizeOutgoingMessages(list).messages;
	}
};
const runAutoCatchup = async (preloadedScope = null) => {
	if (state.unloaded || state.activeJob?.running) return;
	const scope = preloadedScope || await resolveCurrentChatScope(false);
	if (!scope?.chatKey) return;
	if (autoSyncInFlight.has(scope.chatKey)) { if (preloadedScope || !pendingCatchup.has(scope.chatKey)) pendingCatchup.set(scope.chatKey, preloadedScope || true); return; }
	if (state.inFlightSelfLlm) return;
	autoSyncInFlight.add(scope.chatKey);
	try {
	const cfg = await getEffectiveCfg(scope.chatKey);
	if (!cfg.enabled) return;
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	const allowL0 = cfg.packetMode === 'llm' || (cfg.packetMode === 'inline' && cfg.autoSyncEnabled === true);
	const bo = syncBackoff.get(scope.chatKey) || { failStreak: 0, pausedUntil: 0, lastError: '' };
	let paused = bo.pausedUntil > Date.now();
	const tryStep = async fn => {
	try { await fn(); bo.failStreak = 0; bo.pausedUntil = 0; bo.lastError = ''; return true; }
	catch (err) { bo.failStreak += 1; bo.lastError = errMsg(err); if (bo.failStreak >= 2) { bo.pausedUntil = Date.now() + 180000; paused = true; } return false; }
	};
	const autoJob = { kind: 'sync_all', running: false, cancelRequested: false, done: 0, total: 0 };
	state.autoJob = autoJob;
	if (allowL0 && !paused) {
	const live = getActiveRecords(store).filter(r => r.origin === 'live'), latest = live[live.length - 1];
	const cap = cfg.autoSyncEnabled ? clampInt(cfg.autoSyncMaxTurns, 1, 10, 3) : 1, queue = [];
	if (latest && isMissingRec(latest)) queue.push(latest);
	if (cfg.autoSyncEnabled) for (const r of live) { if (queue.length >= cap) break; if (r !== latest && isMissingRec(r)) queue.push(r); }
	if (queue.length) { autoJob.running = true; autoJob.total = queue.length; syncFloatPill(); }
	for (const rec of queue) {
	if (paused || autoJob.cancelRequested || state.unloaded || state.activeJob?.running || !store.manifest.activeChain.includes(rec.id)) break;
	await tryStep(async () => { const cur = getActiveRecords(store), i = cur.indexOf(rec); await analyzeTurnWithLlm(scope, store, rec, i > 0 ? cur[i - 1] : null, cfg); await saveChatStore(store, scope.label); autoJob.done += 1; syncFloatPill(); });
	}
	}
	if (cfg.autoSyncEnabled && cfg.resumEnabled && !paused && !autoJob.cancelRequested && !state.unloaded && !state.activeJob?.running) {
	const batch = findNextResumBatch(store, cfg, !allowL0);
	if (batch) { autoJob.running = true; autoJob.total += 1; syncFloatPill(); await tryStep(async () => { await generateEpisodeForTurns(store, batch, getActiveEpisodes(store), cfg, scope.label); autoJob.done += 1; }); }
	}
	syncBackoff.set(scope.chatKey, bo);
	const prof = embeddingProfileKey(cfg);
	if (cfg.embeddingEnabled && prof && !state.unloaded && !state.activeJob?.running) {
	const activeRecs = getActiveRecords(store), missL0 = unembedded(activeRecs, store.vectorsById, prof);
	const live = activeRecs.filter(r => r.origin === 'live'), latest = live[live.length - 1];
	const batchL0 = cfg.autoSyncEnabled ? missL0.slice(-16) : (latest && missL0.includes(latest) ? [latest] : []);
	if (batchL0.length) await embedAndStoreRecords(store, batchL0, cfg);
	if (cfg.autoSyncEnabled) { const missL1 = unembedded(getActiveEpisodes(store), store.episodeVectorsById, prof).slice(0, 8); if (missL1.length) await embedAndStoreEpisodes(store, missL1, cfg); }
	}
	await saveChatStore(store, scope.label); computeSyncStatusSnapshot(store, cfg);
	} finally {
	if (state.autoJob) { state.autoJob.running = false; state.autoJob = null; syncFloatPill(); }
	autoSyncInFlight.delete(scope.chatKey);
	const q = pendingCatchup.get(scope.chatKey);
	if (q !== undefined) { pendingCatchup.delete(scope.chatKey); if (!state.unloaded) Promise.resolve().then(() => runAutoCatchup(q === true ? null : q)).catch(() => {}); }
	}
};
const handleAfterRequest = async (content = '', requestType = '') => {
	if (state.unloaded) return content;
	if (!isModelRequest(requestType) || state.inFlightSelfLlm) { recordIgnored(requestType); return content; }
	modelReqActiveUntil = 0;
	Promise.resolve().then(() => runAutoCatchup()).catch(() => {});
	return content;
};
const handleChatOutput = async arg => {
	if (state.unloaded || state.inFlightSelfLlm) return;
	modelReqActiveUntil = 0;
	let preloaded = null;
	if (arg && arg.chat && arg.char) {
	rememberChar(arg.char, arg.chat.id);
	preloaded = {
	chatKey: makeChatKey(arg.char, arg.chat, arg.characterIndex || 0, arg.chatIndex || 0),
	label: `${arg.char.name || 'Character'} #${(Number(arg.chatIndex) || 0) + 1}`,
	chat: arg.chat, char: liteChar(arg.char),
	charIdx: Number(arg.characterIndex) || 0, chatIdx: Number(arg.chatIndex) || 0
	};
	lastChatKey = preloaded.chatKey; lastChatIdx = `${preloaded.charIdx}:${preloaded.chatIdx}`;
	}
	await runAutoCatchup(preloaded).catch(() => {});
};
// Display runs when a chat is opened: cheaply notice a chat switch so the sync process hook stops using the old chat's cut/cfg.
const probeChatSwitch = () => {
	const api = getApi(), now = Date.now();
	if (state.unloaded || probeInFlight || now - lastIdxProbe < 250 || !isFn(api?.getCurrentChatIndex)) return;
	lastIdxProbe = now;
	probeInFlight = true;
	Promise.all([api.getCurrentCharacterIndex?.() ?? 0, api.getCurrentChatIndex()])
	.then(async ([a, b]) => {
	if (state.unloaded) return;
	const idx = `${Number(a) || 0}:${Number(b) || 0}`;
	if (idx === lastChatIdx && lastChatKey) return;
	lastChatKey = '';
	const sc = await resolveCurrentChatScope(false);
	if (!state.unloaded && sc?.chatKey) await loadChatOverride(sc.chatKey);
	}).catch(() => {}).finally(() => { probeInFlight = false; });
};
const scrubPacketForDisplay = content => { probeChatSwitch(); return isStr(content) ? stripPacketComments(content) : content; };
const CUT_COND = `{{or::{{equal::{{getvar::${CUT_VAR}}}::null}}::{{greater_equal::{{chat_index}}::{{getvar::${CUT_VAR}}}}}}}`;
const handleProcessScript = content => {
	const ov = (lastChatKey && state.chatOverrides.get(lastChatKey)) || {}, pc = k => (k in ov ? ov[k] : state.cfg[k]);
	if (state.unloaded || !pc('enabled') || !isStr(content)) return content;
	let out = pc('cleanContextPackets') !== false ? stripPacketComments(content) : content;
	if (pc('cleanLegacyHayakuPackets') === true) out = stripLegacyHayakuPackets(out);
	const activeCut = lastChatKey ? (cutByChat.get(lastChatKey) ?? -1) : -1;
	if (activeCut > 0) {
	out = cutMode === 'var'
	? `{{#if ${CUT_COND}}}\n${out}\n{{/if}}`
	: `{{#if {{greater_equal::{{chat_index}}::${activeCut}}}}}\n${out}\n{{/if}}`;
	}
	return out;
};
const UI_CSS = '&{--bg:#0f1218;--sf:#171b24;--s2:#202633;--bd:#2b3242;--tx:#e8ebf1;--mu:#8e97a9;--ac:#4f7fff;--ok:#5ccf98;--okb:#173a2b;--wn:#f2b860;--wnb:#3b2d15;--dg:#ff7480;position:fixed;inset:0;z-index:99999;background:var(--bg);color:var(--tx);font:14px/1.5 system-ui,-apple-system,sans-serif;display:flex;flex-direction:column}@media(prefers-color-scheme:light){&{--bg:#f4f5f8;--sf:#fff;--s2:#eceef3;--bd:#dce0e8;--tx:#1b1f27;--mu:#667085;--ac:#2f66f0;--ok:#16834f;--okb:#e2f4ea;--wn:#965800;--wnb:#fcefd9;--dg:#c8303e}}*{box-sizing:border-box}.hd{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--sf);border-bottom:1px solid var(--bd)}.sp{flex:1}.ll-body{flex:1;overflow:auto;padding:14px 12px 40px;max-width:720px;width:100%;margin:0 auto}button,input,select{font:inherit;font-size:13px;color:var(--tx);border:1px solid var(--bd);border-radius:8px;min-height:34px}button{background:var(--sf);padding:6px 12px;cursor:pointer}button.pri{background:var(--ac);border-color:var(--ac);color:#fff}button.dg{color:var(--dg)}button.armed{background:var(--dg);border-color:var(--dg);color:#fff}button.ln{border:0;background:none;color:var(--ac);padding:0 2px;min-height:0}button.wide{width:100%;margin-top:10px}.tb{display:flex;background:var(--s2);border-radius:9px;padding:2px;flex:none}.tb button{border:0;background:none;color:var(--mu);min-height:30px}.tb button.on{background:var(--sf);color:var(--tx);font-weight:600}input,select{background:var(--bg);padding:6px 9px;min-width:0}.cd,.ls,.sg{background:var(--sf);border:1px solid var(--bd);border-radius:12px}.cd,.sg{margin-bottom:12px}.cd{padding:12px 14px}.ls{overflow:hidden}.sg{display:block;padding:0 14px}.tg{font-size:11px;padding:1px 7px;border-radius:6px;background:var(--s2);color:var(--mu);white-space:nowrap}.st.ok,.tg.ok{background:var(--okb)}.st.wn,.tg.wn{background:var(--wnb)}.st.ok,.st.wn{border-color:transparent}.st.ok b,.tg.ok{color:var(--ok)}.st.wn b,.tg.wn{color:var(--wn)}.pg{height:6px;border-radius:9px;background:var(--s2);margin:10px 0 6px;overflow:hidden}.pg i{display:block;height:100%;background:var(--ac)}.row,.btns,.sr{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.row{margin-bottom:10px}.row.sb{justify-content:space-between;margin:0}#ll-search{flex:1}.mu{color:var(--mu);font-size:12px}.it,.f,.sr{border-top:1px solid var(--bd)}.it:first-child,.sg>.f:first-child,h4+.f,summary+.f{border-top:0}.it.op{background:var(--s2)}.ih{display:flex;gap:8px;align-items:center;padding:10px 14px;cursor:pointer}.ih .n,.ih .s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ih .n{flex:none;max-width:120px}.ih .s{flex:1;min-width:0}.it.op .s{white-space:normal;font-weight:600}.fv{color:var(--wn)}.id{padding:0 14px 12px}.ax{display:grid;grid-template-columns:52px minmax(0,1fr);gap:4px 10px;font-size:13px;margin:4px 0 8px}.ax>span{color:var(--mu)}.btns{gap:6px;margin:8px 0}pre{white-space:pre-wrap;word-break:break-word;font-size:12px;background:var(--bg);border:1px solid var(--bd);border-radius:8px;padding:10px;max-height:320px;overflow:auto;margin:6px 0}code{font-size:12px}.sg>summary{padding:12px 0;font-weight:600;cursor:pointer;list-style:none;display:flex;justify-content:space-between}.sg>summary:after{content:"▾";color:var(--mu)}.sg[open]>summary:after{content:"▴"}summary::-webkit-details-marker{display:none}.sg[open]{padding-bottom:10px}details:not(.sg)>summary{cursor:pointer;color:var(--mu);font-size:12px;padding:6px 0}h4{margin:16px 0 2px;font-size:12px;color:var(--mu)}.f{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0}.f>div{min-width:0}.f input[type=number]{width:100px}.f.w{display:block}.f.w input{width:100%;margin-top:6px}input.sw{appearance:none;-webkit-appearance:none;width:42px;height:24px;min-height:24px;padding:0;border:0;border-radius:99px;background:var(--bd);position:relative;flex:none;cursor:pointer}input.sw:before{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}input.sw:checked{background:var(--ac)}input.sw:checked:before{left:21px}.sr{gap:6px;padding:8px 0}.sr input:not([type=checkbox]){flex:1;min-width:140px}@media(max-width:600px){.ll-body{padding:10px 10px 40px}button,input:not(.sw),select{min-height:40px}.ar-chat{display:none}}#araya-toast-root{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;z-index:100001;pointer-events:none}.ato{pointer-events:auto;display:flex;gap:12px;align-items:center;padding:9px 14px;border-radius:10px;background:#232a38;color:#fff;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.35)}.ato.err{background:#80262f}.ato button{border:0;background:none;color:#9dbcff;padding:0;min-height:0;font-weight:600}.ed{width:100%;min-height:124px;font:12px/1.45 ui-monospace,monospace;background:var(--bg);color:var(--tx);border:1px solid var(--bd);border-radius:8px;padding:8px;resize:vertical;margin:6px 0}';
// Scope every selector under the UI root ("&" = the root itself); @-rules pass through.
const ensureUiStyle = doc => {
	if (doc.getElementById('araya-style')) return;
	const st = doc.createElement('style'), R = `#${UI_ROOT_ID}`;
	st.id = 'araya-style';
	st.textContent = UI_CSS.replace(/([^{}]+)\{/g, (m, sel) => sel.trim()[0] === '@' ? m : `${sel.split(',').map(x => x.trim() === '&' ? R : `${R} ${x.trim()}`).join(',')}{`);
	doc.head?.appendChild(st);
};
const showToast = (msg, kind = 'ok', act = '') => {
	const doc = getDoc(), root = doc?.getElementById('araya-toast-root');
	if (!root) return;
	const el = doc.createElement('div');
	el.className = `ato ${kind}`; el.textContent = String(msg);
	if (act) {
	root.querySelectorAll?.(`[data-act="${act}"]`).forEach(x => x.parentElement?.remove());
	const bt = doc.createElement('button'); bt.dataset.act = act; bt.textContent = '되돌리기'; el.appendChild(bt); }
	root.appendChild(el);
	setTimeout(() => { try { el.remove?.(); } catch (_) {} }, act ? 4500 : kind === 'err' ? 4000 : 2600);
};
const downloadJsonFile = (filename, data) => {
	const doc = getDoc();
	if (!doc || typeof Blob === 'undefined' || !URL?.createObjectURL) return false;
	try {
	const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
	const a = doc.createElement('a'); a.href = url; a.download = filename;
	doc.body?.appendChild(a); a.click?.(); a.remove?.();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
	return true;
	} catch (_) { return false; }
};
// [type, label, hint, min|options, max]; b=switch n=number s=select t=text p=password
const CFG_FIELDS = {
	enabled: ['b', 'ARAYA 사용'],
	autoSyncEnabled: ['b', '답변마다 자동으로 기억', '새 턴을 자동으로 분석해요'],
	contextCutterEnabled: ['b', '긴 채팅 자동 줄이기', '이미 기억한 오래된 턴을 요청에서 빼요'],
	embeddingEnabled: ['b', '의미 검색 (임베딩)', '뜻이 비슷한 기억도 찾아요. 임베딩 API가 필요해요'],
	embeddingProvider: ['s', '제공자', '', [['openai', 'OpenAI 호환'], ['voyage', 'Voyage'], ['voyage-context', 'Voyage Context']]],
	embeddingUrl: ['t', 'API 주소'], embeddingModel: ['t', '모델'], embeddingKey: ['p', 'API 키'],
	embeddingDims: ['n', '차원', '0이면 모델 기본값', 0, 8192],
	totalBudgetChars: ['n', '기억 예산 (글자)', '', 800, 20000], maxItemsPerAxis: ['n', '종류별 최대 항목', '', 1, 12],
	contextTurns: ['n', '검색에 쓰는 최근 턴', '', 1, 12], excludeRecentTurns: ['n', '주입하지 않을 최근 턴', '이미 대화에 보이는 턴이에요', 0, 20],
	maxExcerptChars: ['n', '원문 발췌 최대 글자', '', 240, 3000],
	autoSyncMaxTurns: ['n', '한 번에 자동 분석할 턴', '', 1, 10],
	resumEnabled: ['b', '에피소드로 묶기', '여러 턴을 한 줄거리로 요약해요'], resumIntervalTurns: ['n', '에피소드당 턴 수', '', 4, 40],
	resumMaxRecall: ['n', '주입할 에피소드 수', '', 1, 6], resumInputMode: ['s', '묶을 때 쓰는 내용', '', [['packet', '분석 결과'], ['raw', '원문']]],
	contextCutterMaxTokens: ['n', '줄이기 시작할 토큰', '', 4000, 200000], contextCutterTrimPercent: ['n', '한 번에 줄일 비율 (%)', '', 5, 80],
	contextCutterPreserveMessages: ['n', '항상 남길 최근 메시지', '', 2, 50], contextCutterOnlyMemorized: ['b', '기억한 턴만 줄이기'],
	contextCutterCacheTtlSec: ['n', '캐시 유지 시간 (초)', '이 시간 안에는 줄이는 위치를 고정해요', 0, 3600],
	splitMemoryInjection: ['b', '정적·동적 2단 분리 주입', '장기 요약은 위쪽에 고정해 프롬프트 캐시를 살려요'],
	packetMode: ['s', '분석 방식', 'llm은 별도 요청으로, inline은 답변과 함께 분석해요', [['llm', '별도 요청 (llm)'], ['inline', '답변과 함께 (inline)']]],
	packetLang: ['s', '기억 언어', '', [['source', '원문 언어'], ['ko', '한국어'], ['en', 'English'], ['ja', '日本語'], ['zh', '中文']]],
	llmMode: ['s', '별도 요청 모델 (LLM mode)', '', ['otherAx', 'translate', 'memory', 'emotion', 'model', 'custom'].map(x => [x, x])],
	llmCustomMode: ['t', 'custom mode 이름'], llmStaticModel: ['t', 'staticModel'], llmAllowPlugins: ['b', 'allowPlugins'],
	llmTimeoutMs: ['n', 'LLM 대기 시간 (ms)', '', 5000, 300000], embeddingTimeoutMs: ['n', '임베딩 대기 시간 (ms)', '', 500, 60000],
	cleanContextPackets: ['b', '요청에서 분석 표식 정리', '직전 응답의 ARAYA 주석·이전 주입 기억을 요청에서 정리해요'],
	postPruneStaleHooks: ['b', '만료 대기 훅 정리', '시간·장면이 지난 일시적 대기(P) 훅을 자동 정리해요 (장기 약속·기한은 유지)'],
	postIsolateSceneEntities: ['b', '장면 인물 격리 · 호칭 통합', '메인 캐릭터 부재 시 오프씬 기억 혼입을 막고 역할 호칭을 주인공과 통합해요'],
	postReconcileFooter: ['b', '푸터 · 패킷 위치 충돌 보정', 'Leave <statusdata>·HAYAKU·ARAYA 패킷 출력 순서 충돌 문구를 자동 정리해요'],
	storyAnchorDate: ['t', '이야기 기준일 (YYYY-MM-DD)'],
	storyCalendar: ['t', '작중 역법 (비우면 그레고리력)', '예: 황제력|월:30x12|요일:빛,불 또는 음력/기원전'],
	cleanLegacyHayakuPackets: ['b', 'HAYAKU 패킷 컨텍스트 정리', '컨텍스트에 남은 구 HAYAKU 패킷을 함께 정리해요']
};
const CFG_RERENDER = new Set(['embeddingEnabled', 'llmMode']);
const BUDGET_PRESETS = [['적게', 2500, 2], ['보통', 4500, 3], ['많이', 8000, 5]];
const AXIS_LABEL = { E: '인물', W: '세계', N: '사건', P: '목표' };
const JOB_LABEL = { sync_all: '기억 채우는', recover_missing: '기억 채우는', cold_start: '기억 채우는', reanalyze: '다시 분석하는', resummarize: '에피소드 묶는', backfill_embeddings: '벡터 채우는' };
const DANGER_ACTS = new Set(['del-one', 'del-ep', 'prune-dormant', 'clear-emb-cache', 'pick-file-restore', 'clear-chat-rx', 'clear-chat-cfg', 'sr-reset']);
let uiCache = null, uiSeq = 0, uiJobTimer = null, uiSaveChain = Promise.resolve();
const disarmBtn = () => {
	const a = state.ui.armed;
	if (!a) return;
	clearTimeout(a.timer);
	state.ui.armed = null;
	if (a.btn) { a.btn.textContent = a.label; a.btn.classList?.remove?.('armed'); }
};
const SR_DIRTY = '변경한 규칙을 적용해 주세요.';
const srRow = p => ({ custom: false, value: '', open: '', close: '', action: 'ignoredTags', control: null, ...p });
const saveScopedCfg = (chatKey, patch) => state.ui.scope === 'chat' ? saveChatCfg(chatKey, patch) : saveCfg(patch);
const ub = (act, lbl, cls = '', ex = '') => `<button${cls ? ` class="${cls}"` : ''} data-act="${act}"${ex}>${lbl}</button>`;
const utg = (t, c = '') => `<span class="tg${c ? ' ' + c : ''}">${escHtml(t)}</span>`;
const optHtml = (arr, cur) => arr.map(([x, l]) => `<option value="${x}"${x === cur ? ' selected' : ''}>${l}</option>`).join('');
const parseCfgInput = (k, el) => {
	const [t, , , a, b] = CFG_FIELDS[k];
	if (t === 'b') return Boolean(el.checked);
	if (t === 'n') return clampInt(el.value, a, b, DEFAULT_CFG[k]);
	return t === 's' ? el.value : trim(el.value);
};
const cfgFieldHtml = (k, c) => {
	const [t, lbl, hint = '', a] = CFG_FIELDS[k], v = c[k], id = `cfg-${k}`, h = hint ? `<div class="mu">${hint}</div>` : '';
	const ctrl = t === 'b' ? `<input type="checkbox" class="sw" id="${id}" data-cfg="${k}"${v ? ' checked' : ''}>`
	: t === 's' ? `<select id="${id}" data-cfg="${k}">${optHtml(a, v)}</select>`
	: `<input id="${id}" data-cfg="${k}" type="${t === 'n' ? 'number' : t === 'p' ? 'password' : 'text'}" value="${escHtml(v ?? '')}"${t === 'p' ? ' autocomplete="off"' : ''}>`;
	return `<label class="f${t !== 'b' && t !== 's' && t !== 'n' ? ' w' : ''}"><div>${lbl}${h}</div>${ctrl}</label>`;
};
// Live turns/episodes are rebuilt from the chat, so "delete" would only regenerate them; they get mute instead.
const forgetBtn = (x, act, delAct) => x.origin === 'inherited'
	? ub(delAct, '삭제', 'dg', ` data-id="${escHtml(x.id)}"`)
	: ub(act, x.muted ? '다시 기억하기' : '기억에서 빼기', x.muted ? '' : 'dg', ` data-id="${escHtml(x.id)}"`);
const itemGrid = (pairs, p) => {
	const rows = pairs.filter(([, x]) => x).map(([k, x]) => `<span>${k}</span><div>${escHtml(x)}</div>`);
	for (const ax of AXES) for (const it of (p.axes?.[ax] || [])) rows.push(`<span>${AXIS_LABEL[ax]}</span><div><b>${escHtml(it.key)}</b> ${escHtml(it.text)}</div>`);
	return rows.length ? `<div class="ax">${rows.join('')}</div>` : '<div class="mu">분석된 내용이 없어요.</div>';
};
const rowCardHtml = (id, op, meta, summary, fav, tags, body) => {
	const head = `<div class="ih" data-act="toggle" data-id="${id}"><span class="mu n">${meta}</span><span class="s">${fav ? '<span class="fv">★</span> ' : ''}${escHtml(summary)}</span>${tags}</div>`;
	return op ? `<div class="it op">${head}<div class="id">${body}</div></div>` : `<div class="it">${head}</div>`;
};
const pktEdHtml = (id, p, isEp) => `<textarea id="ar-pkt-ed" class="ed" placeholder="S: 요약\nLOC: 장소 | TIME: 시각 | CAST: 인물\nE: 인물.속성 | 상태">${escHtml(packetToEditText(p))}</textarea><div class="btns">${ub('save-pkt', '저장·잠금', 'pri', ` data-id="${id}" data-ep="${isEp ? 1 : 0}"`)}${ub('cancel-edit', '취소')}</div>`;
const recRowHtml = (r, v) => {
	const p = r.packet || emptyPacket('none'), op = state.ui.expandedId === r.id, id = escHtml(r.id), sc = v.scores[r.id], ed = op && state.ui.editingId === r.id;
	const t0 = r.computedTime?.display || p.time || '', t = t0 === '불명' ? '' : t0;
	const tags = (r.locked ? utg('잠금', 'ok') : '') + (r.muted ? utg('뺌') : (sc?.selected ? utg(`주입 ${Number(sc.score).toFixed(2)}`, 'ok') : '') + (p.source === 'none' ? utg('미기억', 'wn') : p.partial ? utg('일부만', 'wn') : ''));
	const meta = `${r.origin === 'inherited' ? '이어받음' : `T${r.turnIdx + 1}`}${t ? ` · ${escHtml(t)}` : ''}`;
	const body = op ? (ed ? pktEdHtml(id, p, false) : `${itemGrid([['시각', t], ['장소', p.loc], ['등장', (p.cast || []).join(', ')]], p)}<details><summary>원문 보기</summary><pre>${escHtml(`U: ${r.cleanU}\n\nA: ${r.cleanA}`)}</pre></details><div class="btns">${ub('toggle-fav', r.favorite ? '★ 고정 해제' : '☆ 고정', '', ` data-id="${id}"`)}${ub('edit-pkt', '편집', '', ` data-id="${id}"`)}${r.locked ? ub('toggle-lock', '잠금 해제', '', ` data-id="${id}" data-ep="0"`) : ub('reanalyze-one', '다시 분석', '', ` data-id="${id}"`)}${forgetBtn(r, 'mute-one', 'del-one')}</div>`) : '';
	return rowCardHtml(id, op, meta, p.s || r.cleanU.slice(0, 80) || '(요약 없음)', r.favorite, tags, body);
};
const epRowHtml = ep => {
	const p = ep.packet || emptyPacket('llm'), op = state.ui.expandedId === ep.id, id = escHtml(ep.id), ed = op && state.ui.editingId === ep.id;
	const body = op ? (ed ? pktEdHtml(id, p, true) : `${itemGrid([['기간', ep.timeRange], ['장소', p.loc], ['등장', (p.cast || []).join(', ')], ['해결됨', (p.resolved || []).join(', ')]], p)}<div class="btns">${ub('toggle-ep-fav', ep.favorite ? '★ 고정 해제' : '☆ 고정', '', ` data-id="${id}"`)}${ub('edit-pkt', '편집', '', ` data-id="${id}"`)}${ep.locked ? ub('toggle-lock', '잠금 해제', '', ` data-id="${id}" data-ep="1"`) : ub('resum-one', '다시 묶기', '', ` data-id="${id}"`)}${forgetBtn(ep, 'mute-ep', 'del-ep')}</div>`) : '';
	return rowCardHtml(id, op, `EP${ep.seq} · T${ep.startTurnIdx + 1}~${ep.endTurnIdx + 1}`, p.s || '(요약 없음)', ep.favorite, (ep.locked ? utg('잠금', 'ok') : '') + (ep.muted ? utg('뺌') : '') + (ep.origin === 'inherited' ? utg('이어받음') : ''), body);
};
const listHtml = v => {
	const ui = state.ui, q = ui.searchQuery.trim().toLowerCase(), fm = ui.filterMode, fav = ui.favOnly, lim = ui.limit || 80;
	const has = s => !q || s.toLowerCase().includes(q);
	const items = fm === 'episodes'
	? [...v.eps].reverse().filter(ep => (!fav || ep.favorite) && has(`${ep.packet?.s || ''}\n${ep.packet?.loc || ''}\n${ep.timeRange || ''}`))
	: v.recs.filter(r => (!fav || r.favorite) && (fm !== 'missing' || isMissingRec(r)) && has(`${r.cleanU}\n${r.cleanA}\n${r.packet?.s || ''}\n${r.packet?.loc || ''}\n${r.computedTime?.display || ''}`))
	.sort((a, b) => (b.turnIdx - a.turnIdx) || ((b.updatedAt || 0) - (a.updatedAt || 0)));
	if (!items.length) return `<div class="cd mu">${q ? `‘${escHtml(ui.searchQuery.trim())}’와 맞는 기억이 없어요.` : fav ? '고정한 기억이 없어요.' : fm === 'episodes' ? '아직 에피소드가 없어요.' : fm === 'missing' ? '기억되지 않은 턴이 없어요.' : '아직 기억이 없어요.'}</div>`;
	const rows = items.slice(0, lim).map(x => fm === 'episodes' ? epRowHtml(x) : recRowHtml(x, v)).join('');
	return `<div class="ls">${rows}</div>${items.length > lim ? ub('more', `${items.length - lim}개 더 보기`, 'wide') : ''}`;
};
const statusHtml = v => {
	const job = state.activeJob, s = v.snap;
	if (job?.running) {
	const pct = job.total ? Math.min(100, Math.round(job.done / job.total * 100)) : 0;
	return `<div class="cd st"><b>${JOB_LABEL[job.kind] || '작업하는'} 중이에요 · ${job.done}/${job.total}</b><div class="pg"><i style="width:${pct}%"></i></div><div class="row sb"><span class="mu">${job.currentTurnIdx >= 0 ? `T${job.currentTurnIdx + 1} 처리 중` : '준비 중'}${job.failed ? ` · 실패 ${job.failed}` : ''}</span>${ub('cancel-job', '중단')}</div></div>`;
	}
	const fill = ub('fill', '지금 채우기', 'pri wide');
	let cls = 'ok', title = '모두 기억했어요', extra = '', btn = '';
	if (!v.cfg.enabled) { cls = ''; title = 'ARAYA가 꺼져 있어요'; btn = ub('enable', '켜기', 'pri wide'); }
	else if (s.pausedUntil > Date.now()) { cls = 'wn'; title = '자동 기억이 잠시 멈췄어요'; extra = `${escHtml(s.lastError || '오류가 반복됐어요')} · ${Math.max(1, Math.ceil((s.pausedUntil - Date.now()) / 60000))}분 뒤 다시 시도해요`; btn = fill; }
	else if (s.missingL0) { cls = 'wn'; title = `${s.missingL0}턴이 아직 기억되지 않았어요`; extra = ub('filter', '어떤 턴인지 보기', 'ln', ' data-val="missing"'); btn = fill; }
	else if (s.pendingResum) { cls = 'wn'; title = `에피소드 ${s.pendingResum}개를 더 묶을 수 있어요`; btn = fill; }
	else if (s.missingVec) { cls = 'wn'; title = `의미 검색 벡터 ${s.missingVec}개가 비어 있어요`; btn = fill; }
	const sub = `대화 ${v.recs.length}턴 · 에피소드 ${v.eps.length}${v.clock && v.clock !== '불명' ? ` · ${escHtml(v.clock)}` : ''}`;
	const last = job && !job.running && job.failed ? `<div class="mu">마지막 작업에서 ${job.failed}개가 실패했어요${job.lastError ? `: ${escHtml(job.lastError)}` : ''}</div>` : '';
	return `<div class="cd st ${cls}"><b>${title}</b><div class="mu">${sub}</div>${extra ? `<div class="mu">${extra}</div>` : ''}${last}${btn}</div>`;
};
const paintList = () => {
	const el = getDoc()?.getElementById(UI_ROOT_ID)?.querySelector?.('.ar-list');
	if (!el || !uiCache || state.ui.activeTab !== 'viewer') return renderUiBody();
	el.innerHTML = listHtml(uiCache);
};
const syncFloatPill = () => {
	const doc = getDoc();
	if (!doc?.body) return;
	const job = state.activeJob?.running ? state.activeJob : (state.autoJob?.running ? state.autoJob : null);
	const cur = doc.getElementById(FLOAT_PILL_ID);
	if (!job || state.ui.open || state.unloaded) { cur?.remove?.(); return; }
	let pill = cur;
	if (!pill) {
	pill = doc.createElement('div');
	pill.id = FLOAT_PILL_ID;
	pill.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99998;display:flex;gap:8px;align-items:center;padding:6px 12px;border-radius:99px;background:#171b24;color:#e8ebf1;border:1px solid #2b3242;font:12px/1.3 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35)';
	pill.addEventListener('click', ev => { if (ev.target?.closest?.('[data-fstop]')) { ev.stopPropagation(); cancelCurrentJob(); } else openUI(); });
	doc.body.appendChild(pill);
	}
	pill.innerHTML = `<span style="cursor:pointer">📚 ${escHtml(`${JOB_LABEL[job.kind] || '작업'} ${job.done}/${job.total}`)}</span><button data-fstop="1" style="border:0;border-radius:99px;padding:2px 8px;background:#80262f;color:#fff;font:inherit;cursor:pointer">${job.cancelRequested ? '중단 중' : '중단'}</button>`;
};
const uiJobTick = () => {
	syncFloatPill();
	if (!state.ui.open) return;
	if (!state.activeJob?.running) { if (uiJobTimer) clearTimeout(uiJobTimer); uiJobTimer = null; renderUiBody(); return; }
	if (uiJobTimer) return;
	uiJobTimer = setTimeout(() => {
	uiJobTimer = null;
	const el = getDoc()?.getElementById(UI_ROOT_ID)?.querySelector?.('.ar-st');
	if (el && uiCache && state.ui.activeTab === 'viewer' && state.activeJob?.running) el.innerHTML = statusHtml(uiCache);
	}, 250);
};
const applyCfgPatch = patch => (uiSaveChain = uiSaveChain.then(async () => {
	const scope = await resolveCurrentChatScope(false), chat = state.ui.scope === 'chat';
	const prev = chat ? { ...(await loadChatOverride(scope.chatKey)) } : Object.fromEntries(Object.keys(patch).map(k => [k, state.cfg[k]]));
	await saveScopedCfg(scope.chatKey, patch);
	state.ui.undo = { chat, chatKey: scope.chatKey, prev };
	showToast(chat ? '이 채팅에 저장했어요' : '저장했어요', 'ok', 'undo');
}).catch(err => showToast(`저장하지 못했어요: ${err.message}`, 'err')));
const renderUiBody = async () => {
	const root = getDoc()?.getElementById(UI_ROOT_ID), bodyEl = root?.querySelector('.ll-body');
	if (!bodyEl) return;
	const seq = ++uiSeq, ui = state.ui;
	if (ui.activeTab !== 'settings') ui.activeTab = 'viewer';
	const { scope, cfg: effCfg, store } = await loadScopeCtx(true, true), m = store.manifest;
	const chatOv = await loadChatOverride(scope.chatKey), recs = getActiveRecords(store), eps = getActiveEpisodes(store);
	const snap = computeSyncStatusSnapshot(store, effCfg), lr = state.stats.lastRecall;
	const scores = lr?.chatKey === scope.chatKey ? (lr?.scoresById || {}) : {};
	const v = { cfg: effCfg, snap, recs, eps, scores, clock: m.storyClock?.display ? `${m.storyClock.display}${m.storyClock.weekday ? ` (${m.storyClock.weekday})` : ''}` : '' };
	let html = '';
	if (ui.activeTab === 'viewer') {
	const fm = ui.filterMode;
	html = `<div class="ar-st">${statusHtml(v)}</div><div class="row"><input id="ll-search" placeholder="기억 검색" value="${escHtml(ui.searchQuery)}"><div class="tb">${ub('filter', '턴', fm !== 'episodes' ? 'on' : '', ' data-val="active"')}${ub('filter', '에피소드', fm === 'episodes' ? 'on' : '', ' data-val="episodes"')}</div>${ub('fav-only', '★', ui.favOnly ? 'pri' : '', ' title="고정한 기억만 보기" aria-label="고정한 기억만 보기"')}</div>${fm === 'missing' ? `<div class="row">${utg('기억되지 않은 턴만 보는 중', 'wn')}${ub('filter', '모두 보기', 'ln', ' data-val="active"')}</div>` : ''}<div class="ar-list">${listHtml(v)}</div>`;
	} else {
	const isChat = ui.scope === 'chat', c = isChat ? effCfg : state.cfg, ovN = Object.keys(chatOv).length;
	const fld = k => cfgFieldHtml(k, c), flds = ks => ks.map(fld).join(''), h4 = t => `<h4>${t}</h4>`, mu = t => `<div class="mu">${t}</div>`, btns = s => `<div class="btns">${s}</div>`;
	const sec = (k, t, inner) => `<details class="sg"${ui.secs[k] ? ' open' : ''}><summary data-act="sec" data-sec="${k}">${t}</summary>${inner}</details>`;
	const scopeHtml = isChat
	? `<div class="cd st wn"><b>이 채팅 전용 설정을 바꾸는 중이에요</b>${mu(ovN ? `공통 설정과 다른 항목 ${ovN}개` : '아직 공통 설정과 같아요')}${btns(`${ub('set-scope', '공통 설정으로', '', ' data-val="global"')}${ovN ? ub('clear-chat-cfg', '이 채팅 설정 지우기', 'dg') : ''}`)}</div>`
	: `<div class="row mu"><span>모든 채팅 공통 설정 · 바꾸면 바로 저장돼요</span>${ub('set-scope', `이 채팅만 따로 설정${ovN ? ` (${ovN})` : ''}`, 'ln', ' data-val="chat"')}</div>`;
	const preset = `<div class="f"><div>기억 분량${mu('대화에 넣는 기억의 양이에요')}</div><div class="tb">${BUDGET_PRESETS.map(([l, bc, mx], i) => ub('preset', l, c.totalBudgetChars === bc && c.maxItemsPerAxis === mx ? 'on' : '', ` data-val="${i}"`)).join('')}</div></div>`;
	const embed = c.embeddingEnabled ? `${flds(['embeddingProvider', 'embeddingUrl', 'embeddingModel', 'embeddingKey', 'embeddingDims'])}${btns(`${ub('test-embed', '연결 테스트')}${ub('job', `벡터 채우기${snap.missingVec ? ` (${snap.missingVec})` : ''}`, '', ' data-kind="backfill_embeddings"')}`)}` : '';
	const basic = `<div class="sg">${fld('enabled')}${fld('autoSyncEnabled')}${preset}${fld('contextCutterEnabled')}${fld('embeddingEnabled')}${embed}</div>`;
	// 원문 읽기 규칙: RisuAI 정규식 + LIBRA 원문 분석 규칙
	const reg = await collectRegexEntries(scope, store, effCfg), offSet = new Set(m.regexOff || []);
	const grp = (title, src, list) => !list.length ? '' : `<details><summary>${escHtml(title)} · 켜짐 ${list.filter(e => !offSet.has(regexKey(src, e))).length}/${list.length}</summary>${list.map(e => `<label class="f"><div><b>${escHtml(e.comment || '(이름 없음)')}</b>${mu(`<code>${escHtml(e.in.slice(0, 60))}</code>`)}</div><input type="checkbox" class="sw" data-rx="${escHtml(regexKey(src, e))}"${!offSet.has(regexKey(src, e)) ? ' checked' : ''}></label>`).join('')}</details>`;
	const sw = (id, on, lbl) => `<label class="f"><div>${lbl}</div><input type="checkbox" class="sw" id="${id}"${on ? ' checked' : ''}></label>`;
	const sk = isChat ? `chat:${scope.chatKey}` : 'global';
	if (!ui.srDraft || ui.srDraft.scopeKey !== sk) {
	const er = resolveEffectiveSourceRules(c), rows = [];
	for (const act of ['ignoredTags', 'unwrapTags', 'sourceTags']) for (const e of er[act]) rows.push(typeof e === 'object' ? srRow({ custom: true, open: e.open, close: e.close, action: act }) : srRow({ value: e, action: act }));
	for (const ctrl of er.controls) { const cf = SOURCE_CONTROL_FORMS[ctrl]; if (cf) rows.push(srRow({ custom: true, open: cf.open, close: cf.close, control: ctrl })); }
	rows.push(srRow());
	ui.srDraft = { scopeKey: sk, rows };
	}
	const actOpts = [['ignoredTags', '내용 전체 제외'], ['unwrapTags', '태그만 제거'], ['sourceTags', '이 안만 분석']];
	const srRows = ui.srDraft.rows.map((r, i) => `<div class="sr">${r.custom ? `<input data-sr-open="${i}" placeholder="시작 표식" value="${escHtml(r.open)}"><input data-sr-close="${i}" placeholder="끝 표식 (비우면 단일)" value="${escHtml(r.close)}">` : `<input data-sr-val="${i}" placeholder="태그 이름 또는 <tag>예시</tag>" value="${escHtml(r.value)}">`}<select data-sr-act="${i}">${optHtml(actOpts, r.action)}</select><label class="mu"><input type="checkbox" data-sr-custom="${i}"${r.custom ? ' checked' : ''}> 시작·끝 표식</label>${r.control ? utg(SOURCE_CONTROL_FORMS[r.control]?.label || r.control) : ''}${ub('sr-del', '삭제', 'dg', ` data-idx="${i}"`)}</div>`).join('');
	const pv = ui.srPreview, scn = ui.srScan;
	const pvHtml = pv ? `<div>${utg(pv.label || '미리보기')}${pv.warnings?.length ? ` <span class="mu" style="color:var(--dg)">${escHtml(pv.warnings.join(' '))}</span>` : ''}<pre>${escHtml(pv.text || '(분석할 내용 없음)')}</pre></div>` : '';
	const scHtml = isArr(scn) ? `<div>${scn.length ? scn.map(it => `<div class="sr">${utg(it.name)}${it.hint ? utg(it.hint) : ''}<span class="mu">${it.messages}개 · ${it.count}회</span>${it.action ? utg(actOpts.find(x => x[0] === it.action)?.[1] || it.action, 'ok') : ub('sr-quick', '+ 제외', '', ` data-name="${escHtml(it.name)}"`)}<code class="mu">${escHtml(it.example)}</code></div>`).join('') : mu('찾은 태그나 표식이 없어요.')}</div>` : '';
	const rules = h4('RisuAI 정규식 · 이 채팅에 적용') + sw('rx-useChar', effCfg.useCharRegex, '캐릭터 정규식 사용') + sw('rx-useMod', effCfg.useModuleRegex, '모듈 정규식 사용') + btns(`${ub('refresh-mod-rx', '모듈 정규식 새로고침')}${ub('pick-chat-rx', '정규식 JSON 올리기')}${reg.chatUpload ? ub('clear-chat-rx', '올린 정규식 지우기', 'dg') : ''}<input type="file" id="ll-rx-file" accept=".json" hidden>`) + grp(reg.chatUpload ? '올린 정규식' : '캐릭터 editprocess', reg.charSrc, reg.charList) + grp('모듈 editprocess', 'module', reg.modList) + (!reg.charList.length && !reg.modList.length ? mu('적용된 editprocess 정규식이 없어요.') : '') +
	h4('원문 분석 규칙') + mu(escHtml(ui.srStatus || '기억할 때 원문에서 빼거나 남길 부분을 정해요.')) + srRows + btns(`${ub('sr-apply', '규칙 적용', 'pri')}${ub('sr-add', '+ 규칙 추가')}${ub('sr-preview', '현재 채팅 미리보기')}${ub('sr-scan', '채팅에서 태그 찾기')}${ub('sr-reset', '기본값 복원', 'dg')}`) + pvHtml + scHtml + `<details><summary>규칙 사용 방법</summary>${mu('태그 이름, 여는 태그 또는 XML 예시를 입력하세요. 비태그는 ‘시작·끝 표식’을 켜세요. 순서는 ‘이 안만 분석 → 내용 전체 제외 → 태그만 제거’입니다.')}</details>`;
	const prof = embeddingProfileKey(effCfg), vecCount = prof ? recs.filter(r => store.vectorsById.get(r.id)?.profileKey === prof).length : 0;
	const estKb = Math.round((JSON.stringify([...store.recordsById.values()]).length + JSON.stringify([...store.episodesById.values()]).length + JSON.stringify([...store.vectorsById.values()]).length) / 1024);
	const data = mu(`저장 약 ${estKb}KB · 벡터 ${vecCount}개 · 줄인 턴 ${m.cutter?.omittedCount || 0}개`) +
	h4('백업') + btns(`${ub('export-file', 'JSON으로 백업', 'pri')}${ub('pick-file-migrate', '백업에서 이어받기')}${ub('pick-file-restore', '백업으로 되돌리기', 'dg')}<input type="file" id="ll-import-file" accept=".json" hidden>`) + mu('이어받기는 앞부분에 붙이고, 되돌리기는 백업으로 교체해요.') +
	h4('다시 만들기') + btns(`${ub('job', '최근 5턴 다시 분석', '', ' data-kind="reanalyze-recent"')}${ub('job', '전체 다시 분석', 'dg', ' data-kind="reanalyze-all"')}${ub('job', '남은 턴 에피소드로 묶기', '', ' data-kind="resummarize"')}`) +
	h4('정리') + btns(`${ub('prune-dormant', `갈라진 기록 정리 (${m.dormantCount || 0})`, 'dg')}${ub('clear-emb-cache', '저장된 벡터 지우기', 'dg')}`) + mu('리롤/되돌리기로 버려진 턴이에요.');
	const diag = `<details><summary>리콜·게이트 진단 (${lr ? `${escHtml(lr.mode)} · ${lr.totalChars}/${lr.budgetChars}자 · 정리 ${lr.strippedArtifacts || 0}` : '대기'})</summary>${btns(`${utg(`처리 ${state.stats.handledModelRequests}`)}${utg(`무시 ${JSON.stringify(state.stats.ignoredRequests)}`)}${utg(`대기 L0 ${snap.missingL0} · L1 ${snap.pendingResum} · V ${snap.missingVec}`)}${lr ? utg(lr.inputSource) + utg(`${lr.latencyMs}ms`) + utg(`에피소드 ${lr.episodeCount || 0} · 항목 ${lr.axisCount} · 원문 ${lr.rawCount}`) : ''}`)}${lr ? `<pre>${escHtml(lr.block || '(없음)')}</pre>` : ''}</details>`;
	const post = h4('기억·장면 후보정') + flds(['postPruneStaleHooks', 'postIsolateSceneEntities', 'postReconcileFooter']) + h4('컨텍스트 정리 · 레거시 옵션') + flds(['cleanContextPackets', 'cleanLegacyHayakuPackets']);
	const adv = h4('기억 분량 세부') + flds(['totalBudgetChars', 'maxItemsPerAxis', 'contextTurns', 'excludeRecentTurns', 'maxExcerptChars']) +
	h4('자동 기억과 에피소드') + flds(['autoSyncMaxTurns', 'resumEnabled', 'resumIntervalTurns', 'resumMaxRecall', 'resumInputMode']) +
	h4('긴 채팅 줄이기 · 캐시 최적화') + flds(['contextCutterMaxTokens', 'contextCutterTrimPercent', 'contextCutterPreserveMessages', 'contextCutterOnlyMemorized', 'contextCutterCacheTtlSec', 'splitMemoryInjection']) +
	h4('분석 방식') + flds(['packetMode', 'packetLang', 'llmMode', ...(c.llmMode === 'custom' ? ['llmCustomMode'] : []), 'llmStaticModel', 'llmAllowPlugins', 'llmTimeoutMs', 'embeddingTimeoutMs']) +
	h4(`이야기 시계${v.clock ? ` · 지금 ${escHtml(v.clock)}` : ''}`) + fld('storyAnchorDate') + fld('storyCalendar') + h4('진단') + diag;
	html = `${scopeHtml}${basic}${sec('rules', '원문 읽기 규칙', rules)}${sec('post', '후보정', post)}${sec('data', '데이터 · 백업과 정리', data)}${sec('adv', '고급', adv)}`;
	}
	if (seq !== uiSeq) return;
	uiCache = v;
	root.querySelectorAll('.atb').forEach(btn => btn.classList.toggle('on', btn.dataset.tab === ui.activeTab));
	const chatEl = root.querySelector('.ar-chat');
	if (chatEl) chatEl.textContent = scope.label || '';
	bodyEl.innerHTML = html;
};
const draftToSourceRules = rows => {
	const draft = { version: 1, ignoredTags: [], unwrapTags: [], sourceTags: [], controls: [] };
	for (const r of (rows || [])) {
	const empty = r.custom ? !r.open.trim() && !r.close.trim() : !r.value.trim();
	if (empty) continue;
	const key = r.action || 'ignoredTags';
	if (r.custom) {
	const cf = r.control && SOURCE_CONTROL_FORMS[r.control];
	if (cf && key === 'ignoredTags' && r.open === cf.open && r.close === cf.close) draft.controls.push(r.control);
	else draft[key].push({ open: r.open, close: r.close });
	} else draft[key].push(inferSourceTag(r.value));
	}
	return normalizeSourceRules(draft);
};
const startUiJob = (kind, opts = {}) => {
	state.ui.activeTab = 'viewer';
	runMaintenanceJob(kind, opts).catch(err => showToast(`작업하지 못했어요: ${err.message}`, 'err'));
	return renderUiBody();
};
const handleUiClick = async e => {
	const btn = e.target?.closest?.('[data-act]');
	if (!btn) return;
	const ui = state.ui, ds = btn.dataset, act = ds.act, root = getDoc()?.getElementById(UI_ROOT_ID);
	const $ = id => root?.querySelector(`#${id}`);
	const done = (msg, kind) => { if (msg) showToast(msg, kind); return renderUiBody(); };
	if (DANGER_ACTS.has(act) || ds.kind === 'reanalyze-all') {
	const key = `${act}|${ds.id || ds.kind || ''}`, armed = ui.armed;
	if (!armed || armed.key !== key || armed.until < Date.now()) {
	disarmBtn();
	const label = btn.textContent;
	btn.textContent = '한 번 더 누르면 실행'; btn.classList?.add?.('armed');
	const timer = setTimeout(() => { if (ui.armed?.key === key) disarmBtn(); }, 3000);
	ui.armed = { key, until: Date.now() + 3000, btn, label, timer };
	return;
	}
	disarmBtn();
	}
	if (act === 'close') return closeUI();
	if (act === 'sec') { ui.secs[ds.sec] = !btn.parentElement?.open; return; }
	if (act === 'cancel-job') return cancelCurrentJob();
	if (act === 'pick-chat-rx') return $('ll-rx-file')?.click?.();
	if (act === 'pick-file-migrate' || act === 'pick-file-restore') { ui.pendingFileMode = act === 'pick-file-migrate' ? 'migrate' : 'restore'; return $('ll-import-file')?.click?.(); }
	if (act === 'reanalyze-one') return startUiJob('reanalyze', { targetId: ds.id });
	if (act === 'resum-one') return startUiJob('resummarize', { episodeId: ds.id });
	if (act === 'job') return startUiJob(ds.kind === 'reanalyze-recent' || ds.kind === 'reanalyze-all' ? 'reanalyze' : ds.kind, ds.kind === 'reanalyze-recent' ? { recentCount: 5 } : {});
	if (act === 'toggle') { ui.expandedId = ui.expandedId === ds.id ? '' : ds.id; ui.editingId = ''; return paintList(); }
	if (act === 'edit-pkt') { ui.expandedId = ds.id; ui.editingId = ds.id; return paintList(); }
	if (act === 'cancel-edit') { ui.editingId = ''; return paintList(); }
	if (act === 'fav-only') { ui.favOnly = !ui.favOnly; ui.limit = 80; return done(); }
	if (act === 'more') { ui.limit = (ui.limit || 80) + 80; return paintList(); }
	if (act === 'preset') { const [, bc, mx] = BUDGET_PRESETS[+ds.val] || BUDGET_PRESETS[1]; await applyCfgPatch({ totalBudgetChars: bc, maxItemsPerAxis: mx }); return done(); }
	if (act === 'undo') {
	const u = ui.undo; ui.undo = null; btn.parentElement?.remove?.();
	if (!u) return;
	await uiSaveChain;
	if (u.chat) { await clearChatCfg(u.chatKey); if (Object.keys(u.prev).length) await saveChatCfg(u.chatKey, u.prev); }
	else await saveCfg(u.prev);
	return done('되돌렸어요');
	}
	const scope = await resolveCurrentChatScope(false);
	if (act === 'fill') { syncBackoff.delete(scope.chatKey); return startUiJob('sync_all'); }
	if (act === 'enable') {
	const ov = await loadChatOverride(scope.chatKey);
	await ('enabled' in ov ? saveChatCfg(scope.chatKey, { enabled: true }) : saveCfg({ enabled: true }));
	return done('ARAYA를 켰어요');
	}
	if (act === 'tab' || act === 'filter' || act === 'set-scope') {
	if (act === 'tab') ui.activeTab = ds.tab;
	else if (act === 'filter') { ui.filterMode = ds.val; ui.expandedId = ''; ui.limit = 80; }
	else { ui.scope = ds.val; ui.srDraft = ui.srPreview = ui.srScan = null; }
	return done();
	}
	if (act === 'test-embed') {
	await uiSaveChain;
	try { const v = await embedText('ARAYA embedding connectivity test', 8000, await getEffectiveCfg(scope.chatKey)); showToast(v ? `연결됐어요 (${v.length}차원)` : '임베딩 설정이 부족해요', v ? 'ok' : 'err'); }
	catch (err) { showToast(`연결 실패: ${err.message}`, 'err'); }
	return;
	}
	if (act === 'clear-chat-cfg') { await clearChatCfg(scope.chatKey); ui.srDraft = null; return done('이 채팅 설정을 지웠어요.'); }
	if (act === 'refresh-mod-rx') { await loadModuleRegex(scope.chatKey, scope.char, scope.chat, true); return done('모듈 정규식을 새로고침했어요'); }
	if (act === 'export-file') {
	const data = await exportChatBackup({ includeDormant: false, includeVectors: true });
	showToast(downloadJsonFile(`araya_backup_${scope.chatKey}.json`, data) ? `백업했어요 (${data.records.length}턴)` : '다운로드가 막혔어요');
	return;
	}
	if (act === 'sr-add' && ui.srDraft) { ui.srDraft.rows.push(srRow()); return done(); }
	if (act === 'sr-del' && ui.srDraft) {
	ui.srDraft.rows.splice(Number(ds.idx), 1);
	if (!ui.srDraft.rows.length) ui.srDraft.rows.push(srRow());
	ui.srStatus = SR_DIRTY; return done();
	}
	if (act === 'sr-reset') {
	const def = defaultSourceRules();
	await saveScopedCfg(scope.chatKey, { sourceRules: def, filterTags: def.ignoredTags.join(', ') });
	ui.srDraft = ui.srPreview = null; ui.srStatus = '기본 규칙으로 복원했습니다.'; return done();
	}
	if (act === 'sr-quick' && ui.srDraft) {
	const nm = ds.name, rows = ui.srDraft.rows.filter(r => r.custom ? (r.open.trim() || r.close.trim()) : r.value.trim());
	if (nm?.startsWith('@') && SOURCE_CONTROL_FORMS[nm.slice(1)]) { const k = nm.slice(1), cf = SOURCE_CONTROL_FORMS[k]; rows.push(srRow({ custom: true, open: cf.open, close: cf.close, control: k })); }
	else if (nm) rows.push(srRow({ value: nm }));
	rows.push(srRow()); ui.srDraft.rows = rows; ui.srStatus = SR_DIRTY; return done();
	}
	if (act === 'sr-apply') {
	try {
	const sr = draftToSourceRules(ui.srDraft?.rows);
	await saveScopedCfg(scope.chatKey, { sourceRules: sr, filterTags: sr.ignoredTags.filter(isStr).join(', ') });
	ui.srDraft = null; ui.srStatus = '규칙을 적용했습니다.'; showToast('원문 분석 규칙을 적용했습니다.');
	} catch (err) { showToast(`규칙 오류: ${err.message}`, 'err'); }
	return done();
	}
	if (act === 'sr-preview' || act === 'sr-scan') {
	const msgs = chatMsgsOf(scope.chat).map(extractMessageText).filter(Boolean);
	try {
	const sr = draftToSourceRules(ui.srDraft?.rows);
	if (act === 'sr-scan') ui.srScan = scanChatSourceTags(msgs, sr);
	else if (!msgs.length) ui.srPreview = { label: '채팅 비어 있음', text: '', warnings: [] };
	else { const pj = projectSourceRules(stripPacketComments(msgs[msgs.length - 1]), sr); ui.srPreview = { label: `최근 메시지 #${msgs.length}`, text: pj.text.replace(/\r\n/g, '\n').trim(), warnings: pj.warnings }; }
	} catch (err) { showToast(`규칙 확인 필요: ${err.message}`, 'err'); }
	return done();
	}
	const store = await loadChatStore(scope.chatKey);
	const saveDone = async msg => { await saveChatStore(store, scope.label); return done(msg); };
	if (act === 'save-pkt') {
	try {
	await saveManualPacket(scope.chatKey, ds.id, $('ar-pkt-ed')?.value || '', ds.ep === '1', scope.label);
	ui.editingId = '';
	return done('편집 내용을 저장하고 잠갔어요.');
	} catch (err) { showToast(errMsg(err), 'err'); return; }
	}
	if (act === 'toggle-lock') {
	const isEp = ds.ep === '1', x = (isEp ? store.episodesById : store.recordsById).get(ds.id);
	if (!x) return done();
	x.locked = !x.locked; x.updatedAt = Date.now();
	if (isEp) store.episodesDirty = true; else markRecordDirty(store, x.id, false);
	return saveDone(x.locked ? '기억을 잠갔어요.' : '잠금을 해제했어요.');
	}
	if (act === 'toggle-fav' || act === 'toggle-ep-fav' || act === 'mute-one' || act === 'mute-ep') {
	const isRec = act === 'toggle-fav' || act === 'mute-one', isMute = act.startsWith('mute-');
	const x = (isRec ? store.recordsById : store.episodesById).get(ds.id);
	if (!x) return done();
	if (isMute) x.muted = !x.muted; else x.favorite = !x.favorite;
	if (isRec) markRecordDirty(store, x.id, false); else store.episodesDirty = true;
	return saveDone(isMute ? (x.muted ? '기억에서 뺐어요. 다음 답변부터 넣지 않아요.' : '다시 기억해요.') : '');
	}
	if (act === 'del-one') {
	dropRecord(store, ds.id, true); store.manifestDirty = true;
	return saveDone('기억을 삭제했습니다.');
	}
	if (act === 'del-ep') {
	store.episodesById.delete(ds.id); store.episodeVectorsById.delete(ds.id);
	store.episodesDirty = true; store.epVecDirty = true;
	return saveDone('에피소드를 삭제했습니다.');
	}
	if (act === 'prune-dormant') return done(`비활성 분기 ${await pruneDormantInStore(store, 0)}건을 정리했습니다.`);
	if (act === 'clear-emb-cache') {
	for (const cid of store.manifest.chunkIds) store.dirtyVecChunks.add(cid);
	store.vectorsById.clear(); store.episodeVectorsById.clear(); vectorMemo.clear(); queryEmbCache.clear();
	store.manifestDirty = true; store.epVecDirty = true;
	return saveDone('임베딩 캐시를 비웠습니다.');
	}
	if (act === 'clear-chat-rx') {
	store.manifest.chatRegex = []; store.manifestDirty = true;
	return saveDone('채팅방 정규식을 초기화했습니다.');
	}
};
const ensureUiShell = doc => {
	let root = doc.getElementById(UI_ROOT_ID);
	if (root) return root;
	ensureUiStyle(doc);
	root = doc.createElement('div');
	root.id = UI_ROOT_ID;
	root.innerHTML = `<div class="hd"><b>${escHtml(PLUGIN_NAME)}</b><span class="mu ar-chat"></span><span class="sp"></span><div class="tb"><button class="atb" data-act="tab" data-tab="viewer">기억</button><button class="atb" data-act="tab" data-tab="settings">설정</button></div><button data-act="close" aria-label="닫기" title="닫기 · v${escHtml(PLUGIN_VERSION)}">✕</button></div><div class="ll-body"></div><div id="araya-toast-root"></div>`;
	root.addEventListener('click', handleUiClick);
	root.addEventListener('input', e => {
	const t = e.target;
	if (t?.id === 'll-search') { state.ui.searchQuery = t.value || ''; state.ui.limit = 80; paintList(); return; }
	const r = state.ui.srDraft?.rows;
	if (!r || !t?.dataset) return;
	for (const [dk, pk] of [['srVal', 'value'], ['srOpen', 'open'], ['srClose', 'close']]) {
	if (t.dataset[dk] !== undefined) { const row = r[+t.dataset[dk]]; if (row) { row[pk] = t.value; state.ui.srStatus = SR_DIRTY; } break; }
	}
	});
	root.addEventListener('change', async e => {
	const t = e.target, ui = state.ui, ds = t?.dataset;
	if (ds?.cfg && CFG_FIELDS[ds.cfg]) {
	const k = ds.cfg, val = parseCfgInput(k, t);
	if (CFG_FIELDS[k][0] === 'n') t.value = val;
	await applyCfgPatch({ [k]: val });
	if (CFG_RERENDER.has(k)) await renderUiBody();
	return;
	}
	if (ds?.srCustom !== undefined) {
	const row = ui.srDraft?.rows?.[+ds.srCustom];
	if (row) {
	row.custom = Boolean(t.checked);
	if (row.custom && !row.open && !row.close && row.value.trim()) {
	try { const nm = inferSourceTag(row.value); row.open = `<${nm}>`; row.close = `</${nm}>`; }
	catch (_) { row.open = row.value; }
	} else if (!row.custom && (row.open || row.close)) row.value = row.open || row.close;
	ui.srStatus = SR_DIRTY;
	await renderUiBody();
	}
	return;
	}
	if (ds?.srAct !== undefined) {
	const row = ui.srDraft?.rows?.[+ds.srAct];
	if (row) { row.action = t.value; ui.srStatus = SR_DIRTY; }
	return;
	}
	if (t?.id === 'll-import-file' || t?.id === 'll-rx-file') {
	const f = t.files?.[0]; t.value = '';
	if (!f) return;
	const isImp = t.id === 'll-import-file';
	try {
	const raw = await f.text();
	if (isImp) {
	const res = await importChatBackup(raw, ui.pendingFileMode || 'migrate');
	showToast(`가져오기 완료: ${res.imported}턴 (${res.mode})`);
	} else {
	const parsed = JSON.parse(raw), list = editProcessOnly(isArr(parsed) ? parsed : (parsed?.data || parsed?.regex || parsed?.customscript));
	if (!list.length) throw new Error('editprocess 정규식이 없습니다.');
	const scope = await resolveCurrentChatScope(false), store = await loadChatStore(scope.chatKey);
	store.manifest.chatRegex = list; store.manifestDirty = true; await saveChatStore(store, scope.label);
	showToast(`채팅방 정규식 ${list.length}개 적용`);
	}
	await renderUiBody();
	} catch (err) { showToast(`${isImp ? '가져오기' : '정규식'} 실패: ${err.message}`, 'err'); }
	} else if (ds?.rx) {
	const scope = await resolveCurrentChatScope(false), store = await loadChatStore(scope.chatKey), off = new Set(store.manifest.regexOff || []);
	if (t.checked) off.delete(ds.rx); else off.add(ds.rx);
	store.manifest.regexOff = [...off]; store.manifestDirty = true; await saveChatStore(store, scope.label);
	showToast('정규식 상태를 저장했습니다.');
	} else if (t?.id === 'rx-useChar' || t?.id === 'rx-useMod') {
	const scope = await resolveCurrentChatScope(false);
	await saveChatCfg(scope.chatKey, t.id === 'rx-useChar' ? { useCharRegex: t.checked } : { useModuleRegex: t.checked });
	await renderUiBody();
	}
	});
	doc.body?.appendChild(root);
	return root;
};
const openUI = async () => {
	const doc = getDoc();
	if (!doc) return;
	try { await getApi()?.showContainer?.('fullscreen'); } catch (_) {}
	ensureUiShell(doc);
	state.ui.open = true;
	syncFloatPill();
	await renderUiBody();
};
const closeUI = async () => {
	state.ui.open = false;
	disarmBtn();
	if (uiJobTimer) { clearTimeout(uiJobTimer); uiJobTimer = null; }
	const root = getDoc()?.getElementById(UI_ROOT_ID);
	if (root?.remove) root.remove();
	syncFloatPill();
	try { await getApi()?.hideContainer?.(); } catch (_) {}
};
const HOOKS = [
	['RisuReplacer', 'beforeRequest', 'beforeReq'], ['RisuReplacer', 'afterRequest', 'afterReq'],
	['RisuScriptHandler', 'display', 'display'], ['RisuScriptHandler', 'process', 'process'],
	['RisuChatListener', 'output', 'chatOutput']
];
const requestStartupPermissions = async api => {
	if (!api || state.unloaded) return;
	try {
	if (isFn(api.requestPluginPermission)) await api.requestPluginPermission('db').catch(() => false);
	else if (isFn(api.getDatabase)) await api.getDatabase(['enabledModules']).catch(() => null);
	} catch (_) {}
	try { await localVecStorage(); } catch (_) {}
};
const start = async () => {
	if (state.started) return;
	state.started = true; state.unloaded = false;
	await loadCfg();
	const api = getApi();
	if (!api) return;
	state.handles = { beforeReq: handleBeforeRequest, afterReq: handleAfterRequest, display: scrubPacketForDisplay, process: handleProcessScript, chatOutput: handleChatOutput };
	for (const [n, t, k] of HOOKS) await api[`add${n}`]?.(t, state.handles[k]);
	await api.registerSetting?.(PLUGIN_NAME, openUI, '📚', 'html', UI_PART_SETTING_ID);
	await api.registerButton?.({ name: PLUGIN_NAME, icon: '📚', iconType: 'html', location: 'chat', id: UI_PART_BUTTON_ID }, openUI);
	await api.onUnload?.(unload);
	await requestStartupPermissions(api);
};
const unload = async () => {
	if (state.unloaded) return;
	state.unloaded = true;
	cancelCurrentJob();
	for (const store of state.chatsCache.values()) {
	if (store.dirtyChunks.size || store.dirtyVecChunks.size || store.manifestDirty || store.episodesDirty || store.epVecDirty) await saveChatStore(store).catch(() => {});
	}
	await closeUI();
	const api = getApi();
	if (!api) return;
	const drop = async fn => { try { await fn(); } catch (_) {} };
	for (const [n, t, k] of HOOKS) if (state.handles[k]) await drop(() => api[`remove${n}`]?.(t, state.handles[k]));
	await drop(() => api.unregisterUIPart?.(UI_PART_BUTTON_ID));
	await drop(() => api.unregisterUIPart?.(UI_PART_SETTING_ID));
};
return {
	state, start, unload, loadCfg, saveCfg, loadChatOverride, getEffectiveCfg, saveChatCfg, clearChatCfg,
	resolveCurrentChatScope, loadChatStore, syncLiveChat, getActiveRecords, getActiveEpisodes,
	handleBeforeRequest, handleAfterRequest, handleChatOutput, scrubPacketForDisplay,
	handleProcessScript, evaluateContextCut, syncCutVar,
	resolveUserInputAndContext, collectRegexEntries, buildRecallContext, callHostLLM, embedBatch, embedText, embedAndStoreRecords,
	runMaintenanceJob, runAutoCatchup, cancelCurrentJob, saveManualPacket, exportChatBackup, importChatBackup, openUI, closeUI, renderUiBody, syncFloatPill
};
}
const internals = {
	PLUGIN_NAME, PLUGIN_VERSION, CHUNK_SIZE, DEFAULT_CFG, PH_MEMORY,
	Lru, withTimeout, fnv1a64, estimateTokens, applySourceFilter, stripPacketComments, stripLegacyHayakuPackets, stripArayaContextArtifacts,
	defaultSourceRules, inferSourceTag, normalizeSourceRules, projectSourceRules, resolveEffectiveSourceRules, scanChatSourceTags,
	evalLightCbs, editProcessOnly, regexKey, runRegexScripts, storyClockFromText, parseCalendarSpec, formatCalendarDate, resolveWeekday, parseTimeExpression, formatStoryTime,
	computeStoryTimeline, formatTimeAgo, computeEpisodeTimeRange, buildEpisodeResumMessages, buildEpisodeEmbeddingInput,
	hasChatProvenance, extractWrappedCurrentInput, isHardAuxiliaryPrompt, isSyntheticUserMeta, formatAxisItem, parsePendingHorizonMin, isStaleTransientPending, buildMemoryLifecycle, trimChatForInFlightReroll,
	isOocMessage, parseFlatPacket, formatInlinePacketComment, hasValidPacket, emptyPacket, quantizeVector, dequantizeVector,
	cosineSimilarity, detectEmbeddingProvider, resolveEmbUrl, resolveEmbModel, tokenizeSearchTerms,
	bm25ScoreDocs, extractLiveTurns, buildInlinePacketGuide, buildLlmPacketMessages,
	romanizeHangulText, extractBilingualNameParts, extractCardBaseName, getKoreanShortName, buildEntityMentionRegex, mentionsEntityInText, extractPromptIdentities,
	buildEntityAliasIndex, analyzeEmotionLite, analyzeUserIntentLite, reconcileFooterContractMessages, postSanitizeMemoryMessages,
	parseMemoryQueryCommand, packetToEditText, injectPayloadPreview: packetBodyLines
};
if (isCommonJs) {
	module.exports = { createPluginRuntime, internals };
} else if (STARTUP_API) {
	if (typeof globalScope.__ARAYA_UNLOAD__ === 'function') { try { globalScope.__ARAYA_UNLOAD__(); } catch (_) {} }
	const runtime = createPluginRuntime(STARTUP_API);
	globalScope.__ARAYA_UNLOAD__ = runtime.unload;
	runtime.start().catch(() => {});
}
})(typeof globalThis !== 'undefined' ? globalThis : window);