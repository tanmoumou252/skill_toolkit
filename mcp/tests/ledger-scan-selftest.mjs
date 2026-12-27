import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../ledger-scan-core.cjs');

// 测试卫生单源：注入 gitRunner 时 makeGit 的私有 gitconfig 临时目录由调用方负责回收
//   （scanLedger 仅回收自建 runner）。统一在此登记、套件末尾批量回收（与模板仓回收同处），
//   杜绝逐夹具 finally 遗漏（全仓 12 处注入点均曾泄漏）。
const ownedGitConfigs = [];
function makeGitOwned(dir) {
  const git = core.makeGit(dir);
  ownedGitConfigs.push(git);
  return git;
}

let fail = 0;
function check(name, fn) {
  try { fn(); console.log('OK   ' + name); }
  catch (error) { fail++; console.log('FAIL ' + name + ' :: ' + String(error && error.message || error)); }
}
const truthGitEnv = (() => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = path.join(os.tmpdir(), 'kilo-ledger-selftest-empty-gitconfig');
  return env;
})();
let _tplRepoDir = null;
function getTemplateRepo() {
  if (_tplRepoDir !== null) return _tplRepoDir;
  const tpl = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-scan-tpl-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: tpl, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: tpl, stdio: 'ignore', env: truthGitEnv });
    _tplRepoDir = tpl;
    return tpl;
  } catch (e) {
    try { fs.rmSync(tpl, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 回收半成品模板 */ }
    throw e;
  }
}
function tmpRepo() {
  const tpl = getTemplateRepo();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-scan-selftest-'));
  try {
    fs.cpSync(path.join(tpl, '.git'), path.join(dir, '.git'), { recursive: true });
    return dir;
  } catch (e) {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 回收失败临时仓 */ }
    throw e;
  }
}

check('ledger-scan-status-uses-no-optional-locks', () => {
  const dir = tmpRepo();
  try {
    const before = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
    const git = makeGitOwned(dir);
    git(['status', '--short', '-uall']);
    assert.equal(fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8'), before);
    assert.ok(!fs.existsSync(path.join(dir, 'index.lock')), 'status must disable optional locks');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-cumulative-includes-commit-diff', () => {
  const dir = tmpRepo();
  try {
    const ledgerLine = '本轮说明 取证\n';
    fs.writeFileSync(path.join(dir, 'note.md'), ledgerLine, 'utf8');
    execFileSync('git', ['add', 'note.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'ledger commit'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    // 工作树与索引双双抹去该行（git add）：cumulative 仍须经 BASE..HEAD 提交差异视图检出已提交台账行。
    fs.writeFileSync(path.join(dir, 'note.md'), 'plain\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'worktree.md'), 'plain\n', 'utf8');
    execFileSync('git', ['add', 'note.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const params = core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'fine', baseRef: 'HEAD~1', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(scan.hits.some((h) => h.file === 'note.md' && h.added === true && h.snippet.includes('取证')), 'cumulative fine must cover BASE..HEAD commit diff even when both worktree and index erased it: ' + JSON.stringify(scan.hits));
    // 缺陷1 回归：full 模式的 grep 只覆盖工作树+暂存区——同一夹具下 full+cumulative 也必须经
    //   BASE..HEAD 提交差异视图检出已提交台账行（提交命中已从工作树和暂存区移除）。
    const fullParams = core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'full', baseRef: 'HEAD~1', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const fullScan = core.scanLedger({ workspace: dir, params: fullParams });
    assert.ok(fullScan.hits.some((h) => h.file === 'note.md' && h.snippet.includes('取证')), 'full+cumulative must also scan BASE..HEAD commit diff even when worktree and index erased it: ' + JSON.stringify(fullScan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-cumulative-clean-range-no-hit', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'note.md'), 'plain\n', 'utf8');
    execFileSync('git', ['add', 'note.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'clean commit'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const params = core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'fine', baseRef: 'HEAD~1', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(!scan.hits.some((h) => h.file === 'note.md'), 'clean BASE..HEAD commit diff must yield zero hits: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-probe-and-machine-state-high-rules', () => {
  const dir = tmpRepo();
  try {
    // 过程残留两形态必须高置信命中；器械专名与「本机路径」类合法词必须静默（窄化模式防误伤夹具）。
    fs.writeFileSync(path.join(dir, 'note.md'), '宿主行为以探针 P3 实测为准\n探针组：P1 封死\n本机已经禁用官方代理\n沙箱探针回执正常\n本机路径解析正常\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    const note = scan.hits.filter((h) => h.file === 'note.md');
    assert.ok(note.some((h) => h.matched_rule === 'probe-ref' && h.confidence === 'high'), 'probe residue must be high: ' + JSON.stringify(note));
    assert.ok(note.some((h) => h.matched_rule === 'local-machine-ref' && h.confidence === 'high'), 'machine-state residue must be high: ' + JSON.stringify(note));
    assert.ok(!note.some((h) => h.snippet.includes('沙箱探针回执')), 'harness term must stay silent: ' + JSON.stringify(note));
    assert.ok(!note.some((h) => h.snippet.includes('本机路径')), 'plain phrase must stay silent: ' + JSON.stringify(note));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-git-grep-nul-handles-colon-path', () => {
  const dir = tmpRepo();
  try {
    const realGit = makeGitOwned(dir);
    const syntheticGrep = 'a:b.md\u00001\u0000本轮说明 取证\n';
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'grep') return { stdout: syntheticGrep, status: 0 };
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params, gitRunner });
    assert.ok(scan.hits.some((h) => h.file === 'a:b.md' && h.line === 1 && h.snippet.includes('取证')), 'colon path must not shift file/line parsing: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 1349：full 模式两处 git grep 必携 --text（含 NUL 的二进制行也输出文本记录；diff 路径已有 --text 先例）。
check('ledger-scan-full-grep-carry-text-flag', () => {
  const dir = tmpRepo();
  try {
    const realGit = makeGitOwned(dir);
    const grepArgvs = [];
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'grep') { grepArgvs.push(args); return { stdout: '', status: 1 }; }
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    core.scanLedger({ workspace: dir, params, gitRunner });
    assert.ok(grepArgvs.length >= 2, 'full mode must issue worktree+index grep: ' + grepArgvs.length);
    for (const argv of grepArgvs) assert.ok(argv.includes('--text'), 'grep argv must carry --text: ' + JSON.stringify(argv));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 1352：\s 翻译为 JS 空白集保守超集——类外显式交替含 U+3000 等字面多字节序列（LC_ALL=C 字节匹配）；
//   类内 \s 不可表达 → 显式 not-supported（现行有损翻译违反本模块 fail-closed 契约）。
check('ledger-scan-posix-ere-space-superset', () => {
  const ere = core.toPosixEre(/\s/.source);
  assert.ok(ere.includes('\u3000'), 'superset must carry U+3000 literal bytes: ' + JSON.stringify(ere));
  assert.ok(ere.includes('\u00A0'), 'superset must carry NBSP: ' + JSON.stringify(ere));
  assert.ok(ere.includes('[[:space:]]'), 'ASCII whitespace via POSIX class: ' + JSON.stringify(ere));
  assert.throws(() => core.toPosixEre(/[a\s]/.source), /not-supported:s-in-class/, 'in-class \\s must fail closed');
  assert.equal(core.toPosixEre(/\d/.source), '[0-9]', 'existing \\d translation unchanged');
});

check('ledger-scan-posix-ere-feff-superset', () => {
  const ere = core.toPosixEre(/\s/.source);
  assert.ok(ere.includes('\uFEFF'), 'superset must carry U+FEFF BOM/ZWNBSP literal bytes: ' + JSON.stringify(ere));
});

check('ledger-scan-git-grep-nul-rejects-malformed-line-record', () => {
  const dir = tmpRepo();
  try {
    const realGit = makeGitOwned(dir);
    // 行号段非正整数时不得被宽松解析为命中。
    const syntheticGrep = 'a.md\u00001\u0000本轮说明 取证\na.md\u0000malformed\u0000content\n';
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'grep') return { stdout: syntheticGrep, status: 0 };
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    assert.throws(() => core.scanLedger({ workspace: dir, params, gitRunner }), /git-grep-nul-malformed/, 'malformed NUL record count must fail closed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-git-grep-nul-rejects-extra-segment', () => {
  const dir = tmpRepo();
  try {
    const realGit = makeGitOwned(dir);
    // A canonical 解析：路径\0行号\0content，content 可含额外 NUL/换行（严格按记录末换行切分），
    // 不得按"四段即非法"误抛；本用例锁该宽松-but-有界语义（对照 malformed-line 用例仍 fail-closed）。
    const syntheticGrep = 'a.md\u00001\u0000本轮说明 取证\u0000extra\n';
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'grep') return { stdout: syntheticGrep, status: 0 };
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params, gitRunner });
    assert.ok(scan.hits.some((h) => h.file === 'a.md' && h.snippet.includes('extra')),
      'extra NUL segment must be preserved inside snippet, not silently dropped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-colon-format-requires-explicit-mode', () => {
  const dir = tmpRepo();
  try {
    const realGit = makeGitOwned(dir);
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'grep') return { stdout: 'note.txt:1:本轮说明 取证\n', status: 0 };
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    // 默认 NUL 模式不得把 colon 输出 sniff 成兼容格式（fail-closed：缺路径终止符）。
    assert.throws(() => core.scanLedger({ workspace: dir, params, gitRunner }), /git-grep-nul-malformed: missing path terminator/, 'colon output must not be sniffed in strict NUL mode');
    // 显式声明 colon 时方可解析，且仍按 strict 参数（不自动降级）。
    const colonParams = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const colonScan = core.scanLedger({ workspace: dir, params: colonParams, gitRunner, grepOutputFormat: 'colon' });
    assert.ok(colonScan.hits.some((h) => h.file === 'note.txt' && h.line === 1), 'explicit colon mode must parse colon output');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-local-gitconfig-no-fixed-shared-path', () => {
  // 行为级断言：makeGit 每次调用创建独立私有临时 gitconfig（两次调用捕获的路径必不同）——
  //   固定共享路径在并发扫描下互相踩踏；字符串否定断言对历史字面量脆弱，已删除。
  const dir = tmpRepo();
  const dirs = [];
  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (prefix, options) => { const d = origMkdtemp.call(fs, prefix, options); dirs.push(d); return d; };
  try {
    const git1 = makeGitOwned(dir);
    const git2 = makeGitOwned(dir);
    git1(['status', '--short']);
    git2(['status', '--short']);
    assert.ok(!fs.existsSync(path.join(dir, 'index.lock')), 'status must not create index.lock');
  } finally {
    fs.mkdtempSync = origMkdtemp;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(dirs.length >= 2, 'makeGit must create a private gitconfig dir per call');
  assert.notEqual(dirs[0], dirs[1], 'two makeGit calls must not share the same gitconfig path');
});

check('ledger-scan-base-ref-option-injection-rejected', () => {
  // 选项注入形态（- 起始）在参数规范化层即拒——rev-parse 前不得触达；
  //   解析层仅接受 40-64 位十六进制 OID 入差面（--end-of-options + 形态闸双保险）。
  assert.throws(() => core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'fine', baseRef: '--short', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, process.cwd()), /ledger-base-ref-invalid/);
  const dir = tmpRepo();
  try {
    const params = core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'fine', baseRef: 'not-a-ref-zzz', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    assert.throws(() => core.scanLedger({ workspace: dir, params }), /git-failed|ledger-base-ref-unresolved/, 'unresolvable baseRef must fail closed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-params-comment-hidden-not-collected', () => {
  // D4：注释内 LEDGER_* 不得被收集（修复前内联态机注释盲 → 隐藏参数被收集 = 红）。
  // 词法单源：plan-governor 在 require 时注入 riskLexPlan（require.main 守卫防启动服务器，
  // 先例：report-semantics-selftest）。
  require('../plan-governor.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-params-'));
  try {
    const plan = ['LEDGER_REVIEW_MODE=single', 'LEDGER_SCAN_MODE=fine', '<!--', 'LEDGER_BASE_REF=', '-->', 'LEDGER_SCOPE_DIRS=.', 'LEDGER_DOMAIN_WORDS=', 'LEDGER_SELF_REFERENCE_MODE=external'].join('\n');
    const r = core.parseLedgerParams(plan, dir);
    assert.equal(r.ok, false, 'comment-hidden LEDGER_BASE_REF must not be collected: ' + JSON.stringify(r.errors));
    assert.ok(r.errors.some((e) => e === 'ledger-param-missing:LEDGER_BASE_REF'), JSON.stringify(r.errors));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-params-backtick-info-not-fence', () => {
  // D4：反引号 info 含反引号的行按 CommonMark 不是围栏开启——其后的 LEDGER_* 必须照常收集
  // （修复前内联态机缺该规则 → 吞掉后续参数行 → ok=false = 红）。
  require('../plan-governor.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-params-'));
  try {
    const plan = ['```js `info`', 'LEDGER_REVIEW_MODE=single', 'LEDGER_SCAN_MODE=fine', 'LEDGER_BASE_REF=', 'LEDGER_SCOPE_DIRS=.', 'LEDGER_DOMAIN_WORDS=', 'LEDGER_SELF_REFERENCE_MODE=external'].join('\n');
    const r = core.parseLedgerParams(plan, dir);
    assert.equal(r.ok, true, 'backtick-info line is not a fence; params must be collected: ' + JSON.stringify(r.errors));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-user-gitconfig-still-shielded', () => {
  const dir = tmpRepo();
  const hostilePath = path.join(dir, 'hostile-gitconfig');
  const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
  try {
    fs.writeFileSync(path.join(dir, 'note.md'), '本轮说明 取证\n', 'utf8');
    // 敌意用户级配置植入：diff 无 a/ b/ 前缀、untracked 全隐、恒色——屏蔽逻辑失效时
    //   输出形态被改变（untracked 不可见→单模式零命中；noprefix→路径解析错位）。
    fs.writeFileSync(hostilePath, '[diff]\n\tnoprefix = true\n[status]\n\tshowUntrackedFiles = no\n[color]\n\tui = always\n', 'utf8');
    process.env.GIT_CONFIG_GLOBAL = hostilePath;
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const target = path.join(dir, '.git', 'config');
    const before = fs.readFileSync(target, 'utf8');
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(scan.hits.length > 0, 'scan must still read ledger data under hostile user git config');
    assert.ok(scan.hits.every((h) => typeof h.file === 'string' && h.file.length > 0), 'diff output must keep fixed parse format under hostile config: ' + JSON.stringify(scan.hits));
    assert.equal(fs.readFileSync(target, 'utf8'), before, 'scanner must not mutate repository git config');
    assert.ok(!fs.existsSync(path.join(dir, 'index.lock')), 'scanner must not create index.lock');
  } finally {
    if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 屏蔽层单层判别力实测——
//   ① 受力面实证：process.env 注入 GIT_DIR/GIT_INDEX_FILE（模拟宿主环境泄漏）；
//      屏蔽在场（makeGit :117 删除层生效）→ 扫描正常、命中路径非空；
//      变异（require-cache 重载 core＋spawnSync 包装把注入变量还原进 git 子进程 env）→
//      同参扫描必须失败或输出形态变化（GIT_DIR 劫持使 rev-parse/status 指向垃圾目录）——
//      "专测一层缺失时该断言确会失败"成立。
//   ② 冗余面登记：既有 user-gitconfig 用例（:173-195）证明配置键面由显式参数冗余覆盖，
//      单去 env 配置文件层输出不变——多层冗余为设计属性；本用例不依赖该面。
//   零生产触碰：core 源码不改、用户全局配置不写；require 缓存与 cp.spawnSync 在 finally 复位。
check('ledger-scan-shield-env-strip-layer-sensitive', () => {
  const dir = tmpRepo();
  const junk = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-junk-git-'));
  const junkIndex = path.join(junk, 'index');
  try {
    fs.writeFileSync(path.join(dir, 'note.md'), '本轮说明 取证\n', 'utf8');
    process.env.GIT_DIR = junk;
    process.env.GIT_INDEX_FILE = junkIndex;
    try {
      const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
      const shielded = core.scanLedger({ workspace: dir, params });
      assert.ok(shielded.hits.length > 0, 'strip layer active: injected GIT_* filtered, scan must still hit: ' + JSON.stringify(shielded.hits));
      const cp = require('node:child_process');
      const origSpawn = cp.spawnSync;
      const corePath = require.resolve('../ledger-scan-core.cjs');
      delete require.cache[corePath];
      cp.spawnSync = function (cmd, args, opts) {
        if (cmd === 'git' && opts && opts.env) {
          opts = { ...opts, env: { ...opts.env, GIT_DIR: junk, GIT_INDEX_FILE: junkIndex } };
        }
        return origSpawn.call(this, cmd, args, opts);
      };
      let threw = null; let mutated = null;
      try {
        const mutatedCore = require(corePath); // 重载捕获补丁 spawnSync，模拟删除层缺失
        const mp = mutatedCore.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
        mutated = mutatedCore.scanLedger({ workspace: dir, params: mp });
      } catch (e) { threw = e; } finally {
        cp.spawnSync = origSpawn;
        delete require.cache[corePath];
        require('../ledger-scan-core.cjs'); // 复位缓存为原始实例
      }
      assert.ok(threw || (mutated && JSON.stringify(mutated.hits) !== JSON.stringify(shielded.hits)),
        'strip-layer removal must change scan outcome, got threw=' + String(threw) + ' identical-hits=' + JSON.stringify(mutated && mutated.hits));
    } finally { delete process.env.GIT_DIR; delete process.env.GIT_INDEX_FILE; fs.rmSync(junk, { recursive: true, force: true }); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// —— 契约：scanLedger 自建 makeGit 的私有空配置临时目录须在扫描结束（含抛错路径）后回收 ——
// 期望值由契约推导（不抄录实现）：自建自回收 ⇒ 捕获到的自建目录集合在扫描后逐一消失。
check('ledger-scan-owned-git-tmpdir-reclaimed-after-scan', () => {
  const dir = tmpRepo();
  const dirs = [];
  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (prefix, options) => { const d = origMkdtemp.call(fs, prefix, options); dirs.push(d); return d; };
  try {
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    core.scanLedger({ workspace: dir, params });
  } finally {
    fs.mkdtempSync = origMkdtemp;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(dirs.length >= 1, 'scanLedger must create its own empty-config tmpdir: ' + dirs.length);
  for (const d of dirs) assert.ok(!fs.existsSync(d), 'scanLedger-owned tmpdir must be reclaimed: ' + d);
});

check('ledger-scan-owned-git-tmpdir-reclaimed-on-throw-path', () => {
  const dir = tmpRepo();
  const dirs = [];
  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = (prefix, options) => { const d = origMkdtemp.call(fs, prefix, options); dirs.push(d); return d; };
  let threw = false;
  try {
    // baseRef 解析失败自扫描内部抛出——抛错路径同样必须回收自建目录。
    const badParams = core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'fine', baseRef: 'not-a-ref-zzz', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    try { core.scanLedger({ workspace: dir, params: badParams }); } catch { threw = true; }
  } finally {
    fs.mkdtempSync = origMkdtemp;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(threw, 'unresolvable baseRef must throw');
  assert.ok(dirs.length >= 1, 'throw path must still have created the tmpdir: ' + dirs.length);
  for (const d of dirs) assert.ok(!fs.existsSync(d), 'throw-path tmpdir must be reclaimed: ' + d);
});

check('ledger-scan-makegit-cleanup-contract', () => {
  const dir = tmpRepo();
  try {
    const git = core.makeGit(dir);
    assert.equal(typeof git.cleanup, 'function', 'makeGit must expose a cleanup function');
    git(['status', '--short']);
    git.cleanup();
    // cleanup 为 best-effort 且幂等：目录已删时重复调用不得抛错。
    git.cleanup();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-coarse-dedup-excludes-added-field', () => {
  const dir = tmpRepo();
  try {
    // 台账行经未暂存工作树变更进入：coarse 先扫 diff（+ 行 added=true），随后工作树复读
    // （added=false）——同一行不得因 added 字段差被重复计数；合并记录保留 added:true。
    fs.writeFileSync(path.join(dir, 'note.md'), 'plain\n', 'utf8');
    execFileSync('git', ['add', 'note.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'base2'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    fs.writeFileSync(path.join(dir, 'note.md'), '本轮说明 取证\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'coarse', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    const dupes = scan.hits.filter((h) => h.file === 'note.md' && h.snippet.includes('取证'));
    assert.equal(dupes.length, 1, 'coarse must dedup the same ledger line across diff view and worktree re-read: ' + JSON.stringify(scan.hits));
    assert.equal(dupes[0].added, true, 'merged record must preserve added:true (diff-view semantics win)');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 缺陷2 回归：禁重命名检测后 rename 以删除+新增（全内容）呈现——rename 进纳入范围的文件内容照常扫描。
check('ledger-scan-rename-shown-as-add-delete-so-content-scanned', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'old.md'), '本轮说明 取证\n', 'utf8');
    execFileSync('git', ['add', 'old.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'ledger rename base'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    // git mv 同时落暂存：--cached 视图呈现 rename（similarity 100%，无 hunk 行）。
    execFileSync('git', ['mv', 'old.md', 'new.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(scan.hits.some((h) => h.file === 'new.md' && h.snippet.includes('取证')), 'renamed-into-scope file content must be scanned via delete+add presentation: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 缺陷3 回归：Git 标记删除的路径读取抛 ENOTDIR（POSIX 下父路径段被普通文件覆盖时的真实形态；
//   Windows 原生 fs 映射为 ENOENT 不可自然复现，经 readFile 注入确定性故障）——与 ENOENT 同路径跳过；
//   对照：其余读取错误（EACCES）仍传播。
check('ledger-scan-coarse-enotdir-deleted-path-skipped', () => {
  const dir = tmpRepo();
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'sub', 'file.md'), '本轮说明 取证\n', 'utf8');
    execFileSync('git', ['add', 'sub/file.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'enotdir base'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['rm', '-q', '-r', 'sub'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'coarse', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const codeError = (code) => () => { const e = new Error('injected ' + code); e.code = code; throw e; };
    // ENOTDIR 注入：标记删除路径必被跳过（不崩、不伪造命中）。
    const scan = core.scanLedger({ workspace: dir, params, readFile: codeError('ENOTDIR') });
    assert.ok(!scan.hits.some((h) => h.file === 'sub/file.md'), 'ENOTDIR deleted path must be skipped, not crash or fabricate hits: ' + JSON.stringify(scan.hits));
    // 对照：其余读取错误仍传播（不被误跳）。
    assert.throws(() => core.scanLedger({ workspace: dir, params, readFile: codeError('EACCES') }), /injected EACCES/, 'non-ENOENT/ENOTDIR read errors must still propagate');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 缺陷4 回归：diff 输出含 diff3 风格 @@@ 合并 hunk 头（未解决合并冲突）时 fail-closed 抛错、不出回执；
//   对照：正常双向 diff（@@ hunk）照常扫描并出具回执。
check('ledger-scan-diff3-hunk-header-fails-closed', () => {
  const dir = tmpRepo();
  try {
    const realGit = makeGitOwned(dir);
    const conflictRunner = (args, allowStatuses) => {
      if (args[0] === 'diff') return { stdout: 'diff --git a/x.md b/x.md\nindex 1111111..2222222 100644\n--- a/x.md\n+++ b/x.md\n@@@ -1,3 -1,3 +1,3 @@@\n', status: 0 };
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    assert.throws(() => core.scanLedger({ workspace: dir, params, gitRunner: conflictRunner }), /ledger-diff-unmerged-conflict/, '@@@ combined hunk header must fail closed instead of emitting a zero-hit receipt');
    const normalRunner = (args, allowStatuses) => {
      if (args[0] === 'diff') return { stdout: 'diff --git a/x.md b/x.md\n--- a/x.md\n+++ b/x.md\n@@ -0,0 +1 @@\n+本轮说明 取证\n', status: 0 };
      return realGit(args, allowStatuses);
    };
    const okScan = core.scanLedger({ workspace: dir, params, gitRunner: normalRunner });
    assert.ok(typeof okScan.receipt === 'string' && okScan.receipt.length > 0, 'normal two-way diff must still issue receipt');
    assert.ok(okScan.hits.some((h) => h.file === 'x.md' && h.snippet.includes('取证')), 'normal two-way diff hunks must still be scanned');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 缺陷5 回归：扫描起始后工作区发生变化（HEAD/status 与起始视图不一致）——拒绝出具回执并报错；
//   对照：工作区稳定时正常出具回执。verifyReceipt 行为不变。
check('ledger-scan-reject-receipt-on-mid-scan-workspace-change', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'note.md'), 'plain\n', 'utf8');
    execFileSync('git', ['add', 'note.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'stability base'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const cleanScan = core.scanLedger({ workspace: dir, params });
    assert.ok(typeof cleanScan.receipt === 'string', 'stable workspace must yield receipt');
    const realGit = makeGitOwned(dir);
    let mutated = false;
    const mutatingRunner = (args, allowStatuses) => {
      const r = realGit(args, allowStatuses);
      if (!mutated && args[0] === 'status') {
        mutated = true;
        // 首次 status 取视图后立刻改动工作树：复核必须发现不一致并拒发回执。
        fs.writeFileSync(path.join(dir, 'note.md'), '本轮说明 取证\n', 'utf8');
      }
      return r;
    };
    assert.throws(() => core.scanLedger({ workspace: dir, params, gitRunner: mutatingRunner }), /ledger-workspace-changed-during-scan/, 'mid-scan workspace mutation must refuse to issue receipt');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 回归：HEAD 恒常且 status 的 XY 形态在改写前后不变（同为 ' M'），仅暂存/未暂存内容字节变化——
//   签发前收尾复核须以同参数重采 diff 并做字节比对，失配即拒发回执；对照：内容恒常时照常签发。
check('ledger-scan-recheck-diff-content-change-with-xy-unchanged', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'note.md'), 'plain\n', 'utf8');
    execFileSync('git', ['add', 'note.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'h15 base'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    // 未暂存工作树改动：status 前后恒为 ' M'——XY 状态面对内容重写不敏感，diff 字节才是承载面。
    fs.writeFileSync(path.join(dir, 'note.md'), 'modified once\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const realGit = makeGitOwned(dir);
    let statusCalls = 0;
    const mutatingRunner = (args, allowStatuses) => {
      const r = realGit(args, allowStatuses);
      if (args[0] === 'status') {
        statusCalls++;
        // 在收尾 status 复核处改写内容：HEAD 不变、status XY 不变，只有 diff 字节变了。
        if (statusCalls === 2) fs.writeFileSync(path.join(dir, 'note.md'), 'modified twice\n', 'utf8');
      }
      return r;
    };
    assert.throws(() => core.scanLedger({ workspace: dir, params, gitRunner: mutatingRunner }),
      /ledger-workspace-changed-during-scan/, 'content change with unchanged XY status must refuse to issue receipt');
    // 对照：内容恒常时照常签发。
    const stableScan = core.scanLedger({ workspace: dir, params });
    assert.ok(typeof stableScan.receipt === 'string' && stableScan.receipt.length > 0, 'stable content must still issue receipt after the refusal path');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 回归：未跟踪文件在扫描窗口内被改写、'??' 形态不变（前后恒为 '?? fresh.md'），status 字节与 diff
//   均不变——签发前收尾复核须以同参数重算内容哈希，失配即拒发回执；对照：内容恒常时照常签发。
check('ledger-scan-recheck-untracked-content-change-with-xy-unchanged', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'base.md'), 'base\n', 'utf8');
    execFileSync('git', ['add', 'base.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'e1 base'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    // 未跟踪文件：status 恒为 '?? fresh.md'——内容改写对 status 字节面与 diff 面均不可见，只有内容哈希面承载。
    fs.writeFileSync(path.join(dir, 'fresh.md'), 'plain\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const realGit = makeGitOwned(dir);
    let statusCalls = 0;
    const mutatingRunner = (args, allowStatuses) => {
      const r = realGit(args, allowStatuses);
      if (args[0] === 'status') {
        statusCalls++;
        // 在收尾 status 复核处改写未跟踪内容：HEAD 不变、status XY 不变、diff 字节不变。
        if (statusCalls === 2) fs.writeFileSync(path.join(dir, 'fresh.md'), 'tampered 取证\n', 'utf8');
      }
      return r;
    };
    assert.throws(() => core.scanLedger({ workspace: dir, params, gitRunner: mutatingRunner }),
      /ledger-workspace-changed-during-scan/, 'untracked content change with unchanged ?? shape must refuse to issue receipt');
    // 对照：内容恒常时照常签发。
    const stableScan = core.scanLedger({ workspace: dir, params });
    assert.ok(typeof stableScan.receipt === 'string' && stableScan.receipt.length > 0, 'stable untracked content must still issue receipt after the refusal path');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 回归：真实 modify/delete（UD）合并冲突——索引含未合并条目，diff 可能无 @@@ hunk 且零命中；
//   ls-files -u 非空必须拒扫，解决并暂存后扫描恢复并出问题回执。
check('ledger-scan-unmerged-modify-delete-fails-closed', () => {
  const dir = tmpRepo();
  const gitRun = (args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore', env: truthGitEnv });
  try {
    fs.writeFileSync(path.join(dir, 'conflict.md'), 'base\n', 'utf8');
    gitRun(['add', 'conflict.md']);
    gitRun(['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'h3 base']);
    fs.writeFileSync(path.join(dir, 'conflict.md'), 'modified by us\n', 'utf8');
    gitRun(['add', 'conflict.md']);
    gitRun(['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'h3 ours']);
    gitRun(['checkout', '-q', '-b', 'side', 'HEAD~1']);
    gitRun(['rm', '-q', 'conflict.md']);
    gitRun(['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'h3 theirs delete']);
    gitRun(['checkout', '-q', '-']);
    try { gitRun(['-c', 'user.email=a@b', '-c', 'user.name=a', 'merge', 'side']); } catch { /* 冲突合并以非零退出——正是本夹具要构造的形态 */ }
    // 夹具自证：索引确有未合并条目（modify/delete），否则本用例失去受力面。
    const unmerged = execFileSync('git', ['ls-files', '-u'], { cwd: dir, encoding: 'utf8', env: truthGitEnv });
    assert.ok(unmerged.trim().length > 0, 'fixture must produce a real unmerged entry (modify/delete) before asserting scan refusal');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    assert.throws(() => core.scanLedger({ workspace: dir, params }), /ledger-diff-unmerged-conflict/, 'unmerged modify/delete entry must fail closed even with zero visible hits');
    // 解决冲突：保留修改版并入索引后，扫描恢复并出问题回执。
    gitRun(['add', 'conflict.md']);
    const resolved = core.scanLedger({ workspace: dir, params });
    assert.ok(typeof resolved.receipt === 'string' && resolved.receipt.length > 0, 'scan must recover and issue receipt after the conflict is resolved and staged');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 缺陷6 回归：.kilo/plans/pr-review/ 下的未跟踪报告续写不改状态指纹（已发回执 verifyReceipt 不因
//   报告追加而 stale）；对照：其他未跟踪文件追加仍使状态指纹 staleness（排除面仅限该目录）。
// 钉住（.kilo/ 路径排除落位后新语义）：报告在 .kilo/ 过程面内、命中面不进扫描（EXCLUDED_PATH_RE
//   路径组件级排除，与 PR_REVIEW_UNTRACKED_RE 指纹豁免两机制正交）——续写不改状态指纹、不改
//   命中面与 counts；多行续写仅使 excluded 摘要计数增长（预期失配信号），终写后重签恢复 GO；
//   同行续写（不新增行）excluded 计数不变，full 深度照常 GO。
check('ledger-scan-pr-review-untracked-excluded-from-state-fingerprint', () => {
  const dir = tmpRepo();
  try {
    const reportDir = path.join(dir, '.kilo', 'plans', 'pr-review');
    fs.mkdirSync(reportDir, { recursive: true });
    const report = path.join(reportDir, 'r1-review.md');
    fs.writeFileSync(report, '见证据日志\n', 'utf8');
    const other = path.join(dir, 'other.md');
    fs.writeFileSync(other, 'plain\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan1 = core.scanLedger({ workspace: dir, params });
    // 多行续写（真实形态）：state/hits/counts 三个 canonical 面全部不变，唯一失配源是
    //   excluded 摘要计数（.kilo/ 排除面行数随续写增长）——full 深度据其拒发 GO，报告终写后
    //   重签恢复；minimal 深度（state-only）照常容忍。
    fs.appendFileSync(report, '第二轮 见证据日志\n', 'utf8');
    const scan2 = core.scanLedger({ workspace: dir, params });
    const v2 = core.verifyReceipt(scan1.receipt, params, { ...scan2 });
    assert.ok(!v2.errors.includes('ledger-receipt-state-stale'), 'pr-review report append must not stale state fingerprint: ' + JSON.stringify(v2.errors));
    assert.ok(!v2.errors.includes('ledger-receipt-hits-mismatch'), '.kilo/ report continuation must not change the hits fingerprint: ' + JSON.stringify(v2.errors));
    assert.ok(!v2.errors.includes('ledger-receipt-counts-mismatch'), '.kilo/ report continuation must not change hit counts: ' + JSON.stringify(v2.errors));
    assert.ok(v2.errors.includes('ledger-receipt-excluded-mismatch'), 'multi-line continuation must surface the excluded summary growth as the sole mismatch signal: ' + JSON.stringify(v2.errors));
    const v2m = core.verifyReceipt(scan1.receipt, params, { ...scan2 }, { depth: 'minimal' });
    assert.equal(v2m.ok, true, 'minimal depth keeps report-continuation tolerance (state-only canonical fields): ' + JSON.stringify(v2m.errors));
    // 同行续写（不新增行）：excluded 计数不变 → full 深度对账照常 GO——.kilo/ 报告续写
    //   不因命中面禁 GO（排除是路径组件级，无内容旁路也无反旁路误伤）。
    fs.writeFileSync(report, '见证据日志\n第二轮 见证据日志（终写续行）\n', 'utf8');
    const scan3 = core.scanLedger({ workspace: dir, params });
    const v3 = core.verifyReceipt(scan2.receipt, params, { ...scan3 });
    assert.equal(v3.ok, true, 'same-line continuation without new lines must pass full-depth verify: ' + JSON.stringify(v3.errors));
    assert.equal(core.verifyReceipt(scan3.receipt, params, { ...scan3 }).ok, true, 'receipt re-signed after the final report write must verify clean');
    fs.appendFileSync(other, '追加一行\n', 'utf8');
    const scan4 = core.scanLedger({ workspace: dir, params });
    const v4 = core.verifyReceipt(scan2.receipt, params, { ...scan4 });
    assert.ok(v4.errors.includes('ledger-receipt-state-stale'), 'non-pr-review untracked append must still stale state fingerprint: ' + JSON.stringify(v4.errors));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 回归：字节级摘要完整性——两个仅非法 UTF-8 字节不同的未跟踪文件（utf8 解码后同坍缩为 U+FFFD、
//   彼此等同，但原始字节不同）必须产生不同的未跟踪内容摘要与状态指纹；verifyReceipt 复核可区分。
//   对照：同字节重写指纹稳定（不敏于无实质改动）；sha256 直测 Buffer 走原始字节。
check('ledger-scan-invalid-utf8-untracked-byte-distinct-fingerprint', () => {
  assert.notEqual(core.sha256(Buffer.from([0x41, 0xff, 0x42])), core.sha256(Buffer.from([0x41, 0xfe, 0x42])),
    'sha256 must hash raw Buffer bytes, not the U+FFFD-collapsed string form');
  assert.equal(core.sha256('abc'), core.sha256(Buffer.from('abc', 'utf8')), '非 Buffer 字符串输入维持既有摘要口径');
  const dir = tmpRepo();
  try {
    const a = path.join(dir, 'a.bin');
    fs.writeFileSync(path.join(dir, 'b.bin'), Buffer.from([0x41, 0x42, 0x0a]));
    fs.writeFileSync(a, Buffer.from([0x41, 0xff, 0x42, 0x0a]));
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan1 = core.scanLedger({ workspace: dir, params });
    // 仅改 a.bin 一个非法 UTF-8 字节（0xff→0xfe，长度不变）：若摘要经解码字符串则两次扫描完全等同。
    fs.writeFileSync(a, Buffer.from([0x41, 0xfe, 0x42, 0x0a]));
    const scan2 = core.scanLedger({ workspace: dir, params });
    assert.notEqual(scan1.state.untrackedContentSha256, scan2.state.untrackedContentSha256,
      'untracked content digest must distinguish invalid-utf8 byte variants');
    const v = core.verifyReceipt(scan1.receipt, params, { ...scan2 });
    assert.ok(v.errors.includes('ledger-receipt-state-stale'), 'byte-distinct untracked rewrite must stale the receipt: ' + JSON.stringify(v.errors));
    // 对照：同文件同字节重写 → 指纹稳定（区分力不以误报为代价）。
    fs.writeFileSync(a, Buffer.from([0x41, 0xfe, 0x42, 0x0a]));
    const scan3 = core.scanLedger({ workspace: dir, params });
    const v3 = core.verifyReceipt(scan2.receipt, params, { ...scan3 });
    assert.ok(!v3.errors.includes('ledger-receipt-state-stale'), 'identical-byte rewrite must not stale the receipt: ' + JSON.stringify(v3.errors));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 二进制误报回归：含 NUL 字节（0x00）的字节流（图片等）经 asText 强转按行切分后，随机字节可能误中台账正则。
// 扫描器自读内容的三个面（未跟踪读取、粗筛读取、full grep 视图）与 diff 段面均须做 NUL 字节探测并整文件跳过
// （与 git buffer_is_binary 同口径）；摘要面不受影响（指纹仍对原始字节，二进制内容改写仍须 stale 回执）。
check('ledger-scan-nul-binary-untracked-skipped', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from('本轮说明\u0000取证\n', 'utf8'));
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(!scan.hits.some((h) => h.file === 'blob.bin'), 'untracked NUL binary must not yield hits: ' + JSON.stringify(scan.hits));
    assert.ok(scan.excluded > 0, 'NUL binary skip must count into excluded');
    // 摘要面不随跳过弱化：二进制内容改写仍须使回执 stale（哈希覆盖原始字节）。
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from('本轮说明\u0000取证2\n', 'utf8'));
    const scan2 = core.scanLedger({ workspace: dir, params });
    const v = core.verifyReceipt(scan.receipt, params, { ...scan2 });
    assert.ok(v.errors.includes('ledger-receipt-state-stale'), 'binary content rewrite must still stale the fingerprint (hashing not skipped): ' + JSON.stringify(v.errors));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-nul-binary-full-grep-view-skipped', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'staged.bin'), Buffer.from('本轮说明\u0000取证\n', 'utf8'));
    execFileSync('git', ['add', 'staged.bin'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(!scan.hits.some((h) => h.file === 'staged.bin'), 'full-mode grep --text must not surface NUL binary hits (disk NUL probe): ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-nul-binary-coarse-skipped', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'mod.bin'), Buffer.from('plain bytes\n', 'utf8'));
    execFileSync('git', ['add', 'mod.bin'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'binary base'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    fs.writeFileSync(path.join(dir, 'mod.bin'), Buffer.from('本轮说明\u0000取证\n', 'utf8'));
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'coarse', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(!scan.hits.some((h) => h.file === 'mod.bin'), 'coarse-scan NUL binary must not yield hits: ' + JSON.stringify(scan.hits));
    assert.ok(scan.excluded > 0, 'coarse NUL binary skip must count into excluded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-nul-binary-diff-segment-skipped', () => {
  const dir = tmpRepo();
  try {
    fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n', 'utf8');
    execFileSync('git', ['add', 'seed.txt'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '-m', 'seed'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    const realGit = makeGitOwned(dir);
    // 合成 diff：同一 diff 内二进制段（行含 NUL）与文本段并存——二进制段整段跳过，文本段照常检出。
    const synthetic = 'diff --git a/bin.dat b/bin.dat\n--- a/bin.dat\n+++ b/bin.dat\n@@ -0,0 +1 @@\n+本轮说明\u0000取证\n'
      + 'diff --git a/note.md b/note.md\n--- a/note.md\n+++ b/note.md\n@@ -0,0 +1 @@\n+本轮说明 取证\n';
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'diff') return { stdout: synthetic, status: 0 };
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'cumulative', scanMode: 'fine', baseRef: 'HEAD~1', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params, gitRunner });
    assert.ok(scan.hits.some((h) => h.file === 'note.md' && h.snippet.includes('取证')), 'text diff segment must still yield hits: ' + JSON.stringify(scan.hits));
    assert.ok(!scan.hits.some((h) => h.file === 'bin.dat'), 'NUL binary diff segment must be skipped wholesale: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 二进制探测视图混淆回归（full grep 面）：同一路径工作树/索引内容类型不一致时，探测须按
//   「视图＋路径」隔离——索引视图查索引 blob，工作树视图查工作树字节；否则互斥变更会让命中
//   被对侧视图内容误排除。先用缓存原语直测捕获缺陷，再过真实 git 夹具端到端。
check('ledger-scan-full-binary-probe-view-index-text-worktree-binary', () => {
  const dir = tmpRepo();
  try {
    const ledgerLine = '本轮说明 取证\n';
    fs.writeFileSync(path.join(dir, 'mixed.md'), ledgerLine, 'utf8');
    execFileSync('git', ['add', 'mixed.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    // 索引保留文本台账行，工作树改为含 NUL 二进制；索引视图 grep 必须仍报该命中。
    fs.writeFileSync(path.join(dir, 'mixed.md'), Buffer.from('binary\u0000bytes\n', 'utf8'));
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(scan.hits.some((h) => h.file === 'mixed.md' && h.snippet.includes('取证')),
      'index-view text ledger hit must not be excluded by worktree NUL bytes: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('ledger-scan-full-binary-probe-view-worktree-text-index-binary', () => {
  const dir = tmpRepo();
  try {
    const ledgerLine = '本轮说明 取证\n';
    // 索引中为含 NUL 二进制（且含台账词），工作树恢复为文本台账行。
    fs.writeFileSync(path.join(dir, 'mixed.md'), Buffer.from('binary\u0000本轮说明 取证\n', 'utf8'));
    execFileSync('git', ['add', 'mixed.md'], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
    fs.writeFileSync(path.join(dir, 'mixed.md'), ledgerLine, 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(scan.hits.some((h) => h.file === 'mixed.md' && h.snippet.includes('取证')),
      'worktree-view text ledger hit must not be excluded by index NUL bytes: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 缓存原语直测：两个路径分别制造相反类型的视图差异，并要求每个 path+view 单独探测（计数断言），
//   使「反向」方向也稳定验红（端到端夹具中两视图顺序固定，可能被共享缓存的顺序副作用掩盖）。
check('ledger-scan-full-binary-probe-cache-keyed-by-view-and-path', () => {
  const dir = tmpRepo();
  try {
    const ledgerLine = '本轮说明 取证\n';
    // 夹具真值：a.md 索引二进制/工作树文本；b.md 索引文本/工作树二进制。cat-file 替身返回与
    //   真实索引一致的原始 blob 字节（含 NUL 与否），证明实现确实按视图取索引 blob，而非沿用
    //   工作树字节或凭常量猜测——配合双路径相反类型，任一共享键实现都会误排一侧命中。
    for (const name of ['a.md', 'b.md']) {
      fs.writeFileSync(path.join(dir, name), name === 'a.md' ? Buffer.from('binary\u0000本轮说明 取证\n', 'utf8') : Buffer.from(ledgerLine, 'utf8'));
      execFileSync('git', ['add', name], { cwd: dir, stdio: 'ignore', env: truthGitEnv });
      fs.writeFileSync(path.join(dir, name), name === 'a.md' ? Buffer.from(ledgerLine, 'utf8') : Buffer.from('binary\u0000bytes\n', 'utf8'));
    }
    const realGit = makeGitOwned(dir);
    const probes = [];
    const gitRunner = (args, allowStatuses) => {
      if (args[0] === 'cat-file') {
        probes.push(args);
        const spec = args[args.length - 1];
        const name = spec.slice(2);
        const blob = name === 'a.md' ? Buffer.from('binary\u0000本轮说明 取证\n', 'utf8') : Buffer.from(ledgerLine, 'utf8');
        return { stdout: blob, status: 0 };
      }
      return realGit(args, allowStatuses);
    };
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'full', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params, gitRunner });
    const hitsByFile = new Map(scan.hits.map((h) => [h.file, h]));
    assert.ok(hitsByFile.get('a.md') && hitsByFile.get('a.md').snippet.includes('取证'),
      'worktree-text hit with binary index must be reported (index blob probe isolated): ' + JSON.stringify(scan.hits));
    assert.ok(hitsByFile.get('b.md') && hitsByFile.get('b.md').snippet.includes('取证'),
      'index-text hit with binary worktree must be reported (worktree byte probe isolated): ' + JSON.stringify(scan.hits));
    const indexed = probes.length;
    assert.ok(indexed >= 2, 'index probe must read index blob bytes for each path via read-only git cat-file: ' + JSON.stringify(probes));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 契约：过程面 .kilo/（计划/证据/报告/租约）按设计属被 gitignore 的
//   过程面——路径组件级排除，不开内容旁路。目标仓未 gitignore .kilo/ 时本排除为唯一兜底：
//   未跟踪面命中照常经 addHit 统一过滤点（EXCLUDED_PATH_RE）排除。
check('ledger-exclusion-kilo-untracked-zero-hits', () => {
  const dir = tmpRepo();
  try {
    // 攻击样本：目标仓无 .gitignore 含 .kilo/ 条目，未跟踪 .kilo/plans/x.md 正文含高置信台账词。
    const plansDir = path.join(dir, '.kilo', 'plans');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(path.join(plansDir, 'x.md'), '本轮说明 取证 E-1 缺陷回灌\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.equal(scan.counts.high, 0, '.kilo/ untracked plan must yield zero high hits: ' + JSON.stringify(scan.hits));
    assert.equal(scan.counts.medium, 0, '.kilo/ untracked plan must yield zero medium hits: ' + JSON.stringify(scan.hits));
    assert.equal(scan.counts.low, 0, '.kilo/ untracked plan must yield zero low hits: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 对照样本：排除是路径组件级，不开内容旁路——业务文件正文引用 .kilo/plans 字样仍按
//   ignored-path-ref 规则 high 命中（证明断言非恒红、排除不影响内容规则）。
check('ledger-exclusion-content-ref-still-hit', () => {
  const dir = tmpRepo();
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'a.mjs'), 'const p = ".kilo/plans/x.md";\n', 'utf8');
    const params = core.normalizeParams({ reviewMode: 'single', scanMode: 'fine', scopeDirs: ['.'], domainWords: [], selfReferenceMode: 'external' }, dir);
    const scan = core.scanLedger({ workspace: dir, params });
    assert.ok(scan.hits.some((h) => h.file === 'src/a.mjs' && h.confidence === 'high' && h.matched_rule === 'ignored-path-ref'),
      'business file referencing .kilo/plans content must still hit high: ' + JSON.stringify(scan.hits));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

if (_tplRepoDir) {
  try { fs.rmSync(_tplRepoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 清理模板仓 */ }
}
// 批量回收全部登记在册的 makeGit 私有 gitconfig 临时目录（best-effort，cleanup 幂等）。
for (const git of ownedGitConfigs) {
  try { git.cleanup(); } catch { /* best-effort 回收 */ }
}
if (fail > 0) process.exit(1);
console.log('LEDGER-SCAN-SELFTEST ALL OK');
