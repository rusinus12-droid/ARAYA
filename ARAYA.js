//@name araya
//@display-name ARAYA v0.3.6
//@api 3.0
//@version 0.3.6
//@allowed-ipc serial_gradation_agents_for_rp
//@update-url https://raw.githubusercontent.com/rusinus12-droid/ARAYA/refs/heads/main/ARAYA.js
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// License: https://polyformproject.org/licenses/noncommercial/1.0.0
// Required Notice: Copyright (c) 2026 rusinus12
(function (globalScope) {
'use strict';
const PLUGIN_NAME = 'ARAYA';
const PLUGIN_VERSION = '0.3.6';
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
const STALE_MEMORY_REGEX = /<ARAYA_MEMORY>[\s\S]*?<\/ARAYA_MEMORY>/gi;
const STALE_GUIDE_REGEX = /\[ARAYA_PACKET_GUIDE\][\s\S]*?\[\/ARAYA_PACKET_GUIDE\]/gi;
const LEGACY_HAYAKU_FENCED_REGEX = /```(?:[a-z0-9_-]+)?\s*\r?\n?\s*(?:<!--\s*)?HAYAKU_STATE_PACKET_START(?:\s*-->)?[\s\S]*?(?:(?:<!--\s*)?HAYAKU_STATE_PACKET_END(?:\s*-->)?|$)\s*\r?\n?```/gi;
const LEGACY_HAYAKU_PKT_REGEX = /(?:<!--\s*)?HAYAKU_STATE_PACKET_START(?:\s*-->)?[\s\S]*?(?:(?:<!--\s*)?HAYAKU_STATE_PACKET_END(?:\s*-->)?|$)/gi;
const STARTUP_API = globalScope.Risuai || globalScope.risuai || globalScope.RisuAI || globalScope.risuApi || globalScope.risuAPI || null;
const isCommonJs = typeof module !== 'undefined' && Boolean(module.exports);
const DEFAULT_CFG = Object.freeze({
	enabled: true, cleanContextPackets: true, cleanLegacyHayakuPackets: false, packetMode: 'inline', packetLang: 'source',
	llmMode: 'otherAx', llmCustomMode: '', llmStaticModel: '', llmAllowPlugins: false, llmTimeoutMs: 60000,
	totalBudgetChars: 4500, maxItemsPerAxis: 3, contextTurns: 4, excludeRecentTurns: 4, maxExcerptChars: 900,
	filterTags: 'status, img, image, thought, thinking, reasoning, ooc, details', sourceRules: null,
	useCharRegex: true, useModuleRegex: true, storyAnchorDate: '',
	contextCutterEnabled: true, contextCutterMaxTokens: 40000, contextCutterTrimPercent: 30, contextCutterPreserveMessages: 6, contextCutterOnlyMemorized: true,
	autoSyncEnabled: true, autoSyncMaxTurns: 3, resumEnabled: true, resumIntervalTurns: 16, resumMaxRecall: 2, resumInputMode: 'packet',
	embeddingEnabled: false, embeddingProvider: 'openai', embeddingUrl: 'https://api.openai.com/v1/embeddings', embeddingKey: '', embeddingModel: 'text-embedding-3-small', embeddingDims: 0, embeddingTimeoutMs: 3000
});
const clampInt = (v, min, max, fallback) => {
	const n = Number(v);
	return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
};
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
const stripPacketComments = text => String(text ?? '')
	.replace(FENCED_PKT_REGEX, '').replace(PKT_REGEX, '').replace(/\n{3,}/g, '\n\n').trim();
const stripLegacyHayakuPackets = text => String(text ?? '')
	.replace(LEGACY_HAYAKU_FENCED_REGEX, '').replace(LEGACY_HAYAKU_PKT_REGEX, '').replace(/\n{3,}/g, '\n\n').trim();
const stripPlaceholders = text => String(text ?? '').split(PH_MEMORY).join('');
const stripArayaContextArtifacts = (text, opts = {}) => {
	const { isSystem = false, stripAraya = true, stripLegacyHayaku = false } = opts;
	let removedCount = 0;
	const rep = (src, re) => src.replace(re, () => { removedCount += 1; return ''; });
	let out = String(text ?? '');
	if (stripAraya) {
		if (!isSystem) {
			out = rep(out, FENCED_PKT_REGEX);
			out = rep(out, PKT_REGEX);
		}
		out = rep(out, STALE_MEMORY_REGEX);
		out = rep(out, STALE_GUIDE_REGEX);
	}
	if (stripLegacyHayaku && !isSystem) {
		out = rep(out, LEGACY_HAYAKU_FENCED_REGEX);
		out = rep(out, LEGACY_HAYAKU_PKT_REGEX);
	}
	return { text: out.replace(/\n{3,}/g, '\n\n').trim(), removedCount };
};
const escRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isOocMessage = text => {
	const t = String(text ?? '').trim();
	if (!t) return false;
	if (/^(?:\(ooc\b|\[ooc\b|ooc\s*:)/i.test(t)) return true;
	const stripped = t.replace(/<ooc(?:\s[^>]*)?>[\s\S]*?<\/ooc\s*>/gi, '').trim();
	return stripped.length === 0 && /<ooc/i.test(t);
};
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
	const v = String(input ?? '').trim();
	if (/^[a-z][a-z0-9:_-]{0,63}$/i.test(v)) return v.toLowerCase();
	const tag = /^<([a-z][a-z0-9:_-]{0,63})(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/i.exec(v);
	if (tag) {
		const rest = v.slice(tag[0].length);
		if (!rest.trim() || new RegExp(`</${escRegex(tag[1])}\\s*>$`, 'i').test(rest)) return tag[1].toLowerCase();
	}
	throw new Error('태그 이름 또는 짝이 맞는 XML 예시를 입력하세요. 태그가 아닌 표식은 ‘시작·끝 표식’을 켜 주세요.');
};
const normalizeSourceEntries = (input, key) => {
	const items = typeof input === 'string' ? input.split(/\r?\n/) : (input ?? []);
	if (!Array.isArray(items) || items.length > 128) throw new Error('SOURCE_RULES_INVALID: 규칙은 각 최대 128개입니다.');
	const out = [];
	for (const item of items) {
		if (typeof item === 'string') {
			const name = item.trim().toLowerCase();
			if (!name) continue;
			if (!/^[a-z][a-z0-9:_-]{0,63}$/.test(name)) throw new Error('SOURCE_IGNORE_TAGS_INVALID: 꺾쇠 없이 태그 이름만 입력하세요.');
			out.push(name);
			continue;
		}
		if (!item || typeof item.open !== 'string' || typeof item.close !== 'string') throw new Error('SOURCE_DELIMITER_INVALID');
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
	if (!input || typeof input !== 'object' || Array.isArray(input) || (input.version != null && input.version !== 1) || (input.controls != null && !Array.isArray(input.controls))) {
		throw new Error('SOURCE_RULES_INVALID');
	}
	const rawIgnored = typeof input.ignoredTags === 'string' ? input.ignoredTags.split(/\r?\n/) : (input.ignoredTags ?? []);
	if (!Array.isArray(rawIgnored)) throw new Error('SOURCE_RULES_INVALID');
	const special = rawIgnored.map(String).map(x => x.trim()).filter(x => x.startsWith('@')).map(x => x.slice(1));
	const res = {
		version: 1,
		ignoredTags: normalizeSourceEntries(rawIgnored.filter(x => typeof x !== 'string' || !x.trim().startsWith('@')), 'ignoredTags'),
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
		const f = typeof entry === 'string' ? { open: `<${entry}>`, close: `</${entry}>` } : entry;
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
	const re = /<!--[\s\S]*?(?:-->|$)|<\/?([a-z][a-z0-9:_-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi;
	while ((m = re.exec(body))) {
		if (!m[1] || !wanted.has(m[1].toLowerCase())) continue;
		const tok = { start: m.index, end: re.lastIndex, name: m[1].toLowerCase(), close: /^<\//.test(m[0]), self: /\/\s*>$/.test(m[0]) };
		tokens.push(tok);
		if (foldRangeTok(stack, ranges, tok, 'name', tok.self || (tok.name === 'img' && !/<\/img\s*>/i.test(body.slice(tok.end))))) invalid = true;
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
	const tags = sourceTagRanges(body, entries.filter(x => typeof x === 'string'));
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
	const customNames = String(cfg?.filterTags ?? '').split(',').map(s => s.trim().toLowerCase()).filter(s => /^[a-z][a-z0-9:_-]{0,63}$/.test(s));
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
	for (const raw of (Array.isArray(texts) ? texts : []).slice(0, 40)) {
		const body = stripPacketComments(String(raw || '')), seen = new Set();
		const re = /<!--[\s\S]*?(?:-->|$)|<([a-z][a-z0-9:_-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi;
		let m;
		while ((m = re.exec(body))) {
			if (!m[1]) continue;
			const name = m[1].toLowerCase();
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
const evalLightCbs = (input, ctx = {}, depth = 0) => {
	const str = String(input ?? '');
	if (!str || depth > 16 || !str.includes('{{')) return str;
	const chatVars = ctx.chatVars || (ctx.chatVars = {});
	const globalVars = ctx.globalVars || {};
	const evalSimple = expr => {
		const inner = String(expr || '').trim();
		const parts = inner.split('::');
		const cmd = (parts[0] || '').trim().toLowerCase();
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
		flag: typeof e.flag === 'string' ? e.flag : ''
	};
};
const editProcessOnly = list => Array.isArray(list)
	? list.map(normalizeRegexEntry).filter(e => e && e.type === 'editprocess' && e.in)
	: [];
const regexKey = (source, e) => `${source}:${fnv1a64(`${e.in}\u0000${e.out}\u0000${e.ableFlag ? e.flag || '' : 'g'}`).slice(0, 8)}`;
const runRegexScripts = (mode, text, scripts, cbsFn) => {
	let cur = String(text ?? '').replace(/\r\n/g, '\n');
	if (!Array.isArray(scripts) || !scripts.length) return cur;
	const bucketOf = f => f.includes('<move_top>') ? 0 : (f.includes('<move_bottom>') ? 2 : 1);
	const orderOf = f => { const m = /<order\s+(-?\d+)>/i.exec(f); return m ? Number(m[1]) : 0; };
	const matching = [];
	for (let i = 0; i < scripts.length; i += 1) {
		const s = scripts[i];
		if (!s || s.type !== mode || !s.in || String(s.out || '').startsWith('@@')) continue;
		const flagText = s.ableFlag ? String(s.flag || 'g') : 'g';
		matching.push({ s, flagText, bucket: bucketOf(flagText), order: orderOf(flagText), idx: i });
	}
	matching.sort((a, b) => (a.bucket - b.bucket) || (b.order - a.order) || (a.idx - b.idx));
	for (const { s, flagText } of matching) {
		try {
			const inPattern = (s.ableFlag && flagText.includes('<cbs>') && typeof cbsFn === 'function')
				? String(cbsFn(s.in)) : s.in;
			if (!inPattern) continue;
			const meta = (flagText.includes('<ignore_case>') ? 'i' : '') + (flagText.includes('<multiline>') ? 'm' : '') +
				(flagText.includes('<dotall>') ? 's' : '') + (flagText.includes('<global>') ? 'g' : '');
			const cleanedFlags = flagText.replace(/<[^>]+>/g, '').replace(/[^dgimsuvy]/g, '');
			let flags = Array.from(new Set((cleanedFlags + meta).split(''))).join('');
			if (!flags.includes('g') && !flagText.includes('<no_g>')) flags += 'g';
			const re = new RegExp(inPattern, flags);
			if (!re.test(cur)) continue;
			re.lastIndex = 0;
			let rawOut = String(s.out ?? '').replace(/\\n/g, '\n');
			if (flagText.includes('<no_end_nl>') && rawOut.endsWith('\n')) rawOut = rawOut.slice(0, -1);
			cur = cur.replace(re, (...args) => {
				const whole = args[0];
				const hasGroups = args.length >= 4 && typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null && typeof args[args.length - 2] === 'string';
				const groups = hasGroups ? args[args.length - 1] : null;
				const inputStr = hasGroups ? args[args.length - 2] : args[args.length - 1];
				const offset = hasGroups ? args[args.length - 3] : args[args.length - 2];
				const caps = hasGroups ? args.slice(1, -3) : args.slice(1, -2);
				const substituted = rawOut.replace(/\$(?:\$|&|`|'|<([^>]+)>|(\d{1,2}))/g, (tok, gName, numStr) => {
					if (tok === '$$') return '$';
					if (tok === '$&') return whole;
					if (tok === '$`') return typeof inputStr === 'string' ? inputStr.slice(0, offset) : '';
					if (tok === "$'") return typeof inputStr === 'string' ? inputStr.slice(offset + whole.length) : '';
					if (gName !== undefined) return groups && groups[gName] !== undefined ? String(groups[gName]) : '';
					const n = parseInt(numStr, 10);
					if (n === 0) return whole;
					return (n >= 1 && n <= caps.length && caps[n - 1] !== undefined) ? String(caps[n - 1]) : '';
				});
				return (substituted.includes('{{') && typeof cbsFn === 'function') ? String(cbsFn(substituted)) : substituted;
			});
		} catch (_) {}
	}
	return cur;
};
const STORY_CLOCK_HEADER_RE = /\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}[^\S\n]*(?:\([^)\n]{1,6}\))?[·|,\s]*(?:오전|오후|아침|점심|저녁|밤|새벽|AM|PM)?[^\S\n]*\d{1,2}:\d{2}(?:[^\S\n]*(?:AM|PM))?|\b\d{1,2}\/\d{1,2}\|[^|\n]{1,12}\|[^\S\n]*(?:AM|PM)?[^\S\n]*\d{1,2}:\d{2}|(?:\d{4}년[^\S\n]*)?\d{1,2}월[^\S\n]*\d{1,2}일[^\S\n]*(?:\([^)\n]{1,6}\))?[·|,\s]*(?:오전|오후|아침|점심|저녁|밤|새벽)?[^\S\n]*\d{1,2}(?::\d{2}|시(?:[^\S\n]*\d{1,2}분)?)/i;
const storyClockFromText = value => {
	const src = String(value ?? '');
	const scan = new RegExp(STORY_CLOCK_HEADER_RE.source, STORY_CLOCK_HEADER_RE.flags + 'g');
	for (const m of src.matchAll(scan)) {
		const lineStart = src.lastIndexOf('\n', m.index - 1) + 1;
		const before = src.slice(lineStart, m.index), after = src.slice(m.index + m[0].length);
		if (/^\p{L}/u.test(after) || /["“”'‘’]/.test(before)) continue;
		const head = before.split(/[\[|【<]/)[0];
		if (!/\p{L}/u.test(head) || /^[^\p{L}]*[\p{L} ]{1,12}[:：]\s*$/u.test(head)) {
			return m[0].replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
		}
	}
	return '';
};
const PART_OF_DAY = [
	[/한밤중|자정|midnight/i, 0, 119, '자정 무렵'],
	[/새벽|동틀|dawn/i, 0, 359, '새벽'],
	[/아침|morning/i, 360, 599, '아침'],
	[/오전|forenoon/i, 360, 719, '오전'],
	[/점심|정오|한낮|noon|midday/i, 660, 839, '점심'],
	[/오후|afternoon/i, 720, 1079, '오후'],
	[/저녁|황혼|노을|dusk|sunset|evening/i, 1020, 1259, '저녁'],
	[/심야|늦은\s*밤|late\s*night/i, 1320, 1439, '심야'],
	[/밤|night/i, 1140, 1439, '밤'],
	[/낮|daytime/i, 600, 1019, '낮']
];
const KOR_NUM = { 한: 1, 하루: 1, 두: 2, 이틀: 2, 세: 3, 사흘: 3, 네: 4, 나흘: 4, 다섯: 5, 닷새: 5, 여섯: 6, 엿새: 6, 일곱: 7, 이레: 7, 여덟: 8, 여드레: 8, 아홉: 9, 열: 10, 열흘: 10, 몇: 3, 며칠: 3, 수: 3 };
const absMin = (y, mo, d, h = 0, mi = 0) => {
	if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
	const dt = new Date(Date.UTC(2000, 0, 1));
	dt.setUTCFullYear(y, mo - 1, d);
	dt.setUTCHours(h, mi, 0, 0);
	if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
	return Math.floor(dt.getTime() / 60000);
};
const relOffsetMinutes = s => {
	if (/다음\s*날|이튿날|익일|next\s*day|following\s*day|tomorrow|내일/i.test(s)) return DAY_MIN;
	if (/전날|전일|어제|previous\s*day|yesterday/i.test(s)) return -DAY_MIN;
	if (/같은\s*날|당일|그날|same\s*day|유지|same/i.test(s)) return 0;
	const kd = s.match(/(하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|열흘|며칠)\s*(후|뒤|만에|지나|째|가\s*지나)/);
	if (kd) return (KOR_NUM[kd[1]] ?? 1) * DAY_MIN;
	const m = s.match(/(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|몇|수)\s*(분|시간|일|주일?|달|개월|년|minutes?|hours?|days?|weeks?|months?|years?)\s*(후|뒤|만에|지나|later|after)/i);
	if (m) {
		const n = /^\d+$/.test(m[1]) ? +m[1] : (KOR_NUM[m[1]] ?? 1);
		const u = m[2].toLowerCase();
		if (u.startsWith('분') || u.startsWith('minute')) return n;
		if (u.startsWith('시간') || u.startsWith('hour')) return n * 60;
		if (u.startsWith('일') || u.startsWith('day')) return n * DAY_MIN;
		if (u.startsWith('주') || u.startsWith('week')) return n * 7 * DAY_MIN;
		if (u.startsWith('달') || u.startsWith('개월') || u.startsWith('month')) return n * 30 * DAY_MIN;
		return n * 365 * DAY_MIN;
	}
	if (/직후|잠시\s*(후|뒤)|얼마\s*(후|뒤)|곧이어|shortly|moments?\s*later/i.test(s)) return 30;
	return null;
};
const todMin = m => ((m % DAY_MIN) + DAY_MIN) % DAY_MIN;
const formatStoryTime = t => {
	if (!t) return '불명';
	const p2 = n => String(n).padStart(2, '0');
	const dayStr = m => {
		if (t.ax === 'rel') return `${Math.floor(m / DAY_MIN) + 1}일차`;
		const d = new Date(m * 60000);
		const md = `${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
		return t.ny ? md : `${d.getUTCFullYear()}-${md}`;
	};
	const clock = m => `${p2(Math.floor(todMin(m) / 60))}:${p2(todMin(m) % 60)}`;
	if (t.p === 'minute') return t.s === t.e ? `${dayStr(t.s)} ${clock(t.s)}` : `${dayStr(t.s)} ${clock(t.s)} → ${clock(t.e)}`;
	if (t.p === 'hour') return `${dayStr(t.s)} ${Math.floor(todMin(t.s) / 60)}시경`;
	if (t.p === 'part') {
		const hit = PART_OF_DAY.find(([, a, b]) => a === todMin(t.s) && b === todMin(t.e));
		return `${dayStr(t.s)} ${hit ? hit[3] : `${clock(t.s)}~${clock(t.e)}`}`;
	}
	if (t.p === 'day') return t.e - t.s >= 2 * DAY_MIN ? `${dayStr(t.s)} ~ ${dayStr(t.e)}` : dayStr(t.s);
	return dayStr(t.s);
};
const parseTimeExpression = (raw, base = null) => {
	const s = String(raw || '').trim();
	if (!s || /^(불명|미상|알\s*수\s*없음|모름|없음|unknown|n\/?a|\?+|-+)$/i.test(s)) return null;
	if (/^(유지|same|계속)$/i.test(s) && base) return { st: { ...base }, isRelative: true, isSame: true };
	let ny = false, hour = null, minute = 0, clockPrec = null, cm;
	if ((cm = s.match(/(\d{1,2}):(\d{2})/))) { hour = +cm[1]; minute = +cm[2]; clockPrec = 'minute'; }
	else if ((cm = s.match(/(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분|\s*(반))?/))) {
		hour = +cm[1]; minute = cm[2] ? +cm[2] : (cm[3] ? 30 : 0); clockPrec = (cm[2] || cm[3]) ? 'minute' : 'hour';
	} else if ((cm = s.match(/\b(\d{1,2})\s*(am|pm)\b/i))) { hour = +cm[1]; clockPrec = 'hour'; }
	if (hour !== null) {
		const pm = /오후|저녁|밤|\bpm\b/i.test(s), am = /오전|새벽|아침|\bam\b/i.test(s);
		if (hour === 12 && /밤|자정|midnight/i.test(s)) hour = 0;
		else if (pm && hour < 12) hour += 12;
		if (am && hour === 12) hour = 0;
		if (hour === 24) hour = 0;
		if (hour > 23 || minute > 59) { hour = null; clockPrec = null; }
	}
	let part = null;
	if (hour === null) for (const [re, a, b] of PART_OF_DAY) if (re.test(s)) { part = [a, b]; break; }
	let ax = 'abs', dayStart = null, m, isRelative = false;
	const baseYear = base && base.ax === 'abs' ? new Date(base.s * 60000).getUTCFullYear() : DEFAULT_YEAR;
	if ((m = s.match(/(\d{1,4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?/))) {
		dayStart = absMin(+m[1], +m[2], +m[3]);
	} else if ((m = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/)) || (m = s.match(/(?:^|[^\d:])(\d{1,2})[-/](\d{1,2})(?![\d:])/))) {
		dayStart = absMin(baseYear, +m[1], +m[2]);
		ny = !(base && base.ax === 'abs') || Boolean(base.ny);
		if (dayStart !== null && base && base.ax === 'abs' && dayStart < base.s - 180 * DAY_MIN) {
			dayStart = absMin(baseYear + 1, +m[1], +m[2]);
		}
	} else if ((m = s.match(/(\d+)\s*일\s*차|(?:day|D)\s*\+?\s*(\d+)/i))) {
		ax = 'rel'; dayStart = (Math.max(1, +(m[1] ?? m[2])) - 1) * DAY_MIN;
	}
	const tag = t => ny ? { ...t, ny: true } : t;
	if (dayStart === null && base) {
		const baseDay = base.e - todMin(base.e);
		const off = relOffsetMinutes(s);
		if (off !== null || hour !== null || part) { isRelative = true; ny = Boolean(base.ny); }
		if (off !== null && (Math.abs(off) >= DAY_MIN || off === 0)) {
			ax = base.ax;
			dayStart = baseDay + Math.round(off / DAY_MIN) * DAY_MIN;
			if (hour === null && !part) {
				const spread = Math.abs(off) >= 30 * DAY_MIN ? 7 * DAY_MIN : DAY_MIN;
				return { st: tag({ ax, s: dayStart, e: dayStart + spread - 1, p: 'day' }), isRelative };
			}
		} else if (off !== null) {
			const t = base.e + off;
			return { st: tag({ ax: base.ax, s: t, e: t + 59, p: 'hour' }), isRelative };
		} else if (hour !== null || part) {
			ax = base.ax;
			const tod = hour !== null ? hour * 60 + minute : part[0];
			dayStart = baseDay + tod < base.s - 60 ? baseDay + DAY_MIN : baseDay; // night rollover -> +1 day
		}
	} else if (dayStart === null && !base && (hour !== null || part)) {
		ax = 'rel'; dayStart = 0; isRelative = true;
	}
	if (dayStart === null) return null;
	if (hour !== null) {
		const t = dayStart + hour * 60 + minute;
		return { st: tag(clockPrec === 'minute' ? { ax, s: t, e: t, p: 'minute' } : { ax, s: t, e: t + 59, p: 'hour' }), isRelative };
	}
	if (part) return { st: tag({ ax, s: dayStart + part[0], e: dayStart + part[1], p: 'part' }), isRelative };
	return { st: tag({ ax, s: dayStart, e: dayStart + DAY_MIN - 1, p: 'day' }), isRelative };
};
const timeConfidence = st => {
	if (!st) return 0;
	return { minute: 1, hour: 0.95, part: 0.85, day: 0.75, unknown: 0.15 }[st.p] || 0.2;
};
/** LIBRA cumulative timeline fold over active records + retroactive anchor backfill. */
const computeStoryTimeline = (orderedActive, anchorDate = '', inheritedSeed = null) => {
	let curSt = inheritedSeed?.st ? { ...inheritedSeed.st } : null;
	if (!curSt && /^\d{4}-\d{2}-\d{2}$/.test(String(anchorDate || '').trim())) {
		const [y, mo, d] = anchorDate.trim().split('-').map(Number);
		const sMin = absMin(y, mo, d);
		if (sMin !== null) curSt = { ax: 'abs', s: sMin, e: sMin + DAY_MIN - 1, p: 'day' };
	}
	let firstAbsRef = curSt?.ax === 'abs' && !curSt.ny ? curSt : null;
	const resolved = [];
	for (const rec of orderedActive) {
		const pktTime = String(rec.packet?.time || '').trim();
		const hdrTime = !pktTime ? storyClockFromText(rec.rawA || '') : '';
		const rawExpr = pktTime || hdrTime;
		let dateConflict = false;
		let parsed = rawExpr ? parseTimeExpression(rawExpr, curSt) : null;
		if (parsed?.st) {
			if (curSt && curSt.ax === 'abs' && !curSt.ny && parsed.st.ax === 'abs' && !parsed.st.ny && parsed.st.s < curSt.s - 60) {
				dateConflict = true; parsed = null;
			} else {
				curSt = parsed.st;
				if (!firstAbsRef && curSt.ax === 'abs' && !curSt.ny) firstAbsRef = curSt;
			}
		}
		resolved.push({
			rec, st: curSt ? { ...curSt } : null, inherited: !parsed && Boolean(curSt),
			dateConflict, display: curSt ? formatStoryTime(curSt) : (rawExpr || '불명')
		});
	}
	if (firstAbsRef) {
		const ancIdx = resolved.findIndex(e => e.st && e.st.ax === 'abs' && !e.st.ny);
		if (ancIdx > 0) {
			const ancDayStart = firstAbsRef.s - todMin(firstAbsRef.s);
			const prevE = resolved[ancIdx - 1];
			const prevRelDay = prevE?.st?.ax === 'rel' ? Math.floor(prevE.st.s / DAY_MIN) : 0;
			const rollover = prevE?.st?.ax === 'rel' && todMin(firstAbsRef.s) < todMin(prevE.st.s) - 60 ? 1 : 0;
			const ancRelDay = prevRelDay + rollover;
			for (let i = 0; i < ancIdx; i += 1) {
				const e = resolved[i];
				if (e.st && e.st.ax === 'rel') {
					const shifted = ancDayStart + (Math.floor(e.st.s / DAY_MIN) - ancRelDay) * DAY_MIN;
					e.st = { ax: 'abs', s: shifted + todMin(e.st.s), e: shifted + todMin(e.st.e), p: e.st.p };
					e.display = formatStoryTime(e.st);
				}
			}
		}
	}
	for (const e of resolved) {
		e.rec.computedTime = { display: e.display, st: e.st, inherited: e.inherited, dateConflict: e.dateConflict };
	}
	const latest = resolved.length ? resolved[resolved.length - 1] : null;
	return latest ? { display: latest.display, st: latest.st, anchorDate: anchorDate || '' } : null;
};
const emptyPacket = (source = 'none') => ({
	source, partial: false, s: '', loc: '', time: '', cast: [], axes: { E: [], W: [], N: [], P: [] }, resolved: []
});
const hasValidPacket = pkt => Boolean(
	pkt && pkt.source !== 'none' && (
		pkt.s || pkt.loc || pkt.time || (pkt.cast && pkt.cast.length) || pkt.resolved?.length ||
		(pkt.axes && AXES.some(a => pkt.axes[a]?.length))
	)
);
const normalizeKey = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const formatAxisItem = it => {
	const k = String(it?.key || '').trim(), t = String(it?.text || '').trim();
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
				const kv = /^(LOC|TIME|CAST)\s*[:=]\s*(.+)$/i.exec(seg);
				if (kv) {
					const k = kv[1].toUpperCase();
					if (k === 'LOC') pkt.loc = kv[2].trim();
					else if (k === 'TIME') pkt.time = kv[2].trim();
					else if (k === 'CAST') pkt.cast = kv[2].split(/[,、]/).map(x => x.trim()).filter(Boolean);
				} else if (!pkt.loc) pkt.loc = seg;
			}
		} else if (tag === 'TIME') pkt.time = val;
		else if (tag === 'CAST') pkt.cast = val.split(/[,、]/).map(x => x.trim()).filter(Boolean);
		else if (tag === 'RESOLVED') pkt.resolved.push(...val.split(/[,;|、]/).map(x => x.trim()).filter(Boolean));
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
const formatInlinePacketComment = pkt => {
	const p = pkt || {};
	const lines = ['<!-- ARAYA_PKT'];
	if (p.s) lines.push(`S: ${p.s}`);
	const meta = [`LOC: ${p.loc || '-'}`, `TIME: ${p.time || '-'}`, `CAST: ${(p.cast || []).join(', ') || '-'}`];
	if (p.loc || p.time || p.cast?.length) lines.push(meta.join(' | '));
	for (const ax of AXES) for (const it of (p.axes?.[ax] || [])) lines.push(`${ax}: ${formatAxisItem(it)}`);
	if (p.resolved?.length) lines.push(`RESOLVED: ${p.resolved.join(', ')}`);
	lines.push('-->');
	return lines.join('\n');
};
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
	for (let i = 0; i < len; i += 4) {
		const n = (B64_LUT[clean.charCodeAt(i)] << 18) | (B64_LUT[clean.charCodeAt(i + 1)] << 12) | ((clean[i + 2] === '=' ? 0 : B64_LUT[clean.charCodeAt(i + 2)]) << 6) | (clean[i + 3] === '=' ? 0 : B64_LUT[clean.charCodeAt(i + 3)]);
		out[p++] = (n >> 16) & 255;
		if (clean[i + 2] !== '=') out[p++] = (n >> 8) & 255;
		if (clean[i + 3] !== '=') out[p++] = n & 255;
	}
	return out;
};
const quantizeVector = floatArr => {
	if (!Array.isArray(floatArr) && !(floatArr instanceof Float32Array)) return null;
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
	let url = String(cfg.embeddingUrl || '').trim();
	if (provider === 'voyage') {
		if (!url || url === DEFAULT_CFG.embeddingUrl) return VOYAGE_EMBED_URL;
		url = url.replace(/\/+$/, '');
		if (/\/contextualizedembeddings$/i.test(url)) return url.replace(/\/contextualizedembeddings$/i, '/embeddings');
		return /\/v\d+$/i.test(url) ? `${url}/embeddings` : url;
	}
	if (provider === 'voyage-context') {
		if (!url || url === DEFAULT_CFG.embeddingUrl) return VOYAGE_CONTEXT_URL;
		url = url.replace(/\/+$/, '');
		if (/\/embeddings$/i.test(url)) return url.replace(/\/embeddings$/i, '/contextualizedembeddings');
		return /\/v\d+$/i.test(url) ? `${url}/contextualizedembeddings` : url;
	}
	return url;
};
const resolveEmbModel = cfg => {
	const m = String(cfg.embeddingModel || '').trim();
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
	if (!docs.length || !String(queryText || '').trim()) return new Map();
	const queryTerms = [...new Set(tokenizeSearchTerms(queryText))];
	if (!queryTerms.length) return new Map();
	const parsed = docs.map(d => {
		const tks = tokenizeSearchTerms(d.text), tf = new Map();
		for (const t of tks) tf.set(t, (tf.get(t) || 0) + 1);
		return { id: d.id, tf, len: tks.length };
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
const textOverlapRatio = (a, b) => {
	const aW = new Set(tokenizeSearchTerms(a).filter(t => t.startsWith('w:')));
	if (!aW.size) return 0;
	const bW = new Set(tokenizeSearchTerms(b).filter(t => t.startsWith('w:')));
	let hit = 0; for (const w of aW) if (bW.has(w)) hit += 1;
	return hit / aW.size;
};
const isSyntheticUserMeta = raw => /^\[[^\]\r\n]{2,80}\]\s*(?:\r?\n\s*)?[\[{]/.test(String(raw || '').trim());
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
	const list = Array.isArray(messages) ? messages : [];
	if (list.some(hasChatProvenance)) return false;
	const combined = list.map(m => typeof m?.content === 'string' ? m.content : '').join('\n');
	if (!combined.trim()) return false;
	return /(?:<\/?\s*lb-process\b|\blb-xnai-editing\b|<lb-npclist>|\[LBDATA START\][\s\S]*?(?:lb-rerolling|lb-pending|lb-xnai)|\b(?:positive|negative)\s+prompt\b|stable\s*diffusion|comfyui|translate\s+(?:the\s+following|to\b)|번역\s*(?:요청|전용))/i.test(combined);
};
const extractMessageText = msg => !msg ? '' : (typeof msg === 'string' ? msg : (typeof msg.data === 'string' ? msg.data : (typeof msg.content === 'string' ? msg.content : '')));
const extractMessageRole = msg => {
	const r = String(msg?.role || '').toLowerCase();
	return r === 'user' ? 'user' : (r === 'char' || r === 'assistant' || r === 'model' ? 'assistant' : (r || 'assistant'));
};
const extractLiveTurns = (chat, cfg = DEFAULT_CFG, prepFn = null) => {
	const msgs = Array.isArray(chat?.message) ? chat.message : [];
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
		const cid = msgs[i]?.chatId ? String(msgs[i].chatId) : `__idx_${i}`;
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
const isStaleTransientPending = (rec, it, latestTurnIdx = 0, latestSt = null, activeLoc = '') => {
	const text = `${it?.key || ''} ${it?.text || ''}`.trim();
	if (!text || !TRANSIENT_P_RE.test(text) || DURABLE_P_RE.test(text)) return false;
	const turnAge = rec?.origin === 'inherited' ? 99 : Math.max(0, latestTurnIdx - (rec?.turnIdx ?? 0));
	if (turnAge >= 3) return true;
	const rSt = rec?.computedTime?.st;
	if (latestSt && rSt && latestSt.ax === rSt.ax && (latestSt.s - rSt.e) >= 360) return true;
	const recLoc = normalizeKey(rec?.packet?.loc || ''), curLoc = normalizeKey(activeLoc || '');
	if (turnAge >= 2 && recLoc && curLoc && recLoc !== curLoc && !curLoc.includes(recLoc) && !recLoc.includes(curLoc)) return true;
	return false;
};
const trimChatForInFlightReroll = (chat, messages) => {
	const chatMsgs = Array.isArray(chat?.message) ? chat.message : [];
	if (chatMsgs.length < 2 || !Array.isArray(messages) || extractMessageRole(chatMsgs[chatMsgs.length - 1]) === 'user') return chat;
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const m = messages[i], r = String(m?.role || '').toLowerCase();
		if (r === 'system' || (r === 'user' && isSyntheticUserMeta(m?.content))) continue;
		if ((r === 'assistant' || r === 'model') && !hasChatProvenance(m)) continue;
		const memo = r === 'user' && typeof m?.memo === 'string' ? m.memo.trim() : '';
		if (!memo) return chat;
		for (let k = chatMsgs.length - 2; k >= 0; k -= 1) {
			if (extractMessageRole(chatMsgs[k]) === 'user' && String(chatMsgs[k]?.chatId || '').trim() === memo) {
				return { ...chat, message: chatMsgs.slice(0, k + 1) };
			}
		}
		return chat;
	}
	return chat;
};
const packetSpecLines = (inline = false) => [
	'S: 1-2 sentence concise summary of this turn',
	`LOC: current location | TIME: in-story time or change as written${inline ? ' (e.g. 밤, 14:30, 다음날 아침, 2026-03-15, 유지)' : ''} | CAST: characters present`,
	`E: character_name | state, relationship, or inventory change${inline ? ' (0-3 lines)' : ''}`,
	`W: place_or_element | world or scene fact${inline ? ' (0-2 lines)' : ''}`,
	`N: topic | key event, promise, or secret${inline ? ' (0-2 lines)' : ''}`,
	`P: goal_or_hook | durable unresolved promise, deadline, or quest ONLY (${inline ? '0-2 lines; ' : ''}omit 1-turn waiting/reply/movement beats)`,
	'RESOLVED: comma-separated prior P hooks/tasks completed in this turn (omit if none)'
];
const buildInlinePacketGuide = cfg => [
	'[ARAYA_PACKET_GUIDE]',
	`At the very end of your response, append a hidden memory packet in this exact flat format (${langInstruction(cfg.packetLang)}):`,
	'<!-- ARAYA_PKT',
	...packetSpecLines(true),
	'-->',
	'[/ARAYA_PACKET_GUIDE]'
].join('\n');
const buildLlmPacketMessages = (turn, prevAnchor, cfg) => {
	const sys = [
		'You are a precise narrative memory archivist.',
		`Extract ONLY facts directly grounded in the provided turn. ${langInstruction(cfg.packetLang)}`,
		'Output ONLY the flat packet lines below (no preamble, no markdown code fence):',
		...packetSpecLines(false),
		'Omit empty axes except S and LOC.'
	].join('\n');
	const parts = [];
	if (prevAnchor) parts.push(`[PREVIOUS SCENE ANCHOR]\n${prevAnchor}`);
	parts.push(`[USER INPUT]\n${turn.cleanU || '(none)'}`);
	parts.push(`[ASSISTANT RESPONSE]\n${turn.cleanA || '(none)'}`);
	return [{ role: 'system', content: sys }, { role: 'user', content: parts.join('\n\n') }];
};
const buildEmbeddingInput = record => {
	const p = record.packet || emptyPacket('none');
	const lines = [];
	if (p.s) lines.push(`S: ${p.s}`);
	const tDisp = record.computedTime?.display || p.time || '';
	if (p.loc || tDisp || p.cast?.length) lines.push(`LOC: ${p.loc || ''} | TIME: ${tDisp} | CAST: ${(p.cast || []).join(', ')}`);
	for (const ax of AXES) for (const it of (p.axes?.[ax] || [])) lines.push(`${ax}: ${formatAxisItem(it)}`);
	const rawSnippet = `${record.cleanU ? 'U: ' + record.cleanU : ''}\n${record.cleanA ? 'A: ' + record.cleanA : ''}`.trim().slice(0, 1800);
	return (lines.length ? lines.join('\n') + '\n---\n' : '') + rawSnippet;
};
const computeEpisodeTimeRange = turnRecs => {
	const times = (turnRecs || []).map(r => String(r?.computedTime?.display || r?.packet?.time || '').trim()).filter(t => t && t !== '불명');
	if (!times.length) return '';
	const first = times[0], last = times[times.length - 1];
	return first === last ? first : `${first} ~ ${last}`;
};
const buildEpisodeResumMessages = (turnRecs, prevEpisodes = [], cfg = DEFAULT_CFG) => {
	const sys = [
		'You are a macro narrative archivist consolidating a multi-turn episode into ONE concise episode memory.',
		`Merge routine actions into overarching plot arcs. ${langInstruction(cfg.packetLang)}`,
		'Output ONLY the flat packet lines below (no preamble, no markdown code fence):',
		'S: 3-5 sentences summarizing major plot events & outcomes in past tense using explicit proper nouns (NO pronouns)',
		'LOC: key locations visited | CAST: key characters involved',
		'E: character_name | consolidated state, relationship, or inventory change across this episode',
		'W: place_or_element | established or updated world fact',
		'N: topic | key plot reveal, oath, or turning point',
		'P: goal_or_hook | remaining unresolved quest or constraint',
		'RESOLVED: comma-separated list of prior hooks/quests completed in this episode (omit if none)'
	].join('\n');
	const parts = [];
	const prev = (prevEpisodes || []).slice(-2);
	if (prev.length) {
		parts.push('[PREVIOUS ARCS (reference only — do NOT repeat already covered background unless status changed)]\n' +
			prev.map(e => `- [EP${e.seq}${e.timeRange ? ` · ${e.timeRange}` : ''}] ${e.packet?.s || ''}`).join('\n'));
	}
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
	const p = ep?.packet || emptyPacket('llm');
	const lines = [];
	if (ep?.timeRange || p.loc || p.cast?.length) lines.push(`LOC: ${p.loc || ''} | TIME: ${ep?.timeRange || ''} | CAST: ${(p.cast || []).join(', ')}`);
	if (p.s) lines.push(`S: ${p.s}`);
	for (const ax of AXES) for (const it of (p.axes?.[ax] || [])) lines.push(`${ax}: ${formatAxisItem(it)}`);
	if (p.resolved?.length) lines.push(`RESOLVED: ${p.resolved.join(', ')}`);
	return lines.join('\n').slice(0, 2400);
};
const escHtml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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
	activeJob: null,
	stats: { handledModelRequests: 0, ignoredRequests: {}, lastRecall: null },
	syncStatus: {},
	ui: {
		open: false, activeTab: 'viewer', scope: 'global',
		filterMode: 'active', searchQuery: '', expandedId: '', pendingFileMode: 'migrate',
		srDraft: null, srPreview: null, srScan: null, srStatus: '',
		favOnly: false, limit: 80, secs: {}, armed: null, undo: null
	},
	handles: { beforeReq: null, afterReq: null, display: null, process: null, chatOutput: null }
};
const storage = () => getApi()?.pluginStorage || null;
const localVecStorage = async () => {
	const api = getApi();
	if (!api) return null;
	if (typeof api.getLocalPluginStorage === 'function') {
		if (!localStoragePromise) localStoragePromise = api.getLocalPluginStorage().catch(() => null);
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
	const p = { ...(patch || {}) };
	if (p.filterTags !== undefined && p.sourceRules === undefined) p.sourceRules = null;
	state.cfg = normalizeCfg({ ...state.cfg, ...p });
	queryEmbCache.clear();
	const st = storage();
	if (st) await st.setItem(CFG_KEY, state.cfg);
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
const getEffectiveCfg = async chatKey => {
	if (!chatKey) return { ...state.cfg };
	return normalizeCfg({ ...state.cfg, ...(await loadChatOverride(chatKey)) });
};
const saveChatCfg = async (chatKey, patch) => {
	const p = { ...(patch || {}) };
	if (p.filterTags !== undefined && p.sourceRules === undefined) p.sourceRules = null;
	const ov = { ...(await loadChatOverride(chatKey)), ...p };
	state.chatOverrides.set(chatKey, ov);
	queryEmbCache.clear();
	const st = storage();
	if (st) await st.setItem(chatCfgKey(chatKey), ov);
	return getEffectiveCfg(chatKey);
};
const clearChatCfg = async chatKey => {
	state.chatOverrides.set(chatKey, {});
	queryEmbCache.clear();
	const st = storage();
	if (st) await st.removeItem(chatCfgKey(chatKey));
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
	const api = getApi();
	const chatId = String(chatObj?.id || '');
	const ownerId = chatId ? chatOwner.get(chatId) : '';
	const cached = ownerId ? charCache.get(ownerId) : null;
	if (!fresh && cached && Date.now() - cached.at < CHAR_TTL_MS) return cached.char;
	let rawChar = typeof api?.getCharacterFromIndex === 'function' ? await api.getCharacterFromIndex(ci).catch(() => null) : null;
	if (!rawChar && typeof api?.getCharacter === 'function') rawChar = await api.getCharacter().catch(() => null);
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
			typeof api.getCurrentCharacterIndex === 'function' ? api.getCurrentCharacterIndex() : 0,
			typeof api.getCurrentChatIndex === 'function' ? api.getCurrentChatIndex() : 0
		]);
		ci = Number(a) || 0; chi = Number(b) || 0;
	} catch (_) {}
	let chatObj = typeof api.getChatFromIndex === 'function' ? await api.getChatFromIndex(ci, chi).catch(() => null) : null;
	const charObj = await charForChat(ci, chatObj, fresh);
	if (!chatObj && typeof api.getCharacter === 'function') {
		const fullChar = await api.getCharacter().catch(() => null);
		if (fullChar && Array.isArray(fullChar.chats)) chatObj = fullChar.chats[chi] || fullChar.chats[0] || null;
	}
	lastChatKey = makeChatKey(charObj, chatObj, ci, chi); lastChatIdx = `${ci}:${chi}`;
	return {
		chatKey: lastChatKey,
		label: `${charObj?.name || 'Character'} #${chi + 1}`,
		chat: chatObj,
		char: charObj,
		charIdx: ci,
		chatIdx: chi
	};
};
const parseCBS = async (chatKey, text, opts = {}, fallbackCtx = {}) => {
	const src = String(text ?? '');
	if (!src || !src.includes('{{')) return src;
	const runVar = opts.runVar === true;
	const ck = runVar ? '' : `${chatKey}\u0000${opts.messageIndex ?? -1}\u0000${opts.role || ''}\u0000${fnv1a64(src)}`;
	if (ck) {
		const hit = cbsCache.get(ck);
		if (hit !== undefined) return hit;
	}
	const api = getApi();
	let res = '';
	if (typeof api?.parseRisuChat === 'function') {
		try {
			const out = await api.parseRisuChat(src, opts);
			res = typeof out === 'string' ? out : String(out ?? '');
		} catch (_) { res = evalLightCbs(src, fallbackCtx); }
	} else {
		res = evalLightCbs(src, fallbackCtx);
	}
	if (ck) cbsCache.set(ck, res);
	return res;
};
const loadModuleRegex = async (chatKey, charObj, chatObj, force = false) => {
	if (!force && moduleRegexCache.has(chatKey)) return moduleRegexCache.get(chatKey);
	const out = [];
	const api = getApi();
	try {
		if (typeof api?.getDatabase === 'function') {
			const db = await api.getDatabase(['modules', 'enabledModules']);
			if (db?.modules) {
				const enabled = new Set([
					...(Array.isArray(db.enabledModules) ? db.enabledModules : []),
					...(Array.isArray(chatObj?.modules) ? chatObj.modules : []),
					...(Array.isArray(charObj?.modules) ? charObj.modules : [])
				]);
				for (const m of db.modules) {
					if (m && enabled.has(m.id)) out.push(...editProcessOnly(m.regex || m.customScripts));
				}
			}
		}
	} catch (_) {}
	moduleRegexCache.set(chatKey, out);
	return out;
};
const collectRegexEntries = async (scope, store, cfg, forceModRefresh = false) => {
	const chatUpload = Array.isArray(store.manifest.chatRegex) && store.manifest.chatRegex.length > 0;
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
		const inPat = (s.ableFlag && s.flag.includes('<cbs>') && s.in.includes('{{'))
			? await parseCBS(scope.chatKey, s.in, {}, fallbackCtx) : s.in;
		const groupDep = /\$(\d|&|<|`|\')/.test(s.out) && s.out.includes('{{');
		const outPat = (!groupDep && s.out.includes('{{')) ? await parseCBS(scope.chatKey, s.out, {}, fallbackCtx) : s.out;
		preppedScripts.push({ ...s, in: inPat, out: outPat, flag: s.flag.replace(/<cbs>/gi, '') });
	}
	const out = [];
	for (const item of rawItems) {
		let t = stripPacketComments(item.text);
		if (t.includes('{{')) t = await parseCBS(scope.chatKey, t, { messageIndex: item.index, role: item.role }, fallbackCtx);
		if (preppedScripts.length) t = runRegexScripts('editprocess', t, preppedScripts, cbsSync);
		out.push({ ...item, clean: applySourceFilter(t, cfg) });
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
		cutter: { cutIndex: -1, removedIds: [], omittedCount: 0 }, branchProbe: 'pending'
	},
	recordsById: new Map(), vectorsById: new Map(),
	episodesById: new Map(), episodeVectorsById: new Map(),
	dirtyChunks: new Set(), dirtyVecChunks: new Set(), manifestDirty: false,
	episodesDirty: false, epVecDirty: false
});
const loadChatStore = async chatKey => {
	if (state.chatsCache.has(chatKey)) return state.chatsCache.get(chatKey);
	const store = emptyChatStore(chatKey);
	const st = storage(), vecSt = await localVecStorage();
	if (st) {
		try {
			const manifest = await st.getItem(manifestKey(chatKey));
			if (manifest && Array.isArray(manifest.chunkIds)) {
				store.manifest = { ...store.manifest, ...manifest, branchProbe: manifest.branchProbe || 'done' };
				for (const cid of manifest.chunkIds) {
					const ch = await st.getItem(chunkKey(chatKey, cid));
					if (ch && Array.isArray(ch.records)) for (const rec of ch.records) if (rec?.id) store.recordsById.set(rec.id, rec);
					let vh = vecSt ? await vecSt.getItem(vecKey(chatKey, cid)).catch(() => null) : null;
					if (!vh && vecSt !== st) vh = await st.getItem(vecKey(chatKey, cid)).catch(() => null);
					if (vh?.entries && typeof vh.entries === 'object') {
						for (const [id, entry] of Object.entries(vh.entries)) if (entry) store.vectorsById.set(id, entry);
					}
				}
			}
			const epDoc = await st.getItem(episodesKey(chatKey)).catch(() => null);
			if (Array.isArray(epDoc?.episodes)) {
				for (const ep of epDoc.episodes) if (ep?.id) store.episodesById.set(ep.id, ep);
			}
			let evDoc = vecSt ? await vecSt.getItem(epVecKey(chatKey)).catch(() => null) : null;
			if (!evDoc && vecSt !== st) evDoc = await st.getItem(epVecKey(chatKey)).catch(() => null);
			if (evDoc?.entries && typeof evDoc.entries === 'object') {
				for (const [id, entry] of Object.entries(evDoc.entries)) if (entry) store.episodeVectorsById.set(id, entry);
			}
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
	for (const cid of store.dirtyChunks) {
		const recs = [];
		for (const [id, rCid] of Object.entries(m.recordToChunk)) if (rCid === cid && store.recordsById.has(id)) recs.push(store.recordsById.get(id));
		await st.setItem(chunkKey(store.chatKey, cid), { chunkId: cid, records: recs });
	}
	store.dirtyChunks.clear();
	if (vecSt) {
		for (const cid of store.dirtyVecChunks) {
			const entries = {};
			for (const [id, rCid] of Object.entries(m.recordToChunk)) if (rCid === cid && store.vectorsById.has(id)) entries[id] = store.vectorsById.get(id);
			await vecSt.setItem(vecKey(store.chatKey, cid), { chunkId: cid, entries });
		}
	}
	store.dirtyVecChunks.clear();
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
const pruneDormantInStore = async (store, maxKeep = 0) => {
	const m = store.manifest, activeSet = new Set([...m.inheritedIds, ...m.activeChain]);
	const dormant = [...store.recordsById.values()].filter(r => !activeSet.has(r.id));
	if (dormant.length <= maxKeep) return 0;
	dormant.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
	const toDrop = dormant.slice(maxKeep);
	for (const rec of toDrop) {
		const cid = m.recordToChunk[rec.id];
		if (cid !== undefined) { store.dirtyChunks.add(cid); if (store.vectorsById.has(rec.id)) store.dirtyVecChunks.add(cid); }
		delete m.recordToChunk[rec.id];
		store.recordsById.delete(rec.id); store.vectorsById.delete(rec.id);
	}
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
	for (const id of store.manifest.inheritedIds) { const r = store.recordsById.get(id); if (r) out.push(r); }
	for (const id of store.manifest.activeChain) { const r = store.recordsById.get(id); if (r) out.push(r); }
	return out;
};
const getActiveEpisodes = store => {
	const activeSet = new Set(store.manifest.activeChain);
	const out = [];
	for (const ep of store.episodesById.values()) {
		if (ep.origin === 'inherited' || (Array.isArray(ep.turnIds) && ep.turnIds.length > 0 && ep.turnIds.every(id => activeSet.has(id)))) {
			out.push(ep);
		}
	}
	return out.sort((a, b) => (a.origin === 'inherited' ? 0 : 1) - (b.origin === 'inherited' ? 0 : 1) || (a.startTurnIdx - b.startTurnIdx) || (a.seq - b.seq));
};
const syncLiveChat = async (store, chat, label = '', cfgOverride = null, scopeObj = null) => {
	const cfg = cfgOverride || await getEffectiveCfg(store.chatKey);
	const msgs = Array.isArray(chat?.message) ? chat.message : [];
	const scope = scopeObj || { chatKey: store.chatKey, chat, char: null };
	const rawItems = msgs.map((m, idx) => ({ index: idx, role: extractMessageRole(m), text: extractMessageText(m) }));
	const prepped = rawItems.length ? await prepareMessagesWithCbsRegex(scope, store, cfg, rawItems) : [];
	const cleanByIdx = new Map(prepped.map(p => [p.index, p.clean]));
	const liveTurns = chat ? extractLiveTurns(chat, cfg, (_txt, idx) => cleanByIdx.get(idx) ?? _txt) : [];
	if (store.manifest.branchProbe === 'pending' && liveTurns.length) {
		const first = !store.branchProbeP;
		store.branchProbeP ||= inheritBranchMemory(store, liveTurns).catch(() => 0);
		const n = await store.branchProbeP;
		if (first && n) showToast(`ARAYA: 분기 원본의 기억 ${n}턴을 이어받았습니다.`);
	}
	const newActiveChain = [];
	const byTurnIdx = new Map();
	for (const rec of store.recordsById.values()) {
		if (rec.origin === 'inherited') continue;
		if (!byTurnIdx.has(rec.turnIdx)) byTurnIdx.set(rec.turnIdx, []);
		byTurnIdx.get(rec.turnIdx).push(rec);
	}
	const rebindClean = async rawTxt => (await prepareMessagesWithCbsRegex(scope, store, cfg, [{ index: -1, role: 'assistant', text: rawTxt }]))[0]?.clean ?? applySourceFilter(rawTxt, cfg);
	for (const t of liveTurns) {
		let rec = store.recordsById.get(t.chainHash);
		if (!rec) {
			const candidates = byTurnIdx.get(t.turnIdx) || [];
			let matched = null;
			for (const c of candidates) {
				if ((c.rawU === t.rawU && c.rawA === t.rawA) || ((await rebindClean(c.rawU)) === t.cleanU && (await rebindClean(c.rawA)) === t.cleanA)) { matched = c; break; }
			}
			if (!matched) {
				for (const c of store.recordsById.values()) {
					if (c.origin !== 'inherited' && c.contentHash === t.contentHash && c.turnIdx === t.turnIdx) { matched = c; break; }
				}
			}
			if (matched) {
				rec = {
					...matched, id: t.chainHash, msgChatIds: t.msgChatIds, rawU: t.rawU, rawA: t.rawA,
					cleanU: t.cleanU, cleanA: t.cleanA, contentHash: t.contentHash,
					favorite: Boolean(matched.favorite), updatedAt: Date.now()
				};
				store.recordsById.set(rec.id, rec);
				const oldVec = store.vectorsById.get(matched.id);
				if (oldVec) { store.vectorsById.set(rec.id, oldVec); markRecordDirty(store, rec.id, true); }
				else markRecordDirty(store, rec.id, false);
			}
		}
		if (!rec) {
			rec = {
				id: t.chainHash, turnIdx: t.turnIdx, msgChatIds: t.msgChatIds, origin: 'live', favorite: false,
				rawU: t.rawU, rawA: t.rawA, cleanU: t.cleanU, cleanA: t.cleanA, contentHash: t.contentHash,
				packet: t.inlinePacket, createdAt: Date.now(), updatedAt: Date.now()
			};
			store.recordsById.set(rec.id, rec);
			markRecordDirty(store, rec.id, false);
		} else {
			let changed = false;
			if (rec.cleanU !== t.cleanU || rec.cleanA !== t.cleanA) { rec.cleanU = t.cleanU; rec.cleanA = t.cleanA; changed = true; }
			if (JSON.stringify(rec.msgChatIds || []) !== JSON.stringify(t.msgChatIds)) { rec.msgChatIds = t.msgChatIds; changed = true; }
			if (hasValidPacket(t.inlinePacket) && (rec.packet?.source === 'none' || (rec.packet?.partial && !t.inlinePacket.partial))) {
				rec.packet = t.inlinePacket; changed = true;
			}
			if (changed) { rec.updatedAt = Date.now(); markRecordDirty(store, rec.id, false); }
		}
		newActiveChain.push(rec.id);
	}
	const prevChain = store.manifest.activeChain;
	if (prevChain.length !== newActiveChain.length || prevChain.some((id, i) => id !== newActiveChain[i])) {
		store.manifest.activeChain = newActiveChain;
		store.manifestDirty = true;
	}
	const activeSet = new Set([...store.manifest.inheritedIds, ...newActiveChain]);
	const dormantCount = [...store.recordsById.keys()].filter(id => !activeSet.has(id)).length;
	if (store.manifest.dormantCount !== dormantCount) { store.manifest.dormantCount = dormantCount; store.manifestDirty = true; }
	const orderedActive = getActiveRecords(store);
	store.manifest.storyClock = computeStoryTimeline(orderedActive, cfg.storyAnchorDate, store.manifest.storyClockSeed);
	for (const ep of getActiveEpisodes(store)) {
		if (ep.origin !== 'inherited' && Array.isArray(ep.turnIds)) {
			const turns = ep.turnIds.map(id => store.recordsById.get(id)).filter(Boolean);
			const nextTr = computeEpisodeTimeRange(turns);
			if (nextTr && nextTr !== ep.timeRange) { ep.timeRange = nextTr; store.episodesDirty = true; }
		}
	}
	let head = null;
	for (let i = orderedActive.length - 1; i >= 0; i -= 1) {
		if (!orderedActive[i].muted && hasValidPacket(orderedActive[i].packet)) {
			const r = orderedActive[i], p = r.packet;
			head = { id: r.id, turnIdx: r.turnIdx, s: p.s, loc: p.loc, time: r.computedTime?.display || p.time, cast: p.cast };
			break;
		}
	}
	store.manifest.lastSceneHead = head;
	await saveChatStore(store, label);
	if (dormantCount > MAX_DORMANT_RECORDS) await pruneDormantInStore(store, MAX_DORMANT_RECORDS);
	return { store, preppedChatMsgs: prepped };
};
const cbsSelfTest = async () => {
	const api = getApi();
	if (typeof api?.parseRisuChat !== 'function') { cutMode = 'literal'; return cutMode; }
	try {
		const probe = await api.parseRisuChat(`{{getvar::__araya_probe_${Date.now().toString(36)}}}`);
		const t = async expr => (await api.parseRisuChat(`{{#if ${expr}}}\nY\n{{/if}}`)).includes('Y');
		const ok = String(probe).trim() === 'null' &&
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
			if (typeof api?.parseRisuChat === 'function') {
				await api.parseRisuChat(`{{setvar::${CUT_VAR}::${val}}}`, { runVar: true }).catch(() => {});
				cutWritten.set(chatKey, val);
			}
		}
	}
};
const evaluateContextCut = async (store, chat, messages, cfg) => {
	const msgs = Array.isArray(chat?.message) ? chat.message : [];
	const prior = store.manifest.cutter || { cutIndex: -1, removedIds: [], omittedCount: 0 };
	if (!cfg.contextCutterEnabled || !msgs.length || !Array.isArray(messages) || !messages.length) {
		await syncCutVar(store.chatKey, -1);
		return { removedSet: new Set(), cutIndex: -1, omittedCount: 0 };
	}
	const maxTokens = clampInt(cfg.contextCutterMaxTokens, 4000, 200000, 40000);
	const trimPct = clampInt(cfg.contextCutterTrimPercent, 5, 80, 30);
	const preserveCount = clampInt(cfg.contextCutterPreserveMessages, 2, 50, 6);
	const onlyMemorized = cfg.contextCutterOnlyMemorized !== false;
	const liveIds = new Set(msgs.map((m, i) => m?.chatId ? String(m.chatId) : `__idx_${i}`));
	const order = [], costs = new Map(), blocked = new Set();
	for (const m of messages) {
		const memo = typeof m?.memo === 'string' && m.memo.trim() ? m.memo.trim() : '';
		if (!memo) continue;
		if (!costs.has(memo)) order.push(memo);
		costs.set(memo, (costs.get(memo) || 0) + estimateTokens(typeof m.content === 'string' ? m.content : ''));
		const role = String(m?.role || '').toLowerCase();
		if (role === 'tool' || role === 'function' || m?.tool_calls || m?.function_call) blocked.add(memo);
	}
	const orderIds = order.length ? order : [...liveIds];
	const latest = new Set(orderIds.slice(-preserveCount));
	const removed = new Set((prior.removedIds || []).filter(id => !latest.has(id) && (liveIds.has(id) || order.includes(id))));
	const memorizedIds = new Set();
	if (onlyMemorized) {
		for (const rec of getActiveRecords(store)) {
			if (rec.origin === 'live' && (hasValidPacket(rec.packet) || rec.cleanU || rec.cleanA)) {
				for (const id of (rec.msgChatIds || [])) memorizedIds.add(id);
			}
		}
	}
	let rawKeptTokens = 0;
	for (const m of messages) {
		const memo = typeof m?.memo === 'string' ? m.memo.trim() : '';
		if (!memo || !removed.has(memo) || blocked.has(memo)) {
			rawKeptTokens += estimateTokens(typeof m?.content === 'string' ? m.content : '');
		}
	}
	const targetTokens = Math.max(1000, Math.floor(maxTokens * (1 - trimPct / 100)));
	if (rawKeptTokens > maxTokens && orderIds.length > preserveCount) {
		const candidates = [];
		let simTokens = rawKeptTokens;
		for (const memo of orderIds) {
			if (simTokens <= targetTokens) break;
			if (removed.has(memo) || latest.has(memo) || blocked.has(memo)) continue;
			if (onlyMemorized && !memorizedIds.has(memo)) continue;
			const c = costs.get(memo) || estimateTokens(extractMessageText(msgs.find((x, idx) => (x?.chatId || `__idx_${idx}`) === memo)));
			candidates.push(memo);
			simTokens = Math.max(0, simTokens - c);
		}
		const desiredTrim = Math.max(1, rawKeptTokens - targetTokens);
		const trimmedTokens = rawKeptTokens - simTokens;
		if (candidates.length && (simTokens <= targetTokens || rawKeptTokens > maxTokens * 1.1 || trimmedTokens >= desiredTrim * 0.5)) {
			for (const memo of candidates) removed.add(memo);
			rawKeptTokens = simTokens;
		}
	}
	let cutIndex = -1;
	for (let i = 0; i < msgs.length; i += 1) {
		const id = msgs[i]?.chatId ? String(msgs[i].chatId) : `__idx_${i}`;
		if (removed.has(id) && !blocked.has(id)) cutIndex = i + 1;
		else break;
	}
	const nextRemoved = [...removed];
	const nextCutter = { cutIndex, removedIds: nextRemoved, omittedCount: nextRemoved.length, estimatedAfter: rawKeptTokens };
	if (JSON.stringify(prior) !== JSON.stringify(nextCutter)) {
		store.manifest.cutter = nextCutter;
		store.manifestDirty = true;
		await saveChatStore(store);
	}
	await syncCutVar(store.chatKey, cutIndex);
	return { removedSet: removed, blockedSet: blocked, cutIndex, omittedCount: nextRemoved.length };
};
const resolveLlmMode = cfg => cfg.llmMode === 'custom'
	? (String(cfg.llmCustomMode || '').trim() || 'otherAx')
	: (String(cfg.llmMode || 'otherAx').trim() || 'otherAx');
const drainStreamText = async stream => {
	const reader = stream.getReader();
	const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
	let text = '';
	while (true) {
		const step = await reader.read();
		if (step.done) break;
		if (typeof step.value === 'string') text += step.value;
		else if (step.value && decoder) text += decoder.decode(step.value, { stream: true });
	}
	if (decoder) text += decoder.decode();
	return text;
};
const extractLlmText = async response => {
	if (!response) return '';
	if (typeof response === 'string') return stripReasoningBlocks(response);
	if (typeof response?.getReader === 'function') return stripReasoningBlocks(await drainStreamText(response));
	if (response.type === 'fail') throw new Error(String(response.result || response.error || 'host_llm_failed'));
	const candidates = [
		response.result, response.content, response.text, response.message?.content,
		response.choices?.[0]?.message?.content,
		response.candidates?.[0]?.content?.parts?.filter(p => p?.thought !== true).map(p => p?.text).filter(Boolean).join('\n')
	];
	for (const val of candidates) {
		if (typeof val === 'string' && val.trim()) return stripReasoningBlocks(val);
		if (val && typeof val.getReader === 'function') return stripReasoningBlocks(await drainStreamText(val));
	}
	return '';
};
const callHostLLM = (messages, options = {}) => {
	const task = async () => {
		const api = getApi();
		if (typeof api?.runLLMModel !== 'function') throw new Error('runLLMModel API를 사용할 수 없습니다.');
		const cfg = options.cfg || state.cfg;
		const mode = options.mode || resolveLlmMode(cfg);
		const staticModel = String(options.staticModel ?? cfg.llmStaticModel ?? '').trim();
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
	const fetchFn = typeof api?.nativeFetch === 'function' ? api.nativeFetch.bind(api) : (typeof fetch === 'function' ? fetch : null);
	if (!fetchFn) throw new Error('Fetch API를 사용할 수 없습니다.');
	const headers = { 'Content-Type': 'application/json' };
	if (String(key || '').trim()) headers.Authorization = `Bearer ${String(key).trim()}`;
	const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
	const reqPromise = fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body), ...(controller ? { signal: controller.signal } : {}) });
	let res;
	try { res = await withTimeout(reqPromise, timeoutMs, '임베딩 요청'); }
	catch (err) { try { controller?.abort(); } catch (_) {} throw err; }
	if (!res || res.ok === false) throw new Error(`Embedding HTTP ${res?.status || 'error'}`);
	return typeof res.json === 'function' ? res.json() : res;
};
const embedBatch = async (texts, inputType = 'document', cfg = state.cfg, timeoutOverrideMs = null) => {
	if (!cfg?.embeddingEnabled) return [];
	const cleanTexts = texts.map(t => String(t || '').trim().slice(0, 6000)).filter(Boolean);
	if (!cleanTexts.length) return [];
	const provider = cfg.embeddingProvider || 'openai';
	const url = resolveEmbUrl(cfg), model = resolveEmbModel(cfg);
	if (!url || !model) return [];
	const dims = clampInt(cfg.embeddingDims, 0, 8192, 0);
	const timeoutMs = clampInt(timeoutOverrideMs ?? cfg.embeddingTimeoutMs, 500, 60000, 3000);
	const out = [];
	if (provider === 'voyage-context') {
		for (let i = 0; i < cleanTexts.length; i += 16) {
			const slice = cleanTexts.slice(i, i + 16);
			const body = { inputs: [slice], model, input_type: inputType };
			if (dims > 0) body.output_dimension = dims;
			const json = await postEmbJson(url, cfg.embeddingKey, body, timeoutMs);
			const doc0 = Array.isArray(json?.data) ? json.data[0] : null;
			const inner = Array.isArray(doc0?.data) ? [...doc0.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : (Array.isArray(json?.data) ? json.data : []);
			if (inner.length !== slice.length) throw new Error('Contextual embedding count mismatch');
			for (const item of inner) out.push(item.embedding.map(Number));
		}
		return out;
	}
	const isVoyage = provider === 'voyage' || /voyageai\.com/i.test(url);
	for (let i = 0; i < cleanTexts.length; i += 32) {
		const slice = cleanTexts.slice(i, i + 32);
		const body = { model, input: slice.length === 1 && !isVoyage ? slice[0] : slice };
		if (isVoyage) { body.input_type = inputType; if (dims > 0) body.output_dimension = dims; }
		else if (dims > 0) body.dimensions = dims;
		const json = await postEmbJson(url, cfg.embeddingKey, body, timeoutMs);
		if (Array.isArray(json?.data)) {
			for (const item of [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) out.push(item.embedding.map(Number));
		} else {
			const single = json?.embedding?.values || json?.embedding;
			if (!Array.isArray(single)) throw new Error('Invalid embedding payload');
			out.push(single.map(Number));
		}
	}
	return out;
};
const embedText = async (text, timeoutOverrideMs = null, cfg = state.cfg) => {
	if (!cfg?.embeddingEnabled) return null;
	const clean = String(text || '').trim().slice(0, 6000);
	if (!clean) return null;
	const ck = `${embeddingProfileKey(cfg)}\u0000${fnv1a64(clean)}`;
	const cached = queryEmbCache.get(ck);
	if (cached) return cached;
	const vecs = await embedBatch([clean], 'query', cfg, timeoutOverrideMs);
	if (!vecs.length || !vecs[0]?.length) return null;
	queryEmbCache.set(ck, vecs[0]);
	return vecs[0];
};
const embedAndStore = async (store, items, cfg, isEp = false, timeoutMs = 30000) => {
	if (!cfg?.embeddingEnabled || !items.length) return 0;
	const profile = embeddingProfileKey(cfg);
	const vecMap = isEp ? store.episodeVectorsById : store.vectorsById;
	const textFn = isEp ? buildEpisodeEmbeddingInput : buildEmbeddingInput;
	// embedBatch drops blank texts, so pair texts with items first to keep vecs[i] aligned with valid[i].
	const valid = items.map(it => ({ it, text: String(textFn(it) || '').trim() })).filter(x => x.text);
	if (!valid.length) return 0;
	try {
		const vecs = await embedBatch(valid.map(x => x.text), 'document', cfg, timeoutMs);
		if (!Array.isArray(vecs) || vecs.length !== valid.length) return 0;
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
	const list = Array.isArray(messages) ? messages : [];
	const chatMsgs = Array.isArray(chat?.message) ? chat.message : [];
	const cleanList = Array.isArray(preppedChatMsgs) && preppedChatMsgs.length === chatMsgs.length
		? preppedChatMsgs.map((p, idx) => ({ role: extractMessageRole(chatMsgs[idx]), text: p.clean }))
		: chatMsgs.map(m => ({ role: extractMessageRole(m), text: applySourceFilter(extractMessageText(m), cfg) }));
	let terminalPrefillIdx = -1;
	for (let i = list.length - 1; i >= 0; i -= 1) {
		const r = String(list[i]?.role || '').toLowerCase();
		if (r === 'assistant' || r === 'model') {
			if (!hasChatProvenance(list[i]) && typeof list[i]?.content === 'string' && list[i].content.trim()) {
				terminalPrefillIdx = i;
			}
			break;
		}
		if (r === 'user') break;
	}
	let latestProvUser = null;
	let latestWrapper = null;
	let fallbackUserIdx = -1;
	let fallbackSyntheticUserIdx = -1;
	const scanLimit = terminalPrefillIdx >= 0 ? terminalPrefillIdx - 1 : list.length - 1;
	for (let i = scanLimit; i >= 0; i -= 1) {
		const m = list[i];
		const r = String(m?.role || '').toLowerCase();
		const raw = typeof m?.content === 'string' ? m.content : '';
		if (!latestWrapper && raw) {
			const w = extractWrappedCurrentInput(raw);
			if (w) latestWrapper = { idx: i, text: applySourceFilter(w, cfg) };
		}
		if (r === 'user') {
			if (!isSyntheticUserMeta(raw)) {
				if (fallbackUserIdx < 0) fallbackUserIdx = i;
			} else if (fallbackSyntheticUserIdx < 0) {
				fallbackSyntheticUserIdx = i;
			}
			if (!latestProvUser && hasChatProvenance(m)) {
				latestProvUser = { idx: i, text: applySourceFilter(raw, cfg) };
			}
		}
	}
	if (fallbackUserIdx < 0) fallbackUserIdx = fallbackSyntheticUserIdx;
	const anyProvenance = list.some(hasChatProvenance);
	const lastChatUser = [...cleanList].reverse().find(x => x.role === 'user')?.text || '';
	let currentInput = lastChatUser;
	let sourceKind = 'chat_first';
	if (latestWrapper?.text && (!latestProvUser || latestWrapper.idx >= latestProvUser.idx)) {
		currentInput = latestWrapper.text;
		sourceKind = 'explicit_wrapper';
	} else if (latestProvUser?.text && latestProvUser.text !== lastChatUser) {
		currentInput = latestProvUser.text;
		sourceKind = 'request_delta';
	} else if (!anyProvenance && fallbackUserIdx >= 0) {
		const rawFb = typeof list[fallbackUserIdx]?.content === 'string' ? list[fallbackUserIdx].content : '';
		const fbText = applySourceFilter(rawFb, cfg);
		if (fbText) { currentInput = fbText; sourceKind = fbText === lastChatUser ? 'chat_first' : 'legacy_user'; }
	}
	const ctxTurns = clampInt(cfg.contextTurns, 1, 12, 4);
	const chatTail = cleanList.slice(-(ctxTurns * 2)).map(x => x.text).filter(Boolean);
	if (currentInput && chatTail[chatTail.length - 1] !== currentInput) chatTail.push(currentInput);
	const contextQuery = chatTail.join('\n').slice(-4000);
	const targetUserMsgIdx = latestProvUser ? latestProvUser.idx : fallbackUserIdx;
	const hasLeaveOocMarker = list.some(m => typeof m?.content === 'string' && /\[LIBRARIAN_OOC_MODE:ACTIVE\]/i.test(m.content));
	return { currentInput, contextQuery, targetUserMsgIdx, sourceKind, isOoc: isOocMessage(currentInput) || hasLeaveOocMarker };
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
	return messages.filter(m => {
		const memo = typeof m?.memo === 'string' ? m.memo.trim() : '';
		return !(memo && cutRemoved.has(memo) && !cutBlocked?.has(memo));
	});
};
const unembedded = (items, vecMap, prof) => items.filter(x => !x.muted && vecMap.get(x.id)?.profileKey !== prof);
const rankMap = m => new Map([...m.entries()].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i + 1]));
// Reciprocal-rank fusion scaled to 0..1 (rank 1 in both lists = 1) so time-decay/axis/favorite bonuses stay tie-breakers.
const rrfScore = (semRank, lexRank = 0) => (1 / (60 + semRank) + (lexRank ? 1 / (60 + lexRank) : 0)) * 30.5;
const buildRecallContext = async (store, messages, cfgOverride = null, resolvedQuery = null, cutInfo = null, selectionTrace = null) => {
	const cfg = cfgOverride || await getEffectiveCfg(store.chatKey);
	const startedAt = Date.now();
	const active = getActiveRecords(store);
	if (!active.length) {
		return {
			block: '',
			stats: { mode: 'empty', latencyMs: 0, totalChars: 0, budgetChars: cfg.totalBudgetChars, activeTurns: 0, axisCount: 0, rawCount: 0, scoresById: {} }
		};
	}
	const totalBudget = clampInt(cfg.totalBudgetChars, 800, 20000, 4500);
	const maxPerAxis = clampInt(cfg.maxItemsPerAxis, 1, 12, 3);
	const excludeRecent = clampInt(cfg.excludeRecentTurns, 0, 20, 4);
	const maxExcerptChars = clampInt(cfg.maxExcerptChars, 240, 3000, 900);
	const nonSystem = messages.filter(m => m && m.role !== 'system');
	const visibleNonSystem = filterCutMessages(nonSystem, cutInfo);
	const visibleChatIds = new Set();
	for (const m of visibleNonSystem) {
		for (const k of ['memo', 'chatId', 'chat_id', 'messageId', 'message_id']) {
			if (typeof m?.[k] === 'string' && m[k].trim()) visibleChatIds.add(m[k].trim());
		}
	}
	const cleanVisibleMsgText = m => {
		const raw = typeof m?.content === 'string' ? m.content : extractMessageText(m);
		return stripPlaceholders(stripLegacyHayakuPackets(stripPacketComments(raw)))
			.replace(/<statusdata\b[^>]*>[\s\S]*?<\/statusdata>/gi, '')
			.replace(/<img\b[^>]*>/gi, '')
			.trim();
	};
	const conversationalVisible = visibleNonSystem.filter(m => !(String(m?.role || '').toLowerCase() === 'user' && isSyntheticUserMeta(m?.content)));
	const querySource = conversationalVisible.length ? conversationalVisible : (visibleNonSystem.length ? visibleNonSystem : nonSystem);
	const queryText = resolvedQuery?.contextQuery || querySource.slice(-(clampInt(cfg.contextTurns, 1, 12, 4) * 2 + 1))
		.map(cleanVisibleMsgText).filter(Boolean).join('\n').slice(-4000);
	const visibleWindowText = (conversationalVisible.length ? conversationalVisible : visibleNonSystem).map(cleanVisibleMsgText).filter(Boolean).join('\n');
	const excludedLiveIds = new Set(excludeRecent > 0 ? store.manifest.activeChain.slice(-excludeRecent) : []);
	const candidates = active.filter(r => !r.muted && (r.origin === 'inherited' || !excludedLiveIds.has(r.id)));
	const isRecVisibleInRequest = rec => {
		if (!rec || rec.origin !== 'live' || rec.favorite) return false;
		if (Array.isArray(rec.msgChatIds) && rec.msgChatIds.some(id => visibleChatIds.has(id))) return true;
		const plainBody = `${rec.cleanU || ''}\n${rec.cleanA || ''}`.trim();
		if (plainBody && textOverlapRatio(plainBody, visibleWindowText) >= 0.75) return true;
		if (rec.cleanA && rec.cleanA.length >= 40 && textOverlapRatio(rec.cleanA, visibleWindowText) >= 0.78) return true;
		return false;
	};
	const recallCandidates = candidates.filter(r => !isRecVisibleInRequest(r));
	const activeEps = getActiveEpisodes(store).filter(e => !e.muted);
	let queryVec = null;
	const curProfile = embeddingProfileKey(cfg);
	if (cfg.embeddingEnabled && curProfile && queryText.trim()) {
		// Runs inside beforeRequest (25s cap): bound each embedding call; runAutoCatchup does the full backfill.
		const recallEmbMs = Math.min(clampInt(cfg.embeddingTimeoutMs, 500, 60000, 3000), RECALL_EMB_TIMEOUT_MS);
		const missingVecRecs = unembedded(candidates, store.vectorsById, curProfile).slice(0, 16);
		if (missingVecRecs.length) {
			await embedAndStoreRecords(store, missingVecRecs, cfg, recallEmbMs);
			await saveChatStore(store);
		}
		const missingVecEps = unembedded(activeEps, store.episodeVectorsById, curProfile).slice(0, 8);
		if (missingVecEps.length) {
			await embedAndStoreEpisodes(store, missingVecEps, cfg, recallEmbMs);
			await saveChatStore(store);
		}
		try { queryVec = await embedText(queryText, recallEmbMs, cfg); } catch (_) { queryVec = null; }
	}
	const scoreSimMap = (items, vecMap) => {
		const out = new Map();
		if (!queryVec || !curProfile) return out;
		for (const it of items) {
			const vEntry = vecMap.get(it.id);
			if (vEntry?.profileKey !== curProfile) continue;
			const dv = decodeCachedVector(store.chatKey, it.id, vEntry);
			if (dv && dv.length === queryVec.length) {
				const sim = cosineSimilarity(queryVec, dv);
				if (sim > 0.15) out.set(it.id, sim);
			}
		}
		return out;
	};
	const turnSemanticSim = scoreSimMap(candidates, store.vectorsById);
	const epSemanticSim = scoreSimMap(activeEps, store.episodeVectorsById);
	let headBlock = '', activeLoc = '';
	const headBudget = Math.floor(totalBudget * (activeEps.length ? 0.18 : 0.22));
	for (let i = active.length - 1; i >= 0; i -= 1) {
		const r = active[i], p = r.packet;
		if (!r.muted && hasValidPacket(p)) {
			activeLoc = p.loc || '';
			const timeDisp = r.computedTime?.display || p.time || '-';
			const parts = [];
			if (p.loc || timeDisp !== '-' || p.cast?.length) parts.push(`LOC: ${p.loc || '-'} | TIME: ${timeDisp} | CAST: ${(p.cast || []).join(', ') || '-'}`);
			if (p.s) parts.push(`LATEST: ${p.s}`);
			if (parts.length) {
				headBlock = `[ACTIVE SCENE]\n${parts.join('\n')}`.slice(0, headBudget);
				if (selectionTrace) selectionTrace.scene = { loc: p.loc || '', time: timeDisp !== '-' ? timeDisp : '', cast: Array.isArray(p.cast) ? [...p.cast] : [], latest: p.s || '', text: headBlock };
				break;
			}
		}
	}
	let arcBlock = '', arcCount = 0;
	if (activeEps.length) {
		const arcBudget = Math.floor(totalBudget * 0.24);
		const epDocs = activeEps.map((ep, pos) => ({ id: ep.id, ep, pos, text: buildEpisodeEmbeddingInput(ep) }));
		const epBm25 = bm25ScoreDocs(epDocs, queryText);
		const epBmRank = rankMap(epBm25), epSemRank = rankMap(epSemanticSim);
		const totalEp = Math.max(1, epDocs.length);
		const scoredEps = epDocs.map(d => {
			const bS = epBm25.get(d.id) || 0, sS = epSemanticSim.get(d.id) || 0;
			let score = (queryVec && sS > 0) ? rrfScore(epSemRank.get(d.id) || 999, bS > 0 ? (epBmRank.get(d.id) || 999) : 0) : bS;
			score += 0.08 / Math.sqrt(1 + Math.max(0, totalEp - 1 - d.pos) / 10);
			if (d.ep.favorite) score += 0.5;
			return { ...d, score };
		});
		const maxRecall = clampInt(cfg.resumMaxRecall, 1, 6, 2);
		const picked = new Map();
		for (const d of scoredEps) if (d.ep.favorite) picked.set(d.id, d.ep);
		const latestEp = activeEps[activeEps.length - 1];
		if (latestEp) picked.set(latestEp.id, latestEp);
		for (const d of [...scoredEps].sort((a, b) => b.score - a.score || b.pos - a.pos)) {
			if (picked.size >= maxRecall + [...picked.values()].filter(x => x.favorite).length) break;
			if (!picked.has(d.id)) picked.set(d.id, d.ep);
		}
		const orderedPicked = [...picked.values()].sort((a, b) => (a.origin === 'inherited' ? 0 : 1) - (b.origin === 'inherited' ? 0 : 1) || (a.startTurnIdx - b.startTurnIdx) || (a.seq - b.seq));
		const arcLines = [];
		let arcUsed = 0;
		for (const ep of orderedPicked) {
			const p = ep.packet || emptyPacket('llm');
			const hdr = `[${ep.favorite ? '★ ' : ''}${ep.origin === 'inherited' ? 'Past-' : ''}EP${ep.seq} · T${ep.startTurnIdx + 1}~T${ep.endTurnIdx + 1}${ep.timeRange ? ` · ${ep.timeRange}` : ''}]`;
			const epBody = [hdr, p.s || ''];
			for (const ax of AXES) {
				for (const it of (p.axes?.[ax] || []).slice(0, 2)) epBody.push(`- ${ax}: ${formatAxisItem(it)}`);
			}
			if (p.resolved?.length) epBody.push(`- RESOLVED: ${p.resolved.join(', ')}`);
			const chunk = epBody.filter(Boolean).join('\n');
			if (arcUsed + chunk.length + 14 > arcBudget) {
				const shortChunk = `${hdr}\n${p.s || ''}`.slice(0, Math.max(0, arcBudget - arcUsed - 14));
				if (shortChunk.length > hdr.length + 8) {
					arcLines.push(shortChunk); arcCount += 1;
					if (selectionTrace) selectionTrace.arcs.push({ id: ep.id, title: hdr, summary: p.s || '', timeRange: ep.timeRange || '', pinned: Boolean(ep.favorite) });
				}
				break;
			}
			arcLines.push(chunk);
			arcUsed += chunk.length + 2;
			arcCount += 1;
			if (selectionTrace) selectionTrace.arcs.push({ id: ep.id, title: hdr, summary: p.s || '', timeRange: ep.timeRange || '', pinned: Boolean(ep.favorite) });
		}
		if (arcLines.length) arcBlock = `[STORY ARCS]\n${arcLines.join('\n\n')}`;
	}
	const latestSt = store.manifest.storyClock?.st || null;
	const totalCand = Math.max(1, recallCandidates.length);
	const timeDecayOf = (rec, pos) => {
		const orderScore = 1 / Math.sqrt(1 + Math.max(0, totalCand - 1 - pos) / 120);
		const rSt = rec.computedTime?.st;
		if (latestSt && rSt && latestSt.ax === rSt.ax) {
			const gapMin = rSt.e < latestSt.s ? latestSt.s - rSt.e : (rSt.s > latestSt.e ? rSt.s - latestSt.e : 0);
			const storyScore = 1 / Math.sqrt(1 + gapMin / DAY_MIN / 15);
			const conf = rec.computedTime?.inherited ? 0.15 : timeConfidence(rSt);
			return conf * storyScore + (1 - conf) * orderScore;
		}
		return orderScore;
	};
	const activePosById = new Map(active.map((r, i) => [r.id, i]));
	const latestTurnIdx = active.reduce((mx, r) => (r.origin === 'live' && r.turnIdx > mx ? r.turnIdx : mx), 0);
	const latestActivePosByKey = { E: new Map(), W: new Map(), P: new Map() };
	const resolvedEntries = [];
	for (let aPos = 0; aPos < active.length; aPos += 1) {
		const r = active[aPos], p = r.packet;
		if (r.muted || !hasValidPacket(p)) continue;
		for (const ax of ['E', 'W', 'P']) {
			for (const it of (p.axes?.[ax] || [])) {
				const nk = normalizeKey(it.key);
				if (nk) latestActivePosByKey[ax].set(nk, aPos);
			}
		}
		for (const res of (p.resolved || [])) {
			const norm = normalizeKey(res);
			if (norm) resolvedEntries.push({ turnIdx: r.turnIdx, origin: r.origin, text: res, norm });
		}
	}
	for (const ep of activeEps) {
		for (const res of (ep.packet?.resolved || [])) {
			const norm = normalizeKey(res);
			if (norm) resolvedEntries.push({ turnIdx: ep.endTurnIdx, origin: ep.origin, text: res, norm });
		}
	}
	const isPendingResolved = (rec, it) => {
		const nk = normalizeKey(it.key), nt = normalizeKey(it.text);
		return resolvedEntries.some(r => {
			const notEarlier = (r.origin === 'live' && rec.origin === 'inherited') || (r.origin === rec.origin && r.turnIdx >= rec.turnIdx);
			if (!notEarlier) return false;
			return r.norm === nk || (r.norm.length >= 4 && nt.includes(r.norm)) || (nk.length >= 4 && r.norm.includes(nk)) || textOverlapRatio(r.text, it.text) >= 0.45;
		});
	};
	const axisDocs = [];
	for (let pos = 0; pos < recallCandidates.length; pos += 1) {
		const rec = recallCandidates[pos], p = rec.packet;
		if (!hasValidPacket(p)) continue;
		const aPos = activePosById.get(rec.id) ?? -1;
		for (const axis of AXES) {
			const items = p.axes?.[axis] || [];
			for (let j = 0; j < items.length; j += 1) {
				const it = items[j];
				const nk = normalizeKey(it.key);
				if (!rec.favorite) {
					if ((axis === 'E' || axis === 'W' || axis === 'P') && nk && latestActivePosByKey[axis].get(nk) > aPos) continue;
					if (axis === 'P' && (isPendingResolved(rec, it) || isStaleTransientPending(rec, it, latestTurnIdx, latestSt, activeLoc))) continue;
				}
				const itemLine = formatAxisItem(it);
				axisDocs.push({
					id: `${rec.id}::${axis}::${j}`, recordId: rec.id, rec, turnIdx: rec.turnIdx, orderPos: pos,
					favorite: Boolean(rec.favorite), axis, key: it.key, normKey: nk,
					text: `${axis}: ${itemLine}`, rawLine: itemLine
				});
			}
		}
	}
	const axisBm25 = bm25ScoreDocs(axisDocs, queryText);
	const bm25Rank = rankMap(axisBm25), semRank = rankMap(turnSemanticSim);
	const axisHitTurnIds = new Set();
	const selectedByAxis = { E: [], W: [], N: [], P: [] };
	const axisBudget = Math.floor((totalBudget - headBlock.length - arcBlock.length) * (activeEps.length ? 0.45 : 0.48));
	let axisUsedChars = 0;
	const scoredAxis = axisDocs.map(doc => {
		const bScore = axisBm25.get(doc.id) || 0, sSim = turnSemanticSim.get(doc.recordId) || 0;
		let score = (queryVec && sSim > 0)
			? rrfScore(semRank.get(doc.recordId) || 9999, bScore > 0 ? (bm25Rank.get(doc.id) || 9999) : 0)
			: bScore;
		if (score > 0 || doc.favorite) {
			score += 0.08 * timeDecayOf(doc.rec, doc.orderPos);
			if (doc.axis === 'P') score += 0.12;
			if (doc.favorite) score += 0.25;
		}
		return { ...doc, score };
	});
	for (const axis of AXES) {
		let pool = scoredAxis.filter(d => d.axis === axis && d.score > 0);
		if (axis === 'E' || axis === 'W') {
			const latestMap = new Map();
			for (const item of pool) {
				const prev = latestMap.get(item.normKey);
				if (!prev || item.orderPos > prev.orderPos) latestMap.set(item.normKey, item);
			}
			pool = [...latestMap.values()];
		}
		pool.sort((a, b) => b.score - a.score || b.orderPos - a.orderPos);
		for (const item of pool.slice(0, maxPerAxis)) {
			const line = `- [T${item.turnIdx + 1}] ${item.rawLine}`;
			if (axisUsedChars + line.length + 12 > axisBudget) break;
			selectedByAxis[axis].push(line);
			axisUsedChars += line.length + 1;
			axisHitTurnIds.add(item.recordId);
			if (selectionTrace) selectionTrace.axis.push({
				id: item.id,
				axis,
				key: item.key || '',
				text: item.rawLine,
				turn: item.turnIdx + 1,
				score: item.score,
				pinned: Boolean(item.favorite),
				msgChatIds: Array.isArray(item.rec?.msgChatIds) ? item.rec.msgChatIds.map(String) : []
			});
		}
	}
	const axisLines = [];
	for (const axis of AXES) if (selectedByAxis[axis].length) { axisLines.push(`[${axis}]`); axisLines.push(...selectedByAxis[axis]); }
	const axisBlock = axisLines.length ? `[AXIS SUMMARY]\n${axisLines.join('\n')}` : '';
	const rawDocs = recallCandidates.map((rec, pos) => ({ id: rec.id, rec, pos, text: `${rec.cleanU}\n${rec.cleanA}`.trim() })).filter(d => d.text.length > 0);
	const rawBm25 = bm25ScoreDocs(rawDocs, queryText);
	const scoresById = {}, pinnedRaw = [], scoredRaw = [];
	for (const d of rawDocs) {
		const sem = turnSemanticSim.get(d.id) || 0, lex = rawBm25.get(d.id) || 0;
		const linkBoost = axisHitTurnIds.has(d.id) ? 0.12 : 0;
		const base = (queryVec && sem > 0) ? sem + linkBoost : (lex > 0 ? lex + linkBoost * 2 : 0);
		const finalScore = (base > 0 ? base + 0.08 * timeDecayOf(d.rec, d.pos) : 0) + (d.rec.favorite ? 1 : 0);
		scoresById[d.id] = { score: Number(finalScore.toFixed(3)), selected: false, pinned: Boolean(d.rec.favorite) };
		if (d.rec.favorite) pinnedRaw.push({ ...d, score: finalScore });
		else if (finalScore > 0) scoredRaw.push({ ...d, score: finalScore });
	}
	scoredRaw.sort((a, b) => b.score - a.score || b.pos - a.pos);
	const remainingBudget = totalBudget - headBlock.length - arcBlock.length - axisBlock.length - 48;
	const rawExcerpts = [];
	let rawUsed = 0;
	const axisRefText = axisLines.join('\n');
	for (const hit of [...pinnedRaw, ...scoredRaw]) {
		if (remainingBudget - rawUsed < 240) break;
		const body = `${hit.rec.cleanU ? 'U: ' + hit.rec.cleanU : ''}\n${hit.rec.cleanA ? 'A: ' + hit.rec.cleanA : ''}`.trim();
		if (!hit.rec.favorite && axisRefText && body.length < 300 && textOverlapRatio(body, axisRefText) >= 0.8) continue;
		const cap = Math.min(maxExcerptChars, remainingBudget - rawUsed - 24);
		const excerpt = body.length > cap ? `${body.slice(0, Math.max(120, cap - 3))}...` : body;
		const tTag = hit.rec.computedTime?.display ? ` · ${hit.rec.computedTime.display}` : '';
		const labelPrefix = `${hit.rec.favorite ? '★ ' : ''}${hit.rec.origin === 'inherited' ? 'Past' : `T${hit.rec.turnIdx + 1}`}${tTag}`;
		const formatted = `[${labelPrefix}]\n${excerpt}`;
		if (rawUsed + formatted.length > remainingBudget) continue;
		rawExcerpts.push(formatted);
		rawUsed += formatted.length + 2;
		scoresById[hit.id].selected = true;
		if (selectionTrace) selectionTrace.raw.push({
			id: hit.id,
			text: excerpt,
			turn: hit.rec.origin === 'inherited' ? 0 : (hit.rec.turnIdx + 1),
			timeDisplay: hit.rec.computedTime?.display || '',
			score: hit.score,
			pinned: Boolean(hit.rec.favorite),
			msgChatIds: Array.isArray(hit.rec.msgChatIds) ? hit.rec.msgChatIds.map(String) : []
		});
	}
	const rawBlock = rawExcerpts.length ? `[PAST EPISODES]\n${rawExcerpts.join('\n\n')}` : '';
	const sections = [headBlock, arcBlock, axisBlock, rawBlock].filter(Boolean);
	const block = sections.length ? `<ARAYA_MEMORY>\n${sections.join('\n\n')}\n</ARAYA_MEMORY>` : '';
	return {
		block,
		stats: {
			mode: (turnSemanticSim.size > 0 || epSemanticSim.size > 0) ? 'semantic_hybrid' : 'bm25_lexical',
			latencyMs: Date.now() - startedAt, totalChars: block.length, budgetChars: totalBudget,
			activeTurns: active.length, episodeCount: arcCount, axisCount: Object.values(selectedByAxis).reduce((s, arr) => s + arr.length, 0),
			rawCount: rawExcerpts.length, block, scoresById,
			inputSource: resolvedQuery?.sourceKind || 'fallback'
		}
	};
};
const cancelCurrentJob = () => { if (state.activeJob?.running) state.activeJob.cancelRequested = true; };
const writeInlinePacketToCommittedChat = async (scope, store, rec, pkt) => {
	const api = getApi();
	if (state.unloaded || Date.now() < modelReqActiveUntil || !rec || !hasValidPacket(pkt) || typeof api?.getChatFromIndex !== 'function' || typeof api?.setChatToIndex !== 'function' || !Number.isInteger(scope?.charIdx) || !Number.isInteger(scope?.chatIdx)) return false;
	try {
		const freshChat = await api.getChatFromIndex(scope.charIdx, scope.chatIdx);
		if (!freshChat || !Array.isArray(freshChat.message) || (scope.chat?.id && freshChat.id !== scope.chat.id)) return false;
		const idSet = new Set(Array.isArray(rec.msgChatIds) ? rec.msgChatIds : []);
		const targetMsg = [...freshChat.message].reverse().find((m, ri) => {
			const i = freshChat.message.length - 1 - ri;
			return extractMessageRole(m) === 'assistant' && idSet.has(m?.chatId ? String(m.chatId) : `__idx_${i}`);
		});
		if (!targetMsg) return false;
		const liveStripped = stripPacketComments(extractMessageText(targetMsg)), recStripped = stripPacketComments(rec.rawA);
		if (liveStripped !== recStripped && !(liveStripped && recStripped && recStripped.endsWith(liveStripped))) return false;
		const updated = `${liveStripped}${liveStripped ? '\n' : ''}${formatInlinePacketComment(pkt)}`;
		if (typeof targetMsg.data === 'string') targetMsg.data = updated; else targetMsg.content = updated;
		await api.setChatToIndex(scope.charIdx, scope.chatIdx, freshChat);
		if (liveStripped === recStripped) { rec.rawA = updated; markRecordDirty(store, rec.id, false); }
		return true;
	} catch (_) { return false; }
};
const analyzeTurnWithLlm = async (scope, store, rec, prevRec, cfg) => {
	let anchor = '';
	if (prevRec && hasValidPacket(prevRec.packet)) {
		const p = prevRec.packet;
		anchor = `LOC: ${p.loc || '-'} | TIME: ${prevRec.computedTime?.display || p.time || '-'} | CAST: ${(p.cast || []).join(', ')}\nS: ${p.s || ''}`;
	}
	const prepped = await prepareMessagesWithCbsRegex(scope, store, cfg, [
		{ index: -1, role: 'user', text: rec.rawU },
		{ index: -1, role: 'assistant', text: rec.rawA }
	]);
	rec.cleanU = prepped[0].clean;
	rec.cleanA = prepped[1].clean;
	const outText = await callHostLLM(buildLlmPacketMessages(rec, anchor, cfg), { cfg });
	const parsed = parseFlatPacket(outText, { source: 'llm', allowBare: true });
	if (!hasValidPacket(parsed)) throw new Error('패킷 파싱 실패');
	rec.packet = parsed; rec.updatedAt = Date.now();
	markRecordDirty(store, rec.id, false);
	if (cfg.packetMode === 'inline') await writeInlinePacketToCommittedChat(scope, store, rec, parsed);
	store.manifest.storyClock = computeStoryTimeline(getActiveRecords(store), cfg.storyAnchorDate, store.manifest.storyClockSeed);
	return rec;
};
const uncoveredResumTurns = (store, cfg) => {
	const excl = clampInt(cfg.excludeRecentTurns, 0, 20, 4);
	const covered = new Set(getActiveEpisodes(store).flatMap(e => Array.isArray(e.turnIds) ? e.turnIds : []));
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
	const parsed = parseFlatPacket(await callHostLLM(buildEpisodeResumMessages(batch, prevEps, cfg), { cfg }), { source: 'llm', allowBare: true });
	if (!hasValidPacket(parsed)) throw new Error('에피소드 패킷 파싱 실패');
	const turnIds = batch.map(r => r.id);
	const timeRange = computeEpisodeTimeRange(batch);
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
const computeSyncStatusSnapshot = (store, cfg) => {
	const active = getActiveRecords(store), activeEps = getActiveEpisodes(store);
	const missingL0 = active.filter(r => r.origin === 'live' && !r.muted && (r.packet?.source === 'none' || r.packet?.partial)).length;
	const interval = clampInt(cfg.resumIntervalTurns, 4, 40, 16);
	const pendingResum = cfg.resumEnabled ? Math.floor(uncoveredResumTurns(store, cfg).length / interval) : 0;
	const curProfile = embeddingProfileKey(cfg);
	const missingVec = curProfile
		? unembedded(active, store.vectorsById, curProfile).length + unembedded(activeEps, store.episodeVectorsById, curProfile).length
		: 0;
	const bo = syncBackoff.get(store.chatKey);
	const snap = { missingL0, pendingResum, missingVec, pausedUntil: bo?.pausedUntil || 0, lastError: bo?.lastError || '' };
	state.syncStatus[store.chatKey] = snap;
	return snap;
};
const runMaintenanceJob = async (kind, options = {}) => {
	if (state.activeJob?.running) throw new Error('이미 실행 중인 작업이 있습니다.');
	const scope = await resolveCurrentChatScope(true);
	const cfg = await getEffectiveCfg(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	const active = getActiveRecords(store), curProfile = embeddingProfileKey(cfg);
	if (kind === 'sync_all') syncBackoff.delete(scope.chatKey);
	let targets = [], singleEp = null, resumBatches = 0;
	if (kind === 'cold_start') targets = active.filter(r => r.origin === 'live' && !r.muted && r.packet?.source === 'none');
	else if (kind === 'recover_missing' || kind === 'sync_all') targets = active.filter(r => r.origin === 'live' && !r.muted && (r.packet?.source === 'none' || r.packet?.partial === true));
	else if (kind === 'reanalyze') {
		if (options.targetId) {
			const single = active.find(r => r.id === options.targetId) || store.recordsById.get(options.targetId);
			targets = single ? [single] : [];
		} else targets = options.recentCount > 0 ? active.slice(-Number(options.recentCount)) : active.slice();
	} else if (kind === 'backfill_embeddings') {
		if (!curProfile) throw new Error('임베딩이 꺼져 있거나 설정되지 않았습니다.');
		targets = unembedded(active, store.vectorsById, curProfile);
	} else if (kind === 'resummarize') {
		if (options.episodeId) singleEp = store.episodesById.get(options.episodeId) || null;
		else resumBatches = Math.floor(uncoveredResumTurns(store, cfg).length / clampInt(cfg.resumIntervalTurns, 4, 40, 16));
	}
	const syncResum = cfg.resumEnabled ? Math.floor(uncoveredResumTurns(store, cfg).length / clampInt(cfg.resumIntervalTurns, 4, 40, 16)) : 0;
	const syncVec = (cfg.embeddingEnabled && curProfile)
		? unembedded(active, store.vectorsById, curProfile).length + unembedded(getActiveEpisodes(store), store.episodeVectorsById, curProfile).length
		: 0;
	const totalWork = kind === 'resummarize' ? (singleEp ? 1 : resumBatches)
		: (kind === 'sync_all' ? targets.length + syncResum + syncVec : targets.length);
	const job = { kind, running: true, cancelRequested: false, done: 0, total: Math.max(targets.length, totalWork), failed: 0, currentTurnIdx: -1, lastError: '' };
	state.activeJob = job;
	const emitProgress = () => {
		if (typeof options.onProgress === 'function') try { options.onProgress({ ...job }); } catch (_) {}
		uiJobTick();
	};
	emitProgress();
	const drainResumBatches = async allowInc => {
		while (!job.cancelRequested && !state.unloaded) {
			const batch = findNextResumBatch(store, cfg, allowInc);
			if (!batch) break;
			job.currentTurnIdx = batch[0].turnIdx; emitProgress();
			try {
				await generateEpisodeForTurns(store, batch, getActiveEpisodes(store), cfg, scope.label);
				job.done += 1;
			} catch (err) { job.failed += 1; job.lastError = String(err?.message || err); break; }
			emitProgress();
		}
	};
	const backfillBatches = async (items, step, fn) => {
		for (let i = 0; i < items.length; i += step) {
			if (job.cancelRequested || state.unloaded) break;
			job.currentTurnIdx = items[i]?.turnIdx ?? items[i]?.startTurnIdx ?? -1; emitProgress();
			const n = await fn(items.slice(i, i + step));
			if (kind === 'backfill_embeddings' || kind === 'sync_all') {
				job.done += n;
				if (job.done > job.total) job.total = job.done;
				if (kind === 'backfill_embeddings') job.failed += Math.min(step, items.length - i) - n;
			}
			await saveChatStore(store, scope.label); emitProgress();
		}
	};
	try {
		if (kind === 'backfill_embeddings') {
			await backfillBatches(targets, 16, b => embedAndStoreRecords(store, b, cfg));
		} else if (kind === 'resummarize') {
			if (singleEp) {
				try {
					const batch = (singleEp.turnIds || []).map(id => store.recordsById.get(id)).filter(Boolean);
					if (!batch.length) throw new Error('대상 턴이 없습니다.');
					await generateEpisodeForTurns(store, batch, getActiveEpisodes(store).filter(e => e.seq < singleEp.seq), cfg, scope.label, singleEp);
					job.done = 1;
				} catch (err) { job.failed = 1; job.lastError = String(err?.message || err); }
			} else await drainResumBatches(true);
		} else {
			for (const rec of targets) {
				if (job.cancelRequested || state.unloaded) break;
				job.currentTurnIdx = rec.turnIdx; emitProgress();
				try {
					const curActive = getActiveRecords(store), idx = curActive.indexOf(rec);
					await analyzeTurnWithLlm(scope, store, rec, idx > 0 ? curActive[idx - 1] : null, cfg);
					if (cfg.embeddingEnabled && kind !== 'sync_all') await embedAndStoreRecords(store, [rec], cfg);
					await saveChatStore(store, scope.label);
					job.done += 1;
				} catch (err) { job.failed += 1; job.lastError = String(err?.message || err); }
				emitProgress();
			}
			if (kind === 'sync_all' && cfg.resumEnabled) await drainResumBatches(false);
			if (kind === 'sync_all' && cfg.embeddingEnabled && curProfile) {
				await backfillBatches(unembedded(getActiveRecords(store), store.vectorsById, curProfile), 16, b => embedAndStoreRecords(store, b, cfg));
				await backfillBatches(unembedded(getActiveEpisodes(store), store.episodeVectorsById, curProfile), 8, b => embedAndStoreEpisodes(store, b, cfg));
			}
		}
		computeSyncStatusSnapshot(store, cfg);
	} finally { job.running = false; emitProgress(); }
	return { ...job };
};
const exportChatBackup = async (options = {}) => {
	const scope = await resolveCurrentChatScope(true);
	const cfg = await getEffectiveCfg(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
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
	const payload = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
	if (!payload || payload.schema !== 'araya.backup.v1' || !Array.isArray(payload.records)) {
		throw new Error('올바른 ARAYA JSON 백업 형식이 아닙니다.');
	}
	const scope = await resolveCurrentChatScope(true);
	const cfg = await getEffectiveCfg(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	const vectors = payload.vectors && typeof payload.vectors === 'object' ? payload.vectors : {};
	const epVectors = payload.episodeVectors && typeof payload.episodeVectors === 'object' ? payload.episodeVectors : {};
	if (mode === 'migrate' && payload.storyClockSeed) {
		store.manifest.storyClockSeed = payload.storyClockSeed;
		store.manifestDirty = true;
	}
	let imported = 0;
	for (const rawRec of payload.records) {
		if (!rawRec || !rawRec.id) continue;
		const rec = {
			...rawRec, favorite: Boolean(rawRec.favorite),
			muted: mode === 'migrate' ? false : Boolean(rawRec.muted),
			origin: mode === 'migrate' ? 'inherited' : (rawRec.origin || 'live'),
			cleanU: applySourceFilter(rawRec.rawU ?? rawRec.cleanU ?? '', cfg),
			cleanA: applySourceFilter(rawRec.rawA ?? rawRec.cleanA ?? '', cfg),
			updatedAt: Date.now()
		};
		store.recordsById.set(rec.id, rec);
		if (rec.origin === 'inherited' && !store.manifest.inheritedIds.includes(rec.id)) store.manifest.inheritedIds.push(rec.id);
		if (vectors[rawRec.id]?.q8) { store.vectorsById.set(rec.id, vectors[rawRec.id]); markRecordDirty(store, rec.id, true); }
		else markRecordDirty(store, rec.id, false);
		imported += 1;
	}
	if (Array.isArray(payload.episodes)) {
		let maxSeq = Number(store.manifest.nextEpisodeSeq) || 1;
		for (const rawEp of payload.episodes) {
			if (!rawEp || !rawEp.id) continue;
			const ep = { ...rawEp, favorite: Boolean(rawEp.favorite), muted: mode === 'migrate' ? false : Boolean(rawEp.muted), origin: mode === 'migrate' ? 'inherited' : (rawEp.origin || 'live'), updatedAt: Date.now() };
			store.episodesById.set(ep.id, ep); store.episodesDirty = true;
			if (Number(ep.seq) >= maxSeq) maxSeq = Number(ep.seq) + 1;
			if (epVectors[rawEp.id]?.q8) { store.episodeVectorsById.set(ep.id, epVectors[rawEp.id]); store.epVecDirty = true; }
		}
		store.manifest.nextEpisodeSeq = maxSeq; store.manifestDirty = true;
	}
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	computeSyncStatusSnapshot(store, cfg);
	return { imported, mode, chatKey: scope.chatKey };
};
const isModelRequest = requestType => {
	const r = String(requestType ?? '').trim().toLowerCase();
	return r === 'model' || r === 'main';
};
const recordIgnored = requestType => {
	const k = String(requestType ?? '').trim().toLowerCase() || 'empty';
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
	if (typeof content === 'string') return { content: cleanStr(content), removed };
	if (Array.isArray(content)) {
		let changed = false;
		const nextParts = [];
		for (const part of content) {
			if (typeof part === 'string') {
				const c = cleanStr(part);
				if (c !== part) changed = true;
				if (c) nextParts.push(c);
			} else if (part && typeof part === 'object') {
				let nextPart = part;
				for (const key of ['text', 'content']) {
					if (typeof part[key] === 'string') {
						const c = cleanStr(part[key]);
						if (c !== part[key]) { if (nextPart === part) nextPart = { ...part }; nextPart[key] = c; changed = true; }
					}
				}
				if ((nextPart.type === 'text' || typeof nextPart.text === 'string') && !nextPart.text && !nextPart.content && Object.keys(nextPart).length <= 2) {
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
		const isEmptyStr = typeof res.content === 'string' && !res.content.trim();
		const isEmptyArr = Array.isArray(res.content) && res.content.length === 0;
		if (m.role === 'system' && res.removed > 0 && (isEmptyStr || isEmptyArr)) continue;
		out.push(res.content === m.content ? m : { ...m, content: res.content });
	}
	return { messages: out, strippedCount };
};
const injectIntoMessages = (messages, memoryBlock, packetGuide, cfg = state.cfg, targetUserIdx = -1, cutInfo = null) => {
	const cutRemoved = cutInfo?.removedSet;
	const filteredMsgs = filterCutMessages(messages, cutInfo);
	const sanitized = sanitizeOutgoingMessages(filteredMsgs, {
		stripArtifacts: cfg.cleanContextPackets !== false,
		stripLegacyHayaku: cfg.cleanLegacyHayakuPackets === true,
		stripPlaceholder: false
	});
	const cleanMsgs = sanitized.messages;
	const hasPh = cleanMsgs.some(m => typeof m?.content === 'string' && m.content.includes(PH_MEMORY));
	let replacedPh = false;
	const out = cleanMsgs.map(m => {
		if (!m || typeof m.content !== 'string' || !hasPh || !m.content.includes(PH_MEMORY)) return m;
		let c = m.content;
		if (!replacedPh && memoryBlock) {
			const idx = c.indexOf(PH_MEMORY);
			c = c.slice(0, idx) + memoryBlock + c.slice(idx + PH_MEMORY.length);
			replacedPh = true;
		}
		c = stripPlaceholders(c);
		return c === m.content ? m : { ...m, content: c };
	});
	const insertBeforeTargetUser = content => {
		if (!content) return;
		let idx = -1;
		if (targetUserIdx >= 0 && !(cutRemoved?.size > 0) && out[targetUserIdx]?.role === 'user') idx = targetUserIdx;
		else {
			for (let i = out.length - 1; i >= 0; i -= 1) if (out[i]?.role === 'user' && hasChatProvenance(out[i])) { idx = i; break; }
			if (idx < 0) for (let i = out.length - 1; i >= 0; i -= 1) if (out[i]?.role === 'user') { idx = i; break; }
		}
		const msg = { role: 'system', content };
		if (idx >= 0) out.splice(idx, 0, msg);
		else out.push(msg);
	};
	if (!hasPh && memoryBlock && packetGuide) insertBeforeTargetUser(`${memoryBlock}\n\n${packetGuide}`);
	else {
		if (!hasPh && memoryBlock) insertBeforeTargetUser(memoryBlock);
		if (packetGuide) insertBeforeTargetUser(packetGuide);
	}
	return { messages: out, strippedCount: sanitized.strippedCount };
};
const handleBeforeRequest = async (messages = [], requestType = '') => {
	if (state.unloaded) return messages;
	if (!isModelRequest(requestType) || state.inFlightSelfLlm || isHardAuxiliaryPrompt(messages)) {
		recordIgnored(requestType);
		return messages;
	}
	const list = Array.isArray(messages) ? messages : [];
	modelReqActiveUntil = Date.now() + 90000;
	try {
		return await withTimeout((async () => {
			const scope = await resolveCurrentChatScope(false);
			const cfg = await getEffectiveCfg(scope.chatKey);
			if (!cfg.enabled) return sanitizeOutgoingMessages(list).messages;
			state.stats.handledModelRequests += 1;
			const store = await loadChatStore(scope.chatKey);
			const effectiveChat = trimChatForInFlightReroll(scope.chat, list);
			const effectiveScope = effectiveChat === scope.chat ? scope : { ...scope, chat: effectiveChat };
			const { preppedChatMsgs } = await syncLiveChat(store, effectiveChat, effectiveScope.label, cfg, effectiveScope);
			const cutInfo = await evaluateContextCut(store, effectiveChat, list, cfg);
			const resolvedQuery = resolveUserInputAndContext(list, effectiveChat, preppedChatMsgs, cfg);
			const recall = await buildRecallContext(store, list, cfg, resolvedQuery, cutInfo);
			const guide = (!resolvedQuery.isOoc && cfg.packetMode === 'inline') ? buildInlinePacketGuide(cfg) : '';
			const injected = injectIntoMessages(list, recall.block, guide, cfg, resolvedQuery.targetUserMsgIdx, cutInfo);
			state.stats.lastRecall = {
				...recall.stats, strippedArtifacts: injected.strippedCount,
				cutIndex: cutInfo.cutIndex, omittedCount: cutInfo.omittedCount,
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
	if (autoSyncInFlight.has(scope.chatKey)) {
		if (preloadedScope || !pendingCatchup.has(scope.chatKey)) pendingCatchup.set(scope.chatKey, preloadedScope || true);
		return;
	}
	if (state.inFlightSelfLlm) return;
	autoSyncInFlight.add(scope.chatKey);
	try {
		const cfg = await getEffectiveCfg(scope.chatKey);
		if (!cfg.enabled) return;
		const store = await loadChatStore(scope.chatKey);
		await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
		const allowL0Llm = cfg.packetMode === 'llm' || (cfg.packetMode === 'inline' && cfg.autoSyncEnabled === true);
		const bo = syncBackoff.get(scope.chatKey) || { failStreak: 0, pausedUntil: 0, lastError: '' };
		let paused = bo.pausedUntil > Date.now();
		const tryStep = async fn => {
			try { await fn(); bo.failStreak = 0; bo.pausedUntil = 0; bo.lastError = ''; return true; }
			catch (err) { bo.failStreak += 1; bo.lastError = String(err?.message || err); if (bo.failStreak >= 2) { bo.pausedUntil = Date.now() + 180000; paused = true; } return false; }
		};
		if (allowL0Llm && !paused) {
			const activeLive = getActiveRecords(store).filter(r => r.origin === 'live'), latest = activeLive[activeLive.length - 1];
			const cap = cfg.autoSyncEnabled ? clampInt(cfg.autoSyncMaxTurns, 1, 10, 3) : 1, queue = [];
			if (latest && !latest.muted && (latest.packet?.source === 'none' || latest.packet?.partial)) queue.push(latest);
			if (cfg.autoSyncEnabled) for (const r of activeLive) { if (queue.length >= cap) break; if (r !== latest && !r.muted && (r.packet?.source === 'none' || r.packet?.partial)) queue.push(r); }
			for (const rec of queue) {
				if (paused || state.unloaded || state.activeJob?.running || !store.manifest.activeChain.includes(rec.id)) break;
				await tryStep(async () => { const cur = getActiveRecords(store), i = cur.indexOf(rec); await analyzeTurnWithLlm(scope, store, rec, i > 0 ? cur[i - 1] : null, cfg); await saveChatStore(store, scope.label); });
			}
		}
		if (cfg.autoSyncEnabled && cfg.resumEnabled && !paused && !state.unloaded && !state.activeJob?.running) {
			const batch = findNextResumBatch(store, cfg, !allowL0Llm);
			if (batch) await tryStep(() => generateEpisodeForTurns(store, batch, getActiveEpisodes(store), cfg, scope.label));
		}
		syncBackoff.set(scope.chatKey, bo);
		const curProfile = embeddingProfileKey(cfg);
		if (cfg.embeddingEnabled && curProfile && !state.unloaded && !state.activeJob?.running) {
			const activeRecs = getActiveRecords(store);
			const missL0 = unembedded(activeRecs, store.vectorsById, curProfile);
			let batchL0 = [];
			if (cfg.autoSyncEnabled) batchL0 = missL0.slice(-16);
			else {
				const activeLive = activeRecs.filter(r => r.origin === 'live');
				const latest = activeLive[activeLive.length - 1];
				if (latest && missL0.includes(latest)) batchL0 = [latest];
			}
			if (batchL0.length) await embedAndStoreRecords(store, batchL0, cfg);
			if (cfg.autoSyncEnabled) {
				const missL1 = unembedded(getActiveEpisodes(store), store.episodeVectorsById, curProfile).slice(0, 8);
				if (missL1.length) await embedAndStoreEpisodes(store, missL1, cfg);
			}
		}
		await saveChatStore(store, scope.label);
		computeSyncStatusSnapshot(store, cfg);
	} finally {
		autoSyncInFlight.delete(scope.chatKey);
		const queued = pendingCatchup.get(scope.chatKey);
		if (queued !== undefined) {
			pendingCatchup.delete(scope.chatKey);
			if (!state.unloaded) Promise.resolve().then(() => runAutoCatchup(queued === true ? null : queued)).catch(() => {});
		}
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
	if (state.unloaded || probeInFlight || now - lastIdxProbe < 250 || typeof api?.getCurrentChatIndex !== 'function') return;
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
const scrubPacketForDisplay = content => { probeChatSwitch(); return typeof content === 'string' ? stripPacketComments(content) : content; };
const CUT_COND = `{{or::{{equal::{{getvar::${CUT_VAR}}}::null}}::{{greater_equal::{{chat_index}}::{{getvar::${CUT_VAR}}}}}}}`;
const handleProcessScript = content => {
	const ov = (lastChatKey && state.chatOverrides.get(lastChatKey)) || {}, pc = k => (k in ov ? ov[k] : state.cfg[k]);
	if (state.unloaded || !pc('enabled') || typeof content !== 'string') return content;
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
const UI_CSS = '&{--bg:#0f1218;--sf:#171b24;--s2:#202633;--bd:#2b3242;--tx:#e8ebf1;--mu:#8e97a9;--ac:#4f7fff;--ok:#5ccf98;--okb:#173a2b;--wn:#f2b860;--wnb:#3b2d15;--dg:#ff7480;position:fixed;inset:0;z-index:99999;background:var(--bg);color:var(--tx);font:14px/1.5 system-ui,-apple-system,sans-serif;display:flex;flex-direction:column}' +
	'@media (prefers-color-scheme:light){&{--bg:#f4f5f8;--sf:#fff;--s2:#eceef3;--bd:#dce0e8;--tx:#1b1f27;--mu:#667085;--ac:#2f66f0;--ok:#16834f;--okb:#e2f4ea;--wn:#965800;--wnb:#fcefd9;--dg:#c8303e}}' +
	'*{box-sizing:border-box}.hd{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--sf);border-bottom:1px solid var(--bd)}.sp{flex:1}.ll-body{flex:1;overflow:auto;padding:14px 12px 40px;max-width:720px;width:100%;margin:0 auto}' +
	'button,input,select{font:inherit;font-size:13px;color:var(--tx);border:1px solid var(--bd);border-radius:8px;min-height:34px}' +
	'button{background:var(--sf);padding:6px 12px;cursor:pointer}button.pri{background:var(--ac);border-color:var(--ac);color:#fff}button.dg{color:var(--dg)}button.armed{background:var(--dg);border-color:var(--dg);color:#fff}button.ln{border:0;background:none;color:var(--ac);padding:0 2px;min-height:0}button.wide{width:100%;margin-top:10px}' +
	'.tb{display:flex;background:var(--s2);border-radius:9px;padding:2px;flex:none}.tb button{border:0;background:none;color:var(--mu);min-height:30px}.tb button.on{background:var(--sf);color:var(--tx);font-weight:600}' +
	'input,select{background:var(--bg);padding:6px 9px;min-width:0}' +
	'.cd,.ls,.sg{background:var(--sf);border:1px solid var(--bd);border-radius:12px}.cd,.sg{margin-bottom:12px}.cd{padding:12px 14px}.ls{overflow:hidden}.sg{display:block;padding:0 14px}' +
	'.tg{font-size:11px;padding:1px 7px;border-radius:6px;background:var(--s2);color:var(--mu);white-space:nowrap}' +
	'.st.ok,.tg.ok{background:var(--okb)}.st.wn,.tg.wn{background:var(--wnb)}.st.ok,.st.wn{border-color:transparent}.st.ok b,.tg.ok{color:var(--ok)}.st.wn b,.tg.wn{color:var(--wn)}' +
	'.pg{height:6px;border-radius:9px;background:var(--s2);margin:10px 0 6px;overflow:hidden}.pg i{display:block;height:100%;background:var(--ac)}' +
	'.row,.btns,.sr{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.row{margin-bottom:10px}.row.sb{justify-content:space-between;margin:0}#ll-search{flex:1}.mu{color:var(--mu);font-size:12px}' +
	'.it,.f,.sr{border-top:1px solid var(--bd)}.it:first-child,.sg>.f:first-child,h4+.f,summary+.f{border-top:0}.it.op{background:var(--s2)}' +
	'.ih{display:flex;gap:8px;align-items:center;padding:10px 14px;cursor:pointer}.ih .n,.ih .s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ih .n{flex:none;max-width:120px}.ih .s{flex:1;min-width:0}.it.op .s{white-space:normal;font-weight:600}.fv{color:var(--wn)}.id{padding:0 14px 12px}' +
	'.ax{display:grid;grid-template-columns:52px minmax(0,1fr);gap:4px 10px;font-size:13px;margin:4px 0 8px}.ax>span{color:var(--mu)}.btns{gap:6px;margin:8px 0}' +
	'pre{white-space:pre-wrap;word-break:break-word;font-size:12px;background:var(--bg);border:1px solid var(--bd);border-radius:8px;padding:10px;max-height:320px;overflow:auto;margin:6px 0}code{font-size:12px}' +
	'.sg>summary{padding:12px 0;font-weight:600;cursor:pointer;list-style:none;display:flex;justify-content:space-between}.sg>summary:after{content:"▾";color:var(--mu)}.sg[open]>summary:after{content:"▴"}summary::-webkit-details-marker{display:none}.sg[open]{padding-bottom:10px}' +
	'details:not(.sg)>summary{cursor:pointer;color:var(--mu);font-size:12px;padding:6px 0}h4{margin:16px 0 2px;font-size:12px;color:var(--mu)}' +
	'.f{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0}.f>div{min-width:0}.f input[type=number]{width:100px}.f.w{display:block}.f.w input{width:100%;margin-top:6px}' +
	'input.sw{appearance:none;-webkit-appearance:none;width:42px;height:24px;min-height:24px;padding:0;border:0;border-radius:99px;background:var(--bd);position:relative;flex:none;cursor:pointer}input.sw:before{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}input.sw:checked{background:var(--ac)}input.sw:checked:before{left:21px}' +
	'.sr{gap:6px;padding:8px 0}.sr input:not([type=checkbox]){flex:1;min-width:140px}' +
	'@media (max-width:600px){.ll-body{padding:10px 10px 40px}button,input:not(.sw),select{min-height:40px}.ar-chat{display:none}}' +
	'#araya-toast-root{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;z-index:100001;pointer-events:none}' +
	'.ato{pointer-events:auto;display:flex;gap:12px;align-items:center;padding:9px 14px;border-radius:10px;background:#232a38;color:#fff;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.35)}.ato.err{background:#80262f}.ato button{border:0;background:none;color:#9dbcff;padding:0;min-height:0;font-weight:600}';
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
	packetMode: ['s', '분석 방식', 'inline은 답변과 함께, llm은 별도 요청으로 분석해요', [['inline', '답변과 함께 (inline)'], ['llm', '별도 요청 (llm)']]],
	packetLang: ['s', '기억 언어', '', [['source', '원문 언어'], ['ko', '한국어'], ['en', 'English'], ['ja', '日本語'], ['zh', '中文']]],
	llmMode: ['s', '별도 요청 모델 (LLM mode)', '', ['otherAx', 'translate', 'memory', 'emotion', 'model', 'custom'].map(x => [x, x])],
	llmCustomMode: ['t', 'custom mode 이름'], llmStaticModel: ['t', 'staticModel'], llmAllowPlugins: ['b', 'allowPlugins'],
	llmTimeoutMs: ['n', 'LLM 대기 시간 (ms)', '', 5000, 300000], embeddingTimeoutMs: ['n', '임베딩 대기 시간 (ms)', '', 500, 60000],
	cleanContextPackets: ['b', '요청에서 분석 표식 정리'], storyAnchorDate: ['t', '이야기 기준일 (YYYY-MM-DD)'],
	cleanLegacyHayakuPackets: ['b', 'HAYAKU 패킷 컨텍스트 정리']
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
const emptySrRow = () => ({ custom: false, value: '', open: '', close: '', action: 'ignoredTags', control: null });
const saveScopedCfg = (chatKey, patch) => state.ui.scope === 'chat' ? saveChatCfg(chatKey, patch) : saveCfg(patch);
const ub = (act, lbl, cls = '', ex = '') => `<button${cls ? ` class="${cls}"` : ''} data-act="${act}"${ex}>${lbl}</button>`;
const utg = (t, c = '') => `<span class="tg${c ? ' ' + c : ''}">${escHtml(t)}</span>`;
const parseCfgInput = (k, el) => {
	const [t, , , a, b] = CFG_FIELDS[k];
	if (t === 'b') return Boolean(el.checked);
	if (t === 'n') return clampInt(el.value, a, b, DEFAULT_CFG[k]);
	return t === 's' ? el.value : String(el.value || '').trim();
};
const cfgFieldHtml = (k, c) => {
	const [t, lbl, hint = '', a] = CFG_FIELDS[k], v = c[k], id = `cfg-${k}`, h = hint ? `<div class="mu">${hint}</div>` : '';
	if (t === 'b') return `<label class="f"><div>${lbl}${h}</div><input type="checkbox" class="sw" id="${id}" data-cfg="${k}"${v ? ' checked' : ''}></label>`;
	if (t === 's') return `<label class="f"><div>${lbl}${h}</div><select id="${id}" data-cfg="${k}">${a.map(([x, l]) => `<option value="${x}"${x === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
	return `<label class="f${t === 'n' ? '' : ' w'}"><div>${lbl}${h}</div><input id="${id}" data-cfg="${k}" type="${t === 'n' ? 'number' : t === 'p' ? 'password' : 'text'}" value="${escHtml(v ?? '')}"${t === 'p' ? ' autocomplete="off"' : ''}></label>`;
};
const isMissingRec = r => !r.muted && (r.packet?.source === 'none' || Boolean(r.packet?.partial));
// Live turns/episodes are rebuilt from the chat, so "delete" would only regenerate them; they get mute instead.
const forgetBtn = (x, act, delAct) => x.origin === 'inherited'
	? ub(delAct, '삭제', 'dg', ` data-id="${escHtml(x.id)}"`)
	: ub(act, x.muted ? '다시 기억하기' : '기억에서 빼기', x.muted ? '' : 'dg', ` data-id="${escHtml(x.id)}"`);
const itemGrid = (pairs, p) => {
	const rows = pairs.filter(([, x]) => x).map(([k, x]) => `<span>${k}</span><div>${escHtml(x)}</div>`);
	for (const ax of AXES) for (const it of (p.axes?.[ax] || [])) rows.push(`<span>${AXIS_LABEL[ax]}</span><div><b>${escHtml(it.key)}</b> ${escHtml(it.text)}</div>`);
	return rows.length ? `<div class="ax">${rows.join('')}</div>` : '<div class="mu">분석된 내용이 없어요.</div>';
};
const recRowHtml = (r, v) => {
	const p = r.packet || emptyPacket('none'), op = state.ui.expandedId === r.id, id = escHtml(r.id), sc = v.scores[r.id];
	const t0 = r.computedTime?.display || p.time || '', t = t0 === '불명' ? '' : t0;
	const tags = r.muted ? utg('뺌') : (sc?.selected ? utg(`주입 ${Number(sc.score).toFixed(2)}`, 'ok') : '') + (p.source === 'none' ? utg('미기억', 'wn') : p.partial ? utg('일부만', 'wn') : '');
	const head = `<div class="ih" data-act="toggle" data-id="${id}"><span class="mu n">${r.origin === 'inherited' ? '이어받음' : `T${r.turnIdx + 1}`}${t ? ` · ${escHtml(t)}` : ''}</span><span class="s">${r.favorite ? '<span class="fv">★</span> ' : ''}${escHtml(p.s || r.cleanU.slice(0, 80) || '(요약 없음)')}</span>${tags}</div>`;
	if (!op) return `<div class="it">${head}</div>`;
	return `<div class="it op">${head}<div class="id">${itemGrid([['시각', t], ['장소', p.loc], ['등장', (p.cast || []).join(', ')]], p)}<details><summary>원문 보기</summary><pre>${escHtml(`U: ${r.cleanU}\n\nA: ${r.cleanA}`)}</pre></details><div class="btns">${ub('toggle-fav', r.favorite ? '★ 고정 해제' : '☆ 고정', '', ` data-id="${id}"`)}${ub('reanalyze-one', '다시 분석', '', ` data-id="${id}"`)}${forgetBtn(r, 'mute-one', 'del-one')}</div></div></div>`;
};
const epRowHtml = ep => {
	const p = ep.packet || emptyPacket('llm'), op = state.ui.expandedId === ep.id, id = escHtml(ep.id);
	const head = `<div class="ih" data-act="toggle" data-id="${id}"><span class="mu n">EP${ep.seq} · T${ep.startTurnIdx + 1}~${ep.endTurnIdx + 1}</span><span class="s">${ep.favorite ? '<span class="fv">★</span> ' : ''}${escHtml(p.s || '(요약 없음)')}</span>${ep.muted ? utg('뺌') : ''}${ep.origin === 'inherited' ? utg('이어받음') : ''}</div>`;
	if (!op) return `<div class="it">${head}</div>`;
	return `<div class="it op">${head}<div class="id">${itemGrid([['기간', ep.timeRange], ['장소', p.loc], ['등장', (p.cast || []).join(', ')], ['해결됨', (p.resolved || []).join(', ')]], p)}<div class="btns">${ub('toggle-ep-fav', ep.favorite ? '★ 고정 해제' : '☆ 고정', '', ` data-id="${id}"`)}${ub('resum-one', '다시 묶기', '', ` data-id="${id}"`)}${forgetBtn(ep, 'mute-ep', 'del-ep')}</div></div></div>`;
};
const listHtml = v => {
	const q = state.ui.searchQuery.trim().toLowerCase(), fm = state.ui.filterMode, fav = state.ui.favOnly, lim = state.ui.limit || 80;
	const has = s => !q || s.toLowerCase().includes(q);
	const items = fm === 'episodes'
		? [...v.eps].reverse().filter(ep => (!fav || ep.favorite) && has(`${ep.packet?.s || ''}\n${ep.packet?.loc || ''}\n${ep.timeRange || ''}`))
		: v.recs.filter(r => (!fav || r.favorite) && (fm !== 'missing' || isMissingRec(r)) && has(`${r.cleanU}\n${r.cleanA}\n${r.packet?.s || ''}\n${r.packet?.loc || ''}\n${r.computedTime?.display || ''}`))
			.sort((a, b) => (b.turnIdx - a.turnIdx) || ((b.updatedAt || 0) - (a.updatedAt || 0)));
	if (!items.length) return `<div class="cd mu">${q ? `‘${escHtml(state.ui.searchQuery.trim())}’와 맞는 기억이 없어요.` : fav ? '고정한 기억이 없어요. 기억을 눌러 펼친 뒤 고정할 수 있어요.' : fm === 'episodes' ? '아직 에피소드가 없어요. 턴이 쌓이면 자동으로 묶여요.' : fm === 'missing' ? '기억되지 않은 턴이 없어요.' : '아직 기억이 없어요. 대화를 이어가면 자동으로 쌓여요.'}</div>`;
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
const uiJobTick = () => {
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
	const doc = getDoc(), root = doc?.getElementById(UI_ROOT_ID), bodyEl = root?.querySelector('.ll-body');
	if (!bodyEl) return;
	const seq = ++uiSeq;
	if (state.ui.activeTab !== 'settings') state.ui.activeTab = 'viewer';
	const scope = await resolveCurrentChatScope(true);
	const effCfg = await getEffectiveCfg(scope.chatKey);
	const chatOv = await loadChatOverride(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, effCfg, scope);
	const activeRecords = getActiveRecords(store), activeEps = getActiveEpisodes(store);
	const snap = computeSyncStatusSnapshot(store, effCfg);
	const scores = state.stats.lastRecall?.chatKey === scope.chatKey ? (state.stats.lastRecall?.scoresById || {}) : {};
	const v = { cfg: effCfg, snap, recs: activeRecords, eps: activeEps, scores, clock: store.manifest.storyClock?.display || '' };
	let html = '';
	if (state.ui.activeTab === 'viewer') {
		const fm = state.ui.filterMode;
		html = `<div class="ar-st">${statusHtml(v)}</div><div class="row"><input id="ll-search" placeholder="기억 검색" value="${escHtml(state.ui.searchQuery)}"><div class="tb">${ub('filter', '턴', fm !== 'episodes' ? 'on' : '', ' data-val="active"')}${ub('filter', '에피소드', fm === 'episodes' ? 'on' : '', ' data-val="episodes"')}</div>${ub('fav-only', '★', state.ui.favOnly ? 'pri' : '', ' title="고정한 기억만 보기" aria-label="고정한 기억만 보기"')}</div>${fm === 'missing' ? `<div class="row">${utg('기억되지 않은 턴만 보는 중', 'wn')}${ub('filter', '모두 보기', 'ln', ' data-val="active"')}</div>` : ''}<div class="ar-list">${listHtml(v)}</div>`;
	} else {
		const isChatScope = state.ui.scope === 'chat', c = isChatScope ? effCfg : state.cfg, ovCount = Object.keys(chatOv).length;
		const fld = k => cfgFieldHtml(k, c), h4 = t => `<h4>${t}</h4>`, mu = t => `<div class="mu">${t}</div>`, btns = s => `<div class="btns">${s}</div>`;
		const sec = (k, title, inner) => `<details class="sg"${state.ui.secs[k] ? ' open' : ''}><summary data-act="sec" data-sec="${k}">${title}</summary>${inner}</details>`;
		const scopeHtml = isChatScope
			? `<div class="cd st wn"><b>이 채팅 전용 설정을 바꾸는 중이에요</b>${mu(ovCount ? `공통 설정과 다른 항목 ${ovCount}개` : '아직 공통 설정과 같아요')}${btns(`${ub('set-scope', '공통 설정으로', '', ' data-val="global"')}${ovCount ? ub('clear-chat-cfg', '이 채팅 설정 지우기', 'dg') : ''}`)}</div>`
			: `<div class="row mu"><span>모든 채팅 공통 설정 · 바꾸면 바로 저장돼요</span>${ub('set-scope', `이 채팅만 따로 설정${ovCount ? ` (${ovCount})` : ''}`, 'ln', ' data-val="chat"')}</div>`;
		const preset = `<div class="f"><div>기억 분량${mu('대화에 넣는 기억의 양이에요')}</div><div class="tb">${BUDGET_PRESETS.map(([l, bc, mx], i) => ub('preset', l, c.totalBudgetChars === bc && c.maxItemsPerAxis === mx ? 'on' : '', ` data-val="${i}"`)).join('')}</div></div>`;
		const vecMissing = snap.missingVec;
		const embed = c.embeddingEnabled ? `${['embeddingProvider', 'embeddingUrl', 'embeddingModel', 'embeddingKey', 'embeddingDims'].map(fld).join('')}${btns(`${ub('test-embed', '연결 테스트')}${ub('job', `벡터 채우기${vecMissing ? ` (${vecMissing})` : ''}`, '', ' data-kind="backfill_embeddings"')}`)}` : '';
		const basic = `<div class="sg">${fld('enabled')}${fld('autoSyncEnabled')}${preset}${fld('contextCutterEnabled')}${fld('embeddingEnabled')}${embed}</div>`;
		// 원문 읽기 규칙: RisuAI 정규식 + LIBRA 원문 분석 규칙
		const reg = await collectRegexEntries(scope, store, effCfg), offSet = new Set(store.manifest.regexOff || []);
		const grp = (title, src, list) => !list.length ? '' : `<details><summary>${escHtml(title)} · 켜짐 ${list.filter(e => !offSet.has(regexKey(src, e))).length}/${list.length}</summary>${list.map(e => `<label class="f"><div><b>${escHtml(e.comment || '(이름 없음)')}</b>${mu(`<code>${escHtml(e.in.slice(0, 60))}</code>`)}</div><input type="checkbox" class="sw" data-rx="${escHtml(regexKey(src, e))}"${!offSet.has(regexKey(src, e)) ? ' checked' : ''}></label>`).join('')}</details>`;
		const sw = (id, on, lbl) => `<label class="f"><div>${lbl}</div><input type="checkbox" class="sw" id="${id}"${on ? ' checked' : ''}></label>`;
		const scopeKey = isChatScope ? `chat:${scope.chatKey}` : 'global';
		if (!state.ui.srDraft || state.ui.srDraft.scopeKey !== scopeKey) {
			const effRules = resolveEffectiveSourceRules(c), rows = [];
			for (const act of ['ignoredTags', 'unwrapTags', 'sourceTags']) {
				for (const e of effRules[act]) rows.push(typeof e === 'object' ? { ...emptySrRow(), custom: true, open: e.open, close: e.close, action: act } : { ...emptySrRow(), value: e, action: act });
			}
			for (const ctrl of effRules.controls) {
				const cf = SOURCE_CONTROL_FORMS[ctrl];
				if (cf) rows.push({ ...emptySrRow(), custom: true, open: cf.open, close: cf.close, control: ctrl });
			}
			rows.push(emptySrRow());
			state.ui.srDraft = { scopeKey, rows };
		}
		const actOpts = [['ignoredTags', '내용 전체 제외'], ['unwrapTags', '태그만 제거'], ['sourceTags', '이 안만 분석']];
		const opts = (arr, cur) => arr.map(([x, l]) => `<option value="${x}"${cur === x ? ' selected' : ''}>${l}</option>`).join('');
		const srRows = state.ui.srDraft.rows.map((r, i) => `<div class="sr">${r.custom ? `<input data-sr-open="${i}" placeholder="시작 표식" value="${escHtml(r.open)}"><input data-sr-close="${i}" placeholder="끝 표식 (비우면 단일)" value="${escHtml(r.close)}">` : `<input data-sr-val="${i}" placeholder="태그 이름 또는 <tag>예시</tag>" value="${escHtml(r.value)}">`}<select data-sr-act="${i}">${opts(actOpts, r.action)}</select><label class="mu"><input type="checkbox" data-sr-custom="${i}"${r.custom ? ' checked' : ''}> 시작·끝 표식</label>${r.control ? utg(SOURCE_CONTROL_FORMS[r.control]?.label || r.control) : ''}${ub('sr-del', '삭제', 'dg', ` data-idx="${i}"`)}</div>`).join('');
		const pv = state.ui.srPreview, scn = state.ui.srScan;
		const pvHtml = pv ? `<div>${utg(pv.label || '미리보기')}${pv.warnings?.length ? ` <span class="mu" style="color:var(--dg)">${escHtml(pv.warnings.join(' '))}</span>` : ''}<pre>${escHtml(pv.text || '(분석할 내용 없음)')}</pre></div>` : '';
		const scHtml = Array.isArray(scn) ? `<div>${scn.length ? scn.map(it => `<div class="sr">${utg(it.name)}${it.hint ? utg(it.hint) : ''}<span class="mu">${it.messages}개 메시지 · ${it.count}회</span>${it.action ? utg(actOpts.find(x => x[0] === it.action)?.[1] || it.action, 'ok') : ub('sr-quick', '+ 제외', '', ` data-name="${escHtml(it.name)}"`)}<code class="mu">${escHtml(it.example)}</code></div>`).join('') : mu('찾은 태그나 표식이 없어요.')}</div>` : '';
		const rules = h4('RisuAI 정규식 · 이 채팅에 적용') + sw('rx-useChar', effCfg.useCharRegex, '캐릭터 정규식 사용') + sw('rx-useMod', effCfg.useModuleRegex, '모듈 정규식 사용') + btns(`${ub('refresh-mod-rx', '모듈 정규식 새로고침')}${ub('pick-chat-rx', '정규식 JSON 올리기')}${reg.chatUpload ? ub('clear-chat-rx', '올린 정규식 지우기', 'dg') : ''}<input type="file" id="ll-rx-file" accept=".json" hidden>`) + grp(reg.chatUpload ? '올린 정규식' : '캐릭터 editprocess', reg.charSrc, reg.charList) + grp('모듈 editprocess', 'module', reg.modList) + (!reg.charList.length && !reg.modList.length ? mu('적용된 editprocess 정규식이 없어요.') : '') +
			h4('원문 분석 규칙') + mu(escHtml(state.ui.srStatus || '기억할 때 원문에서 빼거나 남길 부분을 정해요. 기존 기억은 그대로예요.')) + srRows + btns(`${ub('sr-apply', '규칙 적용', 'pri')}${ub('sr-add', '+ 규칙 추가')}${ub('sr-preview', '현재 채팅 미리보기')}${ub('sr-scan', '채팅에서 태그 찾기')}${ub('sr-reset', '기본값 복원', 'dg')}`) + pvHtml + scHtml + `<details><summary>규칙 사용 방법</summary>${mu('태그 이름(예: original), 여는 태그 또는 XML 예시를 입력하세요. 표준 태그는 닫는 태그를 자동으로 찾아요. [START]…[END]처럼 태그가 아닌 표식은 ‘시작·끝 표식’을 켜고 입력하세요. 적용 순서는 ‘이 안만 분석 → 내용 전체 제외 → 태그만 제거’이고, 표식이 불완전하거나 겹치면 본문 전체를 유지해요.')}</details>`;
		const allRecs = [...store.recordsById.values()], curProfile = embeddingProfileKey(effCfg);
		const vecCount = curProfile ? activeRecords.filter(r => store.vectorsById.get(r.id)?.profileKey === curProfile).length : 0;
		const estKb = Math.round((JSON.stringify(allRecs).length + JSON.stringify([...store.episodesById.values()]).length + JSON.stringify([...store.vectorsById.values()]).length) / 1024);
		const dormant = store.manifest.dormantCount || 0;
		const data = mu(`저장 용량 약 ${estKb}KB · 벡터 ${vecCount}개 · 요청에서 줄인 턴 ${store.manifest.cutter?.omittedCount || 0}개`) +
			h4('백업') + btns(`${ub('export-file', 'JSON으로 백업', 'pri')}${ub('pick-file-migrate', '백업에서 이어받기')}${ub('pick-file-restore', '백업으로 되돌리기', 'dg')}<input type="file" id="ll-import-file" accept=".json" hidden>`) + mu('이어받기는 백업한 기억을 이 채팅 앞부분에 붙여요. 되돌리기는 이 채팅의 기억을 백업 내용으로 바꿔요.') +
			h4('다시 만들기') + btns(`${ub('job', '최근 5턴 다시 분석', '', ' data-kind="reanalyze-recent"')}${ub('job', '전체 다시 분석', 'dg', ' data-kind="reanalyze-all"')}${ub('job', '남은 턴 에피소드로 묶기', '', ' data-kind="resummarize"')}`) +
			h4('정리') + btns(`${ub('prune-dormant', `갈라진 기록 정리 (${dormant})`, 'dg')}${ub('clear-emb-cache', '저장된 벡터 지우기', 'dg')}`) + mu('갈라진 기록은 리롤이나 되돌리기로 버려진 턴이에요.');
		const lr = state.stats.lastRecall;
		const diag = `<details><summary>리콜·게이트 진단 (${lr ? `${escHtml(lr.mode)} · ${lr.totalChars}/${lr.budgetChars}자 · 정리 ${lr.strippedArtifacts || 0}` : '대기'})</summary>${btns(`${utg(`처리 ${state.stats.handledModelRequests}`)}${utg(`무시 ${JSON.stringify(state.stats.ignoredRequests)}`)}${utg(`대기 L0 ${snap.missingL0} · L1 ${snap.pendingResum} · V ${snap.missingVec}`)}${lr ? utg(lr.inputSource) + utg(`${lr.latencyMs}ms`) + utg(`에피소드 ${lr.episodeCount || 0} · 항목 ${lr.axisCount} · 원문 ${lr.rawCount}`) : ''}`)}${lr ? `<pre>${escHtml(lr.block || '(없음)')}</pre>` : ''}</details>`;
		const adv = h4('기억 분량 세부') + ['totalBudgetChars', 'maxItemsPerAxis', 'contextTurns', 'excludeRecentTurns', 'maxExcerptChars'].map(fld).join('') +
			h4('자동 기억과 에피소드') + ['autoSyncMaxTurns', 'resumEnabled', 'resumIntervalTurns', 'resumMaxRecall', 'resumInputMode'].map(fld).join('') +
			h4('긴 채팅 줄이기') + ['contextCutterMaxTokens', 'contextCutterTrimPercent', 'contextCutterPreserveMessages', 'contextCutterOnlyMemorized'].map(fld).join('') +
			h4('분석 방식') + ['packetMode', 'packetLang', 'llmMode', ...(c.llmMode === 'custom' ? ['llmCustomMode'] : []), 'llmStaticModel', 'llmAllowPlugins', 'llmTimeoutMs', 'embeddingTimeoutMs', 'cleanContextPackets'].map(fld).join('') +
			h4(`이야기 시계${v.clock ? ` · 지금 ${escHtml(v.clock)}` : ''}`) + fld('storyAnchorDate') + h4('레거시 옵션') + fld('cleanLegacyHayakuPackets') + h4('진단') + diag;
		html = `${scopeHtml}${basic}${sec('rules', '원문 읽기 규칙', rules)}${sec('data', '데이터 · 백업과 정리', data)}${sec('adv', '고급', adv)}`;
	}
	if (seq !== uiSeq) return;
	uiCache = v;
	root.querySelectorAll('.atb').forEach(btn => btn.classList.toggle('on', btn.dataset.tab === state.ui.activeTab));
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
	const act = btn.dataset.act, root = getDoc()?.getElementById(UI_ROOT_ID);
	const $ = id => root?.querySelector(`#${id}`);
	const done = (msg, kind) => { if (msg) showToast(msg, kind); return renderUiBody(); };
	if (DANGER_ACTS.has(act) || btn.dataset.kind === 'reanalyze-all') {
		const key = `${act}|${btn.dataset.id || btn.dataset.kind || ''}`, armed = state.ui.armed;
		if (!armed || armed.key !== key || armed.until < Date.now()) {
			disarmBtn();
			const label = btn.textContent;
			btn.textContent = '한 번 더 누르면 실행'; btn.classList?.add?.('armed');
			const timer = setTimeout(() => { if (state.ui.armed?.key === key) disarmBtn(); }, 3000);
			state.ui.armed = { key, until: Date.now() + 3000, btn, label, timer };
			return;
		}
		disarmBtn();
	}
	if (act === 'close') return closeUI();
	if (act === 'sec') { state.ui.secs[btn.dataset.sec] = !btn.parentElement?.open; return; }
	if (act === 'cancel-job') return cancelCurrentJob();
	if (act === 'pick-chat-rx') return $('ll-rx-file')?.click?.();
	if (act === 'pick-file-migrate' || act === 'pick-file-restore') {
		state.ui.pendingFileMode = act === 'pick-file-migrate' ? 'migrate' : 'restore';
		return $('ll-import-file')?.click?.();
	}
	if (act === 'reanalyze-one') return startUiJob('reanalyze', { targetId: btn.dataset.id });
	if (act === 'resum-one') return startUiJob('resummarize', { episodeId: btn.dataset.id });
	if (act === 'job') {
		const k = btn.dataset.kind;
		return k === 'reanalyze-recent' ? startUiJob('reanalyze', { recentCount: 5 }) : startUiJob(k === 'reanalyze-all' ? 'reanalyze' : k);
	}
	if (act === 'toggle') { state.ui.expandedId = state.ui.expandedId === btn.dataset.id ? '' : btn.dataset.id; return paintList(); }
	if (act === 'fav-only') { state.ui.favOnly = !state.ui.favOnly; state.ui.limit = 80; return done(); }
	if (act === 'more') { state.ui.limit = (state.ui.limit || 80) + 80; return paintList(); }
	if (act === 'preset') { const [, bc, mx] = BUDGET_PRESETS[+btn.dataset.val] || BUDGET_PRESETS[1]; await applyCfgPatch({ totalBudgetChars: bc, maxItemsPerAxis: mx }); return done(); }
	if (act === 'undo') {
		const u = state.ui.undo; state.ui.undo = null;
		btn.parentElement?.remove?.();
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
		if (act === 'tab') state.ui.activeTab = btn.dataset.tab;
		else if (act === 'filter') { state.ui.filterMode = btn.dataset.val; state.ui.expandedId = ''; state.ui.limit = 80; }
		else { state.ui.scope = btn.dataset.val; state.ui.srDraft = null; state.ui.srPreview = null; state.ui.srScan = null; }
		return done();
	}
	if (act === 'test-embed') {
		await uiSaveChain;
		try {
			const v = await embedText('ARAYA embedding connectivity test', 8000, await getEffectiveCfg(scope.chatKey));
			showToast(v ? `연결됐어요 (${v.length}차원)` : '임베딩이 꺼져 있거나 설정이 부족해요', v ? 'ok' : 'err');
		} catch (err) { showToast(`연결하지 못했어요: ${err.message}`, 'err'); }
		return;
	}
	if (act === 'clear-chat-cfg') { await clearChatCfg(scope.chatKey); state.ui.srDraft = null; return done('이 채팅 설정을 지웠어요. 이제 공통 설정을 따라요.'); }
	if (act === 'refresh-mod-rx') { await loadModuleRegex(scope.chatKey, scope.char, scope.chat, true); return done('모듈 정규식을 새로고침했어요'); }
	if (act === 'export-file') {
		const data = await exportChatBackup({ includeDormant: false, includeVectors: true });
		const ok = downloadJsonFile(`araya_backup_${scope.chatKey}.json`, data);
		showToast(ok ? `백업했어요 (${data.records.length}턴)` : '다운로드가 막혔어요', ok ? 'ok' : 'err');
		return;
	}
	if (act === 'sr-add' && state.ui.srDraft) {
		state.ui.srDraft.rows.push(emptySrRow());
		return done();
	}
	if (act === 'sr-del' && state.ui.srDraft) {
		state.ui.srDraft.rows.splice(Number(btn.dataset.idx), 1);
		if (!state.ui.srDraft.rows.length) state.ui.srDraft.rows.push(emptySrRow());
		state.ui.srStatus = '변경한 규칙을 적용해 주세요.';
		return done();
	}
	if (act === 'sr-reset') {
		const def = defaultSourceRules();
		await saveScopedCfg(scope.chatKey, { sourceRules: def, filterTags: def.ignoredTags.join(', ') });
		state.ui.srDraft = null; state.ui.srPreview = null; state.ui.srStatus = '기본 규칙으로 복원했습니다.';
		return done();
	}
	if (act === 'sr-quick' && state.ui.srDraft) {
		const nm = btn.dataset.name;
		const rows = state.ui.srDraft.rows.filter(r => r.custom ? (r.open.trim() || r.close.trim()) : r.value.trim());
		if (nm?.startsWith('@') && SOURCE_CONTROL_FORMS[nm.slice(1)]) {
			const k = nm.slice(1), cf = SOURCE_CONTROL_FORMS[k];
			rows.push({ ...emptySrRow(), custom: true, open: cf.open, close: cf.close, control: k });
		} else if (nm) rows.push({ ...emptySrRow(), value: nm });
		rows.push(emptySrRow());
		state.ui.srDraft.rows = rows; state.ui.srStatus = '변경한 규칙을 적용해 주세요.';
		return done();
	}
	if (act === 'sr-apply') {
		try {
			const sr = draftToSourceRules(state.ui.srDraft?.rows);
			await saveScopedCfg(scope.chatKey, { sourceRules: sr, filterTags: sr.ignoredTags.filter(x => typeof x === 'string').join(', ') });
			state.ui.srDraft = null; state.ui.srStatus = '규칙을 적용했습니다. 기존 기억은 유지됩니다.';
			showToast('원문 분석 규칙을 적용했습니다.');
		} catch (err) { showToast(`규칙 오류: ${err.message}`, 'err'); }
		return done();
	}
	if (act === 'sr-preview' || act === 'sr-scan') {
		const msgs = (Array.isArray(scope.chat?.message) ? scope.chat.message : []).map(extractMessageText).filter(Boolean);
		try {
			const sr = draftToSourceRules(state.ui.srDraft?.rows);
			if (act === 'sr-scan') state.ui.srScan = scanChatSourceTags(msgs, sr);
			else if (!msgs.length) state.ui.srPreview = { label: '채팅 비어 있음', text: '', warnings: [] };
			else {
				const pj = projectSourceRules(stripPacketComments(msgs[msgs.length - 1]), sr);
				state.ui.srPreview = { label: `최근 메시지 #${msgs.length}`, text: pj.text.replace(/\r\n/g, '\n').trim(), warnings: pj.warnings };
			}
		} catch (err) { showToast(`규칙 확인 필요: ${err.message}`, 'err'); }
		return done();
	}
	const store = await loadChatStore(scope.chatKey);
	if (act === 'toggle-fav' || act === 'toggle-ep-fav') {
		const isRec = act === 'toggle-fav', x = (isRec ? store.recordsById : store.episodesById).get(btn.dataset.id);
		if (x) { x.favorite = !x.favorite; if (isRec) markRecordDirty(store, x.id, false); else store.episodesDirty = true; await saveChatStore(store, scope.label); }
		return done();
	}
	if (act === 'del-one') {
		const id = btn.dataset.id, cid = store.manifest.recordToChunk[id];
		if (cid !== undefined) { store.dirtyChunks.add(cid); if (store.vectorsById.has(id)) store.dirtyVecChunks.add(cid); }
		delete store.manifest.recordToChunk[id];
		store.manifest.inheritedIds = store.manifest.inheritedIds.filter(x => x !== id);
		store.manifest.activeChain = store.manifest.activeChain.filter(x => x !== id);
		store.recordsById.delete(id); store.vectorsById.delete(id); store.manifestDirty = true;
		await saveChatStore(store, scope.label); return done('기억을 삭제했습니다.');
	}
	if (act === 'mute-one' || act === 'mute-ep') {
		const isRec = act === 'mute-one', x = (isRec ? store.recordsById : store.episodesById).get(btn.dataset.id);
		if (!x) return done();
		x.muted = !x.muted;
		if (isRec) markRecordDirty(store, x.id, false); else store.episodesDirty = true;
		await saveChatStore(store, scope.label);
		return done(x.muted ? '기억에서 뺐어요. 다음 답변부터 넣지 않아요.' : '다시 기억해요.');
	}
	if (act === 'del-ep') {
		const id = btn.dataset.id;
		store.episodesById.delete(id); store.episodeVectorsById.delete(id);
		store.episodesDirty = true; store.epVecDirty = true;
		await saveChatStore(store, scope.label); return done('에피소드를 삭제했습니다.');
	}
	if (act === 'prune-dormant') return done(`비활성 분기 ${await pruneDormantInStore(store, 0)}건을 정리했습니다.`);
	if (act === 'clear-emb-cache') {
		for (const cid of store.manifest.chunkIds) store.dirtyVecChunks.add(cid);
		store.vectorsById.clear(); store.episodeVectorsById.clear(); vectorMemo.clear(); queryEmbCache.clear();
		store.manifestDirty = true; store.epVecDirty = true;
		await saveChatStore(store, scope.label); return done('임베딩 캐시를 비웠습니다.');
	}
	if (act === 'clear-chat-rx') {
		store.manifest.chatRegex = []; store.manifestDirty = true; await saveChatStore(store, scope.label);
		return done('채팅방 정규식을 초기화했습니다.');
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
		if (t.dataset.srVal !== undefined) { const row = r[+t.dataset.srVal]; if (row) { row.value = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; } }
		else if (t.dataset.srOpen !== undefined) { const row = r[+t.dataset.srOpen]; if (row) { row.open = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; } }
		else if (t.dataset.srClose !== undefined) { const row = r[+t.dataset.srClose]; if (row) { row.close = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; } }
	});
	root.addEventListener('change', async e => {
		const t = e.target;
		if (t?.dataset?.cfg && CFG_FIELDS[t.dataset.cfg]) {
			const k = t.dataset.cfg, val = parseCfgInput(k, t);
			if (CFG_FIELDS[k][0] === 'n') t.value = val;
			await applyCfgPatch({ [k]: val });
			if (CFG_RERENDER.has(k)) await renderUiBody();
			return;
		}
		if (t?.dataset?.srCustom !== undefined) {
			const row = state.ui.srDraft?.rows?.[+t.dataset.srCustom];
			if (row) {
				row.custom = Boolean(t.checked);
				if (row.custom && !row.open && !row.close && row.value.trim()) {
					try { const nm = inferSourceTag(row.value); row.open = `<${nm}>`; row.close = `</${nm}>`; }
					catch (_) { row.open = row.value; }
				} else if (!row.custom && (row.open || row.close)) row.value = row.open || row.close;
				state.ui.srStatus = '변경한 규칙을 적용해 주세요.';
				await renderUiBody();
			}
			return;
		}
		if (t?.dataset?.srAct !== undefined) {
			const row = state.ui.srDraft?.rows?.[+t.dataset.srAct];
			if (row) { row.action = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; }
			return;
		}
		if (t?.id === 'll-import-file') {
			const f = t.files?.[0]; t.value = '';
			if (!f) return;
			try {
				const res = await importChatBackup(await f.text(), state.ui.pendingFileMode || 'migrate');
				showToast(`파일 가져오기 완료: ${res.imported}턴 (${res.mode})`); await renderUiBody();
			} catch (err) { showToast(`파일 가져오기 실패: ${err.message}`, 'err'); }
		} else if (t?.id === 'll-rx-file') {
			const f = t.files?.[0]; t.value = '';
			if (!f) return;
			try {
				const parsed = JSON.parse(await f.text());
				const list = editProcessOnly(Array.isArray(parsed) ? parsed : (parsed?.data || parsed?.regex || parsed?.customscript));
				if (!list.length) throw new Error('editprocess 정규식이 없습니다.');
				const scope = await resolveCurrentChatScope(false), store = await loadChatStore(scope.chatKey);
				store.manifest.chatRegex = list; store.manifestDirty = true; await saveChatStore(store, scope.label);
				showToast(`채팅방 정규식 ${list.length}개 적용`); await renderUiBody();
			} catch (err) { showToast(`정규식 업로드 실패: ${err.message}`, 'err'); }
		} else if (t?.dataset?.rx) {
			const scope = await resolveCurrentChatScope(false), store = await loadChatStore(scope.chatKey);
			const off = new Set(store.manifest.regexOff || []);
			if (t.checked) off.delete(t.dataset.rx); else off.add(t.dataset.rx);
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
	await renderUiBody();
};
const closeUI = async () => {
	state.ui.open = false;
	disarmBtn();
	if (uiJobTimer) { clearTimeout(uiJobTimer); uiJobTimer = null; }
	const root = getDoc()?.getElementById(UI_ROOT_ID);
	if (root?.remove) root.remove();
	try { await getApi()?.hideContainer?.(); } catch (_) {}
};
const HOOKS = [
	['RisuReplacer', 'beforeRequest', 'beforeReq'], ['RisuReplacer', 'afterRequest', 'afterReq'],
	['RisuScriptHandler', 'display', 'display'], ['RisuScriptHandler', 'process', 'process'],
	['RisuChatListener', 'output', 'chatOutput']
];
const gradiaBridge = typeof createGradiaIpcModule === 'function'
	? createGradiaIpcModule({
		getApi,
		isUnloaded: () => state.unloaded,
		resolveCurrentChatScope,
		loadChatStore,
		getEffectiveCfg,
		buildRecallContext
	})
	: null;
const start = async () => {
	if (state.started) return;
	state.started = true; state.unloaded = false;
	await loadCfg();
	const api = getApi();
	if (!api) return;
	state.handles = { beforeReq: handleBeforeRequest, afterReq: handleAfterRequest, display: scrubPacketForDisplay, process: handleProcessScript, chatOutput: handleChatOutput };
	for (const [n, t, k] of HOOKS) await api[`add${n}`]?.(t, state.handles[k]);
	await gradiaBridge?.start(api);
	await api.registerSetting?.(PLUGIN_NAME, openUI, '📚', 'html', UI_PART_SETTING_ID);
	await api.registerButton?.({ name: PLUGIN_NAME, icon: '📚', iconType: 'html', location: 'chat', id: UI_PART_BUTTON_ID }, openUI);
	await api.onUnload?.(unload);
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
	await drop(() => gradiaBridge?.unload(api));
	await drop(() => api.unregisterUIPart?.(UI_PART_BUTTON_ID));
	await drop(() => api.unregisterUIPart?.(UI_PART_SETTING_ID));
};
return {
	state, start, unload, loadCfg, saveCfg, loadChatOverride, getEffectiveCfg, saveChatCfg, clearChatCfg,
	resolveCurrentChatScope, loadChatStore, syncLiveChat, getActiveRecords, getActiveEpisodes,
	handleBeforeRequest, handleAfterRequest, handleChatOutput, scrubPacketForDisplay,
	handleProcessScript, evaluateContextCut, syncCutVar,
	resolveUserInputAndContext, collectRegexEntries, buildRecallContext, callHostLLM, embedBatch, embedText, embedAndStoreRecords,
	runMaintenanceJob, runAutoCatchup, cancelCurrentJob, exportChatBackup, importChatBackup, openUI, closeUI, renderUiBody
};
}
// === OPTIONAL MODULE: GRADIA_IPC_BRIDGE (START) ===
// Removal guide:
// 1) Delete `//@allowed-ipc serial_gradation_agents_for_rp` in the plugin header.
// 2) Delete this entire OPTIONAL MODULE block (START .. END).
// Core ARAYA (`buildRecallContext`, `start`, `unload`) has zero hard dependencies on this module.
function createGradiaIpcModule(deps) {
	const SENDER = 'serial_gradation_agents_for_rp';
	const REQ_CHANNEL = 'gradia_memory_read_request_v1';
	const RES_CHANNEL = 'gradia_memory_read_response_v1';
	const IPC_SCHEMA = 'memory-suite.gradia-plugin-read.v1';
	const STRUCTURED_SCHEMA = 'memory-suite.structured-memory.v2';
	const OWNER_ID = 'araya';
	const formatStructuredPayload = (store, content, trace) => {
		const storyClock = store?.manifest?.storyClock?.display
			? { display: store.manifest.storyClock.display, line: `[STORY CLOCK] 현재: ${store.manifest.storyClock.display}`, estimated: false, basis: 'araya_story_clock' }
			: null;
		const structured = content ? {
			schema: STRUCTURED_SCHEMA,
			owner: OWNER_ID,
			provenanceTag: 'ARAYA_MEMORY',
			storyClock,
			activeScene: trace.scene,
			storyArcs: trace.arcs,
			axisItems: trace.axis.map(it => ({ ...it, owner: OWNER_ID })),
			rawEpisodes: trace.raw.map(it => ({ ...it, owner: OWNER_ID })),
			lensNotes: []
		} : null;
		return { storyClock, structured };
	};
	const handler = async (message, metadata = {}) => {
		const api = deps.getApi();
		if (!api || typeof api.postPluginChannelMessage !== 'function') return;
		if (metadata?.sender !== SENDER
			|| message?.schema !== IPC_SCHEMA
			|| message?.kind !== 'request'
			|| typeof message?.id !== 'string' || !message.id || message.id.length > 160
			|| !['describe', 'select'].includes(message.action)) return;
		const reply = body => Promise.resolve(api.postPluginChannelMessage(SENDER, RES_CHANNEL, {
			schema: IPC_SCHEMA,
			kind: 'response',
			id: message.id,
			action: message.action,
			...body
		})).catch(() => {});
		try {
			if (deps.isUnloaded()) { await reply({ error: 'LIB_READ_CANCELED' }); return; }
			const scope = await deps.resolveCurrentChatScope(false);
			const characterId = String(scope?.char?.chaId || scope?.char?.id || scope?.char?.characterId || scope?.char?.uuid || scope?.char?.name || '').trim();
			const chatId = String(scope?.chat?.id || scope?.chat?.chatId || scope?.chat?.uuid || '').trim();
			if (!characterId || !chatId || !scope?.chatKey) { await reply({ error: 'LIB_READ_SCOPE_UNAVAILABLE' }); return; }
			const nativeReq = message.native || {};
			if (String(nativeReq.characterId || '') !== characterId || String(nativeReq.chatId || '') !== chatId) {
				await reply({ error: 'LIB_READ_NATIVE_SCOPE_CHANGED' });
				return;
			}
			const boundaryScope = { scopeKey: scope.chatKey, characterId, chatId };
			if (message.action === 'describe') {
				await reply({ result: { owner: OWNER_ID, source: 'plugin_ipc', readOnly: true, scope: boundaryScope } });
				return;
			}
			if (typeof message.queryText !== 'string' || message.queryText.length > 16384) {
				await reply({ error: 'LIB_READ_REQUEST_INVALID' });
				return;
			}
			const store = await deps.loadChatStore(scope.chatKey);
			const rawChatMsgs = Array.isArray(scope.chat?.message) ? scope.chat.message : (Array.isArray(scope.chat?.messages) ? scope.chat.messages : []);
			const visibleSet = new Set(Array.isArray(message.visibleMessageIds) ? message.visibleMessageIds.map(String) : []);
			const mapped = rawChatMsgs.map((row, idx) => ({
				role: /^(?:user|human)$/i.test(String(row?.role || '')) ? 'user' : 'assistant',
				content: String(row?.data ?? row?.content ?? ''),
				...(row?.chatId || row?.messageId ? { chatId: String(row.chatId || row.messageId) } : { chatId: `idx-${idx}` })
			}));
			const recentTurns = Number.isSafeInteger(message.recentChatTurns) && message.recentChatTurns > 0 ? message.recentChatTurns : 0;
			const trimmed = visibleSet.size > 0
				? mapped.filter(m => visibleSet.has(m.chatId))
				: (recentTurns > 0 ? mapped.slice(-(recentTurns * 2)) : mapped.slice(-8));
			const reqMsgs = [...trimmed, { role: 'user', content: message.queryText }];
			const cfg = await deps.getEffectiveCfg(scope.chatKey);
			const recallBudgetChars = Number(message.recallBudgetChars || 0);
			const readOnlyCfg = {
				...cfg,
				embeddingEnabled: false,
				...(Number.isSafeInteger(recallBudgetChars) && recallBudgetChars > 0
					? { totalBudgetChars: Math.min(Number(cfg.totalBudgetChars || 4500), recallBudgetChars) }
					: {})
			};
			const trace = { scene: null, arcs: [], axis: [], raw: [] };
			const recalled = await deps.buildRecallContext(store, reqMsgs, readOnlyCfg, null, null, trace);
			const content = String(recalled?.block || '').trim();
			const { storyClock, structured } = formatStructuredPayload(store, content, trace);
			await reply({
				result: {
					owner: OWNER_ID,
					source: 'plugin_ipc',
					readOnly: true,
					scope: boundaryScope,
					engine: { source: 'owner_selection' },
					content,
					...(content && storyClock ? { storyClock } : {}),
					...(content && structured ? { structured } : {})
				}
			});
		} catch (error) {
			await reply({ error: /^LIB_READ_[A-Z_]+$/.test(error?.code || '') ? error.code : 'LIB_READ_OWNER_UNAVAILABLE' });
		}
	};
	return {
		channel: REQ_CHANNEL,
		handler,
		start: async api => { await api?.addPluginChannelListener?.(REQ_CHANNEL, handler); },
		unload: async api => { try { await api?.removePluginChannelListener?.(REQ_CHANNEL, handler); } catch (_) {} }
	};
}
// === OPTIONAL MODULE: GRADIA_IPC_BRIDGE (END) ===
const internals = {
	PLUGIN_NAME, PLUGIN_VERSION, CHUNK_SIZE, DEFAULT_CFG, PH_MEMORY,
	Lru, withTimeout, fnv1a64, estimateTokens, applySourceFilter, stripPacketComments, stripLegacyHayakuPackets, stripArayaContextArtifacts,
	defaultSourceRules, inferSourceTag, normalizeSourceRules, projectSourceRules, resolveEffectiveSourceRules, scanChatSourceTags,
	evalLightCbs, editProcessOnly, regexKey, runRegexScripts, storyClockFromText, parseTimeExpression, formatStoryTime,
	computeStoryTimeline, computeEpisodeTimeRange, buildEpisodeResumMessages, buildEpisodeEmbeddingInput,
	hasChatProvenance, extractWrappedCurrentInput, isHardAuxiliaryPrompt, isSyntheticUserMeta, formatAxisItem, isStaleTransientPending, trimChatForInFlightReroll,
	isOocMessage, parseFlatPacket, formatInlinePacketComment, hasValidPacket, emptyPacket, quantizeVector, dequantizeVector,
	cosineSimilarity, detectEmbeddingProvider, resolveEmbUrl, resolveEmbModel, tokenizeSearchTerms,
	bm25ScoreDocs, extractLiveTurns, buildInlinePacketGuide, buildLlmPacketMessages,
	...(typeof createGradiaIpcModule === 'function' ? { createGradiaIpcModule } : {})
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
