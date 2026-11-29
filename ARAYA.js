//@name araya
//@display-name ARAYA v0.3.0
//@api 3.0
//@version 0.3.0
(function (globalScope) {
'use strict';
const PLUGIN_ID = 'araya';
const PLUGIN_NAME = 'ARAYA';
const PLUGIN_VERSION = '0.3.0';
const CHUNK_SIZE = 25;
const MAX_DORMANT_RECORDS = 200;
const CHAR_TTL_MS = 60000;
const BEFORE_REQ_TIMEOUT_MS = 25000;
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
const FENCED_PKT_REGEX = /```(?:[a-z0-9_-]+)?\s*\r?\n?\s*<!--\s*ARAYA_PKT[\s\S]*?(?:-->|$)\s*\r?\n?```/gi;
const PKT_REGEX = /<!--\s*ARAYA_PKT[\s\S]*?(?:-->|$)/gi;
const STALE_MEMORY_REGEX = /<ARAYA_MEMORY>[\s\S]*?(?:<\/ARAYA_MEMORY>|$)/gi;
const STALE_GUIDE_REGEX = /\[ARAYA_PACKET_GUIDE\][\s\S]*?(?:\[\/ARAYA_PACKET_GUIDE\]|$)/gi;
const STARTUP_API = globalScope.Risuai || globalScope.risuai || globalScope.RisuAI || globalScope.risuApi || globalScope.risuAPI || null;
const isCommonJs = typeof module !== 'undefined' && Boolean(module.exports);
const DEFAULT_CFG = Object.freeze({
	enabled: true,
	cleanContextPackets: true,
	packetMode: 'inline', // 'inline' | 'llm'
	autoFallbackLlm: false,
	packetLang: 'source', // 'source' | 'ko' | 'en' | 'ja' | 'zh'
	llmMode: 'otherAx', // 'otherAx' | 'translate' | 'memory' | 'emotion' | 'model' | 'custom'
	llmCustomMode: '',
	llmStaticModel: '',
	llmAllowPlugins: false,
	llmTimeoutMs: 60000,
	totalBudgetChars: 4500,
	maxItemsPerAxis: 3,
	contextTurns: 4,
	excludeRecentTurns: 4,
	maxExcerptChars: 900,
	filterTags: 'status, img, image, thought, thinking, reasoning, ooc, details',
	sourceRules: null,
	useCharRegex: true,
	useModuleRegex: true,
	storyAnchorDate: '',
	contextCutterEnabled: true,
	contextCutterMaxTokens: 40000,
	contextCutterTrimPercent: 30,
	contextCutterPreserveMessages: 6,
	contextCutterOnlyMemorized: true,
	embeddingEnabled: false,
	embeddingProvider: 'openai', // 'openai' | 'voyage' | 'voyage-context'
	embeddingUrl: 'https://api.openai.com/v1/embeddings',
	embeddingKey: '',
	embeddingModel: 'text-embedding-3-small',
	embeddingDims: 0,
	embeddingTimeoutMs: 3000
});
// Pure utilities: hashing, LRU, tokens, filtering, packets, Int8 vectors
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
const stripPlaceholders = text => String(text ?? '').split(PH_MEMORY).join('');
const stripArayaContextArtifacts = text => {
	let removedCount = 0;
	const rep = (src, re) => src.replace(re, () => { removedCount += 1; return ''; });
	let out = String(text ?? '');
	out = rep(out, FENCED_PKT_REGEX);
	out = rep(out, PKT_REGEX);
	out = rep(out, STALE_MEMORY_REGEX);
	out = rep(out, STALE_GUIDE_REGEX);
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
const SOURCE_PRESENTATION_TAGS = ['img', 'lb-lazy', 'lb-stage', 'lb-stage-marker'];
const SOURCE_CONTROL_FORMS = {
	'html-comment': { open: '<!--', close: '-->', label: 'HTML 주석' },
	lbdata: { open: '[LBDATA START]', close: '[LBDATA END]', label: 'LBDATA 제어 블록' },
	inlay: { open: '{{inlay::', close: '}}', label: '삽화 호출' }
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
const sourceTagRanges = (body, names) => {
	const wanted = new Set(names), stack = [], ranges = [], tokens = [];
	let invalid = false, m;
	const re = /<!--[\s\S]*?(?:-->|$)|<\/?([a-z][a-z0-9:_-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi;
	while ((m = re.exec(body))) {
		if (!m[1] || !wanted.has(m[1].toLowerCase())) continue;
		const tok = { start: m.index, end: re.lastIndex, name: m[1].toLowerCase(), close: /^<\//.test(m[0]), self: /\/\s*>$/.test(m[0]) };
		tokens.push(tok);
		if (tok.close) {
			const open = stack.pop();
			if (!open || open.name !== tok.name) { invalid = true; stack.length = 0; continue; }
			if (!stack.length) ranges.push({ start: open.start, end: tok.end, innerStart: open.end, innerEnd: tok.start });
		} else if (tok.self || (tok.name === 'img' && !/<\/img\s*>/i.test(body.slice(tok.end)))) {
			if (!stack.length) ranges.push({ start: tok.start, end: tok.end, innerStart: tok.end, innerEnd: tok.end });
		} else stack.push(tok);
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
		if (next.close) {
			const open = stack.pop();
			if (!open || open.id !== next.id) { invalid = true; stack.length = 0; continue; }
			if (!stack.length) ranges.push({ start: open.start, end: next.end, innerStart: open.end, innerEnd: next.start });
		} else if (!types[next.id].close) {
			if (!stack.length) ranges.push({ start: next.start, end: next.end, innerStart: next.end, innerEnd: next.end });
		} else stack.push(next);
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
	let dropInvalid = false;
	const dropRanges = [];
	for (const entry of rules.ignoredTags) {
		const part = sourceRanges(body, [entry]);
		if (part.invalid) dropInvalid = true;
		else dropRanges.push(...part.ranges);
	}
	if (dropInvalid) warnings.push('닫히지 않거나 짝이 맞지 않는 제외 태그는 보존합니다.');
	if (dropRanges.length) {
		body = eraseSourceRanges(body, dropRanges.filter(r => {
			const opening = body.slice(r.start, r.innerStart);
			return !(/^<lb-xnai\b/i.test(opening) && body.slice(r.innerStart, r.innerEnd).replace(/\{\{inlay::[^{}\r\n]+\}\}/gi, '').trim());
		}));
	}
	let unwrapInvalid = false;
	const unwrapTokens = [];
	for (const entry of rules.unwrapTags) {
		const part = sourceRanges(body, [entry]);
		if (part.invalid) unwrapInvalid = true;
		else unwrapTokens.push(...part.tokens);
	}
	if (unwrapInvalid) warnings.push('닫히지 않거나 짝이 맞지 않는 제거 표식은 보존합니다.');
	if (unwrapTokens.length) body = eraseSourceRanges(body, unwrapTokens);
	for (const ctrl of rules.controls) {
		if (ctrl === 'html-comment') body = body.replace(/<!--[\s\S]*?-->/g, '');
		if (ctrl === 'lbdata') body = body.replace(/\[LBDATA START\][\s\S]*?\[LBDATA END\]/gi, '');
		if (ctrl === 'inlay') body = body.replace(/\{\{inlay::[^{}\r\n]+\}\}/gi, '');
	}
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
		for (const [ctrl, pat] of [['html-comment', /<!--([\s\S]*?)-->/g], ['lbdata', /\[LBDATA START\]([\s\S]*?)\[LBDATA END\]/gi], ['inlay', /\{\{inlay::([^{}\r\n]+)\}\}/gi]]) {
			for (const hit of body.matchAll(pat)) { note(`@${ctrl}`, 'control', clip(hit[1]) || clip(hit[0])); seen.add(`@${ctrl}`); }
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
// CBS fallback & editprocess regex engine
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
			if (!flags && !flagText.includes('<no_g>')) flags = 'g';
			else if (!flags.includes('g') && !flagText.includes('<no_g>')) flags += 'g';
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
// Hybrid Story Time Engine (LIBRA cumulative clock + HypaPlus precision parser)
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
const formatStoryTime = t => {
	if (!t) return '불명';
	const p2 = n => String(n).padStart(2, '0');
	const tod = m => ((m % DAY_MIN) + DAY_MIN) % DAY_MIN;
	const dayStr = m => {
		if (t.ax === 'rel') return `${Math.floor(m / DAY_MIN) + 1}일차`;
		const d = new Date(m * 60000);
		const md = `${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
		return t.ny ? md : `${d.getUTCFullYear()}-${md}`;
	};
	const clock = m => `${p2(Math.floor(tod(m) / 60))}:${p2(tod(m) % 60)}`;
	if (t.p === 'minute') return t.s === t.e ? `${dayStr(t.s)} ${clock(t.s)}` : `${dayStr(t.s)} ${clock(t.s)} → ${clock(t.e)}`;
	if (t.p === 'hour') return `${dayStr(t.s)} ${Math.floor(tod(t.s) / 60)}시경`;
	if (t.p === 'part') {
		const hit = PART_OF_DAY.find(([, a, b]) => a === tod(t.s) && b === tod(t.e));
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
		const baseDay = base.e - (((base.e % DAY_MIN) + DAY_MIN) % DAY_MIN);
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
				if (curSt && curSt.ax === 'rel' && parsed.st.ax === 'abs' && !parsed.st.ny && !firstAbsRef) firstAbsRef = parsed.st;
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
			const tod = m => ((m % DAY_MIN) + DAY_MIN) % DAY_MIN;
			const ancDayStart = firstAbsRef.s - tod(firstAbsRef.s);
			const prevE = resolved[ancIdx - 1];
			const prevRelDay = prevE?.st?.ax === 'rel' ? Math.floor(prevE.st.s / DAY_MIN) : 0;
			const rollover = prevE?.st?.ax === 'rel' && tod(firstAbsRef.s) < tod(prevE.st.s) - 60 ? 1 : 0;
			const ancRelDay = prevRelDay + rollover;
			for (let i = 0; i < ancIdx; i += 1) {
				const e = resolved[i];
				if (e.st && e.st.ax === 'rel') {
					const shifted = ancDayStart + (Math.floor(e.st.s / DAY_MIN) - ancRelDay) * DAY_MIN;
					e.st = { ax: 'abs', s: shifted + tod(e.st.s), e: shifted + tod(e.st.e), p: e.st.p };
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
// Packet Parsing & Vector Codec
const emptyPacket = (source = 'none') => ({
	source, partial: false, s: '', loc: '', time: '', cast: [], axes: { E: [], W: [], N: [], P: [] }
});
const hasValidPacket = pkt => Boolean(
	pkt && pkt.source !== 'none' && (
		pkt.s || pkt.loc || pkt.time || (pkt.cast && pkt.cast.length) ||
		(pkt.axes && ['E', 'W', 'N', 'P'].some(a => pkt.axes[a]?.length))
	)
);
const normalizeKey = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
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
const b64EncodeBytes = bytes => {
	const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
	let out = '';
	for (let i = 0; i < bytes.length; i += 3) {
		const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
		out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + (i + 1 < bytes.length ? chars[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? chars[n & 63] : '=');
	}
	return out;
};
const b64DecodeBytes = b64 => {
	const clean = String(b64 ?? '').replace(/[^A-Za-z0-9+/=]/g, '');
	const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
	const lut = new Int16Array(128).fill(-1);
	for (let i = 0; i < chars.length; i += 1) lut[chars.charCodeAt(i)] = i;
	const len = clean.length;
	if (!len || len % 4 !== 0) return new Uint8Array(0);
	const pad = (clean[len - 1] === '=' ? 1 : 0) + (clean[len - 2] === '=' ? 1 : 0);
	const out = new Uint8Array((len / 4) * 3 - pad);
	let p = 0;
	for (let i = 0; i < len; i += 4) {
		const n = (lut[clean.charCodeAt(i)] << 18) | (lut[clean.charCodeAt(i + 1)] << 12) | ((clean[i + 2] === '=' ? 0 : lut[clean.charCodeAt(i + 2)]) << 6) | (clean[i + 3] === '=' ? 0 : lut[clean.charCodeAt(i + 3)]);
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
// BM25 + Character Bigram Search Kernel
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
// 2-Source User Input Recognition Helpers (HypaPlus + LIB)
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
// Turn Extraction & Prompt Builders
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
const buildInlinePacketGuide = cfg => [
	'[ARAYA_PACKET_GUIDE]',
	`At the very end of your response, append a hidden memory packet in this exact flat format (${langInstruction(cfg.packetLang)}):`,
	'<!-- ARAYA_PKT',
	'S: 1-2 sentence concise summary of this turn',
	'LOC: current location | TIME: in-story time or change as written (e.g. 밤, 14:30, 다음날 아침, 2026-03-15, 유지) | CAST: characters present',
	'E: character_name | state, relationship, or inventory change (0-3 lines)',
	'W: place_or_element | world or scene fact (0-2 lines)',
	'N: topic | key event, promise, or secret (0-2 lines)',
	'P: goal_or_hook | unresolved task or constraint (0-2 lines)',
	'-->',
	'[/ARAYA_PACKET_GUIDE]'
].join('\n');
const buildLlmPacketMessages = (turn, prevAnchor, cfg) => {
	const sys = [
		'You are a precise narrative memory archivist.',
		`Extract ONLY facts directly grounded in the provided turn. ${langInstruction(cfg.packetLang)}`,
		'Output ONLY the flat packet lines below (no preamble, no markdown code fence):',
		'S: 1-2 sentence concise summary of this turn',
		'LOC: current location | TIME: in-story time or change as written | CAST: characters present',
		'E: character_name | state, relationship, or inventory change',
		'W: place_or_element | world or scene fact',
		'N: topic | key event, promise, or secret',
		'P: goal_or_hook | unresolved task or constraint',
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
	for (const ax of ['E', 'W', 'N', 'P']) for (const it of (p.axes?.[ax] || [])) lines.push(`${ax}: ${it.key} | ${it.text}`);
	const rawSnippet = `${record.cleanU ? 'U: ' + record.cleanU : ''}\n${record.cleanA ? 'A: ' + record.cleanA : ''}`.trim().slice(0, 1800);
	return (lines.length ? lines.join('\n') + '\n---\n' : '') + rawSnippet;
};
const escHtml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// Plugin Runtime Factory
function createPluginRuntime(injectedApi = null, injectedDoc = null) {
const getApi = () => injectedApi || STARTUP_API || globalScope.Risuai || globalScope.risuai || globalScope.RisuAI || null;
const getDoc = () => injectedDoc || (typeof document !== 'undefined' ? document : null);
const charCache = new Map();
const chatOwner = new Map();
const moduleRegexCache = new Map();
const cbsCache = new Lru(2000);
const queryEmbCache = new Lru(64);
const vectorMemo = new Lru(4096);
const lastProcessedHead = new Map();
const cutWritten = new Map();
let localStoragePromise = null;
let cutMode = null; // 'var' | 'literal'
let activeCut = -1;
let activeCutChatKey = '';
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
	ui: {
		built: false, open: false, activeTab: 'viewer', scope: 'global',
		filterMode: 'active', searchQuery: '', expandedId: '', pendingFileMode: 'migrate',
		srDraft: null, srPreview: null, srScan: null, srStatus: ''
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
const normalizeCfg = raw => {
	const out = { ...DEFAULT_CFG, ...(raw || {}) };
	if (out.packetMode === 'inline_fallback') { out.packetMode = 'inline'; out.autoFallbackLlm = true; }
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
// Character Cache & Chat Scope
const liteChar = char => !char ? null : ({
	chaId: char.chaId, name: char.name, firstMessage: char.firstMessage, alternateGreetings: char.alternateGreetings,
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
	return {
		chatKey: makeChatKey(charObj, chatObj, ci, chi),
		label: `${charObj?.name || 'Character'} #${chi + 1}`,
		chat: chatObj,
		char: charObj
	};
};
// CBS & editprocess Regex Pipeline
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
	// Pre-resolve CBS inside regex scripts when using async host parseRisuChat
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
// Chunked Storage Load / Save
const emptyChatStore = chatKey => ({
	chatKey,
	manifest: {
		schema: 'araya.manifest.v1', chatKey, updatedAt: Date.now(),
		activeChain: [], inheritedIds: [], chunkIds: [], recordToChunk: {},
		totalRecords: 0, dormantCount: 0, lastSceneHead: null,
		chatRegex: [], regexOff: [], storyClock: null, storyClockSeed: null,
		cutter: { cutIndex: -1, removedIds: [], omittedCount: 0 }
	},
	recordsById: new Map(), vectorsById: new Map(),
	dirtyChunks: new Set(), dirtyVecChunks: new Set(), manifestDirty: false
});
const loadChatStore = async chatKey => {
	if (state.chatsCache.has(chatKey)) return state.chatsCache.get(chatKey);
	const store = emptyChatStore(chatKey);
	const st = storage(), vecSt = await localVecStorage();
	if (st) {
		try {
			const manifest = await st.getItem(manifestKey(chatKey));
			if (manifest && Array.isArray(manifest.chunkIds)) {
				store.manifest = { ...store.manifest, ...manifest };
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
		} catch (_) {}
	}
	state.chatsCache.set(chatKey, store);
	return store;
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
// Worldline Sync + CBS/Regex Prep + Cumulative Story Clock
const syncLiveChat = async (store, chat, label = '', cfgOverride = null, scopeObj = null) => {
	const cfg = cfgOverride || await getEffectiveCfg(store.chatKey);
	const msgs = Array.isArray(chat?.message) ? chat.message : [];
	const scope = scopeObj || { chatKey: store.chatKey, chat, char: null };
	const rawItems = msgs.map((m, idx) => ({ index: idx, role: extractMessageRole(m), text: extractMessageText(m) }));
	const prepped = rawItems.length ? await prepareMessagesWithCbsRegex(scope, store, cfg, rawItems) : [];
	const cleanByIdx = new Map(prepped.map(p => [p.index, p.clean]));
	const liveTurns = chat ? extractLiveTurns(chat, cfg, (_txt, idx) => cleanByIdx.get(idx) ?? _txt) : [];
	const newActiveChain = [];
	const inheritedSet = new Set(store.manifest.inheritedIds);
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
	const activeSet = new Set([...inheritedSet, ...newActiveChain]);
	const dormantCount = [...store.recordsById.keys()].filter(id => !activeSet.has(id)).length;
	if (store.manifest.dormantCount !== dormantCount) { store.manifest.dormantCount = dormantCount; store.manifestDirty = true; }
	const orderedActive = getActiveRecords(store);
	store.manifest.storyClock = computeStoryTimeline(orderedActive, cfg.storyAnchorDate, store.manifest.storyClockSeed);
	let head = null;
	for (let i = orderedActive.length - 1; i >= 0; i -= 1) {
		if (hasValidPacket(orderedActive[i].packet)) {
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
// LIBRA Batch Context Cutter + HypaPlus Process Variable Sync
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
	activeCut = cutIdx;
	activeCutChatKey = chatKey;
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
	// Map outgoing message memos + fallback index order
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
	// Compute contiguous prefix cutIndex for RisuAI `process` hook {{chat_index}}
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
// Multi-API runLLMModel Wrapper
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
// Multi-Provider Batch Embeddings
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
const embedAndStoreRecords = async (store, recs, cfg) => {
	if (!cfg?.embeddingEnabled || !recs.length) return 0;
	const profile = embeddingProfileKey(cfg);
	try {
		const vecs = await embedBatch(recs.map(buildEmbeddingInput), 'document', cfg, 30000);
		let stored = 0;
		for (let i = 0; i < recs.length; i += 1) {
			const q = quantizeVector(vecs[i]);
			if (!q) continue;
			store.vectorsById.set(recs[i].id, { profileKey: profile, ...q });
			markRecordDirty(store, recs[i].id, true);
			stored += 1;
		}
		return stored;
	} catch (_) { return 0; }
};
// 2-Source User Input Resolution & Hybrid Recall
const resolveUserInputAndContext = (messages, chat, preppedChatMsgs, cfg) => {
	const list = Array.isArray(messages) ? messages : [];
	const chatMsgs = Array.isArray(chat?.message) ? chat.message : [];
	const cleanList = Array.isArray(preppedChatMsgs) && preppedChatMsgs.length === chatMsgs.length
		? preppedChatMsgs.map((p, idx) => ({ role: extractMessageRole(chatMsgs[idx]), text: p.clean }))
		: chatMsgs.map(m => ({ role: extractMessageRole(m), text: applySourceFilter(extractMessageText(m), cfg) }));
	// Terminal assistant prefill index (non-provenance assistant at tail)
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
	// Scan outgoing messages for latest provenance user & explicit wrapper
	let latestProvUser = null;
	let latestWrapper = null;
	let fallbackUserIdx = -1;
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
			if (fallbackUserIdx < 0) fallbackUserIdx = i;
			if (!latestProvUser && hasChatProvenance(m)) {
				latestProvUser = { idx: i, text: applySourceFilter(raw, cfg) };
			}
		}
	}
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
	return { currentInput, contextQuery, targetUserMsgIdx, sourceKind, isOoc: isOocMessage(currentInput) };
};
const decodeCachedVector = (chatKey, recId, vEntry) => {
	if (!vEntry || !vEntry.q8) return null;
	const mk = `${chatKey}\u0000${recId}\u0000${vEntry.q8.slice(0, 16)}`;
	let dv = vectorMemo.get(mk);
	if (!dv) { dv = dequantizeVector(vEntry); if (dv) vectorMemo.set(mk, dv); }
	return dv;
};
const buildRecallContext = async (store, messages, cfgOverride = null, resolvedQuery = null) => {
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
	const queryText = resolvedQuery?.contextQuery || nonSystem.slice(-(clampInt(cfg.contextTurns, 1, 12, 4) * 2 + 1))
		.map(m => stripPlaceholders(stripPacketComments(typeof m.content === 'string' ? m.content : ''))).filter(Boolean).join('\n').slice(-4000);
	const visibleWindowText = nonSystem.slice(-Math.max(2, excludeRecent * 2))
		.map(m => (typeof m.content === 'string' ? m.content : '')).join('\n');
	const excludedLiveIds = new Set(excludeRecent > 0 ? store.manifest.activeChain.slice(-excludeRecent) : []);
	const candidates = active.filter(r => r.origin === 'inherited' || !excludedLiveIds.has(r.id));
	// Auto-backfill missing vectors lazily (up to 16) when embedding is enabled
	let queryVec = null;
	const curProfile = embeddingProfileKey(cfg);
	if (cfg.embeddingEnabled && curProfile && queryText.trim()) {
		const missingVecRecs = candidates.filter(r => store.vectorsById.get(r.id)?.profileKey !== curProfile).slice(0, 16);
		if (missingVecRecs.length) {
			await embedAndStoreRecords(store, missingVecRecs, cfg);
			await saveChatStore(store);
		}
		try { queryVec = await embedText(queryText, cfg.embeddingTimeoutMs, cfg); } catch (_) { queryVec = null; }
	}
	const turnSemanticSim = new Map();
	if (queryVec && curProfile) {
		for (const rec of candidates) {
			const vEntry = store.vectorsById.get(rec.id);
			if (vEntry?.profileKey === curProfile) {
				const dv = decodeCachedVector(store.chatKey, rec.id, vEntry);
				if (dv && dv.length === queryVec.length) {
					const sim = cosineSimilarity(queryVec, dv);
					if (sim > 0.15) turnSemanticSim.set(rec.id, sim);
				}
			}
		}
	}
	// Track A: Active Scene Head with computed Story Clock
	let headBlock = '';
	for (let i = active.length - 1; i >= 0; i -= 1) {
		const r = active[i], p = r.packet;
		if (hasValidPacket(p)) {
			const timeDisp = r.computedTime?.display || p.time || '-';
			const parts = [];
			if (p.loc || timeDisp !== '-' || p.cast?.length) parts.push(`LOC: ${p.loc || '-'} | TIME: ${timeDisp} | CAST: ${(p.cast || []).join(', ') || '-'}`);
			if (p.s) parts.push(`LATEST: ${p.s}`);
			if (parts.length) { headBlock = `[ACTIVE SCENE]\n${parts.join('\n')}`.slice(0, Math.floor(totalBudget * 0.22)); break; }
		}
	}
	// Blended time factor (HypaPlus StoryTime confidence + order distance)
	const latestSt = store.manifest.storyClock?.st || null;
	const totalCand = Math.max(1, candidates.length);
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
	// Track B: Hayaku 4-Axis Recall
	const axisDocs = [];
	for (let pos = 0; pos < candidates.length; pos += 1) {
		const rec = candidates[pos], p = rec.packet;
		if (!hasValidPacket(p)) continue;
		for (const axis of ['E', 'W', 'N', 'P']) {
			const items = p.axes?.[axis] || [];
			for (let j = 0; j < items.length; j += 1) {
				const it = items[j];
				axisDocs.push({
					id: `${rec.id}::${axis}::${j}`, recordId: rec.id, rec, turnIdx: rec.turnIdx, orderPos: pos,
					favorite: Boolean(rec.favorite), axis, key: it.key, normKey: normalizeKey(it.key),
					text: `${axis}: ${it.key} | ${it.text}`, rawLine: `${it.key} | ${it.text}`
				});
			}
		}
	}
	const axisBm25 = bm25ScoreDocs(axisDocs, queryText);
	const bm25Rank = new Map([...axisBm25.entries()].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i + 1]));
	const semRank = new Map([...turnSemanticSim.entries()].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i + 1]));
	const axisHitTurnIds = new Set();
	const selectedByAxis = { E: [], W: [], N: [], P: [] };
	const axisBudget = Math.floor((totalBudget - headBlock.length) * 0.48);
	let axisUsedChars = 0;
	const scoredAxis = axisDocs.map(doc => {
		const bScore = axisBm25.get(doc.id) || 0, sSim = turnSemanticSim.get(doc.recordId) || 0;
		let score = (queryVec && sSim > 0)
			? (1 / (60 + (semRank.get(doc.recordId) || 9999))) + (bScore > 0 ? 1 / (60 + (bm25Rank.get(doc.id) || 9999)) : 0)
			: bScore;
		if (score > 0 || doc.favorite) {
			score += 0.08 * timeDecayOf(doc.rec, doc.orderPos);
			if (doc.axis === 'P') score += 0.12;
			if (doc.favorite) score += 0.25;
		}
		return { ...doc, score };
	});
	for (const axis of ['E', 'W', 'N', 'P']) {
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
		}
	}
	const axisLines = [];
	for (const axis of ['E', 'W', 'N', 'P']) if (selectedByAxis[axis].length) { axisLines.push(`[${axis}]`); axisLines.push(...selectedByAxis[axis]); }
	const axisBlock = axisLines.length ? `[AXIS SUMMARY]\n${axisLines.join('\n')}` : '';
	// Track C: Flashback Raw Recall
	const rawDocs = candidates.map((rec, pos) => ({ id: rec.id, rec, pos, text: `${rec.cleanU}\n${rec.cleanA}`.trim() })).filter(d => d.text.length > 0);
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
	const remainingBudget = totalBudget - headBlock.length - axisBlock.length - 48;
	const rawExcerpts = [];
	let rawUsed = 0;
	const axisRefText = axisLines.join('\n');
	for (const hit of [...pinnedRaw, ...scoredRaw]) {
		if (remainingBudget - rawUsed < 240) break;
		const body = `${hit.rec.cleanU ? 'U: ' + hit.rec.cleanU : ''}\n${hit.rec.cleanA ? 'A: ' + hit.rec.cleanA : ''}`.trim();
		if (!hit.rec.favorite) {
			if (textOverlapRatio(body, visibleWindowText) >= 0.8) continue;
			if (axisRefText && body.length < 300 && textOverlapRatio(body, axisRefText) >= 0.8) continue;
		}
		const cap = Math.min(maxExcerptChars, remainingBudget - rawUsed - 24);
		const excerpt = body.length > cap ? `${body.slice(0, Math.max(120, cap - 3))}...` : body;
		const tTag = hit.rec.computedTime?.display ? ` · ${hit.rec.computedTime.display}` : '';
		const labelPrefix = `${hit.rec.favorite ? '★ ' : ''}${hit.rec.origin === 'inherited' ? 'Past' : `T${hit.rec.turnIdx + 1}`}${tTag}`;
		const formatted = `[${labelPrefix}]\n${excerpt}`;
		if (rawUsed + formatted.length > remainingBudget) continue;
		rawExcerpts.push(formatted);
		rawUsed += formatted.length + 2;
		scoresById[hit.id].selected = true;
	}
	const rawBlock = rawExcerpts.length ? `[PAST EPISODES]\n${rawExcerpts.join('\n\n')}` : '';
	const sections = [headBlock, axisBlock, rawBlock].filter(Boolean);
	const block = sections.length ? `<ARAYA_MEMORY>\n${sections.join('\n\n')}\n</ARAYA_MEMORY>` : '';
	return {
		block,
		stats: {
			mode: turnSemanticSim.size > 0 ? 'semantic_hybrid' : 'bm25_lexical',
			latencyMs: Date.now() - startedAt, totalChars: block.length, budgetChars: totalBudget,
			activeTurns: active.length, axisCount: Object.values(selectedByAxis).reduce((s, arr) => s + arr.length, 0),
			rawCount: rawExcerpts.length, block, scoresById,
			inputSource: resolvedQuery?.sourceKind || 'fallback'
		}
	};
};
// Maintenance Jobs
const cancelCurrentJob = () => { if (state.activeJob?.running) state.activeJob.cancelRequested = true; };
const runMaintenanceJob = async (kind, options = {}) => {
	if (state.activeJob?.running) throw new Error('이미 실행 중인 작업이 있습니다.');
	const scope = await resolveCurrentChatScope(true);
	const cfg = await getEffectiveCfg(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	const active = getActiveRecords(store);
	let targets = [];
	if (kind === 'cold_start') targets = active.filter(r => r.origin === 'live' && r.packet?.source === 'none');
	else if (kind === 'recover_missing') targets = active.filter(r => r.packet?.source === 'none' || r.packet?.partial === true);
	else if (kind === 'reanalyze') {
		if (options.targetId) {
			const single = active.find(r => r.id === options.targetId) || store.recordsById.get(options.targetId);
			targets = single ? [single] : [];
		} else targets = options.recentCount > 0 ? active.slice(-Number(options.recentCount)) : active.slice();
	} else if (kind === 'backfill_embeddings') {
		const curProfile = embeddingProfileKey(cfg);
		if (!curProfile) throw new Error('임베딩이 꺼져 있거나 설정되지 않았습니다.');
		targets = active.filter(r => store.vectorsById.get(r.id)?.profileKey !== curProfile);
	}
	const job = { kind, running: true, cancelRequested: false, done: 0, total: targets.length, failed: 0, currentTurnIdx: -1, lastError: '' };
	state.activeJob = job;
	const emitProgress = () => {
		if (typeof options.onProgress === 'function') try { options.onProgress({ ...job }); } catch (_) {}
		if (state.ui.open) renderUiBody();
	};
	emitProgress();
	try {
		if (kind === 'backfill_embeddings') {
			for (let i = 0; i < targets.length; i += 16) {
				if (job.cancelRequested || state.unloaded) break;
				const batch = targets.slice(i, i + 16);
				job.currentTurnIdx = batch[0].turnIdx; emitProgress();
				const stored = await embedAndStoreRecords(store, batch, cfg);
				job.done += stored; job.failed += (batch.length - stored);
				await saveChatStore(store, scope.label); emitProgress();
			}
		} else {
			for (const rec of targets) {
				if (job.cancelRequested || state.unloaded) break;
				job.currentTurnIdx = rec.turnIdx; emitProgress();
				try {
					const idx = active.indexOf(rec);
					let anchor = '';
					if (idx > 0 && hasValidPacket(active[idx - 1].packet)) {
						const p = active[idx - 1].packet;
						anchor = `LOC: ${p.loc || '-'} | TIME: ${active[idx - 1].computedTime?.display || p.time || '-'} | CAST: ${(p.cast || []).join(', ')}\nS: ${p.s || ''}`;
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
					if (cfg.embeddingEnabled) await embedAndStoreRecords(store, [rec], cfg);
					store.manifest.storyClock = computeStoryTimeline(getActiveRecords(store), cfg.storyAnchorDate, store.manifest.storyClockSeed);
					await saveChatStore(store, scope.label);
					job.done += 1;
				} catch (err) { job.failed += 1; job.lastError = String(err?.message || err); }
				emitProgress();
			}
		}
	} finally { job.running = false; emitProgress(); }
	return { ...job };
};
// JSON Backup & Migration
const exportChatBackup = async (options = {}) => {
	const scope = await resolveCurrentChatScope(true);
	const cfg = await getEffectiveCfg(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	const activeIds = new Set([...store.manifest.inheritedIds, ...store.manifest.activeChain]);
	const records = [...getActiveRecords(store)];
	if (options.includeDormant) for (const rec of store.recordsById.values()) if (!activeIds.has(rec.id)) records.push(rec);
	const vectors = {};
	if (options.includeVectors !== false) for (const rec of records) if (store.vectorsById.has(rec.id)) vectors[rec.id] = store.vectorsById.get(rec.id);
	return {
		schema: 'araya.backup.v1', version: PLUGIN_VERSION, exportedAt: new Date().toISOString(),
		sourceChatKey: scope.chatKey, sourceLabel: scope.label,
		storyClockSeed: store.manifest.storyClock || store.manifest.storyClockSeed || null,
		records, vectors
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
	if (mode === 'migrate' && payload.storyClockSeed) {
		store.manifest.storyClockSeed = payload.storyClockSeed;
		store.manifestDirty = true;
	}
	let imported = 0;
	for (const rawRec of payload.records) {
		if (!rawRec || !rawRec.id) continue;
		const rec = {
			...rawRec, favorite: Boolean(rawRec.favorite),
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
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	return { imported, mode, chatKey: scope.chatKey };
};
// RisuAI Hooks (model + main, 2-layer Context Cut & Packet Sanitization)
const isModelRequest = requestType => {
	const r = String(requestType ?? '').trim().toLowerCase();
	return r === 'model' || r === 'main';
};
const recordIgnored = requestType => {
	const k = String(requestType ?? '').trim().toLowerCase() || 'empty';
	state.stats.ignoredRequests[k] = (state.stats.ignoredRequests[k] || 0) + 1;
};
const cleanMessageContent = (content, opts = {}) => {
	const stripAll = opts.stripArtifacts !== false, stripPh = opts.stripPlaceholder === true;
	let removed = 0;
	const cleanStr = s => {
		let out = s;
		if (stripAll) { const r = stripArayaContextArtifacts(out); out = r.text; removed += r.removedCount; }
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
		const res = cleanMessageContent(m.content, opts);
		strippedCount += res.removed;
		const isEmptyStr = typeof res.content === 'string' && !res.content.trim();
		const isEmptyArr = Array.isArray(res.content) && res.content.length === 0;
		if (m.role === 'system' && res.removed > 0 && (isEmptyStr || isEmptyArr)) continue;
		out.push(res.content === m.content ? m : { ...m, content: res.content });
	}
	return { messages: out, strippedCount };
};
const injectIntoMessages = (messages, memoryBlock, packetGuide, cfg = state.cfg, targetUserIdx = -1, cutInfo = null) => {
	// 2nd-layer cutter enforcement: drop outgoing messages marked removed by LIBRA batch cutter
	const cutRemoved = cutInfo?.removedSet;
	const cutBlocked = cutInfo?.blockedSet;
	const filteredMsgs = cutRemoved?.size
		? messages.filter(m => {
				const memo = typeof m?.memo === 'string' ? m.memo.trim() : '';
				return !(memo && cutRemoved.has(memo) && !cutBlocked?.has(memo));
			})
		: messages;
	const sanitized = sanitizeOutgoingMessages(filteredMsgs, { stripArtifacts: cfg.cleanContextPackets !== false, stripPlaceholder: false });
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
	try {
		return await withTimeout((async () => {
			const scope = await resolveCurrentChatScope(false);
			const cfg = await getEffectiveCfg(scope.chatKey);
			if (!cfg.enabled) return sanitizeOutgoingMessages(list).messages;
			state.stats.handledModelRequests += 1;
			const store = await loadChatStore(scope.chatKey);
			const { preppedChatMsgs } = await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
			const cutInfo = await evaluateContextCut(store, scope.chat, list, cfg);
			const resolvedQuery = resolveUserInputAndContext(list, scope.chat, preppedChatMsgs, cfg);
			const recall = await buildRecallContext(store, list, cfg, resolvedQuery);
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
const processLatestTurnPostCommit = async (preloadedScope = null) => {
	if (state.unloaded || state.inFlightSelfLlm) return;
	const scope = preloadedScope || await resolveCurrentChatScope(false);
	const cfg = await getEffectiveCfg(scope.chatKey);
	if (!cfg.enabled) return;
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, cfg, scope);
	const active = getActiveRecords(store);
	const latest = active[active.length - 1];
	if (!latest || latest.origin !== 'live') return;
	const needLlm = (cfg.packetMode === 'llm' && latest.packet?.source === 'none') ||
		(cfg.packetMode === 'inline' && cfg.autoFallbackLlm && (latest.packet?.source === 'none' || latest.packet?.partial === true));
	const needEmb = cfg.embeddingEnabled && store.vectorsById.get(latest.id)?.profileKey !== embeddingProfileKey(cfg);
	if (!needLlm && !needEmb && lastProcessedHead.get(scope.chatKey) === latest.id) return;
	lastProcessedHead.set(scope.chatKey, latest.id);
	if (needLlm) {
		try {
			const prev = active.length > 1 ? active[active.length - 2] : null;
			const anchor = prev && hasValidPacket(prev.packet)
				? `LOC: ${prev.packet.loc || '-'} | TIME: ${prev.computedTime?.display || prev.packet.time || '-'}\nS: ${prev.packet.s || ''}` : '';
			const txt = await callHostLLM(buildLlmPacketMessages(latest, anchor, cfg), { cfg });
			const parsed = parseFlatPacket(txt, { source: 'llm', allowBare: true });
			if (hasValidPacket(parsed)) {
				latest.packet = parsed; latest.updatedAt = Date.now();
				markRecordDirty(store, latest.id, false);
				store.manifest.storyClock = computeStoryTimeline(getActiveRecords(store), cfg.storyAnchorDate, store.manifest.storyClockSeed);
			}
		} catch (_) {}
	}
	if (needEmb) await embedAndStoreRecords(store, [latest], cfg);
	await saveChatStore(store, scope.label);
};
const handleAfterRequest = async (content = '', requestType = '') => {
	if (state.unloaded) return content;
	if (!isModelRequest(requestType) || state.inFlightSelfLlm) { recordIgnored(requestType); return content; }
	Promise.resolve().then(() => processLatestTurnPostCommit()).catch(() => {});
	return content;
};
const handleChatOutput = async arg => {
	if (state.unloaded || state.inFlightSelfLlm) return;
	let preloaded = null;
	if (arg && arg.chat && arg.char) {
		rememberChar(arg.char, arg.chat.id);
		preloaded = {
			chatKey: makeChatKey(arg.char, arg.chat, arg.characterIndex || 0, arg.chatIndex || 0),
			label: `${arg.char.name || 'Character'} #${(Number(arg.chatIndex) || 0) + 1}`,
			chat: arg.chat, char: liteChar(arg.char)
		};
	}
	await processLatestTurnPostCommit(preloaded).catch(() => {});
};
const scrubPacketForDisplay = content => typeof content === 'string' ? stripPacketComments(content) : content;
const CUT_COND = `{{or::{{equal::{{getvar::${CUT_VAR}}}::null}}::{{greater_equal::{{chat_index}}::{{getvar::${CUT_VAR}}}}}}}`;
const handleProcessScript = content => {
	if (state.unloaded || !state.cfg.enabled || typeof content !== 'string') return content;
	let out = state.cfg.cleanContextPackets !== false ? stripPacketComments(content) : content;
	if (activeCut > 0) {
		out = cutMode === 'var'
			? `{{#if ${CUT_COND}}}\n${out}\n{{/if}}`
			: `{{#if {{greater_equal::{{chat_index}}::${activeCut}}}}}\n${out}\n{{/if}}`;
	}
	return out;
};
// UI (viewer / regex / settings)
const ensureUiStyle = doc => {
	if (doc.getElementById('araya-style')) return;
	const st = doc.createElement('style');
	st.id = 'araya-style';
	const R = `#${UI_ROOT_ID}`;
	st.textContent = `${R}{position:fixed;inset:0;z-index:99999;background:rgba(10,12,18,.94);color:#e6eaf2;font-family:system-ui,-apple-system,sans-serif;font-size:13px;display:flex;flex-direction:column}` +
		`${R} .ah{display:flex;align-items:center;justify-content:space-between;padding:10px 16px;background:#141925;border-bottom:1px solid #263044}` +
		`${R} .at{display:flex;gap:6px;padding:8px 16px;background:#10141e;border-bottom:1px solid #222b3d}` +
		`${R} .atb{padding:6px 12px;border-radius:6px;border:1px solid #2c364d;background:#192030;color:#b8c2d6;cursor:pointer}` +
		`${R} .atb.on{background:#3556b8;color:#fff;border-color:#4b72e0}` +
		`${R} .ll-body{flex:1;overflow:auto;padding:14px 16px;max-width:980px;width:100%;margin:0 auto;box-sizing:border-box}` +
		`${R} .ac{background:#161c29;border:1px solid #263147;border-radius:8px;padding:12px;margin-bottom:10px}` +
		`${R} .ar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px}` +
		`${R} .sb{justify-content:space-between}${R} .ak{display:block;margin:4px 0;font-size:12px}${R} hr{border-color:#242e42}` +
		`${R} input,${R} select,${R} textarea{background:#0e121b;color:#e6eaf2;border:1px solid #2d3850;border-radius:5px;padding:6px 8px;font-size:12px}` +
		`${R} button{background:#24304a;color:#e6eaf2;border:1px solid #38496e;border-radius:5px;padding:6px 10px;font-size:12px;cursor:pointer}` +
		`${R} button.pri{background:#3556b8;border-color:#4b72e0}${R} button.warn{background:#7d2e3a;border-color:#a33d4c}` +
		`${R} .ab{display:inline-block;padding:2px 6px;border-radius:4px;font-size:11px;background:#222c40;color:#9fb2d9;margin-right:4px}` +
		`${R} .ab.hit{background:#244c3c;color:#9de8c7}` +
		`${R} pre{background:#0b0e16;padding:10px;border-radius:6px;overflow:auto;white-space:pre-wrap;font-size:12px;border:1px solid #20283a}` +
		`${R} details{margin-top:6px}${R} summary{cursor:pointer;color:#9fb2d9;font-size:12px}` +
		`#araya-toast-root{position:fixed;right:18px;bottom:18px;display:flex;flex-direction:column;gap:6px;z-index:100001;pointer-events:none}` +
		`.ato{padding:9px 14px;border-radius:8px;background:#1c2538;border-left:3px solid #4b72e0;color:#fff;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.4)}` +
		`.ato.err{border-left-color:#e05668}`;
	doc.head?.appendChild(st);
};
const showToast = (msg, kind = 'ok') => {
	const doc = getDoc(), root = doc?.getElementById('araya-toast-root');
	if (!root) return;
	const el = doc.createElement('div');
	el.className = `ato ${kind}`; el.textContent = String(msg);
	root.appendChild(el);
	setTimeout(() => { try { el.remove?.(); } catch (_) {} }, 2600);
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
const renderUiBody = async () => {
	const doc = getDoc(), root = doc?.getElementById(UI_ROOT_ID), bodyEl = root?.querySelector('.ll-body');
	if (!bodyEl) return;
	const scope = await resolveCurrentChatScope(true);
	const effCfg = await getEffectiveCfg(scope.chatKey);
	const chatOv = await loadChatOverride(scope.chatKey);
	const store = await loadChatStore(scope.chatKey);
	await syncLiveChat(store, scope.chat, scope.label, effCfg, scope);
	const activeSet = new Set([...store.manifest.inheritedIds, ...store.manifest.activeChain]);
	const allRecords = [...store.recordsById.values()], activeRecords = getActiveRecords(store);
	const missingCount = activeRecords.filter(r => r.packet?.source === 'none' || r.packet?.partial).length;
	const curProfile = embeddingProfileKey(effCfg);
	const vecCount = activeRecords.filter(r => store.vectorsById.get(r.id)?.profileKey === curProfile && curProfile).length;
	const estKb = Math.round((JSON.stringify(allRecords).length + JSON.stringify([...store.vectorsById.values()]).length) / 1024);
	root.querySelectorAll('.atb').forEach(btn => btn.classList.toggle('on', btn.dataset.tab === state.ui.activeTab));
	const ab = (t, c = '') => `<span class="ab${c ? ' ' + c : ''}">${escHtml(t)}</span>`;
	const chk = (id, on, lbl) => `<label><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${lbl}</label>`;
	const num = (id, v, lbl, w = 60) => `<label>${lbl} <input id="${id}" type="number" value="${v}" style="width:${w}px"></label>`;
	const b = (act, lbl, cls = '', ex = '') => `<button${cls ? ` class="${cls}"` : ''} data-act="${act}"${ex}>${lbl}</button>`;
	if (state.ui.activeTab === 'viewer') {
		const q = state.ui.searchQuery.trim().toLowerCase();
		const scoreMap = state.stats.lastRecall?.chatKey === scope.chatKey ? (state.stats.lastRecall?.scoresById || {}) : {};
		const filtered = allRecords.filter(r => {
			const isAct = activeSet.has(r.id), fm = state.ui.filterMode;
			if (fm === 'active' && !isAct) return false;
			if (fm === 'fav' && (!isAct || !r.favorite)) return false;
			if (fm === 'missing' && (!isAct || (r.packet?.source !== 'none' && !r.packet?.partial))) return false;
			if (fm === 'inherited' && r.origin !== 'inherited') return false;
			if (fm === 'dormant' && isAct) return false;
			if (q && !`${r.cleanU}\n${r.cleanA}\n${r.packet?.s || ''}\n${r.packet?.loc || ''}\n${r.computedTime?.display || ''}`.toLowerCase().includes(q)) return false;
			return true;
		}).sort((a, b2) => (a.turnIdx - b2.turnIdx) || ((a.updatedAt || 0) - (b2.updatedAt || 0)));
		const rowsHtml = filtered.slice(-80).reverse().map(r => {
			const isAct = activeSet.has(r.id), p = r.packet || emptyPacket('none'), expanded = state.ui.expandedId === r.id, sc = scoreMap[r.id];
			const tLabel = r.computedTime?.display || p.time || '', eid = escHtml(r.id);
			const badge = `${isAct ? '활성' : '비활성'} · ${r.origin === 'inherited' ? '인계' : `T${r.turnIdx + 1}`}${tLabel ? ` · ${tLabel}` : ''} · ${p.source}${p.partial ? '(부분)' : ''}`;
			const axesHtml = ['E', 'W', 'N', 'P'].map(ax => (p.axes?.[ax] || []).map(it => `<div>${ab(ax)}<b>${escHtml(it.key)}</b> | ${escHtml(it.text)}</div>`).join('')).join('');
			return `<div class="ac"><div class="ar sb"><div>${b('toggle-fav', r.favorite ? '★' : '☆', '', ` data-id="${eid}"`)}${ab(badge)}${sc?.selected ? ab(`주입 (${sc.score})`, 'hit') : ''}<b>${escHtml(p.s || r.cleanU.slice(0, 60) || '(요약 없음)')}</b></div><div>${b('toggle', expanded ? '접기' : '상세', '', ` data-id="${eid}"`)}${b('reanalyze-one', '재분석', '', ` data-id="${eid}"`)}${b('del-one', '삭제', 'warn', ` data-id="${eid}"`)}</div></div>${expanded ? `<div class="ak"><div>${ab('LOC')}${escHtml(p.loc || '-')} ${ab('TIME')}${escHtml(tLabel || '-')} ${ab('CAST')}${escHtml((p.cast || []).join(', ') || '-')}</div><div style="margin:6px 0">${axesHtml || '<span style="opacity:.7">추출된 축 없음</span>'}</div><pre>U: ${escHtml(r.cleanU)}\n\nA: ${escHtml(r.cleanA)}</pre></div>` : ''}</div>`;
		}).join('');
		const lr = state.stats.lastRecall, job = state.activeJob;
		const filterBtns = ['active:활성', 'fav:★고정', 'missing:누락', 'inherited:인계', 'dormant:비활성'].map(pair => {
			const [k, lbl] = pair.split(':');
			return b('filter', lbl, state.ui.filterMode === k ? 'pri' : '', ` data-val="${k}"`);
		}).join('');
		bodyEl.innerHTML = `<div class="ac"><div class="ar">${ab(scope.label)}${ab('시각:' + (store.manifest.storyClock?.display || '-'))}${ab('활성:' + activeRecords.length)}${ab('누락:' + missingCount)}${ab('비활성:' + store.manifest.dormantCount)}${ab('벡터:' + vecCount)}${ab('컷:' + (store.manifest.cutter?.omittedCount || 0))}${ab(estKb + 'KB')}</div><div class="ar">${b('job', '콜드스타트', 'pri', ' data-kind="cold_start"')}${b('job', `누락복구(${missingCount})`, '', ' data-kind="recover_missing"')}${b('job', '최근5턴 재분석', '', ' data-kind="reanalyze-recent"')}${b('job', '전체 재분석', '', ' data-kind="reanalyze-all"')}${b('prune-dormant', `분기정리(${store.manifest.dormantCount})`, 'warn')}${b('clear-emb-cache', '벡터캐시 비우기')}</div><div class="ar">${b('export-file', 'JSON 백업', 'pri')}${b('pick-file-migrate', '파일 이사 (inherited)')}${b('pick-file-restore', '파일 복원 (restore)')}<input type="file" id="ll-import-file" accept=".json" style="display:none"></div>${job ? `<div class="ar">${ab(job.kind)}<span>${job.running ? '진행' : '완료'}: ${job.done}/${job.total} (실패 ${job.failed})</span>${job.lastError ? `<span style="color:#ff8b94">${escHtml(job.lastError)}</span>` : ''}${job.running ? b('cancel-job', '중단', 'warn') : ''}</div>` : ''}<details><summary>리콜·게이트 진단 (${lr ? `${lr.mode} · ${lr.totalChars}/${lr.budgetChars}자 · 정리 ${lr.strippedArtifacts || 0}` : '대기'})</summary><div class="ar" style="margin-top:6px">${ab('처리:' + state.stats.handledModelRequests)}${ab('무시:' + JSON.stringify(state.stats.ignoredRequests))}${lr ? ab(lr.inputSource) + ab(lr.latencyMs + 'ms') + ab(`축${lr.axisCount}·원문${lr.rawCount}`) : ''}</div>${lr ? `<pre>${escHtml(lr.block || '(없음)')}</pre>` : ''}</details><div class="ar" style="margin-top:8px">${filterBtns}<input id="ll-search" placeholder="검색..." value="${escHtml(state.ui.searchQuery)}" style="flex:1;min-width:160px"></div></div>${rowsHtml || '<div class="ac">표시할 기억이 없습니다.</div>'}`;
	} else if (state.ui.activeTab === 'regex') {
		const reg = await collectRegexEntries(scope, store, effCfg), offSet = new Set(store.manifest.regexOff || []);
		const grp = (title, src, list) => !list.length ? '' : `<div class="ac"><b>${escHtml(title)} (${list.length})</b>` + list.map(e => `<label class="ak"><input type="checkbox" data-rx="${escHtml(regexKey(src, e))}" ${!offSet.has(regexKey(src, e)) ? 'checked' : ''}> <b>${escHtml(e.comment || '(무제)')}</b> <code>${escHtml(e.in.slice(0, 60))}</code></label>`).join('') + '</div>';
		bodyEl.innerHTML = `<div class="ac"><div class="ar">${chk('rx-useChar', effCfg.useCharRegex, '캐릭터 정규식')}${chk('rx-useMod', effCfg.useModuleRegex, '모듈 정규식')}${b('refresh-mod-rx', '모듈 새로고침')}</div><div class="ar">${b('pick-chat-rx', '정규식 JSON 업로드')}${reg.chatUpload ? b('clear-chat-rx', '초기화', 'warn') : ''}<input type="file" id="ll-rx-file" accept=".json" style="display:none"></div></div>${grp(reg.chatUpload ? '채팅방 정규식' : '캐릭터 editprocess', reg.charSrc, reg.charList)}${grp('모듈 editprocess', 'module', reg.modList)}${!reg.charList.length && !reg.modList.length ? '<div class="ac">적용된 editprocess 정규식이 없습니다.</div>' : ''}`;
	} else if (state.ui.activeTab === 'settings') {
		const isChatScope = state.ui.scope === 'chat', c = isChatScope ? effCfg : state.cfg, ovCount = Object.keys(chatOv).length;
		const scopeKey = isChatScope ? `chat:${scope.chatKey}` : 'global';
		const effRules = resolveEffectiveSourceRules(c);
		if (!state.ui.srDraft || state.ui.srDraft.scopeKey !== scopeKey) {
			const rows = [];
			for (const act of ['ignoredTags', 'unwrapTags', 'sourceTags']) {
				for (const e of effRules[act]) rows.push(typeof e === 'object' ? { custom: true, value: '', open: e.open, close: e.close, action: act, control: null } : { custom: false, value: e, open: '', close: '', action: act, control: null });
			}
			for (const ctrl of effRules.controls) {
				const cf = SOURCE_CONTROL_FORMS[ctrl];
				if (cf) rows.push({ custom: true, value: '', open: cf.open, close: cf.close, action: 'ignoredTags', control: ctrl });
			}
			rows.push({ custom: false, value: '', open: '', close: '', action: 'ignoredTags', control: null });
			state.ui.srDraft = { scopeKey, rows };
		}
		const opts = (arr, cur) => arr.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l || v}</option>`).join('');
		const actOpts = [['ignoredTags', '내용 전체 제외'], ['unwrapTags', '태그만 제거'], ['sourceTags', '이 안만 분석']];
		const srRowsHtml = state.ui.srDraft.rows.map((r, i) => `<div class="ar" style="border-bottom:1px solid #20283a;padding-bottom:6px">${r.custom ? `<input data-sr-open="${i}" placeholder="시작 표식" value="${escHtml(r.open)}" style="width:130px"><input data-sr-close="${i}" placeholder="끝 표식 (비우면 단일)" value="${escHtml(r.close)}" style="width:130px">` : `<input data-sr-val="${i}" placeholder="예: decoration 또는 <decoration>예시</decoration>" value="${escHtml(r.value)}" style="flex:1;min-width:190px">`}<label><input type="checkbox" data-sr-custom="${i}" ${r.custom ? 'checked' : ''}> 시작·끝 표식</label><select data-sr-act="${i}">${opts(actOpts, r.action)}</select>${r.control ? ab(SOURCE_CONTROL_FORMS[r.control]?.label || r.control) : ''}${b('sr-del', '삭제', 'warn', ` data-idx="${i}"`)}</div>`).join('');
		const pv = state.ui.srPreview, sc = state.ui.srScan;
		const pvHtml = pv ? `<div class="ak">${ab(pv.label || '미리보기')}${pv.warnings?.length ? `<span style="color:#ff8b94">${escHtml(pv.warnings.join(' '))}</span>` : ''}<pre>${escHtml(pv.text || '(분석할 내용 없음)')}</pre></div>` : '';
		const scHtml = Array.isArray(sc) ? `<div class="ak">${sc.length ? sc.map(it => `<div class="ar" style="margin:3px 0">${ab(it.name)}${it.hint ? ab(it.hint) : ''}<span>${it.messages}건(${it.count}회)</span>${it.action ? ab(actOpts.find(x => x[0] === it.action)?.[1] || it.action, 'hit') : b('sr-quick', '+제외', '', ` data-name="${escHtml(it.name)}"`)}<code style="opacity:.8">${escHtml(it.example)}</code></div>`).join('') : '<span>발견된 태그·표식이 없습니다.</span>'}</div>` : '';
		const srHelp = `<details><summary>규칙 사용 방법</summary><div class="ak">태그 이름(예: original), 여는 태그 또는 XML 예시를 입력하세요. 표준 태그는 닫는 태그를 자동 탐색합니다. [START]…[END]처럼 태그가 아닌 표식은 ‘시작·끝 표식’을 켜고 시작·끝 표식을 입력하세요. 적용 순서는 ‘이 안만 분석 → 내용 전체 제외 → 태그만 제거’이며 불완전·중복 선택 시 전체 본문을 유지합니다.</div></details>`;
		const srHtml = `<div class="ak"><b>원문 분석 규칙 (LIBRA)</b> <small style="opacity:.75">${escHtml(state.ui.srStatus || '기존 기억은 유지되며 필요한 턴만 재분석하세요.')}</small></div>${srRowsHtml}<div class="ar">${b('sr-add', '+ 규칙 추가')}${b('sr-apply', '규칙 적용', 'pri')}${b('sr-preview', '현재 채팅 미리보기')}${b('sr-scan', '채팅에서 태그 찾기')}${b('sr-reset', '기본값 복원')}</div>${pvHtml}${scHtml}${srHelp}`;
		bodyEl.innerHTML = `<div class="ac"><div class="ar">${ab('범위')}${b('set-scope', '전역', !isChatScope ? 'pri' : '', ' data-val="global"')}${b('set-scope', `현재 채팅 (${ovCount})`, isChatScope ? 'pri' : '', ' data-val="chat"')}${isChatScope && ovCount ? b('clear-chat-cfg', '채팅 설정 초기화', 'warn') : ''}</div><div class="ar">${chk('cfg-enabled', c.enabled, '활성화')}${chk('cfg-cleanContextPackets', c.cleanContextPackets !== false, '패킷 정리')}</div><div class="ar"><label>방식 <select id="cfg-packetMode">${opts([['inline', 'inline (본 응답)'], ['llm', 'llm (runLLMModel)']], c.packetMode)}</select></label>${c.packetMode === 'inline' ? chk('cfg-autoFallbackLlm', c.autoFallbackLlm, '누락 LLM 보충') : ''}<label>언어 <select id="cfg-packetLang">${opts(['source', 'ko', 'en', 'ja', 'zh'].map(x => [x, x]), c.packetLang)}</select></label></div><div class="ar"><label>LLM mode <select id="cfg-llmMode">${opts(['otherAx', 'translate', 'memory', 'emotion', 'model', 'custom'].map(x => [x, x]), c.llmMode)}</select></label>${c.llmMode === 'custom' ? `<input id="cfg-llmCustomMode" placeholder="custom mode" value="${escHtml(c.llmCustomMode)}" style="width:120px">` : ''}<label>기준일 <input id="cfg-storyAnchorDate" placeholder="YYYY-MM-DD" value="${escHtml(c.storyAnchorDate)}" style="width:120px"></label></div><details><summary>고급 LLM (staticModel / allowPlugins)</summary><div class="ar" style="margin-top:6px"><input id="cfg-llmStaticModel" placeholder="staticModel" value="${escHtml(c.llmStaticModel)}" style="width:170px">${chk('cfg-llmAllowPlugins', c.llmAllowPlugins, 'allowPlugins')}</div></details><hr><div class="ar">${num('cfg-totalBudgetChars', c.totalBudgetChars, '예산(자)', 80)}${num('cfg-maxItemsPerAxis', c.maxItemsPerAxis, '축 상한')}${num('cfg-contextTurns', c.contextTurns, '문맥 턴')}${num('cfg-excludeRecentTurns', c.excludeRecentTurns, '제외 턴')}</div><hr>${srHtml}<hr><div class="ar">${chk('cfg-contextCutterEnabled', c.contextCutterEnabled, 'process 컷')}${num('cfg-contextCutterMaxTokens', c.contextCutterMaxTokens, '임계 토큰', 80)}${num('cfg-contextCutterTrimPercent', c.contextCutterTrimPercent, '비율%', 55)}${num('cfg-contextCutterPreserveMessages', c.contextCutterPreserveMessages, '보호 수', 55)}${chk('cfg-contextCutterOnlyMemorized', c.contextCutterOnlyMemorized, '기억된 턴만')}</div><hr><div class="ar">${chk('cfg-embeddingEnabled', c.embeddingEnabled, '임베딩')}<label>제공자 <select id="cfg-embeddingProvider">${opts([['openai', 'OpenAI'], ['voyage', 'Voyage'], ['voyage-context', 'Voyage Ctx']], c.embeddingProvider)}</select></label>${b('test-embed', '연결 테스트')}</div><div class="ar"><input id="cfg-embeddingUrl" placeholder="Embedding URL" value="${escHtml(c.embeddingUrl)}" style="flex:2;min-width:220px"><input id="cfg-embeddingModel" placeholder="Model" value="${escHtml(c.embeddingModel)}" style="flex:1;min-width:130px">${num('cfg-embeddingDims', c.embeddingDims, 'Dims', 70)}</div><div class="ar"><input id="cfg-embeddingKey" type="password" placeholder="API Key" value="${escHtml(c.embeddingKey)}" style="flex:1">${b('save-cfg', '저장', 'pri')}</div></div>`;
	}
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
const handleUiClick = async e => {
	const btn = e.target?.closest?.('button[data-act]');
	if (!btn) return;
	const act = btn.dataset.act, root = getDoc()?.getElementById(UI_ROOT_ID);
	const $ = id => root?.querySelector(`#${id}`);
	if (act === 'close') return closeUI();
	if (act === 'cancel-job') return cancelCurrentJob();
	if (act === 'pick-chat-rx') return $('#ll-rx-file')?.click?.();
	if (act === 'pick-file-migrate' || act === 'pick-file-restore') {
		state.ui.pendingFileMode = act === 'pick-file-migrate' ? 'migrate' : 'restore';
		return $('#ll-import-file')?.click?.();
	}
	if (act === 'reanalyze-one') { runMaintenanceJob('reanalyze', { targetId: btn.dataset.id }).catch(err => showToast(`재분석 오류: ${err.message}`, 'err')); return; }
	if (act === 'job') {
		const k = btn.dataset.kind;
		(k === 'reanalyze-recent' ? runMaintenanceJob('reanalyze', { recentCount: 5 }) : runMaintenanceJob(k === 'reanalyze-all' ? 'reanalyze' : k, {}))
			.catch(err => showToast(`작업 오류: ${err.message}`, 'err'));
		return;
	}
	const scope = await resolveCurrentChatScope(false);
	if (act === 'tab' || act === 'filter' || act === 'set-scope' || act === 'toggle') {
		if (act === 'tab') state.ui.activeTab = btn.dataset.tab;
		else if (act === 'filter') state.ui.filterMode = btn.dataset.val;
		else if (act === 'set-scope') { state.ui.scope = btn.dataset.val; state.ui.srDraft = null; state.ui.srPreview = null; state.ui.srScan = null; }
		else state.ui.expandedId = state.ui.expandedId === btn.dataset.id ? '' : btn.dataset.id;
		return renderUiBody();
	}
	if (act === 'clear-chat-cfg') { await clearChatCfg(scope.chatKey); state.ui.srDraft = null; showToast('이 채팅방 설정을 초기화했습니다.'); return renderUiBody(); }
	if (act === 'refresh-mod-rx') { await loadModuleRegex(scope.chatKey, scope.char, scope.chat, true); showToast('모듈 정규식을 새로고침했습니다.'); return renderUiBody(); }
	if (act === 'export-file') {
		const data = await exportChatBackup({ includeDormant: false, includeVectors: true });
		const ok = downloadJsonFile(`araya_backup_${scope.chatKey}.json`, data);
		showToast(ok ? `JSON 백업 완료 (${data.records.length}턴)` : '다운로드 차단됨', ok ? 'ok' : 'err');
		return;
	}
	if (act === 'sr-add' && state.ui.srDraft) {
		state.ui.srDraft.rows.push({ custom: false, value: '', open: '', close: '', action: 'ignoredTags', control: null });
		return renderUiBody();
	}
	if (act === 'sr-del' && state.ui.srDraft) {
		state.ui.srDraft.rows.splice(Number(btn.dataset.idx), 1);
		if (!state.ui.srDraft.rows.length) state.ui.srDraft.rows.push({ custom: false, value: '', open: '', close: '', action: 'ignoredTags', control: null });
		state.ui.srStatus = '변경한 규칙을 적용해 주세요.';
		return renderUiBody();
	}
	if (act === 'sr-reset') {
		const def = defaultSourceRules();
		const patch = { sourceRules: def, filterTags: def.ignoredTags.join(', ') };
		if (state.ui.scope === 'chat') await saveChatCfg(scope.chatKey, patch); else await saveCfg(patch);
		state.ui.srDraft = null; state.ui.srPreview = null; state.ui.srStatus = '기본 규칙으로 복원했습니다.';
		return renderUiBody();
	}
	if (act === 'sr-quick' && state.ui.srDraft) {
		const nm = btn.dataset.name;
		const rows = state.ui.srDraft.rows.filter(r => r.custom ? (r.open.trim() || r.close.trim()) : r.value.trim());
		if (nm?.startsWith('@') && SOURCE_CONTROL_FORMS[nm.slice(1)]) {
			const k = nm.slice(1), cf = SOURCE_CONTROL_FORMS[k];
			rows.push({ custom: true, value: '', open: cf.open, close: cf.close, action: 'ignoredTags', control: k });
		} else if (nm) rows.push({ custom: false, value: nm, open: '', close: '', action: 'ignoredTags', control: null });
		rows.push({ custom: false, value: '', open: '', close: '', action: 'ignoredTags', control: null });
		state.ui.srDraft.rows = rows; state.ui.srStatus = '변경한 규칙을 적용해 주세요.';
		return renderUiBody();
	}
	if (act === 'sr-apply') {
		try {
			const sr = draftToSourceRules(state.ui.srDraft?.rows);
			const patch = { sourceRules: sr, filterTags: sr.ignoredTags.filter(x => typeof x === 'string').join(', ') };
			if (state.ui.scope === 'chat') await saveChatCfg(scope.chatKey, patch); else await saveCfg(patch);
			state.ui.srDraft = null; state.ui.srStatus = '규칙을 적용했습니다. 기존 기억은 유지됩니다.';
			showToast('원문 분석 규칙을 적용했습니다.');
		} catch (err) { showToast(`규칙 오류: ${err.message}`, 'err'); }
		return renderUiBody();
	}
	if (act === 'sr-preview' || act === 'sr-scan') {
		const msgs = (Array.isArray(scope.chat?.message) ? scope.chat.message : []).map(extractMessageText).filter(Boolean);
		try {
			const sr = draftToSourceRules(state.ui.srDraft?.rows);
			if (act === 'sr-scan') { state.ui.srScan = scanChatSourceTags(msgs, sr); }
			else if (!msgs.length) { state.ui.srPreview = { label: '채팅 비어 있음', text: '', warnings: [] }; }
			else {
				const last = stripPacketComments(msgs[msgs.length - 1]);
				const pj = projectSourceRules(last, sr);
				state.ui.srPreview = { label: `최근 메시지 #${msgs.length}`, text: pj.text.replace(/\r\n/g, '\n').trim(), warnings: pj.warnings };
			}
		} catch (err) { showToast(`규칙 확인 필요: ${err.message}`, 'err'); }
		return renderUiBody();
	}
	const store = await loadChatStore(scope.chatKey);
	if (act === 'toggle-fav') {
		const rec = store.recordsById.get(btn.dataset.id);
		if (rec) { rec.favorite = !rec.favorite; markRecordDirty(store, rec.id, false); await saveChatStore(store, scope.label); }
		return renderUiBody();
	}
	if (act === 'del-one') {
		const id = btn.dataset.id, cid = store.manifest.recordToChunk[id];
		if (cid !== undefined) { store.dirtyChunks.add(cid); if (store.vectorsById.has(id)) store.dirtyVecChunks.add(cid); }
		delete store.manifest.recordToChunk[id];
		store.manifest.inheritedIds = store.manifest.inheritedIds.filter(x => x !== id);
		store.manifest.activeChain = store.manifest.activeChain.filter(x => x !== id);
		store.recordsById.delete(id); store.vectorsById.delete(id); store.manifestDirty = true;
		await saveChatStore(store, scope.label); showToast('기억을 삭제했습니다.'); return renderUiBody();
	}
	if (act === 'prune-dormant') { showToast(`비활성 분기 ${await pruneDormantInStore(store, 0)}건을 정리했습니다.`); return renderUiBody(); }
	if (act === 'clear-emb-cache') {
		for (const cid of store.manifest.chunkIds) store.dirtyVecChunks.add(cid);
		store.vectorsById.clear(); vectorMemo.clear(); queryEmbCache.clear(); store.manifestDirty = true;
		await saveChatStore(store, scope.label); showToast('임베딩 캐시를 비웠습니다.'); return renderUiBody();
	}
	if (act === 'clear-chat-rx') {
		store.manifest.chatRegex = []; store.manifestDirty = true; await saveChatStore(store, scope.label);
		showToast('채팅방 정규식을 초기화했습니다.'); return renderUiBody();
	}
	if (act === 'save-cfg' || act === 'test-embed') {
		const qVal = id => $(id)?.value, qChk = id => Boolean($(id)?.checked);
		const urlVal = qVal('cfg-embeddingUrl'), modelVal = qVal('cfg-embeddingModel');
		let sr = undefined;
		if (state.ui.srDraft) {
			try { sr = draftToSourceRules(state.ui.srDraft.rows); }
			catch (err) { showToast(`원문 규칙 오류: ${err.message}`, 'err'); return; }
		}
		const patch = {
			enabled: qChk('cfg-enabled'), cleanContextPackets: qChk('cfg-cleanContextPackets'),
			packetMode: qVal('cfg-packetMode'), autoFallbackLlm: $('cfg-autoFallbackLlm') ? qChk('cfg-autoFallbackLlm') : state.cfg.autoFallbackLlm,
			packetLang: qVal('cfg-packetLang'), llmMode: qVal('cfg-llmMode'),
			llmCustomMode: qVal('cfg-llmCustomMode') ?? state.cfg.llmCustomMode,
			llmStaticModel: qVal('cfg-llmStaticModel') ?? state.cfg.llmStaticModel,
			llmAllowPlugins: $('cfg-llmAllowPlugins') ? qChk('cfg-llmAllowPlugins') : state.cfg.llmAllowPlugins,
			storyAnchorDate: String(qVal('cfg-storyAnchorDate') || '').trim(),
			totalBudgetChars: clampInt(qVal('cfg-totalBudgetChars'), 800, 20000, 4500), maxItemsPerAxis: clampInt(qVal('cfg-maxItemsPerAxis'), 1, 12, 3),
			contextTurns: clampInt(qVal('cfg-contextTurns'), 1, 12, 4), excludeRecentTurns: clampInt(qVal('cfg-excludeRecentTurns'), 0, 20, 4),
			...(sr ? { sourceRules: sr, filterTags: sr.ignoredTags.filter(x => typeof x === 'string').join(', ') } : {}),
			contextCutterEnabled: qChk('cfg-contextCutterEnabled'),
			contextCutterMaxTokens: clampInt(qVal('cfg-contextCutterMaxTokens'), 4000, 200000, 40000),
			contextCutterTrimPercent: clampInt(qVal('cfg-contextCutterTrimPercent'), 5, 80, 30),
			contextCutterPreserveMessages: clampInt(qVal('cfg-contextCutterPreserveMessages'), 2, 50, 6),
			contextCutterOnlyMemorized: qChk('cfg-contextCutterOnlyMemorized'), embeddingEnabled: qChk('cfg-embeddingEnabled'),
			embeddingProvider: qVal('cfg-embeddingProvider') || detectEmbeddingProvider(urlVal, modelVal),
			embeddingUrl: urlVal, embeddingModel: modelVal,
			embeddingDims: clampInt(qVal('cfg-embeddingDims'), 0, 8192, 0), embeddingKey: qVal('cfg-embeddingKey')
		};
		const eff = state.ui.scope === 'chat' ? await saveChatCfg(scope.chatKey, patch) : await saveCfg(patch);
		state.ui.srDraft = null; state.ui.srStatus = '';
		if (act === 'test-embed') {
			try {
				const v = await embedText('ARAYA embedding connectivity test', 8000, eff);
				showToast(v ? `임베딩 성공 (${v.length}차원)` : '임베딩 꺼짐 또는 설정 부족');
			} catch (err) { showToast(`임베딩 오류: ${err.message}`, 'err'); }
		} else showToast(`설정 저장됨 (${state.ui.scope === 'chat' ? '채팅방' : '전역'})`);
		return renderUiBody();
	}
};
const ensureUiShell = doc => {
	let root = doc.getElementById(UI_ROOT_ID);
	if (root) return root;
	ensureUiStyle(doc);
	root = doc.createElement('div');
	root.id = UI_ROOT_ID;
	root.innerHTML = `<div class="ah"><b>${escHtml(PLUGIN_NAME)} v${escHtml(PLUGIN_VERSION)}</b><button data-act="close">닫기</button></div><div class="at"><button class="atb" data-act="tab" data-tab="viewer">뷰어</button><button class="atb" data-act="tab" data-tab="regex">정규식</button><button class="atb" data-act="tab" data-tab="settings">설정</button></div><div class="ll-body"></div><div id="araya-toast-root"></div>`;
	root.addEventListener('click', handleUiClick);
	root.addEventListener('input', e => {
		const t = e.target;
		if (t?.id === 'll-search') { state.ui.searchQuery = t.value || ''; renderUiBody(); return; }
		const r = state.ui.srDraft?.rows;
		if (!r || !t?.dataset) return;
		if (t.dataset.srVal !== undefined) { const row = r[+t.dataset.srVal]; if (row) { row.value = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; } }
		else if (t.dataset.srOpen !== undefined) { const row = r[+t.dataset.srOpen]; if (row) { row.open = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; } }
		else if (t.dataset.srClose !== undefined) { const row = r[+t.dataset.srClose]; if (row) { row.close = t.value; state.ui.srStatus = '변경한 규칙을 적용해 주세요.'; } }
	});
	root.addEventListener('change', async e => {
		const t = e.target;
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
	state.ui.built = true;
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
	state.ui.open = false; state.ui.built = false;
	const root = getDoc()?.getElementById(UI_ROOT_ID);
	if (root?.remove) root.remove();
	try { await getApi()?.hideContainer?.(); } catch (_) {}
};
// Lifecycle: start & unload
const start = async () => {
	if (state.started) return;
	state.started = true; state.unloaded = false;
	await loadCfg();
	const api = getApi();
	if (!api) return;
	if (typeof api.addRisuReplacer === 'function') {
		state.handles.beforeReq = handleBeforeRequest; state.handles.afterReq = handleAfterRequest;
		await api.addRisuReplacer('beforeRequest', state.handles.beforeReq);
		await api.addRisuReplacer('afterRequest', state.handles.afterReq);
	}
	if (typeof api.addRisuScriptHandler === 'function') {
		state.handles.display = scrubPacketForDisplay; state.handles.process = handleProcessScript;
		await api.addRisuScriptHandler('display', state.handles.display);
		await api.addRisuScriptHandler('process', state.handles.process);
	}
	if (typeof api.addRisuChatListener === 'function') {
		state.handles.chatOutput = handleChatOutput;
		await api.addRisuChatListener('output', state.handles.chatOutput);
	}
	if (typeof api.registerSetting === 'function') await api.registerSetting(PLUGIN_NAME, openUI, '📚', 'html', UI_PART_SETTING_ID);
	if (typeof api.registerButton === 'function') await api.registerButton({ name: PLUGIN_NAME, icon: '📚', iconType: 'html', location: 'chat', id: UI_PART_BUTTON_ID }, openUI);
	if (typeof api.onUnload === 'function') await api.onUnload(unload);
};
const unload = async () => {
	if (state.unloaded) return;
	state.unloaded = true;
	cancelCurrentJob();
	for (const store of state.chatsCache.values()) {
		if (store.dirtyChunks.size || store.dirtyVecChunks.size || store.manifestDirty) await saveChatStore(store).catch(() => {});
	}
	await closeUI();
	const api = getApi();
	if (!api) return;
	try { if (state.handles.beforeReq) await api.removeRisuReplacer?.('beforeRequest', state.handles.beforeReq); } catch (_) {}
	try { if (state.handles.afterReq) await api.removeRisuReplacer?.('afterRequest', state.handles.afterReq); } catch (_) {}
	try { if (state.handles.display) await api.removeRisuScriptHandler?.('display', state.handles.display); } catch (_) {}
	try { if (state.handles.process) await api.removeRisuScriptHandler?.('process', state.handles.process); } catch (_) {}
	try { if (state.handles.chatOutput) await api.removeRisuChatListener?.('output', state.handles.chatOutput); } catch (_) {}
	try { await api.unregisterUIPart?.(UI_PART_BUTTON_ID); } catch (_) {}
	try { await api.unregisterUIPart?.(UI_PART_SETTING_ID); } catch (_) {}
};
return {
	state, start, unload, loadCfg, saveCfg, loadChatOverride, getEffectiveCfg, saveChatCfg, clearChatCfg,
	resolveCurrentChatScope, loadChatStore, syncLiveChat, getActiveRecords,
	handleBeforeRequest, handleAfterRequest, handleChatOutput, scrubPacketForDisplay,
	scrubPacketForContext: handleProcessScript, handleProcessScript, evaluateContextCut, syncCutVar,
	resolveUserInputAndContext, collectRegexEntries, buildRecallContext, callHostLLM, embedBatch, embedText,
	runMaintenanceJob, cancelCurrentJob, exportChatBackup, importChatBackup, openUI, closeUI, renderUiBody
};
}
const internals = {
	PLUGIN_ID, PLUGIN_NAME, PLUGIN_VERSION, CHUNK_SIZE, DEFAULT_CFG, PH_MEMORY,
	Lru, withTimeout, fnv1a64, estimateTokens, applySourceFilter, stripPacketComments, stripArayaContextArtifacts,
	defaultSourceRules, inferSourceTag, normalizeSourceRules, projectSourceRules, resolveEffectiveSourceRules, scanChatSourceTags,
	evalLightCbs, editProcessOnly, regexKey, runRegexScripts, storyClockFromText, parseTimeExpression, formatStoryTime,
	computeStoryTimeline, hasChatProvenance, extractWrappedCurrentInput, isHardAuxiliaryPrompt,
	isOocMessage, parseFlatPacket, hasValidPacket, emptyPacket, quantizeVector, dequantizeVector,
	cosineSimilarity, detectEmbeddingProvider, resolveEmbUrl, resolveEmbModel, tokenizeSearchTerms,
	bm25ScoreDocs, extractLiveTurns, buildInlinePacketGuide, buildLlmPacketMessages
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
