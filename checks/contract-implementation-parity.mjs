// checks/contract-implementation-parity.mjs — 契约↔实现对账闸（C1）。
// 单一输入＝spec/anchor-library/report-value-semantics.md 围栏外独立整行机读键值条款
//   （B3：可判定条款键值化，散文保留但不作第二处判定源）；逐条比对实现点（代码文本锚、
//   manifest 键、SKILL 固定格式），不一致即判红并列出条款号与两侧 路径:行号。
// 退化语义：条款无法解析 → 判红（fail-closed，不得跳过）；块内未知机读键 → 判红。
//   纯散文说明置于 PARITY_CONTRACT 块之外，不参与对账。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');

const require = createRequire(import.meta.url);
const createRiskCore = require('./risk-tier-core.cjs');
const RISK_CORE = createRiskCore({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } });

// 机读条款行：围栏外、HTML 注释掩蔽后独立整行 `PARITY[<clause>]=<值>`。
const CLAUSE_RE = /^PARITY\[([A-Z0-9_]+)\]=(\S+)\s*$/;
const CLAUSE_BLOCK_BEGIN = 'PARITY_CONTRACT_BEGIN';
const CLAUSE_BLOCK_END = 'PARITY_CONTRACT_END';

// 读取文件并按 core 单源可见文本视图掩蔽围栏/注释（返回原行与可见行并列）。
function readVisible(rel, root = ROOT) {
  const abs = path.join(root, rel);
  const text = fs.readFileSync(abs, 'utf8');
  const lines = text.split(/\r?\n/);
  const view = RISK_CORE.riskVisibleText(text).split(/\r?\n/);
  return { rel, text, lines, view };
}
function lineOf(doc, needle) {
  const idx = doc.lines.findIndex((l) => l.includes(needle));
  return idx >= 0 ? `${doc.rel}:${idx + 1}` : `${doc.rel}:?`;
}

// 条款清单（解析自契约块，不硬编码判定值；键→实现核验函数签名 (ctx) => { ok, evidence }）。
// 解析器只认契约块内 PARITY[...] 键；未知键 / 块缺失 / 重复键一律 fail-closed 判红。
function parseClauses(contractDoc) {
  const clauses = new Map();
  let inBlock = false;
  let blockSeen = false;
  const errors = [];
  for (let i = 0; i < contractDoc.view.length; i += 1) {
    const line = contractDoc.view[i].trim();
    if (line === CLAUSE_BLOCK_BEGIN) { if (inBlock) errors.push('duplicate PARITY_CONTRACT_BEGIN'); inBlock = true; blockSeen = true; continue; }
    if (line === CLAUSE_BLOCK_END) { if (!inBlock) errors.push('PARITY_CONTRACT_END without BEGIN'); inBlock = false; continue; }
    if (!inBlock) continue;
    const m = CLAUSE_RE.exec(line);
    if (!m) { errors.push('unparsable clause line ' + contractDoc.rel + ':' + (i + 1)); continue; }
    if (clauses.has(m[1])) errors.push('duplicate clause ' + m[1]);
    clauses.set(m[1], { value: m[2], at: `${contractDoc.rel}:${i + 1}` });
  }
  if (!blockSeen) errors.push('PARITY_CONTRACT_BEGIN block missing');
  if (inBlock) errors.push('PARITY_CONTRACT_END block missing');
  return { clauses, errors };
}

// 实现核验：每条返回 { ok, implAt, detail }。值取自契约，实现侧独立探测，二者对账。
const CHECKS = {
  // 链基漂移触发域：resetCount>0 && files.length>1
  CHAIN_BASE_DRIFT: (ctx) => {
    const mcp = ctx.mcp;
    const ok = ctx.clauseValue === 'reset-count-gt0-and-files-gt1'
      && /if \(resetCount > 0 && files\.length > 1\)/.test(mcp.text)
      && !/hasReset && hasPlain/.test(mcp.text);
    return { ok, implAt: lineOf(mcp, 'resetCount > 0 && files.length > 1'), detail: 'chain-base-drift 触发域' };
  },
  // 文档台账识别条件与固定输出格式同源（正交版：`## 一、分诊总览` ＋ `- 真伪分布（Validity）：`；
  //   旧版 `- 分流结果：` 仅作只读历史兼容，不得成为现行格式）
  TRIAGE_LEDGER_SINGLE_SOURCE: (ctx) => {
    const skill = ctx.skill;
    const i = skill.text.indexOf('## 2. 固定输出格式');
    const beforeFormat = i >= 0 ? skill.text.slice(0, i) : '';
    const afterFormat = i >= 0 ? skill.text.slice(i) : '';
    const hasFormat = afterFormat.includes('## 一、分诊总览') && afterFormat.includes('- 真伪分布（Validity）：');
    const ruleMentionsFormat = beforeFormat.includes('- 真伪分布（Validity）：') || beforeFormat.includes('## 一、分诊总览');
    const hasSixStateTable = skill.text.includes('六态计数表');
    return { ok: ctx.clauseValue === 'dash-zhenwei-fenbu-line' && hasFormat && !hasSixStateTable && ruleMentionsFormat, implAt: lineOf(skill, '- 真伪分布（Validity）：'), detail: '分诊台账识别条件与固定格式同源（正交版）' };
  },
  // execution profile 条目不得携带 plan-writer 会话章程
  EXECUTION_PROFILE_NO_PLAN_WRITER_CHARTER: (ctx) => {
    const manifest = ctx.manifest;
    const entry = manifest.parsed.files.find((f) => f.runtimeProfile === 'execution');
    const forbidden = ['终稿复审闭环后', '随即停止', '不得就地执行', '会话内不切人格'];
    const slotText = Object.values(entry ? entry.slots : {}).join('\n');
    const hit = forbidden.find((t) => slotText.includes(t));
    return { ok: ctx.clauseValue === 'forbidden-plan-writer-charter-absent' && !hit, implAt: lineOf(manifest, '"runtimeProfile": "execution"'), detail: hit ? 'execution 槽位混入 plan-writer 章程: ' + hit : 'execution 槽位不含 plan-writer 章程' };
  },
  // 零发现 GO 禁令（②）
  ZERO_FINDING_GO: (ctx) => {
    const mcp = ctx.mcp;
    const ok = ctx.clauseValue === 'attacks0-x-go-forbidden' && /ATTACKS=0 与 VERDICT: GO 并存/.test(mcp.text) && /ZERO_FINDING_ESCALATED/.test(mcp.text);
    return { ok, implAt: lineOf(mcp, 'ATTACKS=0 与 VERDICT: GO 并存'), detail: '零发现 GO 禁令' };
  },
  // partial×GO 禁令（①三闸）
  PARTIAL_GO: (ctx) => {
    const mcp = ctx.mcp;
    const ok = ctx.clauseValue === 'partial-x-go-forbidden' && /partial 严禁出具 GO/.test(mcp.text);
    return { ok, implAt: lineOf(mcp, 'partial 严禁出具 GO'), detail: 'partial×GO 禁令' };
  },
  // PEN 逐项引用闸（⑤）
  PEN_CITATION: (ctx) => {
    const mcp = ctx.mcp;
    const ok = ctx.clauseValue === 'e-cites-registered-breach-seq' && /pen-citations-insufficient/.test(mcp.text) && /pen-citation-unregistered/.test(mcp.text);
    return { ok, implAt: lineOf(mcp, 'pen-citations-insufficient'), detail: 'PEN 逐项引用闸' };
  },
  // 值域闭集（②）：VERDICT 三值
  VERDICT_DOMAIN: (ctx) => {
    const mcp = ctx.mcp;
    const ok = ctx.clauseValue === 'go-no-go-escalate' && /v === 'GO' \|\| v === 'NO-GO' \|\| v === 'ESCALATE_TO_HUMAN'/.test(mcp.text);
    return { ok, implAt: lineOf(mcp, "VERDICT: { prefix: 'VERDICT:'"), detail: 'VERDICT 值域闭集' };
  },
  // 未闭合掩蔽拒收：三信号单源于唯一解析器的 errors 闭集（riskUnclosedMask /
  //   riskParseIssues 均委托 MD_PARSE.parseMarkdown），plan-files 与 derive 双消费
  //   同一错误集（围栏理由 unclosed-fence=1、未闭合注释并入 body-unparsable 拒收）；
  //   判定逻辑只此一处，不得各自重建。
  UNCLOSED_MASK: (ctx) => {
    const core = ctx.core;
    const planFiles = ctx.planFiles;
    const countMask = (core.text.match(/function riskUnclosedMask\(/g) || []).length;
    const countIssues = (core.text.match(/function riskParseIssues\(/g) || []).length;
    const maskBody = core.text.slice(core.text.indexOf('function riskUnclosedMask'), core.text.indexOf('function riskBodyUnparsable'));
    const issuesBody = core.text.slice(core.text.indexOf('function riskParseIssues'), core.text.indexOf('function riskFencePairs'));
    const ok = ctx.clauseValue === 'lex-tail-unclosed-fence-and-comment-reject-all-declarations'
      && countMask === 1
      && countIssues === 1
      && /MD_PARSE\.parseMarkdown/.test(maskBody) && /unclosed-fence/.test(maskBody) && /unclosed-comment/.test(maskBody)
      && /MD_PARSE\.parseMarkdown/.test(issuesBody) && /unclosed-span/.test(issuesBody)
      && /unclosed-fence/.test(planFiles.text)
      && /unclosed-fence=1/.test(core.text);
    return {
      ok,
      implAt: lineOf(core, 'function riskUnclosedMask') + ' + ' + lineOf(core, 'unclosed-fence=1'),
      detail: countMask !== 1 ? 'riskUnclosedMask 定义数≠1: ' + countMask
        : countIssues !== 1 ? 'riskParseIssues 定义数≠1: ' + countIssues
          : '未闭合掩蔽 IR 错误单源经 riskParseIssues 组合＋双消费全拒收在场',
    };
  },
  // 静默漏判消灭（D6）：IR 声明行形态单源（irIsDeclarationRowShape）+ 区外声明行 fail-closed 留痕。
  SILENT_DISPOSITION: (ctx) => {
    const core = ctx.core;
    const planFiles = ctx.planFiles;
    const countShape = (core.text.match(/function irIsDeclarationRowShape/g) || []).length;
    const ok = ctx.clauseValue === 'declaration-shape-single-source-out-of-region-recorded'
      && countShape === 1
      && /RISK_CORE\.irIsDeclarationRowShape/.test(planFiles.text)
      && /declarations-out-of-files-region=/.test(core.text);
    return {
      ok,
      implAt: lineOf(core, 'function irIsDeclarationRowShape') + ' + ' + lineOf(core, 'declarations-out-of-files-region='),
      detail: countShape !== 1 ? 'irIsDeclarationRowShape 定义数≠1: ' + countShape : 'IR 声明行形态单源＋区外声明理由在场',
    };
  },
};

export function checkContractImplementationParity(root = ROOT) {
  const contractDoc = readVisible('spec/anchor-library/report-value-semantics.md', root);
  const { clauses, errors } = parseClauses(contractDoc);
  const docs = new Map();
  const getDoc = (rel) => {
    if (!docs.has(rel)) docs.set(rel, readVisible(rel, root));
    return docs.get(rel);
  };
  const ctx = {
    mcp: getDoc('mcp/plan-governor.js'),
    skill: getDoc('skills/review-triage-archaeology/SKILL.md'),
    core: getDoc('checks/risk-tier-core.cjs'),
    planFiles: getDoc('checks/plan-files.mjs'),
    manifest: {
      ...getDoc('spec/platform/openchamber/manifest.json'),
      parsed: JSON.parse(getDoc('spec/platform/openchamber/manifest.json').text),
    },
    clauseValue: '',
  };
  const violations = [];
  const checked = [];
  for (const [id, clause] of clauses) {
    const fn = CHECKS[id];
    // 未知机读键＝无实现核验函数的契约声明：fail-closed 判红，不得归入散文跳过
    //   （散文说明置于 PARITY_CONTRACT 块之外；块内只认有核验函数的机读键）。
    if (!fn) {
      violations.push({ id, clauseAt: clause.at, implAt: '', detail: '未知机读键，无实现核验函数——对账未覆盖，fail-closed 判红' });
      continue;
    }
    ctx.clauseValue = clause.value;
    const r = fn(ctx, clause.value);
    checked.push({ id, ok: r.ok, clauseAt: clause.at, implAt: r.implAt, detail: r.detail });
    if (!r.ok) violations.push({ id, clauseAt: clause.at, implAt: r.implAt, detail: r.detail });
  }
  for (const e of errors) violations.push({ id: 'PARSE', clauseAt: e, implAt: '', detail: '条款解析失败（fail-closed）' });
  // 键集完整性：有核验函数而契约块缺失的键同样 fail-closed——只查在场键会让
  //   删行静默少查（与未知键判红同级）。
  for (const id of Object.keys(CHECKS)) {
    if (!clauses.has(id)) violations.push({ id, clauseAt: '', implAt: '', detail: '契约块缺失机读键 ' + id + '——对账未覆盖，fail-closed 判红' });
  }
  return { violations, checked, clauseCount: clauses.size };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const r = checkContractImplementationParity();
  for (const c of r.checked) console.log((c.ok ? 'OK   ' : 'FAIL ') + c.id + ' ' + c.clauseAt + ' <-> ' + c.implAt + ' :: ' + c.detail);
  for (const v of r.violations) console.log('FAIL ' + v.id + ' ' + v.clauseAt + ' <-> ' + v.implAt + ' :: ' + v.detail);
  console.log(r.violations.length === 0 ? 'CONTRACT-IMPLEMENTATION-PARITY ALL OK' : 'CONTRACT-IMPLEMENTATION-PARITY FAILURES=' + r.violations.length);
  process.exit(r.violations.length === 0 ? 0 : 1);
}
