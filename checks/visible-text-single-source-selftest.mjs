// checks/visible-text-single-source-selftest.mjs — 可见文本单源化行为网 + 欠掩变异域 + 围栏语料 parity。
// 单一事实源：checks/risk-tier-core.cjs 的 riskLexPlan / riskVisibleText / riskVisibleLines / riskFencePairs。
// 本文件先承载 R-F1～R-F7 红灯夹具与 R-GUARD 反向护栏，再承载欠掩变异域与 F7 语料 parity。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { evaluateSchemaRules } from './schema-rule-executor.mjs';
import { parseTraceLines, formatTraceLine, stableStringify, loadGovernanceSchema } from './execution-trace.mjs';
import { stripFencedCode } from './invariants.mjs';
import { parseBoundaryDoc, checkCommandBoundaryParity } from './command-boundary-parity.mjs';
import { extractChecklistCount } from './reviewer-checklist-parity.mjs';
import * as buildAgents from './build-agents.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const createRiskCore = require('./risk-tier-core.cjs');
const RISK_CORE = createRiskCore({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } });
const FENCE = String.fromCharCode(96).repeat(3);
const CM = '<' + '!--';
const CE = '--' + '>';

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' :: ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// —— R-F1～R-F7 行为红夹具（修复前均红，修复后均绿）——
{
  const rule = { id: 'r-f1', kind: 'required_text', scope: '.*', value: 'REQUIRED_MARKER', msg: 'missing' };
  const text = ['T', CM, 'REQUIRED_MARKER', CE, 'U'].join('\n');
  const violations = evaluateSchemaRules([{ path: 'x.md', text }], { schema: { ruleExecutor: { rules: [rule] } } });
  check('R-F1 required_text-in-comment-not-satisfied', violations.some((v) => v.id === 'schema-rule-r-f1'), JSON.stringify(violations));
}
{
  const rule = { id: 'ledger-nonzero-go-forbidden', kind: 'forbidden_cooccurrence', scope: '.*', first: '^LEDGER_SCAN=[1-9][0-9]*$', second: '^VERDICT: GO$', msg: 'mutually exclusive' };
  const text = 'LEDGER_SCAN=2\nVERDICT: GO\n' + CM + '\nVERDICT: NO-GO\n' + CE;
  const violations = evaluateSchemaRules([{ path: 'pr-review.md', text }], { schema: { ruleExecutor: { rules: [rule] } } });
  check('R-F2 comment-verdict-does-not-wash-nonzero-ledger-go', violations.some((v) => v.id === 'schema-rule-ledger-nonzero-go-forbidden'), JSON.stringify(violations));
}
{
  const canonical = {
    at: '2026-01-01T00:00:00Z', assertion: 'INFO', channel: 'mcp-exec', clause: 'c',
    ctx: { head: 'h', phase: 'EXEC', reviewMode: 'single', riskTier: 'GOVERNED', role: 'main', worktree: 'w' },
    expected: {}, observed: {}, op: 'o', result: 'E', trace_id: 't1', v: 1,
  };
  const line = formatTraceLine(canonical);
  check('R-F3-canonical-line-shape', JSON.parse(line.slice('EXECUTION_TRACE='.length)) && stableStringify(canonical) === line.slice('EXECUTION_TRACE='.length), line);
  const text = ['T', CM, line, CE, 'U'].join('\n');
  const parsed = parseTraceLines(text);
  check('R-F3 comment-trace-line-no-entry', parsed.entries.length === 0, JSON.stringify(parsed));
}
// —— A2 回执载荷往返（字面量边界：JSON 字符串内注释标记不得污染后续行）——
{
  const canonical = {
    at: '2026-01-01T00:00:00Z', assertion: 'INFO', channel: 'mcp-exec', clause: 'c',
    ctx: { head: 'h', phase: 'EXEC', reviewMode: 'single', riskTier: 'GOVERNED', role: 'main', worktree: 'w' },
    expected: {}, observed: {}, op: 'o', result: 'E', trace_id: 't1', v: 1,
  };
  const line = formatTraceLine(canonical);
  for (const value of ['<!--', '<!--keep-->', '-->']) {
    const first = { ...canonical, observed: { value } };
    const data = parseTraceLines([formatTraceLine(first), line].join('\r\n'));
    check('trace-roundtrip-' + value, data.errors.length === 0 && data.entries.length === 2
      && data.entries[0].raw === stableStringify(first) && data.entries[0].value.observed.value === value
      && data.entries[1].line === 2, JSON.stringify(data));
  }
  const fencedText = ['T', FENCE, line, FENCE, 'U'].join('\n');
  check('trace-fenced-line-no-entry', parseTraceLines(fencedText).entries.length === 0);
  const reversed = {};
  for (const k of Object.keys(canonical).reverse()) reversed[k] = canonical[k];
  const nc = parseTraceLines('EXECUTION_TRACE=' + JSON.stringify(reversed) + '\n' + line);
  check('trace-noncanonical-json-errors', nc.errors.length > 0 && nc.entries.length === 1 && nc.entries[0].line === 2, JSON.stringify(nc));
  // 行尾 JSON 外注释：按原始行解析记错、不入 entries，后续合法回执仍读取（禁止用掩蔽串修复）。
  const tailComment = parseTraceLines('EXECUTION_TRACE=' + stableStringify(canonical) + ' ' + CM + ' 备注 ' + CE + '\n' + line);
  check('trace-trailing-comment-errors-and-next-read', tailComment.errors.length === 1 && tailComment.entries.length === 1 && tailComment.entries[0].line === 2, JSON.stringify(tailComment));
  // 缩进回执行：JSON 字符串含 <!-- 不污染后续行，缩进行本身不入 entries。
  const indented = parseTraceLines('  ' + formatTraceLine({ ...canonical, observed: { value: '<!--' } }) + '\n' + line);
  check('trace-indented-line-inert-next-read', indented.entries.length === 1 && indented.entries[0].line === 2 && indented.errors.length === 0, JSON.stringify(indented));
  const around = parseTraceLines([CM, 'note', CE, line].join('\n'));
  check('trace-after-comment-line-read', around.entries.length === 1 && around.entries[0].line === 4, JSON.stringify(around));
  // 定制前缀：自定义 linePrefix 采集且字面量边界同源；默认前缀不采集。
  const customSchema = JSON.parse(JSON.stringify(loadGovernanceSchema()));
  customSchema.executionTrace.linePrefix = 'TRACE=';
  const customFirst = formatTraceLine({ ...canonical, observed: { value: '<!--' } }, customSchema);
  const customSecond = formatTraceLine(canonical, customSchema);
  const custom = parseTraceLines([customFirst, customSecond].join('\n'), customSchema);
  check('trace-custom-prefix-roundtrip', custom.errors.length === 0 && custom.entries.length === 2
    && custom.entries[0].raw === stableStringify({ ...canonical, observed: { value: '<!--' } }), JSON.stringify(custom));
}
{
  const text = ['T', CM, 'RUNTIME_PROFILE=execution', CE, 'U'].join('\n');
  check('R-F4 comment-bootstrap-token-not-visible', !stripFencedCode(text).includes('RUNTIME_PROFILE=execution'), JSON.stringify(stripFencedCode(text)));
}
{
  const text = [
    '## 命令边界总表', '', CM,
    'mcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS',
    '其余 Ask', '结构面警示', CE,
  ].join('\n');
  const parsed = parseBoundaryDoc(text, 'skills/p/SKILL.md');
  check('R-F5 comment-pointer-not-visible', parsed.pointer === false, JSON.stringify({ pointer: parsed.pointer, heading: parsed.heading }));
}
{
  const text = ['T', FENCE, '13 条事实与设计核查（', FENCE, 'U'].join('\n');
  check('R-F6 fenced-checklist-anchor-not-counted', extractChecklistCount(text, 'pack') === null, String(extractChecklistCount(text, 'pack')));
}
// 由 core riskFencePairs 导出逐行 inFence 标记：约定与 auto-fill-pr fenceFlags 一致——
//   开栏行标 false（本行处理前尚未入栏）、关栏行与内容行标 true、未闭合取至文末。
function coreFenceContentFlags(text, lineCount) {
  const { pairs, unclosed } = RISK_CORE.riskFencePairs(text);
  const set = new Set();
  for (const p of pairs) for (let n = p.openLine + 1; n <= p.closeLine; n += 1) set.add(n);
  for (const o of unclosed) for (let n = o + 1; n <= lineCount; n += 1) set.add(n);
  return Array.from({ length: lineCount }, (_, i) => set.has(i + 1));
}
{
  const autoFill = await import(pathToFileURL(path.join(ROOT, '.github', 'scripts', 'auto-fill-pr.mjs')).href);
  const FQ = FENCE;
  const forms = [
    ['tab-indent-fence', [String.fromCharCode(9) + FQ + 'js', 'x = 1', String.fromCharCode(9) + FQ, 'after']],
    ['backtick-in-info', [FQ + 'js `x`', 'content', FQ, 'after']],
    ['unclosed-backtick', [FQ + 'js', 'content', 'tail']],
    ['unclosed-tilde', ['~~~sh', 'content', 'tail']],
    ['nested-4-wraps-3', ['````md', FQ + 'js', 'inner', FQ, '````', 'after']],
    ['close-trailing-space', [FQ, 'inner', FQ + '   ', 'after']],
    ['space-indent-fence', ['   ' + FQ + 'js', 'inner', '   ' + FQ, 'after']],
    ['tilde-closes-backtick-not', ['~~~', 'inner', FQ, 'after']],
  ];
  for (const [name, lines] of forms) {
    const text = lines.join('\n');
    const coreFlags = coreFenceContentFlags(text, lines.length);
    const afFlags = autoFill.fenceFlags(lines);
    check('R-F7 fence-parity:' + name, JSON.stringify(coreFlags) === JSON.stringify(afFlags),
      'core=' + JSON.stringify(coreFlags) + ' af=' + JSON.stringify(afFlags));
  }
}

// commentBlind：注释内已闭合围栏对仍配对（注释盲＝更严），未闭合仍报出。
{
  const closed = ['<!--', FENCE + 'js', 'const x = 1;', FENCE, '-->', 'after'].join('\n');
  const cp = RISK_CORE.riskFencePairs(closed);
  check('R-F7b-comment-blind-closed-pair', cp.pairs.length === 1 && cp.pairs[0].openLine === 2 && cp.pairs[0].closeLine === 4 && cp.unclosed.length === 0, JSON.stringify(cp));
  const unclosed = ['<!--', FENCE + 'js', 'const x = 1;', '-->'].join('\n');
  const up = RISK_CORE.riskFencePairs(unclosed);
  check('R-F7b-comment-blind-unclosed', up.pairs.length === 0 && JSON.stringify(up.unclosed) === JSON.stringify([2]), JSON.stringify(up));
  const defaultMasked = ['<!--', FENCE, 'x', FENCE, '-->'].join('\n');
  const dm = RISK_CORE.riskFencePairs(defaultMasked);
  check('R-F7b-comment-blind-differs-from-masked', dm.pairs.length === 1, JSON.stringify(dm));
}

// —— R-GUARD 反向护栏（可见面必需项仍满足 / 禁止类注释内仍拦，修复前后均绿）——
{
  const req = { id: 'g1', kind: 'required_text', scope: '.*', value: 'REQUIRED_MARKER', msg: 'missing' };
  const v1 = evaluateSchemaRules([{ path: 'x.md', text: 'T\nREQUIRED_MARKER\nU' }], { schema: { ruleExecutor: { rules: [req] } } });
  check('R-GUARD-G1 visible-required-satisfied', v1.length === 0, JSON.stringify(v1));
  const forb = { id: 'g2', kind: 'forbidden_pattern', scope: '.*', value: 'FORBIDDEN_MARKER', msg: 'forbidden' };
  const v2 = evaluateSchemaRules([{ path: 'x.md', text: 'T\n' + CM + '\nFORBIDDEN_MARKER\n' + CE + '\nU' }], { schema: { ruleExecutor: { rules: [forb] } } });
  check('R-GUARD-G2 forbidden-in-comment-still-trips', v2.some((v) => v.id === 'schema-rule-g2'), JSON.stringify(v2));
  const co = { id: 'ledger-nonzero-go-forbidden', kind: 'forbidden_cooccurrence', scope: '.*', first: '^LEDGER_SCAN=[1-9][0-9]*$', second: '^VERDICT: GO$', msg: 'mutually exclusive' };
  const v3 = evaluateSchemaRules([{ path: 'x.md', text: 'LEDGER_SCAN=2\n' + CM + '\nLEDGER_SCAN=5\n' + CE + '\nVERDICT: GO' }], { schema: { ruleExecutor: { rules: [co] } } });
  check('R-GUARD-G3 forbidden-cooccurrence-in-comment-still-trips', v3.some((v) => v.id === 'schema-rule-ledger-nonzero-go-forbidden'), JSON.stringify(v3));
  check('R-GUARD-G4 visible-bootstrap-token-satisfied', stripFencedCode('T\nRUNTIME_PROFILE=execution\nU').includes('RUNTIME_PROFILE=execution'));
  const p = parseBoundaryDoc('## 命令边界总表\n\nmcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS\n其余 Ask\n结构面警示\n', 'skills/p/SKILL.md');
  check('R-GUARD-G5 visible-pointer-satisfied', p.pointer === true);
  check('R-GUARD-G6 visible-checklist-anchor-counted', extractChecklistCount('13 条事实与设计核查（\n', 'pack') === 13);
}

// —— D H4：command-boundary 在场类委托可见视图、禁止类保持原始文本 ——
{
  const governor = fs.readFileSync(path.join(ROOT, 'mcp', 'plan-governor.js'), 'utf8');
  const structureAnchor = fs.readFileSync(path.join(ROOT, 'spec', 'anchor-library', 'command-structure-gates.md'), 'utf8');
  const baseDoc = (extra) => ['## 命令边界总表', '', 'mcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS', '其余 Ask', '结构面警示', ...extra].join('\n');
  const docsFor = (pfText) => [
    { path: 'skills/plan-file-first/SKILL.md', text: pfText },
    { path: 'skills/pwsh-gnu-bridge/SKILL.md', text: baseDoc(['spec/anchor-library/command-structure-gates.md command-boundary-structure-gate']) },
    { path: 'skills/README.md', text: 'mcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS\n' },
  ];
  const hasId = (res, id, p) => res.violations.some((v) => v.id === id && v.path === p);
  const run = (pfText) => checkCommandBoundaryParity({ governor, structureAnchor, docs: docsFor(pfText) });
  // R-F8a：锚引用仅出现在 HTML 注释内 → 必须报 anchor-missing（在场类委托可见视图）。
  const a = run(baseDoc([CM, 'spec/anchor-library/command-structure-gates.md command-boundary-structure-gate', CE]));
  check('R-F8a structure-anchor-in-comment-missing', hasId(a, 'command-boundary-doc-structure-anchor-missing', 'skills/plan-file-first/SKILL.md'), JSON.stringify(a.violations.filter((v) => v.path === 'skills/plan-file-first/SKILL.md')));
  // R-F8b：同引用出现在可见行 → 不报 anchor-missing。
  const b = run(baseDoc(['spec/anchor-library/command-structure-gates.md command-boundary-structure-gate']));
  check('R-F8b structure-anchor-visible-ok', !hasId(b, 'command-boundary-doc-structure-anchor-missing', 'skills/plan-file-first/SKILL.md'), JSON.stringify(b.violations.filter((v) => v.path === 'skills/plan-file-first/SKILL.md')));
  // R-F8c：重复散文 token 仅在注释内 → 仍报 duplicated（禁止类未随可见化放宽）。
  const c = run(baseDoc(['spec/anchor-library/command-structure-gates.md command-boundary-structure-gate', CM, '复合链', CE]));
  check('R-F8c duplicated-token-in-comment-still-trips', hasId(c, 'command-boundary-doc-structure-duplicated', 'skills/plan-file-first/SKILL.md'), JSON.stringify(c.violations.filter((v) => v.path === 'skills/plan-file-first/SKILL.md')));
  // R-F8d：同 token 在可见行 → 同样报 duplicated（对照）。
  const d = run(baseDoc(['spec/anchor-library/command-structure-gates.md command-boundary-structure-gate', '复合链']));
  check('R-F8d duplicated-token-visible-trips', hasId(d, 'command-boundary-doc-structure-duplicated', 'skills/plan-file-first/SKILL.md'), JSON.stringify(d.violations.filter((v) => v.path === 'skills/plan-file-first/SKILL.md')));
  // R-GUARD-G7：空/缺失输入产出的 parsed 视图缺失时两个判定都 fail-closed（visible 必为字符串）。
  const emptyP = parseBoundaryDoc('', 'skills/plan-file-first/SKILL.md');
  const nullP = parseBoundaryDoc(null, 'skills/plan-file-first/SKILL.md');
  check('R-GUARD-G7 empty-doc-visible-string', typeof emptyP.visible === 'string' && typeof nullP.visible === 'string' && emptyP.text === '' && nullP.text === '', JSON.stringify({ emptyP, nullP }));
  const g = checkCommandBoundaryParity({ governor, structureAnchor, docs: [{ path: 'skills/plan-file-first/SKILL.md', text: '' }, ...docsFor('x').slice(1)] });
  check('R-GUARD-G7 empty-doc-anchor-missing', hasId(g, 'command-boundary-doc-structure-anchor-missing', 'skills/plan-file-first/SKILL.md'), JSON.stringify(g.violations.filter((v) => v.path === 'skills/plan-file-first/SKILL.md')));
}
// —— D H4：required_all_tokens 独立夹具（values 仅在注释内不满足）——
{
  const rule = { id: 'r-f9', kind: 'required_all_tokens', scope: '.*', values: ['TOKEN_ALPHA', 'TOKEN_BETA'], msg: 'missing' };
  const hidden = ['T', CM, 'TOKEN_ALPHA TOKEN_BETA', CE, 'U'].join('\n');
  const v1 = evaluateSchemaRules([{ path: 'x.md', text: hidden }], { schema: { ruleExecutor: { rules: [rule] } } });
  check('R-F9 required_all_tokens-in-comment-not-satisfied', v1.some((v) => v.id === 'schema-rule-r-f9'), JSON.stringify(v1));
  const v2 = evaluateSchemaRules([{ path: 'x.md', text: 'T\nTOKEN_ALPHA\nTOKEN_BETA\nU' }], { schema: { ruleExecutor: { rules: [rule] } } });
  check('R-F9 required_all_tokens-visible-satisfied', v2.length === 0, JSON.stringify(v2));
}
// —— D H4：build-agents assertBootstrapTokens 可见委托（注释内 token 不算在场）——
{
  const packPath = 'skills/runtime-kilocode-execution-governance/SKILL.md';
  const hiddenText = ['<!--', 'RUNTIME_PROFILE=execution', '-->', 'RUNTIME_PACK=' + packPath].join('\n');
  const visibleText = ['RUNTIME_PROFILE=execution', 'RUNTIME_PACK=' + packPath].join('\n');
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  check('R-F10a bootstrap-token-in-comment-not-satisfied', typeof buildAgents.assertBootstrapTokens === 'function'
    && throws(() => buildAgents.assertBootstrapTokens(hiddenText, 'execution', packPath, 'out.md')));
  check('R-GUARD-G8 bootstrap-token-visible-satisfied', typeof buildAgents.assertBootstrapTokens === 'function'
    && !throws(() => buildAgents.assertBootstrapTokens(visibleText, 'execution', packPath, 'out.md')));
}

// —— 欠掩变异域（mirrors replacement-masker-mutation-selftest.mjs）：
// 逐消费面把「可见视图委托」替换为原始文本（欠掩＝注释/fence 内文本变得可见），
// 断言哨兵从 fail-closed 翻成 fail-open。锚逐字命中源码，命中 0 次即红（防符号漂移空变异）。
const MUT_CLOSURE = [
  'invariants.mjs', 'registry.mjs', 'governance-schema.mjs', 'branch-parity.mjs', 'publish-products.mjs',
  'reference-gate.mjs', 'risk-tier-core.cjs', 'plan-files.mjs', 'markdown-parse.cjs', 'markdown-ir-adapter.cjs', 'vendor/commonmark-0.31.2.cjs',
  'schema-rule-executor.mjs', 'execution-trace.mjs', 'command-boundary-parity.mjs',
  'reviewer-checklist-parity.mjs', 'build-agents.mjs',
];
const MUT_ANCHORS = [
  { file: 'schema-rule-executor.mjs', name: 'required_text-view-ident', occurrences: 1, anchor: '        const parsed = parseMarkdownDoc(text);\n        const satisfied = parsed.lines.some((lv) => lv.view.includes(rule.value))',
    repl: '        const satisfied = String(text).includes(rule.value)',
    probe: (mod) => mod.evaluateSchemaRules([{ path: 'x.md', text: 'T\n' + CM + '\nREQUIRED_MARKER\n' + CE + '\nU' }], { schema: { ruleExecutor: { rules: [{ id: 'm1', kind: 'required_text', scope: '.*', value: 'REQUIRED_MARKER', msg: 'missing' }] } } }).length === 0 },
  { file: 'schema-rule-executor.mjs', name: 'required_all_tokens-view-ident', occurrences: 1, anchor: '      if (rule.kind === \'required_all_tokens\') {\n        const parsed = parseMarkdownDoc(text);',
    repl: '      if (rule.kind === \'required_all_tokens\') {\n        const parsed = { lines: String(text).split(/\\r?\\n/).map((view) => ({ view })) };',
    probe: (mod) => mod.evaluateSchemaRules([{ path: 'x.md', text: 'T\n' + CM + '\nTOKEN_ALPHA TOKEN_BETA\n' + CE + '\nU' }], { schema: { ruleExecutor: { rules: [{ id: 'm9', kind: 'required_all_tokens', scope: '.*', values: ['TOKEN_ALPHA', 'TOKEN_BETA'], msg: 'missing' }] } } }).length === 0 },
  { file: 'schema-rule-executor.mjs', name: 'last-verdict-view-ident', occurrences: 1, anchor: 'lastEffectiveVerdict(parseMarkdownDoc(text).lines.map((lv) => lv.view))',
    repl: 'lastEffectiveVerdict(text)',
    probe: (mod) => mod.evaluateSchemaRules([{ path: 'pr-review.md', text: 'LEDGER_SCAN=2\nVERDICT: GO\n' + CM + '\nVERDICT: NO-GO\n' + CE }], { schema: { ruleExecutor: { rules: [{ id: 'ledger-nonzero-go-forbidden', kind: 'forbidden_cooccurrence', scope: '.*', first: '^LEDGER_SCAN=[1-9][0-9]*$', second: '^VERDICT: GO$', msg: 'mutually exclusive' }] } } }).length === 0 },
  { file: 'execution-trace.mjs', name: 'fencedLines-view-ident', occurrences: 1, anchor: 'const lines = riskVisibleLines(text, (line, rows, state) => !state.fence && !state.inComment && line.trimStart().startsWith(prefix));',
    repl: 'const lines = String(text || "").split(/\\r?\\n/);',
    probe: (mod) => {
      const canonical = { at: '2026-01-01T00:00:00Z', assertion: 'INFO', channel: 'mcp-exec', clause: 'c', ctx: { head: 'h', phase: 'EXEC', reviewMode: 'single', riskTier: 'GOVERNED', role: 'main', worktree: 'w' }, expected: {}, observed: {}, op: 'o', result: 'E', trace_id: 't1', v: 1 };
      return mod.parseTraceLines('T\n' + CM + '\n' + mod.formatTraceLine(canonical) + '\n' + CE + '\nU').entries.length === 1;
    } },
  { file: 'invariants.mjs', name: 'stripFencedCode-view-ident', occurrences: 1, anchor: 'return riskVisibleText(text);',
    repl: 'return String(text);',
    probe: (mod) => mod.stripFencedCode('T\n' + CM + '\nRUNTIME_PROFILE=execution\n' + CE + '\nU').includes('RUNTIME_PROFILE=execution') },
  { file: 'command-boundary-parity.mjs', name: 'parseBoundaryDoc-view-ident', occurrences: 1, anchor: 'const parsed = parseMarkdownDoc(src);',
    repl: 'const parsed = { lines: src.split(/\\r?\\n/).map((view) => ({ view })) };',
    probe: (mod) => mod.parseBoundaryDoc('## 命令边界总表\n\n' + CM + '\nmcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS\n' + CE + '\n', 'skills/p/SKILL.md').pointer === true },
  { file: 'command-boundary-parity.mjs', name: 'visibleHas-presence-ident', occurrences: 1, anchor: '  const visibleHas = (parsed, token) => Boolean(parsed && parsed.visible && parsed.visible.includes(token));',
    repl: '  const visibleHas = (parsed, token) => Boolean(parsed && parsed.text && parsed.text.includes(token));',
    probe: (mod) => {
      const governor = fs.readFileSync(path.join(ROOT, 'mcp', 'plan-governor.js'), 'utf8');
      const structureAnchor = fs.readFileSync(path.join(ROOT, 'spec', 'anchor-library', 'command-structure-gates.md'), 'utf8');
      const doc = ['## 命令边界总表', '', 'mcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS', '其余 Ask', '结构面警示', CM, 'spec/anchor-library/command-structure-gates.md command-boundary-structure-gate', CE].join('\n');
      const res = mod.checkCommandBoundaryParity({ governor, structureAnchor, docs: [
        { path: 'skills/plan-file-first/SKILL.md', text: doc },
        { path: 'skills/pwsh-gnu-bridge/SKILL.md', text: doc },
        { path: 'skills/README.md', text: 'mcp/plan-governor.js ALLOW_KEYS DENY_KEYS FORBIDDEN_KEYS\n' },
      ] });
      return !res.violations.some((v) => v.id === 'command-boundary-doc-structure-anchor-missing' && v.path === 'skills/plan-file-first/SKILL.md');
    } },
  { file: 'reviewer-checklist-parity.mjs', name: 'extractChecklistCount-view-ident', occurrences: 1, anchor: 'for (const lv of parseMarkdownDoc(text == null ? \'\' : text).lines) {',
    repl: 'for (const lv of String(text == null ? "" : text).split(/\\r?\\n/).map((view) => ({ view }))) {',
    probe: (mod) => mod.extractChecklistCount('T\n' + FENCE + '\n13 条事实与设计核查（\n' + FENCE + '\n', 'pack') === 13 },
  { file: 'build-agents.mjs', name: 'bootstrap-tokens-view-ident', occurrences: 1, anchor: '  const outside = riskVisibleLines(String(text || \'\'));',
    repl: '  const outside = String(text || \'\').split(/\\r?\\n/);',
    probe: (mod) => {
      const packPath = 'skills/runtime-kilocode-execution-governance/SKILL.md';
      const hiddenText = ['<!--', 'RUNTIME_PROFILE=execution', '-->', 'RUNTIME_PACK=' + packPath].join('\n');
      try { mod.assertBootstrapTokens(hiddenText, 'execution', packPath, 'out.md'); return true; } catch { return false; }
    } },
];
// 变异域在隔离目录内以 ?v= 破除 ESM 缓存加载副本，探针在目录删除前执行（部分模块惰性读 spec），
//   绝不污染主模块图。
async function runMutation(file, mutated, probe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visible-mut-' + process.pid + '-'));
  try {
    const cdir = path.join(dir, 'checks');
    fs.mkdirSync(cdir, { recursive: true });
    for (const f of MUT_CLOSURE) { const dest = path.join(cdir, f); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, f === file ? mutated : fs.readFileSync(path.join(HERE, f), 'utf8')); }
    const srcSpec = path.join(ROOT, 'spec');
    const dstSpec = path.join(dir, 'spec');
    fs.mkdirSync(dstSpec, { recursive: true });
    fs.copyFileSync(path.join(srcSpec, 'governance-schema.json'), path.join(dstSpec, 'governance-schema.json'));
    const dstAnchors = path.join(dstSpec, 'anchor-library');
    fs.mkdirSync(dstAnchors, { recursive: true });
    for (const e of fs.readdirSync(path.join(srcSpec, 'anchor-library'), { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith('.md')) fs.copyFileSync(path.join(srcSpec, 'anchor-library', e.name), path.join(dstAnchors, e.name));
    }
    const mod = await import(pathToFileURL(path.join(cdir, file)).href + '?v=' + String(++mutCounter));
    return probe(mod);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

let mutCounter = 0;
{
  for (const m of MUT_ANCHORS) {
    const src = fs.readFileSync(path.join(HERE, m.file), 'utf8');
    const hits = src.split(m.anchor).length - 1;
    if (hits !== m.occurrences) {
      check('MUT-' + m.name, false, '变异锚命中次数不符 ' + m.file + '（期望 ' + m.occurrences + ' 次，实际 ' + hits + ' 次）');
      continue;
    }
    const mutated = src.replace(m.anchor, m.repl);
    if (mutated === src) {
      check('MUT-' + m.name, false, '变异未改变源码');
      continue;
    }
    // 变异体仅用于证明「fail-closed 结论对该委托分支敏感」：以哨兵函数经变异后的模块重跑。
    let flipped;
    try {
      flipped = await runMutation(m.file, mutated, m.probe);
    } catch (e) {
      check('MUT-' + m.name, false, '变异体装载失败: ' + String((e && e.message) || e));
      continue;
    }
    check('MUT-' + m.name, flipped, flipped ? '欠掩变异翻 fail-open＝委托分支承重' : '未翻 fail-open');
  }
}

console.log(failures === 0 ? 'VISIBLE-TEXT-SINGLE-SOURCE SELFTEST ALL OK' : 'VISIBLE-TEXT-SINGLE-SOURCE SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
