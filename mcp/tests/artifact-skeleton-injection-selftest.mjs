// mcp/tests/artifact-skeleton-injection-selftest.mjs — 受控写 createOnly 骨架注入/拒绝面与写后咨询回执（子进程驱动真 MCP server）。
// 期望值由契约推导：产物类型路由（spec/governance-schema.json artifactNames）、未填占位符恒保守档、
// 末行独立整行 LANDER 哨兵（spec/anchor-library/resumable-path-protocol.md）、条件行不预填。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..', 'plan-governor.js');
const KEY = 'a'.repeat(32);
const CALL_TIMEOUT_MS = 10000;

let failed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total += 1;
  if (!ok) failed += 1;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (ok ? '' : ' :: ' + detail));
}

const mkWs = () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'skel-ws-'));
  fs.mkdirSync(path.join(ws, '.kilo', 'plans'), { recursive: true });
  return ws;
};
const readWs = (ws, rel) => {
  try { return fs.readFileSync(path.join(ws, ...rel.split('/')), 'utf8'); } catch { return null; }
};
const existsWs = (ws, rel) => fs.existsSync(path.join(ws, ...rel.split('/')));
const textOf = (res) => (res && Array.isArray(res.content) && res.content[0] && typeof res.content[0].text === 'string')
  ? res.content[0].text : '';
const trailingSentinelId = (text) => {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() === '') continue;
    const m = /^<!--\s*LANDER:CONTINUE:(\S+)\s*-->$/.exec(lines[i].trim());
    return m ? m[1] : null;
  }
  return null;
};

function startSession({ role, workdir, envExtra = {} }) {
  return new Promise((resolve, reject) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skel-mcp-'));
    const home = path.join(root, 'home');
    fs.mkdirSync(path.join(home, '.config', 'kilo'), { recursive: true });
    fs.writeFileSync(path.join(home, '.config', 'kilo', 'policy-key'), KEY);
    const hostEnv = {};
    for (const k of Object.keys(process.env)) if (!k.startsWith('MCP_')) hostEnv[k] = process.env[k];
    const env = { ...hostEnv, MCP_ROLE: role, USERPROFILE: home, HOME: home, ...envExtra };
    const child = spawn(process.execPath, [SERVER], { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map();
    let buf = '';
    let stderrBuf = '';
    let closed = false;
    let nextId = 1;
    const failAll = (err) => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(err); } pending.clear(); };
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(p.timer);
          p.resolve(msg);
        }
      }
    });
    child.stderr.on('data', (d) => { stderrBuf += d.toString(); });
    child.on('error', (err) => failAll(err));
    child.on('exit', (code, signal) => { if (!closed) failAll(new Error('governor exited unexpectedly code=' + code + ' signal=' + signal + ' stderr=' + stderrBuf.slice(0, 400))); });
    const request = (obj) => new Promise((res, rej) => {
      const timer = setTimeout(() => { pending.delete(obj.id); rej(new Error('call timeout: ' + (obj.method || ''))); }, CALL_TIMEOUT_MS);
      pending.set(obj.id, { resolve: res, reject: rej, timer });
      child.stdin.write(JSON.stringify(obj) + '\n');
    });
    const close = async () => {
      if (closed) return;
      closed = true;
      try { child.stdin.end(); } catch { /* 已关闭 */ }
      try { child.kill(); } catch { /* 已退出 */ }
      await new Promise((r) => { if (child.exitCode !== null) r(); else { child.once('exit', r); setTimeout(r, 2000); } });
      try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 清理失败不阻断 */ }
    };
    (async () => {
      await request({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {} });
      const tool = async (name, args) => {
        const id = nextId++;
        const msg = await request({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } });
        return msg?.result ?? { __jsonrpcError: msg?.error ?? 'MALFORMED_FRAME' };
      };
      resolve({ tool, close });
    })().catch(async (e) => { await close(); reject(e); });
  });
}

const wsMain = mkWs();
const wsSub = mkWs();
const wsFault = mkWs();
let mainSession = null;
let subSession = null;
let faultSession = null;
try {
  mainSession = await startSession({ role: 'main', workdir: wsMain, envExtra: { MCP_WRITE_MODE: 'all' } });
  subSession = await startSession({ role: 'subagent', workdir: wsSub, envExtra: { MCP_WRITE_MODE: 'all' } });

  const P = (rel) => '.kilo/plans/' + rel;
  // —— 1. createOnly 非空 content 对可路由产物 → 拒绝（isError，指引取骨架再填充，不写盘）——
  {
    const rel = '20261228-demo.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '# 计划：全文正文', createOnly: true });
    const t = textOf(res);
    check('createonly-nonempty-content-rejected',
      res.isError === true && t.includes('该产物类型') && t.includes('空 content') && t.includes('append_scoped_file')
        && existsWs(wsMain, P(rel)) === false,
      JSON.stringify({ res, exists: existsWs(wsMain, P(rel)) }));
  }

  // —— 2. createOnly 空 content 对计划路径 → 注入 plan 骨架（机读行占位符 + Files 两列表头/分隔行 + 末行哨兵）——
  {
    const rel = '20261228-demo.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    const body = readWs(wsMain, P(rel));
    const lines = String(body || '').split('\n');
    const sid = trailingSentinelId(body);
    check('createonly-empty-content-injects-plan-skeleton',
      res.isError !== true && typeof body === 'string'
        && lines.some((l) => l === 'RISK_BASIS=__FILL__|否|否|否|否')
        && lines.includes('## Files')
        && lines.includes('| 动作 | 文件 |')
        && lines.includes('| --- | --- |')
        && typeof sid === 'string' && sid.length > 0 && !/\s/.test(sid)
        && textOf(res).includes(sid),
      JSON.stringify({ res, head: String(body || '').slice(0, 200), sid }));
  }

  // —— 3. 未知根级文件名（非 \d{8} 前缀）→ 路由 null，createOnly+content 原样写入零注入 ——
  {
    const rel = 'commit_msg.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '# commit msg body\n', createOnly: true });
    const body = readWs(wsMain, P(rel));
    check('route-unknown-file-null-no-injection',
      res.isError !== true && body === '# commit msg body\n' && !String(body).includes('RISK_BASIS='),
      JSON.stringify({ res, body }));
  }

  // —— 4. 覆盖写（createOnly 缺省）对计划路径 → 原样写入零注入 ——
  {
    const rel = '20261228-overwrite.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '# 自定义正文\n' });
    const body = readWs(wsMain, P(rel));
    check('overwrite-plan-path-no-injection',
      res.isError !== true && body === '# 自定义正文\n' && !String(body).includes('RISK_BASIS='),
      JSON.stringify({ res, body }));
  }

  // —— 5. 租约先序：createOnly 空 content 对 lease 路径 → [LEASE_TOOL_REQUIRED] 拒绝（骨架路由不抢租约闸）——
  {
    const rel = '20261228-demo.plan-reviewer.lease.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    check('createonly-lease-path-still-lease-gate',
      res.isError === true && textOf(res).includes('[LEASE_TOOL_REQUIRED]') && existsWs(wsMain, P(rel)) === false,
      JSON.stringify({ res, exists: existsWs(wsMain, P(rel)) }));
  }

  // —— 6. 未知空 content：createOnly 空 content 对未知文件名 → 写空文件、无骨架、无新错误面 ——
  {
    const rel = 'issue33-body.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    const body = readWs(wsMain, P(rel));
    check('createonly-unknown-empty-content-unchanged',
      res.isError !== true && body === '',
      JSON.stringify({ res, body }));
  }

  // —— 7. evidence 骨架（主实例 test-evidence/ 面）——
  {
    const rel = 'test-evidence/20261228-demo-test-evidence.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    const body = readWs(wsMain, P(rel));
    const lines = String(body || '').split('\n');
    check('createonly-empty-content-injects-evidence-skeleton',
      res.isError !== true && lines.includes('# 证据日志：__FILL__')
        && lines.includes('STEP_EXECUTION_BEGIN')
        && lines.some((l) => l.startsWith('STEP_ID=__FILL__'))
        && lines.includes('STEP_EXECUTION_END')
        && trailingSentinelId(body) !== null,
      JSON.stringify({ res, head: String(body || '').slice(0, 200) }));
  }

  // —— 8. shadowR1 骨架（子实例 review/ 面）——
  {
    const rel = 'review/20261228-demo-shadow-plan.md';
    const res = await subSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    const body = readWs(wsSub, P(rel));
    const lines = String(body || '').split('\n');
    check('createonly-empty-content-injects-shadowr1-skeleton',
      res.isError !== true
        && lines.includes('VERDICT: __FILL__')
        && lines.includes('ATTACKS=__FILL__')
        && lines.includes('PENETRATIONS=__FILL__')
        && lines.includes('SHADOW_PASS=__FILL__')
        && lines.includes('LEDGER_SCAN=__FILL__')
        && lines.includes('LEDGER_RECEIPT=__FILL__')
        && !lines.some((l) => l.startsWith('REWORK='))
        && trailingSentinelId(body) !== null,
      JSON.stringify({ res, head: String(body || '').slice(0, 200) }));
  }

  // —— 9. prR1 骨架（子实例 pr-review/ 面；条件行 REWORK=/REPLACEMENT_PASS= 不得预填）——
  {
    const rel = 'pr-review/20261228-demo-pr-review.md';
    const res = await subSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    const body = readWs(wsSub, P(rel));
    const lines = String(body || '').split('\n');
    check('createonly-empty-content-injects-prr1-skeleton',
      res.isError !== true
        && lines.includes('VERDICT: __FILL__')
        && lines.includes('TRUTH_PASS=__FILL__')
        && lines.includes('SEMANTIC_PASS=__FILL__')
        && lines.includes('LEDGER_SCAN=__FILL__')
        && lines.includes('LEDGER_RECEIPT=__FILL__')
        && !lines.some((l) => l.startsWith('REWORK='))
        && !lines.some((l) => l.startsWith('REPLACEMENT_PASS='))
        && trailingSentinelId(body) !== null,
      JSON.stringify({ res, head: String(body || '').slice(0, 200) }));
  }
  // —— 10. write 咨询：plan 写入成功回执含 [advisory risk] 与 tier/mismatch/reasons ——
  {
    const skelText = readWs(wsMain, P('20261228-demo.md'));
    const rel = '20261228-advisory.md';
    const res = await mainSession.tool('write_scoped_file', { filename: rel, content: skelText });
    const t = textOf(res);
    check('write-advisory-plan-risk',
      res.isError !== true && t.includes('[advisory risk]') && t.includes('tier=GOVERNED')
        && t.includes('mismatch=') && t.includes('reasons=') && t.includes('risk-basis-explicit-invalid'),
      JSON.stringify({ res: t.slice(0, 400) }));
  }

  // —— 11. write 咨询：报告族（plan-reviewer / pr-reviewer）缺失行对账 ——
  {
    const shadowText = readWs(wsSub, P('review/20261228-demo-shadow-plan.md'));
    const prText = readWs(wsSub, P('pr-review/20261228-demo-pr-review.md'));
    const resShadow = await subSession.tool('write_scoped_file', { filename: 'review/20261228-demo-r2-shadow-plan.md', content: shadowText });
    const resPr = await subSession.tool('write_scoped_file', { filename: 'pr-review/20261228-demo-r2-pr-review.md', content: prText });
    const tShadow = textOf(resShadow);
    const tPr = textOf(resPr);
    check('write-advisory-report-contract',
      resShadow.isError !== true && resPr.isError !== true
        && tShadow.includes('[advisory contract plan-reviewer]') && tShadow.includes('missing=') && tShadow.includes('VERDICT:')
        && tPr.includes('[advisory contract pr-reviewer]') && tPr.includes('missing=') && tPr.includes('SEMANTIC_PASS='),
      JSON.stringify({ rereadShadow: tShadow.slice(0, 300), rereadPr: tPr.slice(0, 300) }));
  }

  // —— 12. 写后咨询：非计划/非报告路径回执不含 [advisory ——
  {
    const res = await mainSession.tool('write_scoped_file', { filename: 'issue33-body.md', content: '# body\n' });
    const t = textOf(res);
    check('write-advisory-absent-non-artifact', res.isError !== true && !t.includes('[advisory'), t.slice(0, 200));
  }

  // —— 13. edit 咨询：受控编辑成功回执含 [advisory risk] ——
  {
    const res = await mainSession.tool('edit_scoped_file', {
      filename: '20261228-demo.md',
      oldString: 'RISK_BASIS=__FILL__|否|否|否|否',
      newString: 'RISK_BASIS=1|否|否|否|否',
    });
    const t = textOf(res);
    check('edit-advisory-plan-risk', res.isError !== true && t.includes('[advisory risk]') && t.includes('tier='),
      JSON.stringify({ res: t.slice(0, 300) }));
  }

  // —— 14. append 咨询：风险咨询并入回执 JSON advisory 字段（追加后全文复判）——
  {
    const res = await mainSession.tool('append_scoped_file', {
      filename: '20261228-demo.md',
      content: '## 追加节\n正文\n',
      expectSentinel: false,
    });
    const t = textOf(res);
    let parsed = null;
    try { parsed = JSON.parse(t); } catch { parsed = null; }
    const tail = readWs(wsMain, P('20261228-demo.md'));
    check('append-advisory-plan-risk',
      res.isError !== true && parsed && parsed.ok === true
        && typeof parsed.advisory === 'string' && parsed.advisory.includes('[advisory risk]')
        && parsed.advisory.includes('tier=GOVERNED')
        && String(tail || '').trimEnd().endsWith('正文'),
      JSON.stringify({ res: t.slice(0, 400), tailEnd: String(tail || '').slice(-80) }));
  }

  // —— 15. advisory-failure-never-blocks-write：咨询分析抛错 → 写盘仍成功 + 回执含 advisory-unavailable ——
  {
    const preloadPath = path.join(wsFault, '.fault-preload.cjs');
    fs.writeFileSync(preloadPath, [
      'const orig = JSON.stringify;',
      'JSON.stringify = function (value, ...rest) {',
      "  if (Array.isArray(value) && value.includes('risk-basis-explicit-invalid')) throw new Error('injected-advisory-fault');",
      '  return orig.call(JSON, value, ...rest);',
      '};',
      '',
    ].join('\n'), 'utf8');
    const nodeOptions = '--require ' + (/\s/.test(preloadPath) ? '"' + preloadPath + '"' : preloadPath);
    faultSession = await startSession({ role: 'main', workdir: wsFault, envExtra: { MCP_WRITE_MODE: 'all', NODE_OPTIONS: nodeOptions } });
    const rel = '20261228-fault.md';
    const res = await faultSession.tool('write_scoped_file', { filename: rel, content: '', createOnly: true });
    const t = textOf(res);
    const body = readWs(wsFault, P(rel));
    check('advisory-failure-never-blocks-write',
      res.isError !== true && t.includes('[advisory-unavailable]') && t.includes('injected-advisory-fault')
        && typeof body === 'string' && body.includes('RISK_BASIS=__FILL__|否|否|否|否')
        && trailingSentinelId(body) !== null,
      JSON.stringify({ res: t.slice(0, 300), head: String(body || '').slice(0, 80) }));
  }
} catch (e) {
  check('selftest-harness-ran', false, String((e && e.stack) || e));
} finally {
  if (mainSession) await mainSession.close();
  if (subSession) await subSession.close();
  if (faultSession) await faultSession.close();
  if (wsFault) { try { fs.rmSync(wsFault, { recursive: true, force: true }); } catch { /* 清理失败不阻断 */ } }
  try { fs.rmSync(wsMain, { recursive: true, force: true }); } catch { /* 清理失败不阻断 */ }
  try { fs.rmSync(wsSub, { recursive: true, force: true }); } catch { /* 清理失败不阻断 */ }
}

console.log('');
console.log('artifact-skeleton-injection-selftest: ' + (total - failed) + '/' + total + ' checks passed');
if (failed > 0) {
  console.error('FAIL artifact-skeleton-injection-selftest: ' + failed + ' check(s) failed');
  process.exit(1);
}
