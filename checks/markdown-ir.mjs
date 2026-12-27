// checks/markdown-ir.mjs — 类型化文档模型（typed IR）唯一契约。
// 本文件零逻辑：仅冻结节点形状、错误种类闭集、上下文策略参数与不变量文档。
// 实现（checks/markdown-parse.cjs）与全部选择器只能消费本文件声明的形状；
// 形状变更必须先改本文件，再改实现与选择器，禁止实现先行漂移。
//
// 解析结果：{ ok, blocks, lines, errors }
//   - ok === (errors.length === 0)；ok=false 时消费方必须 fail-closed，不得部分消费 blocks。
//   - errors 种类封闭：'unclosed-fence' | 'unclosed-comment' | 'unclosed-span'。
//   - blocks 与 lines 均按源行 1 起编号；blocks 只含语义块，lines 为逐行投影（同一次解析产出）。
//
// 块级节点（type 闭集）：
//   Heading    { type, level: 1..6, line, inlines }
//   FencedCode { type, info, openLine, closeLine: number|null, lines: [{ line, text }] }
//   Paragraph  { type, startLine, endLine, lines: [{ line, inlines }] }
//   Table      { type, startLine, header: { line, cells }, rows: [{ line, cells }], separatorLine }
//              cells = 行内节点数组（见下）；单元格切分只在行内 Text 节点上按未转义 | 切，
//              CodeSpan 内容整段归当前格、HtmlComment 掩蔽为等长空白。
//   HtmlBlock  { type, kind: 'type1'|'type6', line, inlines }
//   Opaque     { type, kind: 'list'|'blockquote'|'thematic-break'|'setext', line, text }
// 行内节点（type 闭集）：
//   Text        { type, value }
//   CodeSpan    { type, content, raw }   raw 含首尾反引号串原文；content 为跨度内原文
//                                        （跨行时以 '\n' 连接各行片段）。
//   HtmlComment { type, raw }            掩蔽节点，raw 为注释原文（含 <!-- / -->）。
//   HtmlInline  { type, raw }            不透明内联 HTML 标签。
//   Unparsed    { type, raw }            仅出现在 ok=false 的 lines 投影中（未闭合跨度行）。
//
// 逐行投影 lines[i] = { line, kind, source, view, inlines }
//   kind 为解析状态闭集（非语义块类型）：'fence-open'|'fence'|'fence-close'|'blank'|'prose'。
//   语义块类型（Heading/Paragraph/Table/HtmlBlock/Opaque/FencedCode）只存在于
//   blocks[].type——lines 是逐行状态投影（围栏态/空白/正文态），不复述块分类，
//   避免双分类真相源；消费方按 kind 判围栏/空白，按 blocks 判语义。
//   view 掩蔽四不变量（与旧词法器同源语义）：围栏行→''；注释片段→等长空白；
//   跨度保留反引号原文；优先级 围栏 > 注释 > 跨度。
//
// 行内层单源声明：逐行行内切分（CodeSpan/HtmlComment/HtmlInline/Unparsed、跨行跨度
//   逐行分段、未闭合三错误）由适配层 scanSourceStates 状态机决定；块结构由冻结的
//   CommonMark 决定。CommonMark 行内节点无 sourcepos 且换行折叠，无法还原逐行归属，
//   故行内层不取 CommonMark 行内节点——两者分叉由 checks/markdown-inline-diff-selftest.mjs
//   差分模糊登记制度量（未闭合 fail-closed、跨行折叠、注释块/未闭合注释两类登记
//   分叉），未登记分叉判红。
//
// 续行块分类单源声明：html_block 续行（CommonMark 吞并至空行）的块分类由适配层
//   handleContinuationLines 逐行分类决定（与顶层 CommonMark 块分类同口径谓词）；
//   CommonMark 把续行并入单个 html_block，二者分叉同样由差分登记制度量
//   （GFM 表格、setext 降级两类登记分叉），未登记分叉判红。
//
// 上下文策略参数：parseMarkdown(text, { allowUnclosedComment, commentBlind })。
//   allowUnclosedComment=true 时文末未闭合注释不记 unclosed-comment 错误
//   （载荷上下文 `<!--` 可能为数据）；默认 false。
//   未闭合围栏 / 未闭合跨度在任何上下文下均为错误（无策略豁免）。
//   commentBlind=true 时注释不掩蔽、围栏在注释内照常开启/关闭（「注释盲＝更严」
//   方向的显式策略参数）：供 riskFencePairs、schema-rule-executor、reference-gate
//   等围栏剥离消费，禁止各消费方自带围栏状态机。

export const IR_ERROR_KINDS = Object.freeze(['unclosed-fence', 'unclosed-comment', 'unclosed-span']);
export const IR_BLOCK_TYPES = Object.freeze(['Heading', 'FencedCode', 'Paragraph', 'Table', 'HtmlBlock', 'Opaque']);
export const IR_INLINE_TYPES = Object.freeze(['Text', 'CodeSpan', 'HtmlComment', 'HtmlInline', 'Unparsed']);
export const IR_LINE_KINDS = Object.freeze(['fence-open', 'fence', 'fence-close', 'blank', 'prose']);

// JSDoc 类型定义（供编辑器与审查锚定，非运行时逻辑）：
/**
 * @typedef {{ type: 'Text', value: string }
 *         | { type: 'CodeSpan', content: string, raw: string }
 *         | { type: 'HtmlComment', raw: string }
 *         | { type: 'HtmlInline', raw: string }
 *         | { type: 'Unparsed', raw: string }} InlineNode
 * @typedef {{ kind: string, line: number, detail: string }} ParseError
 * @typedef {{ ok: boolean, blocks: object[], lines: object[], errors: ParseError[] }} ParseResult
 */
export {};
