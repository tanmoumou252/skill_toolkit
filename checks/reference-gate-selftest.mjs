import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkReferenceExistence, REFERENCE_GATE_IDS } from './reference-gate.mjs';

// 合成夹具驱动的红绿证明：
//   扫描集围栏外引用逐条 existsSync 核验，缺失判红；围栏内/登记豁免/外部 URL 豁免；
//   npm 脚本二跳解析 scripts 值中的文件引用。
let fail = 0;
function check(name, fn) {
  try { fn(); console.log('OK   ' + name); }
  catch (error) { fail++; console.log('FAIL ' + name + ' :: ' + String(error && error.message || error)); }
}
function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'reference-gate-selftest-'));
}
function rm(root) { fs.rmSync(root, { recursive: true, force: true }); }

check('reference-gate-ids-registered', () => {
  assert.deepEqual(REFERENCE_GATE_IDS, ['reference-target-missing', 'reference-gate-load-fault']);
});

check('reference-gate-dead-ref-red', () => {
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'README.md'), '运行 `node checks/nonexistent-gate.mjs` 完成校验。\n', 'utf8');
    const r = checkReferenceExistence(root);
    const v = r.violations.find((x) => x.path === 'README.md');
    assert.ok(v, 'dead reference must produce a violation: ' + JSON.stringify(r.violations));
    assert.equal(v.id, 'reference-target-missing');
    assert.ok(v.msg.includes('checks/nonexistent-gate.mjs'), 'msg must carry the reference verbatim: ' + v.msg);
  } finally { rm(root); }
});

check('reference-gate-live-ref-green', () => {
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'checks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'checks', 'real-gate.mjs'), 'export {};\n', 'utf8');
    fs.writeFileSync(path.join(root, 'README.md'), '运行 `node checks/real-gate.mjs` 完成校验。\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.equal(r.violations.length, 0, 'live reference must not violate: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

check('reference-gate-fenced-exempt', () => {
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'README.md'),
      '历史命令示例：\n\n```bash\nnode checks/nonexistent-gate.mjs\n```\n\n正文结束。\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.equal(r.violations.length, 0, 'fenced reference (history narrative) must be exempt: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

check('reference-gate-unclosed-fence-conservative', () => {
  const root = tmpRoot();
  try {
    // 未闭合围栏＝其后全部视为围栏内（保守少报，不误红）。
    fs.writeFileSync(path.join(root, 'README.md'),
      '正文前段。\n\n```bash\nnode checks/nonexistent-gate.mjs\n后续没有闭合围栏\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.equal(r.violations.length, 0, 'unclosed fence must treat the remainder as fenced: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

// 回归（CommonMark 闭合三条件，与 invariants.mjs scanFences 同规则）：四反引号围栏内嵌三反引号
//   示例（含死引用）＝仍属围栏内容，不得提前剥出判红；正确闭合后其后的围栏外死引用仍判红
//   （状态机未卡死、未双重计数）。修前实现遇任意围栏前缀即翻转，嵌套示例被剥出 → 两处误红。
check('reference-gate-nested-fence-stays-fenced', () => {
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'README.md'),
      '````\n示例：\n```bash\nnode checks/nonexistent-gate.mjs\n```\n````\n\n正文引用 `node checks/nonexistent-gate.mjs`。\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.equal(r.violations.length, 1,
      'exactly the post-close fence-out reference must violate (nested example stays fenced): ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

check('reference-gate-indented-non-fence-scanned', () => {
  // D3：4 空格缩进「围栏」按 CommonMark（≤3 空格）不是围栏——其内引用必须被扫描判红。
  // 修复前 stripFenced 自写正则 ^\s* 把它当围栏 → 豁免 = 红；修复后委托规范围栏规则（方向=过严）。
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'README.md'),
      'intro\n\n    ```bash\n    node checks/nonexistent-gate.mjs\n    ```\n\nend\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.ok(r.violations.some((x) => x.msg.includes('checks/nonexistent-gate.mjs')),
      'indented non-fence content must be scanned: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

check('reference-gate-registered-exemption-exempt', () => {
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'README.md'), '退役脚本 checks/retired-legacy.mjs 已于历史版本移除（叙述）。\n', 'utf8');
    const r = checkReferenceExistence(root, {
      exemptions: [{ path: 'README.md', needle: 'retired-legacy.mjs', reason: '历史叙述' }],
    });
    assert.equal(r.violations.length, 0, 'registered exemption must be honored: ' + JSON.stringify(r.violations));
    // 未登记时同引用判红（豁免不是旁路、登记才豁免）。
    const r2 = checkReferenceExistence(root);
    assert.ok(r2.violations.some((x) => x.id === 'reference-target-missing'), 'unregistered dead ref must still violate: ' + JSON.stringify(r2.violations));
  } finally { rm(root); }
});

check('reference-gate-npm-script-two-hop-missing-file-red', () => {
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'package.json'),
      JSON.stringify({ name: 'fixture', scripts: { 'build:doc': 'node checks/missing-tool.mjs && node checks/real.mjs' } }, null, 2) + '\n', 'utf8');
    fs.mkdirSync(path.join(root, 'checks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'checks', 'real.mjs'), 'export {};\n', 'utf8');
    const r = checkReferenceExistence(root);
    const v = r.violations.find((x) => x.path === 'package.json');
    assert.ok(v, 'two-hop dead file ref in scripts value must violate: ' + JSON.stringify(r.violations));
    assert.equal(v.id, 'reference-target-missing');
    assert.ok(v.msg.includes('checks/missing-tool.mjs'), 'msg must carry the two-hop reference: ' + v.msg);
    assert.ok(!r.violations.some((x) => x.msg.includes('checks/real.mjs')), 'two-hop live file ref must not violate: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

check('reference-gate-checks-package-script-ref-red', () => {
  // checks/package.json 的 npm scripts 裸文件名入口须按 relFile 所在目录解析。
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'checks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'checks', 'package.json'),
      JSON.stringify({ name: 'fixture-checks', scripts: { 'test:static': 'node selftest.mjs && node missing-tool.mjs' } }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(root, 'checks', 'selftest.mjs'), 'export {};\n', 'utf8');
    const r = checkReferenceExistence(root);
    const v = r.violations.find((x) => x.path === 'checks/package.json' && x.msg.includes('missing-tool.mjs'));
    assert.ok(v, 'checks/package.json 裸文件名缺失入口须判红（相对 checks/ 目录解析）: ' + JSON.stringify(r.violations));
    // 钉住目录解析语义：解析路径必须含 checks 目录层级——实现回归仓库根拼接（path.join(root, ref)）
    //   时解析路径不含 checks 段，本断言必红（回归防护，反证验收口径）。
    assert.ok(v.msg.includes(path.join(root, 'checks', 'missing-tool.mjs')),
      '违规消息的解析路径必须相对 checks/ 目录拼接: ' + v.msg);
    // 存在的裸文件名入口不得误判缺失：违规面不得出现 bare 名 selftest.mjs（限 checks/package.json 扫描清单）。
    assert.ok(!r.violations.some((x) => x.path === 'checks/package.json' && x.msg.includes('selftest.mjs')),
      '存在的裸文件名入口不得误判缺失: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

check('reference-gate-url-not-counted', () => {
  const root = tmpRoot();
  try {
    fs.writeFileSync(path.join(root, 'README.md'), '参考 https://example.com/checks/dead.mjs 与 https://example.com/mcp/plan-governor.js。\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.equal(r.violations.length, 0, 'external URLs must not be counted: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

// 回归（首跑存量裁决）：扩展名贪婪回溯曾把 checks/package.json 截断成 checks/package.js 误红——
//   token 不得在扩展名中段截断（前视断言钉住）；活引用绿、真缺失红两形态并存。
check('reference-gate-extension-not-truncated', () => {
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'checks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'checks', 'package.json'), '{"scripts":{}}\n', 'utf8');
    fs.writeFileSync(path.join(root, 'README.md'),
      '批次见 `checks/package.json`；缺失件见 `checks/config.json`。\n', 'utf8');
    const r = checkReferenceExistence(root);
    assert.ok(!r.violations.some((x) => x.msg.includes('checks/package.js（') || x.msg.includes('checks/package.js（解析')),
      'package.json must not be truncated to package.js: ' + JSON.stringify(r.violations));
    assert.ok(r.violations.some((x) => x.msg.includes('checks/config.json')),
      'genuinely missing json ref must still violate: ' + JSON.stringify(r.violations));
    assert.equal(r.violations.length, 1, 'exactly one real violation remains: ' + JSON.stringify(r.violations));
  } finally { rm(root); }
});

// 项 1 红→绿：npm scripts 中 `node --test` 后的显式文件入口（含裸文件名）须按包目录解析校验。
{
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, 'checks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'checks', 'package.json'),
      JSON.stringify({ name: 'fixture-nt', scripts: {
        'test:missing': 'node --test missing-unit.test.mjs',
        'test:live': 'node --test real-unit.test.mjs',
        'test:nested': 'node --test tests/deep-unit.test.mjs',
      } }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(root, 'checks', 'real-unit.test.mjs'), 'export {};\n', 'utf8');
    fs.mkdirSync(path.join(root, 'checks', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(root, 'checks', 'tests', 'deep-unit.test.mjs'), 'export {};\n', 'utf8');
    const r = checkReferenceExistence(root);
    const v = r.violations.find((x) => x.path === 'checks/package.json' && x.msg.includes('missing-unit.test.mjs'));
    check('reference-gate-node-test-bare-missing-red', () => {
      assert.ok(v && v.id === 'reference-target-missing' && v.msg.includes(path.join(root, 'checks', 'missing-unit.test.mjs')),
        'node --test 缺失裸文件名入口须判红并按 checks/ 解析: ' + JSON.stringify(r.violations));
    });
    check('reference-gate-node-test-bare-live-green', () => {
      assert.ok(!r.violations.some((x) => x.path === 'checks/package.json' && x.msg.includes('real-unit.test.mjs')),
        'node --test 存在的裸文件名入口不得误判缺失: ' + JSON.stringify(r.violations));
    });
    check('reference-gate-node-test-nested-live-green', () => {
      assert.ok(!r.violations.some((x) => x.path === 'checks/package.json' && x.msg.includes('deep-unit.test.mjs')),
        'node --test 存在的带目录入口不得误判缺失: ' + JSON.stringify(r.violations));
    });
  } finally { rm(root); }
}

if (fail > 0) process.exit(1);
console.log('REFERENCE-GATE-SELFTEST ALL OK');
