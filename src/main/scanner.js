"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFile } = require("child_process");
const WIN = process.platform === "win32";
const SKIP_EXE = /(unins|uninst|setup|install|vc_?redist|vcredist|dxsetup|dotnet|crash|oalinst|redist|helper|updater|benchmark)/i;
const SKIP_DIR = /^(_?redist.*|directx|dotnet|vcredist|__installer|installer|crashpad.*|commonredist)$/i;
const SKIP_NAME = /^(Steamworks Common Redistributables|Steam Linux Runtime.*|Proton.*|SteamVR)$/i;
const KNOWN = [
  ["Ubisoft Connect", ["Program Files (x86)\\Ubisoft\\Ubisoft Game Launcher\\games", "Program Files\\Ubisoft\\Ubisoft Game Launcher\\games"]],
  ["EA app", ["Program Files\\EA Games", "Program Files (x86)\\EA Games", "Program Files\\Electronic Arts"]],
  ["Xbox app", ["XboxGames"]],
  ["Riot Games", ["Riot Games"]],
  ["Rockstar Games", ["Program Files\\Rockstar Games"]],
  ["Other", ["Games", "Program Files\\Games", "Program Files (x86)\\Games"]],
];
const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const drives = () => WIN ? "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(l => l + ":\\").filter(d => fs.existsSync(d)) : [];

function reg(args) {
  return new Promise(res => {
    if (!WIN) return res("");
    execFile("reg", ["query", ...args], { windowsHide: true, maxBuffer: 1 << 24 }, (e, out) => res(e ? "" : out));
  });
}
function parseReg(out) {
  const keys = []; let cur = null;
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (/^HKEY/.test(line)) { cur = { key: line.trim(), v: {} }; keys.push(cur); }
    else if (cur) { const m = line.match(/^\s+(.+?)\s+REG_\w+\s+(.*)$/); if (m) cur.v[m[1]] = m[2]; }
  }
  return keys;
}
const kv = (t, k) => { const m = t.match(new RegExp('"' + k + '"\\s+"([^"]*)"', "i")); return m ? m[1] : ""; };
const parseAcf = t => ({ id: kv(t, "appid"), name: kv(t, "name"), flags: +kv(t, "StateFlags") });

function findExe(root, depth = 3) {
  let best = null; const key = norm(path.basename(root));
  (function walk(d, n) {
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (n < depth && !SKIP_DIR.test(e.name)) walk(p, n + 1); }
      else if (/\.exe$/i.test(e.name) && !SKIP_EXE.test(e.name)) {
        let sz = 0; try { sz = fs.statSync(p).size; } catch {}
        const base = norm(e.name.replace(/\.exe$/i, ""));
        const score = sz + (base.length > 2 && (base.includes(key) || key.includes(base)) ? 1e12 : 0);
        if (!best || score > best.score) best = { p, score };
      }
    }
  })(root, 0);
  return best && best.p;
}
function scanFolder(root, source) {
  let es; try { es = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of es) {
    if (!e.isDirectory() || SKIP_DIR.test(e.name) || /^(riot client|common files)$/i.test(e.name)) continue;
    const exe = findExe(path.join(root, e.name));
    if (exe) out.push({ name: e.name, source, target: exe });
  }
  return out;
}
async function steam() {
  const roots = new Set(), home = os.homedir();
  const r = parseReg(await reg(["HKCU\\Software\\Valve\\Steam", "/v", "SteamPath"]));
  if (r[0] && r[0].v.SteamPath) roots.add(path.normalize(r[0].v.SteamPath));
  [path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Steam"), path.join(home, ".steam", "steam"),
   path.join(home, ".local", "share", "Steam"), path.join(home, "Library", "Application Support", "Steam")]
    .forEach(p => fs.existsSync(p) && roots.add(p));
  const libs = new Set(roots);
  for (const root of roots)
    for (const m of read(path.join(root, "steamapps", "libraryfolders.vdf")).matchAll(/"path"\s+"([^"]+)"/g))
      libs.add(m[1].replace(/\\\\/g, "\\"));
  const out = [];
  for (const l of libs) {
    const dir = path.join(l, "steamapps"); let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
      const a = parseAcf(read(path.join(dir, f)));
      if (!a.id || !a.name || SKIP_NAME.test(a.name) || !(a.flags & 4)) continue;
      out.push({ name: a.name, source: "Steam", target: "steam://rungameid/" + a.id });
    }
  }
  return out;
}
function epic() {
  const d = path.join(process.env.ProgramData || "C:\\ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests");
  let files = []; try { files = fs.readdirSync(d); } catch { return []; }
  const out = [];
  for (const f of files) {
    if (!f.endsWith(".item")) continue;
    let j; try { j = JSON.parse(read(path.join(d, f))); } catch { continue; }
    if (!j.DisplayName || !j.InstallLocation || !j.LaunchExecutable) continue;
    if (Array.isArray(j.AppCategories) && !j.AppCategories.includes("games")) continue;
    const exe = path.join(j.InstallLocation, j.LaunchExecutable);
    if (fs.existsSync(exe)) out.push({ name: j.DisplayName, source: "Epic Games", target: exe });
  }
  return out;
}
async function gog() {
  const keys = parseReg(await reg(["HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games", "/s"]));
  return keys.filter(k => k.v.gameName && k.v.exe && fs.existsSync(k.v.exe))
    .map(k => ({ name: k.v.gameName, source: "GOG", target: k.v.exe }));
}
async function scanAll(extra = []) {
  const [st, gg] = await Promise.all([steam(), gog()]);
  const all = [...st, ...epic(), ...gg];
  for (const d of drives()) for (const [src, rels] of KNOWN) for (const r of rels) all.push(...scanFolder(d + r, src));
  for (const f of extra) all.push(...scanFolder(f, "Custom folder"));
  const seen = new Set(), out = [];
  for (const g of all) {
    const k = norm(g.name), t = g.target.toLowerCase();
    if (seen.has(k) || seen.has(t)) continue;
    seen.add(k); seen.add(t); out.push(g);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
module.exports = { scanAll, epic, scanFolder, parseAcf, findExe };
