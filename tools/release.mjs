import { execSync } from 'node:child_process'; import fs from 'node:fs';
const [ver, notes] = process.argv.slice(2), tag = 'v' + ver, repo = 'snowylove666-tech/lanbridge';
const tok = execSync('git credential fill', { input: 'protocol=https\nhost=github.com\n\n' }).toString().match(/password=(.*)/)[1].trim();
const H = { Authorization: 'Bearer ' + tok, 'User-Agent': 'cli', Accept: 'application/vnd.github+json' };
const sha = execSync('git rev-parse HEAD').toString().trim();
const r = await fetch(`https://api.github.com/repos/${repo}/releases`, { method: 'POST', headers: H, body: JSON.stringify({ tag_name: tag, target_commitish: sha, name: tag, body: fs.readFileSync(notes, 'utf8'), draft: true }) });
const j = await r.json(); if (!r.ok) { console.log(r.status, j.message, JSON.stringify(j.errors || '')); process.exit(1); }
const assets = [];
for (const n of ['LanBridge.exe', 'LanBridgeRelay.exe']) {
  const u = await fetch(`https://uploads.github.com/repos/${repo}/releases/${j.id}/assets?name=${n}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync('dist/' + n) });
  const a = await u.json(); assets.push([n, u.status, a.size, a.digest]); if (!u.ok) { console.log('上传失败，草稿 ' + j.id, assets, a.message); process.exit(1); }
}
const p = await fetch(`https://api.github.com/repos/${repo}/releases/${j.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ draft: false, make_latest: 'true' }) });
const q = await p.json(); console.log(p.status, q.html_url, q.target_commitish, assets);
