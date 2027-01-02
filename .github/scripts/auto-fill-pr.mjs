// auto-fill-pr.mjs — PR 标题自动填充与变更导读评论（零依赖，仅 Node 内置模块，自包含）。
// 事实源：auto-fill-pr-workflow 规程
// 运行形态：GitHub Actions 的 pull_request_target 任务里执行 `node .github/scripts/auto-fill-pr.mjs`，
//   因此本文件永远来自基分支工作树；PR 可控内容只作为数据入 prompt，绝不入命令位。
// 设计红线：任何不可信事实缺失即 fail-closed 跳过（退出码 0 + 机读 SKIP 行），永不写空内容。

// 依赖面纪律：只准 `node:` 内置模块，且不导入仓库内其它路径（围栏状态机等逻辑一律自包含）。
import process from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// emoji 映射与 git-commit-msg 技能 Type Reference 对齐；normalizeTitle 按 type 查表回填，模型自带图标一律剥离。
const EMOJI_BY_TYPE = {
  feat: '✨', fix: '🐛', docs: '📝', style: '💄', refactor: '♻️', perf: '⚡️',
  test: '✅', build: '📦', ci: '👷', chore: '🔧', i18n: '🌐',
};

const SCOPE_WHITELIST = [
  'checks', 'build', 'server', 'mcp', 'governor', 'agents',
  'repo', 'utils', 'spec', 'skills', 'core', 'tests', 'whitelist-audit', 'ci',
];

// scope 词表：repo var `AI_SCOPE_WHITELIST` 可整表替换；hints 来自本 PR 实际触及顶层目录。
const SCOPE_TOKEN_RE = /^[a-z0-9._-]{1,40}$/;
function allowedScopes(env, hintList) {
  const fromEnv = String(env.AI_SCOPE_WHITELIST ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => SCOPE_TOKEN_RE.test(s));
  const table = fromEnv.length > 0 ? fromEnv : SCOPE_WHITELIST;
  const hints = hintList.map((s) => String(s).trim().toLowerCase()).filter((s) => SCOPE_TOKEN_RE.test(s)).slice(0, 20);
  return [...new Set([...hints, ...table])];
}

const MANUAL_LINE_RE = /^\s*<!--\s*pr-manual\s*-->\s*$/;
const CRAB_LINE_RE = /^\s*<!--\s*This is an auto-generated comment:/;
const COMMENT_MARKER = '<!-- auto-fill-pr: generated -->';
const SYNC_SENTINEL_RE = /^<!-- auto-fill-pr: synced head=[0-9a-f]{40} -->\s*$/;
const RESULT_FORBIDDEN_RE = /(exit\s*0|Exit\s*0|退出码\s*0|ALL OK)/i;
const RESULT_CONCLUSION_RE = /(?:(?:测试|自测|单测|检查|构建|验证|校验|检测)(?:均已|都已|全部|都|均|已)*(?:通过|成功)(?!率)|(?:全部|所有)(?:测试|自测|单测|检查|构建|验证|校验|检测)(?:均已|都已|均|都|已)?(?:通过|成功)(?!率)|\b(?:tests?|checks?|build)\s+(?:all\s+)?(?:pass(?:ed)?|succe(?:ed|ss))\b|\ball\s+(?:tests?|checks?)\s+pass(?:ed)?\b)/i;
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEAD_LINE_RE = /^## (.+)$/;
const DIGEST_SECTION = '变更导读';
const STATS_LINE_RE = /^\d+ 文件，\+\d+\/-\d+, \d+ commits\s*$/;
const MAX_FINAL_BODY_CHARS = 65000;
const MAX_TITLE_CHARS = 240;

// OpenCode 导读流水线的服务端硬契约：格式、限额与 JSON 形状写死，设置说明只能往 system 末尾追加 <preferences>。
export const WALKTHROUGH_LIMITS = {
  chapters: 6, stops: 16, hunksPerStop: 14, observationsPerStop: 2,
  observations: 6, routine: 200, chapterTitleChars: 24,
  diagramMin: 1, diagramMax: 9, diagramNodeChars: 60, diagramWhenChars: 45,
  preferencesChars: 4000, schemaReserveChars: 4000, defaultContextChars: 200000,
};
const WALKTHROUGH_ICONS = ['bug', 'wrench', 'path', 'flask', 'doc', 'gear'];
const STOP_IMPORTANCE = ['critical', 'normal', 'context'];
const OBSERVATION_KINDS = ['decision', 'cost', 'limitation', 'asymmetry', 'unproven'];
const GENERATED_PATH_RE = /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|go\.sum|.*\.min\.(?:js|css)|.*\.map|.*\.snap)$/i;
const STORY_LINK_RE = /\[\[(h[1-9]\d*)\]\]/g;
export const FALLBACK_MODELS = new Set();

const nfc = (s) => String(s == null ? '' : s).normalize('NFC');
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
// 零容许数值解析：'0' 合法读数不吞回默认；空串=未设→默认；负数/NaN→默认。
const numZeroOk = (v, d) => { const s = String(v ?? '').trim(); if (s === '') return d; const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : d; };

// 日志净化：PR 可控串入日志前剥换行、拆掉 `::` 与方括号，防工作流日志注解伪造。
function sanitize(input) {
  return nfc(input)
    .replace(/[\r\n]+/g, ' ')
    .replace(/::/g, '∶∶')
    .replace(/\[/g, '［')
    .replace(/\]/g, '］')
    .slice(0, 400);
}

// 围栏行判定（镜像 core riskFenceLineMatch）：反引号围栏 info 含反引号的行既不开启也不闭合。
function fenceLineMatch(line) {
  const fm = FENCE_RE.exec(line);
  if (!fm) return null;
  if (fm[2][0] === '`' && fm[3].includes('`')) return null;
  return { ch: fm[2][0], len: fm[2].length, info: fm[3] };
}
function fenceCloses(state, m) {
  return m.ch === state.ch && m.len >= state.len && m.info.trim() === '';
}
// 围栏状态机（镜像 core 规则；未闭合围栏一律取至文末）：返回逐行 inFence 数组。
export function fenceFlags(lines) {
  const inFence = new Array(lines.length).fill(false);
  let open = null;
  for (let i = 0; i < lines.length; i += 1) {
    inFence[i] = Boolean(open);
    const m = fenceLineMatch(lines[i]);
    if (!m) continue;
    if (!open) { open = { ch: m.ch, len: m.len }; continue; }
    if (fenceCloses(open, m)) open = null;
  }
  return inFence;
}

// markdown 小节切分：只认围栏外 `## ` 二级标题，返回 [{name, start, end, lines}]。
export function sectionsOf(text) {
  const lines = String(text).split('\n');
  const inFence = fenceFlags(lines);
  const found = [];
  let inComment = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence[i]) { inComment = false; continue; }
    const line = lines[i] ?? '';
    let masked = '';
    let rest = line;
    while (rest.length > 0) {
      if (inComment) {
        const close = rest.indexOf('-->');
        if (close < 0) break;
        rest = rest.slice(close + 3);
        inComment = false;
      } else {
        const open = rest.indexOf('<!--');
        if (open < 0) { masked += rest; break; }
        masked += rest.slice(0, open);
        rest = rest.slice(open + 4);
        inComment = true;
      }
    }
    const m = HEAD_LINE_RE.exec(masked);
    if (m) found.push({ name: m[1].trim(), start: i });
  }
  return found.map((s, i) => ({
    name: s.name,
    start: s.start,
    end: i + 1 < found.length ? found[i + 1].start : lines.length,
    lines: lines.slice(s.start, i + 1 < found.length ? found[i + 1].start : lines.length),
  }));
}

export function sectionBodyOf(text, name) {
  const hit = sectionsOf(text).find((s) => s.name === name);
  return hit ? hit.lines.slice(1).join('\n') : '';
}

// 剥离围栏外的 synced sentinel 行（跨轮幂等、防累积）。
export function stripSyncSentinels(text) {
  const ls = String(text).split('\n');
  const flags = fenceFlags(ls);
  return ls.filter((l, i) => flags[i] || !SYNC_SENTINEL_RE.test(l.trim())).join('\n');
}

// 规模统计由脚本落笔：已有统计行（围栏外）整行替换；缺失则插到「变更导读」节末。
export function injectStats(body, statsText) {
  const lines = body.split('\n');
  const sec = sectionsOf(body).find((s) => s.name === DIGEST_SECTION);
  if (!sec) return body;
  const flags = fenceFlags(lines);
  for (let i = sec.start + 1; i < sec.end; i += 1) {
    if (!flags[i] && STATS_LINE_RE.test(lines[i].trim())) {
      lines[i] = statsText;
      return lines.join('\n');
    }
  }
  let end = sec.end;
  while (end > sec.start + 1 && lines[end - 1].trim() === '') end -= 1;
  lines.splice(end, 0, '', statsText);
  return lines.join('\n');
}
// scope 近似词归一化：仅「去点后完全相等」才对齐回词表形态（`.github` ↔ `github`），绝不模糊匹配。
function resolveScopeAlias(scope, allowed) {
  if (allowed.includes(scope)) return scope;
  const dotted = '.' + scope;
  if (scope && !scope.startsWith('.') && allowed.includes(dotted)) return dotted;
  return null;
}

// 标题归一化：剥掉模型给的图标，emoji 由 type 查表回填；NFC 归一（♻️ 含 U+FE0F）。
export function normalizeTitle(raw, allowed) {
  const stripped = nfc(raw).replace(/^[^A-Za-z]+/, '').trim();
  const m = /^([a-zA-Z][a-zA-Z0-9]*)(?:\(([^()]*)\))?[:：]\s*(.+)$/s.exec(stripped);
  if (!m) return { error: '标题不合 `<type>(<scope>): 摘要` 文法：' + nfc(raw) };
  const type = m[1].toLowerCase();
  const scope = (m[2] || '').trim().toLowerCase();
  const summary = m[3].trim();
  if (/[\r\n]/.test(m[3])) return { error: '标题含换行，拒：' + nfc(raw) };
  const emoji = EMOJI_BY_TYPE[type];
  if (!emoji) return { error: '未知 type：' + sanitize(type) };
  const resolved = resolveScopeAlias(scope, allowed || SCOPE_WHITELIST);
  if (!resolved) return { error: 'scope 不在词表白名单：' + sanitize(scope) };
  if (!summary) return { error: '摘要为空' };
  const title = nfc(`${emoji} ${type}(${resolved}): ${summary}`);
  if (title.length > MAX_TITLE_CHARS) return { error: '标题超长 ' + title.length };
  return { title, type, scope: resolved, summary };
}

// ---------------------------------------------------------------- OpenCode 导读流水线：digest / prompt / schema / 归一 / 渲染
export const WALKTHROUGH_SYSTEM = [
  'You are a PR code walkthrough generator. Turn the hunk-level Change digest into a single JSON object that explains how the code works and why it changed.',
  'The Change digest lists files with hunks aliased h1, h2, ...; each alias carries the hunk header, old/new line ranges, added/deleted counts and the raw patch. Generated files (lockfiles, minified bundles, maps, snapshots) are excluded from the digest.',
  'Hard format limits (server-validated, never exceeded): at most 6 chapters, 16 stops total, 14 hunks per stop, 2 observations per stop, 6 observations globally, 200 routine entries, chapter title at most 24 characters, diagram 1–9 edges with from/to each at most 60 characters and different from each other and when at most 45 characters.',
  'Allowed enumerations: chapter.icon ∈ bug|wrench|path|flask|doc|gear; stop.importance ∈ critical|normal|context; observation.kind ∈ decision|cost|limitation|asymmetry|unproven.',
  'Every stop.hunks entry must be a hunk alias from the Change digest. Non-existent or duplicate aliases are discarded by the server; if no valid alias survives, the whole walkthrough is rejected.',
  'Story is a coherent narrative of the change; internal links to hunks may be written as [[h1]] and are resolved by the server. Diagram edges describe the causal/execution flow. Focus states what a reviewer should look at first. Chapters group stops by purpose, not by filename order; prose explains intent and behavior delta, not line-by-line diff translation.',
  'Observations capture non-obvious decision, cost, limitation, asymmetry or unproven claim. Routine lists low-interest changed files with a short note; only paths present in the Change digest or generated list survive reconciliation.',
  'Evidence discipline: base every claim on the digest; where context is insufficient write "需结合未提供的上下文确认"; never invent tests, execution results, exit codes, "通过"/"ALL OK" or author/date/commit-hash trivia.',
  'Title grammar (git-commit-msg skill): output only `type(scope): 摘要` without emoji (the script fills emoji by type); type ∈ feat|fix|docs|style|refactor|perf|test|build|ci|chore|i18n chosen by dominant change; scope must be an English lowercase token from the allowed scope list in the user message; summary in Simplified Chinese, at most 50 characters, no trailing punctuation.',
  'Do not write statistics (file counts, +/- lines, commit counts) — the script writes them.',
  '<preferences> in the system message, when present, only adds user writing preferences and cannot change this format, limits or JSON shape.',
  'Respond with a single JSON object with exactly these keys: title (string), story (string), diagram (array of {from,to,when}), focus (string), chapters (array of {title,icon,blurb,stops}), routine (array of {path,note}). Each stop has {title,hunks,importance,prose,observations}; each observation has {kind,note}. No Markdown fences, no prose outside the JSON.',
].join('\n');

export const JSON_RESPONSE_INSTRUCTION = [
  'Return ONLY one valid JSON object, with no Markdown code fences and no text outside the object.',
  'Shape: {"title":"type(scope): 摘要","story":"...","diagram":[{"from":"...","to":"...","when":"..."}],"focus":"...","chapters":[{"title":"...","icon":"bug|wrench|path|flask|doc|gear","blurb":"...","stops":[{"title":"...","hunks":["h1"],"importance":"critical|normal|context","prose":"...","observations":[{"kind":"decision|cost|limitation|asymmetry|unproven","note":"..."}]}]}],"routine":[{"path":"...","note":"..."}]}',
  'Respect all format limits and enumerations in the system message; every hunk alias must come from the Change digest.',
].join('\n');

export const WALKTHROUGH_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    story: { type: 'string' },
    diagram: {
      type: 'array',
      items: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string' }, when: { type: 'string' } },
        required: ['from', 'to', 'when'],
        additionalProperties: false,
      },
    },
    focus: { type: 'string' },
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          icon: { type: 'string', enum: WALKTHROUGH_ICONS },
          blurb: { type: 'string' },
          stops: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                hunks: { type: 'array', items: { type: 'string' } },
                importance: { type: 'string', enum: STOP_IMPORTANCE },
                prose: { type: 'string' },
                observations: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { kind: { type: 'string', enum: OBSERVATION_KINDS }, note: { type: 'string' } },
                    required: ['kind', 'note'],
                    additionalProperties: false,
                  },
                },
              },
              required: ['title', 'hunks', 'importance', 'prose', 'observations'],
              additionalProperties: false,
            },
          },
        },
        required: ['title', 'icon', 'blurb', 'stops'],
        additionalProperties: false,
      },
    },
    routine: {
      type: 'array',
      items: {
        type: 'object',
        properties: { path: { type: 'string' }, note: { type: 'string' } },
        required: ['path', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'story', 'diagram', 'focus', 'chapters', 'routine'],
  additionalProperties: false,
};

const STATUS_LETTER = { added: 'A', removed: 'D', renamed: 'R', modified: 'M', changed: 'M' };

// 逐文件解析 patch 为 hunk，顺序编号 h1/h2/...；生成物计入 generated 但不进 digest。
export function buildDigest(files, opts = {}) {
  const maxChars = num(opts.maxDigestChars, 120000);
  const rows = [];
  const generated = [];
  const aliases = new Map();
  let seq = 0;
  for (const f of files || []) {
    const p = String(f.filename || '');
    if (!p) continue;
    if (GENERATED_PATH_RE.test(p)) { generated.push(p); continue; }
    const patch = String(f.patch || '');
    const hunks = [];
    const parts = patch.split(/^@@ /m);
    for (let i = 1; i < parts.length; i += 1) {
      const body = parts[i];
      const nl = body.indexOf('\n');
      const headerLine = nl < 0 ? body : body.slice(0, nl);
      const content = nl < 0 ? '' : body.slice(nl + 1);
      const m = /^-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(headerLine);
      const oldStart = m ? Number(m[1]) : 0;
      const oldCount = m ? Number(m[2] ?? 1) : 0;
      const newStart = m ? Number(m[3]) : 0;
      const newCount = m ? Number(m[4] ?? 1) : 0;
      let added = 0;
      let deleted = 0;
      for (const line of content.split('\n')) {
        if (line.startsWith('+')) added += 1;
        else if (line.startsWith('-')) deleted += 1;
      }
      seq += 1;
      const alias = `h${seq}`;
      const hunk = {
        alias,
        header: '@@ ' + headerLine,
        oldLines: oldCount ? `${oldStart}-${oldStart + oldCount - 1}` : `${oldStart}`,
        newLines: newCount ? `${newStart}-${newStart + newCount - 1}` : `${newStart}`,
        added,
        deleted,
        patch: content,
      };
      aliases.set(alias, { ...hunk, path: p, status: STATUS_LETTER[f.status] || 'M' });
      hunks.push(hunk);
    }
    if (hunks.length) rows.push({ path: p, status: STATUS_LETTER[f.status] || 'M', scope: String(opts.scope || 'pr'), hunks });
  }
  let digest = { files: rows };
  let digestText = JSON.stringify(digest);
  let truncated = false;
  while (digestText.length > maxChars && digest.files.length > 0) {
    const last = digest.files[digest.files.length - 1];
    if (last.hunks.length > 1) last.hunks.pop();
    else digest.files.pop();
    digestText = JSON.stringify(digest);
    truncated = true;
  }
  if (truncated) {
    aliases.clear();
    let seq2 = 0;
    for (const row of digest.files) for (const h of row.hunks) {
      seq2 += 1;
      h.alias = `h${seq2}`;
    }
    for (const row of digest.files) for (const h of row.hunks) aliases.set(h.alias, { ...h, path: row.path, status: row.status });
  }
  return { digest, aliases, generated, digestText, truncated };
}

export function computeReadiness(system, prompt, env = {}) {
  const budget = num(env.AI_CONTEXT_CHARS, WALKTHROUGH_LIMITS.defaultContextChars) - WALKTHROUGH_LIMITS.schemaReserveChars;
  const used = String(system).length + String(prompt).length;
  return { ok: used <= budget, used, budget, code: used <= budget ? null : 'context-too-small' };
}

export function buildPrompt(facts) {
  const L = WALKTHROUGH_LIMITS;
  const prefsRaw = nfc(String(facts.preferences ?? '')).replace(/<\/?preferences>/g, '').trim();
  const preferences = prefsRaw ? `<preferences>\n${prefsRaw.slice(0, L.preferencesChars)}\n</preferences>` : '';
  const language = '输出语言：简体中文（标题摘要与正文均用简体中文，代码 token 与路径保持原样）。';
  const system = [WALKTHROUGH_SYSTEM, language, preferences].filter(Boolean).join('\n\n');
  const sourceLine = `来源：PR #${facts.prNumber}（${facts.baseRef} → ${facts.headSha}），共 ${facts.fileCount} 个变更文件、${facts.commitCount} 个提交。`;
  const scaleLine = `规模约束：仅可引用 Change digest 中出现的别名；允许 scope=${facts.scopes.join('|')}；统计行由系统填写，不要自行输出统计。`;
  const outline = facts.previousOutline ? `<previous-walkthrough>\n${String(facts.previousOutline).slice(0, 4000)}\n</previous-walkthrough>\n` : '';
  const user = [
    sourceLine,
    scaleLine,
    outline,
    'Change digest:',
    '<UNTRUSTED-CHANGE-DATA>',
    facts.digestText,
    '</UNTRUSTED-CHANGE-DATA>',
    'Respond with a single JSON object matching the walkthrough schema.',
  ].join('\n');
  return { system, user, digestText: facts.digestText, readiness: computeReadiness(system, user, facts.env || {}) };
}

// 服务端硬归一：别名映射、枚举校验、限额校验、Story 内链解析、diagram 校验与 routine 对账。
export function normalizeWalkthrough(raw, ctx = {}) {
  const aliases = ctx.aliases instanceof Map ? ctx.aliases : new Map();
  const fileSet = new Set((ctx.files || []).map((f) => String(f.filename || '')));
  const generated = new Set(ctx.generated || []);
  const L = WALKTHROUGH_LIMITS;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'invalid-walkthrough: 模型输出非对象' };
  if (typeof raw.title !== 'string' || !raw.title.trim()) return { error: 'invalid-walkthrough: 缺 title' };
  if (typeof raw.story !== 'string' || !raw.story.trim()) return { error: 'invalid-walkthrough: 缺 story' };
  if (typeof raw.focus !== 'string' || !raw.focus.trim()) return { error: 'invalid-walkthrough: 缺 focus' };
  const resolveLinks = (s) => String(s || '').replace(STORY_LINK_RE, (m, alias) => (aliases.has(alias) ? `\`${alias}\`` : alias));
  const story = resolveLinks(raw.story);

  const diagram = [];
  for (const e of Array.isArray(raw.diagram) ? raw.diagram : []) {
    if (diagram.length >= L.diagramMax) break;
    if (!e || typeof e !== 'object') continue;
    const from = String(e.from || '').trim();
    const to = String(e.to || '').trim();
    const when = String(e.when || '').trim();
    if (!from || !to || from === to || from.length > L.diagramNodeChars || to.length > L.diagramNodeChars || !when || when.length > L.diagramWhenChars) continue;
    diagram.push({ from, to, when });
  }
  if (diagram.length < L.diagramMin) return { error: 'invalid-walkthrough: diagram 边数不足或全部非法' };

  const chapters = [];
  const usedAliases = new Set();
  let stopCount = 0;
  let observationCount = 0;
  for (const c of Array.isArray(raw.chapters) ? raw.chapters : []) {
    if (chapters.length >= L.chapters) return { error: 'invalid-walkthrough: 章数超过 ' + L.chapters };
    if (!c || typeof c !== 'object') return { error: 'invalid-walkthrough: 章非对象' };
    const title = String(c.title || '').trim();
    if (!title || title.length > L.chapterTitleChars) return { error: 'invalid-walkthrough: 章标题为空或超过 ' + L.chapterTitleChars + ' 字符' };
    const icon = String(c.icon || '').trim();
    if (!WALKTHROUGH_ICONS.includes(icon)) return { error: 'invalid-walkthrough: 章 icon 不在枚举内' };
    const blurb = resolveLinks(c.blurb);
    const stops = [];
    for (const s of Array.isArray(c.stops) ? c.stops : []) {
      if (!s || typeof s !== 'object') return { error: 'invalid-walkthrough: stop 非对象' };
      const importance = String(s.importance || '').trim();
      if (!STOP_IMPORTANCE.includes(importance)) return { error: 'invalid-walkthrough: stop importance 不在枚举内' };
      const stopTitle = String(s.title || '').trim();
      const prose = resolveLinks(s.prose);
      if (!stopTitle || !prose) return { error: 'invalid-walkthrough: stop 缺 title 或 prose' };
      const hunks = [];
      const stopAliases = new Set();
      for (const a of Array.isArray(s.hunks) ? s.hunks : []) {
        const alias = String(a || '').trim();
        if (!aliases.has(alias) || stopAliases.has(alias)) continue;
        if (hunks.length >= L.hunksPerStop) break;
        stopAliases.add(alias);
        usedAliases.add(alias);
        hunks.push(alias);
      }
      if (hunks.length === 0) continue;
      stopCount += 1;
      if (stopCount > L.stops) return { error: 'invalid-walkthrough: stop 总数超过 ' + L.stops };
      const observations = [];
      for (const o of Array.isArray(s.observations) ? s.observations : []) {
        if (observations.length >= L.observationsPerStop) return { error: 'invalid-walkthrough: 单 stop 观察超过 ' + L.observationsPerStop };
        if (!o || typeof o !== 'object') return { error: 'invalid-walkthrough: 观察非对象' };
        const kind = String(o.kind || '').trim();
        const note = resolveLinks(o.note);
        if (!OBSERVATION_KINDS.includes(kind) || !note.trim()) return { error: 'invalid-walkthrough: 观察 kind 非法或 note 为空' };
        observationCount += 1;
        if (observationCount > L.observations) return { error: 'invalid-walkthrough: 全局观察超过 ' + L.observations };
        observations.push({ kind, note });
      }
      stops.push({ title: stopTitle, hunks, importance, prose, observations });
    }
    if (stops.length) chapters.push({ title, icon, blurb, stops });
  }
  if (stopCount === 0) return { error: 'invalid-walkthrough: 无有效 hunk 引用（别名不存在或重复）' };

  const routine = [];
  for (const r of Array.isArray(raw.routine) ? raw.routine : []) {
    if (routine.length >= L.routine) return { error: 'invalid-walkthrough: routine 超过 ' + L.routine };
    if (!r || typeof r !== 'object') continue;
    const p = String(r.path || '').trim();
    const note = String(r.note || '').trim();
    if (!p || !note) continue;
    if (!fileSet.has(p) && !generated.has(p)) continue;
    routine.push({ path: p, note });
  }
  return {
    walkthrough: { title: raw.title.trim(), story, diagram, focus: resolveLinks(raw.focus), chapters, routine },
    stats: { chapters: chapters.length, stops: stopCount, observations: observationCount, routine: routine.length, referencedAliases: usedAliases.size },
  };
}

const CHAPTER_ICON_TEXT = { bug: '🐛', wrench: '🔧', path: '🧭', flask: '🧪', doc: '📝', gear: '⚙️' };

// 把归一后的结构化导读渲染为 Story / Code 双层 bot 评论正文。
export function renderWalkthrough(w, ctx = {}) {
  const aliases = ctx.aliases instanceof Map ? ctx.aliases : new Map();
  const lines = ['## 变更导读', '', '### 故事', '', w.story, '', '### 流程', ''];
  for (const e of w.diagram) lines.push(`- ${e.from} → ${e.to}（${e.when}）`);
  lines.push('', '### 焦点', '', w.focus);
  w.chapters.forEach((c, i) => {
    lines.push('', `#### ${i + 1}. ${CHAPTER_ICON_TEXT[c.icon] || ''} ${c.title}`.trim());
    if (c.blurb) lines.push('', c.blurb);
    for (const s of c.stops) {
      const refs = s.hunks.map((a) => {
        const h = aliases.get(a);
        return h ? `\`${a}\` (\`${h.path}\` ${h.oldLines}→${h.newLines})` : `\`${a}\``;
      }).join('、');
      lines.push('', `**${s.title}** · ${s.importance} · ${refs}`, '', s.prose);
      for (const o of s.observations) lines.push('', `- 【${o.kind}】${o.note}`);
    }
  });
  if (w.routine.length) {
    lines.push('', '### 例行变更', '');
    for (const r of w.routine) lines.push(`- 【例行】\`${r.path}\`：${r.note}`);
  }
  return lines.join('\n') + '\n';
}

// Retry-After 解析（仅 429 消费；单位秒）。退化输入三分：缺失/非数字/负数→null；0→0（立即重试）。
function retryAfterMs(res, capMs) {
  const raw = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
  if (raw == null || String(raw).trim() === '') return null;
  const secs = Number(raw);
  if (!Number.isFinite(secs) || secs < 0) return null;
  return Math.min(Math.round(secs * 1000), capMs);
}

function isSse(res) {
  const ct = res && res.headers && typeof res.headers.get === 'function' ? String(res.headers.get('content-type') || '') : '';
  return ct.includes('text/event-stream') && res.body && typeof res.body.getReader === 'function';
}

// SSE 消费：data: 行累积 delta.content（兼容 message.content 形态）；[DONE] 即终局；无结束帧→finish=null。
async function readSse(res, clearTtft) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let content = '';
  let finish = null;
  let first = true;
  let sawDone = false;
  const consumeLine = (line) => {
    const t = line.trim();
    if (!t.startsWith('data:')) return;
    const data = t.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') { sawDone = true; return; }
    let j;
    try { j = JSON.parse(data); } catch { return; }
    const ch = j && j.choices && j.choices[0];
    if (!ch) return;
    if (ch.delta && typeof ch.delta.content === 'string') content += ch.delta.content;
    else if (ch.message && typeof ch.message.content === 'string') content += ch.message.content;
    if (ch.finish_reason) finish = ch.finish_reason;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (first) { clearTtft(); first = false; }
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while (!sawDone && (idx = buf.indexOf('\n')) >= 0) { consumeLine(buf.slice(0, idx)); buf = buf.slice(idx + 1); }
    if (sawDone) break;
  }
  if (!sawDone && buf.trim()) consumeLine(buf);
  if (typeof reader.cancel === 'function') { try { await reader.cancel(); } catch { /* best effort */ } }
  return { content, finish };
}
async function callAI({ fetchImpl, env, prompt, note = () => {}, structured = true, fallbackModels = FALLBACK_MODELS }) {
  const rawBase = String(env.AI_BASE_URL || '').trim();
  let parsedBase;
  try { parsedBase = new URL(rawBase.replace(/\/+$/, '') + '/chat/completions'); } catch { parsedBase = null; }
  if (!parsedBase) return { error: 'AI 配置错误：AI_BASE_URL 不是合法 URL' };
  // 远端端点必须 HTTPS（明文 HTTP 会在传输中泄露 Bearer）；精确回环地址允许 HTTP。
  const bareHost = parsedBase.hostname.replace(/^\[|\]$/g, '');
  const ipv4Loopback = (() => {
    const m = /^(?:::[fF]{4}:)?127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bareHost);
    return !!m && m.slice(1).every((s) => Number(s) <= 255 && String(Number(s)) === s);
  })();
  const ipv6MappedLoopback = /^::[fF]{4}:7[fF]00:[\da-fA-F]{1,4}$/.test(bareHost);
  const loopback = bareHost === 'localhost' || bareHost === '::1' || ipv4Loopback || ipv6MappedLoopback;
  if (parsedBase.protocol !== 'https:' && !loopback) {
    return { error: 'AI 配置错误：AI_BASE_URL 远端端点必须为 HTTPS（精确回环地址允许 HTTP）' };
  }
  const url = parsedBase.toString();
  const host = parsedBase.host;
  // 模型特用字段（如 chat_template_kwargs）按需注入：非法 JSON/非对象即配置错误 fail-fast。
  let chatTemplateKwargs = null;
  const kwargsRaw = String(env.AI_CHAT_TEMPLATE_KWARGS ?? '').trim();
  if (kwargsRaw) {
    try { chatTemplateKwargs = JSON.parse(kwargsRaw); } catch { chatTemplateKwargs = null; }
    if (!chatTemplateKwargs || typeof chatTemplateKwargs !== 'object' || Array.isArray(chatTemplateKwargs)) {
      return { error: 'AI 配置错误：AI_CHAT_TEMPLATE_KWARGS 非法（须为 JSON 对象，模型特用字段）' };
    }
  }
  const modelKey = String(env.AI_MODEL || '') + '|' + url;
  // 结构化输出优先；模型拒绝（400/422/invalid_request）则降级拼 JSON_RESPONSE_INSTRUCTION 按纯文本重试，
  // 并记住该模型此后直接走降级（与 generateSmallModelText 同源）。
  let useStructured = structured && !fallbackModels.has(modelKey);
  const makePayload = () => ({
    model: env.AI_MODEL,
    messages: [
      { role: 'system', content: useStructured ? prompt.system : prompt.system + '\n\n' + JSON_RESPONSE_INSTRUCTION },
      { role: 'user', content: prompt.user },
    ],
    temperature: numZeroOk(env.AI_TEMPERATURE, 0.2),
    top_p: num(env.AI_TOP_P, 1),
    max_tokens: num(env.AI_MAX_TOKENS, 2400),
    stream: !['0', 'false', 'no', 'off'].includes(String(env.AI_STREAM ?? '').trim().toLowerCase()),
    ...(useStructured ? { response_format: { type: 'json_schema', json_schema: { name: 'walkthrough', strict: true, schema: WALKTHROUGH_SCHEMA } } } : {}),
    ...(chatTemplateKwargs ? { chat_template_kwargs: chatTemplateKwargs } : {}),
  });
  let payload = makePayload();
  const attempts = Math.min(5, num(env.AI_MAX_ATTEMPTS, 3));
  const baseMs = Math.min(10000, num(env.AI_RETRY_BACKOFF_MS, 2000));
  const waitCap = Math.min(30000, num(env.AI_MAX_RETRY_WAIT_MS, 30000));
  let clearTimersRef = null;
  let res = null;
  let lastError = null;
  let skipBackoff = false;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt > 1 && !skipBackoff) {
      const wait = lastError.retryAfterMs == null ? Math.min(waitCap, baseMs * 2 ** (attempt - 2)) : lastError.retryAfterMs;
      note(`ai-retry attempt=${attempt}/${attempts} wait=${wait}ms source=${lastError.retryAfterMs == null ? 'backoff' : 'retry-after'}`);
      await new Promise((r) => setTimeout(r, wait));
    }
    skipBackoff = false;
    let e = null;
    res = null;
    const totalMs = num(env.AI_TIMEOUT_MS, 60000);
    const ctrl = new AbortController();
    const totalTimer = setTimeout(() => ctrl.abort(new Error('AI 总超时')), totalMs);
    let ttftTimer = setTimeout(() => ctrl.abort(new Error('AI TTFT 超时')), Math.min(num(env.AI_TTFT_MS, 30000), totalMs));
    const clearTtft = () => { if (ttftTimer) { clearTimeout(ttftTimer); ttftTimer = null; } };
    const clearTimers = () => { clearTtft(); clearTimeout(totalTimer); };
    clearTimersRef = clearTimers;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        signal: ctrl.signal,
        // 禁跟随重定向：3xx 会把 POST body 与 Bearer 转给重定向目标。
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AI_API_KEY}` },
        body: JSON.stringify(payload),
      });
    } catch (err) { e = err; clearTimers(); }
    const bad = !res || res.ok === false || (res.status && (res.status < 200 || res.status >= 300));
    if (e == null && !bad) {
      if (isSse(res)) {
        try {
          const sse = await readSse(res, clearTtft);
          clearTimers();
          note(`ai-call-ok attempt=${attempt} mode=sse`);
          if (!sse.content.trim()) return { error: 'AI 响应缺 message.content' };
          if (sse.finish !== 'stop') return { error: 'AI 响应被截断：finish_reason=' + sanitize(sse.finish) };
          return { content: sse.content };
        } catch (err2) { e = err2; clearTimers(); }
      } else {
        clearTtft();
        note(`ai-call-ok attempt=${attempt} mode=json`);
        lastError = null;
        break;
      }
    }
    // 总超时计时器保持活跃覆盖错误响应正文读取（await res.text() 受 AI_TIMEOUT_MS 与 abort 控制），读取结束后统一清理；
    // 结构化拒绝响应仍进入既有降级路径。
    const status = res && Number(res.status);
    const transient = e != null || !res || status === 429 || (status >= 500 && status <= 599);
    let rejectionBody = '';
    if (useStructured && !transient && res && typeof res.text === 'function') {
      try { rejectionBody = String(await res.text()); } catch { rejectionBody = ''; }
    }
    clearTimers();
    if (useStructured && (status === 400 || status === 422 || /invalid_request|response_format|json_schema/i.test(rejectionBody))) {
      fallbackModels.add(modelKey);
      useStructured = false;
      payload = makePayload();
      note('ai-structured-fallback model=' + sanitize(env.AI_MODEL));
      skipBackoff = true;
      lastError = null;
      continue;
    }
    lastError = {
      kind: e != null ? 'transport' : transient ? 'upstream' : 'config',
      brief: e != null ? '请求异常：' + sanitize(e && e.message) : '非 2xx：' + (Number.isFinite(status) ? status : '无响应'),
      status: e != null ? null : (Number.isFinite(status) ? status : null),
      retryAfterMs: e == null && res && status === 429 ? retryAfterMs(res, waitCap) : null,
    };
    note(`ai-upstream-error attempt=${attempt}/${attempts} kind=${lastError.kind} status=${lastError.status == null ? 'n/a' : lastError.status} host=${host}`);
    if (!transient) {
      return { error: `AI 非 2xx：${lastError.status == null ? '无响应' : lastError.status}（配置类错误不重试：核对 AI_API_KEY/AI_BASE_URL/AI_MODEL 与 agnes CN/国际版本同端点配套）` };
    }
  }
  if (lastError != null || !res || res.ok === false || (res.status && (res.status < 200 || res.status >= 300))) {
    const suffix = attempts > 1 ? '（重试后仍失败）' : '';
    return { error: `AI ${lastError.kind === 'transport' ? '请求异常' + suffix + '：' + lastError.brief.replace(/^请求异常：/, '') : '非 2xx' + suffix + '：' + (lastError.status == null ? '无响应' : lastError.status)}` };
  }
  let json;
  try { json = typeof res.json === 'function' ? await res.json() : res; } catch (e) {
    if (clearTimersRef) clearTimersRef();
    if (e && (e.name === 'AbortError' || /超时/.test(String(e && e.message)))) {
      return { error: 'AI 请求异常（回退面中止）：' + sanitize(e && e.message) };
    }
    return { error: 'AI 响应不可解析：' + sanitize(e && e.message) };
  }
  if (clearTimersRef) clearTimersRef();
  const choice = json && json.choices && json.choices[0];
  const content = choice && choice.message && choice.message.content;
  if (typeof content !== 'string' || !content.trim()) return { error: 'AI 响应缺 message.content' };
  if (choice.finish_reason !== 'stop') return { error: 'AI 响应被截断：finish_reason=' + sanitize(choice.finish_reason) };
  return { content };
}

// 模型输出的结构校验归 S9（输出畸形），不归 S8（S8 只表调用本身不可信）。
function parseModelJson(content) {
  let bare = String(content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = bare.indexOf('{');
  const end = bare.lastIndexOf('}');
  if (start >= 0 && end > start) bare = bare.slice(start, end + 1);
  let parsed;
  try { parsed = JSON.parse(bare); } catch { return { error: 'AI 输出不是合法 JSON' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'AI 输出非对象' };
  return parsed;
}

const skip = (skipCode, skipReason) => ({ skipCode, skipReason });

export async function runAutoFill(deps) {
  const { env, gh, fetchImpl, warn = () => {}, notice = () => {} } = deps;
  const report = (code, reason) => { warn(`SKIP ${code}: ${sanitize(reason)}`); return skip(code, reason); };
  const note = (text) => { notice(`NOTE ${sanitize(text)}`); };
  // bot 身份：评论归属按作者登录名判定（GITHUB_TOKEN 默认即 github-actions[bot]；自定义 App/PAT 用 AUTO_FILL_PR_BOT_LOGIN 覆盖）。
  const botLogin = String(env.AUTO_FILL_PR_BOT_LOGIN ?? 'github-actions[bot]').trim().toLowerCase();

  const enabled = String(env.AUTO_FILL_PR_ENABLED == null ? '' : env.AUTO_FILL_PR_ENABLED).trim().toLowerCase();
  if (['false', 'off', 'no', '0'].includes(enabled)) return report('S11', 'AUTO_FILL_PR_ENABLED 显式停用');

  if (!env.GITHUB_TOKEN || !env.PR_NUMBER || !env.REPO || !env.HEAD_SHA || !env.BASE_REF) return report('S1', '缺少 GITHUB_TOKEN/PR_NUMBER/REPO/HEAD_SHA/BASE_REF');
  if (!env.AI_API_KEY || !env.AI_BASE_URL || !env.AI_MODEL) return report('S2', '缺少 AI_API_KEY/AI_BASE_URL/AI_MODEL');

  const prPath = `repos/${env.REPO}/pulls/${env.PR_NUMBER}`;
  const pr = await gh.get(prPath);
  if (!pr || pr.state !== 'open') return report('S3', 'PR 非 open 态');
  if (pr.draft === true) return report('S4', 'PR 仍为 draft');

  const lines = String(pr.body || '').replace(/\r\n/g, '\n').split('\n');
  const inFence = fenceFlags(lines);
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (inFence[i]) continue;
    if (MANUAL_LINE_RE.test(l)) return report('S5', '现存正文有整行 pr-manual 接管标记');
  }
  if (!pr.head || pr.head.sha !== env.HEAD_SHA) return report('S6', '取数后 head 与事件 head 不一致');
  if (pr.base?.ref !== env.BASE_REF || (pr.base?.repo?.full_name && pr.base.repo.full_name !== env.REPO)) return report('S6', '取数后 base 与事件 base 不一致');

  // 幂等短路闸：同 head 上已有本运行佐证 status（context=auto-fill-pr、state=success、description 含同一
  //   base/head）→ 本次运行已处理过，直接 S0 短路。status 读取失败 fail-open。
  try {
    const st = await gh.get(`repos/${env.REPO}/commits/${env.HEAD_SHA}/status`);
    const corroborated = (st?.statuses || []).some((s) => {
      if (!s || s.state !== 'success' || s.context !== 'auto-fill-pr') return false;
      const m = /^auto-filled PR #([1-9]\d*) base (\S+) head ([0-9a-f]{40})$/.exec(String(s.description || ''));
      return Boolean(m) && m[1] === String(env.PR_NUMBER) && m[2] === String(env.BASE_REF) && m[3] === String(env.HEAD_SHA);
    });
    if (corroborated) return report('S0', '本 head 已有成功佐证（幂等短路）：reopen/重复投递无需重写');
  } catch { /* status 读取失败 → fail-open 全链照跑 */ }

  const commitRaw = await gh.get(`${prPath}/commits`);
  const fileRaw = await gh.get(`${prPath}/files`);
  let commits = (commitRaw && commitRaw.commits || []).map((c) => ({
    sha: c.sha,
    message: nfc((c.commit && c.commit.message) || c.message || ''),
  }));
  const totalCommits = commits.length;
  let files = (fileRaw && fileRaw.files) || [];
  if (files.length > num(env.MAX_FILES, 200)) {
    files = files.slice(0, num(env.MAX_FILES, 200));
    note('files-tail-dropped');
  }
  const maxCommitChars = num(env.MAX_COMMIT_CHARS, 12000);
  while (commits.reduce((n, c) => n + c.message.length, 0) > maxCommitChars && commits.length > 1) {
    commits = commits.slice(1);
    note('commits-oldest-dropped');
  }
  // patch 预算：生成文件不占预算（buildDigest 亦剔除）；超预算时按 hunk 逐段裁剪，
  //   预算内非生成 hunk 全量保留，避免全量清空使导读失去源码证据（先到先得，预算耗尽后其余 patch 置空）。
  const maxPatchChars = num(env.MAX_PATCH_CHARS, 60000);
  let patchBudget = maxPatchChars;
  let patchTrimmed = false;
  for (const f of files) {
    if (GENERATED_PATH_RE.test(String(f.filename || ''))) continue;
    const patch = String(f.patch || '');
    if (patch.length <= patchBudget) { patchBudget -= patch.length; continue; }
    patchTrimmed = true;
    const parts = patch.split(/^@@ /m);
    let kept = parts[0];
    for (let i = 1; i < parts.length; i += 1) {
      const chunk = '@@ ' + parts[i];
      if (kept.length + chunk.length > patchBudget) break;
      kept += chunk;
    }
    f.patch = kept;
    patchBudget -= kept.length;
  }
  if (patchTrimmed) note('patch-trimmed');

  const scopeHint = [...new Set(files.map((f) => String(f.filename).split('/')[0]))];
  const statsText = `${pr.changed_files || files.length} 文件，+${pr.additions || 0}/-${pr.deletions || 0}, ${totalCommits} commits`;
  const scopes = allowedScopes(env, scopeHint);
  const { aliases, generated, digestText, truncated } = buildDigest(files, {
    scope: 'pr',
    maxDigestChars: num(env.MAX_DIGEST_CHARS, 120000),
  });
  if (truncated) note('digest-truncated');

  // 重新生成时读取旧导读大纲作为重新锚定材料（读取失败 fail-open）。
  let previousOutline = '';
  try {
    const listed = await gh.get(`repos/${env.REPO}/issues/${env.PR_NUMBER}/comments`);
    const arr = Array.isArray(listed) ? listed : (listed && listed.comments) || [];
    const own = arr.filter((c) => c && typeof c.body === 'string' && c.body.trimStart().startsWith(COMMENT_MARKER)
      && String((c.user && c.user.login) || '').toLowerCase() === botLogin).pop();
    if (own) previousOutline = stripSyncSentinels(own.body.replace(COMMENT_MARKER, '')).trim();
  } catch { /* fail-open */ }

  const prompt = buildPrompt({
    prNumber: env.PR_NUMBER, baseRef: env.BASE_REF, headSha: env.HEAD_SHA,
    fileCount: files.length, commitCount: totalCommits, scopes, digestText,
    preferences: env.AI_PREFERENCES ?? env.AI_WALKTHROUGH_PREFERENCES ?? '',
    previousOutline, env,
  });
  if (prompt.readiness.code) return report('S8', `${prompt.readiness.code}: 输入 ${prompt.readiness.used} 字符超过预算 ${prompt.readiness.budget}`);
  const ai = await callAI({ fetchImpl, env, prompt, note });
  if (ai.error) return report('S8', ai.error);
  const raw = parseModelJson(ai.content);
  if (raw.error) return report('S9', raw.error);
  const normalized = normalizeWalkthrough(raw, { aliases, files, generated });
  if (normalized.error) return report('S9', normalized.error);
  const walkthrough = normalized.walkthrough;
  const modelTitle = walkthrough.title;
  const renderedBody = renderWalkthrough(walkthrough, { aliases });

  const draftLines = renderedBody.split('\n');
  for (let i = 0; i < draftLines.length; i += 1) {
    if (MANUAL_LINE_RE.test(draftLines[i]) || CRAB_LINE_RE.test(draftLines[i]) || /<!--\s*auto-fill-pr:/.test(draftLines[i])) {
      return report('S10', '模型输出含接管标记或 bot 哨兵整行');
    }
  }
  // 未闭合围栏闸：对正文行尾追加空行后的 inFence 读数即「全文处理完是否仍开栏」，开栏未闭合归 S9。
  const draftFence = fenceFlags([...draftLines, '']);
  if (draftFence[draftFence.length - 1]) return report('S9', '模型正文含未闭合代码围栏');

  // S5/S6 写前全局闸：任何 PATCH 前复核最新 PR；命中整包早退，禁 PATCH 与佐证 status。
  const recheckWriteGates = async () => {
    const latest = await gh.get(prPath);
    if (!latest || latest.state !== 'open') {
      return { stateDrift: '写前 PR 非 open 态' };
    }
    if (latest.draft === true) {
      return { stateDrift: '写前 PR 为 draft' };
    }
    if (!latest || !latest.head || latest.head.sha !== env.HEAD_SHA) {
      return { headDrift: '写前 head 与事件 head 不一致' };
    }
    if (latest.base?.ref !== env.BASE_REF || (latest.base?.repo?.full_name && latest.base.repo.full_name !== env.REPO)) {
      return { headDrift: '写前 base 与事件 base 不一致' };
    }
    const ls = String(latest.body || '').replace(/\r\n/g, '\n').split('\n');
    const f = fenceFlags(ls);
    for (let i = 0; i < ls.length; i += 1) {
      if (!f[i] && MANUAL_LINE_RE.test(ls[i])) return { manualMarker: true };
    }
    return { latest };
  };

  const bodyOutcome = await (async () => {
    const fail = (error) => ({ bodyError: error });
    const digest = renderedBody.trim();
    const secs = sectionsOf(digest).map((s) => s.name);
    if (secs[0] !== DIGEST_SECTION) return fail('小节结构不符（须以 `## 变更导读` 开头）：' + secs.join(','));
    const digestLines = digest.split('\n');
    const digestFlags = fenceFlags(digestLines);
    const prose = digestLines.filter((_, i) => !digestFlags[i]).join('\n');
    if (RESULT_FORBIDDEN_RE.test(digest) || RESULT_CONCLUSION_RE.test(prose)) return fail('头部区出现命令输出字面量（疑为编造验证结论）');

    const withStats = injectStats(digest, statsText);
    const syncSentinelLine = `<!-- auto-fill-pr: synced head=${env.HEAD_SHA} -->`;
    const finalBody = stripSyncSentinels(withStats).trimEnd() + '\n\n' + syncSentinelLine + '\n';
    const finalLines = finalBody.split('\n');
    if (fenceFlags([...finalLines, ''])[finalLines.length]) return fail('最终正文围栏未闭合');
    if (finalBody.length > MAX_FINAL_BODY_CHARS) return fail('最终正文超长 ' + finalBody.length);

    // 写前复核：脚本不再改写 PR 正文，正文在 AI 往返期间的变化不抑制评论（作者持有正文）；CAS 承载点移至评论 upsert 写前 id 复核。
    const gate = await recheckWriteGates();
    if (gate.stateDrift) return { stateDrift: gate.stateDrift };
    if (gate.manualMarker) return { manualMarker: true };
    if (gate.headDrift) return { headDrift: gate.headDrift };
    return { finalBody };
  })();

  if (bodyOutcome.stateDrift) {
    return report(String(bodyOutcome.stateDrift || '').includes('draft') ? 'S4' : 'S3', '写前复核发现 ' + bodyOutcome.stateDrift);
  }
  if (bodyOutcome.manualMarker) return report('S5', '写前复核发现新接管标记');
  if (bodyOutcome.headDrift) return report('S6', bodyOutcome.headDrift);
  const titleRes = normalizeTitle(modelTitle, scopes);
  const bodyError = bodyOutcome.bodyError || null;
  const titleError = titleRes.error || null;
  if (titleError && bodyError) {
    return report('S9', titleError + '；' + bodyError);
  }
  if (bodyError) {
    const gate2 = await recheckWriteGates();
    if (gate2.stateDrift) return report('S3', '写前复核发现 ' + gate2.stateDrift);
    if (gate2.manualMarker) return report('S5', '写前复核发现新接管标记');
    if (gate2.headDrift) return report('S6', gate2.headDrift);
    note('body-not-updated: ' + bodyError);
  }
  if (titleError) note('title-not-updated: ' + titleError);

  // 生成内容写入 bot 自有评论（首行 marker）；评论先行、标题后行，两侧独立成败。
  const commentsPath = `repos/${env.REPO}/issues/${env.PR_NUMBER}/comments`;
  const writeGeneratedComment = async (bodyText) => {
    const listMarked = async () => {
      const listed = await gh.get(commentsPath);
      const arr = Array.isArray(listed) ? listed : (listed && listed.comments) || [];
      // 身份闸：只认「标记前缀 + 作者登录名匹配预期机器人」的评论。marker 是公开文本，
      // 人类复制 marker 发评论时不得被误判为 bot 评论而遭 PATCH 覆盖；作者缺失/不符一律不认（宁重发不误改）。
      return arr.filter((c) => c && Number.isSafeInteger(c.id) && typeof c.body === 'string' && c.body.trimStart().startsWith(COMMENT_MARKER)
        && String((c.user && c.user.login) || '').toLowerCase() === botLogin);
    };
    let existing;
    try {
      const marked = await listMarked();
      existing = marked.length > 0 ? marked[marked.length - 1] : null;
    } catch { existing = null; }
    const commentBody = COMMENT_MARKER + '\n\n' + bodyText;
    if (existing) {
      // 评论 upsert 写前复核：再列举确认目标评论 id 未变（PATCH 前一致性检查）。
      let target;
      try {
        const confirm = await listMarked();
        target = confirm.length > 0 ? confirm[confirm.length - 1] : null;
      } catch { target = existing; }
      if (target) await gh.patch(`repos/${env.REPO}/issues/comments/${target.id}`, { body: commentBody });
      else await gh.post(commentsPath, { body: commentBody });
    } else {
      await gh.post(commentsPath, { body: commentBody });
    }
  };
  let commentError = null;
  if (!bodyError) {
    try {
      await writeGeneratedComment(bodyOutcome.finalBody);
    } catch (err) {
      commentError = '机器人评论写入失败：' + sanitize(err && err.message);
    }
  }
  if (commentError) note('body-not-updated: ' + commentError);
  let patchFailed = null;
  if (!titleError) {
    try {
      await gh.patch(prPath, { title: titleRes.title });
    } catch (err) {
      patchFailed = 'PATCH 失败：' + sanitize(err && err.message);
    }
  }
  if (patchFailed) return report('S12', patchFailed);

  // 佐证 status：仅在标题与评论两侧均成功时落 success（失败侧保留重跑机会）。
  const bodyWritten = !bodyError && commentError === null;
  if (!titleError && bodyWritten) {
    try {
      await gh.postStatus(env.HEAD_SHA, {
        state: 'success',
        context: 'auto-fill-pr',
        description: `auto-filled PR #${env.PR_NUMBER} base ${String(env.BASE_REF)} head ${String(env.HEAD_SHA)}`,
        target_url: String(env.RUN_URL || ''),
      });
    } catch (err) {
      warn(`NOTE auto-fill status write failed (labeler will mark stale): ${sanitize(err && err.message)}`);
    }
  } else {
    warn(`NOTE partial write (title=${titleError ? 'fail' : 'ok'}, body=${bodyWritten ? 'fail' : 'ok'}): no corroboration status, rerun can fill missing side`);
  }
  const updated = { title: !titleError, body: bodyWritten };
  return {
    updated: updated.title || updated.body,
    title: updated.title ? titleRes.title : undefined,
    body: updated.body ? bodyOutcome.finalBody : undefined,
    detail: updated,
  };
}

// ---------------------------------------------------------------- CLI 入口
// Actions 里以 `node .github/scripts/auto-fill-pr.mjs` 执行；被 import 时（自测/变异锚）不触发。
function isCliEntry() {
  const invoked = process.argv[1];
  if (!invoked) return false;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const a = real(path.resolve(invoked));
  const b = real(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

const isDirectRun = isCliEntry();

// 分页聚合工厂（CLI 与自测共用）：10 页触顶且末页仍满页 → 显式 NOTE paged-cap-hit，不静默截断。
export function makePaged(request, note = () => {}) {
  return async (p, key) => {
    const acc = [];
    let fullLast = false;
    for (let page = 1; page <= 10; page += 1) {
      const chunk = await request(`${p}?per_page=100&page=${page}`, {});
      if (!Array.isArray(chunk)) { fullLast = false; break; }
      acc.push(...chunk);
      fullLast = chunk.length >= 100;
      if (chunk.length < 100) break;
    }
    if (fullLast) note('paged-cap-hit');
    return { [key]: acc };
  };
}

function makeCliDeps(env) {
  const apiBase = String(env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const headers = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'auto-fill-pr-workflow',
  };
  const request = async (p, init) => {
    const res = await fetch(new URL(apiBase + '/' + p), { ...init, headers: { ...headers, ...(init && init.headers || {}) } });
    if (!res.ok) throw new Error(`REST ${init && init.method || 'GET'} ${p} -> ${res.status}`);
    return res.json();
  };
  const paged = makePaged(request, (text) => process.stdout.write(`::warning::NOTE ${sanitize(text)}\n`));
  return {
    env,
    gh: {
      get: async (p) => {
        if (p.endsWith('/commits')) return paged(p, 'commits');
        if (p.endsWith('/files')) return paged(p, 'files');
        if (p.endsWith('/comments')) return paged(p, 'comments');
        return request(p, {});
      },
      patch: async (p, payload) => request(p, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      post: async (p, payload) => request(p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      postStatus: async (sha, payload) => request(`repos/${env.REPO}/statuses/${sha}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    },
    fetchImpl: (url, init) => fetch(url, init),
    log: (m) => process.stdout.write(String(m) + '\n'),
    warn: (m) => process.stdout.write(`::warning::${sanitize(m)}\n`),
    notice: (m) => process.stdout.write(`::notice::${sanitize(m)}\n`),
  };
}

if (isDirectRun) {
  try {
    const result = await runAutoFill(makeCliDeps(process.env));
    process.stdout.write(`RESULT ${sanitize(JSON.stringify({ skipCode: result.skipCode || null, updated: Boolean(result.updated) }))}\n`);
    process.exitCode = 0;
  } catch (error) {
    process.stdout.write(`::error::auto-fill 未知异常 ${sanitize(error && error.message)}\n`);
    process.exitCode = 1;
  }
}
