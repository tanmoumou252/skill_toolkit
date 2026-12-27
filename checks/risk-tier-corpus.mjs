// checks/risk-tier-corpus.mjs — 风险档位推导 golden corpus（唯一行为夹具事实源）。
// 期望值溯源行为契约 I1–I15 与路线 B 封闭声明语法契约（见主计划「行为契约」节），
// 不是抄录单侧实现的当前输出；现役 20 项夹具从 governance-schema-selftest /
// risk-tier-parity-selftest 机械迁移，D1–D15 为输入宇宙矩阵（D12–D15 溯源 M1/M2/P2 掩蔽不变量）。
// 路线 B 迁移：Files 区唯一合法文件声明形态＝| <ACTION> | `<path>` |（首尾管道可选）；
//   方言形态（批次表/文件列/多路径格/散文反引号/裸路径/额外列/转义管道/Test 散文行）一律
//   files-action-cell-unparsed → GOVERNED；B1–B16 为封闭语法边界与 fail-closed 反例矩阵。
// 每项 { name, plan, expect }，expect 覆盖公共四字段
// （basis/tier/mismatch/reasons）；MCP-only declared 由 parity 套件单列检查，不纳入公共全等。
// 性能夹具不进 corpus（超大字符串存在副本内存与耗时噪声），由两套件独立驱动同一契约。
const F = '`';
const DECL = '无工作区外副作用';
const planOf = (parts) => parts.join('\n');
const standard = (files, extra = []) => [
  '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
  ...files.map((file) => '| Modify | ' + F + file + F + ' |'), '',
  ...extra, '',
];

export const RISK_CORPUS = [
  // ===== 现役夹具（迁移自两套件，原名以序号索引保留在 name 后缀） =====
  { name: 'fixture-01-routine-docs', source: 'parity', contract: 'I3/I4/I5', plan: planOf([
    '# 计划', '', 'RISK_BASIS=3|否|否|否|否', '', '## Files', '',
    '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |', '| Modify | `docs/b.md` |', '| Create | `notes/c.txt` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=3|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-02-over-max-files', source: 'parity', contract: 'I3/I5', plan: planOf([
    'RISK_BASIS=4|否|否|否|否', '', ...standard(['docs/a.md', 'docs/b.md', 'docs/c.md', 'docs/d.md'], [DECL]),
  ]), expect: { basis: 'RISK_BASIS=4|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-03-cross-module', source: 'parity', contract: 'I6/I7/I2', plan: planOf([
    'RISK_BASIS=2|否|否|否|否', '', ...standard(['mcp/foo.js', 'checks/bar.mjs'], [DECL]),
  ]), expect: { basis: 'RISK_BASIS=2|是|是|否|是', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'fixture-04-enforcement-path', source: 'parity', contract: 'I7/I2', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '', ...standard(['mcp/plan-governor.js'], [DECL]),
  ]), expect: { basis: 'RISK_BASIS=1|是|是|否|是', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'fixture-05-missing-side-effect-decl', source: 'parity', contract: 'I4/I2', plan: planOf([
    'RISK_BASIS=3|否|否|否|否', '', ...standard(['docs/a.md', 'docs/b.md', 'notes/c.txt']),
  ]), expect: { basis: 'RISK_BASIS=3|否|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'fixture-06-unparsed-action-cell', source: 'parity', contract: 'I1/I9/I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | some bare path |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-06b-partially-parsed-action-cell', source: 'parity', contract: 'I10/I1/路线B', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md`<br>src/auth.js |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-07-no-files', source: 'parity', contract: 'I1/I9', plan: planOf([
    '# 计划', '', '## 其他节', '', '正文，无 Files 表。', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved'] } },
  { name: 'fixture-08a-explicit-invalid-with-files', source: 'parity', contract: 'I1/I9', plan: planOf([
    'RISK_BASIS=abc', '', ...standard(['docs/a.md'], [DECL]),
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['risk-basis-explicit-invalid'] } },
  { name: 'fixture-08b-explicit-invalid-no-files', source: 'parity', contract: 'I1/I9', plan: planOf([
    'RISK_BASIS=3|否|否|否|', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'risk-basis-explicit-invalid'] } },
  { name: 'fixture-09-declared-tier-mismatch', source: 'parity', contract: 'I2/I8', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '', ...standard(['docs/a.md', 'docs/b.md', 'docs/c.md', 'docs/d.md'], [DECL]),
  ]), expect: { basis: 'RISK_BASIS=4|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'fixture-10-closed-fence-excluded', source: 'parity', contract: 'I14/围栏退化', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |', '', '```md', '| Modify | `docs/b.md` |', '```', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  // 未闭合围栏吞没文末：全部声明拒收（不得部分采集），理由含 unclosed-fence=1。
  { name: 'fixture-11-unclosed-fence-consumes-to-eof', source: 'parity', contract: '围栏退化/I1/未闭合拒收', plan: planOf([
    '## Files', '', '```', '| Modify | `docs/a.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'unclosed-fence=1'] } },
  { name: 'fixture-12-tilde-and-outer-fence-excluded', source: 'parity', contract: '围栏退化', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |', '', '~~~', '| Modify | `docs/b.md` |', '~~~', '',
    '````', '| Modify | `docs/c.md` |', '````', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-13a-comment-masked-decl', source: 'parity', contract: 'I4', plan: planOf([
    'RISK_BASIS=3|否|否|否|否', '', ...standard(['docs/a.md', 'docs/b.md', 'notes/c.txt'], ['<!-- ' + DECL + ' -->']),
  ]), expect: { basis: 'RISK_BASIS=3|否|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'fixture-13b-indented-decl-not-exempt', source: 'parity', contract: 'I4', plan: planOf([
    'RISK_BASIS=3|否|否|否|否', '', ...standard(['docs/a.md', 'docs/b.md', 'notes/c.txt'], ['  ' + DECL]),
  ]), expect: { basis: 'RISK_BASIS=3|否|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'fixture-14-path-normalization', source: 'parity', contract: 'I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `./docs/x.md` |', '| Modify | `docs\\y.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=2|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-15-placeholder-exempt', source: 'parity', contract: 'I1/I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Test | N/A |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved'] } },
  // 性能与记忆化夹具（大输入/源码插桩）由 parity 套件独立驱动，见 PERF_FIXTURES。
  { name: 'fixture-17a-test-decl-bare-path', source: 'parity', contract: 'I10/路线B', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '',
    '**Test**: 复跑 tests/auth.test.mjs 与 `docs/checklist.md`', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'fixture-17b-prose-bare-path-in-files', source: 'parity', contract: 'I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '',
    '散文提及 docs/b.md 需同步修改', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'fixture-19a-unrecognized-table-backtick-path', source: 'parity', contract: 'I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '',
    '**补充说明**', '', '| 目标 | 说明 |', '| `src/auth.js` | 修改权限检查 |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'fixture-19b-unrecognized-table-bare-path', source: 'parity', contract: 'I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '',
    '**补充说明**', '', '| 目标 | 说明 |', '| src/auth.js | 修改权限检查 |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'fixture-19c-unrecognized-table-label-control', source: 'parity', contract: 'I10/路线B反例', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '',
    '**补充说明**', '', '| 目标 | 说明 |', '| 提升可维护性 | 修改权限检查 |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  // 声明在场 + 解析异常零文件：异常分支按位比对置 mismatch（声明文件数≠推导文件数即事实矛盾）。
  { name: 'fixture-20a-filecol-header-candidate-bare-path', source: 'parity', contract: 'I10/路线B', plan: planOf([
    '# 计划', '', 'RISK_BASIS=1|否|否|否|否', '', '## Files', '',
    '| File | 用途 |', '| --- | --- |', '| `docs/a.md` | doc |', '',
    '| File | src/auth.js |', '| --- | --- |', '| `docs/b.md` | doc |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-20b-filecol-header-candidate-plain-control', source: 'parity', contract: '路线B', plan: planOf([
    '# 计划', '', 'RISK_BASIS=1|否|否|否|否', '', '## Files', '',
    '| File | 用途 |', '| --- | --- |', '| `docs/a.md` | doc |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-20c-stale-layout-second-table-cleared', source: 'parity', contract: '路线B', plan: planOf([
    '# 计划', '', 'RISK_BASIS=1|否|否|否|否', '', '## Files', '',
    '| 文件 | 用途 |', '| --- | --- |', '| `docs/a.md` | doc |', '',
    '| 目标 | 说明 |', '| --- | --- |', '| `docs/b.md` | 说明 |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-20d-single-table-blank-keeps-layout', source: 'parity', contract: '路线B', plan: planOf([
    '# 计划', '', 'RISK_BASIS=2|否|否|否|否', '', '## Files', '',
    '| 文件 | 用途 |', '| --- | --- |', '| `docs/a.md` | doc |', '', '| `docs/b.md` | doc |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  // 原 governance-schema-selftest 独有必要夹具（迁移，防双实现收敛后丢面）
  // 路线 B 迁移：批次表方言（多列动作表）不再为合法声明形态 → 一律 unparsed → GOVERNED。
  { name: 'fixture-21-routine-batch-table', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files',
    '| 批次 | 主题 | Modify | Create | Test | 排除/决策门 |', '|---|---|---|---|---|---|',
    '| 1 决策门 | d | `README.md`、`docs/one.md` | 无 | `notes/two.md` | z |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-22-batch-business-governed', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files', '| 批次 | 主题 | Modify | Create | Test | 排除 |', '|---|---|---|---|---|---|',
    '| 1 x | d | `spec/a.md`、`skills/b.md` | 无 | `mcp/c.js` | z |',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-23-no-leading-pipe', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files', '批次 | 主题 | Modify | Create | Test |',
    '1 x | d | `docs/a.md` | 无 | `docs/b.md` |', '无副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-24-no-trailing-pipe', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files', '| 批次 | 主题 | Modify | Create | Test',
    '| 1 x | d | `docs/a.md` | 无 | `docs/b.md`', '无副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-25-trailing-spaces-decl', source: 'governance', contract: '声明行形态', plan: planOf([
    '# p', 'RISK_BASIS=1|否|否|否|否   ', '## Files', '| Modify | `docs/a.md` |', '无副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-26-escaped-pipe-cell', source: 'governance', contract: '路线B/转义管道', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md`\\|\\`docs/b.md\\` | x |', '无副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-27-no-pipe-table-row', source: 'governance', contract: 'I10/路线B', plan: planOf([
    '# p', '## Files', 'Modify `docs/a.md`', '无副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-28-action-multi-path', source: 'governance', contract: '路线B/一格多路径', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md`、`docs/b.md`、x | 动作列 |', '无副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-29-jsx-counts-as-code', source: 'governance', contract: 'I5', plan: planOf([
    '# p', '## Files', '| Modify | `src/Foo.jsx` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-30-rust-counts-as-code', source: 'governance', contract: 'I5/白名单倒置', plan: planOf([
    '# p', '## Files', '| Modify | `src/lib.rs` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-31-md-only-stays-doc', source: 'governance', contract: 'I5/白名单', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-32-doc-ext-case-insensitive', source: 'governance', contract: 'I5', plan: planOf([
    '# p', '## Files', '| Modify | `docs/A.MD` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-33-fenced-declaration-ignored', source: 'governance', contract: 'I4/围栏退化', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md` |', '```', '无外部副作用', '```',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-34-embedded-phrase-not-exempt', source: 'governance', contract: 'I4/整行判定', plan: planOf([
    '# p', '**并非**无外部副作用', '## Files', '| Modify | `docs/a.md` |',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-35-comment-only-not-declaration', source: 'governance', contract: 'I4/HTML 注释', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md` |', '<!--', '无工作区外副作用', '-->',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-36-comment-then-real-declaration', source: 'governance', contract: 'I4', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md` |', '<!--', '无工作区外副作用', '-->', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-37-indented-example-not-declaration', source: 'governance', contract: 'I4', plan: planOf([
    '# p', '## Files', '| Modify | `docs/a.md` |', '    无副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-38-makefile-counts-as-code', source: 'governance', contract: 'I5/无扩展名', plan: planOf([
    '# p', '## Files', '| Modify | `Makefile` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-39-dedup-across-action-cols', source: 'governance', contract: 'I1/去重', plan: planOf([
    '# p', '## Files', '| Modify | `mcp/plan-governor.js` |', '| Test | `mcp\\plan-governor.js` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|否|是', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  // 路线 B 迁移：粗体子节 + 文件列多列表格不再为声明来源；改写为封闭语法 11 行保留「11 文件升 deep」面。
  { name: 'fixture-40-bold-subsection-counts-deep', source: 'governance', contract: 'I10/路线B 迁移', plan: planOf([
    '# p', '## Files', '| 动作 | 文件 |', '|---|---|',
    ...Array.from({ length: 11 }, (_, i) => '| Modify | `src/mod-' + i + '.js` |'), '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=11|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'fixture-41-action-cell-text-unparsed', source: 'governance', contract: 'I10', plan: planOf([
    '# p', '## Files', '| 批次 | Modify | Create | Test |', '|---|---|---|---|',
    '| b | 修改计划文件 | 无 | 无 |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-42-blank-and-bold-test-not-unparsed', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files', '| 批次 | Modify | Create | Test |', '|---|---|---|---|',
    '| b |  | 无 | 无 |', '**Test**：无',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-43-action-label-row-not-header', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files', '| 批次 | Modify | Create | Test |', '|---|---|---|---|',
    '| b | `docs/a.md` | 无 | 无 |', '| 批次 | Modify | Create | Test |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'fixture-44-filecol-label-row-not-header', source: 'governance', contract: '路线B/方言拒收', plan: planOf([
    '# p', '## Files', '| 文件 | 用途 |', '|---|---|', '| `docs/a.md` | x |', '| 文件 | 用途 |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  // 路线 B 迁移：两张封闭语法表（表头/分隔行重确认），保留「第二张表头不误判未解析」面。
  { name: 'fixture-45-second-table-header-with-separator', source: 'governance', contract: '边界/新表头重判', plan: planOf([
    '# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | `docs/a.md` |',
    '| 动作 | 文件 |', '|---|---|', '| Create | `docs/b.md` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=2|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'fixture-46-filecol-english-prose', source: 'governance', contract: 'I10', plan: planOf([
    '# p', '## Files', '| 文件 | 用途 |', '|---|---|', '| add retry helper module | x |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  // 路线 B 迁移：filecol 方言改写为封闭语法，保留「反引号路径正常抽取」对照面。
  { name: 'fixture-47-filecol-backtick-control', source: 'governance', contract: 'I10/反例', plan: planOf([
    '# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | `docs/a.md` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  // 路线 B 迁移：11 封闭行 + 1 未解析行，保留「解析异常分支保留已解析文件数」面。
  { name: 'fixture-48-parse-anomaly-preserves-file-count', source: 'governance', contract: 'I1/I10/I5', plan: planOf([
    '# p', '## Files', '| 动作 | 文件 |', '|---|---|',
    ...Array.from({ length: 11 }, (_, i) => '| Modify | `docs/' + String.fromCharCode(97 + i) + '.md` |'),
    '| Modify | 修改计划文件 |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=11|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  // 路线 B 迁移：封闭行 + 裸 token 行（Makefile 无 SPAN ⇒ 未解析），保留原期望。
  { name: 'fixture-49-bare-token-cell-unparsed', source: 'governance', contract: 'I10', plan: planOf([
    '# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | `docs/a.md` |', '| Create | Makefile |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  // 路线 B 迁移：封闭语法纯文档小计划 ROUTINE 对照。
  { name: 'fixture-50-routine-doc-fixture-not-hurt', source: 'governance', contract: 'I10/反例', plan: planOf([
    '# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | `docs/a.md` |', '无工作区外副作用',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },

  // ===== D1–D10 新维度输入宇宙 =====
  { name: 'D1-heading-numbered-files', source: 'D', contract: '边界/标题身份', plan: planOf([
    '## 5. Files清单', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  // D3 重导：`## Other` 结束 Files 区后，`src/ignored.js` 声明行不得静默丢弃——
  //   区外声明行 fail-closed（declarations-out-of-files-region=1 → GOVERNED）。
  { name: 'D2-heading-nonfiles-resets', source: 'D', contract: '边界/标题重置/D3 区外声明行', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '',
    '## Other', '', '| Modify | `src/ignored.js` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['declarations-out-of-files-region=1'] } },
  { name: 'D3-declared-whitespace-form', source: 'D', contract: '声明行形态', plan: planOf([
    'RISK_BASIS = 1|否|否|否|否', '', ...standard(['docs/a.md']),
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['risk-basis-explicit-invalid'] } },
  { name: 'D4-table-no-outer-pipes', source: 'D', contract: '封闭语法/首尾管道可选', plan: planOf([
    '## Files', '', '动作 | 文件', '--- | ---', 'Modify | `docs/a.md`', 'Create | `docs/b.md`', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=2|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'D5-multi-path-dialects', source: 'D', contract: '路线B/多路径方言', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md`、`notes/b.txt`、与`src/c.js` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'D6-comment-wrapped-fence', source: 'D', contract: '围栏/HTML 注释', plan: planOf([
    '## Files', '', '<!--', '```', '| Modify | `src/hidden.js` |', '```', '-->',
    '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'D7-empty-side-effect-placeholder', source: 'D', contract: 'I10/占位符', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Test | 不适用 |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved'] } },
  { name: 'D8-topdirs-two-nonbusiness', source: 'D', contract: 'I6', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `alpha/a.md` |', '| Modify | `beta/b.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=2|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'D9-degraded-malformed-table', source: 'D', contract: 'I1/I10', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | 裸散文描述 |', '| ??? | `docs/a.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'D10-output-shape-declared-only-mcp', source: 'D', contract: 'I15/I8', plan: planOf([
    'RISK_BASIS=1|否|否|否|是', '', ...standard(['docs/a.md'], [DECL]),
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] }, declared: '1|否|否|否|是' },
  // 路线 B 迁移：行改写为封闭语法，保留「HTML 注释内 ## 标题不重置 Files 区」面。
  { name: 'D11-html-comment-heading-inside-files', source: 'D', contract: 'I1/I5/HTML 注释', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '', '无工作区外副作用', '## Files',
    '| Modify | `docs/a.md` |',
    '<!--', '## note', '-->', '| Modify | `src/auth.js` |',
  ]), expect: { basis: 'RISK_BASIS=2|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },

  // ===== D12/D13 掩蔽不变量种子对（v2 计划 M1/P2）：同一正确结果、两种输入形态 =====
  // D12 反引号内字面量 `<!--` 不得进入注释态，后续真文件行照常计入（M1+P2+I5）；
  //   路线 B 迁移：散文行置于 Files 区外（区内散文按封闭语法判未解析），行改写为封闭语法。
  // D13 真注释包裹的文件行不计入、注释后真行照常计入（P2 对照组，钉住跨行注释语义）。
  { name: 'D12-backtick-literal-comment', source: 'D', contract: 'M1/P2/I5/I2', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '无工作区外副作用', '反引号示例 `<!--` 在此（语法文档，非注释）', '## Files',
    '| Modify | `docs/a.md` |',
    '| Modify | `src/auth.js` |',
  ]), expect: { basis: 'RISK_BASIS=2|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'D13-real-comment-control', source: 'D', contract: 'M1/P2/对照组', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '无工作区外副作用', '## Files',
    '| Modify | `docs/a.md` |',
    '<!--', '## note', '| Modify | `src/commented.js` |', '-->',
    '| Modify | `src/auth.js` |',
  ]), expect: { basis: 'RISK_BASIS=2|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  // D14 钉 M2 全局单扫描的新增覆盖面：已确认列布局（fileCol）下未检查列的反引号路径
  //   也是未消费路径事实——路线 B 迁移：额外列整行判未解析（3 格 ≠ 2 格）。
  { name: 'D14-unchecked-column-path-confirmed-layout', source: 'D', contract: 'M2/I10/路线B', plan: planOf([
    '## Files', '', '| 动作 | 文件 | 备注 |', '| --- | --- | --- |',
    '| Modify | `docs/a.md` | 见 `src/hidden.js` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  // D15 钉注释内反引号不遮蔽真正的注释结束符（M1/P2）：真注释内 `-->` 即使处于反引号内也结束注释，
  //   但注释结束后残留的注释外孤立反引号按默认拒收判 UNPARSEABLE（正文不可解析），全部声明行不采集。
  //   与 D12（注释外反引号字面量 `<!--` 不开启注释）构成掩蔽方向对偶。
  { name: 'D15-comment-end-inside-backtick', source: 'D', contract: 'M1/P2/对偶/默认拒收', plan: planOf([
    '无工作区外副作用', '<!-- 示例 `-->` 注释在此结束', '## Files',
    '| Modify | `docs/a.md` |',
    '| Modify | `src/auth.js` |',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'body-unparsable'] } },
  // D16 钉注释内独立围栏标记不得开启未闭合围栏（第 7 个面）：真注释内的 ``` 行不构成围栏，
  //   注释结束后的 Files 代码文件行仍须参与风险检查；与「真实围栏内注释示例无效」对照。
  { name: 'D16-comment-fence-then-code', source: 'D', contract: 'M1/围栏×注释', plan: [
    'RISK_BASIS=1|否|否|否|否',
    '无工作区外副作用',
    '## Files',
    '| Modify | `docs/a.md` |',
    '<!--',
    '```',
    '<!-- 此处结束外层展示；以下继续描述具体输入。 -->',
    '',
    '| Modify | `src/auth.js` |',
  ].join('\n'), expect: { basis: 'RISK_BASIS=2|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  // D17b 对照：真实围栏内未闭合 `<!--` 示例不得污染围栏外注释态（第 8 个面）——
  //   围栏内注释起止符惰性，围栏闭合后 src/auth.js 仍须计入 → GOVERNED。
  { name: 'D17b-fence-with-unclosed-comment-example', source: 'D', contract: 'M1/围栏×注释/对偶', plan: [
    'RISK_BASIS=1|否|否|否|否',
    '无工作区外副作用',
    '## Files',
    '| Modify | `docs/a.md` |',
    '```md',
    '<!-- 示例注释未闭合',
    '```',
    '| Modify | `src/auth.js` |',
  ].join('\n'), expect: { basis: 'RISK_BASIS=2|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  { name: 'D17-fence-with-comment-example', source: 'D', contract: 'M1/对照', plan: [
    'RISK_BASIS=1|否|否|否|否',
    '无工作区外副作用',
    '## Files',
    '| Modify | `docs/a.md` |',
    '```md',
    '<!-- 示例注释',
    '| Modify | `src/fenced.js` |',
    '-->',
    '```',
  ].join('\n'), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  // D18 钉反引号串等长闭合判定（CommonMark）：双反引号 `` <!-- `` 是未闭合开启串，
  //   其后的独立 `` `` `` 才闭合；单反引号配对不得把相邻双反引号误判为空 span 而暴露 `<!--`。
  //   路线 B 迁移：示例行置于 Files 区外（区内散文按封闭语法判未解析）。
  { name: 'D18-double-backtick-comment-literal', source: 'D', contract: 'M1/反引号串/等长闭合', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '无工作区外副作用', '示例 ``<!-- ` ``', '## Files',
    '| Modify | `docs/a.md` |',
    '| Modify | `src/auth.js` |',
  ]), expect: { basis: 'RISK_BASIS=2|是|否|否|否', tier: 'GOVERNED', mismatch: true, reasons: [] } },
  // D19 钉内部 `..` 段词法消解（路径规范化单源）：`x/../mcp/a.md` 解析为 `mcp/a.md`，
  //   与 `x/../checks/b.md` 同判业务目录 → crossModule → GOVERNED；未消解时字面 topDirs={x}
  //   漏判跨模块降为 ROUTINE（fail-open 逃逸）。普通规范路径不受影响。
  { name: 'D19-dotdot-crossmodule-escape', source: 'D', contract: '路径规范化/..消解', plan: planOf([
    '无工作区外副作用', '## Files',
    '| Modify | `x/../mcp/a.md` |',
    '| Modify | `x/../checks/b.md` |',
  ]), expect: { basis: 'RISK_BASIS=2|否|否|否|是', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  // D20 钉未配对反引号串默认拒收：孤立反引号在同段落无等长闭合 → UNPARSEABLE，全部声明行不采集
  //   （旧「越串继续」语义已废弃，改默认 fail-closed，不再依赖启发式兜底）。
  { name: 'D20-unpaired-backtick-before-paired-span-comment-literal', source: 'D', contract: 'M1/未配对反引号/默认拒收', plan: planOf([
    '无工作区外副作用', '` 示例 ``<!--`` 结束', '## Files',
    '| Modify | `docs/a.md` |',
    '| Modify | `checks/build-agents.mjs` |',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'body-unparsable'] } },
  // D20b 对照：删除首个单反引号后（无未配对串）同一双反引号 span 内 `<!--` 同样不开注释。
  { name: 'D20b-paired-span-comment-literal-control', source: 'D', contract: 'M1/对照', plan: planOf([
    '无工作区外副作用', ' 示例 ``<!--`` 结束', '## Files',
    '| Modify | `docs/a.md` |',
    '| Modify | `checks/build-agents.mjs` |',
  ]), expect: { basis: 'RISK_BASIS=2|是|是|否|是', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  // D21a/D21b 钉 pushPaths 对不可规范化路径（越根 `../...` / 规范化后为空 `a/..`）不得静默忽略：
  //   路线 B 迁移：Test 散文行按封闭语法判未解析 → GOVERNED。
  { name: 'D21a-test-line-dotdot-root-escape-unparsed', source: 'D', contract: '路径规范化/pushPaths', plan: planOf([
    '无工作区外副作用', '## Files',
    '| Modify | `docs/a.md` |',
    '**Test**：`../mcp/plan-governor.js`',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'D21b-test-line-dotdot-empty-norm-unparsed', source: 'D', contract: '路径规范化/pushPaths', plan: planOf([
    '无工作区外副作用', '## Files',
    '| Modify | `docs/a.md` |',
    '**Test**：`a/..`',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },

  // ===== B1–B16 路线 B 封闭语法边界与 fail-closed 反例矩阵（期望溯源「行为契约」节） =====
  { name: 'B1-leading-trailing-pipe-optional', source: 'B', contract: '封闭语法/首尾管道可选', plan: planOf([
    '## Files', 'Modify | `docs/a.md`', '| Create | `docs/b.md`', 'Test | `notes/c.txt` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=3|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B2-actions-zh-en', source: 'B', contract: '封闭语法/中英文 ACTION', plan: planOf([
    '## Files', '| Modify | `docs/a.md` |', '| 修改 | `docs/b.md` |', '| Create | `notes/c.txt` |', '| 测试 | `notes/d.txt` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=4|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'B3-placeholder-row', source: 'B', contract: '封闭语法/占位行', plan: planOf([
    '## Files', '| 动作 | 文件 |', '| --- | --- |', '| Test | N/A |', '| Modify | `docs/a.md` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B4-declaration-line-in-files', source: 'B', contract: '封闭语法/声明行', plan: planOf([
    '## Files', '| Modify | `docs/a.md` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B5-header-separator-en', source: 'B', contract: '封闭语法/表头分隔行', plan: planOf([
    '## Files', '| Action | File |', '| --- | --- |', '| Modify | `docs/a.md` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B6-unpaired-backtick-row', source: 'B', contract: '封闭语法/未配对反引号/默认拒收', plan: planOf([
    '## Files', '| Modify | `docs/a.md |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'body-unparsable'] } },
  { name: 'B7-fence-comment-wrapped', source: 'B', contract: '封闭语法/围栏注释包裹', plan: planOf([
    '## Files', '| Modify | `docs/a.md` |', '```', '| Modify | `src/hidden.js` |', '```',
    '<!--', '| Modify | `src/hidden2.js` |', '-->', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B8-root-dotdot-escape', source: 'B', contract: '封闭语法/越根..', plan: planOf([
    '## Files', '| Modify | `../escape.md` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'B9-span-pipe-unescaped', source: 'B', contract: '封闭语法/SPAN 内未转义管道', plan: planOf([
    '## Files', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a|b.md` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  // 迁移分叉：等长闭合（CommonMark）取代朴素邻接配对——`` `a``b` `` 为单一 SPAN（内容 a``b），
  //   旧实现按邻接配对得 2 文件（a、b）；新实现 1 文件（非文档扩展名 ⇒ codeOrConfig=是）。
  { name: 'B10-odd-even-backtick-merge', source: 'B', contract: '封闭语法/等长闭合', plan: planOf([
    '## Files', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `a``b` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|否|否|否', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  { name: 'B11-comment-wrapped-declaration-row', source: 'B', contract: '封闭语法/注释包裹声明行', plan: planOf([
    '## Files', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |',
    '<!--', '| Modify | `src/commented.js` |', '-->', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B12-crlf-equivalence', source: 'B', contract: '封闭语法/CRLF 等价', plan: [
    '# 计划', '', 'RISK_BASIS=3|否|否|否|否', '', '## Files', '',
    '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |', '| Modify | `docs/b.md` |', '| Create | `notes/c.txt` |', '', DECL, '',
  ].join('\r\n'), expect: { basis: 'RISK_BASIS=3|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  { name: 'B13-extra-column-unparsed', source: 'B', contract: '封闭语法/额外列拒收', plan: planOf([
    '## Files', '| Modify | `docs/a.md` | 备注 |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'B14-prose-in-files-unparsed', source: 'B', contract: '封闭语法/散文拒收', plan: planOf([
    '## Files', '| Modify | `docs/a.md` |', '散文提及 src/b.md', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'B15-escaped-pipe-closed-cell', source: 'B', contract: '封闭语法/转义管道拒收', plan: planOf([
    '## Files', '| Modify | `docs/a.md`\\|`docs/b.md` |', '无副作用', '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed'] } },
  { name: 'B16-partial-unparsed-conservative-basis', source: 'B', contract: '封闭语法/异常分支保守 basis', plan: planOf([
    '## Files', '| Modify | `docs/a.md` |', '| Create | `src/b.js` |', '| Modify | 裸路径 |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=2|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  // 表头行合法集＝封闭表头词集（动作/文件/路径/Action/File/Path）；裸 ACTION 词行不在 6 类合法行内，
  //   不得被静默接受为结构行——须判未消费路径事实（fail-closed 升档）。
  { name: 'B17-bare-action-word-row-unparsed', source: 'B', contract: '封闭语法/表头闭集/裸动作词行', plan: planOf([
    '## Files', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/a.md` |', 'Modify', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'B18-action-label-header-row-unparsed', source: 'B', contract: '封闭语法/表头闭集/全动作词表头行', plan: planOf([
    '## Files', '| Modify | Create | Test |', '| --- | --- |', '| Modify | `docs/a.md` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  // 解析异常分支按位比对：声明在场且与保守推导矛盾（文件数或档位不同）⇒ 标 mismatch（档位恒 GOVERNED）。
  { name: 'B19-anomaly-branch-declared-conflict-mismatch', source: 'B', contract: '异常分支/声明冲突标记', plan: planOf([
    'RISK_BASIS=2|否|否|否|否', '## Files', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |', '| Modify | 裸散文 |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: true, reasons: ['files-action-cell-unparsed'] } },
  // 路径规范化单源（C）：内部 `.` 与空段须全程消解，等价路径得同一档位（与规范路径逐字段全等）。
  //   与 B19 相邻但属独立维度：此处是合法封闭声明的路径语义等价，非异常分支。
  { name: 'B20-dot-segment-equivalence', source: 'B', contract: '路径规范化/等价路径', plan: planOf([
    '## Files', '| Modify | `mcp/./plan-governor.js` |', '| Modify | `checks//risk-tier-core.cjs` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=2|是|是|否|是', tier: 'GOVERNED', mismatch: false, reasons: [] } },
  // 疑似 Files 标题失活：含 Files 字样但不合闭集的 `## ` 标题→未解析→GOVERNED，
  //   即使其下含合法代码声明也不得静默 no-files 降档绕过（与 plan-files unparsedActionRows 对齐）。
  // D3 重导：`## Files2` 未开启 Files 区，其下声明行同时记区外声明理由（declarations-out-of-files-region=1）。
  { name: 'B21-files-like-heading-unparsed', source: 'B', contract: 'Files 标题闭集/fail-closed/D3 区外声明行', plan: planOf([
    '## Files2', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `checks/a.mjs` |', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'declarations-out-of-files-region=1'] } },
  // A1/A2（R1 形状）：跨行代码跨度内的 `<!--` 是跨度字面量、不得开注释隐藏后续 Files 声明；
  //   默认 fail-closed：跨度内声明全部可见（执法位不丢失），无等长闭合则正文不可解析拒收。
  { name: 'A1-cross-line-span-comment-literal', source: 'A', contract: 'A1/A2/R1', plan: planOf([
    'RISK_BASIS=3|是|是|是|是', '', '## Files', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/readme.md` |',
    '`` 跨度起始（本行无等长闭合）',
    '说明 <!-- 位于跨行跨度内（字面量，不开注释）',
    '`` 跨度闭合',
    '| Modify | `checks/plan-governor.js` |', '| Modify | `mcp/plan-governor.js` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=3|是|是|是|是', tier: 'GOVERNED', mismatch: false, reasons: ['files-action-cell-unparsed'] } },
  { name: 'A2-unclosed-cross-line-span-unparsable', source: 'A', contract: 'A1/A2/退化', plan: planOf([
    'RISK_BASIS=1|否|否|否|否', '', '## Files', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/a.md` |',
    '`` 跨度起始（本段落无等长闭合）',
    '说明 <!-- 未闭合跨度',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: true, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'body-unparsable'] } },

  // ===== D3 区外声明行 fail-closed（Wave D，期望溯源计划 D3 契约，非抄录旧实现） =====
  // T19：围栏块内声明行——掩蔽语义保留（惰性），不计入、不顶 GOVERNED；由 parseFilesTables
  //   disposition skipped/fence 留痕（silent-disposition-selftest 钉死）。
  { name: 'T19-fence-inside-closed-inert', source: 'D', contract: 'D3/围栏退化惰性', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '',
    '```md', '| Modify | `checks/plan-files.mjs` |', '```', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  // T20：注释内声明行——同 T19，掩蔽语义保留（disposition skipped/comment 留痕）。
  { name: 'T20-comment-inside-closed-inert', source: 'D', contract: 'D3/HTML 注释惰性', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '',
    '<!--', '| Modify | `checks/plan-files.mjs` |', '-->', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|否|否|否|否', tier: 'ROUTINE', mismatch: false, reasons: [] } },
  // T22：`## ` 标题结束 Files 区后出现声明行——区外声明行 fail-closed（执法位不得静默丢弃）。
  { name: 'T22-after-region-declaration-fail-closed', source: 'D', contract: 'D3/区外声明行', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '',
    '## Steps', '', '| Modify | `checks/plan-files.mjs` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['declarations-out-of-files-region=1'] } },
  // T23：围栏块后 `## ` 标题结束 Files 区，声明行在其后——同 T22。
  { name: 'T23-fence-then-heading-fail-closed', source: 'D', contract: 'D3/区外声明行', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '',
    '```md', '| Modify | `docs/guide.md` |', '```', '', '## Steps', '',
    '| Modify | `checks/plan-files.mjs` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['declarations-out-of-files-region=1'] } },
  // 附加：区前声明行（首个 Files 区之前）——同级 fail-closed。
  { name: 'D-extra-preamble-declaration-fail-closed', source: 'D', contract: 'D3/区前声明行', plan: planOf([
    '| Modify | `checks/plan-files.mjs` |', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
    '| Modify | `docs/guide.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=1|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['declarations-out-of-files-region=1'] } },
  // 附加：两 Files 区之间的声明行——同级 fail-closed（已采纳 2 文件走保守 basis）。
  { name: 'D-extra-second-region-declaration-fail-closed', source: 'D', contract: 'D3/区外声明行', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '',
    '## Steps', '', '| Modify | `checks/plan-files.mjs` |', '', '## Files', '',
    '| 动作 | 文件 |', '| --- | --- |', '| Create | `docs/other.md` |', '', DECL, '',
  ]), expect: { basis: 'RISK_BASIS=2|是|是|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['declarations-out-of-files-region=1'] } },
  // 附加：未闭合围栏吞没文末——全部声明拒收（unparsed/unclosed-fence），档位 fail-closed。
  //   未闭合掩蔽区不是已闭合示例：围栏前已采纳的 docs/guide.md 同样不得保留。
  { name: 'D-extra-unclosed-fence-masked', source: 'D', contract: 'D3/未闭合围栏拒收', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '', DECL, '',
    '```md', '| Modify | `checks/plan-files.mjs` |', '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'unclosed-fence=1'] } },
  // 附加：未闭合注释吞没文末——全部声明拒收（body-unparsable 唯一入口），档位 fail-closed。
  { name: 'D-extra-unclosed-comment-masked', source: 'D', contract: 'D3/未闭合注释拒收', plan: planOf([
    '## Files', '', '| 动作 | 文件 |', '| --- | --- |', '| Modify | `docs/guide.md` |', '', DECL, '',
    '<!--', '| Modify | `checks/plan-files.mjs` |', '',
  ]), expect: { basis: 'RISK_BASIS=0|是|否|是|否', tier: 'GOVERNED', mismatch: false, reasons: ['no-files-resolved', 'files-action-cell-unparsed', 'body-unparsable'] } },
];

// 性能夹具（契约 I13）：输入由套件按阈值现场构造，避免 corpus 常量携带 20k/30k 行导致模块加载噪声。
//   unclosedSpanLines：同一段落内 N 行各以 `x` 前缀携带互异长度的未闭合反引号开串
//   （行首反引号会被围栏判定吞掉，必须带前缀才走跨行闭合查找）——逐开串重扫后缀
//   为 O(N³) 字符扫描（N=2000 修复前实测 derive 51s）；段落索引预计算后应为线性。
export const PERF_FIXTURES = [
  { name: 'I13-many-blank-lines', contract: 'I13', blankLines: 20000, longPipeLen: 0, budgetMs: 2000, expectTier: 'GOVERNED' },
  { name: 'I13-blank-times-long-pipe-row', contract: 'I13', blankLines: 30000, longPipeLen: 30000, budgetMs: 2000, expectTier: 'GOVERNED' },
  { name: 'I13-unclosed-span-lines', contract: 'I13', unclosedSpanLines: 2000, budgetMs: 300, expectTier: 'GOVERNED' },
];
