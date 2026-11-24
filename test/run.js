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

/**
 * 测试跑在安卓手机的 proot 容器里, 设备休眠时进程会被整体冻结。
 * 表现非常有迷惑性: 页面内 performance.now() 只走了 7 秒, node 侧却等了 140 秒
 * (Date.now 会累计挂起时间), 单次全量能从 50 秒退化到 20 分钟。用 Termux 的
 * wake-lock 兜住; 拿不到就静默跳过(不影响正确性, 只是慢)。
 */
try {
  const { spawnSync } = require('child_process');
  spawnSync('termux-wake-lock', [], { stdio: 'ignore' });
  process.on('exit', () => spawnSync('termux-wake-unlock', [], { stdio: 'ignore' }));
} catch {}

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
