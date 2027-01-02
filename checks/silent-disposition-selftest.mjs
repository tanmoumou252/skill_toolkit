// checks/silent-disposition-selftest.mjs — 静默漏判常驻闸（Wave D / D5）。
// 判据（计划 20261225042100-silent-disposition-gate.md D1–D3）：解析产物里不允许存在
//   第三类内容——每行恰一条 disposition（adopted / skipped / unparsed + 固定可枚举理由）；
//   声明行形态（riskIsDeclarationRowShape 单源）行只能已采纳或已留痕，不得静默丢弃。
// 语料 T19/T20/T22/T23 + 附加形状（区前声明行、两区之间、未闭合围栏/注释吞没行、区内对照）。
// 期望值溯源行为契约 D1–D3，不得抄录当前实现输出（当前树 T22 即 reasons=[] 静默降档）。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseFilesTables } from './plan-files.mjs';

const require = createRequire(import.meta.url);
const RISK_CORE = require('./risk-tier-core.cjs')({});
const { parseMarkdown } = require('./markdown-parse.cjs');

let failures = 0;
function check(name, fn) { try { fn(); console.log('OK   ' + name); } catch (e) { failures += 1; console.log('FAIL ' + name + ' :: ' + (e && e.message || e)); } }

const DOC_ROW = '| Modify | `docs/guide.md` |';
const ENF_ROW = '| Modify | `checks/plan-files.mjs` |';
const HDR = '| 动作 | 文件 |\n| --- | --- |';
const DECL = '无工作区外副作用';

// 形状语料：每项声明执法行在原文中的行号（1-based）与期望归属。
const SHAPES = {
  // T19：围栏块内声明行（Files 区内）——掩蔽语义保留（惰性），须留痕 skipped/fence。
  T19: [
    '## Files', '', HDR, DOC_ROW, '', '```md', ENF_ROW, '```', '', DECL, '',
  ].join('\n'),
  // T20：注释内声明行（Files 区内）——掩蔽语义保留，须留痕 skipped/comment。
  T20: [
    '## Files', '', HDR, DOC_ROW, '', '<!--', ENF_ROW, '-->', '', DECL, '',
  ].join('\n'),
  // T22：`## ` 标题结束 Files 区后出现声明行——须 unparsed/after-files-region 且档位 fail-closed。
  T22: [
    '## Files', '', HDR, DOC_ROW, '', '## Steps', '', ENF_ROW, '', DECL, '',
  ].join('\n'),
  // T23：围栏块后 `## ` 标题结束 Files 区，声明行在其后——同 T22。
  T23: [
    '## Files', '', HDR, DOC_ROW, '', '```md', DOC_ROW, '```', '', '## Steps', '', ENF_ROW, '', DECL, '',
  ].join('\n'),
  // 附加：区前声明行（首个 Files 区之前）——须 unparsed/before-files-region 且 fail-closed。
  'preamble': [
    ENF_ROW, '', '## Files', '', HDR, DOC_ROW, '', DECL, '',
  ].join('\n'),
  // 附加：两 Files 区之间的声明行——须 unparsed/after-files-region 且 fail-closed。
  'second-region': [
    '## Files', '', HDR, DOC_ROW, '', '## Steps', '', ENF_ROW, '', '## Files', '', HDR,
    '| Create | `docs/other.md` |', '', DECL, '',
  ].join('\n'),
  // T25：未闭合围栏吞没文档尾部——全部声明拒收（unparsed/unclosed-fence），档位 fail-closed。
  //   未闭合掩蔽区不是已闭合示例：围栏一旦未闭合，尾部行数与内容不可信，严禁部分采集。
  'unclosed-fence': [
    '## Files', '', HDR, DOC_ROW, '', DECL, '', '```md', ENF_ROW, '',
  ].join('\n'),
  // T26：未闭合注释吞没文档尾部——全部声明拒收（unparsed/body-unparsable），档位 fail-closed。
  'unclosed-comment': [
    '## Files', '', HDR, DOC_ROW, '', DECL, '', '<!--', ENF_ROW, '',
  ].join('\n'),
  // 对照：两声明行皆在 Files 区内——须全部采纳，无未解析。
  'control': [
    '## Files', '', HDR, DOC_ROW, ENF_ROW, '', DECL, '',
  ].join('\n'),
};

const enfLineOf = (text) => text.split(/\r?\n/).findIndex((l) => l === ENF_ROW) + 1;

function silentReport(text) {
  const r = parseFilesTables(text);
  const shape = RISK_CORE.irIsDeclarationRowShape;
  if (typeof shape !== 'function') return { silent: null, error: 'irIsDeclarationRowShape 单源缺失（core 未导出）' };
  if (!Array.isArray(r.dispositions)) return { silent: null, error: 'parseFilesTables 未返回 dispositions' };
  const adopted = new Set(r.entries.map((e) => e.line).filter((l) => typeof l === 'number'));
  const unparsed = new Set(r.unparsedActionRows.filter((x) => typeof x === 'number'));
  // 全拒收分支（body-unparsable / unclosed-fence）以字符串标记记 unparsedActionRows，
  //   逐行留痕在 dispositions——disposition=unparsed 的行同样算已留痕，不算静默。
  const recorded = new Set(r.dispositions.filter((d) => d.disposition === 'unparsed').map((d) => d.line));
  const silentLines = [];
  parseMarkdown(text).lines.forEach((lv) => {
    if (!shape(lv.inlines)) return;
    if (adopted.has(lv.line) || unparsed.has(lv.line) || recorded.has(lv.line)) return;
    silentLines.push(lv.line);
  });
  return { silent: silentLines.length, silentLines, r };
}

const CLOSED_DISPOSITIONS = new Set(['adopted', 'skipped', 'unparsed']);
const CLOSED_REASONS = new Set(['heading', 'fence', 'comment', 'blank', 'separator', 'header', 'side-effect-decl', 'placeholder', 'outside-files-region', 'in-region-unparsed', 'after-files-region', 'before-files-region', 'files-like-heading', 'body-unparsable', 'unclosed-fence']);

for (const [name, text] of Object.entries(SHAPES)) {
  check(name + '-disposition-complete-no-third-category', () => {
    const r = parseFilesTables(text);
    assert.ok(Array.isArray(r.dispositions), 'dispositions 缺失');
    const lineCount = text.split(/\r?\n/).length;
    assert.equal(r.dispositions.length, lineCount, '每行恰一条 disposition: ' + JSON.stringify(r.dispositions));
    r.dispositions.forEach((d, i) => {
      assert.equal(d.line, i + 1, 'disposition 行号须与原文行序一一对应');
      assert.ok(CLOSED_DISPOSITIONS.has(d.disposition), 'disposition 值域外: ' + JSON.stringify(d));
      if (d.disposition !== 'adopted') assert.ok(CLOSED_REASONS.has(d.reason), 'reason 不在固定可枚举集合: ' + JSON.stringify(d));
    });
  });
  check(name + '-silent-zero', () => {
    const rep = silentReport(text);
    assert.equal(rep.error, undefined, rep.error || '');
    assert.equal(rep.silent, 0, '静默声明行: ' + JSON.stringify(rep.silentLines));
  });
}

check('T19-fence-masked-row-recorded-inert', () => {
  const r = parseFilesTables(SHAPES.T19);
  const d = r.dispositions.find((x) => x.line === enfLineOf(SHAPES.T19));
  assert.deepEqual(d, { line: enfLineOf(SHAPES.T19), disposition: 'skipped', reason: 'fence' }, JSON.stringify(d));
  assert.deepEqual(r.unparsedActionRows, [], '围栏内行不得误判未解析（掩蔽语义不变）');
  assert.equal(RISK_CORE.deriveRiskTierFromPlan(SHAPES.T19).tier, 'ROUTINE', '围栏内行惰性语义保留');
});

check('T20-comment-masked-row-recorded-inert', () => {
  const r = parseFilesTables(SHAPES.T20);
  const d = r.dispositions.find((x) => x.line === enfLineOf(SHAPES.T20));
  assert.deepEqual(d, { line: enfLineOf(SHAPES.T20), disposition: 'skipped', reason: 'comment' }, JSON.stringify(d));
  assert.deepEqual(r.unparsedActionRows, [], '注释内行不得误判未解析（掩蔽语义不变）');
  assert.equal(RISK_CORE.deriveRiskTierFromPlan(SHAPES.T20).tier, 'ROUTINE', '注释内行惰性语义保留');
});

check('T22-after-region-declaration-fail-closed', () => {
  const r = parseFilesTables(SHAPES.T22);
  const ln = enfLineOf(SHAPES.T22);
  assert.ok(r.unparsedActionRows.includes(ln), '区外声明行须入 unparsedActionRows: ' + JSON.stringify(r.unparsedActionRows));
  assert.deepEqual(r.dispositions.find((x) => x.line === ln), { line: ln, disposition: 'unparsed', reason: 'after-files-region' });
  assert.equal(r.hasCode, true, '区外声明行须激活 hasCode 交付门');
  const d = RISK_CORE.deriveRiskTierFromPlan(SHAPES.T22);
  assert.equal(d.tier, 'GOVERNED', '区外声明行不得静默降档');
  assert.ok(d.reasons.includes('declarations-out-of-files-region=1'), '须记区外声明理由: ' + JSON.stringify(d.reasons));
});

check('T23-fence-then-heading-fail-closed', () => {
  const r = parseFilesTables(SHAPES.T23);
  const ln = enfLineOf(SHAPES.T23);
  assert.ok(r.unparsedActionRows.includes(ln), '区外声明行须入 unparsedActionRows');
  assert.deepEqual(r.dispositions.find((x) => x.line === ln), { line: ln, disposition: 'unparsed', reason: 'after-files-region' });
  const d = RISK_CORE.deriveRiskTierFromPlan(SHAPES.T23);
  assert.equal(d.tier, 'GOVERNED');
  assert.ok(d.reasons.includes('declarations-out-of-files-region=1'), JSON.stringify(d.reasons));
});

check('preamble-declaration-fail-closed', () => {
  const r = parseFilesTables(SHAPES.preamble);
  const ln = enfLineOf(SHAPES.preamble);
  assert.ok(r.unparsedActionRows.includes(ln));
  assert.deepEqual(r.dispositions.find((x) => x.line === ln), { line: ln, disposition: 'unparsed', reason: 'before-files-region' });
  const d = RISK_CORE.deriveRiskTierFromPlan(SHAPES.preamble);
  assert.equal(d.tier, 'GOVERNED');
  assert.ok(d.reasons.includes('declarations-out-of-files-region=1'), JSON.stringify(d.reasons));
});

check('second-region-declaration-fail-closed', () => {
  const r = parseFilesTables(SHAPES['second-region']);
  const ln = enfLineOf(SHAPES['second-region']);
  assert.ok(r.unparsedActionRows.includes(ln));
  assert.deepEqual(r.dispositions.find((x) => x.line === ln), { line: ln, disposition: 'unparsed', reason: 'after-files-region' });
  const d = RISK_CORE.deriveRiskTierFromPlan(SHAPES['second-region']);
  assert.equal(d.tier, 'GOVERNED');
  assert.ok(d.reasons.includes('declarations-out-of-files-region=1'), JSON.stringify(d.reasons));
});

check('T25-unclosed-fence-rejects-all-declarations', () => {
  const text = SHAPES['unclosed-fence'];
  const r = parseFilesTables(text);
  assert.deepEqual(r.entries, [], '未闭合围栏须拒收全部声明行：' + JSON.stringify(r.entries));
  assert.equal(r.hasCode, true, '未闭合围栏须激活 hasCode 交付门');
  assert.deepEqual(r.unparsedActionRows, ['unclosed-fence'], JSON.stringify(r.unparsedActionRows));
  assert.ok(r.dispositions.every((d) => d.disposition === 'unparsed' && d.reason === 'unclosed-fence'),
    '未闭合围栏每行须 unparsed/unclosed-fence：' + JSON.stringify(r.dispositions));
  const d = RISK_CORE.deriveRiskTierFromPlan(text);
  assert.equal(d.tier, 'GOVERNED', '未闭合围栏不得部分采集降档');
  assert.ok(d.reasons.includes('unclosed-fence=1'), 'reasons 须含未闭合理由: ' + JSON.stringify(d.reasons));
});

check('T26-unclosed-comment-rejects-all-declarations', () => {
  const text = SHAPES['unclosed-comment'];
  const r = parseFilesTables(text);
  assert.deepEqual(r.entries, [], '未闭合注释须拒收全部声明行：' + JSON.stringify(r.entries));
  assert.equal(r.hasCode, true, '未闭合注释须激活 hasCode 交付门');
  assert.ok(r.unparsedActionRows.includes('body-unparsable'), JSON.stringify(r.unparsedActionRows));
  assert.ok(r.dispositions.every((d) => d.disposition === 'unparsed' && d.reason === 'body-unparsable'),
    '未闭合注释每行须 unparsed/body-unparsable：' + JSON.stringify(r.dispositions));
  const d = RISK_CORE.deriveRiskTierFromPlan(text);
  assert.equal(d.tier, 'GOVERNED', '未闭合注释不得部分采集降档');
  assert.ok(d.reasons.includes('body-unparsable'), 'reasons 须含未闭合理由: ' + JSON.stringify(d.reasons));
});

check('control-in-region-all-adopted', () => {
  const r = parseFilesTables(SHAPES.control);
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.unparsedActionRows, []);
  assert.equal(r.dispositions.filter((d) => d.disposition === 'adopted').length, 2);
});

// 转义反引号（奇数反斜杠前缀）在正文态不作开启/闭合符：转义闭合的声明行不得被采纳降档
//   （路径尾反斜杠经规范化被吞掉的旧洞），转义开启的行同样不得采纳；双消费者均拒收且 hasCode 保持。
const BT = String.fromCharCode(96);
function escapedPlan(row) {
  return ['## Files', '', HDR, row, '', DECL, ''].join('\n');
}
check('escaped-closer-code-row-collected-hascode-kept', () => {
  // 闭合按首个等长串（跨度内反斜杠字面量）：转义闭合的代码文件经规范化采纳，
  //   hasCode 保持 true（不得因此关闭代码交付检查）。
  const text = escapedPlan('| Modify | ' + BT + 'src/x.js\\' + BT + ' |');
  const r = parseFilesTables(text);
  assert.equal(r.entries.length, 1, '转义闭合代码文件应采纳: ' + JSON.stringify(r.entries));
  assert.equal(r.entries[0].path, 'src/x.js');
  assert.equal(r.hasCode, true, '转义闭合代码文件须保持 hasCode');
  const d = RISK_CORE.deriveRiskTierFromPlan(text);
  assert.equal(d.tier, 'GOVERNED', '代码文件不得降档 ROUTINE: ' + JSON.stringify(d));
});
check('escaped-opener-code-row-rejected-both-consumers', () => {
  const text = escapedPlan('| Modify | \\' + BT + 'src/x.js' + BT + ' |');
  const r = parseFilesTables(text);
  assert.deepEqual(r.entries, [], '转义开启反引号不得采纳声明行: ' + JSON.stringify(r.entries));
  assert.equal(r.hasCode, true, '转义开启行须激活 hasCode 交付门');
  assert.ok(r.unparsedActionRows.length > 0, '转义开启行须入未解析面: ' + JSON.stringify(r.unparsedActionRows));
  const d = RISK_CORE.deriveRiskTierFromPlan(text);
  assert.equal(d.tier, 'GOVERNED', '转义开启行不得降档: ' + JSON.stringify(d));
});
// 变体攻击：跨度内部的等长反引号（即使带反斜杠）仍是闭合符——跨度在该处闭合，
//   尾部反引号成未闭合开启符 → 全拒收；不得把转义反引号吞进 SPAN 内容伪造路径。
check('span-interior-escaped-backtick-path-rejected', () => {
  const text = escapedPlan('| Modify | ' + BT + 'docs/a\\' + BT + 'b.md' + BT + ' |');
  const r = parseFilesTables(text);
  assert.deepEqual(r.entries, [], 'SPAN 内容含反引号的路径不得采纳: ' + JSON.stringify(r.entries));
  assert.equal(r.hasCode, true, '含反引号路径须激活 hasCode 交付门');
  assert.ok(r.unparsedActionRows.length > 0, '含反引号路径须入未解析面: ' + JSON.stringify(r.unparsedActionRows));
  const d = RISK_CORE.deriveRiskTierFromPlan(text);
  assert.equal(d.tier, 'GOVERNED', '含反引号路径不得降档: ' + JSON.stringify(d));
});
check('escaped-backtick-prose-stays-text', () => {
  // 正文散文中的转义反引号是字面量，不得触发跨行跨度 UNPARSEABLE 全拒收。
  const text = ['## Files', '', HDR, DOC_ROW, '', DECL, '', '## Steps', '', '散文提及 \\' + BT + 'code\\' + BT + ' 字面量', ''].join('\n');
  const d = RISK_CORE.deriveRiskTierFromPlan(text);
  assert.equal(d.tier, 'ROUTINE', '散文转义反引号不得误判不可解析: ' + JSON.stringify(d));
  const r = parseFilesTables(text);
  assert.equal(r.entries.length, 1, '正常声明行仍须采纳: ' + JSON.stringify(r.entries));
});

check('shape-single-source-only-declaration-form', () => {
  // 不该触发域：区外普通表格行（首格非 ACTION 词）与散文行不得被误判声明行形态。
  const shape = RISK_CORE.irIsDeclarationRowShape;
  assert.equal(typeof shape, 'function', 'irIsDeclarationRowShape 单源缺失');
  const parsed = parseMarkdown('## Files\n| 动作 | 文件 |\n| --- | --- |\n| Modify | `docs/guide.md` |\n\n## 步骤\n| 序号 | 说明 |\n| --- | --- |\n| 1 | 修改权限检查 |\n散文提及 `src/x.js` 与 Modify');
  assert.equal(shape(parsed.lines[3].inlines), true, '合法两列声明行应判声明行形态');
  assert.equal(shape(parsed.lines[6].inlines), false, '普通序号表行不得判声明行形态');
  assert.equal(shape(parsed.lines[7].inlines), false, '散文行不得判声明行形态');
});

console.log(failures === 0 ? 'SILENT-DISPOSITION SELFTEST ALL OK' : 'SILENT-DISPOSITION SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
