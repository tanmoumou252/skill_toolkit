// checks/markdown-parse.cjs — 唯一解析入口：委托 markdown-ir-adapter.cjs
// （CommonMark 冻结构建 → typed IR 适配层，接口见 checks/markdown-ir.mjs）。
'use strict';
module.exports = require('./markdown-ir-adapter.cjs');
