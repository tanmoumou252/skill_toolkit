import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { isCodePath, parseFilesTables, hasCodeChanges } from './plan-files.mjs';
const RISK_CORE = createRequire(import.meta.url)('./risk-tier-core.cjs')({});

let failures = 0;
function check(name, fn) { try { fn(); console.log('OK   ' + name); } catch (e) { failures += 1; console.log('FAIL ' + name + ' :: ' + (e && e.message || e)); } }

// 路线 B 封闭语法：Files 声明形态＝| <ACTION> | `<path>` |（首尾管道可选）。
const PLAN = [
  '## Goal',
  '正文',
  '## Files（Create / Modify / Test）',
  '| 动作 | 文件 |',
  '| --- | --- |',
  '| Create | `checks/a.mjs` |',
  '| Create | `spec/anchor-library/x.md` |',
  '| Modify | `checks/b.mjs` |',
  '| Modify | `spec/blocks/c.md` |',
  '| Test | `checks/a-selftest.mjs` |',
  '## 明确不纳入的事项',
  '| Modify | `checks/not-in-files.mjs` |',
].join('\n');

check('isCodePath-by-extension', () => {
  assert.equal(isCodePath('checks/a.mjs'), true);
  assert.equal(isCodePath('checks/a.json'), true);
  assert.equal(isCodePath('spec/x.md'), false);
  assert.equal(isCodePath('README'), false);
  assert.equal(isCodePath('LICENSE'), false);
  assert.equal(isCodePath('bin/foo'), true);
  assert.equal(isCodePath('Makefile'), true);
  assert.equal(isCodePath('src/lib.rs'), true);
  assert.equal(isCodePath('mcp/webui-client.html'), true);
  assert.equal(isCodePath('SPEC/X.MD'), false);
});

check('parse-files-collects-code-create-modify-test', () => {
  const r = parseFilesTables(PLAN);
  assert.deepEqual(r.codeFiles.sort(), ['checks/a-selftest.mjs', 'checks/a.mjs', 'checks/b.mjs']);
  assert.equal(r.hasCode, true);
});

check('parse-files-excludes-doc-and-outside-section', () => {
  const r = parseFilesTables(PLAN);
  assert.ok(!r.codeFiles.includes('spec/anchor-library/x.md'));
  assert.ok(!r.codeFiles.includes('checks/not-in-files.mjs')); // 在 Files 节之外
});

check('no-files-section-means-no-code', () => {
  const r = parseFilesTables('## Goal\nno files here');
  assert.deepEqual(r.codeFiles, []);
  assert.equal(r.hasCode, false);
  assert.equal(hasCodeChanges('## Goal\nnothing'), false);
});

check('multi-path-row-both-collected', () => {
  // 路线 B：多路径格不再为合法声明形态（整行判未解析不采集）；逐行单路径封闭形态各自采集。
  const multi = ['## Files', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `src/lib.rs` |',
    '| Modify | `mcp/c.js` |',
    '| Modify | `路径:行号` 噪声 |'].join('\n');
  const r = parseFilesTables(multi);
  assert.ok(r.codeFiles.includes('src/lib.rs'), 'first closed row collected');
  assert.ok(r.codeFiles.includes('mcp/c.js'), 'second closed row collected');
  assert.ok(!r.codeFiles.some((p) => p.includes('路径')), 'whitespace noise row excluded');
  const multiCell = ['## Files', '| Modify | `src/lib.rs`＋`mcp/c.js` |'].join('\n');
  assert.deepEqual(parseFilesTables(multiCell).codeFiles, [], 'multi-path cell is not a legal closed declaration');
});

// 路线 B 迁移：额外列整行判未解析不采集；说明列/额外列中的反引号代码标识符
//   不会进入待冻结 codeFiles（防 replacement-contract 误判 code-file-not-frozen）。
check('description-column-backtick-identifier-not-frozen', () => {
  const p = ['## Files',
    '| Modify | `checks/b.mjs` |',
    '| Modify | `src/real.rs` |',
    '| Modify | `checks/helper.mjs` | 复用 `checks/helper.mjs` 的逻辑 |'].join('\n');
  const r = parseFilesTables(p);
  assert.ok(r.codeFiles.includes('checks/b.mjs'), 'closed file row collected');
  assert.ok(r.codeFiles.includes('src/real.rs'), 'closed file row collected (row 2)');
  assert.ok(!r.codeFiles.includes('checks/helper.mjs'), 'extra-column row is not a legal declaration and must not enter frozen set');
});

check('fenced-files-section-ignored', () => {
  // 正文在任何标题之前先含围栏内的 `## Files` 示例节（示例列出文档项）；其后才是真实 Files 节
  // （含代码文件）。围栏感知下示例节整体不计——真实节的代码文件必须被采集（旧实现取示例节判 false）。
  const plan = [
    '示例：',
    '```',
    '## Files',
    '| Create | `docs/x.md` |',
    '```',
    '## Files（真实）',
    '| Create | `src/real.rs` |',
  ].join('\n');
  const r = parseFilesTables(plan);
  assert.equal(r.hasCode, true, 'real section after fenced example must win');
  assert.ok(r.codeFiles.includes('src/real.rs'), 'real code file collected');
  assert.ok(!r.codeFiles.includes('docs/x.md'), 'fenced example section must not be collected');
});

check('doc-only-files-has-no-code', () => {
  const docOnly = ['## Files', '| Create | `spec/x.md` |'].join('\n');
  assert.equal(hasCodeChanges(docOnly), false);
});

check('fenced-example-inside-real-list-not-truncating', () => {
  const plan = [
    '## Files',
    '| Create | `src/keep-a.rs` |',
    '',
    '示例（围栏内不计）：',
    '```',
    '## Files',
    '| Create | `docs/example.md` |',
    '```',
    '',
    '| Create | `src/keep-b.rs` |',
    '',
    '## 其他',
    'x',
  ].join('\n');
  const r = parseFilesTables(plan);
  assert.ok(r.codeFiles.includes('src/keep-a.rs'), 'entry before fenced example collected');
  assert.ok(r.codeFiles.includes('src/keep-b.rs'), 'entry after fenced example must NOT be truncated');
  assert.ok(!r.entries.some((entry) => entry.path === 'docs/example.md'), 'fenced document must not be a formal entry');
  // The separate Test-row collector must use the same fence boundaries.
  const plan2 = [
    '## Files',
    '| Create | `src/first.rs` |',
    '```',
    '## Files 示例',
    '**Test**：`checks/fake-selftest.mjs`',
    '```',
    '| Test | `checks/real-selftest.mjs` |',
  ].join('\n');
  const r2 = parseFilesTables(plan2);
  assert.ok(r2.codeFiles.includes('checks/real-selftest.mjs'), 'real Test line collected');
  assert.ok(!r2.entries.some((entry) => entry.path === 'checks/fake-selftest.mjs'), 'fenced example Test line must not be collected');
});
// Files 节解析单源三形态——编号标题（含多级编号）识别、多 Files 节合并采集、
//   无首管道数据行采集（首尾管道可省，与 governance-schema 同规）。
check('parse-files-numbered-heading-and-multi-sections-merge', () => {
  const p = [
    '# p', '## 2 Files', '| Create | `checks/one.mjs` |',
    '## 3 Files', '| Modify | `checks/two.mjs` |',
    '## 4.1 Files', '| Modify | `checks/three.mjs` |',
  ].join('\n');
  const r = parseFilesTables(p);
  assert.ok(r.codeFiles.includes('checks/one.mjs'), 'numbered heading must open Files section');
  assert.ok(r.codeFiles.includes('checks/two.mjs'), 'second Files section must merge into code set (BC-2b)');
  assert.ok(r.codeFiles.includes('checks/three.mjs'), 'multi-level numbered heading must open Files section');
});
check('parse-files-no-leading-pipe-row-collected', () => {
  const p = ['# p', '## Files', 'Create | `checks/np.mjs`', '## Next', '| Modify | `checks/outside.mjs` |'].join('\n');
  const r = parseFilesTables(p);
  assert.ok(r.codeFiles.includes('checks/np.mjs'), 'data row without leading pipe must be collected (BC-2c)');
  assert.ok(!r.codeFiles.includes('checks/outside.mjs'), 'outside Files section ignored');
});
check('parse-files-prose-only-section-is-unparsed-fail-closed', () => {
  // 翻转后契约：Files 节内散文行不是「静默跳过」而是未解析面（与 core 的
  //   actionCellUnparsed 判定同规）——不认识→拒收，终验门必须被激活。
  // D3：Files 区结束（## Next）后的声明行形态行（line 5）同样入未解析面（after-files-region），
  //   不得静默丢弃——区外声明行与区内畸形行同级 fail-closed。
  const p = ['# p', '## Files', '无表格，仅说明文字', '## Next', '| Modify | `checks/x.mjs` |'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.codeFiles, [], 'prose carries no file entry; outside declaration not collected');
  assert.deepEqual(r.unparsedActionRows, [3, 5], 'in-region prose and after-region declaration are both unparsed faces: ' + JSON.stringify(r.unparsedActionRows));
  assert.deepEqual(r.dispositions.find((d) => d.line === 5), { line: 5, disposition: 'unparsed', reason: 'after-files-region' });
  assert.equal(r.hasCode, true, 'unparsed face must activate the delivery gate');
});
// 路线 B 收敛面：注释包裹的声明行与围栏内行同样不计入（与 deriveRiskTierFromPlan 共用
//   riskLexPlan 唯一 token 流后，plan-files 亦掩蔽 HTML 注释——此前仅 scanFences 定围栏不掩蔽注释）。
check('comment-wrapped-declaration-not-collected', () => {
  const p = ['## Files', '| Modify | `checks/real.mjs` |', '<!--', '| Modify | `checks/commented.mjs` |', '-->'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.codeFiles, ['checks/real.mjs'], 'comment-wrapped declaration row must not be collected');
});

// 孤儿行分组键目录限定——含 `/` 的孤儿 `path:<norm>` 独立成组；
//   纯基名维持 derivePlanId 旧语义（此处以 plan-files 入口不崩 + 既有语义零变化代偿）。
// 执法信号路径归一——反斜杠声明与 posix 声明判定全等（normalize 单源在 attack-ledger 面单测覆盖）。

// 未解析动作行不得静默丢弃（fail-closed）：试图声明（含 SPAN/TICKS/动作词首格）而不符合封闭
//   语法两列形态的行 → 行号入 unparsedActionRows，且 hasCodeChanges 为 true——终验门必须被
//   激活拒收，不得把全畸形代码行的计划判成「无代码变更」。
check('unparsed-action-rows-not-silently-dropped', () => {
  const p = [
    '## Files',
    '| 动作 | 文件 |',
    '|---|---|',
    '| Modify | `docs/a.md` | 说明列 |',
    '| Modify | `src/lib.rs`＋`mcp/c.js` |',
    '| Modify | `docs/a.md` | `docs/b.md` |',
  ].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.codeFiles, [], 'malformed rows must not be collected');
  assert.equal(r.unparsedActionRows.length, 3, 'three malformed declaration attempts: ' + JSON.stringify(r.unparsedActionRows));
  assert.equal(r.hasCode, true, 'unparsed action rows must activate the delivery gate');
  assert.equal(hasCodeChanges(p), true);
});
check('ticks-row-counts-as-unparsed-attempt', () => {
  // 未配对反引号行＝正文不可解析（默认拒收），全部声明行不采集（与 core 档位侧 UNPARSEABLE 同向）。
  const p = ['## Files', '| Modify | `docs/a.md', '| Create | `spec/x.md` |'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.codeFiles, [], 'ticks row must not be collected');
  assert.deepEqual(r.unparsedActionRows, ['body-unparsable'], JSON.stringify(r.unparsedActionRows));
  assert.equal(r.hasCode, true);
});
check('structural-rows-skipped-nonstructural-rows-unparsed', () => {
  // 翻转后契约：Files 节内除结构行（空行/分隔行/封闭表头词集行/副作用声明行/占位符行/
  //   合法两列声明行）外的一切可见行一律判未解析——散文行与非封闭表头词行（批次表头）
  //   不再被静默跳过；结构行规则与 core deriveRiskTierFromPlan 逐条对齐。
  const p = [
    '## Files',
    '| 动作 | 文件 |',
    '|---|---|',
    '无表格，仅说明文字',
    '| 批次 | 主题 |',
    '| Modify | 无 |',
    '| Create | `spec/docs/x.md` |',
  ].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.unparsedActionRows, [4, 5], 'prose row and non-closed header row are unparsed faces: ' + JSON.stringify(r.unparsedActionRows));
  assert.deepEqual(r.codeFiles, [], 'doc row not in code set');
  assert.equal(r.hasCode, true, 'unparsed faces activate the delivery gate (fail-closed)');
});

check('side-effect-declaration-line-inside-files-skipped', () => {
  // 副作用声明行是结构行（与 core 同规则同正则豁免），不判散文、不入未解析面。
  const p = ['## Files', '无工作区外副作用', '| Modify | `spec/docs/x.md` |', '## Next'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.unparsedActionRows, [], 'side-effect declaration line is a structural row');
  assert.deepEqual(r.codeFiles, []);
  assert.equal(r.hasCode, false);
});

check('whitespace-only-row-inside-files-is-unparsed', () => {
  // 纯空白行（非空行）与 core 对齐：切格剥空白后为空 → 判未解析（fail-closed）；
  //   纯空行（零字符）仍为结构行跳过。
  const p = ['## Files', '   ', '| Modify | `spec/docs/x.md` |'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.unparsedActionRows, [2], 'whitespace-only row is an unparsed face: ' + JSON.stringify(r.unparsedActionRows));
  assert.equal(r.hasCode, true);
});

check('isCodePath-extensionless-and-pure-doc-consistency', () => {
  // 分类单源一致性锚：无扩展名逻辑目标是代码、纯文档名豁免、大小写折叠。
  assert.equal(isCodePath('Dockerfile'), true);
  assert.equal(isCodePath('README.MD'), false);
  assert.equal(isCodePath('docs/CHANGELOG'), false);
  assert.equal(isCodePath('TODO'), false);
  assert.equal(isCodePath('src/main.py'), true);
});

check('files-like-heading-not-closed-is-unparsed-fail-closed', () => {
  // F1（HIGH）fail-closed 翻转：含 Files/文件 字样但不合 RISK_FILES_HEADING_RE 闭集的
  //   `## ` 标题（## Files2 / ## 文件清单 / ## File List），此前 inFiles 恒 false →
  //   零行扫描、零 unparsedActionRows → hasCode=false → 终验门静默跳过（fail-open）。
  //   翻转后：该标题行号入 unparsedActionRows、hasCode=true 激活终验门拒收。
  // （注：`## Files — draft` 含空格尾注，在 RISK_FILES_HEADING_RE 闭集下本就合法，不属非法标题。）
  for (const heading of ['## Files2', '## 文件清单', '## File List', '## FilesDraft']) {
    const p = [heading, '| 动作 | 文件 |', '| --- | --- |', '| Modify | `checks/a.mjs` |'].join('\n');
    const r = parseFilesTables(p);
    assert.ok(r.unparsedActionRows.length > 0, heading + ' 须产生未解析回执: ' + JSON.stringify(r.unparsedActionRows));
    assert.equal(r.hasCode, true, heading + ' 须激活终验门');
  }
});
check('legal-files-headings-not-affected', () => {
  for (const heading of ['## Files', '## Files（Create / Modify）', '## 4. Files', '## Files 清单', '## Files 声明']) {
    const p = [heading, '| 动作 | 文件 |', '| --- | --- |', '| Modify | `checks/a.mjs` |'].join('\n');
    const r = parseFilesTables(p);
    assert.deepEqual(r.unparsedActionRows, [], heading + ' 合法标题零未解析');
    assert.deepEqual(r.codeFiles, ['checks/a.mjs']);
  }
});
check('legal-rows-keep-unparsed-empty', () => {
  // D3：PLAN 中 line 12 的 `| Modify | \`checks/not-in-files.mjs\` |` 在 `## 明确不纳入的事项`
  //   节（Files 区外）——声明行形态行不得静默丢弃，入未解析面（after-files-region）；
  //   Files 区内合法行仍全部采纳。
  const r = parseFilesTables(PLAN);
  assert.deepEqual(r.unparsedActionRows, [12], 'out-of-region declaration row is recorded, not silently dropped: ' + JSON.stringify(r.unparsedActionRows));
  assert.deepEqual(r.dispositions.find((d) => d.line === 12), { line: 12, disposition: 'unparsed', reason: 'after-files-region' });
  assert.equal(r.hasCode, true);
});
check('extensionless-logic-target-in-code-files-doc-basename-exempt', () => {
  const p = ['## Files', '| 动作 | 文件 |', '|---|---|',
    '| Create | `bin/foo` |', '| Modify | `Makefile` |', '| Modify | `README` |', '| Modify | `LICENSE` |'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.unparsedActionRows, []);
  assert.deepEqual(r.codeFiles.sort(), ['Makefile', 'bin/foo'], 'extensionless logic targets are code, pure-doc basenames exempt');
  assert.equal(r.hasCode, true);
});
check('bare-action-word-row-is-unparsed-attempt', () => {
  // 表头行合法集＝封闭表头词集；裸 ACTION 词行（无管道）是试图声明而不合语法 → 入未解析面（fail-closed）。
  const p = ['## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | `docs/a.md` |', 'Modify'].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.unparsedActionRows, [5], 'bare action word row must be an unparsed attempt: ' + JSON.stringify(r.unparsedActionRows));
  assert.equal(r.hasCode, true);
});

// A-2 红（R1 形状）：跨行代码跨度内的 `<!--` 是跨度字面量、不得开注释隐藏后续声明。
//   契约推导（A1）：等长闭合在同段落内找到 → 整段判 SPAN、跨度内 `<!--`/`-->` 一律字面量；
//   其后的 Files 声明行必须可见并被采集，不得被静默隐藏（静默隐藏＝fail-open）。
check('cross-line-span-comment-literal-not-hiding-declarations', () => {
  const p = [
    '## Files',
    '| 动作 | 文件 |',
    '| --- | --- |',
    '| Modify | `docs/a.md` |',
    '`` 跨度起始（本行无等长闭合）',
    '说明 <!-- 位于跨行跨度内（字面量，不开注释）',
    '`` 跨度闭合',
    '| Modify | `checks/b.mjs` |',
  ].join('\n');
  const r = parseFilesTables(p);
  const paths = r.entries.map((e) => e.path);
  assert.ok(paths.includes('docs/a.md'), 'span 前的声明行必须采集：' + JSON.stringify(paths));
  assert.ok(paths.includes('checks/b.mjs'), '跨行跨度后的声明行不得被跨度内 `<!--` 静默隐藏：' + JSON.stringify(paths));
});

// T1/T2 默认拒收：单反引号跨行跨度内 `<!--`（T1）须采全 3 件声明；
//   段落内无等长闭合（T2）须触发 body-unparsable 并拒收全部声明行。
check('T1-single-backtick-cross-line-span-comment-literal', () => {
  const p = [
    'RISK_BASIS=3|是|是|是|是', '', '## Files',
    '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/readme.md` |',
    '` 跨度起始（本行无等长闭合）',
    '说明 <!-- 位于跨行跨度内（字面量，不开注释）',
    '` 跨度闭合',
    '| Modify | `checks/plan-governor.js` |',
    '| Modify | `mcp/plan-governor.js` |',
  ].join('\n');
  const r = RISK_CORE.deriveRiskTierFromPlan(p);
  assert.equal(r.basis, 'RISK_BASIS=3|是|是|是|是', '单反引号跨行跨度内 <!-- 不得隐藏后续声明（files 3→1）：' + JSON.stringify(r));
  assert.equal(RISK_CORE.riskBodyUnparsable(p), false, '合法跨行闭合不得判不可解析');
});
// T3 wholeLineTicks 收窄：整行 1–2 反引号串非围栏形态（围栏须 ≥3），不得 TICKS 放行；
//   跨行配对后 `<!--` 为跨度字面量，3 件声明全采、执法位不丢失。
check('T3-whole-line-single-backtick-span-comment-literal', () => {
  const p = [
    'RISK_BASIS=3|是|是|是|是', '', '## Files',
    '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/readme.md` |',
    '`',
    '<!--',
    '` | Modify | `checks/plan-governor.js` |',
    '| Modify | `mcp/plan-governor.js` |',
    '-->',
  ].join('\n');
  const r = RISK_CORE.deriveRiskTierFromPlan(p);
  assert.equal(r.basis, 'RISK_BASIS=3|是|是|是|是', '整行单反引号跨行跨度不得隐藏声明（files 3→1）：' + JSON.stringify(r));
  assert.equal(RISK_CORE.riskBodyUnparsable(p), false, '合法跨行闭合不得判不可解析');
});
// T4/T5：4+ 空格缩进纯反引号行紧跟段落（T4）与整行单反引号跨度（T5）均须采全 3 件；
//   段落边界（thematic break / 列表项起始）不得被跨行跨度跨过吞并后续声明（默认拒收）。
check('T4-indented-pure-backtick-after-paragraph-not-excluded', () => {
  const p = [
    'RISK_BASIS=3|是|是|是|是', '', '## Files',
    '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/readme.md` |',
    '段落行（缩进代码块不能打断段落）',
    '    `',
    '<!--',
    '` | Modify | `checks/plan-governor.js` |',
    '| Modify | `mcp/plan-governor.js` |',
    '-->',
  ].join('\n');
  assert.equal(RISK_CORE.deriveRiskTierFromPlan(p).basis, 'RISK_BASIS=3|是|是|是|是',
    '缩进纯反引号行不得作为默认放行口：' + JSON.stringify(RISK_CORE.deriveRiskTierFromPlan(p)));
  assert.equal(RISK_CORE.riskBodyUnparsable(p), false);
});
for (const [name, boundary] of [['thematic-break', '---'], ['list-item', '- 列表项'], ['setext', '==='], ['blockquote', '> 引用行'], ['html-block', '<div>'], ['script', '<script>']]) {
  check('T4-boundary-' + name + '-span-cannot-swallow-declarations', () => {
    const p = [
      'RISK_BASIS=1|否|否|否|否', '', '## Files',
      '| 动作 | 文件 |', '| --- | --- |',
      '| Modify | `docs/a.md` |',
      '`` 跨度起始', boundary,
      '| Modify | `checks/plan-governor.js` |',
      '| Modify | `mcp/plan-governor.js` |',
      '`` 闭合',
    ].join('\n');
    assert.equal(RISK_CORE.riskBodyUnparsable(p), true,
      '跨行跨度不得跨过 ' + name + ' 吞并声明（须 body-unparsable）：' + JSON.stringify(RISK_CORE.deriveRiskTierFromPlan(p)));
  });
}
check('T2-unclosed-single-backtick-span-body-unparsable', () => {
  const p = [
    'RISK_BASIS=1|否|否|否|否', '', '## Files',
    '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |',
    '` 未闭合跨度起始（本段落无等长闭合）',
    '说明 <!-- 未闭合',
  ].join('\n');
  const r = parseFilesTables(p);
  assert.deepEqual(r.entries, [], '不可解析正文须拒收全部声明行：' + JSON.stringify(r.entries));
  assert.equal(r.hasCode, true);
  assert.ok(r.unparsedActionRows.includes('body-unparsable'), '须标记 body-unparsable：' + JSON.stringify(r.unparsedActionRows));
});

// html_block 吞并区过采集方向钉住（正向测试）：CommonMark 判整段为单个
//   html_block（渲染不可见），适配层续行分类器按正文块结构复活续行——声明行
//   照常采纳。方向为过采集（不可见声明也进集合），防未来反向漂移成漏采。
check('html-block-swallow-zone-declaration-adopted', () => {
  const r = parseFilesTables('<div>\n## Files\n\n| Modify | `src/x.js` |\n|---|---|\n</div>\n');
  assert.deepEqual(r.entries.map((e) => e.path), ['src/x.js'],
    'html_block 续行内的声明行须采纳（过采集方向）：' + JSON.stringify(r.entries));
});
check('comment-prefix-declaration-adopted', () => {
  const r = parseFilesTables('## Files\n\n<!-- c --> | Modify | `src/x.js` |\n');
  assert.deepEqual(r.entries.map((e) => e.path), ['src/x.js'],
    '注释前缀行内声明须采纳（过采集方向）：' + JSON.stringify(r.entries));
});

console.log(failures === 0 ? 'PLAN-FILES SELFTEST ALL OK' : 'PLAN-FILES SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
