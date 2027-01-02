// checks/stash-recipe-single-source-selftest.mjs — stash 清理配方单源断言。
// 契约：① `git stash push` 配方正文只在 skills/rework-human-clean/SKILL.md 一处；
//   plan-file-first 与 zcode-plan-first 四处原副本改为指针（不含 git stash push 字样）；
//   ② 单源 ② 含成功判据闭集（退出码 0 ∧ 路径状态变化断言）与失败即停条款。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// ① 全仓 skills/ 仅 rework-human-clean 含 `git stash push` 配方正文。
{
  const offenders = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name === 'SKILL.md' && read(path.relative(root, p)).includes('git stash push')) {
        offenders.push(path.relative(root, p).split(path.sep).join('/'));
      }
    }
  };
  walk(path.join(root, 'skills'));
  check('stash-recipe-only-in-rework-human-clean',
    offenders.length === 1 && offenders[0] === 'skills/rework-human-clean/SKILL.md',
    JSON.stringify(offenders));
}

// ② 单源 ②：成功判据闭集（退出码 ∧ 路径状态变化断言）与失败即停。
{
  const src = read('skills/rework-human-clean/SKILL.md');
  check('single-source-exit-code-criterion', src.includes('退出码') && src.includes('stash 命令**确认成功退出后方可**继续后续步骤'));
  check('single-source-path-state-assertion', src.includes('`git stash list`') && src.includes('目标路径已离开工作树'));
  check('single-source-stop-on-unconfirmed', src.includes('无法确认') && src.includes('停止') && src.includes('禁止继续'));
  check('single-source-literal-pathspec', src.includes(':(literal)'));
}

// ③ 四处副本改为指针：不含 git stash push，含对 rework-human-clean 的引用。
for (const rel of ['skills/plan-file-first/SKILL.md', 'skills/zcode-plan-first/SKILL.md']) {
  const src = read(rel);
  check(rel + '-no-stash-push-body', !src.includes('git stash push'));
  check(rel + '-pointer-to-single-source', src.includes('rework-human-clean') && src.includes('清理配方'));
}

console.log('stash-recipe-single-source-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
