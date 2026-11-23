#!/usr/bin/env node
/**
 * 回归测试入口。
 *
 *   node test/run.js              # 跑全部
 *   node test/run.js mime         # 只跑名字包含 "mime" 的用例
 *
 * 退出码: 0 全部通过 / 1 有失败(可直接用于 CI)。
 */
'use strict';

const { runAll } = require('./harness');
const { CASES } = require('./cases');

const filter = process.argv[2];
const cases = filter ? CASES.filter(([name]) => name.includes(filter)) : CASES;

if (!cases.length) {
  console.error(`没有匹配 "${filter}" 的用例`);
  process.exit(1);
}

console.log(`跑 ${cases.length} 个用例${filter ? `（筛选: ${filter}）` : ''}\n`);
runAll(cases).then(() => {
  if (process.exitCode) console.error('\n有失败用例');
  else console.log('\n全部通过');
});
