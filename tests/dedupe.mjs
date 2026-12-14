// 同一份内容不重复同步（2.2.32）：电脑上点“复制”、手机把电脑的内容又发回来，都不再当成一次新复制。
// 起三台隔离的电脑（假剪贴板）+ 一部手机（接口），数每台“动态”和手机历史里同一条出现了几次。
// 用法：node tests/dedupe.mjs [path\to\LanBridge.exe]
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';

const exe = path.resolve(process.argv[2] || 'dist/LanBridge.exe');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-dup-'));
const procs = []; let passed = 0, failed = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (c, n, x) => { if (c) { passed++; console.log('  ✓ ' + n); } else { failed++; console.log('  ✗ ' + n + (x !== undefined ? '  ← ' + x : '')); } };
function start(name, port, peers) {
  const data = path.join(root, name);
  const args = ['--data', data, '--port', String(port), '--headless', '--loopback', '--fake-clipboard', '--no-shell', '--name', name];
  for (const p of peers) args.push('--scan', '127.0.0.1:' + p);
  procs.push(spawn(exe, args, { stdio: 'ignore' }));
  return { name, port, data, base: 'http://127.0.0.1:' + port, token: null };
}
async function call(n, p, body, headers) {
  const r = await fetch(n.base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-LB-Local': n.token, 'Content-Type': 'application/json', ...(headers || {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error(p + ' ' + r.status + ' ' + (j.error || t)); return j;
}
async function ready(n) { for (let i = 0; i < 100; i++) { try { n.token = fs.readFileSync(path.join(n.data, 'desk-url.txt'), 'utf8').split('#t=')[1].trim(); await state(n); return; } catch { await sleep(150); } } throw new Error(n.name + ' 没起来'); }
const state = n => call(n, '/api/local/state'), local = (n, p, b) => call(n, '/api/local/' + p, b), test = (n, p, b) => call(n, '/api/test/' + p, b);
async function until(fn, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { } await sleep(200); } return null; }
async function pair(X, Y, yId) {
  await local(X, 'scan', {}); await until(async () => (await state(X)).nearby.find(n => n.id === yId));
  await local(X, 'connect', { id: yId });
  const req = await until(async () => (await state(Y)).requests[0]); await local(Y, 'answer', { id: req.id, allow: true });
}
const textFeed = async (n, t) => (await state(n)).feed.filter(f => f.kind === 'text' && f.text === t);
const imgFeed = async (n, name) => (await state(n)).feed.filter(f => f.kind === 'image' && (f.files || []).some(x => x.name === name));

try {
  const A = start('电脑A', 49421, [49422]), B = start('电脑B', 49422, [49421]), C = start('电脑C', 49423, [49421]);
  await ready(A); await ready(B); await ready(C);
  const aId = (await test(A, 'info')).id, bId = (await test(B, 'info')).id, cId = (await test(C, 'info')).id;
  await pair(A, B, bId);
  await until(async () => (await state(A)).devices.find(d => d.id === bId && d.state === 'online'));
  await pair(C, A, aId);
  const all = async () => { for (const [n, ids] of [[A, [bId, cId]], [B, [aId, cId]], [C, [aId, bId]]]) { const s = await state(n); if (!ids.every(id => s.devices.find(d => d.id === id && d.state === 'online'))) return false; } return true; };
  const linked = await until(all, 40000);
  if (!linked) for (const n of [A, B, C]) console.log('   ', n.name, JSON.stringify((await state(n)).devices.map(d => [d.name, d.state])), JSON.stringify((await state(n)).requests.map(r => r.name)));
  ok(linked, '三台电脑互相在线');
  const info = await test(A, 'info');
  const ph = await (await fetch(A.base + '/api/phone/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: info.pair, name: 'iPhone' }) })).json();
  const P = { 'X-LB-Token': ph.token, 'Content-Type': 'application/json' };
  const phoneText = t => fetch(A.base + '/api/phone/text', { method: 'POST', headers: P, body: JSON.stringify({ text: t }) }).then(r => r.json());
  const phoneHist = async t => (await (await fetch(A.base + '/api/phone/history', { headers: P })).json()).items.filter(x => x.text === t).length;
  const pcHist = async t => (await local(A, 'phone-history?limit=200')).items.filter(x => x.text === t).length;

  console.log('\n1. 手机发来一段，电脑上点“再复制一次”');
  const X = '手机发的 ' + Date.now();
  await phoneText(X);
  ok(await until(async () => (await test(B, 'clip')).text === X && (await test(C, 'clip')).text === X, 6000), '手机 → A，B、C 都收到');
  await sleep(1700); // 超过旧版“1.5 秒内同一段不重发”的窗口，像真人隔一会儿再点
  const before = [(await textFeed(A, X)).length, (await textFeed(B, X)).length, (await textFeed(C, X)).length];
  const fa = (await textFeed(A, X))[0];
  await local(A, 'recopy', { id: fa.id }); await sleep(1500);
  ok((await test(A, 'clip')).text === X, 'A 剪贴板里照样是这段（点了就能粘贴）');
  const after = [(await textFeed(A, X)).length, (await textFeed(B, X)).length, (await textFeed(C, X)).length];
  ok(JSON.stringify(after) === JSON.stringify(before), 'A 点“复制”后，三台的动态里都没多一条', before + ' → ' + after);
  ok(await phoneHist(X) === 0, '手机的“电脑复制过的”里没有把自己发的算进去');

  console.log('\n2. 别的电脑上点“复制”（B 收到后点）');
  const fb = (await textFeed(B, X))[0];
  await local(B, 'recopy', { id: fb.id }); await sleep(1500);
  const after2 = [(await textFeed(A, X)).length, (await textFeed(B, X)).length, (await textFeed(C, X)).length];
  ok(JSON.stringify(after2) === JSON.stringify(before), 'B 点“复制”，A、C 不会再收到一次（C 是从 A 那里收到的也认得出）', before + ' → ' + after2);

  console.log('\n3. 反过来：电脑复制，手机拿去用后又发回来');
  const Y = '电脑复制的 ' + Date.now();
  await test(A, 'copy', { kind: 'text', text: Y });
  ok(await until(async () => (await test(B, 'clip')).text === Y, 6000), 'A 复制 → B 收到');
  await sleep(1700); // 超过旧版“1.5 秒内同一段不重发”的窗口，像真人隔一会儿再点
  const yb = [(await textFeed(A, Y)).length, (await textFeed(B, Y)).length, (await textFeed(C, Y)).length, await phoneHist(Y)];
  const r = await phoneText(Y); await sleep(1500);
  const ya = [(await textFeed(A, Y)).length, (await textFeed(B, Y)).length, (await textFeed(C, Y)).length, await phoneHist(Y)];
  ok(r.ok && r.same, '手机发回同一段：电脑回一句“已经是这段了”', JSON.stringify(r));
  ok(JSON.stringify(ya) === JSON.stringify(yb), '三台动态和手机历史都没多一条', yb + ' → ' + ya);
  ok(await pcHist(Y) === 0, '电脑的“手机发来的”里也没记一条');
  ok((await test(B, 'clip')).text === Y, 'B 的剪贴板没被打扰');

  console.log('\n4. 真正的新内容照常同步');
  await local(A, 'recopy', { id: fa.id }); // X 已经不是现在这份了（现在是 Y）
  ok(await until(async () => (await test(B, 'clip')).text === X && (await test(C, 'clip')).text === X, 6000), '翻出以前那条 X 再点“复制”：B、C 剪贴板换回 X');
  const Z = '手机新发的 ' + Date.now();
  await phoneText(Z);
  ok(await until(async () => (await test(C, 'clip')).text === Z, 6000), '手机发新的一段照常同步');
  ok(await pcHist(Z) === 1, '电脑的“手机发来的”里记了一条');
  await phoneText(Z); await sleep(1200);
  ok(await pcHist(Z) === 1 && (await textFeed(A, Z)).length === 1, '手机把同一段连发两次，只算一次');

  console.log('\n5. 图片：B 收到的截图再点“复制”');
  const img = path.join(root, '截图.png'); fs.writeFileSync(img, crypto.randomBytes(5000)); // 字节随便：只看会不会重复
  await test(A, 'copy', { kind: 'image', paths: [img] });
  ok(await until(async () => { const c = await test(C, 'clip'); return c.kind === 'image'; }, 8000), 'A 截图 → C 收到');
  await sleep(1700);
  const ib = [(await imgFeed(A, '截图.png')).length, (await imgFeed(C, '截图.png')).length];
  const fbi = (await imgFeed(B, '截图.png'))[0];
  ok(!!fbi, 'B 的动态里有这张图');
  await local(B, 'recopy', { id: fbi.id }); await sleep(1500);
  const ia = [(await imgFeed(A, '截图.png')).length, (await imgFeed(C, '截图.png')).length];
  ok(JSON.stringify(ia) === JSON.stringify(ib), 'B 点“复制”这张图，A、C 不会再收到一次', ib + ' → ' + ia);
} catch (e) { failed++; console.log('出错', e); }
finally { procs.forEach(p => p.kill()); }
console.log(`\n合计：${passed} 项通过，${failed} 项失败`);
process.exit(failed ? 1 : 0);
