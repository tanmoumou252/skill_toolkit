// auto-fill-pr-workflow-selftest.mjs — PR 标题与结构化变更导读评论工作流的常驻自测（零依赖，仅 Node 内置模块）。
// 顺序铁律：行为用例（record，非抛出）在前，结构锚（check，首错即停）在后。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(root, '.github', 'scripts', 'auto-fill-pr.mjs');
const workflowPath = path.join(root, '.github', 'workflows', 'auto-fill-pr.yml');
const labelerWorkflowPath = path.join(root, '.github', 'workflows', 'bot-review-labeler.yml');
const readOrNull = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');

// 插值进 run/command 行是脚本注入面；env:/with: 传参插值是安全形态，不在扫描面。
function runInterpCount(text) {
  const ls = text.split('\n');
  let hits = 0;
  for (let i = 0; i < ls.length; i += 1) {
    const m = /^(\s*)(?:- +)?(?:"run"|'run'|run):\s*(.*)$/.exec(ls[i]);
    if (!m) continue;
    if (m[2] && !/^[|>](?:[-+]?\d*|\d*[-+])(?:\s+#.*)?$/.test(m[2])) {
      if (m[2].includes('${{')) hits += 1;
      continue;
    }
    const ind = m[1].length;
    for (let j = i + 1; j < ls.length; j += 1) {
      if (!ls[j].trim()) continue;
      if ((/^([ \t]*)/.exec(ls[j])[1]).length <= ind) break;
      if (ls[j].includes('${{')) { hits += 1; break; }
    }
  }
  return hits;
}

let behaviorFailures = 0;
const failed = [];
function record(name, ok, detail = '') {
  if (ok) { console.log(`OK   ${name}`); return; }
  behaviorFailures += 1; failed.push(name);
  console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
}
function check(name, ok, detail = '') {
  if (!ok) throw new Error(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`OK   ${name}`);
}

const COMMENT_MARKER = '<!-- auto-fill-pr: generated -->';
const BASE_ENV = {
  GITHUB_TOKEN: 'tok', REPO: 'o/r', PR_NUMBER: '8', HEAD_SHA: 'HEAD', BASE_REF: 'wip',
  AI_API_KEY: 'key', AI_BASE_URL: 'https://example.test/v1', AI_MODEL: 'some-model',
  MAX_PATCH_CHARS: '60000', MAX_FILES: '200', MAX_COMMIT_CHARS: '12000', AI_MAX_TOKENS: '2400',
  AI_RETRY_BACKOFF_MS: '1',
};
const FILES = [
  { filename: '.github/workflows/auto-fill-pr.yml', status: 'added', additions: 60, deletions: 0, patch: '@@ -0,0 +1,3 @@\n+name: x' },
  { filename: '.github/scripts/auto-fill-pr.mjs', status: 'added', additions: 300, deletions: 0, patch: '@@ -0,0 +1,3 @@\n+export' },
  { filename: '.github/pull_request_template.md', status: 'added', additions: 13, deletions: 0, patch: '@@ -0,0 +1,2 @@\n+## 概述' },
  { filename: 'checks/auto-fill-pr-workflow-selftest.mjs', status: 'added', additions: 400, deletions: 0, patch: '@@ -0,0 +1,3 @@\n+import' },
  { filename: 'checks/package.json', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-a\n+b' },
];
const COMMITS = [{ sha: 'a1', commit: { message: '✨ feat(ci): PR 标题自动填充与变更导读评论\n\n- 【新增】变更导读评论' } }];
const basePr = (over = {}) => ({
  number: 8, state: 'open', draft: false, body: '', title: '旧标题',
  head: { sha: 'HEAD' }, base: { ref: 'wip', repo: { full_name: 'o/r' } }, updated_at: '2026-01-01T00:00:00Z',
  additions: 40, deletions: 8, changed_files: 5, ...over,
});

// OpenCode 结构化导读夹具：story / diagram / focus / chapters[].stops[].hunks / routine。
function aiWalkthrough(over = {}) {
  return {
    title: 'feat(ci): 新增正文自动填充工作流与哨兵守恒尾块闸',
    story: '把机器人评论从 PR 描述副本改为变更导读：作者持有 PR 描述，机器人按 hunk 别名给出代码故事与复查焦点。参见 [[h1]]。',
    diagram: [
      { from: 'PR diff', to: 'hunk digest', when: '收集差异后' },
      { from: 'hunk digest', to: '结构化导读', when: '模型归一后' },
    ],
    focus: '先看 `h1` 对应的入口契约与 `h2` 的校验闸。',
    chapters: [{
      title: '导读生成主线',
      icon: 'gear',
      blurb: '从 patch 到 Story/Code 评论。',
      stops: [{
        title: '入口与校验',
        hunks: ['h1', 'h2'],
        importance: 'critical',
        prose: '把逐行复述改为按 hunk 别名组织的行为解释，旧行为是覆盖 PR 正文，新行为是更新 bot 自有评论。',
        observations: [{ kind: 'decision', note: '评论 upsert 按作者登录名判定，避免覆盖人类复制的 marker。' }],
      }],
    }],
    routine: [{ path: 'checks/package.json', note: '自测继续接入默认 test 链。' }],
    ...over,
  };
}
const defaultAiJson = (opts = {}) => JSON.stringify(aiWalkthrough({
  ...(opts.title ? { title: opts.title } : {}),
  ...(opts.aiWalkthrough || {}),
}));

let runAutoFill = null;
let makePaged = null;
let fenceFlags = null;
let buildDigest = null;
let normalizeWalkthrough = null;
let renderWalkthrough = null;
let computeReadiness = null;
let buildPrompt = null;
let WALKTHROUGH_SYSTEM = '';
let JSON_RESPONSE_INSTRUCTION = '';
let WALKTHROUGH_SCHEMA = null;
let WALKTHROUGH_LIMITS = null;
let FALLBACK_MODELS = null;
let loadErr = null;
try {
  const mod = await import(pathToFileURL(scriptPath).href);
  if (typeof mod.runAutoFill === 'function') runAutoFill = mod.runAutoFill;
  else loadErr = new Error(`export runAutoFill is ${typeof mod.runAutoFill}`);
  makePaged = mod.makePaged;
  fenceFlags = mod.fenceFlags;
  buildDigest = mod.buildDigest;
  normalizeWalkthrough = mod.normalizeWalkthrough;
  renderWalkthrough = mod.renderWalkthrough;
  computeReadiness = mod.computeReadiness;
  buildPrompt = mod.buildPrompt;
  WALKTHROUGH_SYSTEM = mod.WALKTHROUGH_SYSTEM;
  JSON_RESPONSE_INSTRUCTION = mod.JSON_RESPONSE_INSTRUCTION;
  WALKTHROUGH_SCHEMA = mod.WALKTHROUGH_SCHEMA;
  WALKTHROUGH_LIMITS = mod.WALKTHROUGH_LIMITS;
  FALLBACK_MODELS = mod.FALLBACK_MODELS;
} catch (e) { loadErr = e; }
record('autofill-impl-importable', runAutoFill !== null, loadErr ? String(loadErr.message || loadErr) : '');
record('autofill-pipeline-exports-present',
  [makePaged, fenceFlags, buildDigest, normalizeWalkthrough, renderWalkthrough, computeReadiness, buildPrompt, WALKTHROUGH_SCHEMA, FALLBACK_MODELS]
    .every((x) => x != null) && typeof WALKTHROUGH_SYSTEM === 'string' && typeof JSON_RESPONSE_INSTRUCTION === 'string');

async function runCase(opts = {}) {
  if (!runAutoFill) return { err: loadErr, logs: [], patches: [], calls: { get: 0, patch: 0 }, reqText: '', aiInit: null };
  const env = { ...BASE_ENV, ...(opts.env || {}) };
  const pr0 = basePr({ ...(opts.pr || {}), ...(opts.existingBody === undefined ? {} : { body: opts.existingBody }) });
  const pr1 = opts.prAfter ? basePr({ ...pr0, ...opts.prAfter }) : pr0;
  const pr2 = opts.prAfter2 ? basePr({ ...pr1, ...opts.prAfter2 }) : pr1;
  const calls = { get: 0, patch: 0, post: 0, paths: [] };
  const patches = [];
  const botComments = opts.botComments || [];
  let prSeen = 0;
  const gh = {
    get: async (p) => {
      calls.get += 1; calls.paths.push(p);
      if (p.endsWith('/commits')) return { commits: opts.commits ?? COMMITS };
      if (p.endsWith('/files')) return { files: opts.files ?? FILES };
      if (/\/status$/.test(p)) {
        const list = opts.headStatuses || [];
        return { state: list[0]?.state || 'pending', statuses: list };
      }
      if (/\/issues\/\d+\/comments$/.test(p)) return botComments.map((c) => ({ id: c.id, body: c.body, user: c.user }));
      prSeen += 1; return prSeen === 1 ? pr0 : (prSeen === 2 ? pr1 : pr2);
    },
    patch: async (p, payload) => { calls.patch += 1; patches.push({ p, payload }); return {}; },
    post: async (p, payload) => {
      if (opts.failComment) throw new Error('comment 500');
      calls.post += 1; patches.push({ p, payload });
      botComments.push({ id: 9000 + botComments.length, body: String(payload.body || '') });
      return {};
    },
    postStatus: async (sha, payload) => { calls.postStatus = (calls.postStatus || 0) + 1; calls.lastStatus = { sha, ...payload }; return {}; },
  };
  const logs = [];
  let reqText = '';
  let aiInit = null;
  const aiJson = opts.aiJson ?? defaultAiJson(opts);
  const fetchImpl = opts.fetchImpl ?? (async (url, init) => {
    aiInit = init;
    reqText = typeof init?.body === 'string' ? init.body : '';
    if (opts.aiHttpStatus) return { ok: false, status: opts.aiHttpStatus, json: async () => ({}) };
    const finish = opts.finishReason ?? 'stop';
    if (opts.aiContentNull) return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: finish }] }) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: aiJson }, finish_reason: finish }] }) };
  });
  const sink = (tag) => (m) => { logs.push(`${tag} ${String(m)}`); };
  try {
    const out = await runAutoFill({ env, gh, fetchImpl, log: sink('LOG'), warn: sink('WARN'), notice: sink('NOTE') });
    return { err: null, out, logs, patches, calls, reqText, aiInit };
  } catch (e) { return { err: e, logs, patches, calls, reqText, aiInit }; }
}

const skipIs = (r, code) => r.err === null && r.out?.skipCode === code && (r.patches || []).length === 0;
const skipWith = (r, code, frag) => skipIs(r, code) && String(r.out?.skipReason || '').includes(frag);
const bodyWrite = (r) => (r.patches || []).find((x) => x && Object.hasOwn(x.payload || {}, 'body'));
const titleWrite = (r) => (r.patches || []).find((x) => x && Object.hasOwn(x.payload || {}, 'title'));
const wroteOne = (r) => r.err === null && r.out?.updated === true
  && Boolean(bodyWrite(r)) && Boolean(titleWrite(r)) && r.patches.length === 2;
const bodyFailWith = (r, frag) => r.err === null && r.patches.length === 1 &&
  r.patches[0].payload.title && r.patches[0].payload.body === undefined &&
  r.out?.updated === true && r.out?.detail?.body === false && r.out?.detail?.title === true &&
  r.logs.join('\n').includes('body-not-updated') && r.logs.join('\n').includes(frag);
const titleFailWith = (r, frag) => r.err === null && r.patches.length === 1 &&
  r.patches[0].payload.body && r.patches[0].payload.title === undefined &&
  r.out?.updated === true && r.out?.detail?.title === false && r.out?.detail?.body === true &&
  r.logs.join('\n').includes('title-not-updated') && r.logs.join('\n').includes(frag);
const payloadOf = (r) => { try { return JSON.parse(r.reqText); } catch { return {}; } };

// A. 正向：Story / Code 渲染、结构化请求、digest、偏好与容量预算
{
  const r = await runCase({});
  const comment = String(r.patches[0]?.payload?.body || '');
  record('autofill-positive-writes-exactly-once', wroteOne(r), `err=${r.err && r.err.name} patches=${r.patches.length}`);
  record('autofill-positive-title-emoji-filled-by-script',
    String(titleWrite(r)?.payload?.title || '').startsWith('✨ feat(ci): '), 'title=' + String(titleWrite(r)?.payload?.title));
  record('autofill-positive-comment-starts-with-marker',
    comment.startsWith(COMMENT_MARKER + '\n\n## 变更导读'), 'head=' + comment.slice(0, 60));
  record('autofill-positive-story-diagram-focus-chapters-stats-sentinel',
    comment.includes('### 故事') && comment.includes('把机器人评论从 PR 描述副本改为变更导读')
    && comment.includes('### 流程') && comment.includes('- PR diff → hunk digest（收集差异后）')
    && comment.includes('### 焦点') && comment.includes('#### 1. ⚙️ 导读生成主线')
    && comment.includes('**入口与校验** · critical · `h1`')
    && comment.includes('- 【decision】评论 upsert')
    && comment.includes('5 文件，+40/-8, 1 commits')
    && comment.includes('<!-- auto-fill-pr: synced head=HEAD -->'), 'head=' + comment.slice(0, 160));
  record('autofill-positive-story-internal-link-resolved',
    comment.includes('参见 `h1`。') && !comment.includes('[[h1]]'), 'story=' + comment.slice(0, 160));
  record('autofill-positive-write-paths',
    r.patches[0]?.p === 'repos/o/r/issues/8/comments' && r.patches[1]?.p === 'repos/o/r/pulls/8' &&
      r.patches.every((w) => !(String(w.p).includes('/pulls/') && Object.hasOwn(w.payload, 'body'))),
    'p0=' + r.patches[0]?.p + ' p1=' + r.patches[1]?.p);
  const p = payloadOf(r);
  record('autofill-positive-response-schema-sent',
    p.response_format?.type === 'json_schema' && p.response_format?.json_schema?.name === 'walkthrough'
    && p.response_format?.json_schema?.schema?.required?.includes('story')
    && p.response_format?.json_schema?.schema?.required?.includes('chapters'),
    'response_format=' + JSON.stringify(p.response_format?.type));
  const userPrompt = payloadOf(r).messages?.[1]?.content || '';
  record('autofill-positive-prompt-has-digest-source-scale',
    userPrompt.includes('Change digest:') && userPrompt.includes('"alias":"h1"')
    && userPrompt.includes('来源：PR #8') && userPrompt.includes('规模约束：')
    && userPrompt.includes('<UNTRUSTED-CHANGE-DATA>'), 'userLen=' + userPrompt.length);
  record('autofill-positive-no-four-section-headings',
    !/^## (概述|主要变更|影响面与风险|验证)$/m.test(comment), 'comment head=' + comment.slice(0, 120));
}
{ // <preferences> 只追加到 system 末尾，且不改格式契约
  FALLBACK_MODELS.clear();
  const r = await runCase({ env: { AI_PREFERENCES: '偏好：多讲边界条件' } });
  const sys = payloadOf(r).messages?.[0]?.content || '';
  record('autofill-preferences-appended-to-system',
    wroteOne(r) && sys.includes('<preferences>\n偏好：多讲边界条件\n</preferences>') && sys.includes(WALKTHROUGH_SYSTEM),
    'sysTail=' + sys.slice(-120));
  const long = await runCase({ env: { AI_PREFERENCES: '偏'.repeat(9000) } });
  const sysLong = payloadOf(long).messages?.[0]?.content || '';
  record('autofill-preferences-capped-4000',
    wroteOne(long) && (sysLong.match(/偏/g) || []).length === WALKTHROUGH_LIMITS.preferencesChars,
    'count=' + (sysLong.match(/偏/g) || []).length);
}
{ // 结构化输出被拒 → 降级拼 JSON_RESPONSE_INSTRUCTION 按纯文本重试，并记住该模型
  FALLBACK_MODELS.clear();
  let n = 0;
  const seen = [];
  const fetchImpl = async (url, init) => {
    n += 1;
    const body = JSON.parse(String(init.body));
    seen.push({ structured: Boolean(body.response_format), sys: body.messages[0].content });
    if (n === 1) return { ok: false, status: 400, text: async () => '{"error":{"message":"invalid_request: response_format unsupported"}}', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) };
  };
  const r = await runCase({ fetchImpl });
  record('autofill-structured-output-fallback-retry',
    wroteOne(r) && n === 2 && seen[0].structured === true && seen[1].structured === false
    && seen[1].sys.includes(JSON_RESPONSE_INSTRUCTION)
    && r.logs.join('\n').includes('ai-structured-fallback'),
    'n=' + n + ' structured=' + JSON.stringify(seen.map((x) => x.structured)));
  const r2 = await runCase({});
  record('autofill-fallback-remembered-per-model',
    wroteOne(r2) && payloadOf(r2).response_format === undefined
    && (payloadOf(r2).messages?.[0]?.content || '').includes(JSON_RESPONSE_INSTRUCTION),
    'response_format=' + JSON.stringify(payloadOf(r2).response_format));
  FALLBACK_MODELS.clear();
}
{ // 容量检查 computeReadiness：预算不足 fail-closed S8，不发 AI 请求
  FALLBACK_MODELS.clear();
  const r = await runCase({ env: { AI_CONTEXT_CHARS: '1000' } });
  record('autofill-skip-s8-context-too-small',
    skipWith(r, 'S8', 'context-too-small') && r.aiInit === null, JSON.stringify(r.out || {}));
  const rd = computeReadiness('a'.repeat(100), 'b'.repeat(100), { AI_CONTEXT_CHARS: '5000' });
  record('autofill-readiness-arithmetic', rd.ok === true && rd.used === 200 && rd.budget === 1000, JSON.stringify(rd));
}
{ // buildDigest：hunk 别名、行号、增删数、生成物剔除与截断重编号
  const files = [
    { filename: 'src/a.ts', status: 'modified', patch: '@@ -10,7 +10,9 @@ ctx\n-old\n+new1\n+new2\n@@ -30,2 +32,1 @@ more\n-x\n' },
    { filename: 'package-lock.json', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' },
    { filename: 'src/b.ts', status: 'added', patch: '@@ -0,0 +1,2 @@\n+x\n+y' },
  ];
  const d = buildDigest(files);
  const h1 = d.aliases.get('h1');
  record('autofill-digest-hunk-alias-and-counts',
    d.digest.files.length === 2 && d.aliases.size === 3
    && h1.path === 'src/a.ts' && h1.header === '@@ -10,7 +10,9 @@ ctx'
    && h1.oldLines === '10-16' && h1.newLines === '10-18' && h1.added === 2 && h1.deleted === 1
    && d.aliases.get('h2').alias === 'h2' && d.aliases.get('h3').path === 'src/b.ts',
    JSON.stringify(d.digest.files.map((f) => f.hunks.map((h) => h.alias))));
  record('autofill-digest-generated-excluded',
    d.generated.length === 1 && d.generated[0] === 'package-lock.json' && !d.digestText.includes('package-lock.json'),
    'generated=' + JSON.stringify(d.generated));
  const capped = buildDigest(files, { maxDigestChars: 180 });
  record('autofill-digest-truncated-renumbers-aliases',
    capped.truncated === true && capped.digestText.length <= 180
    && [...capped.aliases.keys()].every((a, i) => a === `h${i + 1}`),
    'aliases=' + JSON.stringify([...capped.aliases.keys()]) + ' len=' + capped.digestText.length);
}
{ // upsert 既有 bot 评论
  const r = await runCase({ botComments: [{ id: 42, body: COMMENT_MARKER + '\n\n旧内容', user: { login: 'github-actions[bot]' } }] });
  record('autofill-bot-comment-upsert-updates-existing',
    wroteOne(r) && (r.calls.post || 0) === 0 && r.patches[0]?.p === 'repos/o/r/issues/comments/42' &&
      String(r.patches[0]?.payload?.body || '').startsWith(COMMENT_MARKER),
    'p0=' + r.patches[0]?.p + ' post=' + (r.calls.post || 0));
}
{ // 人类评论复制 marker：bot 不得 PATCH 人类评论，另发自己的新评论
  const r = await runCase({ botComments: [{ id: 77, body: COMMENT_MARKER + '\n\n人类手写内容', user: { login: 'human-user' } }] });
  record('autofill-human-marker-comment-not-hijacked',
    r.err === null && r.patches.length === 2 && r.patches[0]?.p === 'repos/o/r/issues/8/comments' &&
      r.patches[1]?.p === 'repos/o/r/pulls/8' &&
      !r.patches.some((x) => x.p === 'repos/o/r/issues/comments/77') &&
      String(r.patches[0]?.payload?.body || '').startsWith(COMMENT_MARKER),
    'p=' + JSON.stringify((r.patches || []).map((x) => x.p)) + ' post=' + (r.calls.post || 0));
}
{ // 评论写入失败＝bodyError 同族，不落佐证，标题独立照写
  const r = await runCase({ failComment: true });
  record('autofill-comment-write-failure-no-corroboration',
    bodyFailWith(r, '机器人评论写入失败') && (r.calls.postStatus || 0) === 0, JSON.stringify(r.out || {}));
}
{ // 规模统计由脚本落笔：模型自数被脚本统计行替换
  const r = await runCase({ aiWalkthrough: { story: '99 文件，+0/-0, 7 commits\n\n真实故事说明。' } });
  const body = String(r.patches[0]?.payload?.body ?? '');
  record('autofill-stats-written-by-script-not-model',
    wroteOne(r) && body.includes('5 文件，+40/-8, 1 commits') && !body.includes('99 文件'), 'body=' + body.slice(0, 160));
}
{ const r = await runCase({ title: '✨ fix(ci): 收紧导读生成' });
  record('autofill-title-emoji-corrected-from-type', wroteOne(r) && titleWrite(r).payload.title === '🐛 fix(ci): 收紧导读生成', String(titleWrite(r)?.payload?.title)); }
{ const r = await runCase({ title: '♸\uFE0F refactor(checks): 收敛夹具' });
  record('autofill-title-emoji-nfc-normalized', wroteOne(r) && titleWrite(r).payload.title.startsWith('♻️ refactor(checks):'), String(titleWrite(r)?.payload?.title)); }

// B. normalizeWalkthrough 服务端硬校验（限额、枚举、别名、Story 内链、diagram、routine 对账）
{
  const ctx = (() => { const d = buildDigest(FILES); return { aliases: d.aliases, files: FILES, generated: d.generated }; })();
  const nw = (over = {}, c = ctx) => normalizeWalkthrough(aiWalkthrough(over), c);
  record('autofill-normalize-happy-path', !nw().error && nw().stats.stops === 1 && nw().stats.referencedAliases === 2, JSON.stringify(nw().stats));
  record('autofill-normalize-missing-story', skipWith({ err: null, out: { skipCode: String(nw({ story: '' }).error || '').startsWith('invalid-walkthrough') ? 'S9' : null, skipReason: nw({ story: '' }).error }, patches: [] }, 'S9', '缺 story'), JSON.stringify(nw({ story: '' }).error));
  record('autofill-normalize-diagram-empty-rejected', String(nw({ diagram: [] }).error || '').includes('diagram 边数不足'), String(nw({ diagram: [] }).error));
  record('autofill-normalize-diagram-invalid-edge-dropped',
    !nw({ diagram: [{ from: '同', to: '同', when: 'x' }, { from: 'a'.repeat(61), to: 'b', when: 'x' }, { from: 'A', to: 'B', when: 'w'.repeat(46) }] }).error === false
    || String(nw({ diagram: [{ from: '同', to: '同', when: 'x' }] }).error || '').includes('diagram 边数不足'),
    'diagram-only-invalid=' + String(nw({ diagram: [{ from: '同', to: '同', when: 'x' }] }).error));
  record('autofill-normalize-chapter-limit-6',
    String(nw({ chapters: Array.from({ length: 7 }, (_, i) => ({ title: `章${i}`, icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] }] })) }).error || '').includes('章数超过 6'));
  record('autofill-normalize-chapter-title-limit-24',
    String(nw({ chapters: [{ title: '长'.repeat(25), icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] }] }] }).error || '').includes('章标题为空或超过 24'));
  record('autofill-normalize-stop-limit-16',
    String(nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: Array.from({ length: 17 }, (_, i) => ({ title: `s${i}`, hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] })) }] }).error || '').includes('stop 总数超过 16'));
  record('autofill-normalize-icon-enum', String(nw({ chapters: [{ title: '章', icon: 'unknown', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] }] }] }).error || '').includes('icon 不在枚举内'));
  record('autofill-normalize-importance-enum',
    String(nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'urgent', prose: 'p', observations: [] }] }] }).error || '').includes('importance 不在枚举内'));
  record('autofill-normalize-observation-per-stop-limit',
    String(nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: Array.from({ length: 3 }, () => ({ kind: 'cost', note: 'n' })) }] }] }).error || '').includes('单 stop 观察超过 2'));
  record('autofill-normalize-observation-kind-enum',
    String(nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [{ kind: 'guess', note: 'n' }] }] }] }).error || '').includes('观察 kind 非法'));
  record('autofill-normalize-unknown-and-duplicate-aliases-dropped', (() => {
    const x = nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h999', 'h1', 'h1', 'h2'], importance: 'normal', prose: 'p', observations: [] }] }] });
    return !x.error && JSON.stringify(x.walkthrough.chapters[0].stops[0].hunks) === '["h1","h2"]';
  })());
  record('autofill-normalize-all-aliases-dropped-rejected',
    String(nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h999'], importance: 'normal', prose: 'p', observations: [] }] }] }).error || '').includes('无有效 hunk 引用'));
  record('autofill-normalize-hunks-per-stop-cap', (() => {
    const many = buildDigest([{ filename: 'src/x.ts', status: 'modified', patch: Array.from({ length: 16 }, (_, i) => `@@ -${i},1 +${i},1 @@\n+a`).join('\n') }]);
    const x = nw({ chapters: [{ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: many.aliases.keys().toArray ? many.aliases.keys().toArray() : [...many.aliases.keys()], importance: 'normal', prose: 'p', observations: [] }] }] }, { aliases: many.aliases, files: [{ filename: 'src/x.ts' }], generated: [] });
    return !x.error && x.walkthrough.chapters[0].stops[0].hunks.length === WALKTHROUGH_LIMITS.hunksPerStop;
  })());
  record('autofill-normalize-routine-reconciled',
    (() => { const x = nw({ routine: [{ path: 'checks/package.json', note: 'ok' }, { path: '虚构/文件.ts', note: 'bad' }] }); return !x.error && x.walkthrough.routine.length === 1 && x.walkthrough.routine[0].path === 'checks/package.json'; })());
  record('autofill-normalize-diagram-max-9', (() => {
    const edges = Array.from({ length: 12 }, (_, i) => ({ from: `A${i}`, to: `B${i}`, when: 'w' }));
    const x = nw({ diagram: edges });
    return !x.error && x.walkthrough.diagram.length === 9;
  })());
  record('autofill-normalize-renders-story-link', !nw().error && renderWalkthrough(nw().walkthrough, ctx).includes('参见 `h1`。'));
}

// C. 逐码 fail-closed（保留原跳过矩阵与 SSE/重试语义）
for (const value of ['false', 'off', 'no', '0', ' OFF ']) {
  const r = await runCase({ env: { AUTO_FILL_PR_ENABLED: value } });
  record('autofill-explicit-disable-' + value.trim(), skipWith(r, 'S11', '停用') && r.calls.get === 0, JSON.stringify(r.out));
}
for (const value of ['', 'true', 'normal', '2026']) {
  const r = await runCase({ env: { AUTO_FILL_PR_ENABLED: value } });
  record('autofill-otherwise-enabled-' + value, wroteOne(r), JSON.stringify(r.out));
}
{
  const SHA40 = 'a'.repeat(40);
  const first = await runCase({ env: { HEAD_SHA: SHA40 }, pr: { head: { sha: SHA40 } } });
  const ls = first.calls.lastStatus;
  const other = await runCase({ env: { HEAD_SHA: SHA40, PR_NUMBER: '9' }, pr: { number: 9, head: { sha: SHA40 } }, headStatuses: ls ? [ls] : [] });
  record('autofill-distinct-pr-same-head', Boolean(ls) && wroteOne(other) && other.reqText.length > 0, JSON.stringify(other.out));
  const fixtureOk = ls && ls.state === 'success' && ls.context === 'auto-fill-pr' &&
    new RegExp(`head ${SHA40}\\s*$`).test(String(ls.description || ''));
  const r = await runCase({ env: { HEAD_SHA: SHA40 }, pr: { head: { sha: SHA40 } },
    headStatuses: ls ? [{ state: ls.state, context: ls.context, description: ls.description }] : [] });
  record('autofill-idempotent-shortcircuit-same-head-corroborated',
    first.err === null && fixtureOk && r.err === null && r.out?.skipCode === 'S0' &&
      String(r.out?.skipReason || '').includes('佐证') && r.patches.length === 0 && r.calls.get <= 2,
    `fixture=${JSON.stringify(ls || null)} out=${JSON.stringify(r.out || {})} get=${r.calls.get}`);
  const staleDesc = ls ? String(ls.description || '').replace(new RegExp(`${SHA40}\\s*$`), 'b'.repeat(40)) : '';
  const rStale = await runCase({ env: { HEAD_SHA: SHA40 }, pr: { head: { sha: SHA40 } },
    headStatuses: ls ? [{ state: ls.state, context: ls.context, description: staleDesc }] : [] });
  record('autofill-no-shortcircuit-stale-corroboration',
    first.err === null && Boolean(ls) && rStale.err === null && !rStale.out?.skipCode && rStale.reqText.length > 0, JSON.stringify(rStale.out || {}));
  const rFail = await runCase({ env: { HEAD_SHA: SHA40 }, pr: { head: { sha: SHA40 } },
    headStatuses: ls ? [{ state: 'failure', context: ls.context, description: ls.description }] : [] });
  record('autofill-no-shortcircuit-failed-corroboration',
    first.err === null && Boolean(ls) && rFail.err === null && !rFail.out?.skipCode && rFail.reqText.length > 0, JSON.stringify(rFail.out || {}));
}
{ const r = await runCase({ env: { AUTO_FILL_PR_ENABLED: ' FALSE ' } }); record('autofill-skip-s11-case-insensitive', skipWith(r, 'S11', '停用'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ env: { GITHUB_TOKEN: '' } }); record('autofill-skip-s1-missing-token', skipWith(r, 'S1', 'GITHUB_TOKEN'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ env: { AI_MODEL: '' } }); record('autofill-skip-s2-missing-model', skipWith(r, 'S2', 'AI_MODEL'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ pr: { state: 'closed' } }); record('autofill-skip-s3-not-open', skipWith(r, 'S3', '非 open'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ pr: { draft: true } }); record('autofill-skip-s4-draft', skipWith(r, 'S4', 'draft'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ existingBody: '人类接管\n<!-- pr-manual -->\n后续说明' }); record('autofill-skip-s5-manual-line', skipWith(r, 'S5', '接管标记'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ existingPr: undefined, existingBody: '本能力识别行首独立的 pr-manual 注释（<!-- pr-manual --> 形态）作为让位面。' }); record('autofill-s5-inline-mention-not-trigger', wroteOne(r) && r.out?.skipCode !== 'S5', JSON.stringify(r.out || {})); }
{ const r = await runCase({ pr: { head: { sha: 'OLD' } } }); record('autofill-skip-s6-head-drift', skipWith(r, 'S6', '取数后'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ pr: { base: { ref: 'main', repo: { full_name: 'o/r' } } } }); record('autofill-skip-s6-base-drift-initial', skipWith(r, 'S6', 'base 与事件'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ prAfter: { base: { ref: 'main', repo: { full_name: 'o/r' } } } }); record('autofill-skip-s6-base-drift-recheck', skipWith(r, 'S6', 'base 与事件'), JSON.stringify(r.out || {})); }
{ const r = await runCase({}); record('autofill-model-fetch-redirect-error', r.err === null && Boolean(r.aiInit) && r.aiInit.redirect === 'error', 'redirect=' + (r.aiInit && r.aiInit.redirect)); }
{ const r = await runCase({}); record('autofill-template-env-retired-and-success-without-readfile', wroteOne(r), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiHttpStatus: 500 }); record('autofill-skip-s8-http-500', skipWith(r, 'S8', '非 2xx') && skipWith(r, 'S8', '（重试后仍失败）：500') && (r.logs.join('\n').match(/ai-retry attempt=/g) || []).length === 2, JSON.stringify(r.out || {})); }
{ const r = await runCase({ fetchImpl: async () => { throw new Error('ETIMEDOUT'); } }); record('autofill-skip-s8-timeout', skipWith(r, 'S8', '请求异常') && (r.logs.join('\n').match(/ai-retry attempt=/g) || []).length === 2, JSON.stringify(r.out || {})); }
{ let n = 0; const r = await runCase({ fetchImpl: async () => { n += 1; return { ok: false, status: 401, json: async () => ({}) }; } }); record('autofill-config-error-no-retry', skipWith(r, 'S8', '配置类错误不重试') && n === 1, 'calls=' + n); }
{ const r = await runCase({ aiContentNull: true }); record('autofill-skip-s8-missing-content', skipWith(r, 'S8', 'message.content'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ finishReason: 'length' }); record('autofill-skip-s8-truncated', skipWith(r, 'S8', '截断'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiJson: '{not json' }); record('autofill-skip-s9-bad-json', skipWith(r, 'S9', '不是合法 JSON'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiJson: JSON.stringify({ title: 'feat(ci): x', story: '故事' }) }); record('autofill-skip-s9-invalid-walkthrough', skipWith(r, 'S9', 'invalid-walkthrough'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '' } }); record('autofill-skip-s9-missing-story', skipWith(r, 'S9', '缺 story'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { diagram: [] } }); record('autofill-skip-s9-empty-diagram', skipWith(r, 'S9', 'diagram 边数不足'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { chapters: [{ title: '章', icon: 'unknown', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] }] }] } }); record('autofill-skip-s9-icon-enum', skipWith(r, 'S9', 'icon 不在枚举内'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '故事说明。\n```python\nx = 1' } }); record('autofill-skip-s9-model-unclosed-fence', skipWith(r, 'S9', '未闭合代码围栏'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '故事说明。\n~~~sh\nx = 1' } }); record('autofill-skip-s9-model-unclosed-fence-tilde', skipWith(r, 'S9', '未闭合代码围栏'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '故事说明。\n```python\nx = 1\n```' } }); record('autofill-model-closed-fence-not-denied', wroteOne(r), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '故事说明。\n\n<!-- pr-manual -->' } }); record('autofill-skip-s10-model-emits-manual-line', skipWith(r, 'S10', '接管标记'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '故事说明。\n\n<!-- This is an auto-generated comment: release notes by coderabbit.ai -->' } }); record('autofill-skip-s10-model-emits-crab-line', skipWith(r, 'S10', 'bot 哨兵'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '故事说明。\n\n<!-- auto-fill-pr: generated -->' } }); record('autofill-skip-s10-model-emits-autofill-marker', skipWith(r, 'S10', 'bot 哨兵'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ title: '把正文自动填充工作流补齐' }); record('autofill-title-no-grammar-body-still-patched', titleFailWith(r, '标题不合'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '自测已跑通，exit 0，全部断言 OK。' } }); record('autofill-body-s9-fabricated-result-literal', bodyFailWith(r, '命令输出字面量'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '全部测试通过。' } }); record('autofill-body-s9-fabricated-conclusion', bodyFailWith(r, '命令输出字面量'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ aiWalkthrough: { story: '长'.repeat(66000) } }); record('autofill-body-s9-over-length', bodyFailWith(r, '最终正文超长'), JSON.stringify(r.out || {})); }
{ const r = await runCase({ prAfter: { body: '人类新正文', updated_at: '2026-01-02T00:00:00Z' } });
  record('autofill-body-change-during-ai-tolerated', wroteOne(r), JSON.stringify(r.out || {})); }
{ const r = await runCase({ prAfter: { body: '人类新正文\n<!-- pr-manual -->\n', updated_at: '2026-01-02T00:00:00Z' } });
  record('autofill-cas-manual-marker-added-blocks', skipWith(r, 'S5', '写前复核'), JSON.stringify(r.out || {})); }
{ // SSE 截断（无 stop 结束帧）→ S8
  const full = defaultAiJson({});
  const sse = async () => ({ ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: { getReader: () => { let done = false; return { read: async () => (done ? { done: true } : (done = true, { done: false, value: new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: full }, finish_reason: null }] }) + '\ndata: [DONE]\n') })) }; } } });
  const r = await runCase({ fetchImpl: sse });
  record('autofill-skip-s8-sse-missing-finish', skipWith(r, 'S8', '截断'), JSON.stringify(r.out || {}));
}
{ // SSE 正常 stop 帧接 [DONE] → 写成功
  const full = defaultAiJson({});
  const sse = async () => ({ ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: { getReader: () => { let done = false; return { read: async () => (done ? { done: true } : (done = true, { done: false, value: new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: full }, finish_reason: 'stop' }] }) + '\ndata: [DONE]\n') })) }; } } });
  const r = await runCase({ fetchImpl: sse });
  record('autofill-sse-stop-done-writes', wroteOne(r), JSON.stringify(r.out || {}));
}
{ let cap = ''; const r = await runCase({ env: { AI_STREAM: 'false' }, fetchImpl: async (url, init) => { cap = typeof init.body === 'string' ? init.body : ''; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) }; } });
  let p = {}; try { p = JSON.parse(cap); } catch { /* ignore */ }
  record('autofill-stream-off-keywords', r.err === null && p.stream === false, 'stream=' + JSON.stringify(p.stream)); }
{ let cap = ''; const r = await runCase({ env: { AI_TEMPERATURE: '0' }, fetchImpl: async (url, init) => { cap = typeof init.body === 'string' ? init.body : ''; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) }; } });
  let p = {}; try { p = JSON.parse(cap); } catch { /* ignore */ }
  record('autofill-temperature-zero-kept', r.err === null && p.temperature === 0, 'temperature=' + JSON.stringify(p.temperature)); }
{
  let pages = 0; let notes = 0;
  const paged = makePaged(async (url) => { pages += 1; const page = Number(/[?&]page=(\d+)/.exec(url)[1]); return page === 1 ? new Array(100).fill({ n: page }) : new Array(3).fill({ n: page }); }, () => { notes += 1; });
  const res = await paged('/x', 'items');
  record('autofill-paged-factory-aggregates', paged && pages === 2 && notes === 0 && res.items.length === 103, 'pages=' + pages);
  let capped = 0;
  const paged2 = makePaged(async () => new Array(100).fill({}), () => { capped += 1; });
  const res2 = await paged2('/x', 'items');
  record('autofill-paged-factory-cap-note', res2.items.length === 1000 && capped === 1, 'len=' + res2.items.length + ' notes=' + capped);
}

// ---------------------------------------------------------------- D. 变异锚（loadVariant：摘闸后用例必须转红）
async function withVariant(label, needle, repl, probe) {
  const src = readOrNull(scriptPath);
  if (!src.includes(needle)) { record(`variant-${label}-needle-present`, false, 'needle 不在场，变异锚为空转'); return; }
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), `autofill-variant-${process.pid}-`));
    const file = path.join(dir, 'variant.mjs');
    fs.writeFileSync(file, src.replace(needle, repl));
    const mod = await import(pathToFileURL(file).href);
    if (typeof mod.runAutoFill !== 'function') { record(`variant-${label}`, false, '变体未导出 runAutoFill'); return; }
    const res = await probe(mod.runAutoFill);
    record(`variant-${label}`, res.ok, res.detail || '');
  } catch (e) {
    record(`variant-${label}`, false, 'variant harness threw: ' + String(e && e.message));
  } finally {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
}
async function runCaseWith(run, opts = {}) {
  const env = { ...BASE_ENV, ...(opts.env || {}) };
  const pr0 = basePr({ ...(opts.pr || {}), ...(opts.existingBody === undefined ? {} : { body: opts.existingBody }) });
  const pr1 = opts.prAfter ? basePr({ ...pr0, ...opts.prAfter }) : pr0;
  const pr2 = opts.prAfter2 ? basePr({ ...pr1, ...opts.prAfter2 }) : pr1;
  const calls = { get: 0, patch: 0, post: 0, paths: [] };
  const patches = [];
  const botComments = opts.botComments || [];
  let prSeen = 0;
  const gh = {
    get: async (p) => {
      calls.get += 1;
      if (p.endsWith('/commits')) return { commits: opts.commits ?? COMMITS };
      if (p.endsWith('/files')) return { files: opts.files ?? FILES };
      if (/\/status$/.test(p)) { const list = opts.headStatuses || []; return { state: list[0]?.state || 'pending', statuses: list }; }
      if (/\/issues\/\d+\/comments$/.test(p)) return botComments.map((c) => ({ id: c.id, body: c.body, user: c.user }));
      prSeen += 1; return prSeen === 1 ? pr0 : (prSeen === 2 ? pr1 : pr2);
    },
    patch: async (p, payload) => { calls.patch += 1; patches.push({ p, payload }); return {}; },
    post: async (p, payload) => { calls.post += 1; patches.push({ p, payload }); botComments.push({ id: 9000 + botComments.length, body: String(payload.body || '') }); return {}; },
    postStatus: async (sha, payload) => { calls.postStatus = (calls.postStatus || 0) + 1; calls.lastStatus = { sha, ...payload }; return {}; },
  };
  const logs = [];
  const aiJson = opts.aiJson ?? defaultAiJson(opts);
  const fetchImpl = opts.fetchImpl ?? (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: aiJson }, finish_reason: opts.finishReason ?? 'stop' }] }) }));
  const sink = (tag) => (m) => { logs.push(`${tag} ${String(m)}`); };
  try {
    const out = await run({ env, gh, fetchImpl, log: sink('LOG'), warn: sink('WARN'), notice: sink('NOTE') });
    return { err: null, out, logs, patches, calls, reqText: '' };
  } catch (e) { return { err: e, logs, patches, calls, reqText: '' }; }
}
const wroteBody = (r) => r.err === null && Boolean((r.patches || []).find((x) => x && Object.hasOwn(x.payload || {}, 'body')));
const wroteTitle = (r) => r.err === null && Boolean((r.patches || []).find((x) => x && Object.hasOwn(x.payload || {}, 'title')));
const skipCodeIs = (r, code) => r.err === null && r.out?.skipCode === code;
const sseReply = (lines) => {
  let done = false;
  return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: { getReader: () => ({ read: async () => { if (done) return { done: true }; done = true; return { done: false, value: new TextEncoder().encode(lines.join('\n') + '\n') }; }, cancel: async () => {} }) } };
};
const sseReplySlow = (lines) => {
  let i = 0;
  return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: { getReader: () => ({ read: async () => {
      if (i < lines.length) return { done: false, value: new TextEncoder().encode(lines[i++] + '\n') };
      return await new Promise((_, rej) => { setTimeout(() => rej(new Error('AI 总超时')), 200); });
    }, cancel: async () => {} }) } };
};
const chapter = (over = {}) => ({ title: '章', icon: 'gear', blurb: '', stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] }], ...over });

await withVariant('story-required-gate',
  "if (typeof raw.story !== 'string' || !raw.story.trim()) return { error: 'invalid-walkthrough: 缺 story' };",
  "if (false) return { error: 'invalid-walkthrough: 缺 story' };",
  async (run) => {
    const opts = { aiWalkthrough: { story: '' } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('alias-required-gate',
  "if (stopCount === 0) return { error: 'invalid-walkthrough: 无有效 hunk 引用（别名不存在或重复）' };",
  "if (false) return { error: 'invalid-walkthrough: 无有效 hunk 引用（别名不存在或重复）' };",
  async (run) => {
    const opts = { aiWalkthrough: { chapters: [chapter({ stops: [{ title: 's', hunks: ['h999'], importance: 'normal', prose: 'p', observations: [] }] })] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('fabricated-result-gate',
  'if (RESULT_FORBIDDEN_RE.test(digest) || RESULT_CONCLUSION_RE.test(prose)) return fail(',
  'if (false && (RESULT_FORBIDDEN_RE.test(digest) || RESULT_CONCLUSION_RE.test(prose))) return fail(',
  async (run) => {
    const opts = { aiWalkthrough: { story: '自测已跑通，exit 0，全部断言 OK。' } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && !wroteBody(clean) && wroteBody(mutant), detail: 'clean=' + clean.patches.length + ' mutant=' + mutant.patches.length };
  });
await withVariant('manual-marker-line-anchor',
  'if (!f[i] && MANUAL_LINE_RE.test(ls[i])) return { manualMarker: true };',
  'if (true || (!f[i] && MANUAL_LINE_RE.test(ls[i]))) return { manualMarker: true };',
  async (run) => {
    const r = await runCaseWith(run, { existingBody: '本能力识别行首独立的 pr-manual 注释（<!-- pr-manual --> 形态）作为让位面。' });
    return { ok: r.err === null && r.out?.skipCode === 'S5', detail: JSON.stringify(r.out || {}) };
  });
await withVariant('ai-retry-gate', 'for (let attempt = 1; attempt <= attempts; attempt += 1) {', 'for (let attempt = 1; attempt <= 1; attempt += 1) {', async (run) => {
  let n = 0;
  const full = () => defaultAiJson({});
  const r = await runCaseWith(run, { env: { AI_RETRY_BACKOFF_MS: '1' }, fetchImpl: async () => { n += 1; if (n < 3) throw new Error('ECONNRESET'); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: full() }, finish_reason: 'stop' }] }) }; } });
  return { ok: r.err === null && r.out?.skipCode === 'S8' && n === 1, detail: 'calls=' + n + ' out=' + JSON.stringify(r.out || {}) };
});
await withVariant('ai-failfast-gate', 'if (!transient) {', 'if (false && !transient) {', async (run) => {
  let n = 0;
  const r = await runCaseWith(run, { env: { AI_RETRY_BACKOFF_MS: '1' }, fetchImpl: async () => { n += 1; return { ok: false, status: 401, json: async () => ({}) }; } });
  return { ok: r.err === null && n === 3 && !String(r.out?.skipReason || '').includes('配置类错误不重试'), detail: 'calls=' + n + ' out=' + JSON.stringify(r.out || {}) };
});
await withVariant('stream-off-keywords', "['0', 'false', 'no', 'off']", "['0']", async (run) => {
  let cap = '';
  const r = await runCaseWith(run, { env: { AI_STREAM: 'false' }, fetchImpl: async (url, init) => { cap = typeof init.body === 'string' ? init.body : ''; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) }; } });
  let p = {}; try { p = JSON.parse(cap); } catch { /* 变体面不可观测即锚失效 */ }
  return { ok: r.err === null && p.stream === true, detail: 'stream=' + JSON.stringify(p.stream) };
});
await withVariant('temperature-zero-gate', 'numZeroOk(env.AI_TEMPERATURE, 0.2)', 'num(env.AI_TEMPERATURE, 0.2)', async (run) => {
  let cap = '';
  const r = await runCaseWith(run, { env: { AI_TEMPERATURE: '0' }, fetchImpl: async (url, init) => { cap = typeof init.body === 'string' ? init.body : ''; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) }; } });
  let p = {}; try { p = JSON.parse(cap); } catch { /* 同上 */ }
  return { ok: r.err === null && p.temperature === 0.2, detail: 'temperature=' + JSON.stringify(p.temperature) };
});
await withVariant('sse-finish-default', 'return { content, finish };', "return { content, finish: finish || 'stop' };", async (run) => {
  const full = defaultAiJson({});
  const noFinish = ['data: ' + JSON.stringify({ choices: [{ delta: { content: full }, finish_reason: null }] }), 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: null }] }), 'data: [DONE]'];
  const r = await runCaseWith(run, { fetchImpl: async () => sseReply(noFinish) });
  return { ok: r.err === null && wroteBody(r), detail: JSON.stringify(r.out || {}) };
});
await withVariant('sse-done-break', 'if (sawDone) break;', 'if (false && sawDone) break;', async (run) => {
  const full = defaultAiJson({});
  const lines = ['data: ' + JSON.stringify({ choices: [{ delta: { content: full }, finish_reason: null }] }), 'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }), 'data: [DONE]'];
  const r = await runCaseWith(run, { env: { AI_TIMEOUT_MS: '50', AI_MAX_ATTEMPTS: '1' }, fetchImpl: async () => sseReplySlow(lines) });
  return { ok: r.err === null && r.out?.skipCode === 'S8', detail: JSON.stringify(r.out || {}) };
});
await withVariant('scope-hint-gate', 'if (allowed.includes(scope)) return scope;', 'return null;', async (run) => {
  const srcFiles = [{ filename: 'src/index.js', status: 'added', additions: 60, deletions: 0, patch: '@@ -0,0 +1,3 @@\n+export' }, ...FILES];
  const opts = { files: srcFiles, title: 'feat(src): x' };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  return { ok: clean.err === null && mutant.err === null && wroteTitle(clean) && wroteBody(mutant) && !wroteTitle(mutant), detail: 'cleanTitle=' + wroteTitle(clean) + ' mutantTitle=' + wroteTitle(mutant) };
});
await withVariant('scope-env-table', 'fromEnv.length > 0 ? fromEnv : SCOPE_WHITELIST', 'SCOPE_WHITELIST', async (run) => {
  const opts = { env: { AI_SCOPE_WHITELIST: 'src,docs' }, title: 'feat(governor): x' };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  const tw = (mutant.patches || []).find((w) => w.payload && Object.hasOwn(w.payload, 'title'));
  return { ok: clean.err === null && mutant.err === null && !wroteTitle(clean) && Boolean(tw) && String(tw.payload.title || '').endsWith('feat(governor): x'), detail: 'cleanTitle=' + wroteTitle(clean) + ' mutantTitle=' + Boolean(tw) };
});
await withVariant('sse-done-drain-guard', "while (!sawDone && (idx = buf.indexOf('\\n')) >= 0) {", "while ((idx = buf.indexOf('\\n')) >= 0) {", async (run) => {
  const full = defaultAiJson({});
  const chunk = ['data: ' + JSON.stringify({ choices: [{ delta: { content: full }, finish_reason: null }] }),
    'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\ndata: [DONE]\ndata: ' + JSON.stringify({ choices: [{ delta: { content: '尾部注入' }, finish_reason: 'length' }] })].join('\n') + '\n';
  const reply = { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: { getReader: () => { let used = false; return { read: async () => { if (used) return { done: true }; used = true; return { done: false, value: new TextEncoder().encode(chunk) }; }, cancel: async () => {} }; } } };
  const opts = { fetchImpl: async () => reply };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  return { ok: clean.err === null && mutant.err === null && wroteBody(clean) && mutant.out?.skipCode === 'S8', detail: 'cleanSkip=' + clean.out?.skipCode + ' mutant=' + JSON.stringify(mutant.out || {}) };
});
await withVariant('response-schema-gate',
  "...(useStructured ? { response_format: { type: 'json_schema', json_schema: { name: 'walkthrough', strict: true, schema: WALKTHROUGH_SCHEMA } } } : {}),",
  '...(false ? { response_format: {} } : {}),',
  async (run) => {
    FALLBACK_MODELS.clear();
    const clean = await runCase({});
    let cap = {};
    const mutant = await runCaseWith(run, { fetchImpl: async (url, init) => { cap = JSON.parse(String(init.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) }; } });
    FALLBACK_MODELS.clear();
    return { ok: clean.err === null && mutant.err === null && payloadOf(clean).response_format?.type === 'json_schema' && cap.response_format === undefined && wroteBody(mutant), detail: 'clean=' + JSON.stringify(payloadOf(clean).response_format?.type) + ' mutant=' + JSON.stringify(cap.response_format) };
  });
await withVariant('structured-fallback-gate',
  'if (useStructured && (status === 400 || status === 422 || /invalid_request|response_format|json_schema/i.test(rejectionBody))) {',
  'if (false && (status === 400 || status === 422 || /invalid_request|response_format|json_schema/i.test(rejectionBody))) {',
  async (run) => {
    FALLBACK_MODELS.clear();
    let n = 0;
    const opts = { fetchImpl: async () => { n += 1; if (n === 1) return { ok: false, status: 400, text: async () => 'invalid_request: response_format unsupported', json: async () => ({}) }; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: defaultAiJson({}) }, finish_reason: 'stop' }] }) }; } };
    const clean = await runCase(opts); FALLBACK_MODELS.clear();
    n = 0;
    const mutant = await runCaseWith(run, opts); FALLBACK_MODELS.clear();
    return { ok: clean.err === null && mutant.err === null && wroteBody(clean) && skipCodeIs(mutant, 'S8'), detail: 'clean=' + clean.patches.length + ' mutant=' + mutant.out?.skipCode };
  });
await withVariant('readiness-gate',
  "if (prompt.readiness.code) return report('S8',",
  "if (false && prompt.readiness.code) return report('S8',",
  async (run) => {
    FALLBACK_MODELS.clear();
    const opts = { env: { AI_CONTEXT_CHARS: '1000' } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    FALLBACK_MODELS.clear();
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S8') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('diagram-edges-gate',
  "if (diagram.length < L.diagramMin) return { error: 'invalid-walkthrough: diagram 边数不足或全部非法' };",
  "if (false) return { error: 'invalid-walkthrough: diagram 边数不足或全部非法' };",
  async (run) => {
    const opts = { aiWalkthrough: { diagram: [] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('icon-enum-gate',
  "if (!WALKTHROUGH_ICONS.includes(icon)) return { error: 'invalid-walkthrough: 章 icon 不在枚举内' };",
  "if (false) return { error: 'invalid-walkthrough: 章 icon 不在枚举内' };",
  async (run) => {
    const opts = { aiWalkthrough: { chapters: [chapter({ icon: 'unknown' })] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('importance-enum-gate',
  "if (!STOP_IMPORTANCE.includes(importance)) return { error: 'invalid-walkthrough: stop importance 不在枚举内' };",
  "if (false) return { error: 'invalid-walkthrough: stop importance 不在枚举内' };",
  async (run) => {
    const opts = { aiWalkthrough: { chapters: [chapter({ stops: [{ title: 's', hunks: ['h1'], importance: 'urgent', prose: 'p', observations: [] }] })] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('observation-kind-gate',
  "if (!OBSERVATION_KINDS.includes(kind) || !note.trim()) return { error: 'invalid-walkthrough: 观察 kind 非法或 note 为空' };",
  "if (false) return { error: 'invalid-walkthrough: 观察 kind 非法或 note 为空' };",
  async (run) => {
    const opts = { aiWalkthrough: { chapters: [chapter({ stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: [{ kind: 'guess', note: 'n' }] }] })] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('chapter-limit-gate',
  'if (chapters.length >= L.chapters) return { error: \'invalid-walkthrough: 章数超过 \' + L.chapters };',
  'if (false && chapters.length >= L.chapters) return { error: \'invalid-walkthrough: 章数超过 \' + L.chapters };',
  async (run) => {
    const opts = { aiWalkthrough: { chapters: Array.from({ length: 7 }, (_, i) => chapter({ title: `章${i}` })) } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('stop-limit-gate',
  'if (stopCount > L.stops) return { error: \'invalid-walkthrough: stop 总数超过 \' + L.stops };',
  'if (false && stopCount > L.stops) return { error: \'invalid-walkthrough: stop 总数超过 \' + L.stops };',
  async (run) => {
    const opts = { aiWalkthrough: { chapters: [chapter({ stops: Array.from({ length: 17 }, (_, i) => ({ title: `s${i}`, hunks: ['h1'], importance: 'normal', prose: 'p', observations: [] })) })] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('observation-limit-gate',
  'if (observations.length >= L.observationsPerStop) return { error: \'invalid-walkthrough: 单 stop 观察超过 \' + L.observationsPerStop };',
  'if (false && observations.length >= L.observationsPerStop) return { error: \'invalid-walkthrough: 单 stop 观察超过 \' + L.observationsPerStop };',
  async (run) => {
    const opts = { aiWalkthrough: { chapters: [chapter({ stops: [{ title: 's', hunks: ['h1'], importance: 'normal', prose: 'p', observations: Array.from({ length: 3 }, () => ({ kind: 'cost', note: 'n' })) }] })] } };
    const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
    return { ok: clean.err === null && mutant.err === null && skipCodeIs(clean, 'S9') && wroteBody(mutant), detail: 'clean=' + clean.out?.skipCode + ' mutant=' + mutant.patches.length };
  });
await withVariant('routine-reconcile-gate', 'if (!fileSet.has(p) && !generated.has(p)) continue;', 'if (false) continue;', async (run) => {
  const opts = { aiWalkthrough: { routine: [{ path: '虚构/文件.ts', note: '不存在' }] } };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  const bodyOf = (r) => String((r.patches || []).find((x) => x && Object.hasOwn(x.payload || {}, 'body'))?.payload?.body || '');
  return { ok: clean.err === null && mutant.err === null && wroteBody(clean) && wroteBody(mutant) && !bodyOf(clean).includes('虚构/文件.ts') && bodyOf(mutant).includes('虚构/文件.ts'), detail: 'cleanHas=' + bodyOf(clean).includes('虚构/文件.ts') + ' mutantHas=' + bodyOf(mutant).includes('虚构/文件.ts') };
});
await withVariant('story-link-gate', "const resolveLinks = (s) => String(s || '').replace(STORY_LINK_RE,", "const resolveLinks = (s) => String(s || '').replace(/^$/,", async (run) => {
  const clean = await runCase({}); const mutant = await runCaseWith(run, {});
  const bodyOf = (r) => String((r.patches || []).find((x) => x && Object.hasOwn(x.payload || {}, 'body'))?.payload?.body || '');
  return { ok: clean.err === null && mutant.err === null && bodyOf(clean).includes('参见 `h1`。') && !bodyOf(clean).includes('[[h1]]') && bodyOf(mutant).includes('[[h1]]'), detail: 'clean=' + bodyOf(clean).includes('[[h1]]') + ' mutant=' + bodyOf(mutant).includes('[[h1]]') };
});
await withVariant('s10-autofill-marker-gate', '|| /<!--\\s*auto-fill-pr:/.test(draftLines[i])', '|| (false && /<!--\\s*auto-fill-pr:/.test(draftLines[i]))', async (run) => {
  const opts = { aiWalkthrough: { story: '故事说明。\n\n<!-- auto-fill-pr: generated -->' } };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  return { ok: clean.err === null && mutant.err === null && clean.out?.skipCode === 'S10' && wroteBody(mutant), detail: 'clean=' + JSON.stringify(clean.out || {}) + ' mutant=' + mutant.patches.length };
});
await withVariant('over-length-gate', "if (finalBody.length > MAX_FINAL_BODY_CHARS) return fail('最终正文超长 ' + finalBody.length);", "if (false && finalBody.length > MAX_FINAL_BODY_CHARS) return fail('最终正文超长 ' + finalBody.length);", async (run) => {
  const opts = { aiWalkthrough: { story: '长'.repeat(66000) } };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  return { ok: clean.err === null && mutant.err === null && !wroteBody(clean) && wroteBody(mutant), detail: 'clean=' + clean.patches.length + ' mutant=' + mutant.patches.length };
});
await withVariant('s11-disable-gate', "if (['false', 'off', 'no', '0'].includes(enabled)) return report('S11', 'AUTO_FILL_PR_ENABLED 显式停用');", "if (false && ['false', 'off', 'no', '0'].includes(enabled)) return report('S11', 'AUTO_FILL_PR_ENABLED 显式停用');", async (run) => {
  const opts = { env: { AUTO_FILL_PR_ENABLED: 'false' } };
  const clean = await runCase(opts); const mutant = await runCaseWith(run, opts);
  return { ok: clean.err === null && mutant.err === null && clean.out?.skipCode === 'S11' && wroteBody(mutant), detail: 'clean=' + JSON.stringify(clean.out || {}) + ' mutant=' + mutant.patches.length };
});
await withVariant('bot-identity-gate', "&& String((c.user && c.user.login) || '').toLowerCase() === botLogin);", '&& true);', async (run) => {
  const makeOpts = () => ({ botComments: [{ id: 77, body: COMMENT_MARKER + '\n\n人类手写内容', user: { login: 'human-user' } }] });
  const clean = await runCase(makeOpts()); const mutant = await runCaseWith(run, makeOpts());
  const patchedHuman = (r) => (r.patches || []).some((x) => x.p === 'repos/o/r/issues/comments/77');
  return { ok: clean.err === null && mutant.err === null && !patchedHuman(clean) && patchedHuman(mutant), detail: 'clean=' + patchedHuman(clean) + ' mutant=' + patchedHuman(mutant) };
});

// E. 结构锚（首错即停，置于行为块之后）
try {
  const yaml = readOrNull(workflowPath);
  const labelerYaml = readOrNull(labelerWorkflowPath);
  const code = yaml.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  check('autofill-workflow-yaml-exists', yaml.length > 0);
  check('autofill-workflow-renamed-to-change-digest', /^name: Auto Fill PR Title and Change Digest$/m.test(yaml));
  check('autofill-workflow-old-name-absent', !yaml.includes('Auto Fill PR Title and Body'));
  check('autofill-step-renamed', /- name: Generate and apply PR title and change digest/.test(yaml));
  check('autofill-template-env-absent', !yaml.includes('TEMPLATE_PATH'));
  check('autofill-labeler-workflow-run-name-synced',
    /workflow_run:\s*\n\s*workflows:\s*\['Auto Fill PR Title and Change Digest'\]\s*\n\s*types:\s*\[completed\]/.test(labelerYaml));
  check('autofill-no-setup-python', !/setup-python/.test(code));
  check('autofill-no-gh-cli', !/\bgh pr edit\b/.test(code));
  const typesMatch = /types:\s*\[([^\]]*)\]/.exec(yaml);
  check('autofill-trigger-set-exact',
    !!typesMatch && typesMatch[1].replace(/\s+/g, ' ').trim() === 'opened, synchronize, reopened, ready_for_review',
    'types=' + (typesMatch ? typesMatch[1] : 'none'));
  check('autofill-no-edited-in-trigger-types', !/types:\s*\[[^\]]*\bedited\b[^\]]*\]/.test(code));
  check('autofill-checkout-pinned-sha',
    /uses:\s*actions\/checkout@d23441a48e516b6c34aea4fa41551a30e30af803/.test(yaml));
  check('autofill-checkout-base-repo-and-base-ref',
    /repository:\s*\$\{\{\s*github\.event\.repository\.full_name\s*\}\}/.test(yaml) &&
    /ref:\s*\$\{\{\s*github\.base_ref\s*\}\}/.test(yaml));
  check('autofill-no-pr-head-ref-in-config', !/github\.head_ref|github\.event\.pull_request\.head\.ref/.test(code));
  check('autofill-no-unsafe-pr-checkout-in-config', !/allow-unsafe-pr-checkout/.test(code));
  check('autofill-persist-credentials-false', /persist-credentials:\s*false/.test(yaml));
  check('autofill-permissions-minimal',
    /permissions:\s*\n\s*contents:\s*read\s*\n\s*pull-requests:\s*write\s*\n\s*statuses:\s*write(\s+#.*)?\s*(\n|$)/.test(code) &&
    !/contents:\s*write/.test(code) && !/issues:\s*write/.test(code));
  check('autofill-runner-pinned', /runs-on:\s*ubuntu-24\.04/.test(yaml));
  check('autofill-concurrency-queue-max',
    /group:\s*auto-fill-pr-\$\{\{\s*github\.event\.pull_request\.number\s*\}\}\s*\n\s*queue:\s*max\s*\n\s*cancel-in-progress:\s*false/.test(yaml));
  check('autofill-job-if-guards-draft-bot-and-killswitch',
    /github\.event\.pull_request\.draft == false/.test(yaml) &&
    /github\.actor != 'dependabot\[bot\]'/.test(yaml) &&
    /contains\('OWNER,MEMBER,COLLABORATOR',\s*github\.event\.pull_request\.author_association\)/.test(yaml) &&
    code.includes(`!contains(fromJSON('["false","off","no","0"]'), vars.AUTO_FILL_PR_ENABLED || '')`) &&
    /vars\.AUTO_FILL_PR_ALLOW_EXTERNAL == '(true|yes|1)'/.test(yaml));
  check('autofill-job-if-supported-expressions', !/\btrim\s*\(/.test(yaml) &&
    (yaml.match(/vars\.AUTO_FILL_PR_ALLOW_EXTERNAL == '(true|yes|1)'/g) || []).length === 3);
  check('autofill-env-wired',
    /AI_API_KEY:\s*\$\{\{\s*secrets\.AI_API_KEY\s*\}\}/.test(yaml) &&
    /AI_BASE_URL:\s*\$\{\{\s*vars\.AI_BASE_URL\s*\}\}/.test(yaml) &&
    /AI_MODEL:\s*\$\{\{\s*vars\.AI_MODEL\s*\}\}/.test(yaml) &&
    /AI_STREAM:\s*\$\{\{\s*vars\.AI_STREAM\s*\}\}/.test(yaml) &&
    /AUTO_FILL_PR_ENABLED:\s*\$\{\{\s*vars\.AUTO_FILL_PR_ENABLED\s*\}\}/.test(yaml) &&
    /MAX_PATCH_CHARS:/.test(yaml) && /MAX_FILES:/.test(yaml) && /MAX_COMMIT_CHARS:/.test(yaml) && /AI_MAX_TOKENS:/.test(yaml));
  check('autofill-run-url-env-wired',
    /RUN_URL:\s*\$\{\{\s*github\.server_url\s*\}\}\/\$\{\{\s*github\.repository\s*\}\}\/actions\/runs\/\$\{\{\s*github\.run_id\s*\}\}/.test(yaml));
  check('autofill-step-invokes-script', /node \.github\/scripts\/auto-fill-pr\.mjs/.test(yaml));
  check('autofill-no-interpolation-on-run-line', runInterpCount(code) === 0);
  check('autofill-run-interp-detector-fixture',
    runInterpCount('        run: |\n          node x.mjs "${{ github.event.pull_request.body }}"\n') === 1 &&
    runInterpCount('        run: | # note\n          node x.mjs "${{ github.event.pull_request.title }}"\n') === 1 &&
    runInterpCount('        run: node x.mjs ${{ github.actor }}\n') === 1 &&
    runInterpCount('        env:\n          FOO: ${{ github.actor }}\n') === 0 &&
    runInterpCount('  - run: node x.mjs "${{ github.event.pull_request.body }}"\n') === 1 &&
    runInterpCount('        "run": node x.mjs ${{ github.actor }}\n') === 1);
  check('autofill-no-inline-python-or-shell-payload', !/python - <<|EOF/.test(code));
  check('autofill-loopback-exception-documented',
    /回环例外/.test(yaml) && /localhost/.test(yaml) && /::1/.test(yaml) && /127\./.test(yaml) && /https/.test(yaml));

  const src = readOrNull(scriptPath);
  const specs = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  check('autofill-script-import-list-nonempty-and-all-node', specs.length > 0 && specs.every((s) => s.startsWith('node:')));
  check('autofill-script-no-require-and-no-bare-specifier',
    !/\brequire\s*\(/.test(src) && !/from\s+['"](?!\.\/|node:)/.test(src));
  check('autofill-script-does-not-import-checks-root', !/from\s+['"][^'"]*checks\//.test(src));
  check('autofill-script-has-skip-codes',
    ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S8', 'S9', 'S10', 'S11', 'S12'].every((c) => src.includes(`'${c}'`)) && !src.includes(`'S7'`));
  check('autofill-script-has-comment-marker-and-digest-heading', src.includes('auto-fill-pr: generated') && src.includes('变更导读') && src.includes('auto-fill-pr: synced head='));
  check('autofill-retired-surfaces-absent',
    ['closingIssuesReferences', 'mergeVerification', 'findSplitIndex', 'headTailOverlap', 'preserveCrossRepoClosings', 'stripCarriedClosing', 'VERIF_HEADING', 'checkBullets', 'BULLET_MIN_PROSE'].every((t) => !src.includes(t)));
  check('autofill-cli-guard-uses-realpath', /realpathSync/.test(src) && /process\.platform === 'win32'/.test(src));
  check('autofill-cli-guard-not-bare-url-equality', !/pathToFileURL\(path\.resolve\(process\.argv\[1\]\)\)\.href === import\.meta\.url/.test(src));
  // OpenCode 完整复用契约：hunk digest、固定 SYSTEM、结构化 schema、预算检查、降级重试、归一限额、Story/Code 渲染。
  check('autofill-opencode-pipeline-symbols-present',
    ['buildDigest', 'WALKTHROUGH_SYSTEM', 'WALKTHROUGH_SCHEMA', 'computeReadiness', 'normalizeWalkthrough', 'renderWalkthrough', 'JSON_RESPONSE_INSTRUCTION', 'FALLBACK_MODELS', '<preferences>', 'Change digest:', 'previous-walkthrough']
      .every((t) => src.includes(t)));
  check('autofill-opencode-pipeline-limits-hardcoded',
    ['chapters: 6', 'stops: 16', 'hunksPerStop: 14', 'observationsPerStop: 2', 'observations: 6', 'routine: 200', 'chapterTitleChars: 24', 'diagramMax: 9', 'preferencesChars: 4000']
      .every((t) => src.includes(t)));
  check('autofill-opencode-pipeline-enums-hardcoded',
    ['bug', 'wrench', 'path', 'flask', 'doc', 'gear', 'critical', 'normal', 'context', 'decision', 'cost', 'limitation', 'asymmetry', 'unproven']
      .every((t) => src.includes(t)));
  check('autofill-opencode-structured-output-and-fallback',
    src.includes("response_format: { type: 'json_schema'") && src.includes('ai-structured-fallback')
    && src.includes('context-too-small') && src.includes('invalid-walkthrough'));
  check('autofill-old-six-section-prompt-retired',
    ['一句话总结', '变更概览', '推荐阅读顺序', '核心变更拆解', '重点审查与风险', '测试与待办', 'UNTRUSTED-CHANGE-DATA</g']
      .every((t) => !src.includes(t)));
  check('autofill-evidence-discipline-retained',
    src.includes('需结合未提供的上下文确认') && src.includes('git-commit-msg') && src.includes('Title grammar'));
  const selfSrc = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  check('autofill-variant-anchors-restored', (selfSrc.match(/await withVariant\('/g) || []).length >= 19 && /function runCaseWith\(/.test(selfSrc));
} catch (e) {
  behaviorFailures += 1; failed.push('structural-anchor-block');
  console.log(`FAIL structural-anchor-block: ${e.message}`);
}

console.log(`\nsummary: invariants=auto-fill-pr-workflow failures=${behaviorFailures}${failed.length ? ` failed=${failed.join(',')}` : ''}`);
process.exit(behaviorFailures === 0 ? 0 : 1);
