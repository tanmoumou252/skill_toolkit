// checks/publish-products-selftest.mjs — publish-products.mjs 契约测试（Red-Light）。
// 断言名与攻击面台账逐字对齐：publish-missing-deliverable-failclosed /
//   publish-refuses-non-dev-source / publish-refuses-unregistered-target / publish-positive-copy。
// 期望值由行为契约推导，不抄录实现。零外部依赖。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { publish } from './publish-products.mjs';

const sha256hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// dev 源信任根标记与 publishOnce 缺省 devMarker 同源：dev-only 且不在交付集。
const SENTINEL = 'checks/run.mjs';
// 修复轮：os.tmpdir() 的祖先可能含符号链接（如 macOS /var → /private/var），
//   会触发生产校验的祖先收容拒绝；夹具统一锚定真实路径的 tmp 根。
//   负例中显式创建的符号链接夹具不受影响（仍用其构造的链接形态）。
const TMP = fs.realpathSync(os.tmpdir());
function mkTree(files) {
  const root = fs.mkdtempSync(path.join(TMP, 'publish-fixture-'));
  for (const rel of files) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, 'x');
  }
  return root;
}
const SMALL = ['mcp/ledger-scan-core.cjs', 'LICENSE'];

// 1) 缺件 fail-closed
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const rejectedPaths = (res.rejected || []).map((r) => r.path);
  check('publish-missing-deliverable-failclosed', res.ok === false && rejectedPaths.includes('mcp/ledger-scan-core.cjs'), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 2) 非 dev 源拒绝
{
  const dev = mkTree(SMALL);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-refuses-non-dev-source', res.ok === false && (res.rejected || []).some((r) => r.reason === 'non-dev-source'), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 3) 未登记目标拒绝
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'random-dir'); fs.mkdirSync(tgt, { recursive: true });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-refuses-unregistered-target', res.ok === false && (res.rejected || []).some((r) => r.reason === 'unregistered-target'), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 4) 正例：复制成功
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-positive-copy', res.ok === true && fs.existsSync(path.join(tgt, 'mcp/ledger-scan-core.cjs')), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 5) 首轮写 PRODUCTS-MANIFEST.json（provenance + 每件 sha256 基线）
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const manPath = path.join(tgt, 'PRODUCTS-MANIFEST.json');
  const man = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : null;
  const entry = man && Array.isArray(man.deliverables) ? man.deliverables.find((d) => d.path === 'mcp/ledger-scan-core.cjs') : null;
  const entryOk = entry && entry.sha256 === sha256hex('x') && typeof man.timestamp === 'string';
  check('publish-manifest-written', res.ok === true && Boolean(entryOk), JSON.stringify({ res, man }));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 6) 手改 main → 二次投影 fail-closed（non-dev-source）且保留手改字节、不写任何文件
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL }); // 首轮建基线
  const targetFile = path.join(tgt, 'mcp/ledger-scan-core.cjs');
  fs.writeFileSync(targetFile, 'hand-edited-main');
  const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const preserved = fs.readFileSync(targetFile, 'utf8') === 'hand-edited-main';
  check('publish-manual-main-edit-refused', res2.ok === false && (res2.rejected || []).some((r) => r.reason === 'non-dev-source') && preserved, JSON.stringify({ res2, preserved }));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 7) dev 前进而 main 未手改 → 二次投影应用新字节并更新 manifest sha256
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL }); // 首轮建基线
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v2');
  const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const applied = fs.readFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'utf8') === 'v2';
  const manPath = path.join(tgt, 'PRODUCTS-MANIFEST.json');
  const man = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : null;
  const entry = man && Array.isArray(man.deliverables) ? man.deliverables.find((d) => d.path === 'mcp/ledger-scan-core.cjs') : null;
  check('publish-threeway-dev-change-applied', res2.ok === true && applied && Boolean(entry) && entry.sha256 === sha256hex('v2'), JSON.stringify({ res2, applied, entry }));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 8) 幂等：dev 未变 → 二次投影不重写（written 为空）
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-idempotent-no-rewrite', res2.ok === true && Array.isArray(res2.written) && res2.written.length === 0, JSON.stringify(res2));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 9) manifest 结构非法 → manifest-invalid 拒发（不得静默降级为首轮触发基线重置）
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), '{ "deliverables": "not-an-array" }', 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-manifest-invalid-rejected', res.ok === false && (res.rejected || []).some((r) => r.reason === 'manifest-invalid'), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 9b) manifest 摘要非有效 SHA-256 形态 → manifest-sha-invalid:<坏路径> 拒发（区别于结构非法，
//     零写入；reason 点名首个坏登记路径）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [{ path: 'mcp/ledger-scan-core.cjs', sha256: 'zz' }] }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-manifest-sha-invalid-rejected', res.ok === false && (res.rejected || []).some((r) => String(r.reason || '').startsWith('manifest-sha-invalid') && String(r.reason).includes('mcp/ledger-scan-core.cjs')) && !fs.existsSync(path.join(tgt, 'mcp')), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 9c) 非法摘要形态族（大写 64 位／63 位截断／65 位超长／含非 hex 字符）→ 全部拒发
//   （本仓 sha256() 产物为小写 64 位，判定大小写与长度敏感）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const forms = [sha256hex('x').toUpperCase(), sha256hex('x').slice(0, 63), sha256hex('x') + '0', 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'];
  let allRejected = true;
  for (const sha of forms) {
    fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [{ path: 'mcp/ledger-scan-core.cjs', sha256: sha }] }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    if (!(res.ok === false && (res.rejected || []).some((r) => String(r.reason || '').startsWith('manifest-sha-invalid')))) allRejected = false;
  }
  check('publish-manifest-sha-uppercase-rejected', allRejected, 'forms=' + forms.length);
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 9e) manifest 路径被目录占位（不可读）→ manifest-unreadable:<code> 独立 reason，
//   与结构非法/摘要无效/真缺失四态可区分；真缺失仍走首发（既有正对照承载）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.mkdirSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'));
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-manifest-unreadable-rejected', res.ok === false && (res.rejected || []).some((r) => String(r.reason || '').startsWith('manifest-unreadable')), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 10) dev 源含链接交付件 → source-link 拒发（不读取/不投影链接目标）
//   死测修复：夹具不预建 LICENSE（预建使 symlinkSync 必然 EEXIST、catch 吞掉错误码 →
//   SKIP 死测）；SKIP 仅限明确权限限制错误码（EPERM/EACCES/ENOSYS），其余错误码（含 EEXIST）判 FAIL。
{
  const dev = mkTree([SENTINEL, 'mcp/ledger-scan-core.cjs']);
  const outside = fs.mkdtempSync(path.join(TMP, 'publish-outside-'));
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'S');
  let linked = false;
  let unexpectedLinkError = null;
  try { fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dev, 'LICENSE'), 'file'); linked = true; }
  catch (e) {
    const c = String((e && e.code) || e);
    if (c !== 'EPERM' && c !== 'EACCES' && c !== 'ENOSYS') unexpectedLinkError = c;
  }
  if (linked) {
    const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
    check('publish-source-link-rejected', res.ok === false && (res.rejected || []).some((r) => r.reason === 'source-link' && r.path === 'LICENSE'), JSON.stringify(res));
    fs.rmSync(base, { recursive: true, force: true });
  } else if (unexpectedLinkError !== null) {
    failures += 1;
    console.log('FAIL publish-source-link-rejected unexpected-symlink-error ' + unexpectedLinkError);
  } else {
    console.log('SKIP publish-source-link-rejected (file symlink 创建权限不可用)');
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true });
}

// 11) 首投创建：manifest 在场但新交付物未登记且目标不存在 → 允许创建（首投是合法 dev 前进）
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(dev, 'LICENSE'), 'L');
  const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'LICENSE'] });
  check('publish-first-round-new-file-created', res2.ok === true && (res2.written || []).includes('LICENSE') && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'L', JSON.stringify(res2));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 12) journal 重试放行：发布器中断残留（目标=dev 字节、journal 登记同摘要）→ 放行并完成投影；journal 用后即删
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v2');
  // 模拟中断：发布器已写入 dev 字节但 manifest 未更新——目标为 v2、prevSha 仍为 'x'。
  fs.writeFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'v2');
  fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
    planned: ['mcp/ledger-scan-core.cjs'],
    sha256: { 'mcp/ledger-scan-core.cjs': sha256hex('v2') },
  }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
  const entry = man.deliverables.find((d) => d.path === 'mcp/ledger-scan-core.cjs');
  check('publish-journal-retry-allows', res.ok === true && entry && entry.sha256 === sha256hex('v2') && !fs.existsSync(path.join(tgt, '.publish-journal.json')), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 12b) journal 外手改仍拒（journal 不放宽非发布器路径）
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v2');
  fs.writeFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'v2');
  // 无 journal → 维持 non-dev-source 拒绝。
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-without-journal-still-refuses', res.ok === false && (res.rejected || []).some((r) => r.reason === 'non-dev-source'), JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 13) 退役：未改 → 目标删除 + manifest 无记录；已改 → retired-modified 拒绝 + 保留
//   （退役目标用 LICENSE——普通交付件，通用退役语义直测；分歧面退役排除分支已随清单收缩不可达）
{
  const RETIRE = ['mcp/ledger-scan-core.cjs', 'LICENSE'];
  const dev = mkTree([SENTINEL, ...SMALL, 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: RETIRE });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs'] });
  const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
  check('publish-retired-unmodified-deleted',
    res.ok === true && !fs.existsSync(path.join(tgt, 'LICENSE')) && !man.deliverables.some((d) => d.path === 'LICENSE'),
    JSON.stringify(res));
  // 已改形态：重建基线后手改退役目标 → 拒绝且保留。
  const base2 = mkTree([]); const tgt2 = path.join(base2, 'products'); fs.mkdirSync(tgt2, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt2, deliverables: RETIRE });
  fs.writeFileSync(path.join(tgt2, 'LICENSE'), 'hand-edited');
  const res2 = publish({ devRoot: dev, targetRoot: tgt2, deliverables: ['mcp/ledger-scan-core.cjs'] });
  check('publish-retired-modified-refused', res2.ok === false && (res2.rejected || []).some((r) => r.reason === 'retired-modified' && r.path === 'LICENSE') && fs.readFileSync(path.join(tgt2, 'LICENSE'), 'utf8') === 'hand-edited', JSON.stringify(res2));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(base2, { recursive: true, force: true });
}

// 14) 目标树内预建 symlink/junction 父目录 → 拒绝且不写盘外
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const outside = fs.mkdtempSync(path.join(TMP, 'publish-target-out-'));
  fs.writeFileSync(path.join(outside, 'probe.txt'), 'P');
  let linked = false;
  try { fs.symlinkSync(outside, path.join(tgt, 'mcp'), 'junction'); linked = true; } catch { /* 无权限降级 */ }
  if (!linked) {
    console.log('SKIP publish-target-ancestor-link-rejected (junction 创建权限不可用)');
  } else {
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    check('publish-target-ancestor-link-rejected',
      res.ok === false && (res.rejected || []).some((r) => String(r.reason).includes('target-ancestor-link'))
        && !fs.existsSync(path.join(outside, 'ledger-scan-core.cjs')),
      JSON.stringify(res));
    fs.rmSync(tgt, { recursive: true, force: true });
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true });
}

// 15) 二象分歧清单收缩：DELIVERABLES ∩ ALLOW_DIFF = ∅（交叉导入）；ALLOW_DIFF 仅 .gitignore——
//     目标侧独立 .gitignore 不被触碰（bootstrap 落位、禁投影覆盖）
{
  const { ALLOW_DIFF } = await import('./branch-parity.mjs');
  const { DELIVERABLES } = await import('./publish-products.mjs');
  const norm = (p) => p.replace(/\/+$/, '');
  const intersection = DELIVERABLES.map(norm).filter((p) => ALLOW_DIFF.has(p));
  check('publish-deliverables-disjoint-allowdiff', intersection.length === 0, 'intersection=' + JSON.stringify(intersection));
  // 单一权威源：二象分歧文件清单唯一存在于 publish-products.mjs 的 DIVERGENT_FILES，
  //   branch-parity 的 ALLOW_DIFF 是其再导出别名（同一对象引用）——双处声明曾靠本夹具防漂移，
  //   收敛单源后引用同一性即漂移防护（任何一侧另立字面量都会断开引用同一性）。
  const { DIVERGENT_FILES } = await import('./publish-products.mjs');
  check('publish-divergent-single-source-identity', ALLOW_DIFF === DIVERGENT_FILES, 'ALLOW_DIFF must be the same object as DIVERGENT_FILES (single source)');
  const bpSrc = fs.readFileSync(new URL('./branch-parity.mjs', import.meta.url), 'utf8');
  check('branch-parity-no-local-alldiff-literal', !/ALLOW_DIFF = new Set\(\[/.test(bpSrc), 'branch-parity must not re-declare a local ALLOW_DIFF literal');
  // 行为面：products 侧存在与 dev 不同的 .gitignore → publish（交付集不含 .gitignore）后
  //   目标内容不被触碰、written 不含、manifest 无条目。
  const dev = mkTree([SENTINEL, ...SMALL]);
  fs.writeFileSync(path.join(dev, '.gitignore'), 'DEV-GITIGNORE');
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, '.gitignore'), 'MAIN-GITIGNORE-INDEPENDENT');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [SENTINEL, ...SMALL] });
  const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
  check('publish-divergent-gitignore-untouched',
    res.ok === true && fs.readFileSync(path.join(tgt, '.gitignore'), 'utf8') === 'MAIN-GITIGNORE-INDEPENDENT'
      && !(res.written || []).includes('.gitignore') && !man.deliverables.some((d) => d.path === '.gitignore'),
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 15b) 派生行为：README 标记剥离投影（整行对＋行中内联对）——publish 落盘字节＝剥离版；
//      manifest sha＝剥离版 sha256；未闭合标记 → publish 拒绝（throw 捕获）；注册剥离件
//      零标记 → throw marker-missing（fail-loud，标记被误删时静默 no-op 会让 main 得 dev 完整版）。
{
  const README_WITH_MARKERS = [
    '# 标题',
    '<!-- PRODUCTS-STRIP:BEGIN -->',
    '## 编译产物（重要）',
    'dev-only section',
    '<!-- PRODUCTS-STRIP:END -->',
    '尾段 <!-- PRODUCTS-STRIP:BEGIN -->dev-inline<!-- PRODUCTS-STRIP:END --> 续后。',
    '',
  ].join('\n');
  const README_STRIPPED = ['# 标题', '尾段  续后。', ''].join('\n');
  const mkDev = () => {
    const dev = mkTree([SENTINEL, ...SMALL]);
    fs.writeFileSync(path.join(dev, 'README.md'), README_WITH_MARKERS, 'utf8');
    return dev;
  };
  const dev = mkDev();
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [SENTINEL, ...SMALL, 'README.md'] });
  const written = res.ok ? fs.readFileSync(path.join(tgt, 'README.md'), 'utf8') : null;
  check('publish-derived-readme-stripped',
    res.ok === true && written === README_STRIPPED,
    JSON.stringify(res) + ' written=' + JSON.stringify(written));
  const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
  const entry = man.deliverables.find((d) => d.path === 'README.md');
  check('publish-derived-readme-manifest-sha',
    !!entry && entry.sha256 === sha256hex(README_STRIPPED),
    JSON.stringify(entry));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  // 未闭合标记 → publish 拒绝（throw 捕获，fail-loud）。
  const devUnclosed = mkDev();
  fs.writeFileSync(path.join(devUnclosed, 'README.md'), '前段\n<!-- PRODUCTS-STRIP:BEGIN -->\n未闭合\n', 'utf8');
  const baseUnclosed = mkTree([]); const tgtUnclosed = path.join(baseUnclosed, 'products'); fs.mkdirSync(tgtUnclosed, { recursive: true });
  let threwUnclosed = null;
  try { publish({ devRoot: devUnclosed, targetRoot: tgtUnclosed, deliverables: [SENTINEL, ...SMALL, 'README.md'] }); }
  catch (e) { threwUnclosed = String((e && e.message) || e); }
  check('publish-derived-unclosed-marker-throws',
    threwUnclosed !== null && /PRODUCTS-STRIP/.test(threwUnclosed),
    'threw=' + String(threwUnclosed));
  fs.rmSync(devUnclosed, { recursive: true, force: true }); fs.rmSync(baseUnclosed, { recursive: true, force: true });
  // 注册剥离件零标记 → throw marker-missing。
  const devNoMarker = mkTree([SENTINEL, ...SMALL]);
  fs.writeFileSync(path.join(devNoMarker, 'README.md'), '# 无标记\n', 'utf8');
  const baseNoMarker = mkTree([]); const tgtNoMarker = path.join(baseNoMarker, 'products'); fs.mkdirSync(tgtNoMarker, { recursive: true });
  let threwNoMarker = null;
  try { publish({ devRoot: devNoMarker, targetRoot: tgtNoMarker, deliverables: [SENTINEL, ...SMALL, 'README.md'] }); }
  catch (e) { threwNoMarker = String((e && e.message) || e); }
  check('publish-derived-marker-missing-throws',
    threwNoMarker !== null && /marker-missing/.test(threwNoMarker),
    'threw=' + String(threwNoMarker));
  fs.rmSync(devNoMarker, { recursive: true, force: true }); fs.rmSync(baseNoMarker, { recursive: true, force: true });
}

// 16) 通用退役语义（分歧排除面收缩后退役排除分支不可达——登记为已知覆盖缺口）：
//     manifest 中的 LICENSE 条目在交付集移除后，目标侧已被手改的副本不被静默删除——
//     retired-modified 拒发并保留目标字节（期望值由通用退役契约推导）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  // 先以含 LICENSE 的清单建基线（模拟 manifest 中已存在 LICENSE 条目）。
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(tgt, 'LICENSE'), 'MAIN-EDITED');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs'] });
  check('publish-retired-untracked-not-deleted',
    res.ok === false && (res.rejected || []).some((r) => r.path === 'LICENSE' && r.reason === 'retired-modified')
      && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'MAIN-EDITED',
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

function journalFailureSnapshot(updateKept) {
  const kept = 'mcp/ledger-scan-core.cjs';
  const dev = mkTree([SENTINEL, kept, 'LICENSE']);
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  try {
    fs.mkdirSync(tgt);
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept, 'LICENSE'] });
    if (!first.ok) throw new Error('invalid publish fixture: ' + JSON.stringify(first));
    const oldManifest = fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8');
    if (updateKept) fs.writeFileSync(path.join(dev, kept), 'updated');
    fs.mkdirSync(path.join(tgt, '.publish-journal.json'));
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    const retained = fs.existsSync(path.join(tgt, 'LICENSE')) && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'x';
    const unchanged = fs.readFileSync(path.join(tgt, kept), 'utf8') === 'x'
      && fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8') === oldManifest;
    return { ok: !res.ok && res.rejected.some((r) => r.reason.startsWith('journal-write-failed:')) && retained && unchanged, res, retained, unchanged };
  } finally {
    fs.rmSync(dev, { recursive: true, force: true });
    fs.rmSync(base, { recursive: true, force: true });
  }
}
{
  const mixed = journalFailureSnapshot(true);
  check('publish-journal-failure-preserves-retired', mixed.ok, JSON.stringify(mixed));
  const only = journalFailureSnapshot(false);
  check('publish-retire-only-requires-journal', only.ok, JSON.stringify(only));
}
function interruptedPublish(failManifest) {
  const kept = 'mcp/ledger-scan-core.cjs';
  const dev = mkTree([SENTINEL, kept, 'LICENSE']);
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  const originalRename = fs.renameSync;
  try {
    fs.mkdirSync(tgt);
    const initial = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept, 'LICENSE'] });
    if (!initial.ok) throw new Error('invalid publish fixture: ' + JSON.stringify(initial));
    fs.writeFileSync(path.join(dev, kept), 'v2');
    const stopAt = path.resolve(tgt, failManifest ? 'PRODUCTS-MANIFEST.json' : kept);
    let entered = false;
    fs.renameSync = (src, dst) => {
      if (path.resolve(dst) === stopAt) { entered = true; throw new Error('fixture-write-interrupted'); }
      return originalRename(src, dst);
    };
    const stopped = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    fs.renameSync = originalRename;
    const journalFile = path.join(tgt, '.publish-journal.json');
    const saved = fs.existsSync(journalFile) ? JSON.parse(fs.readFileSync(journalFile, 'utf8')) : {};
    const beforeRetry = fs.existsSync(path.join(tgt, 'LICENSE'));
    const retried = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    const finalManifest = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
    const retiredEvidence = saved.retired?.LICENSE;
    const retiredBaseline = retiredEvidence && typeof retiredEvidence === 'object'
      ? retiredEvidence.baseline : retiredEvidence;
    return entered && !stopped.ok && retiredBaseline === sha256hex('x') && beforeRetry === !failManifest
      && retried.ok && fs.readFileSync(path.join(tgt, kept), 'utf8') === 'v2' && !fs.existsSync(path.join(tgt, 'LICENSE'))
      && !fs.existsSync(journalFile) && !finalManifest.deliverables.some((d) => d.path === 'LICENSE');
  } finally {
    fs.renameSync = originalRename;
    fs.rmSync(dev, { recursive: true, force: true });
    fs.rmSync(base, { recursive: true, force: true });
  }
}
check('publish-write-failure-before-retirement', interruptedPublish(false));
check('publish-manifest-failure-retries-retirement', interruptedPublish(true));
{
  const { DELIVERABLES } = await import('./publish-products.mjs');
  const names = ['README.md', 'mcp/README.md'];
  const leaves = DELIVERABLES.map((rel) => rel.endsWith('/') ? rel + 'fixture.txt' : rel);
  const dev = mkTree([...new Set([SENTINEL, ...leaves, ...names, '.gitignore'])]);
  // 根 package.json 与 mcp/package.json 均为受管投影件（进管线改写，JSON 解析失败
  // fail-loud）——夹具逐叶 'x' 占位对二者非法，覆写为最小合法包内容。
  fs.writeFileSync(path.join(dev, 'package.json'), JSON.stringify({ name: 'fixture-root', scripts: { docs: 'echo docs' } }, null, 2) + '\n');
  fs.writeFileSync(path.join(dev, 'mcp', 'package.json'), JSON.stringify({ name: 'fixture-mcp', scripts: { webui: 'node webui.js' } }, null, 2) + '\n');
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  const derived = {};
  try {
    fs.mkdirSync(path.join(tgt, 'mcp'), { recursive: true });
    // 根 README/mcp-README 为注册剥离件（零标记 fail-loud）：dev 侧整行对包裹、products 侧
    //   旧手工副本被投影派生版覆盖（分歧清单收缩后的新语义）。
    for (const rel of names) {
      derived[rel] = 'derived:' + rel + '\n';
      fs.writeFileSync(path.join(dev, rel), '<!-- PRODUCTS-STRIP:BEGIN -->\ndev-only-notes\n<!-- PRODUCTS-STRIP:END -->\n' + derived[rel]);
      fs.writeFileSync(path.join(tgt, rel), 'main:' + rel);
    }
    fs.writeFileSync(path.join(dev, '.gitignore'), 'DEV-GITIGNORE');
    fs.writeFileSync(path.join(tgt, '.gitignore'), 'MAIN-GITIGNORE-INDEPENDENT');
    const res = publish({ devRoot: dev, targetRoot: tgt });
    const manifestPath = path.join(tgt, 'PRODUCTS-MANIFEST.json');
    const man = res.ok && fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
    check('publish-default-webui-state-installed', res.ok === true && !!man &&
      man.deliverables.some((d) => d.path === 'mcp/webui-state.js') && fs.existsSync(path.join(tgt, 'mcp/webui-state.js')));
    check('publish-default-path-readmes-projected-derived', res.ok === true && !!man && Array.isArray(man.deliverables)
      && res.written.includes('mcp/ledger-scan-core.cjs') && man.deliverables.some((d) => d.path === 'mcp/ledger-scan-core.cjs')
      && names.every((rel) => fs.readFileSync(path.join(tgt, rel), 'utf8') === derived[rel]
        && res.written.includes(rel) && man.deliverables.some((d) => d.path === rel)), JSON.stringify(res));
    check('publish-default-path-gitignore-untouched', res.ok === true && !!man && Array.isArray(man.deliverables)
      && fs.readFileSync(path.join(tgt, '.gitignore'), 'utf8') === 'MAIN-GITIGNORE-INDEPENDENT'
      && !(res.written || []).includes('.gitignore') && !man.deliverables.some((d) => d.path === '.gitignore'), JSON.stringify(res));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true });
    fs.rmSync(base, { recursive: true, force: true });
  }
}
{
  const dev = mkTree([SENTINEL, ...SMALL, 'LICENSE']);
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  try {
    fs.mkdirSync(tgt);
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    if (!first.ok) throw new Error('fixture initialization failed');
    const manifest = path.join(tgt, 'PRODUCTS-MANIFEST.json');
    const before = fs.readFileSync(manifest, 'utf8');
    const target = path.join(tgt, 'LICENSE');
    fs.writeFileSync(target, 'local text');
    const conflict = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'LICENSE'] });
    check('publish-unregistered-content-preserved', !conflict.ok && conflict.rejected.some((x) => x.path === 'LICENSE' && x.reason === 'non-dev-source') &&
      fs.readFileSync(target, 'utf8') === 'local text' && fs.readFileSync(manifest, 'utf8') === before && !fs.existsSync(path.join(tgt, '.publish-journal.json')));
    const bytes = fs.readFileSync(path.join(dev, 'LICENSE'));
    fs.writeFileSync(target, bytes);
    const journal = path.join(tgt, '.publish-journal.json');
    fs.writeFileSync(journal, JSON.stringify({ planned: ['LICENSE'], sha256: { LICENSE: sha256hex(bytes) } }));
    const equal = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'LICENSE'] });
    check('publish-registers-equal-content', equal.ok && !equal.written.includes('LICENSE') && !fs.existsSync(journal) &&
      JSON.parse(fs.readFileSync(manifest, 'utf8')).deliverables.some((d) => d.path === 'LICENSE' && d.sha256 === sha256hex(bytes)));
  } finally { fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(dev, { recursive: true, force: true }); }
}
// 12c) journal 重试要求目标摘要在场一致：登记于 journal 的文件被手改 → 保留手改并拒绝（不再当「发布器重试」静默覆盖）
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v2');
  // 模拟中断后手改：目标既非 manifest 基线（'x'）也非 dev/journal 摘要（'v2'）——人工编辑态。
  fs.writeFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'manual-edit');
  fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
    planned: ['mcp/ledger-scan-core.cjs'],
    sha256: { 'mcp/ledger-scan-core.cjs': sha256hex('v2') },
  }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const kept = fs.readFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'utf8') === 'manual-edit';
  check('publish-journal-retry-requires-target-sha', res.ok === false && (res.rejected || []).some((r) => r.reason === 'non-dev-source') && kept, JSON.stringify(res) + ' kept=' + kept);
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 12d) 未登记新件中断写入（目标=journal 登记字节、dev 其后前进）→ journal 归属恢复放行，
//      以当前 dev 字节重计划并登记新基线；journal 用后即删。
{
  const dev = mkTree([SENTINEL, ...SMALL, 'LICENSE']);
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  try {
    fs.mkdirSync(tgt);
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    if (!first.ok) throw new Error('fixture initialization failed');
    // 模拟中断发布：LICENSE 已写入目标 v1 字节、journal 登记、manifest 未更新、dev 已前进 v2。
    const v1 = Buffer.from('license-v1');
    fs.writeFileSync(path.join(tgt, 'LICENSE'), v1);
    fs.writeFileSync(path.join(dev, 'LICENSE'), 'license-v2');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: ['LICENSE'], sha256: { LICENSE: sha256hex(v1) },
    }), 'utf8');
    const recovered = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'LICENSE'] });
    const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
    check('publish-unregistered-journal-recovers-dev-advance',
      recovered.ok === true && (recovered.written || []).includes('LICENSE')
      && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'license-v2'
      && man.deliverables.some((d) => d.path === 'LICENSE' && d.sha256 === sha256hex('license-v2'))
      && !fs.existsSync(path.join(tgt, '.publish-journal.json')), JSON.stringify(recovered));
  } finally { fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(dev, { recursive: true, force: true }); }
}
// 12e) journal 摘要与目标字节不符反证（中断后又被人改）→ 拒发并保留人工字节。
{
  const dev = mkTree([SENTINEL, ...SMALL, 'LICENSE']);
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  try {
    fs.mkdirSync(tgt);
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    if (!first.ok) throw new Error('fixture initialization failed');
    fs.writeFileSync(path.join(tgt, 'LICENSE'), 'manual-license');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: ['LICENSE'], sha256: { LICENSE: sha256hex('license-v1') },
    }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'LICENSE'] });
    check('publish-unregistered-journal-mismatch-preserved',
      res.ok === false && (res.rejected || []).some((x) => x.path === 'LICENSE' && x.reason === 'non-dev-source')
      && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'manual-license', JSON.stringify(res));
  } finally { fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(dev, { recursive: true, force: true }); }
}
// 12g) journal.sha256 与目标字节相符但该件不在 journal.planned → 归属未证明，
//   拒发并保留（谓词 planned 段的 fail-closed 反例）。
{
  const dev = mkTree([SENTINEL, ...SMALL, 'LICENSE']);
  const base = mkTree([]);
  const tgt = path.join(base, 'products');
  try {
    fs.mkdirSync(tgt);
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    if (!first.ok) throw new Error('fixture initialization failed');
    fs.writeFileSync(path.join(tgt, 'LICENSE'), 'license-v1');
    fs.writeFileSync(path.join(dev, 'LICENSE'), 'license-v2');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [], sha256: { LICENSE: sha256hex('license-v1') },
    }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'LICENSE'] });
    check('publish-unregistered-journal-planned-absent-refused',
      res.ok === false && (res.rejected || []).some((x) => x.path === 'LICENSE' && x.reason === 'non-dev-source')
      && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'license-v1', JSON.stringify(res));
  } finally { fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(dev, { recursive: true, force: true }); }
}

// 14b) 退役读取错误记账：非 ENOENT 读取错误（路径被文件挡道等）→ retired-read-failed 拒绝，不再静默当「目标不在场」
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
  if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
  const manPath = path.join(tgt, 'PRODUCTS-MANIFEST.json');
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
  man.deliverables.push({ path: 'blocked-dir', sha256: sha256hex('never-matches') });
  fs.writeFileSync(manPath, JSON.stringify(man, null, 2) + '\n', 'utf8');
  fs.mkdirSync(path.join(tgt, 'blocked-dir'));
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
  const faulted = (res.rejected || []).some((r) => typeof r.reason === 'string' && r.reason.startsWith('retired-read-failed:'));
  check('publish-retired-read-fault-rejected', res.ok === false && faulted, JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 14c) manifest 路径收容：'../' 条目解析越出 products 根 → manifest-path-unsafe 拒发，根外文件原样保留
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const evil = path.join(base, 'evil.txt'); fs.writeFileSync(evil, 'precious');
  const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
  if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
  const manPath = path.join(tgt, 'PRODUCTS-MANIFEST.json');
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
  man.deliverables.push({ path: '../evil.txt', sha256: sha256hex('precious') });
  fs.writeFileSync(manPath, JSON.stringify(man, null, 2) + '\n', 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
  const kept = fs.readFileSync(evil, 'utf8') === 'precious';
  check('publish-manifest-path-unsafe-rejected', res.ok === false && (res.rejected || []).some((r) => r.reason === 'manifest-path-unsafe:../evil.txt') && kept, JSON.stringify(res) + ' kept=' + kept);
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 14d) targetRoot 真身校验：既有目标根为符号链接/junction → target-root-symlink 拒发，链接目标零写入
{
  const dev = mkTree([SENTINEL, 'README.md']);
  const base = mkTree([]);
  const real = path.join(base, 'real-products'); fs.mkdirSync(real);
  const link = path.join(base, 'link-products');
  let made = false;
  try { fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir'); made = true; }
  catch (e) { const c = e && e.code; if (c !== 'EPERM' && c !== 'EACCES') throw e; /* 仅平台权限错误降级 SKIP */ }
  if (!made) {
    console.log('SKIP publish-target-root-symlink-rejected (symlink unsupported)');
  } else {
    const res = publish({ devRoot: dev, targetRoot: link, deliverables: [] });
    const untouched = !fs.existsSync(path.join(real, 'PRODUCTS-MANIFEST.json'));
    check('publish-target-root-symlink-rejected', res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-root-symlink') && untouched, JSON.stringify(res) + ' untouched=' + untouched);
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 15) 目标侧祖先收容预检先于退役/目标/manifest 的字节读取。
{
  const dev = mkTree([SENTINEL, 'mcp/ledger-scan-core.cjs']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const outside = mkTree(['mcp/ledger-scan-core.cjs']);
  fs.writeFileSync(path.join(outside, 'mcp', 'ledger-scan-core.cjs'), 'precious');
  const link = path.join(tgt, 'mcp');
  let made = false;
  try { fs.symlinkSync(path.join(outside, 'mcp'), link, process.platform === 'win32' ? 'junction' : 'dir'); made = true; }
  catch (e) { const c = e && e.code; if (c !== 'EPERM' && c !== 'EACCES') throw e; }
  if (!made) {
    console.log('SKIP publish-target-read-preflight-rejects-before-read (symlink unsupported)');
  } else {
    const origRead = fs.readFileSync;
    const reads = [];
    fs.readFileSync = function (...a) { reads.push(String(a[0])); return origRead.apply(this, a); };
    let res;
    try { res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs'] }); }
    finally { fs.readFileSync = origRead; }
    const untouched = fs.readFileSync(path.join(outside, 'mcp', 'ledger-scan-core.cjs'), 'utf8') === 'precious';
    check('publish-target-read-preflight-rejects-before-read',
      res.ok === false && (res.rejected || []).some((r) => String(r.reason).startsWith('target-ancestor-link'))
        && !reads.some((p) => p.includes('ledger-scan-core.cjs') || p.includes('PRODUCTS-MANIFEST.json')) && untouched,
      'reads=' + JSON.stringify(reads) + ' res=' + JSON.stringify(res));
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}

// 16) 首建目标根的既存父段为 junction → 拒发且外侧零落点。
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]);
  const outside = mkTree([]);
  const link = path.join(base, 'link-parent');
  let made = false;
  try { fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir'); made = true; }
  catch (e) { const c = e && e.code; if (c !== 'EPERM' && c !== 'EACCES') throw e; }
  if (!made) {
    console.log('SKIP publish-target-root-parent-symlink-rejected (symlink unsupported)');
  } else {
    const tgt = path.join(link, 'products');
    const before = fs.readdirSync(outside).sort().join(',');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
    const after = fs.readdirSync(outside).sort().join(',');
    check('publish-target-root-parent-symlink-rejected',
      res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-root-parent-symlink')
        && !fs.existsSync(path.join(outside, 'products')) && before === after,
      JSON.stringify(res) + ' before=' + before + ' after=' + after);
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}

// 17) manifest 登记退役候选的祖先 junction → 预检先于读取拒绝。
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const outside = mkTree(['skills/old/fixture.txt']);
  fs.writeFileSync(path.join(outside, 'skills', 'old', 'fixture.txt'), 'precious');
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [{ path: 'skills/old/fixture.txt', sha256: sha256hex('precious') }] }));
  const link = path.join(tgt, 'skills');
  let made = false;
  try { fs.symlinkSync(path.join(outside, 'skills'), link, process.platform === 'win32' ? 'junction' : 'dir'); made = true; }
  catch (e) { const c = e && e.code; if (c !== 'EPERM' && c !== 'EACCES') throw e; }
  if (!made) {
    console.log('SKIP publish-retired-candidate-preflight-before-read (symlink unsupported)');
  } else {
    const origRead = fs.readFileSync;
    const reads = [];
    fs.readFileSync = function (...a) { reads.push(String(a[0])); return origRead.apply(this, a); };
    let res;
    try { res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] }); }
    finally { fs.readFileSync = origRead; }
    check('publish-retired-candidate-preflight-before-read',
      res.ok === false && (res.rejected || []).some((r) => r.path === 'skills/old/fixture.txt' && r.reason === 'target-ancestor-link')
        && !reads.some((p) => p.includes('fixture.txt')),
      'reads=' + JSON.stringify(reads) + ' res=' + JSON.stringify(res));
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}

// 18) 过修防钉（出生即绿，过修防钉硬约束）：无 .git 既有根延续申报最小身份——非空目录放行。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, 'junk.txt'), 'x');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-root-no-git-legacy-allowed', res.ok === true, JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 19) 判据 a：.git 目录 + HEAD=products → 放行（防回归钉；出生即绿，补强后须仍放行）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.mkdirSync(path.join(tgt, '.git'));
  fs.writeFileSync(path.join(tgt, '.git', 'HEAD'), 'ref: refs/heads/products\n');
  fs.writeFileSync(path.join(tgt, 'junk.txt'), 'x');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-root-products-worktree-allowed', res.ok === true, JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 20) 边界：分支 products-experiment 不得被误判为 products（逐字串比较）→ 拒（红）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.mkdirSync(path.join(tgt, '.git'));
  fs.writeFileSync(path.join(tgt, '.git', 'HEAD'), 'ref: refs/heads/products-experiment\n');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-wrong-branch-rejected',
    res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-not-products-branch'),
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 21) 判据 b：.git 文件 gitdir: 指针形态（链接 worktree）→ 放行（出生即绿）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const gitdir = path.join(base, 'gitdir-fixture'); fs.mkdirSync(gitdir, { recursive: true });
  fs.writeFileSync(path.join(gitdir, 'HEAD'), 'ref: refs/heads/products\n');
  fs.writeFileSync(path.join(tgt, '.git'), 'gitdir: ' + gitdir.split(path.sep).join('/') + '\n');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-root-gitdir-file-worktree-allowed', res.ok === true, JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 22) 退化：detached HEAD（纯 40-hex）→ 拒 target-not-products-branch（fail-closed 不猜测；红）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.mkdirSync(path.join(tgt, '.git'));
  fs.writeFileSync(path.join(tgt, '.git', 'HEAD'), 'f10aaa4a0510ee1c75c70208d87caa6bd838f9b4\n');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-detached-head-rejected',
    res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-not-products-branch'),
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 23) 破损注册：.git 文件 gitdir 指向不存在目录 → 拒 target-git-unreadable（破损注册形态；红）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, '.git'), 'gitdir: ' + path.join(base, 'no-such-gitdir').split(path.sep).join('/') + '\n');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-git-broken-rejected',
    res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-git-unreadable'),
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 24) .git 符号链接 → 拒 target-git-link（链接伪造形态；本机 symlink 权限不可用时 SKIP，有权限主机自动生效）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const outside = mkTree([]);
  fs.mkdirSync(path.join(outside, 'gitdir-holder'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'gitdir-holder', 'HEAD'), 'ref: refs/heads/products\n');
  let made = false;
  try { fs.symlinkSync(path.join(outside, 'gitdir-holder'), path.join(tgt, '.git'), process.platform === 'win32' ? 'junction' : 'dir'); made = true; }
  catch (e) { const c = e && e.code; if (c !== 'EPERM' && c !== 'EACCES') throw e; }
  if (!made) {
    console.log('SKIP publish-target-git-link-rejected (symlink unsupported)');
  } else {
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    check('publish-target-git-link-rejected',
      res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-git-link'),
      JSON.stringify(res));
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true });
}
// 25) manifest 身份防回归钉：manifest 在场的非空目录（无 .git）维持放行（既有 case 17 形态同构）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [] }));
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-target-root-manifest-identity-allowed', res.ok === true, JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 26) 大小写重合查重——退役候选与现役交付项仅大小写不同 → 拒发 retired-case-collision，现役字节原样。
//     查重发生在任何目标字节读取之前，判定跨平台一致（大小写敏感卷同样可判）。
{
  const dev = mkTree([SENTINEL, 'mcp/webui.js']);
  fs.writeFileSync(path.join(dev, 'mcp', 'webui.js'), 'active-bytes');
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.mkdirSync(path.join(tgt, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(tgt, 'mcp', 'webui.js'), 'active-bytes');
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [
    { path: 'mcp/webui.js', sha256: sha256hex('active-bytes') },
    { path: 'mcp/Webui.js', sha256: sha256hex('active-bytes') },
  ] }));
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/webui.js'] });
  check('publish-retired-case-collision-refused',
    res.ok === false && (res.rejected || []).some((r) => r.reason === 'retired-case-collision' && r.path === 'mcp/Webui.js')
      && fs.readFileSync(path.join(tgt, 'mcp', 'webui.js'), 'utf8') === 'active-bytes',
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 27) 既有目标根的祖先段为 junction → 拒发 target-root-parent-symlink，外侧零落点。
//     修复前该形态零祖先校验：publish ok:true 且字节落在链接目标（逃逸实证）。
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]);
  const outside = mkTree([]);
  fs.mkdirSync(path.join(outside, 'products'), { recursive: true });
  const link = path.join(base, 'link-parent');
  let made = false;
  try { fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir'); made = true; }
  catch (e) { const c = e && e.code; if (c !== 'EPERM' && c !== 'EACCES') throw e; }
  if (!made) {
    console.log('SKIP publish-existing-root-ancestor-symlink-rejected (symlink unsupported)');
  } else {
    const tgt = path.join(link, 'products');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
    const outsideEntries = fs.readdirSync(outside).sort().join(',');
    check('publish-existing-root-ancestor-symlink-rejected',
      res.ok === false && (res.rejected || []).some((r) => r.reason === 'target-root-parent-symlink')
        && outsideEntries === 'products',
      JSON.stringify(res) + ' outside=' + outsideEntries);
  }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true });
}

// manifest 条目含根内 '..' 段（a/../x）→ manifest-path-ambiguous 拒发且不发生删除：
//   修复前 path.resolve 静默消解内部 '..' 使其过收容闸，prevSha 保留字面键，退役循环经解析
//   读取命中摘要后按 delete 进入 unlink（目标文件被删＝红）。期望值由「歧义拼写 fail-closed」
//   契约推导：拒发 + 目标字节原样保留。
{
  const dev = mkTree([SENTINEL, 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.mkdirSync(path.join(tgt, 'a'), { recursive: true });
  const victim = path.join(tgt, 'x');
  fs.writeFileSync(victim, 'precious');
  const manPath = path.join(tgt, 'PRODUCTS-MANIFEST.json');
  fs.writeFileSync(manPath, JSON.stringify({ deliverables: [{ path: 'a/../x', sha256: sha256hex('precious') }] }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
  const kept = fs.existsSync(victim) && fs.readFileSync(victim, 'utf8') === 'precious';
  check('publish-manifest-ambiguous-dotdot-refused',
    res.ok === false && (res.rejected || []).some((r) => r.reason === 'manifest-path-ambiguous:a/../x') && kept,
    JSON.stringify(res) + ' kept=' + kept);
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 28) manifest 路径为符号链接形态 → 拒绝 manifest-symlink（不再跟随链接读取盘外 manifest）。
// 本机 file symlink 权限不可用（基线 SKIP 同源），以 lstatSync/existsSync 语义注入构造攻击面：
// 仅拦截 manifest 一路径，其余透传。期望推导：契约「目录项存在且为链接即拒」；修复前
// existsSync=false → 静默首发 ok:true ⇒ Red。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const origExists = fs.existsSync; const origLstat = fs.lstatSync;
  const manifestAbs = path.resolve(tgt, 'PRODUCTS-MANIFEST.json');
  try {
    fs.lstatSync = (p, ...rest) => {
      if (path.resolve(String(p)) === manifestAbs) return { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false };
      return origLstat.call(fs, p, ...rest);
    };
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    check('publish-manifest-symlink-rejected',
      res.ok === false && (res.rejected || []).some((r) => r.reason === 'manifest-symlink'), JSON.stringify(res));
  } finally {
    fs.existsSync = origExists; fs.lstatSync = origLstat;
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// 29) 读侧重试：中断后目标保有发布器字节（'v2'）、dev 其后前进（'v3'）→ 登记路径重试放行、
//     以当前 dev 字节重计划（与未登记路径同语义）。期望推导：契约「目标摘要==journal
//     待写摘要即归属成立」；修复前 journal.sha256[f]===devSha 相等性要求把合法重试折叠为
//     non-dev-source 拒绝 ⇒ Red。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v2');
  fs.writeFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'v2');
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v3');
  fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
    planned: ['mcp/ledger-scan-core.cjs'],
    sha256: { 'mcp/ledger-scan-core.cjs': sha256hex('v2') },
    prior: { 'mcp/ledger-scan-core.cjs': sha256hex('x') },
  }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  check('publish-journal-retry-allows-dev-advance',
    res.ok === true && (res.written || []).includes('mcp/ledger-scan-core.cjs')
      && fs.readFileSync(path.join(tgt, 'mcp/ledger-scan-core.cjs'), 'utf8') === 'v3', JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 30) 写侧：中断现场 journal 携双摘要（prior=旧目标基线摘要、sha256=待写摘要）。
//     期望推导：契约「journalBody 记双摘要」；修复前 prior 键不存在 ⇒ Red。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  fs.writeFileSync(path.join(dev, kept), 'v2');
  const originalRename = fs.renameSync;
  let entered = false;
  try {
    fs.renameSync = (src, dst) => {
      if (path.resolve(dst) === path.resolve(tgt, kept)) { entered = true; throw new Error('fixture-write-interrupted'); }
      return originalRename(src, dst);
    };
    const stopped = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    const saved = JSON.parse(fs.readFileSync(path.join(tgt, '.publish-journal.json'), 'utf8'));
    check('publish-journal-carries-dual-digests',
      entered && !stopped.ok && saved.prior && saved.prior[kept] === sha256hex('x')
        && saved.sha256 && saved.sha256[kept] === sha256hex('v2'), JSON.stringify(saved));
  } finally {
    fs.renameSync = originalRename;
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}

// 跨进程串行锁——同 targetRoot 的锁文件在场即拒 publish-lock-held、零写入；
//   journal.retired 证据（路径在场且摘要==基线）放行手删重建；manifest 等价拼写同键异摘要拒发。
{
  const dev = mkTree([SENTINEL, 'mcp/x.js']);
  const base = fs.mkdtempSync(path.join(TMP, 'publish-lock-'));
  const tgt = path.join(base, 'products');
  fs.mkdirSync(tgt, { recursive: true });
  const lockFile = path.join(base, 'products.publish-lock');
  fs.writeFileSync(lockFile, '12345', 'utf8');
  try {
    const r = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    check('publish-lock-held-zero-write',
      r.ok === false && r.rejected.some((x) => x.reason === 'publish-lock-held')
        && !fs.existsSync(path.join(tgt, 'mcp', 'x.js')), JSON.stringify(r));
  } finally {
    fs.rmSync(lockFile, { force: true });
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}

// manifest 等价拼写（同归一键异摘要）→ 拒发——旧双轨（字面/归一各消费
//   一次）令等价拼写冲突静默放行，missing-in-target 假归因掩盖真实冲突。
{
  const dev = mkTree([SENTINEL, 'mcp/x.js']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const shaA = 'a'.repeat(64); const shaB = 'b'.repeat(64);
  try {
    fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'),
      JSON.stringify({ deliverables: [{ path: 'mcp\\x.js', sha256: shaA }, { path: 'mcp/x.js', sha256: shaB }] }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] });
    check('publish-equivalent-spelling-collision-refused',
      res.ok === false && (res.rejected || []).some((r) => String(r.reason).startsWith('manifest-equivalent-spelling-collision')),
      JSON.stringify(res));
    // 等价拼写第三形态：中间 /./ 段同判。
    fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'),
      JSON.stringify({ deliverables: [{ path: 'mcp/./x.js', sha256: shaA }, { path: 'mcp/x.js', sha256: shaB }] }), 'utf8');
    const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] });
    check('publish-equivalent-spelling-dot-segment-refused',
      res2.ok === false && (res2.rejected || []).some((r) => String(r.reason).startsWith('manifest-equivalent-spelling-collision')),
      JSON.stringify(res2));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// journal.retired 退役证据消费——退役删除后中断重试放行重建；
//   无证据手删仍拒 missing-in-target（对照）。
{
  const dev = mkTree([SENTINEL, 'mcp/x.js']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] }); // 首轮建基线
    const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
    const sha1 = man.deliverables.find((d) => d.path === 'mcp/x.js').sha256;
    // 模拟退役中断：目标文件被删、journal 持久化退役证据（摘要==登记基线）。
    fs.rmSync(path.join(tgt, 'mcp', 'x.js'));
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'),
      JSON.stringify({ planned: [], sha256: {}, prior: {}, retired: { 'mcp/x.js': sha1 } }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] });
    check('publish-retired-journal-evidence-allows-rebuild',
      res.ok === true && Array.isArray(res.written) && res.written.includes('mcp/x.js'), JSON.stringify(res));
    // 对照：无退役证据（手删）→ 仍拒 missing-in-target。
    fs.rmSync(path.join(tgt, '.publish-journal.json'), { force: true });
    fs.rmSync(path.join(tgt, 'mcp', 'x.js'), { force: true });
    const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] });
    check('publish-missing-target-without-retired-evidence-refused',
      res2.ok === false && (res2.rejected || []).some((r) => r.reason === 'missing-in-target'), JSON.stringify(res2));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}

// 修复轮：归一键须折叠前导 ./ 形态——'./mcp/x.js' 与 'mcp/x.js' 同键异摘要同样拒发
//   （修复前两键并存，手删检测与冲突判定对该形态失效）。
{
  const dev = mkTree([SENTINEL, 'mcp/x.js']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const shaA = 'a'.repeat(64); const shaB = 'b'.repeat(64);
  try {
    fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'),
      JSON.stringify({ deliverables: [{ path: './mcp/x.js', sha256: shaA }, { path: 'mcp/x.js', sha256: shaB }] }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] });
    check('publish-equivalent-spelling-leading-dot-refused',
      res.ok === false && (res.rejected || []).some((r) => String(r.reason).startsWith('manifest-equivalent-spelling-collision')),
      JSON.stringify(res));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// 实时集侧：退役判定与 known 查找走归一键——当前交付以等价拼写（中间 /./ 段）
//   出现时，现役交付物不得被误判退役而删除。修复前 filesSet 走 expandFiles 原始键（仅 stripSlash），
//   与 prevSha 归一键不齐：manifest 登记的规范键被当退役候选、目标字节==基线 → 删除现役件。
{
  const dev = mkTree([SENTINEL, 'mcp/x.js']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/x.js'] }); // 首轮：manifest 规范键 mcp/x.js、目标写入
    const tgtFile = path.join(tgt, 'mcp', 'x.js');
    const beforeSha = sha256hex(fs.readFileSync(tgtFile));
    // 第二轮以等价拼写交付同一文件：现役，不得退役删除，manifest 须落规范键。
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/./x.js'] });
    const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
    check('publish-equivalent-spelling-live-set-not-retired',
      res.ok === true
        && fs.existsSync(tgtFile)
        && sha256hex(fs.readFileSync(tgtFile)) === beforeSha
        && (res.rejected || []).every((r) => !String(r.reason).startsWith('retired'))
        && man.deliverables.some((d) => d.path === 'mcp/x.js'),
      JSON.stringify(res));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// 修复轮：retired 证据查找走自有键通道（原型链同名键永不命中登记摘要）。
{
  const src = fs.readFileSync(new URL('./publish-products.mjs', import.meta.url), 'utf8');
  check('publish-retired-own-key-guard',
    /Object\.prototype\.hasOwnProperty\.call\(journal\.retired, f\)/.test(src),
    'journal.retired lookup must use own-key guard');
}
// 枚举文件名必须在 normRelPath 下无损映射——目录枚举出的名字含反斜杠时被归一
//   重释为另一路径（POSIX 反斜杠文件名），devSourceFileFault 校验/展开/实际读取将消费
//   不同源路径 ⇒ enumerated-name-unsafe 拒发。期望由「枚举名无损映射」契约推导：
//   拒绝路径=原始名、reason='enumerated-name-unsafe'。夹具以 readdirSync 注入伪项
//   （本平台无法创建含反斜杠的真实文件名）。
{
  const dev = mkTree([SENTINEL, 'mcp/x.js', 'mcp/evil/x.js']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const devMcp = path.join(dev, 'mcp');
  const origReaddir = fs.readdirSync;
  let res;
  try {
    fs.readdirSync = function (p, ...rest) {
      const out = origReaddir.call(fs, p, ...rest);
      if (String(p) === devMcp && Array.isArray(out)) {
        out.push({ name: 'evil\\x.js', isDirectory: () => false, isFile: () => true });
      }
      return out;
    };
    res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/'] });
  } finally { fs.readdirSync = origReaddir; }
  check('publish-enumerated-name-unsafe-refused',
    res.ok === false && (res.rejected || []).some((r) => r.reason === 'enumerated-name-unsafe' && r.path === 'mcp/evil\\x.js'),
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}
// 普通文件读守卫统一（readRegularFile：openSync O_RDONLY|NONBLOCK|NOFOLLOW + 同 fd
//   fstatSync().isFile() 复核后经 fd 读取）——HEAD/manifest/journal/退役/回读五处共用。
//   win32 无 FIFO 设备可建，行为级竞态窗不可本地复现（非代码可测豁免部分）；以源码形态
//   钉住守卫存在与消费面（≥5 处消费）。
{
  const src = fs.readFileSync(new URL('./publish-products.mjs', import.meta.url), 'utf8');
  const uses = (src.match(/readRegularFile\(/g) || []).length;
  check('publish-regular-file-read-guard-unified',
    /function readRegularFile\(/.test(src) && uses >= 6
      && /O_NOFOLLOW/.test(src) && /NONBLOCK/.test(src) && /fstatSync\(fd\)/.test(src),
    'readRegularFile uses=' + uses);
}
// 重建 journal 保留摘要双源——旧 journal.planned 条目登记于 preserved（而非 sha256）
//   且旧摘要==当前目标摘要（tgtDigest 命中）→ 重建时转入 preserved 结转；修复前保留循环
//   仅读 journal.sha256，preserved 单源登记被丢弃 ⇒ 结转断言失败（Red）。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const dev = mkTree([SENTINEL, kept]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
    fs.writeFileSync(path.join(dev, kept), 'v2'); // dev 前进 → kept 入 planned
    // 旧 journal：sha256 缺席该条（已结转形态），证据仅在 preserved（==当前目标摘要 x）。
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [kept], sha256: {}, preserved: { [kept]: sha256hex('x') },
    }), 'utf8');
    const originalRename = fs.renameSync;
    let stopped = null;
    try {
      fs.renameSync = (src2, dst) => {
        if (path.resolve(dst) === path.resolve(tgt, 'mcp', 'ledger-scan-core.cjs')) throw new Error('fixture-write-interrupted');
        return originalRename(src2, dst);
      };
      stopped = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    } finally { fs.renameSync = originalRename; }
    const saved = JSON.parse(fs.readFileSync(path.join(tgt, '.publish-journal.json'), 'utf8'));
    check('publish-journal-preserved-carryover-on-rebuild',
      stopped !== null && !stopped.ok && saved.preserved && saved.preserved[kept] === sha256hex('x'),
      JSON.stringify({ stopped, saved }));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// 重建 journal 双键结转——旧 journal 同时携带 sha256[f]='A'（本轮待写摘要，与当前
//   目标字节/新待写均不匹配）与 preserved[f]='B'（==当前已验证目标字节）。读取侧
//   journalOwnsInterruptedWrite 双源判定，重建侧若仅取 sha256 单源会丢弃 B：再一轮中断后
//   双键都找不到 B ⇒ 误判 non-dev-source、恢复证据灭失。要求重建侧同时检查两键，优先
//   结转与 tgtDigest 命中的摘要（B）。修复前本夹具 Red。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const dev = mkTree([SENTINEL, kept]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
    fs.writeFileSync(path.join(dev, kept), 'v2'); // dev 前进 → kept 入 planned（pendingSha=v2）
    // 旧 journal 双键：sha256 为陈旧 A（非目标 x、非新待写 v2），preserved 为真实目标字节 x。
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [kept], sha256: { [kept]: sha256hex('A') }, preserved: { [kept]: sha256hex('x') },
    }), 'utf8');
    const originalRename = fs.renameSync;
    let stopped = null;
    try {
      fs.renameSync = (src2, dst) => {
        if (path.resolve(dst) === path.resolve(tgt, 'mcp', 'ledger-scan-core.cjs')) throw new Error('fixture-write-interrupted');
        return originalRename(src2, dst);
      };
      stopped = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    } finally { fs.renameSync = originalRename; }
    const saved = JSON.parse(fs.readFileSync(path.join(tgt, '.publish-journal.json'), 'utf8'));
    check('publish-journal-dual-key-carryover-prefers-target-digest',
      stopped !== null && !stopped.ok && saved.preserved && saved.preserved[kept] === sha256hex('x'),
      JSON.stringify({ stopped, saved }));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// 反证：旧 journal 双键均不匹配当前目标字节与新待写摘要——重建不得放宽，preserved 不结转
//   （x 目标字节仍由人工态或陈旧 journal 造成，不能借双源通道伪造恢复证据）。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const dev = mkTree([SENTINEL, kept]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
    fs.writeFileSync(path.join(dev, kept), 'v2');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [kept], sha256: { [kept]: sha256hex('no-match-A') }, preserved: { [kept]: sha256hex('no-match-B') },
    }), 'utf8');
    const originalRename = fs.renameSync;
    let stopped = null;
    try {
      fs.renameSync = (src2, dst) => {
        if (path.resolve(dst) === path.resolve(tgt, 'mcp', 'ledger-scan-core.cjs')) throw new Error('fixture-write-interrupted');
        return originalRename(src2, dst);
      };
      stopped = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    } finally { fs.renameSync = originalRename; }
    const saved = JSON.parse(fs.readFileSync(path.join(tgt, '.publish-journal.json'), 'utf8'));
    check('publish-journal-dual-key-no-match-rejected',
      stopped !== null && !stopped.ok && (!saved.preserved || saved.preserved[kept] === undefined),
      JSON.stringify({ stopped, saved }));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// 退役判定 journal 归属——退役候选目标摘要既不等于 prevSha 亦非人工态：journal.planned
//   登记该件且登记摘要==目标字节（发布器写入版本在场）→ 归属成立、删除放行；修复前退役
//   循环只比 prevSha（且 journal 加载滞后于退役循环）⇒ retired-modified 拒绝（Red）。
//   提交前复核（unlink 前）同规则。期望由「journal 归属纳入退役判定」契约推导。
{
  const dev = mkTree([SENTINEL, 'mcp/ledger-scan-core.cjs', 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs', 'LICENSE'] });
    if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
    // 退役候选 LICENSE：目标字节被发布器中断写入（journal 登记该摘要）、manifest 基线未更新。
    fs.writeFileSync(path.join(tgt, 'LICENSE'), 'publisher-written');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: ['LICENSE'], sha256: { LICENSE: sha256hex('publisher-written') },
    }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs'] });
    check('publish-retired-journal-owned-deleted',
      res.ok === true && !fs.existsSync(path.join(tgt, 'LICENSE'))
      && !fs.existsSync(path.join(tgt, '.publish-journal.json')),
      JSON.stringify(res));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}
// journal 归属反证：目标字节既不匹配 prevSha 也不匹配 journal 登记摘要（journal 陈旧/人工改动）
//   → retired-modified 拒绝并保留（journal 归属不放宽人工修改防线）。
{
  const dev = mkTree([SENTINEL, 'mcp/ledger-scan-core.cjs', 'LICENSE']);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs', 'LICENSE'] });
    if (!first.ok) throw new Error('invalid fixture: ' + JSON.stringify(first));
    fs.writeFileSync(path.join(tgt, 'LICENSE'), 'manual-tweak');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: ['LICENSE'], sha256: { LICENSE: sha256hex('some-other-bytes') },
    }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs'] });
    check('publish-retired-journal-mismatch-preserved',
      res.ok === false && (res.rejected || []).some((r) => r.path === 'LICENSE' && r.reason === 'retired-modified')
      && fs.readFileSync(path.join(tgt, 'LICENSE'), 'utf8') === 'manual-tweak',
      JSON.stringify(res));
  } finally {
    fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
  }
}

// ── 包投影改写 ──────────────────────────────────────────────────────────────
// 根 package.json 与 mcp/package.json 进交付集后按投影管线改写：悬空的 dev-only
// 测试链（checks/、mcp/tests/ 禁带面）与 lint 工具链引用不得进 products。
// 夹具 dev 侧内容取真实 dev 包形态；期望值由投影契约独立推导，不抄录实现。
const DEV_PKG_ROOT_OBJ = {
  name: 'skill-toolkit',
  version: '1.0.0',
  private: true,
  scripts: {
    test: 'npm test --prefix checks && npm test --prefix mcp',
    'test:final-gate': 'npm test --prefix checks && npm test --prefix mcp && node checks/build-agents.mjs --check',
    prepare: 'husky',
    'lint:md': 'markdownlint-cli2 --config .markdownlint.json',
    'lint:js': 'eslint "**/*.{js,mjs,cjs}"',
    lint: 'npm run lint:md && npm run lint:js',
    format: 'prettier --write README.md',
    'format:check': 'prettier --check README.md',
    docs: 'echo docs-only',
  },
  devDependencies: { eslint: '10.16.0', prettier: '3.10.2' },
  'lint-staged': { '*.js': ['eslint --fix'] },
};
const DEV_PKG_MCP_OBJ = {
  name: 'plan-governor-mcp',
  version: '6.3.0',
  private: true,
  scripts: {
    test: 'node tests/run-suite.mjs',
    'test:serial': 'node tests/run-suite.mjs --serial',
    'test:contract': 'node --test tests/state-contract-selftest.mjs',
    'test:regress': 'node tests/plan-governor-regress.mjs',
    'test:closure': 'node tests/verify-commit-closure-helper-selftest.mjs',
    'test:policy': 'node tests/whitelist-audit.mjs',
    'test:ledger': 'node tests/ledger-scan-selftest.mjs',
    'test:surface': 'node tests/lease-surface-lock-selftest.mjs',
    probe: 'node tests/live-probe.mjs',
    'probe:sandbox': 'node tests/sandbox-probe.mjs',
    webui: 'node webui.js',
  },
};
const DEV_PKG_ROOT_TEXT = JSON.stringify(DEV_PKG_ROOT_OBJ, null, 2) + '\n';
const DEV_PKG_MCP_TEXT = JSON.stringify(DEV_PKG_MCP_OBJ, null, 2) + '\n';
// 契约推导的投影期望（确定性序列化：2 空格缩进 + 末尾换行）：根包删
// test/test:final-gate/prepare/lint*/format* 脚本键与 devDependencies/lint-staged 顶层键，
// 不命中键（docs）保留；mcp 包脚本仅余 webui。
const EXPECTED_PKG_ROOT_BYTES = Buffer.from(JSON.stringify({
  name: 'skill-toolkit',
  version: '1.0.0',
  private: true,
  scripts: { docs: 'echo docs-only' },
}, null, 2) + '\n', 'utf8');
const EXPECTED_PKG_MCP_BYTES = Buffer.from(JSON.stringify({
  name: 'plan-governor-mcp',
  version: '6.3.0',
  private: true,
  scripts: { webui: 'node webui.js' },
}, null, 2) + '\n', 'utf8');

// 单元面：命名空间导入避免实现缺席时新导出崩掉整个套件装载（红灯必须是断言失败，
// 不得是模块级 SyntaxError 假红）。
const pubMod = await import('./publish-products.mjs');
check('project-package-bytes-exported', typeof pubMod.projectPackageBytes === 'function', 'export must exist');
if (typeof pubMod.projectPackageBytes === 'function') {
  const ppb = pubMod.projectPackageBytes;
  const passthrough = Buffer.from('raw-bytes');
  check('project-package-bytes-passthrough-non-package',
    ppb('mcp/webui.js', passthrough) === passthrough && ppb('LICENSE', passthrough) === passthrough,
    'non-package rel must return the identical buffer (byte passthrough)');
  let rootThrew = false;
  try { ppb('package.json', Buffer.from('{ not json')); } catch { rootThrew = true; }
  check('project-package-bytes-root-badjson-throws', rootThrew, 'malformed root package.json must fail loud (no silent passthrough)');
  let mcpThrew = false;
  try { ppb('mcp/package.json', Buffer.from('not json at all')); } catch { mcpThrew = true; }
  check('project-package-bytes-mcp-badjson-throws', mcpThrew, 'malformed mcp package.json must fail loud');
}

// 31) 首次投影改写：根包无 test/test:final-gate/prepare/lint*/format*/devDependencies/
//     lint-staged、mcp 包 scripts 仅余 webui；manifest sha＝改写后字节 sha（三方一致）；
//     幂等二次投影零写入；手改 products 判 non-dev-source 不回退。
{
  const dev = mkTree([SENTINEL, 'package.json', 'mcp/package.json']);
  fs.writeFileSync(path.join(dev, 'package.json'), DEV_PKG_ROOT_TEXT);
  fs.writeFileSync(path.join(dev, 'mcp', 'package.json'), DEV_PKG_MCP_TEXT);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const deliverables = ['package.json', 'mcp/package.json'];
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables });
  const rootOut = res.ok && fs.existsSync(path.join(tgt, 'package.json')) ? JSON.parse(fs.readFileSync(path.join(tgt, 'package.json'), 'utf8')) : null;
  const mcpOut = res.ok && fs.existsSync(path.join(tgt, 'mcp', 'package.json')) ? JSON.parse(fs.readFileSync(path.join(tgt, 'mcp', 'package.json'), 'utf8')) : null;
  const scripts = (rootOut && rootOut.scripts) || {};
  const shapeOk = rootOut !== null
    && !('test' in scripts) && !('test:final-gate' in scripts) && !('prepare' in scripts)
    && !Object.keys(scripts).some((k) => k.startsWith('lint') || k.startsWith('format'))
    && !('devDependencies' in rootOut) && !('lint-staged' in rootOut)
    && scripts.docs === 'echo docs-only'
    && mcpOut !== null && JSON.stringify(mcpOut.scripts) === JSON.stringify({ webui: 'node webui.js' });
  check('publish-project-package-shape', res.ok === true && shapeOk, JSON.stringify({ res, rootOut, mcpOut }));
  // 三方一致：写盘字节==契约期望字节；manifest sha==改写后字节 sha。
  const rootBytes = res.ok ? fs.readFileSync(path.join(tgt, 'package.json')) : null;
  const mcpBytes = res.ok ? fs.readFileSync(path.join(tgt, 'mcp', 'package.json')) : null;
  const man = res.ok ? JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8')) : null;
  const entryOf = (p) => (man && man.deliverables ? man.deliverables.find((d) => d.path === p) : null);
  check('publish-project-package-sha-consistent',
    res.ok === true && rootBytes !== null && rootBytes.equals(EXPECTED_PKG_ROOT_BYTES)
      && mcpBytes !== null && mcpBytes.equals(EXPECTED_PKG_MCP_BYTES)
      && entryOf('package.json') && entryOf('package.json').sha256 === sha256hex(EXPECTED_PKG_ROOT_BYTES)
      && entryOf('mcp/package.json') && entryOf('mcp/package.json').sha256 === sha256hex(EXPECTED_PKG_MCP_BYTES),
    JSON.stringify({ res, man }));
  // 幂等：二次投影零写入。
  const res2 = publish({ devRoot: dev, targetRoot: tgt, deliverables });
  check('publish-project-package-idempotent', res2.ok === true && Array.isArray(res2.written) && res2.written.length === 0, JSON.stringify(res2));
  // 手改 products 根包 → non-dev-source，手改字节保留不回退。
  fs.writeFileSync(path.join(tgt, 'package.json'), '{"scripts":{"test":"boom"}}\n');
  const res3 = publish({ devRoot: dev, targetRoot: tgt, deliverables });
  check('publish-project-package-handedit-refused',
    res3.ok === false && (res3.rejected || []).some((r) => r.path === 'package.json' && r.reason === 'non-dev-source')
      && fs.readFileSync(path.join(tgt, 'package.json'), 'utf8') === '{"scripts":{"test":"boom"}}\n',
    JSON.stringify(res3));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 32) 首次纳管边界·分支 A：prev manifest 未登记根 package.json，products 侧在场版本
//     ＝dev 未改写（旧逐字投影）字节 → 视为合法遗留，采纳改写投影并登记改写后 sha。
{
  const dev = mkTree([SENTINEL, 'package.json', 'mcp/package.json']);
  fs.writeFileSync(path.join(dev, 'package.json'), DEV_PKG_ROOT_TEXT);
  fs.writeFileSync(path.join(dev, 'mcp', 'package.json'), DEV_PKG_MCP_TEXT);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, 'package.json'), DEV_PKG_ROOT_TEXT); // 旧逐字投影遗留
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [] }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['package.json', 'mcp/package.json'] });
  const man = res.ok ? JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8')) : null;
  const entry = man && man.deliverables ? man.deliverables.find((d) => d.path === 'package.json') : null;
  check('publish-project-package-legacy-adopts',
    res.ok === true && (res.written || []).includes('package.json')
      && fs.readFileSync(path.join(tgt, 'package.json')).equals(EXPECTED_PKG_ROOT_BYTES)
      && entry && entry.sha256 === sha256hex(EXPECTED_PKG_ROOT_BYTES),
    JSON.stringify({ res, entry }));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 33) 首次纳管边界·分支 B：未登记且 products 侧内容为第三种形态（既非改写版也非 dev
//     原始字节）→ 维持 non-dev-source 拒绝，字节原样保留。
{
  const dev = mkTree([SENTINEL, 'package.json', 'mcp/package.json']);
  fs.writeFileSync(path.join(dev, 'package.json'), DEV_PKG_ROOT_TEXT);
  fs.writeFileSync(path.join(dev, 'mcp', 'package.json'), DEV_PKG_MCP_TEXT);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(tgt, 'package.json'), '{"name":"third-party"}\n');
  fs.writeFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), JSON.stringify({ deliverables: [] }), 'utf8');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['package.json', 'mcp/package.json'] });
  check('publish-project-package-unregistered-third-content-refused',
    res.ok === false && (res.rejected || []).some((r) => r.path === 'package.json' && r.reason === 'non-dev-source')
      && fs.readFileSync(path.join(tgt, 'package.json'), 'utf8') === '{"name":"third-party"}\n',
    JSON.stringify(res));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 34) 规划期目标读取统一走普通文件守卫：目标路径占位为目录（非普通文件）→ 拒发且零写入，
//     不再以 existsSync+readFileSync 把类型错误当普通文件读。
//     期望推导：契约「仅 missing 进缺失分支；其他类型/读取错误在写 journal 前拒绝」。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['LICENSE'] });
    if (!first.ok) throw new Error('fixture init failed: ' + JSON.stringify(first));
    const blocked = path.join(tgt, 'mcp', 'ledger-scan-core.cjs');
    fs.mkdirSync(blocked, { recursive: true });
    const manBefore = fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8');
    let res = null; let threw = null;
    try { res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL }); }
    catch (e) { threw = String((e && e.code) || e); }
    check('publish-planning-target-regular-file-guard',
      threw === null && res !== null && res.ok === false
        && (res.rejected || []).some((r) => r.path === 'mcp/ledger-scan-core.cjs' && String(r.reason).startsWith('target-read-failed:'))
        && !fs.existsSync(path.join(tgt, '.publish-journal.json'))
        && fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8') === manBefore,
      'threw=' + threw + ' res=' + JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 35) 写前状态复核：规划通过后、写 journal 前目标字节被外部改动 → 拒绝发布并保留本地修改，
//     不写 journal、不覆盖目标、不改 manifest。注入点＝journal 的 renameSync，
//     使目标在「规划验证」与「实际写入」之间发生变化（覆盖整个 journal→写入窗口）。
//     期望由契约「写前复核规划期存在性＋摘要，不一致拒绝并保留本地修改」推导。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['mcp/ledger-scan-core.cjs'] });
    if (!first.ok) throw new Error('fixture init failed: ' + JSON.stringify(first));
    fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'v2');
    const tgtFile = path.join(tgt, 'mcp', 'ledger-scan-core.cjs');
    const manBefore = fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8');
    const originalOpen = fs.openSync;
    let injected = false;
    let res = null;
    try {
      fs.openSync = function (p, flags, ...rest) {
        // journal 的临时件由 writeFileContainAtomic 以 'wx' 创建；在其打开前注入目标变更，
        // 使「规划验证」与「写入」之间的窗口真实出现（且只触发一次）。
        if (!injected && typeof p === 'string' && flags === 'wx'
          && p.includes('.publish-journal.json.tmp-')) {
          injected = true;
          fs.writeFileSync(tgtFile, 'local-edit');
        }
        return originalOpen.call(fs, p, flags, ...rest);
      };
      res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
    } finally { fs.openSync = originalOpen; }
    const kept = fs.existsSync(tgtFile) && fs.readFileSync(tgtFile, 'utf8') === 'local-edit';
    check('publish-prewrite-state-recheck',
      injected && res !== null && res.ok === false
        && (res.rejected || []).some((r) => r.path === 'mcp/ledger-scan-core.cjs' && String(r.reason).startsWith('target-changed-before-write:'))
        && kept && fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8') === manBefore,
      'injected=' + injected + ' kept=' + kept + ' res=' + JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 36) retiredMerged 双摘要：退役文件分别保存基线摘要(prevSha)与已验证目标摘要(tgtDigest)。
//     注入：中断写入使退役文件字节==发布器写入摘要（journal.sha256），manifest 基线仍为 x；
//     劫持 rename 在 manifest 写入点中断 → journal 的 retired 段须同时记录
//       prevSha=基线 x 与 target=tgtDigest（规划期采集的当前目标摘要），
//     重试时两者都匹配才继续（基线验证基线、目标摘要验证在场字节）。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const retired = 'LICENSE';
  const dev = mkTree([SENTINEL, kept, retired]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept, retired] });
    if (!first.ok) throw new Error('fixture init failed: ' + JSON.stringify(first));
    // 模拟中断：退役候选被发布器写入 'publisher-written' 且登记于 journal；
    // 当前交付集移除 LICENSE → 退役决策认定其摘要==journal 登记摘要 → delete。
    fs.writeFileSync(path.join(tgt, retired), 'publisher-written');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [retired], sha256: { [retired]: sha256hex('publisher-written') },
    }), 'utf8');
    const originalRename = fs.renameSync;
    let stopped = null;
    try {
      fs.renameSync = (src, dst) => {
        // 在 journal 最终 rename 时中断：journal 字节已写好但 manifest 未提交，
        // 保留 journal 供检查，同时使本次 publish 返回失败（模拟崩溃重试现场）。
        if (path.resolve(String(dst)) === path.resolve(tgt, '.publish-journal.json')) {
          originalRename.call(fs, src, dst);
          throw Object.assign(new Error('fixture-journal-interrupted'), { fixtureDone: true });
        }
        return originalRename.call(fs, src, dst);
      };
      stopped = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    } catch (e) {
      if (e && e.fixtureDone) stopped = { ok: false, fixtureInterrupted: true };
      else throw e;
    } finally { fs.renameSync = originalRename; }
    const saved = JSON.parse(fs.readFileSync(path.join(tgt, '.publish-journal.json'), 'utf8'));
    const entry = saved.retired && saved.retired[retired];
    check('publish-retired-journal-dual-digest',
      stopped !== null && !stopped.ok && Boolean(entry)
        && (typeof entry === 'string' ? entry === sha256hex('x') && false : entry.baseline === sha256hex('x') && entry.target === sha256hex('publisher-written')),
      'saved=' + JSON.stringify(saved));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 37) 唯一绝对路径：取锁前确定唯一绝对 targetRoot（现 abs 仅用于锁路径；publishOnce 内部
//     父链检查/lstatSync(targetRoot)/rootAbs 各算各的）。注入 targetRoot 为含 '..' 的相对路径
//     且 cwd 为真实工作目录；用 lstatSync 拦截记录所有被检查的目标根形态，
//     确认全部操作统一消费同一绝对路径（无相对/`..` 拼写泄漏到检查/发布操作）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  const cwd = process.cwd();
  const relTarget = path.relative(cwd, tgt) || '.';
  const withDot = path.join(path.dirname(relTarget), 'sub-dir-does-not-exist', '..', path.basename(relTarget));
  const origLstat = fs.lstatSync;
  const seen = [];
  try {
    fs.lstatSync = function (p, ...rest) {
      if (typeof p === 'string' && p.includes('products')) seen.push(String(p));
      return origLstat.call(fs, p, ...rest);
    };
    // 含不存在中间段 + '..' 的相对拼写——path.resolve 归一后仍为 tgt。
    const res = publish({ devRoot: dev, targetRoot: withDot, deliverables: SMALL });
    const allAbsolute = seen.length > 0 && seen.every((p) => path.isAbsolute(p));
    check('publish-single-absolute-target-path',
      res.ok === true && allAbsolute
        && seen.every((p) => !p.includes('..') && !p.includes('sub-dir-does-not-exist')),
      'seen=' + JSON.stringify(seen.slice(0, 6)) + ' res=' + JSON.stringify(res));
  } finally { fs.lstatSync = origLstat; }
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 38) 白名单项类型校验（对齐 branch-parity wantDir 同型闸）：以 '/' 结尾者须目录，
//     其余须普通文件。声明目录 'skills/legacy/' 实为文件 → 拒发 deliverable-type-mismatch，
//     不继续发布、不把 "目录内容" 误报为发布成功。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  fs.writeFileSync(path.join(dev, 'legacy'), 'not-a-directory');
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'legacy/'] });
    check('publish-deliverable-type-mismatch-rejected',
      res.ok === false && (res.rejected || []).some((r) => r.path === 'legacy' && r.reason === 'deliverable-type-mismatch:legacy')
        && !fs.existsSync(path.join(tgt, 'mcp', 'ledger-scan-core.cjs')),
      JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}
// 38b) 反向：声明普通文件实为目录 → 同样拒发（不把目录展开为文件清单）。
{
  const dev = mkTree([SENTINEL, ...SMALL]);
  fs.mkdirSync(path.join(dev, 'plain-file'), { recursive: true });
  fs.writeFileSync(path.join(dev, 'plain-file', 'fixture.txt'), 'x');
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [...SMALL, 'plain-file'] });
    check('publish-deliverable-type-mismatch-file-is-dir',
      res.ok === false && (res.rejected || []).some((r) => r.path === 'plain-file' && String(r.reason).startsWith('deliverable-type-mismatch')),
      JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 39) 退役扫描候选源扩为 journal.planned ∪ manifest：journal.planned 中登记、当前 manifest
//     未含的新文件即使有归属证据也应纳入删除候选；删除前验证文件路径与当前摘要，
//     不匹配则保留文件并报告冲突（retired-modified）。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const newFile = 'LICENSE';
  const dev = mkTree([SENTINEL, kept]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    // 首轮基线只含 kept（LICENSE 未登记）。
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    if (!first.ok) throw new Error('fixture init failed: ' + JSON.stringify(first));
    // 模拟：LICENSE 曾由发布器写入并登记在 journal.planned，但 manifest 未更新（中断现场），
    // 当前交付集不含 LICENSE → 应纳入退役候选；当前字节被手改（≠journal 登记摘要）→
    // 拒绝删除、保留文件并报告冲突。
    fs.writeFileSync(path.join(tgt, newFile), 'hand-edited-after-interruption');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [newFile], sha256: { [newFile]: sha256hex('publisher-written') },
    }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    check('publish-retired-from-journal-planned',
      res.ok === false && (res.rejected || []).some((r) => r.path === newFile && String(r.reason).startsWith('retired'))
        && fs.existsSync(path.join(tgt, newFile)),
      JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}
// 39b) 同形态但当前字节匹配 journal 归属证据 → 合法删除候选，发布成功且文件被删。
{
  const kept = 'mcp/ledger-scan-core.cjs';
  const newFile = 'LICENSE';
  const dev = mkTree([SENTINEL, kept]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    const first = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    if (!first.ok) throw new Error('fixture init failed: ' + JSON.stringify(first));
    fs.writeFileSync(path.join(tgt, newFile), 'publisher-written');
    fs.writeFileSync(path.join(tgt, '.publish-journal.json'), JSON.stringify({
      planned: [newFile], sha256: { [newFile]: sha256hex('publisher-written') },
    }), 'utf8');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: [kept] });
    check('publish-retired-from-journal-planned-deletes',
      res.ok === true && !fs.existsSync(path.join(tgt, newFile)),
      JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 40) 受管类型冲突：文件↔目录转换且阻挡项完全由当前 manifest 管理 → 按依赖顺序把必要的
//     删除与创建记入 journal 使转换可发布。场景：manifest 登记 'slot' 为文件（基线），
//     当前交付声明 'slot/' 目录含 'slot/item.txt'；target 侧 'slot' 仍是文件 →
//     旧 targetAncestorFault 单条 reject；新逻辑登记 slot 退役删除 + slot/item.txt 创建。
{
  const dev = mkTree([SENTINEL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    // 首轮把 slot 作为文件发布，建立 manifest 基线。
    fs.writeFileSync(path.join(dev, 'slot'), 'old-file');
    const seed = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['slot'] });
    if (!seed.ok) throw new Error('fixture seed failed: ' + JSON.stringify(seed));
    // 现改为目录交付 slot/item.txt（删除 dev 侧文件，建目录）。
    fs.rmSync(path.join(dev, 'slot'));
    fs.mkdirSync(path.join(dev, 'slot'), { recursive: true });
    fs.writeFileSync(path.join(dev, 'slot', 'item.txt'), 'x');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['slot/'] });
    check('publish-managed-type-conflict-converts',
      res.ok === true && fs.existsSync(path.join(tgt, 'slot', 'item.txt'))
        && fs.readFileSync(path.join(tgt, 'slot', 'item.txt'), 'utf8') === 'x',
      JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 40b) 受管类型冲突反例：阻挡文件 NOT 在 manifest 登记（非受管/人工放置）→ 维持拒绝，
//     不删除、不创建，阻挡文件原样保留。
{
  const dev = mkTree([SENTINEL]);
  fs.mkdirSync(path.join(dev, 'slot'), { recursive: true });
  fs.writeFileSync(path.join(dev, 'slot', 'item.txt'), 'x');
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  try {
    publish({ devRoot: dev, targetRoot: tgt, deliverables: [] }); // 建 manifest（无 slot 条目）
    fs.writeFileSync(path.join(tgt, 'slot'), 'unmanaged-blocker');
    const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: ['slot/'] });
    check('publish-unmanaged-type-conflict-refused',
      res.ok === false && !fs.existsSync(path.join(tgt, 'slot', 'item.txt'))
        && fs.readFileSync(path.join(tgt, 'slot'), 'utf8') === 'unmanaged-blocker',
      JSON.stringify(res));
  } finally { fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); }
}

// 41) 交付集包含 OpenChamber 四运行包、入口与 README（交付面同步）。
{
  const { DELIVERABLES } = await import('./publish-products.mjs');
  const required = [
    'skills/runtime-openchamber-execution-governance/',
    'skills/runtime-openchamber-plan-writer-governance/',
    'skills/runtime-openchamber-plan-reviewer-governance/',
    'skills/runtime-openchamber-pr-reviewer-governance/',
    'openchamber/AGENTS.md',
    'openchamber/agents/',
    'openchamber/README.md',
  ];
  check('publish-deliverables-includes-openchamber', required.every((d) => DELIVERABLES.includes(d)), required.filter((d) => !DELIVERABLES.includes(d)).join(','));
}

// canonical 风险 core 不进交付白名单（拼接交付，不留第二 twin）；MCP 拼接区须与 canonical 一致。
{
  const { DELIVERABLES } = await import('./publish-products.mjs');
  const { buildRiskBlock } = await import('./build-agents.mjs');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const corePath = path.join(root, 'checks', 'risk-tier-core.cjs');
  check('publish-risk-core-excluded-from-deliverables', !DELIVERABLES.includes('checks/risk-tier-core.cjs'), JSON.stringify(DELIVERABLES.filter((d) => String(d).includes('risk-tier-core'))));
  if (!fs.existsSync(corePath)) {
    check('publish-mcp-risk-block-matches-canonical', false, 'canonical core 不存在');
  } else {
    const coreSrc = fs.readFileSync(corePath, 'utf8');
    const mcpSrc = fs.readFileSync(path.join(root, 'mcp', 'plan-governor.js'), 'utf8');
    const needle = buildRiskBlock(coreSrc, mcpSrc);
    const begin = mcpSrc.indexOf('// RISK-TIER-CORE:BEGIN');
    const end = mcpSrc.indexOf('// RISK-TIER-CORE:END', begin);
    const actual = begin >= 0 && end >= 0 ? mcpSrc.slice(begin, end + '// RISK-TIER-CORE:END'.length) : null;
    check('publish-mcp-risk-block-matches-canonical', !!actual && actual === needle, 'canonical 拼接区与 mcp 不一致');
  }
}

// 42) EOL 归一单源：dev 工作树 CRLF / products 检出 LF 收敛为同一 LF 口径（.gitattributes eol=lf）。
//   期望值溯源：manifest 记归一后 LF 字节的 sha256、products 落地 LF、真实手改仍 fail-closed。
{
  const { normalizeEol } = await import('./publish-products.mjs');
  const { normalizeEol: parityNormalizeEol } = await import('./branch-parity.mjs');
  check('publish-eol-normalize-single-source', parityNormalizeEol === normalizeEol, 'branch-parity must reuse publish-products normalizeEol');

  const lfText = 'line1\nline2\n';
  const crlfText = 'line1\r\nline2\r\n';
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  for (const f of SMALL) fs.writeFileSync(path.join(dev, f), crlfText);
  const r1 = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const landed1 = SMALL.every((f) => fs.readFileSync(path.join(tgt, f), 'utf8') === lfText);
  const man1 = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
  const sha1 = SMALL.every((f) => man1.deliverables.find((d) => d.path === f)?.sha256 === sha256hex(lfText));
  check('publish-eol-crlf-dev-normalized-on-write', r1.ok === true && landed1 && sha1, JSON.stringify({ r1, landed1, sha1 }));

  // 目标残留 CRLF（旧工作树字节）而 dev 与基线为 LF：不误判手改，且重写为归一 LF。
  for (const f of SMALL) fs.writeFileSync(path.join(dev, f), lfText);
  for (const f of SMALL) fs.writeFileSync(path.join(tgt, f), crlfText);
  const r2 = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const landed2 = SMALL.every((f) => fs.readFileSync(path.join(tgt, f), 'utf8') === lfText);
  check('publish-eol-crlf-target-normalized-not-flagged', r2.ok === true && landed2, JSON.stringify({ r2, landed2 }));

  // 真实内容手改仍 fail-closed（归一化不放宽 non-dev-source 闸）。
  const edited = path.join(tgt, 'LICENSE');
  fs.writeFileSync(edited, 'hand-edited-main\n');
  const r3 = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const preserved = fs.readFileSync(edited, 'utf8') === 'hand-edited-main\n';
  check('publish-eol-normalize-keeps-manual-edit-refusal', r3.ok === false && (r3.rejected || []).some((x) => x.reason === 'non-dev-source') && preserved, JSON.stringify({ r3, preserved }));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

// 43) 二进制（前 8000 字节含 NUL）即使含 CRLF 字节序列也不得被 EOL 归一改写。
{
  const bin = Buffer.from([0x00, 0x0d, 0x0a, 0x41, 0x00, 0x0d, 0x0a]);
  const dev = mkTree([SENTINEL, ...SMALL]);
  const base = mkTree([]); const tgt = path.join(base, 'products'); fs.mkdirSync(tgt, { recursive: true });
  fs.writeFileSync(path.join(dev, 'LICENSE'), bin);
  fs.writeFileSync(path.join(dev, 'mcp/ledger-scan-core.cjs'), 'x');
  const res = publish({ devRoot: dev, targetRoot: tgt, deliverables: SMALL });
  const landed = fs.readFileSync(path.join(tgt, 'LICENSE')).equals(bin);
  const man = JSON.parse(fs.readFileSync(path.join(tgt, 'PRODUCTS-MANIFEST.json'), 'utf8'));
  const shaOk = man.deliverables.find((d) => d.path === 'LICENSE')?.sha256 === sha256hex(bin);
  check('publish-eol-binary-preserved', res.ok === true && landed && shaOk, JSON.stringify({ res, landed, shaOk }));
  fs.rmSync(dev, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true });
}

process.exit(failures === 0 ? 0 : 1);
