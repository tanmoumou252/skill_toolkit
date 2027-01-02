// checks/collision-probe-selftest.mjs — 碰撞探测两集合求交沙箱测试。
// 契约：集合 A＝被忽略路径（git ls-files --others --ignored --exclude-standard），
//   集合 B＝未忽略未跟踪路径（git ls-files --others --exclude-standard）；
//   任一交集非空即报警（非零退出）。三组沙箱仓库用真实子进程执行探测块并断言退出码：
//   ① 仅被忽略路径相交 → 报警；② 仅未跟踪路径相交 → 报警；③ 均不相交 → 通过。
// 另以 git check-ignore 抽样核对集合划分：A∩B=∅ 且 A∪B = git ls-files --others 全集。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collision-probe-'));
  const r = spawnSync('git', ['init', '-q'], { cwd: dir });
  if (r.status !== 0) throw new Error('git init failed: ' + r.stderr);
  return dir;
}
function probe(dir, target) {
  // 封闭关系判定：全量枚举 A（被忽略）与 B（未忽略未跟踪），逐候选与目标按段感知
  //   三关系判定：路径相等 / 目标为候选的祖先（前缀冲突）/ 候选为目标的祖先（祖先文件阻塞）。
  const script = [
    "$a = @(git ls-files --others --ignored --exclude-standard)",
    "$b = @(git ls-files --others --exclude-standard)",
    "$cands = @()",
    "foreach ($p in $a) { if ($p) { $cands += $p } }",
    "foreach ($p in $b) { if ($p) { $cands += $p } }",
    "$target = '" + target + "'",
    "$hit = $false",
    "foreach ($p in $cands) {",
    "  if ($p -eq $target) { $hit = $true; break }",
    "  if ($p.StartsWith($target + '/')) { $hit = $true; break }",
    "  if ($target.StartsWith($p + '/')) { $hit = $true; break }",
    "}",
    "if ($hit) { 'COLLISION'; exit 1 } else { 'CLEAR'; exit 0 }",
  ].join('\n');
  return spawnSync('pwsh', ['-NoProfile', '-Command', script], { cwd: dir, encoding: 'utf8' });
}
function ls(dir, args) {
  const r = spawnSync('git', ['ls-files', ...args], { cwd: dir, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
}

// ① 仅被忽略路径与目标相交。
{
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, '.gitignore'), 'target.txt');
  fs.writeFileSync(path.join(dir, 'target.txt'), 'x');
  const res = probe(dir, 'target.txt');
  check('case1-ignored-collision-alarm', res.status === 1 && (res.stdout || '').includes('COLLISION'),
    'status=' + res.status + ' stdout=' + JSON.stringify(res.stdout));
  const A = ls(dir, ['--others', '--ignored', '--exclude-standard']);
  const B = ls(dir, ['--others', '--exclude-standard']);
  check('case1-A-has-target-B-not', A.includes('target.txt') && !B.includes('target.txt'), JSON.stringify({ A, B }));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ② 仅未跟踪（未忽略）路径与目标相交。
{
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, 'target.txt'), 'x');
  const res = probe(dir, 'target.txt');
  check('case2-untracked-collision-alarm', res.status === 1 && (res.stdout || '').includes('COLLISION'),
    'status=' + res.status + ' stdout=' + JSON.stringify(res.stdout));
  const A = ls(dir, ['--others', '--ignored', '--exclude-standard']);
  const B = ls(dir, ['--others', '--exclude-standard']);
  check('case2-B-has-target-A-not', B.includes('target.txt') && !A.includes('target.txt'), JSON.stringify({ A, B }));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ③ 均不相交（存在其他未跟踪文件但目标不在其中）。
{
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, 'other.txt'), 'y');
  const res = probe(dir, 'target.txt');
  check('case3-no-collision-clear', res.status === 0 && (res.stdout || '').includes('CLEAR'),
    'status=' + res.status + ' stdout=' + JSON.stringify(res.stdout));
  fs.rmSync(dir, { recursive: true, force: true });
}

// #6 祖先文件阻塞：被忽略祖先普通文件 `dir` 阻塞目标写 `dir/child.txt` → 报警。
//   当前探测仅 `:(literal)<目标>` 精确相等求交，漏检祖先文件阻塞（红）。
{
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, '.gitignore'), 'dir');
  fs.writeFileSync(path.join(dir, 'dir'), 'x');
  const res = probe(dir, 'dir/child.txt');
  check('case-ancestor-file-block-alarm', res.status === 1 && (res.stdout || '').includes('COLLISION'),
    'status=' + res.status + ' stdout=' + JSON.stringify(res.stdout));
  fs.rmSync(dir, { recursive: true, force: true });
}

// #6 无关前缀边界：存在 blocker2/child.txt（未跟踪），目标 blocker → 通过。
//   前缀判定须段感知（blocker ≠ blocker2），非字符串前缀。
{
  const dir = makeRepo();
  fs.mkdirSync(path.join(dir, 'blocker2'));
  fs.writeFileSync(path.join(dir, 'blocker2', 'child.txt'), 'y');
  const res = probe(dir, 'blocker');
  check('case-unrelated-prefix-clear', res.status === 0 && (res.stdout || '').includes('CLEAR'),
    'status=' + res.status + ' stdout=' + JSON.stringify(res.stdout));
  fs.rmSync(dir, { recursive: true, force: true });
}

// check-ignore 抽样核对集合划分：A∩B=∅、A∪B=git ls-files --others 全集、A 成员被忽略、B 成员未被忽略。
{
  const dir = makeRepo();
  fs.writeFileSync(path.join(dir, '.gitignore'), 'ign1.txt\nign2.txt');
  fs.writeFileSync(path.join(dir, 'ign1.txt'), 'a');
  fs.writeFileSync(path.join(dir, 'ign2.txt'), 'b');
  fs.writeFileSync(path.join(dir, 'free1.txt'), 'c');
  fs.writeFileSync(path.join(dir, 'free2.txt'), 'd');
  const A = ls(dir, ['--others', '--ignored', '--exclude-standard']);
  const B = ls(dir, ['--others', '--exclude-standard']);
  const all = ls(dir, ['--others']);
  check('partition-A-B-disjoint', A.every((p) => !B.includes(p)), JSON.stringify({ A, B }));
  check('partition-A-union-B-equals-others',
    [...new Set([...A, ...B])].sort().join() === [...new Set([...all])].sort().join(),
    JSON.stringify({ A, B, all }));
  check('partition-A-members-ignored', A.every((p) => spawnSync('git', ['check-ignore', '-q', '--', p], { cwd: dir }).status === 0), JSON.stringify(A));
  check('partition-B-members-not-ignored', B.every((p) => spawnSync('git', ['check-ignore', '-q', '--', p], { cwd: dir }).status !== 0), JSON.stringify(B));
  fs.rmSync(dir, { recursive: true, force: true });
}

// 技能文本逐字含两集合枚举命令（且 --ignored 配 --exclude-standard）。
{
  const skill = fs.readFileSync(path.join(root, 'skills', 'command-delivery', 'SKILL.md'), 'utf8');
  check('skill-documents-set-A', skill.includes('git ls-files --others --ignored --exclude-standard'));
  check('skill-documents-set-B', skill.includes('git ls-files --others --exclude-standard'));
  // #6 技能须写出封闭关系判定口径：路径相等、祖先文件阻塞、目录/文件前缀冲突（段感知）。
  check('skill-documents-relational-model',
    skill.includes('路径相等') && skill.includes('祖先文件阻塞') && skill.includes('前缀冲突'));
}

console.log('collision-probe-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
