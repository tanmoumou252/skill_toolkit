// checks/markdown-ir-adapter.cjs — CommonMark AST → typed IR 适配层（接口见 checks/markdown-ir.mjs）。
// 解析单源＝冻结的 checks/vendor/commonmark-0.31.2.cjs（BSD-3，UMD 单文件）；
// 本文件只做 AST 形状转换 + 未闭合三类错误层（CommonMark 本身不判错）+ literal 载荷预处理。
// 刻意偏差（与子集解析器同口径，保 corpus 对账）：setext 标题降级为 Paragraph + Opaque
//   下划线行；缩进代码块降级为 Paragraph；强调/链接扁平化为 Text（标记不入 view）；
//   HTML block 仅首行建 HtmlBlock，其余行按正文行处理；表格由段落行识别（表头 + 分隔行）。
'use strict';

const commonmark = require('./vendor/commonmark-0.31.2.cjs');

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HTML_TYPE1_RE = /^ {0,3}<(?:pre|script|style|textarea)(?:[ \t>]|$)/i;
const HTML_TYPE6_RE = /^ {0,3}<(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|link|li|main|menu|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t>]|$)/i;
// 粘性标签正则：以 lastIndex 定位候选位置（匹配必以 lastIndex 起始），替代
//   line.slice(k) + 锚定正则的逐候选行尾复制；语义等价（匹配必以 k 起始）。
const HTML_TAG_RE = /<\/?[A-Za-z][^>\n]*>/y;

function fenceMatch(line) {
  const m = FENCE_RE.exec(line);
  if (!m) return null;
  if (m[2][0] === '`' && m[3].includes('`')) return null;
  return { ch: m[2][0], len: m[2].length, info: m[3] };
}
function fenceCloses(state, m) {
  return m.ch === state.ch && m.len >= state.len && m.info.trim() === '';
}
const isBlank = (line) => line.trim() === '';
const isATX = (line) => /^ {0,3}#{1,6}[ \t]/.test(line);
const isThematic = (line) => /^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(line);
const isList = (line) => /^ {0,3}(?:[-*+]|\d+[.)])[ \t]+\S/.test(line);
const isSetextUnderline = (line) => /^ {0,3}=+[ \t]*$/.test(line) || /^ {0,3}-+[ \t]*$/.test(line);
const isBlockquote = (line) => /^ {0,3}>/.test(line);
const isHtmlBlockStart = (line) => HTML_TYPE1_RE.test(line) || HTML_TYPE6_RE.test(line);
function isParagraphBoundary(line) {
  return isBlank(line) || fenceMatch(line) !== null || isATX(line) || isThematic(line)
    || isList(line) || isSetextUnderline(line) || isBlockquote(line) || isHtmlBlockStart(line);
}

// —— 错误层：源行状态机只判三类未闭合（围栏 > 注释 > 跨度优先级），不产 IR ——
function backtickRuns(line) {
  const runs = [];
  let j = 0;
  while (j < line.length) {
    if (line[j] === '`') {
      let m = 1;
      while (line[j + m] === '`') m += 1;
      runs.push({ s: j, e: j + m, len: m });
      j += m;
    } else j += 1;
  }
  const nextSameEnd = new Array(runs.length).fill(-1);
  const lastByLen = new Map();
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    if (lastByLen.has(runs[i].len)) nextSameEnd[i] = lastByLen.get(runs[i].len);
    lastByLen.set(runs[i].len, runs[i].e);
  }
  // byStart：起始位置 → runs 下标的 O(1) 位置索引（run 起始唯一，与 runs 同源构造，
  //   键恒为 run.s），替代逐反引号的 findIndex 线性查找。
  const byStart = new Map();
  for (let r = 0; r < runs.length; r += 1) byStart.set(runs[r].s, r);
  return { runs, nextSameEnd, byStart };
}
function isEscaped(line, idx) {
  let bs = 0;
  for (let k = idx - 1; k >= 0 && line[k] === '\\'; k -= 1) bs += 1;
  return bs % 2 === 1;
}
// 代码跨度内容规则：内容首尾均为空格且非全空格时，各去一个空格。
function stripCodeSpanSpaces(content) {
  if (content.length >= 2 && content[0] === ' ' && content[content.length - 1] === ' ' && content.trim() !== '') {
    return content.slice(1, -1);
  }
  return content;
}
function buildSpanIndex(lines, runsByLine) {
  const byLen = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const seen = new Set();
    for (const r of runsByLine[i].runs) {
      if (seen.has(r.len)) continue;
      seen.add(r.len);
      if (!byLen.has(r.len)) byLen.set(r.len, []);
      byLen.get(r.len).push(i);
    }
  }
  const boundaryAfter = new Array(lines.length);
  let nextBoundary = lines.length;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    boundaryAfter[i] = nextBoundary;
    if (isParagraphBoundary(lines[i])) nextBoundary = i;
  }
  return { byLen, boundaryAfter };
}
function findCrossLineClose(index, startIdx, len) {
  const arr = index.byLen.get(len);
  if (!arr) return -1;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= startIdx) lo = mid + 1; else hi = mid;
  }
  return lo < arr.length && arr[lo] < index.boundaryAfter[startIdx] ? arr[lo] : -1;
}
// 逐行状态扫描：产出每行处理前快照（供 literal 钩子）、逐行行内节点 inlines、
//   与未闭合错误集。CommonMark AST 决定块结构，本状态机决定跨行跨度/注释的逐行行内
//   切分（AST 行内节点无位置且换行折叠，无法还原逐行视图）。
// literal 命中（true/'inert'）的行不推进状态（与旧词法器同口径）。
// commentBlind 策略：注释不掩蔽、围栏在注释内照常开启/关闭（「注释盲＝更严」方向的
//   显式策略参数，替代各消费方自带围栏状态机；inComment 恒 false，注释按普通文本扫描）。
function scanSourceStates(lines, literal, commentBlind) {
  const states = [];
  const inlinesByLine = [];
  const errors = [];
  // 每行反引号串索引只构建一次：spanIndex 与逐行扫描共用同一 runsByLine，
  //   消除未闭合候选串逐次重建整行索引的 O(N²) 退化。
  const runsByLine = lines.map((line) => backtickRuns(line));
  const spanIndex = buildSpanIndex(lines, runsByLine);
  let fence = null;
  let fenceOpenLine = 0;
  let inComment = false;
  let commentStartLine = 0;
  let spanLen = null;
  let spanStartLine = 0;
  const scanLine = (line, i) => {
    if (fence) {
      const m = fenceMatch(line);
      if (m && fenceCloses(fence, m)) fence = null;
      return [];
    }
    if (spanLen) {
      const len = spanLen;
      const run = runsByLine[i].runs.find((r) => r.len === len);
      if (!run) return [{ type: 'CodeSpan', content: stripCodeSpanSpaces(line), raw: line }];
      // 闭合串在行首（run.s === 0）时仍须产出节点（raw 含闭合串本身），否则 view
      //   丢列位（view 长度 < 源行长度）。空前缀内容为 ''，raw 只含闭合串。
      const inlines = [{ type: 'CodeSpan', content: stripCodeSpanSpaces(line.slice(0, run.s)), raw: line.slice(0, run.e) }];
      spanLen = null;
      // 余段继续走常规行内扫描（textStart 从闭合串之后起算）。
      return inlines.concat(scanFrom(line, i, run.e));
    }
    // 围栏开启优先于跨度/注释扫描（围栏标记行本身不参与跨度判定）。
    if (!inComment) {
      const fm = fenceMatch(line);
      if (fm) { fence = { ch: fm.ch, len: fm.len }; fenceOpenLine = i + 1; return []; }
    }
    return scanFrom(line, i, 0);
  };
  const scanFrom = (line, i, cursor0) => {
    const inlines = [];
    let cursor = cursor0;
    let textStart = cursor0;
    // 行内最后一个 `>` 的位置：候选 `<` 已越过它时标签正则不可能匹配，先行短路。
    const lastGt = line.lastIndexOf('>');
    const emitText = (upto) => {
      if (upto > textStart) inlines.push({ type: 'Text', value: line.slice(textStart, upto) });
      textStart = upto;
    };
    // 单调缓存：nextComment / nextTick / nextLt 为「cursor 之后首个出现位置」；cursor
    //   前进越过缓存值时才重算，命中 -1（无更多出现）后不再重扫行尾，避免每轮 indexOf
    //   全长重扫的平方级（针不存在时每轮都扫到行尾）。
    let nextComment = commentBlind ? -1 : line.indexOf('<!--', cursor);
    let nextTick = line.indexOf('`', cursor);
    let nextLt = line.indexOf('<', cursor);
    while (cursor < line.length) {
      if (inComment) {
        const end = line.indexOf('-->', cursor);
        const raw = end < 0 ? line.slice(cursor) : line.slice(cursor, end + 3);
        emitText(cursor);
        inlines.push({ type: 'HtmlComment', raw });
        if (end < 0) { textStart = line.length; return inlines; }
        inComment = false;
        cursor = end + 3;
        textStart = cursor;
        continue;
      }
      if (nextComment >= 0 && cursor > nextComment) nextComment = commentBlind ? -1 : line.indexOf('<!--', cursor);
      if (nextTick >= 0 && cursor > nextTick) nextTick = line.indexOf('`', cursor);
      if (nextLt >= 0 && cursor > nextLt) nextLt = line.indexOf('<', cursor);
      // 标签扫描：沿 nextLt 单调推进，只处理首个非转义、非注释起始的 `<`（与逐字
      //   扫描语义等价：转义 `<` 逐个跳过，注释起始与首个候选决定是否成标签）。
      let tagAt = -1;
      let tagRaw = null;
      while (nextLt >= 0) {
        const k = nextLt;
        if (!commentBlind && line.startsWith('<!--', k)) break;
        // 反斜杠转义的 `<` 是字面量，不作标签；跳过继续找下一个 `<`。
        if (isEscaped(line, k)) { nextLt = line.indexOf('<', k + 1); continue; }
        if (k > lastGt) break;
        HTML_TAG_RE.lastIndex = k;
        const m = HTML_TAG_RE.exec(line);
        if (m) { tagAt = k; tagRaw = m[0]; }
        break;
      }
      if (tagAt >= 0 && (nextTick < 0 || tagAt < nextTick) && (nextComment < 0 || tagAt < nextComment)) {
        emitText(tagAt);
        inlines.push({ type: 'HtmlInline', raw: tagRaw });
        cursor = tagAt + tagRaw.length;
        textStart = cursor;
        continue;
      }
      if (nextComment >= 0 && (nextTick < 0 || nextComment < nextTick)) {
        emitText(nextComment);
        const end = line.indexOf('-->', nextComment + 4);
        const raw = end < 0 ? line.slice(nextComment) : line.slice(nextComment, end + 3);
        inlines.push({ type: 'HtmlComment', raw });
        if (end < 0) { inComment = true; commentStartLine = i + 1; textStart = line.length; return inlines; }
        cursor = end + 3;
        textStart = cursor;
        continue;
      }
      if (nextTick < 0) { emitText(line.length); return inlines; }
      emitText(nextTick);
      const { runs, nextSameEnd, byStart } = runsByLine[i];
      const runIdx = byStart.get(nextTick);
      if (runIdx === undefined) { textStart = nextTick + 1; cursor = nextTick + 1; continue; }
      const run = runs[runIdx];
      if (isEscaped(line, run.s)) { cursor = run.e; continue; }
      if (nextSameEnd[runIdx] >= 0) {
        const content = stripCodeSpanSpaces(line.slice(run.e, nextSameEnd[runIdx] - run.len));
        inlines.push({ type: 'CodeSpan', content, raw: line.slice(run.s, nextSameEnd[runIdx]) });
        cursor = nextSameEnd[runIdx];
        textStart = cursor;
        continue;
      }
      if (findCrossLineClose(spanIndex, i, run.len) >= 0) {
        spanLen = run.len;
        spanStartLine = i + 1;
        const rest = line.slice(run.e);
        inlines.push({ type: 'CodeSpan', content: stripCodeSpanSpaces(rest), raw: line.slice(run.s) });
        textStart = line.length;
        return inlines;
      }
      errors.push({ kind: 'unclosed-span', line: i + 1, detail: '跨行跨度未闭合（同段落内无等长闭合串）' });
      inlines.push({ type: 'Unparsed', raw: line.slice(run.s) });
      textStart = line.length;
      return inlines;
    }
    emitText(line.length);
    return inlines;
  };
  const literalHits = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const snap = { fence: fence ? { ...fence } : null, inComment, span: spanLen ? { len: spanLen } : null };
    states.push(snap);
    if (literal) {
      const lit = literal(line, [], snap);
      if (lit === 'inert') { literalHits.set(i + 1, 'inert'); inlinesByLine.push([]); continue; }
      if (lit) { literalHits.set(i + 1, 'literal'); inlinesByLine.push([{ type: 'Text', value: line }]); continue; }
    }
    inlinesByLine.push(scanLine(line, i));
  }
  if (fence) errors.push({ kind: 'unclosed-fence', line: fenceOpenLine, detail: '围栏未闭合至 EOF' });
  if (inComment) errors.push({ kind: 'unclosed-comment', line: commentStartLine || 1, detail: 'HTML 注释未闭合至 EOF' });
  if (spanLen) errors.push({ kind: 'unclosed-span', line: spanStartLine || 1, detail: '跨行跨度未闭合至 EOF' });
  return { states, inlinesByLine, errors, literalHits };
}

function viewOf(inlines) {
  return inlines.map((n) => {
    if (n.type === 'Text') return n.value;
    if (n.type === 'CodeSpan') return n.raw;
    if (n.type === 'HtmlComment') return ' '.repeat(n.raw.length);
    if (n.type === 'HtmlInline') return n.raw;
    return n.raw || '';
  }).join('');
}
function isSeparatorLine(line) {
  if (!line.includes('|')) return false;
  const cells = splitSourceCells(line);
  if (cells.length && cells[0].trim() === '') cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
}
function splitSourceCells(line) {
  const cells = [];
  let cur = '';
  for (let j = 0; j < line.length; j += 1) {
    if (line[j] === '\\' && line[j + 1] === '|') { cur += '|'; j += 1; continue; }
    if (line[j] === '|') { cells.push(cur); cur = ''; continue; }
    cur += line[j];
  }
  cells.push(cur);
  return cells;
}
function headerHasPipe(inlines) {
  return inlines.some((n) => n.type === 'Text' && /(?:^|[^\\])\|/.test(n.value));
}
// 按未转义 | 切分行内节点为单元格（CodeSpan/HtmlInline 整段归当前格，HtmlComment 掩蔽跳过）。
function splitTableCells(inlines) {
  const cells = [[]];
  for (const n of inlines || []) {
    // 空内容 CodeSpan 为分隔符标记（跨行跨度闭合串在行首时产出，raw 仅含闭合串），
    //   非单元格内容：跳过，避免污染首格空白边界判定。
    if (n.type === 'CodeSpan' && n.content === '') continue;
    if (n.type === 'Text') {
      let seg = '';
      const flush = () => { if (seg.length) { cells[cells.length - 1].push({ type: 'Text', value: seg }); seg = ''; } };
      for (let j = 0; j < n.value.length; j += 1) {
        if (n.value[j] === '\\' && n.value[j + 1] === '|') { seg += '|'; j += 1; continue; }
        if (n.value[j] === '|') { flush(); cells.push([]); continue; }
        seg += n.value[j];
      }
      flush();
    } else if (n.type === 'HtmlComment') {
      continue;
    } else if (n.type === 'Unparsed') {
      cells[cells.length - 1].push({ type: 'Text', value: n.raw });
    } else {
      cells[cells.length - 1].push(n);
    }
  }
  const isBlankCell = (c) => c.every((n) => n.type === 'Text' && n.value.trim() === '');
  if (cells.length && isBlankCell(cells[0])) cells.shift();
  if (cells.length && isBlankCell(cells[cells.length - 1])) cells.pop();
  return cells;
}

function parseMarkdown(text, options = {}) {
  const srcLines = String(text ?? '').split(/\r?\n/);
  // 一次状态机扫描：逐行 inlines + 未闭合错误 + literal 命中（块结构仍由 AST 决定）。
  const scan = scanSourceStates(srcLines, options.literal || null, !!options.commentBlind);
  const errors = scan.errors.filter((e) => !(e.kind === 'unclosed-comment' && options.allowUnclosedComment));
  const inlinesByLine = scan.inlinesByLine;
  // 错误先行快速通道：存在未闭合错误时消费方一律 fail-closed 不消费 blocks，
  //   跳过 AST 块结构重建（病态未闭合跨度文档上 CommonMark 核心为超线性），
  //   逐行投影由状态机直接产出（围栏 kind 由行前状态重建）。
  if (errors.length > 0 && !options.literal) {
    const lines = srcLines.map((line, i) => {
      const st = scan.states[i];
      let kind = 'prose';
      if (st.fence) {
        const m = fenceMatch(line);
        kind = m && fenceCloses(st.fence, m) ? 'fence-close' : 'fence';
      } else if (!st.inComment && !st.span && fenceMatch(line)) {
        kind = 'fence-open';
      } else if (isBlank(line)) {
        kind = 'blank';
      }
      const inlines = inlinesByLine[i] || [];
      return { line: i + 1, kind, source: line, view: kind === 'fence-open' || kind === 'fence' || kind === 'fence-close' ? '' : viewOf(inlines), inlines, startedInComment: !!st.inComment };
    });
    // 错误态 blocks 仅作诊断投影（消费方 !ok 时 fail-closed 不采信）：围栏块与
    //   段落组装，不做表格/列表细分。
    const blocks = [];
    let openFence = null;
    let para = null;
    const flushPara = () => { if (para && para.lines.length) blocks.push(para); para = null; };
    lines.forEach((lv) => {
      if (lv.kind === 'fence-open') {
        flushPara();
        openFence = { type: 'FencedCode', info: (fenceMatch(lv.source) || {}).info?.trim() || '', openLine: lv.line, closeLine: null, lines: [] };
        blocks.push(openFence);
      } else if (lv.kind === 'fence') {
        if (openFence) openFence.lines.push({ line: lv.line, text: lv.source });
      } else if (lv.kind === 'fence-close') {
        if (openFence) { openFence.closeLine = lv.line; openFence = null; }
      } else if (lv.kind === 'blank') {
        flushPara();
      } else if (isATX(lv.source)) {
        flushPara();
        blocks.push({ type: 'Heading', level: lv.source.match(/^ {0,3}(#{1,6})[ \t]/)[1].length, line: lv.line, inlines: lv.inlines });
      } else {
        if (!para) para = { type: 'Paragraph', startLine: lv.line, endLine: lv.line, lines: [] };
        para.lines.push({ line: lv.line, inlines: lv.inlines });
        para.endLine = lv.line;
      }
    });
    flushPara();
    return { ok: false, blocks, lines, errors };
  }
  // literal 预处理：惰性行置空、可见字面量行换哨兵段（解析后按行号回填原文）。
  //   哨兵前缀按文档内不存在的唯一串选取（碰撞按构造排除）；回填只按行号索引，
  //   永不反查哨兵文本——哨兵仅防止载荷行被 CommonMark 误判为块结构。
  const literalPatches = scan.literalHits;
  let effectiveLines = srcLines;
  if (literalPatches.size) {
    let prefix = '__PG_LITERAL_';
    while (srcLines.some((l) => l.includes(prefix))) prefix += 'X';
    effectiveLines = srcLines.map((line, i) => {
      const hit = literalPatches.get(i + 1);
      if (hit === 'inert') return '';
      if (hit === 'literal') return prefix + (i + 1) + '__';
      return line;
    });
  }
  const ast = new commonmark.Parser().parse(effectiveLines.join('\n'));
  const blocks = [];
  const lineViews = [];
  const emittedLineNos = new Set();
  const emitLine = (lineNo, kind, source) => {
    if (emittedLineNos.has(lineNo)) throw new Error('duplicate-line-projection: line ' + lineNo);
    emittedLineNos.add(lineNo);
    const inlines = inlinesByLine[lineNo - 1] || [];
    lineViews.push({ line: lineNo, kind, source, view: kind === 'fence-open' || kind === 'fence' || kind === 'fence-close' ? '' : viewOf(inlines), inlines, startedInComment: false });
  };
  const emitTextLine = (lineNo, source) => emitLine(lineNo, 'prose', source);
  // html_block 续行分类走（单次解析内逐行分类，禁止二次 CommonMark 解析派生字符串）：
  //   CommonMark 会把 html_block 吞并至空行，适配层只取首行建 HtmlBlock、续行按
  //   正文块结构处理——此处用与 handleChild 同口径的谓词逐行重建（标题/围栏/列表/
  //   引用/thematic/setext/HTML 起始行/段落与表格），行视图仍取状态机 inlines。
  const handleContinuationLines = (fromLine, toLine) => {
    let k = fromLine;
    while (k <= toLine) {
      const line = effectiveLines[k - 1] || '';
      const st = scan.states[k - 1] || { fence: null, inComment: false, span: null };
      if (st.fence) {
        // 已在围栏内（围栏在区间前开启或闭合在 toLine 之外）：逐行按扫描态转移投影，
        //   本行后状态为空即闭合行；不自创围栏、不越界消费。
        const after = k < scan.states.length ? scan.states[k] : null;
        emitLine(k, (!after || !after.fence) ? 'fence-close' : 'fence', line);
        k += 1;
        continue;
      }
      if (!st.inComment && !st.span && fenceMatch(line)) {
        // 围栏开启：仅当扫描态判定非注释/非跨度时，fenceMatch 才算开启。
        const fm = fenceMatch(line);
        // 闭合行由扫描态转移确定（states[j-1].fence 非空且 states[j].fence 为空），
        //   查找不被 toLine 截断；消费只到 toLine，闭合在区间外时不自创闭合。
        let closeLine = null;
        for (let j = k + 1; j <= scan.states.length; j += 1) {
          const before = scan.states[j - 1];
          const after = j < scan.states.length ? scan.states[j] : null;
          if (before && before.fence && (!after || !after.fence)) { closeLine = j; break; }
        }
        const closedInRange = closeLine !== null && closeLine <= toLine;
        const contentEnd = closedInRange ? closeLine - 1 : toLine;
        blocks.push({ type: 'FencedCode', info: fm.info.trim(), openLine: k, closeLine: closedInRange ? closeLine : null, lines: Array.from({ length: contentEnd - k }, (_, t) => ({ line: k + 1 + t, text: effectiveLines[k + t] })) });
        emitLine(k, 'fence-open', line);
        for (let ln = k + 1; ln <= contentEnd; ln += 1) emitLine(ln, 'fence', effectiveLines[ln - 1]);
        if (closedInRange) emitLine(closeLine, 'fence-close', effectiveLines[closeLine - 1]);
        k = (closedInRange ? closeLine : toLine) + 1;
        continue;
      }
      if (isBlank(line)) { k += 1; continue; }
      if (isATX(line)) {
        blocks.push({ type: 'Heading', level: line.match(/^ {0,3}(#{1,6})[ \t]/)[1].length, line: k, inlines: inlinesByLine[k - 1] || [] });
        emitLine(k, 'prose', line);
        k += 1;
        continue;
      }
      if (isThematic(line)) { blocks.push({ type: 'Opaque', kind: 'thematic-break', line: k, text: line }); emitTextLine(k, line); k += 1; continue; }
      if (isList(line)) { blocks.push({ type: 'Opaque', kind: 'list', line: k, text: line }); emitLine(k, 'prose', line); k += 1; continue; }
      if (isBlockquote(line)) { blocks.push({ type: 'Opaque', kind: 'blockquote', line: k, text: line }); emitLine(k, 'prose', line); k += 1; continue; }
      if (isSetextUnderline(line)) { blocks.push({ type: 'Opaque', kind: 'setext', line: k, text: line }); emitTextLine(k, line); k += 1; continue; }
      if (isHtmlBlockStart(line)) {
        blocks.push({ type: 'HtmlBlock', kind: HTML_TYPE1_RE.test(line) ? 'type1' : 'type6', line: k, inlines: inlinesByLine[k - 1] || [] });
        emitLine(k, 'prose', line);
        k += 1;
        continue;
      }
      // 段落组：连续非边界行；首行含管道且次行分隔行时建 Table。
      const perLine = [];
      while (k <= toLine && !isParagraphBoundary(effectiveLines[k - 1] || '')) {
        perLine.push({ line: k, inlines: inlinesByLine[k - 1] || [] });
        k += 1;
      }
      if (!perLine.length) { k += 1; continue; }
      const secondSource = effectiveLines[perLine[0].line];
      if (perLine.length >= 2 && headerHasPipe(perLine[0].inlines) && secondSource !== undefined && isSeparatorLine(secondSource)) {
        const rows = [];
        for (let t = 2; t < perLine.length; t += 1) rows.push({ line: perLine[t].line, cells: splitTableCells(perLine[t].inlines) });
        blocks.push({ type: 'Table', startLine: perLine[0].line, header: { line: perLine[0].line, cells: splitTableCells(perLine[0].inlines) }, rows, separatorLine: perLine[0].line + 1 });
        perLine.forEach((pl) => emitLine(pl.line, 'prose', effectiveLines[pl.line - 1]));
      } else {
        blocks.push({ type: 'Paragraph', startLine: perLine[0].line, endLine: perLine[perLine.length - 1].line, lines: perLine });
        perLine.forEach((pl) => emitLine(pl.line, 'prose', effectiveLines[pl.line - 1]));
      }
    }
  };
  const handleChild = (child, offset) => {
    const sl = child.sourcepos[0][0] + offset;
    const el = child.sourcepos[1][0] + offset;
    if (child.type === 'heading') {
      const firstLine = effectiveLines[sl - 1] || '';
      if (isATX(firstLine)) {
        const inlines = inlinesByLine[sl - 1] || [];
        blocks.push({ type: 'Heading', level: firstLine.match(/^ {0,3}(#{1,6})[ \t]/)[1].length, line: sl, inlines });
        emitLine(sl, 'prose', effectiveLines[sl - 1]);
        for (let ln = sl + 1; ln <= el; ln += 1) emitTextLine(ln, effectiveLines[ln - 1]);
      } else {
        // setext 降级：首行 Paragraph + 下划线行 Opaque。
        const inlines = inlinesByLine[sl - 1] || [];
        blocks.push({ type: 'Paragraph', startLine: sl, endLine: sl, lines: [{ line: sl, inlines }] });
        emitLine(sl, 'prose', effectiveLines[sl - 1]);
        for (let ln = sl + 1; ln <= el; ln += 1) {
          blocks.push({ type: 'Opaque', kind: 'setext', line: ln, text: effectiveLines[ln - 1] });
          emitTextLine(ln, effectiveLines[ln - 1]);
        }
      }
      return;
    }
    if (child.type === 'code_block') {
      const firstLine = effectiveLines[sl - 1] || '';
      const fm = fenceMatch(firstLine);
      if (fm) {
        const contentLines = String(child.literal || '').split('\n');
        if (contentLines.length && contentLines[contentLines.length - 1] === '') contentLines.pop();
        const closeLine = el > sl && fenceMatch(effectiveLines[el - 1] || '') ? el : null;
        blocks.push({ type: 'FencedCode', info: fm.info.trim(), openLine: sl, closeLine, lines: contentLines.map((t, k) => ({ line: sl + 1 + k, text: t })) });
        emitLine(sl, 'fence-open', firstLine);
        for (let ln = sl + 1; ln < el; ln += 1) emitLine(ln, 'fence', effectiveLines[ln - 1]);
        if (closeLine) emitLine(el, 'fence-close', effectiveLines[el - 1]);
        else if (el > sl) emitLine(el, 'fence', effectiveLines[el - 1]);
        return;
      }
      // 缩进代码块降级为 Paragraph（与紧邻后续段落合并，保旧解析器单段落口径）。
      const rawLines = String(child.literal || '').split('\n');
      if (rawLines.length && rawLines[rawLines.length - 1] === '') rawLines.pop();
      const paraLines = rawLines.map((t, k) => ({ line: sl + k, inlines: inlinesByLine[sl + k - 1] || [{ type: 'Text', value: t }] }));
      blocks.push({ type: 'Paragraph', startLine: sl, endLine: sl + paraLines.length - 1, lines: paraLines, _indented: true });
      paraLines.forEach((pl) => emitLine(pl.line, 'prose', effectiveLines[pl.line - 1]));
      return;
    }
    if (child.type === 'paragraph') {
      const perLine = [];
      for (let ln = sl; ln <= el; ln += 1) perLine.push(inlinesByLine[ln - 1] || []);
      const firstInlines = perLine[0] || [];
      const secondSource = effectiveLines[sl];
      if (perLine.length >= 2 && headerHasPipe(firstInlines) && secondSource !== undefined && isSeparatorLine(secondSource)) {
        // 表格行用状态机逐行 inlines 切分：跨行跨度/注释状态已在扫描层处理，
        //   转义管道在 Text 节点中保留（与子集解析器同口径）。
        const headerInlines = firstInlines;
        const rows = [];
        for (let k = 2; k < perLine.length; k += 1) rows.push({ line: sl + k, cells: splitTableCells(perLine[k]) });
        blocks.push({ type: 'Table', startLine: sl, header: { line: sl, cells: splitTableCells(headerInlines) }, rows, separatorLine: sl + 1 });
        emitLine(sl, 'prose', effectiveLines[sl - 1]);
        emitLine(sl + 1, 'prose', secondSource);
        for (let k = 2; k < perLine.length; k += 1) emitLine(sl + k, 'prose', effectiveLines[sl + k - 1]);
        return;
      }
      const paraLines = perLine.map((inlines, k) => ({ line: sl + k, inlines }));
      blocks.push({ type: 'Paragraph', startLine: sl, endLine: sl + paraLines.length - 1, lines: paraLines });
      paraLines.forEach((pl) => emitLine(pl.line, 'prose', effectiveLines[pl.line - 1]));
      return;
    }
    if (child.type === 'html_block') {
      const literalLines = String(child.literal || '').split('\n');
      if (literalLines[0] && literalLines[0].startsWith('<!--')) {
        // 注释块：逐行按正文行处理（跨行注释状态已在状态机扫描层跟踪）。
        //   commentBlind 策略下围栏在注释内照常开启/关闭——行 kind 必须取 scan
        //   围栏状态（行前快照），否则已闭合围栏对在注释内丢失配对。
        for (let k = 0; k < literalLines.length; k += 1) {
          const ln = sl + k;
          const source = effectiveLines[ln - 1] || '';
          let kind = 'prose';
          if (options.commentBlind) {
            const st = scan.states[ln - 1];
            if (st && st.fence) {
              const m = fenceMatch(source);
              kind = m && fenceCloses(st.fence, m) ? 'fence-close' : 'fence';
            } else if (fenceMatch(source)) {
              kind = 'fence-open';
            }
          }
          emitLine(ln, kind, source);
        }
        return;
      }
      const firstLine = effectiveLines[sl - 1] || '';
      const isType1 = HTML_TYPE1_RE.test(firstLine);
      const isType6 = HTML_TYPE6_RE.test(firstLine);
      if (isType1 || isType6) {
        blocks.push({ type: 'HtmlBlock', kind: isType1 ? 'type1' : 'type6', line: sl, inlines: inlinesByLine[sl - 1] || [] });
        emitLine(sl, 'prose', firstLine);
      } else {
        // type 7 行内标签独占行（如 <span>）：CommonMark 归 paragraph，按正文行处理。
        emitTextLine(sl, firstLine);
      }
      if (el > sl) {
        // html_block 续行逐行分类（单次解析内）：只取首行建块，续行按正文块结构处理。
        handleContinuationLines(sl + 1, el);
      }
      return;
    }
    if (child.type === 'list' || child.type === 'block_quote') {
      const kindName = child.type === 'list' ? 'list' : 'blockquote';
      for (let ln = sl; ln <= el; ln += 1) {
        blocks.push({ type: 'Opaque', kind: kindName, line: ln, text: effectiveLines[ln - 1] });
        emitLine(ln, 'prose', effectiveLines[ln - 1]);
      }
      return;
    }
    if (child.type === 'thematic_break') {
      blocks.push({ type: 'Opaque', kind: 'thematic-break', line: sl, text: effectiveLines[sl - 1] });
      emitTextLine(sl, effectiveLines[sl - 1]);
      return;
    }
    // 其余块类型（custom_block 等）：按正文行兜底。
    for (let ln = sl; ln <= el; ln += 1) emitTextLine(ln, effectiveLines[ln - 1]);
  };
  const walkAst = (node, offset) => {
    for (let child = node.firstChild; child; child = child.next) handleChild(child, offset);
  };
  walkAst(ast, 0);
  // 合并缩进降级段与紧邻后续段落（CommonMark 已拆分，旧解析器视作同一段落）。
  for (let bi = blocks.length - 2; bi >= 0; bi -= 1) {
    const prev = blocks[bi];
    const next = blocks[bi + 1];
    if (prev._indented && next.type === 'Paragraph' && next.startLine === prev.endLine + 1) {
      prev.lines.push(...next.lines);
      prev.endLine = next.endLine;
      blocks.splice(bi + 1, 1);
    }
  }
  blocks.forEach((b) => { delete b._indented; });
  // 空行与未覆盖行补齐（行号连续、无缺行）。
  const byLine = new Map(lineViews.map((lv) => [lv.line, lv]));
  const filled = [];
  for (let ln = 1; ln <= srcLines.length; ln += 1) {
    const existing = byLine.get(ln);
    if (existing) { filled.push(existing); continue; }
    const src = srcLines[ln - 1];
    if (isBlank(src)) {
      filled.push({ line: ln, kind: 'blank', source: src, view: '', inlines: [], startedInComment: false });
      continue;
    }
    const inlines = inlinesByLine[ln - 1] || [{ type: 'Text', value: src }];
    filled.push({ line: ln, kind: 'prose', source: src, view: viewOf(inlines), inlines, startedInComment: false });
  }
  // literal 回填：惰性行掩蔽、可见字面量行按扫描 inlines 投影（状态机已按命中态产出 inlines）。
  for (const ln of literalPatches.keys()) {
    const idx = ln - 1;
    const inlines = inlinesByLine[idx] || [];
    filled[idx] = { line: ln, kind: 'prose', source: srcLines[idx], view: literalPatches.get(ln) === 'inert' ? '' : viewOf(inlines), inlines, startedInComment: false };
  }
  return { ok: errors.length === 0, blocks, lines: filled, errors };
}

module.exports = { parseMarkdown, splitTableCells, scanSourceStates };
