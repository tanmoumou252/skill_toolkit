// checks/contract-implementation-parity-selftest.mjs — 对账闸自测（接入 test:static）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkContractImplementationParity } from './contract-implementation-parity.mjs';

let failures = 0;
function check(name, fn) { try { fn(); console.log('OK   ' + name); } catch (e) { failures += 1; console.log('FAIL ' + name + ' :: ' + (e && e.message || e)); } }

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CONTRACT = 'spec/anchor-library/report-value-semantics.md';
const MCP = 'mcp/plan-governor.js';
const SKILL = 'skills/review-triage-archaeology/SKILL.md';
const MANIFEST = 'spec/platform/openchamber/manifest.json';
const CORE = 'checks/risk-tier-core.cjs';
const PLAN_FILES = 'checks/plan-files.mjs';

function sandbox(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cip-'));
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf8');
  }
  return dir;
}
function real(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function fixture() {
  return {
    [CONTRACT]: real(CONTRACT),
    [MCP]: real(MCP),
    [SKILL]: real(SKILL),
    [MANIFEST]: real(MANIFEST),
    [CORE]: real(CORE),
    [PLAN_FILES]: real(PLAN_FILES),
  };
}

check('real-workspace-parity-green', () => {
  const r = checkContractImplementationParity(ROOT);
  assert.deepEqual(r.violations, [], JSON.stringify(r.violations));
  assert.ok(r.checked.length >= 8, '至少有 8 条机读条款参与对账');
});

check('B2-red-manifest-execution-profile-charter', () => {
  const f = fixture();
  const m = JSON.parse(f[MANIFEST]);
  m.files.find((x) => x.runtimeProfile === 'execution').slots.platform_constraints += '\n- 终稿复审闭环后随即停止，不得就地执行';
  f[MANIFEST] = JSON.stringify(m, null, 2);
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'EXECUTION_PROFILE_NO_PLAN_WRITER_CHARTER'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('B1-red-skill-six-state-table-second-description', () => {
  const f = fixture();
  f[SKILL] = f[SKILL].split('- 真伪分布（Validity）：').join('- 六态计数表：');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'TRIAGE_LEDGER_SINGLE_SOURCE'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('B1b-red-skill-format-section-missing', () => {
  const f = fixture();
  f[SKILL] = f[SKILL].replace('## 2. 固定输出格式', '## 2. 输出模板');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'TRIAGE_LEDGER_SINGLE_SOURCE'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('R3-red-chain-base-drift-surface-patch', () => {
  const f = fixture();
  f[MCP] = f[MCP].replace('if (resetCount > 0 && files.length > 1)', 'if (hasReset && hasPlain)');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'CHAIN_BASE_DRIFT'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('D6-red-silent-disposition-shape-not-single-source', () => {
  const f = fixture();
  f[CORE] = f[CORE].replace('function irIsDeclarationRowShape(inlines)', 'function irDeclarationShape2(inlines)');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'SILENT_DISPOSITION'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('UNCLOSED_MASK-red-unclosed-mask-not-single-source', () => {
  const f = fixture();
  f[CORE] = f[CORE].replace('function riskUnclosedMask(text)', 'function riskUnclosedMask2(text)');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'UNCLOSED_MASK'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('fail-closed-on-missing-contract-block', () => {
  const f = fixture();
  f[CONTRACT] = f[CONTRACT].replace(/PARITY_CONTRACT_BEGIN[\s\S]*?PARITY_CONTRACT_END/, '');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'PARSE'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('fail-closed-on-unparsable-clause-line', () => {
  const f = fixture();
  f[CONTRACT] = f[CONTRACT].replace('PARITY[PARTIAL_GO]=partial-x-go-forbidden', 'PARITY[PARTIAL_GO]=');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'PARSE'), JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('fail-closed-on-missing-parity-key', () => {
  const f = fixture();
  f[CONTRACT] = f[CONTRACT].replace('PARITY[PARTIAL_GO]=partial-x-go-forbidden\n', '');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'PARTIAL_GO'), '契约块缺失机读键须判红，不得静默少查: ' + JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('fail-closed-on-unknown-parity-key', () => {
  const f = fixture();
  f[CONTRACT] = f[CONTRACT].replace('PARITY_CONTRACT_END', 'PARITY[UNKNOWN_FUTURE_RULE]=some-value\nPARITY_CONTRACT_END');
  const dir = sandbox(f);
  try {
    const r = checkContractImplementationParity(dir);
    assert.ok(r.violations.some((v) => v.id === 'UNKNOWN_FUTURE_RULE'), '未知机读键须记违规，不得归入 proseOnly 跳过: ' + JSON.stringify(r.violations));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 双向对账：契约侧取值漂移同样判红（实现侧文本在场不能掩盖契约值失配）。
for (const [id, value] of [
  ['TRIAGE_LEDGER_SINGLE_SOURCE', 'dash-zhenwei-fenbu-line'],
  ['EXECUTION_PROFILE_NO_PLAN_WRITER_CHARTER', 'forbidden-plan-writer-charter-absent'],
  ['ZERO_FINDING_GO', 'attacks0-x-go-forbidden'],
  ['PARTIAL_GO', 'partial-x-go-forbidden'],
  ['PEN_CITATION', 'e-cites-registered-breach-seq'],
  ['VERDICT_DOMAIN', 'go-no-go-escalate'],
]) {
  check('contract-value-drift-red-' + id, () => {
    const f = fixture();
    f[CONTRACT] = f[CONTRACT].replace('PARITY[' + id + ']=' + value, 'PARITY[' + id + ']=drifted-value');
    const dir = sandbox(f);
    try {
      const r = checkContractImplementationParity(dir);
      assert.ok(r.violations.some((v) => v.id === id), '契约值漂移须判红: ' + JSON.stringify(r.violations));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

console.log(failures === 0 ? 'CONTRACT-IMPLEMENTATION-PARITY SELFTEST ALL OK' : 'CONTRACT-IMPLEMENTATION-PARITY SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
