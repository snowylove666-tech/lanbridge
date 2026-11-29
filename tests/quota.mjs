// 小云每组限额（2.2.30）：每组 2 MB、单个 1 MB、总共 4 MB；超了只删自己组的；不限额的组照旧；总池满了先删占得最多的组。
// 用法：node tests/quota.mjs [LanBridgeRelay.exe]
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const exe = path.resolve(process.argv[2] || 'dist/LanBridgeRelay.exe');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-quota-')), RB = 'http://127.0.0.1:49494', K = 1024;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0, p;
const ok = (c, n, x) => { if (c) { passed++; console.log('  ✓ ' + n); } else { failed++; console.log('  ✗ ' + n + (x !== undefined ? '  ← ' + x : '')); } };
const A = 'a'.repeat(16), B = 'b'.repeat(16), F = 'f'.repeat(16);
const start = (...x) => { p = spawn(exe, ['--port', '49494', '--bind', '127.0.0.1', '--pool', path.join(root, 'pool'), '--log', root, '--pool-mb', '4', ...x], { stdio: 'ignore' }); return sleep(1000); };
const H = s => ({ 'X-LB-Pool': s.repeat(4) });
const put = async (s, kb) => { const r = await fetch(RB + '/f/' + s, { method: 'POST', headers: { ...H(s), 'X-LB-Meta': 'bWV0YQ==', 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(kb * K, 1) }); const j = await r.json(); await sleep(10); return { s: r.status, ...j }; };
const list = s => fetch(RB + '/f/' + s + '/list', { headers: H(s) }).then(r => r.json());
const has = (l, x) => l.files.some(f => f.id === x.id);
try {
  await start('--pool-space-mb', '2', '--pool-file-mb', '1', '--pool-free', F);
  let l = await list(A);
  ok(l.capMB === 2 && l.maxFileMB === 1, '普通组看到自己的额度', JSON.stringify(l));
  l = await list(F); ok(l.capMB === 4 && l.maxFileMB === 4, '不限额的组看到全部', JSON.stringify(l));
  const b1 = await put(B, 900);
  const a1 = await put(A, 900), a2 = await put(A, 900); l = await list(A);
  ok(has(l, a1) && has(l, a2) && l.usedMB === 1.8, '没超额都留着，已用只算自己的', l.usedMB);
  const a3 = await put(A, 900); l = await list(A);
  ok(!has(l, a1) && has(l, a2) && has(l, a3), '超额只删自己组最早的');
  ok(has(await list(B), b1), '别的组没被动');
  let code; try { code = (await put(A, 1500)).s; } catch (e) { code = 'reset'; }
  ok(code === 413 || code === 'reset', '单个太大放不进', code);
  l = await list(A); ok(has(l, a2) && has(l, a3), '被拒的大文件没把已有的挤掉');
  const f1 = await put(F, 2000); ok(f1.s === 200, '不限额的组能放超过单个限额的');
  ok(has(await list(F), f1) && has(await list(B), b1), '总池满：占得少的组和不限额的组留着');
  l = await list(A); ok(l.files.length === 1, '总池满：先删占得最多的组', l.files.length);
  const many = await Promise.all([1, 2, 3, 4, 5].map(() => put(B, 800))); l = await list(B);
  ok(many.every(x => x.s === 200) && l.usedMB <= 2, '同时传也不超额', l.usedMB);
  p.kill(); await sleep(800); await start();
  l = await list(A); ok(l.capMB === 4 && l.maxFileMB === 4, '不带限额参数：和以前一样');
} catch (e) { failed++; console.log('出错', e); }
finally { p && p.kill(); }
console.log(`\n合计：${passed} 项通过，${failed} 项失败`); process.exit(failed ? 1 : 0);
