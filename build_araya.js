#!/usr/bin/env node
// Copyright (c) 2026 rusinus12-droid · LIBRA 라이선스 1.0
// 원작자의 명시적 허가 없는 리버스 엔지니어링 · 분석 · 개조 · 재배포를 금지합니다.
// 전문: https://github.com/rusinus12-droid/LIBRA-License/blob/main/LICENSE-1.0.txt
'use strict';
/**
 * ARAYA 200KB Hard-Cap Builder (Track A — Unmangled Identifiers)
 *
 * Usage:
 *   node build_araya.js                  # Build ARAYA.js (keeps CommonJS `internals` for unit tests)
 *   node build_araya.js --release        # Strip developer-only `internals` CJS block (~2.1 KB extra headroom)
 *   node build_araya.js --mangle         # Optional Track B closure-local identifier mangling (~45 KB extra headroom)
 *   node build_araya.js --src custom.js --out dist/ARAYA.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const HARD_CAP_BYTES = 200_000;
const HEADER_LINE_COUNT = 9;

function parseArgs(argv) {
  const opts = {
    src: path.resolve(__dirname, 'ARAYA.v04.readable.js'),
    out: path.resolve(__dirname, 'ARAYA.js'),
    release: false,
    mangle: false,
    noMangle: false,
    maxLineLen: 300
  };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--release') opts.release = true;
    else if (a === '--mangle') opts.mangle = true;
    else if (a === '--no-mangle') opts.noMangle = true;
    else if (a === '--src' && argv[i + 1]) opts.src = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === '--max-line-len' && argv[i + 1]) opts.maxLineLen = Math.max(80, Number(argv[++i]) || 300);
  }
  return opts;
}

function loadTerser() {
  for (const candidate of ['terser', '/usr/share/nodejs/terser']) {
    try { return require(candidate); } catch (_) {}
  }
  return null;
}

async function minifyWithTerser(bodySrc, opts) {
  const terser = loadTerser();
  const terserOpts = {
    ecma: 2020,
    compress: {
      defaults: true,
      ecma: 2020,
      unsafe: false,
      passes: opts.mangle ? 3 : 2,
      keep_fnames: !opts.mangle,
      keep_classnames: !opts.mangle
    },
    mangle: opts.mangle ? { toplevel: false, properties: false } : false,
    format: {
      ecma: 2020,
      comments: false,
      semicolons: true,
      max_line_len: opts.maxLineLen
    }
  };

  if (terser && typeof terser.minify === 'function') {
    const res = await terser.minify(bodySrc, terserOpts);
    if (res.error) throw res.error;
    return res.code;
  }

  // Fallback to CLI `npx terser` if local require('terser') is not installed in node_modules yet
  const tmpIn = path.join(__dirname, '.__araya_tmp_in.js');
  const tmpOut = path.join(__dirname, '.__araya_tmp_out.js');
  try {
    fs.writeFileSync(tmpIn, bodySrc, 'utf8');
    const cliFlags = [
      '--yes', 'terser', tmpIn, '-o', tmpOut,
      '--ecma', '2020',
      '-c', `defaults=true,ecma=2020,unsafe=false,passes=${opts.mangle ? 3 : 2}`,
      ...(opts.mangle ? ['-m', 'toplevel=false,properties=false'] : ['-m', 'false']),
      '--format', `ecma=2020,comments=false,semicolons=true,max_line_len=${opts.maxLineLen}`
    ];
    const run = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', cliFlags, { encoding: 'utf8', shell: process.platform === 'win32' });
    if (run.status !== 0 || !fs.existsSync(tmpOut)) {
      throw new Error(`terser not found. Run "npm i -D terser" first.\n${run.stderr || ''}`);
    }
    return fs.readFileSync(tmpOut, 'utf8');
  } finally {
    try { fs.rmSync(tmpIn, { force: true }); } catch (_) {}
    try { fs.rmSync(tmpOut, { force: true }); } catch (_) {}
  }
}

function stripInternalsForRelease(bodySrc) {
  const re = /const internals = \{[\s\S]*?\};\s*if \(isCommonJs\) \{\s*module\.exports = \{ createPluginRuntime, internals \};\s*\} else /;
  if (!re.test(bodySrc)) throw new Error('Could not locate `internals` CommonJS export block for --release strip.');
  return bodySrc.replace(re, '');
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!fs.existsSync(opts.src)) {
    const legacySrc = path.resolve(__dirname, 'araya_v04_readable.js');
    if (path.basename(opts.src) === 'ARAYA.v04.readable.js' && fs.existsSync(legacySrc)) {
      opts.src = legacySrc;
    } else {
      console.error(`[FAIL] Source file not found: ${opts.src}`);
      process.exit(1);
    }
  }

  const rawSrc = fs.readFileSync(opts.src, 'utf8');
  const srcBytes = Buffer.byteLength(rawSrc, 'utf8');
  const allLines = rawSrc.split(/\r?\n/);
  const header = allLines.slice(0, HEADER_LINE_COUNT).join('\n') + '\n';

  if (!header.startsWith('//@name araya') || !header.includes('//@api 3.0')) {
    console.error('[FAIL] Lines 1–9 must contain the RisuAI plugin metadata & license header.');
    process.exit(1);
  }

  let bodySrc = allLines.slice(HEADER_LINE_COUNT).join('\n');
  if (opts.release) bodySrc = stripInternalsForRelease(bodySrc);

  let compactedBody = await minifyWithTerser(bodySrc, opts);
  let outputCode = header + compactedBody.trim() + '\n';
  let outBytes = Buffer.byteLength(outputCode, 'utf8');
  if (outBytes > HARD_CAP_BYTES && !opts.mangle && !opts.noMangle) {
    opts.mangle = true;
    compactedBody = await minifyWithTerser(bodySrc, opts);
    outputCode = header + compactedBody.trim() + '\n';
    outBytes = Buffer.byteLength(outputCode, 'utf8');
  }
  const margin = HARD_CAP_BYTES - outBytes;

  console.log('┌──────────────────────────────────────────────────────────┐');
  console.log('│                 ARAYA 200KB BUILD REPORT                 │');
  console.log('├──────────────────────────────────────────────────────────┤');
  console.log(`│ Source (${path.basename(opts.src)}):`.padEnd(39) + `${srcBytes.toLocaleString().padStart(14)} B    │`);
  console.log(`│ Mode:`.padEnd(39) + `${(opts.mangle ? 'Track B (mangle)' : (opts.release ? 'Track A (release)' : 'Track A (dev+test)')).padStart(19)} │`);
  console.log(`│ Output (${path.basename(opts.out)}):`.padEnd(39) + `${outBytes.toLocaleString().padStart(14)} B    │`);
  console.log(`│ Hard Cap Limit:`.padEnd(39) + `${HARD_CAP_BYTES.toLocaleString().padStart(14)} B    │`);
  console.log(`│ Remaining Headroom:`.padEnd(39) + `${(margin >= 0 ? '+' : '') + margin.toLocaleString()} B`.padStart(16) + '    │');
  console.log('└──────────────────────────────────────────────────────────┘');

  if (outBytes > HARD_CAP_BYTES) {
    console.error(`\n[HARD CAP VIOLATION] Output (${outBytes} B) exceeds 200,000 B by ${outBytes - HARD_CAP_BYTES} B! Build aborted.`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, outputCode, 'utf8');
  console.log(`[OK] Wrote ${opts.out} (${(outBytes / 1000).toFixed(2)} KB, ${outputCode.split('\n').length} lines)`);
}

main().catch(err => {
  console.error('[ERROR]', err?.stack || err);
  process.exit(1);
});