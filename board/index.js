/**
 * 看板记账：余额、用量、设置与最后一轮。
 *
 * 2c 起不再作为独立插件启动 HTTP 服务；由 @local/pcr-character 的回环服务
 * 复用 handle() 分流 /ameth-* 请求。数据文件仍放在 board/ 下，首次请求时
 * 才迁移旧桌宠的数据，避免 PCR 测试或纯启动时写盘。
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');

/**
 * 旧桌宠可能位于本包同级，也可能是 profile 里的 link。
 * 两处都找一遍，只在目标不存在时复制一次。
 */
function legacyDirs() {
  const dirs = [path.join(path.dirname(here), 'ameth-companion')];
  try {
    const profiles = path.join(DATA_HOME, 'profiles');
    for (const name of fs.readdirSync(profiles)) {
      dirs.push(path.join(profiles, name, 'node_modules', '@local', 'ameth-companion'));
    }
  } catch {}
  return dirs;
}

function migrateLegacy(name) {
  const target = path.join(here, name);
  if (fs.existsSync(target)) return;
  for (const dir of legacyDirs()) {
    const source = path.join(dir, name);
    try {
      if (fs.existsSync(source)) {
        fs.copyFileSync(source, target);
        return;
      }
    } catch {}
  }
}
const ROOT = path.join(here, 'assets', 'spine');
const ROUTE = '/ameth-assets';
const BALANCE_ROUTE = '/ameth-balance';
const LAST_ROUTE = '/ameth-last-turn';
const APPROVAL_ROUTE = '/ameth-approval';
const USAGE_ROUTE = '/ameth-usage';
const SETTINGS_ROUTE = '/ameth-settings';
const EVENTS_ROUTE = '/ameth-events';
const DEBUG_ROUTE = '/ameth-debug';
const DEBUG_FILE = path.join(here, '.ameth-debug.log');
const REQ_FILE = path.join(here, '.ameth-req.log');
const BALANCE_URL = 'https://api.deepseek.com/user/balance';
// 挑一段没人会占的端口，避开常见工具（45871 之类被别的进程答话过）
const PORTS = [51423, 51424, 51425, 51426, 51427, 51428, 51429];

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.atlas': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.cysp': 'application/octet-stream',
  '.skel': 'application/octet-stream'
};

/** 过滤后的 manifest，启动时算一次；sendFile 直接吐这块 buffer。 */
let manifest = null;

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** 把 /ameth-assets/xxx 映射到 ROOT/xxx，返回绝对路径或 null（越界）。 */
function resolvePath(rawPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawPath, 'http://127.0.0.1').pathname);
  } catch {
    return null;
  }
  if (pathname.startsWith(ROUTE)) pathname = pathname.slice(ROUTE.length);
  if (pathname === '/' || pathname === '') pathname = '/manifest.json';
  const target = path.join(ROOT, pathname);
  return inside(ROOT, target) ? target : null;
}

/**
 * 只把真能用的角色交给前端：通用职业骨骼缺文件的（源站没有 0~9 这几套），
 * 就算角色本体下全了也拼不出骨架，直接标成不可用，免得点了报 404。
 * 骨架文件本身可以后下载，所以「有没有」由 files-index.json 说了算。
 */
const FILE_INDEX = path.join(ROOT, 'files-index.json');
let fileIndex = null;

/**
 * 素材清单：分发包里 unit/common/still 都不带实体文件，只在 files-index.json
 * 里记下「源站上有这些文件」。判断某个相对路径能不能用时先看本地，再查索引；
 * 索引也没有才当真缺失。开发目录没有索引文件，行为跟以前一模一样。
 */
function hasAsset(rel) {
  if (!rel) return false;
  if (fs.existsSync(path.join(ROOT, rel))) return true;
  try {
    if (!fileIndex) fileIndex = JSON.parse(fs.readFileSync(FILE_INDEX, 'utf8'));
  } catch {
    fileIndex = false;
  }
  if (!fileIndex) return false;
  const cut = rel.lastIndexOf('/');
  const dir = cut < 0 ? '' : rel.slice(0, cut);
  const name = cut < 0 ? rel : rel.slice(cut + 1);
  const list = fileIndex[dir];
  return Array.isArray(list) && list.indexOf(name) >= 0;
}

function readManifest() {
  const file = path.join(ROOT, 'manifest.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  // 职业骨骼 0~9 在源站是两位数命名（01_…、06_…），其余是原样
  const classFile = (t) => String(t).padStart(2, '0') + '_COMMON_BATTLE.cysp';
  const classes = (raw.classes || []).filter((t) => hasAsset('common/' + classFile(t)));
  const pick = (...rels) => rels.find((rel) => rel && hasAsset(rel)) || null;
  const units = (raw.units || []).map((u) => {
    const files = u.files || {};
    // type-0 那批走「单位专属骨架」：自己的 CHARA_BASE + 自己的 COMMON_BATTLE，没有公共 00 那套
    const ownBase = hasAsset('common/' + u.id + '_CHARA_BASE.cysp');
    const ownClass = hasAsset('common/' + u.id + '_COMMON_BATTLE.cysp');
    const baseRel = pick('common/' + u.id + '_CHARA_BASE.cysp', 'common/000000_CHARA_BASE.cysp');
    const classRel = pick('common/' + u.id + '_COMMON_BATTLE.cysp', 'common/' + classFile(u.type));
    const ok = !!u.ok && !!(baseRel && classRel)
      && hasAsset(files.cysp || '')
      && hasAsset(files.atlas || '')
      && hasAsset(files.png || '');
    // own 只在「本角色真有自己那套公共骨骼」时为真：前端据此决定要不要再叠 28 个公共附加动作
    const own = ownBase || ownClass;
    return Object.assign({}, u, { ok, files: Object.assign({}, files, { base: baseRel, class: classRel, own }) });
  });
  return Buffer.from(JSON.stringify({ classes, units }), 'utf8');
}

/** 余额：先走 API key，读不到再走 DSH 账号登录态；两种都失败就带原因回去。 */
let balanceCache = null; // { at, body }

function pickBalanceInfo(infos) {
  if (!Array.isArray(infos) || !infos.length) return null;
  const num = (x) => (x && x.total_balance !== undefined ? Number(x.total_balance) : NaN);
  return infos.find((x) => x && x.currency === 'CNY' && num(x) > 0)
    || infos.find((x) => num(x) > 0)
    || infos.find((x) => x && x.currency === 'CNY')
    || infos[0];
}

async function fetchByKey(ctx) {
  let cred = null;
  try {
    const svc = ctx.get('credentials');
    cred = svc && typeof svc.resolve === 'function' ? await svc.resolve('DEEPSEEK_API_KEY') : null;
  } catch { cred = null; }
  if (!cred || !cred.value) return { error: '没有 DEEPSEEK_API_KEY 凭据' };

  let res;
  try {
    res = await fetch(BALANCE_URL, {
      headers: { Authorization: 'Bearer ' + cred.value },
      signal: AbortSignal.timeout(8000)
    });
  } catch (err) {
    return { error: '余额接口连不上: ' + String((err && err.message) || err).slice(0, 120) };
  }
  if (!res.ok) return { error: '余额接口返回 HTTP ' + res.status };

  let data;
  try { data = await res.json(); } catch { return { error: '余额接口返回的不是 JSON' }; }
  const info = pickBalanceInfo(data && data.balance_infos);
  if (!info || info.total_balance === undefined) return { error: '余额接口结构异常' };
  const numOr = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  return {
    balance: Number(info.total_balance),
    bonus: numOr(info.granted_balance),
    recharge: numOr(info.topped_up_balance),
    currency: String(info.currency || 'CNY'),
    source: 'apikey'
  };
}

async function fetchByAccount(ctx) {
  let account = null;
  try { account = ctx.get('deepseekAccount'); } catch { account = null; }
  if (!account || typeof account.getBalance !== 'function') return { error: '当前 DSH 没有账号服务' };

  let result;
  try {
    result = await account.getBalance({
      version: String(process.env.DSH_CLIENT_VERSION || process.env.DSH_VERSION || '') || 'unknown',
      locale: String(process.env.DSH_LOCALE || '') || 'zh_CN',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60
    });
  } catch (err) {
    return { error: '账号余额接口调用失败: ' + String((err && err.message) || err).slice(0, 120) };
  }
  if (!result) return { error: '没有登录 DeepSeek 账号' };
  if (result.status !== 'ready') return { error: '账号余额未就绪（' + String(result.status || 'unknown') + '）' };

  const wallets = (list) => (Array.isArray(list) ? list : []).filter((w) => w && Number.isFinite(Number(w.balance)));
  const normal = wallets(result.value);
  const bonus = wallets(result.bonusWallets);
  const sum = (list) => list.reduce((n, w) => n + Number(w.balance), 0);
  if (!normal.length && !bonus.length) return { error: '账号里没有可用的钱包' };
  return {
    balance: sum(normal) + sum(bonus),
    bonus: bonus.length ? sum(bonus) : null,
    recharge: normal.length ? sum(normal) : null,
    currency: 'CNY',
    source: 'account'
  };
}

async function getBalance(ctx) {
  const now = Date.now();
  if (balanceCache && now - balanceCache.at < 15000) return withPeak(balanceCache.body);

  let out = await fetchByKey(ctx);
  if (out.error) {
    const acc = await fetchByAccount(ctx);
    out = acc.error ? { error: acc.error + '（' + out.error + '）' } : acc;
  }
  const body = out.error
    ? { ok: false, error: out.error, updatedAt: new Date().toISOString() }
    : Object.assign({ ok: true, updatedAt: new Date().toISOString() }, out);
  balanceCache = { at: now, body };
  return withPeak(body);
}

/** 时段信息不走缓存：峰谷每秒都在变，跟着余额一起发下去。 */
function withPeak(body) {
  const sec = Math.floor(Date.now() / 1000);
  return Object.assign({}, body, {
    peak: isPeakTime(sec),
    nextChangeAt: nextPeakChangeAt(sec)
  });
}

/* ---------------- 峰谷时段 ---------------- */
// 高峰：北京时间周一至周五（不含法定节假日）9:00–12:00、14:00–18:00。
// 周末、调休上班的周末、法定节假日全天 —— 都按空闲时段算。
const PEAK_HOURS = [[9, 12], [14, 18]];
// 元 / 百万 token：[空闲, 高峰]
const FLASH_PRICE = { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] };
const PRO_PRICE = { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] };
// DSH 请求 header 里的 provider；系统官方账号是 deepseek-account。
// 其它家没有 DeepSeek 价格表，只累计 token，不猜金额。
const OFFICIAL_PROVIDERS = new Set(['deepseek-account', 'deepseek']);
// WorkBuddy 接入的 deepseek-v4.1-flash 不属于官方；它和官方的 deepseek-flash 同名不同源。
const WORKBUDDY_PROVIDERS = new Set(['workbuddy', 'workbuddy-global']);
const WORKBUDDY_MODELS = new Set(['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg']);
const WEEKEND_VALLEY_FROM_SEC = Math.floor(Date.UTC(2026, 7, 22, 16, 0, 0) / 1000);
const HOLIDAY_VALLEY_FROM_SEC = Math.floor(Date.UTC(2026, 8, 18, 16, 0, 0) / 1000);
const HOLIDAY_VALLEY = new Set([
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
  '2026-10-05', '2026-10-06', '2026-10-07'
]);

function isHolidayValley(bj) {
  try { return HOLIDAY_VALLEY.has(bj.toISOString().slice(0, 10)); } catch { return false; }
}

function isPeakTime(sec) {
  const n = Number(sec);
  if (!isFinite(n)) return false;
  const bj = new Date(n * 1000 + 8 * 3600 * 1000);
  if (n >= WEEKEND_VALLEY_FROM_SEC) {
    const dow = bj.getUTCDay();
    if (dow === 0 || dow === 6) return false;
  }
  if (n >= HOLIDAY_VALLEY_FROM_SEC && isHolidayValley(bj)) return false;
  const hour = bj.getUTCHours();
  for (const [start, end] of PEAK_HOURS) if (hour >= start && hour < end) return true;
  return false;
}

// 下一个切换时刻（epoch 秒），和 isPeakTime 同源；扫 12 天足够覆盖最长假期
function nextPeakChangeAt(sec) {
  const n = Number(sec);
  if (!isFinite(n)) return null;
  const cur = isPeakTime(n);
  const day0 = Math.floor((n + 8 * 3600) / 86400) * 86400;
  for (let d = 0; d <= 12; d++) {
    for (const edge of [0, 9, 12, 14, 18]) {
      const cand = day0 + d * 86400 + edge * 3600 - 8 * 3600;
      if (cand <= n + 1) continue;
      if (isPeakTime(cand) !== cur) return cand;
    }
  }
  return null;
}

function priceFor(model) {
  const m = String(model || '').toLowerCase();
  return m.indexOf('pro') !== -1 ? PRO_PRICE : FLASH_PRICE;
}

export function isOfficialProvider(provider) {
  return OFFICIAL_PROVIDERS.has(String(provider || '').trim().toLowerCase());
}

function isWorkBuddyProvider(provider) {
  return WORKBUDDY_PROVIDERS.has(String(provider || '').trim().toLowerCase());
}

function isOfficialModel(model) {
  return /^deepseek-/i.test(String(model || '').trim());
}

function isWorkBuddyModel(model) {
  return WORKBUDDY_MODELS.has(String(model || '').trim().toLowerCase());
}

function modelIsOfficial(model, provider) {
  const p = String(provider || '').trim();
  // WorkBuddy 的 deepseek-v4.1-flash 不是官方计费，模型名对上就直接排除。
  if (isWorkBuddyProvider(p) || isWorkBuddyModel(model)) return false;
  if (p) return isOfficialProvider(p);
  return isOfficialModel(model);
}

function byModelKey(provider, model) {
  const p = String(provider || '').trim();
  return p ? p + '|' + model : String(model || '未知');
}

/* ---------------- 记账：每轮消耗 / 明细 / 设置 ---------------- */
const USAGE_FILE = path.join(here, '.ameth-usage.json');
const SETTINGS_FILE = path.join(here, '.ameth-settings.json');
const MAX_EVENTS = 20000;
const KEEP_DAYS = 400;

// events: { ts, turn, amount, tokens, officialTokens, otherTokens, sessionId, title, byModel: { key: { model, provider, official, amount, tokens } } }
let usage = { v: 3, seq: 0, events: [] };
let settings = { budget: 10, warn: 5, sessionBudget: 0, wbBudget: 500, wbWarn: 300, wbSessionBudget: 0, bubble: true, bubbleSec: 3 };
let lastTurn = null;
let lastTurnSeq = 0;
const turnAggs = new Map(); // sessionId -> { turn, amount, tokens, officialTokens, otherTokens, ts, byModel }
let pendingApproval = null; // { sessionId, id, title, toolName, ts }
let pendingQuestion = null; // { sessionId, callId, title, header, text, options, count, ts }
const sessionTitles = new Map(); // sessionId -> 最近一次 session/title

// 子智能体的会话头里带 parentSession；账本按它把用量并回母会话。
const SESSION_STORE = path.join(DATA_HOME, 'sessions');
const parentSessionCache = new Map(); // sessionId -> parentSessionId | null
const rootSessionCache = new Map(); // sessionId -> 根母会话 id

function readSessionParent(sid) {
  if (!sid || typeof zlib.zstdDecompressSync !== 'function') return null;
  try {
    for (const group of fs.readdirSync(SESSION_STORE)) {
      const dir = path.join(SESSION_STORE, group, sid);
      let files = [];
      try { files = fs.readdirSync(dir); } catch { continue; }
      const head = files.find((f) => f.startsWith('session.') && f.endsWith('.jsonl.zstd'));
      if (!head) continue;
      const raw = zlib.zstdDecompressSync(fs.readFileSync(path.join(dir, head))).toString('utf8');
      const line = raw.split('\n').find(Boolean);
      const j = line ? JSON.parse(line) : null;
      return j && (j.parentSession || j.parentSessionId) ? String(j.parentSession || j.parentSessionId) : null;
    }
  } catch {}
  return null;
}

function parentOfSession(sid) {
  if (!sid) return null;
  if (parentSessionCache.has(sid)) return parentSessionCache.get(sid);
  const parent = readSessionParent(sid);
  parentSessionCache.set(sid, parent);
  return parent;
}

function rootSessionOf(sid) {
  if (!sid) return null;
  if (rootSessionCache.has(sid)) return rootSessionCache.get(sid);
  let cur = sid;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const parent = parentOfSession(cur);
    if (!parent) break;
    cur = parent;
  }
  rootSessionCache.set(sid, cur);
  return cur;
}

export function sessionParentId(session) {
  if (!sessionIsSubagent(session)) return null;
  const declared = session && (session.parentSession || session.parentSessionId);
  if (declared) return String(declared);
  const sid = session && session.id;
  return sid ? parentOfSession(sid) : null;
}

/** 事件归到哪张会话账上：子会话沿 parentSession 找到根母会话。 */
export function effectiveSessionId(entry) {
  if (!entry) return null;
  const base = entry.parentSessionId || entry.sessionId;
  if (!base) return null;
  return rootSessionOf(base) || base;
}

function sessionTitleFor(sid, entry) {
  const known = sessionTitles.get(sid);
  if (known) return known;
  if (entry && entry.sessionId === sid && entry.title) return entry.title;
  return '';
}

// 独立插件时代的数据还在 board/ 下；第一次真正用到记账时再搬、再读。
let metricsLoaded = false;
function ensureMetrics() {
  if (metricsLoaded) return;
  metricsLoaded = true;
  try {
    migrateLegacy('.ameth-usage.json');
    migrateLegacy('.ameth-settings.json');
  } catch {}
  loadUsage();
  loadSettings();
}

function bjDate(ts) {
  return new Date((ts || Date.now()) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function addMoney(a, b) { return Math.round((a + b) * 1e8) / 1e8; }

/** 把老账本里按模型分的桶补上 provider/official，并把金额收成只算官方。 */
export function normalizeUsageEvent(e) {
  if (!e || typeof e !== 'object' || !e.byModel || typeof e.byModel !== 'object') return false;
  const keys = Object.keys(e.byModel);
  if (!keys.length) return false;
  let changed = false;
  let amount = 0;
  let officialTokens = 0;
  let workbuddyTokens = 0;
  let workbuddyCredits = 0;
  let otherTokens = 0;
  for (const key of keys) {
    const slot = e.byModel[key];
    if (!slot || typeof slot !== 'object') continue;
    const model = slot.model || key;
    // 旧账本没有 provider；deepseek-v4.1-flash 以前被 deepseek- 前缀误判成官方，
    // 这里按 WorkBuddy 模型改回来，金额清零，只留 token。
    const workbuddy = isWorkBuddyProvider(slot.provider) || isWorkBuddyModel(model);
    const official = workbuddy
      ? false
      : (typeof slot.official === 'boolean' ? slot.official : modelIsOfficial(model, slot.provider));
    const provider = workbuddy
      ? (isWorkBuddyProvider(slot.provider) ? String(slot.provider).trim().toLowerCase() : 'workbuddy')
      : (slot.provider || (official ? 'deepseek-account' : 'other'));
    if (workbuddy && Number(slot.amount) !== 0) { slot.amount = 0; changed = true; }
    if (slot.model !== model) { slot.model = model; changed = true; }
    if (slot.official !== official) { slot.official = official; changed = true; }
    if (slot.workbuddy !== workbuddy) { slot.workbuddy = workbuddy; changed = true; }
    if (slot.provider !== provider) { slot.provider = provider; changed = true; }
    const slotAmount = Number(slot.amount) || 0;
    const tokens = Number(slot.tokens) || 0;
    const slotCredits = Number(slot.workbuddyCredits) || 0;
    if (official) {
      amount = addMoney(amount, slotAmount);
      officialTokens += tokens;
    } else if (workbuddy) {
      workbuddyTokens += tokens;
      workbuddyCredits += slotCredits;
    } else {
      otherTokens += tokens;
    }
  }
  if (e.amount !== amount) { e.amount = amount; changed = true; }
  if (e.officialTokens !== officialTokens) { e.officialTokens = officialTokens; changed = true; }
  if (e.workbuddyTokens !== workbuddyTokens) { e.workbuddyTokens = workbuddyTokens; changed = true; }
  if (e.workbuddyCredits !== workbuddyCredits) { e.workbuddyCredits = workbuddyCredits; changed = true; }
  if (e.otherTokens !== otherTokens) { e.otherTokens = otherTokens; changed = true; }
  return changed;
}

function loadUsage() {
  try {
    const j = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
    // 老版本只存了当日总数，直接当成一条今天的记录接过来
    if (j && Array.isArray(j.events)) {
      usage = { v: 3, seq: Number(j.seq) || 0, events: j.events.filter((e) => e && isFinite(e.ts)) };
      lastTurnSeq = usage.seq;
      let changed = false;
      for (const e of usage.events) if (normalizeUsageEvent(e)) changed = true;
      if (changed) saveUsage();
      return;
    }
    if (j && j.date && Number(j.amount) > 0) {
      const ts = Date.now();
      usage = { v: 3, seq: 0, events: [{ ts, turn: null, amount: Number(j.amount) || 0, tokens: Number(j.tokens) || 0, officialTokens: Number(j.tokens) || 0, workbuddyTokens: 0, workbuddyCredits: 0, otherTokens: 0, byModel: {} }] };
      // 迁移完立刻落盘，不然每次重启都拿旧文件再迁一遍
      saveUsage();
      return;
    }
  } catch {}
  usage = { v: 3, seq: 0, events: [] };
}

function trimUsage() {
  const cut = Date.now() - KEEP_DAYS * 86400000;
  const kept = usage.events.filter((e) => e.ts >= cut);
  usage.events = kept.length > MAX_EVENTS ? kept.slice(kept.length - MAX_EVENTS) : kept;
}

function saveUsage() {
  try {
    trimUsage();
    usage.seq = lastTurnSeq;
    fs.writeFileSync(USAGE_FILE, JSON.stringify(usage), 'utf8');
  } catch {}
}

function loadSettings() {
  try {
    const j = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    if (j && typeof j === 'object') settings = Object.assign(settings, j);
  } catch {}
}

function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings), 'utf8'); } catch {}
}

function finalizeTurn(sessionId) {
  const agg = turnAggs.get(sessionId);
  if (agg && (agg.amount > 0 || agg.tokens > 0)) {
    usage.events.push({
      ts: agg.ts,
      turn: agg.turn,
      amount: agg.amount,
      tokens: agg.tokens,
      officialTokens: agg.officialTokens || 0,
      workbuddyTokens: agg.workbuddyTokens || 0,
      workbuddyCredits: agg.workbuddyCredits || 0,
      otherTokens: agg.otherTokens || 0,
      sessionId,
      parentSessionId: agg.parentSessionId || null,
      title: sessionTitles.get(sessionId) || '',
      byModel: agg.byModel
    });
    // 子智能体照样记账，但不更新“上一轮”游标，免得主对话被它的完成提示顶掉。
    if (!agg.subagent) {
      // 会话头缺 origin 时，parentSession 文件也能认出子会话。
      if (!parentOfSession(sessionId)) {
        lastTurn = {
          turn: agg.turn,
          amount: agg.amount,
          tokens: agg.tokens,
          credits: agg.workbuddyCredits || 0,
          // 这一轮有没有走 WorkBuddy：免费模型上报的积分是 0，
          // 光看 credits 分不出「WB 免费模型」和「官方模型」，得留个标记。
          workbuddy: (agg.workbuddyTokens || 0) > 0,
          ts: agg.ts,
          sessionId,
          title: sessionTitles.get(sessionId) || sessionId
        };
        lastTurnSeq++;
      }
    }
    saveUsage();
  }
  turnAggs.delete(sessionId);
}

export function sessionIsSubagent(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.origin === 'subagent') return true;
  if (session.parentSession || session.parentSessionId) return true;
  const summary = session.summary;
  const meta = session.meta;
  return !!(summary && (summary.origin === 'subagent' || summary.parentSession || summary.parentSessionId)) ||
    !!(meta && (meta.origin === 'subagent' || meta.parentSession || meta.parentSessionId));
}

// 与看板侧 turnFailureOf 同一套判定：报错/中断/掉登录都算这一轮失败。
function turnFailed(reason) {
  if (!reason || typeof reason !== 'object') return false;
  if (reason.kind === 'error' || reason.kind === 'interrupted') return true;
  return !!(reason.kind === 'aborted' && reason.reason && reason.reason.kind === 'hook' &&
    reason.reason.reason === 'deepseek-account/signed-out');
}

function trackTurn(sessionId, event, session) {
  try {
    const isSubagent = sessionIsSubagent(session);
    const parentSessionId = isSubagent ? sessionParentId(session) : null;
    const type = event && event.type;
    const d = event && event.data;
    if (!d || typeof d !== 'object') return;
    if (type === 'turn/end') { finalizeTurn(sessionId); return; }
    if (type !== 'assistant/message') return;
    const turn = Number(d.turn);
    const use = d.usage;
    if (!use || typeof use !== 'object' || !isFinite(turn)) return;
    let agg = turnAggs.get(sessionId);
    if (!agg || agg.turn !== turn) {
      if (agg) finalizeTurn(sessionId);
      agg = { turn, amount: 0, tokens: 0, officialTokens: 0, workbuddyTokens: 0, workbuddyCredits: 0, otherTokens: 0, ts: Date.now(), subagent: isSubagent, parentSessionId, byModel: {} };
      turnAggs.set(sessionId, agg);
    }
    const input = Number(use.inputTokens) || 0;
    const cache = Number(use.cacheReadTokens) || 0;
    // dsh 的 outputTokens 已经含 reasoningTokens，不能再加一遍
    const output = Number(use.outputTokens) || 0;
    const tokens = input + cache + output;
    agg.tokens += tokens;
    const source = (d.message && d.message.source) || {};
    const model = source.model || '未知';
    const provider = source.provider || '';
    const official = modelIsOfficial(model, provider);
    const workbuddy = isWorkBuddyProvider(provider) || isWorkBuddyModel(model);
    let cost = 0;
    if (official) {
      const p = priceFor(model);
      const off = isPeakTime(Math.floor(Date.now() / 1000)) ? 1 : 0;
      cost = (cache / 1e6) * p.hit[off] + (input / 1e6) * p.miss[off] + (output / 1e6) * p.out[off];
      agg.amount = addMoney(agg.amount, cost);
      agg.officialTokens += tokens;
    } else if (workbuddy) {
      agg.workbuddyTokens += tokens;
    } else {
      agg.otherTokens += tokens;
    }
    // 本轮上游结算的积分；免费模型上报 0，未上报为 null，都只累计有效值。
    const credits = Number(use.workbuddyCredits);
    const settled = isFinite(credits) && credits > 0 ? credits : 0;
    if (settled > 0) agg.workbuddyCredits += settled;
    const key = byModelKey(provider, model);
    const slot = agg.byModel[key] || (agg.byModel[key] = {
      model,
      provider: provider || (official ? 'deepseek-account' : 'other'),
      official,
      workbuddy,
      amount: 0,
      tokens: 0,
      workbuddyCredits: 0
    });
    slot.amount = addMoney(slot.amount, cost);
    slot.tokens += tokens;
    if (workbuddy && settled > 0) slot.workbuddyCredits += settled;
    agg.ts = Date.now();
  } catch {}
}

/** 还没结束的那些轮，也算进今日。 */
function pendingToday() {
  const today = bjDate();
  let amount = 0;
  let tokens = 0;
  let officialTokens = 0;
  let workbuddyTokens = 0;
  let workbuddyCredits = 0;
  let otherTokens = 0;
  turnAggs.forEach((agg) => {
    if (bjDate(agg.ts) === today) {
      amount = addMoney(amount, agg.amount);
      tokens += agg.tokens;
      officialTokens += agg.officialTokens || 0;
      workbuddyTokens += agg.workbuddyTokens || 0;
      workbuddyCredits += agg.workbuddyCredits || 0;
      otherTokens += agg.otherTokens || 0;
    }
  });
  return { amount, tokens, officialTokens, workbuddyTokens, workbuddyCredits, otherTokens };
}

function dayOf(ts) {
  const date = bjDate(ts);
  let amount = 0;
  let tokens = 0;
  let officialTokens = 0;
  let workbuddyTokens = 0;
  let workbuddyCredits = 0;
  let otherTokens = 0;
  for (const e of usage.events) {
    if (bjDate(e.ts) !== date) continue;
    amount = addMoney(amount, e.amount);
    tokens += e.tokens;
    officialTokens += e.officialTokens || 0;
    workbuddyTokens += e.workbuddyTokens || 0;
    workbuddyCredits += e.workbuddyCredits || 0;
    otherTokens += e.otherTokens || 0;
  }
  return { amount, tokens, officialTokens, workbuddyTokens, workbuddyCredits, otherTokens };
}

/** 把一个会话的用量累加进某个时间范围。 */
function addSessionUse(map, sessionId, title, amount, tokens, officialTokens, workbuddyTokens, workbuddyCredits, otherTokens) {
  if (!sessionId) return;
  const slot = map[sessionId] || (map[sessionId] = { sessionId, title: title || sessionId, amount: 0, tokens: 0, officialTokens: 0, workbuddyTokens: 0, workbuddyCredits: 0, otherTokens: 0 });
  if (title) slot.title = title;
  slot.amount = addMoney(slot.amount, amount);
  slot.tokens += Number(tokens) || 0;
  slot.officialTokens += Number(officialTokens) || 0;
  slot.workbuddyTokens += Number(workbuddyTokens) || 0;
  slot.workbuddyCredits += Number(workbuddyCredits) || 0;
  slot.otherTokens += Number(otherTokens) || 0;
}

/** 会话用量按金额降序。 */
function sessionUseList(map) {
  return Object.values(map)
    .sort((a, b) => b.amount - a.amount || b.tokens - a.tokens);
}

/** 按模型名合并用量；旧账本里同一个模型可能带不同的 provider 前缀，这里统一收在一起。 */
export function addModelUse(map, modelName, slot) {
  if (!slot || typeof slot !== 'object') return;
  const model = String(slot.model || modelName || '未知');
  const tokens = Number(slot.tokens) || 0;
  const workbuddy = typeof slot.workbuddy === 'boolean'
    ? slot.workbuddy
    : (isWorkBuddyProvider(slot.provider) || isWorkBuddyModel(model));
  const official = workbuddy
    ? false
    : (typeof slot.official === 'boolean'
      ? slot.official
      : modelIsOfficial(model, slot.provider));
  const cur = map[model] || (map[model] = {
    model,
    amount: 0,
    tokens: 0,
    officialTokens: 0,
    workbuddyTokens: 0,
    workbuddyCredits: 0,
    otherTokens: 0
  });
  // 旧账本可能给其它家也写了金额补丁，按模型统计时仍然只累计官方金额。
  cur.amount = addMoney(cur.amount, official ? (Number(slot.amount) || 0) : 0);
  cur.tokens += tokens;
  if (workbuddy) {
    cur.workbuddyTokens += tokens;
    cur.workbuddyCredits += Number(slot.workbuddyCredits) || 0;
  }
  else if (official) cur.officialTokens += tokens;
  else cur.otherTokens += tokens;
}

/** 模型用量按金额降序。 */
export function modelUseList(map) {
  return Object.values(map)
    .sort((a, b) => b.amount - a.amount || b.tokens - a.tokens);
}

/** 某个会话在指定日期的累计消耗；没结束的当前轮也算进去。 */
function sessionDayAmount(sessionId, date) {
  let amount = 0;
  let tokens = 0;
  let officialTokens = 0;
  let workbuddyTokens = 0;
  let workbuddyCredits = 0;
  let otherTokens = 0;
  if (!sessionId) return { amount, tokens, officialTokens, workbuddyTokens, workbuddyCredits, otherTokens };
  for (const e of usage.events) {
    if (effectiveSessionId(e) !== sessionId || bjDate(e.ts) !== date) continue;
    amount = addMoney(amount, e.amount);
    tokens += e.tokens;
    officialTokens += e.officialTokens || 0;
    workbuddyTokens += e.workbuddyTokens || 0;
    workbuddyCredits += e.workbuddyCredits || 0;
    otherTokens += e.otherTokens || 0;
  }
  turnAggs.forEach((agg, aggSessionId) => {
    if (effectiveSessionId({ sessionId: aggSessionId, parentSessionId: agg.parentSessionId }) !== sessionId) return;
    if (bjDate(agg.ts) !== date) return;
    amount = addMoney(amount, agg.amount);
    tokens += agg.tokens;
    officialTokens += agg.officialTokens || 0;
    workbuddyTokens += agg.workbuddyTokens || 0;
    workbuddyCredits += agg.workbuddyCredits || 0;
    otherTokens += agg.otherTokens || 0;
  });
  return { amount, tokens, officialTokens, workbuddyTokens, workbuddyCredits, otherTokens };
}

/** 账本：今天的、近 7 天、近 30 天、近 30 天每日、各会话与各模型用量、设置。 */
function usageBody(withDaily) {
  const now = Date.now();
  const days = [];
  let weekAmount = 0;
  let weekTokens = 0;
  let weekOfficialTokens = 0;
  let weekWorkbuddyTokens = 0;
  let weekWorkbuddyCredits = 0;
  let weekOtherTokens = 0;
  const sessionMap = { today: {}, week: {}, month: {} };
  const modelMap = { today: {}, week: {}, month: {} };
  for (let i = 0; i < 7; i++) {
    const date = bjDate(now - i * 86400000);
    const sums = dayOf(now - i * 86400000);
    const events = usage.events
      .filter((e) => bjDate(e.ts) === date)
      .sort((a, b) => b.ts - a.ts)
      .map((e) => {
        const sid = effectiveSessionId(e);
        return {
          ts: e.ts,
          amount: e.amount,
          tokens: e.tokens,
          officialTokens: e.officialTokens || 0,
          workbuddyTokens: e.workbuddyTokens || 0,
          workbuddyCredits: e.workbuddyCredits || 0,
          otherTokens: e.otherTokens || 0,
          sessionId: sid || e.sessionId || null,
          title: sessionTitleFor(sid, e) || e.title || '',
          models: Object.keys(e.byModel || {})
        };
      });
    weekAmount = addMoney(weekAmount, sums.amount);
    weekTokens += sums.tokens;
    weekOfficialTokens += sums.officialTokens || 0;
    weekWorkbuddyTokens += sums.workbuddyTokens || 0;
    weekWorkbuddyCredits += sums.workbuddyCredits || 0;
    weekOtherTokens += sums.otherTokens || 0;
    days.push({ date, amount: sums.amount, tokens: sums.tokens, officialTokens: sums.officialTokens || 0, workbuddyTokens: sums.workbuddyTokens || 0, workbuddyCredits: sums.workbuddyCredits || 0, otherTokens: sums.otherTokens || 0, events });
  }
  const weekDates = new Set(days.map((d) => d.date));
  const pending = pendingToday();
  const today = days[0];
  today.amount = addMoney(today.amount, pending.amount);
  today.tokens += pending.tokens;
  today.officialTokens = (today.officialTokens || 0) + (pending.officialTokens || 0);
  today.workbuddyTokens = (today.workbuddyTokens || 0) + (pending.workbuddyTokens || 0);
  today.workbuddyCredits = (today.workbuddyCredits || 0) + (pending.workbuddyCredits || 0);
  today.otherTokens = (today.otherTokens || 0) + (pending.otherTokens || 0);

  // 近 30 个自然日，每天一份汇总；设置页一次显示 7 天，剩下的滚动。
  // lastTurnBody 每 1.5 秒只取 today，传 false 跳过这一趟。
  let daily = null;
  if (withDaily !== false) {
    const dailyMap = {};
    const dailyDates = [];
    for (let i = 0; i < 30; i++) {
      const date = bjDate(now - i * 86400000);
      dailyDates.push(date);
      dailyMap[date] = { date, amount: 0, tokens: 0, officialTokens: 0, workbuddyTokens: 0, workbuddyCredits: 0, otherTokens: 0 };
    }
    for (const e of usage.events) {
      const slot = dailyMap[bjDate(e.ts)];
      if (!slot) continue;
      slot.amount = addMoney(slot.amount, e.amount);
      slot.tokens += e.tokens;
      slot.officialTokens += e.officialTokens || 0;
      slot.workbuddyTokens += e.workbuddyTokens || 0;
      slot.workbuddyCredits += e.workbuddyCredits || 0;
      slot.otherTokens += e.otherTokens || 0;
    }
    const todaySlot = dailyMap[today.date];
    todaySlot.amount = addMoney(todaySlot.amount, pending.amount);
    todaySlot.tokens += pending.tokens;
    todaySlot.officialTokens += pending.officialTokens || 0;
    todaySlot.workbuddyTokens += pending.workbuddyTokens || 0;
    todaySlot.workbuddyCredits += pending.workbuddyCredits || 0;
    todaySlot.otherTokens += pending.otherTokens || 0;
    daily = dailyDates.map((date) => dailyMap[date]);
  }

  // 近 30 天，同时按会话聚合今日 / 近 7 天 / 近 30 天。
  const from30 = now - 30 * 86400000;
  let monthAmount = 0;
  let monthTokens = 0;
  let monthOfficialTokens = 0;
  let monthWorkbuddyTokens = 0;
  let monthWorkbuddyCredits = 0;
  let monthOtherTokens = 0;
  for (const e of usage.events) {
    if (e.ts < from30) continue;
    monthAmount = addMoney(monthAmount, e.amount);
    monthTokens += e.tokens;
    monthOfficialTokens += e.officialTokens || 0;
    monthWorkbuddyTokens += e.workbuddyTokens || 0;
    monthWorkbuddyCredits += e.workbuddyCredits || 0;
    monthOtherTokens += e.otherTokens || 0;
    const date = bjDate(e.ts);
    for (const key of Object.keys(e.byModel || {})) {
      const slot = e.byModel[key];
      if (date === today.date) addModelUse(modelMap.today, key, slot);
      if (weekDates.has(date)) addModelUse(modelMap.week, key, slot);
      addModelUse(modelMap.month, key, slot);
    }
    const sid = effectiveSessionId(e);
    if (!sid) continue;
    const title = sessionTitleFor(sid, e);
    if (date === today.date) addSessionUse(sessionMap.today, sid, title, e.amount, e.tokens, e.officialTokens, e.workbuddyTokens, e.workbuddyCredits, e.otherTokens);
    if (weekDates.has(date)) addSessionUse(sessionMap.week, sid, title, e.amount, e.tokens, e.officialTokens, e.workbuddyTokens, e.workbuddyCredits, e.otherTokens);
    addSessionUse(sessionMap.month, sid, title, e.amount, e.tokens, e.officialTokens, e.workbuddyTokens, e.workbuddyCredits, e.otherTokens);
  }
  // 当前还没结束的轮，今日总数里已经算了，会话表也要补上。
  turnAggs.forEach((agg, sessionId) => {
    if (bjDate(agg.ts) !== today.date) return;
    const sid = effectiveSessionId({ sessionId, parentSessionId: agg.parentSessionId });
    if (!sid) return;
    addSessionUse(sessionMap.today, sid, sessionTitleFor(sid, null), agg.amount, agg.tokens, agg.officialTokens, agg.workbuddyTokens, agg.workbuddyCredits, agg.otherTokens);
    for (const key of Object.keys(agg.byModel || {})) addModelUse(modelMap.today, key, agg.byModel[key]);
  });

  return {
    ok: true,
    today: { date: today.date, amount: today.amount, tokens: today.tokens, officialTokens: today.officialTokens || 0, workbuddyTokens: today.workbuddyTokens || 0, workbuddyCredits: today.workbuddyCredits || 0, otherTokens: today.otherTokens || 0 },
    days,
    week: { amount: weekAmount, tokens: weekTokens, officialTokens: weekOfficialTokens, workbuddyTokens: weekWorkbuddyTokens, workbuddyCredits: weekWorkbuddyCredits, otherTokens: weekOtherTokens },
    month: { amount: monthAmount, tokens: monthTokens, officialTokens: monthOfficialTokens, workbuddyTokens: monthWorkbuddyTokens, workbuddyCredits: monthWorkbuddyCredits, otherTokens: monthOtherTokens },
    daily,
    sessions: {
      today: sessionUseList(sessionMap.today),
      week: sessionUseList(sessionMap.week),
      month: sessionUseList(sessionMap.month)
    },
    models: {
      today: modelUseList(modelMap.today),
      week: modelUseList(modelMap.week),
      month: modelUseList(modelMap.month)
    },
    settings
  };
}

/** 某一天按会话、按模型拆开的用量；只读不写。 */
function usageDayBody(date) {
  const sessionMap = {};
  const modelMap = {};
  let amount = 0;
  let tokens = 0;
  let officialTokens = 0;
  let workbuddyTokens = 0;
  let workbuddyCredits = 0;
  let otherTokens = 0;
  const collect = (sessionId, title, use, byModel) => {
    amount = addMoney(amount, use.amount);
    tokens += use.tokens || 0;
    officialTokens += use.officialTokens || 0;
    workbuddyTokens += use.workbuddyTokens || 0;
    workbuddyCredits += use.workbuddyCredits || 0;
    otherTokens += use.otherTokens || 0;
    if (sessionId) addSessionUse(sessionMap, sessionId, title || '', use.amount, use.tokens || 0, use.officialTokens || 0, use.workbuddyTokens || 0, use.workbuddyCredits || 0, use.otherTokens || 0);
    for (const key of Object.keys(byModel || {})) addModelUse(modelMap, key, byModel[key]);
  };
  for (const e of usage.events) {
    if (bjDate(e.ts) !== date) continue;
    const sid = effectiveSessionId(e);
    if (!sid) continue;
    collect(sid, sessionTitleFor(sid, e), e, e.byModel);
  }
  // 今天还没结束的轮，事件里还没有，补上。
  turnAggs.forEach((agg, sessionId) => {
    if (bjDate(agg.ts) !== date) return;
    const sid = effectiveSessionId({ sessionId, parentSessionId: agg.parentSessionId });
    if (!sid) return;
    collect(sid, sessionTitleFor(sid, null), agg, agg.byModel);
  });
  return { ok: true, date: String(date), amount, tokens, officialTokens, workbuddyTokens, workbuddyCredits, otherTokens, sessions: sessionUseList(sessionMap), models: modelUseList(modelMap) };
}

/** /ameth-usage 或 /ameth-usage?date=YYYY-MM-DD。 */
function sendUsage(req, res) {
  let date = '';
  try { date = new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('date') || ''; } catch {}
  if (!date) {
    sendJSON(res, 200, usageBody(), req.method === 'HEAD');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    sendJSON(res, 400, { ok: false, error: '日期格式不对' }, req.method === 'HEAD');
    return;
  }
  sendJSON(res, 200, usageDayBody(date), req.method === 'HEAD');
}

function lastTurnBody() {
  const today = usageBody(false).today;
  const sessionBudget = Number(settings.sessionBudget) || 0;
  const sessionWbBudget = Number(settings.wbSessionBudget) || 0;
  if (!lastTurn) {
    return { ok: true, seq: 0, turn: null, amount: null, tokens: null, credits: null, workbuddy: false, ts: null, sessionId: null, title: '', sessionToday: 0, sessionTodayCredits: 0, sessionBudget, sessionWbBudget, today };
  }
  const sum = sessionDayAmount(lastTurn.sessionId, today.date);
  return {
    ok: true,
    seq: lastTurnSeq,
    turn: lastTurn.turn,
    amount: lastTurn.amount,
    tokens: lastTurn.tokens,
    credits: lastTurn.credits || 0,
    workbuddy: !!lastTurn.workbuddy,
    ts: lastTurn.ts,
    sessionId: lastTurn.sessionId,
    title: lastTurn.title || sessionTitles.get(lastTurn.sessionId) || '',
    sessionToday: sum.amount,
    sessionTodayCredits: sum.workbuddyCredits || 0,
    sessionBudget,
    sessionWbBudget,
    today
  };
}

function sessionTitleOf(ctx, session, sid) {
  try {
    const svc = ctx && typeof ctx.get === 'function' ? ctx.get('sessionTitle') : null;
    if (svc && typeof svc.get === 'function' && session) {
      const snap = svc.get(session);
      if (snap && typeof snap.title === 'string' && snap.title) return snap.title;
    }
  } catch {}
  return sessionTitles.get(sid) || sid || '当前会话';
}

function approvalBody() {
  return pendingApproval
    ? Object.assign({ ok: true, pending: true }, pendingApproval)
    : { ok: true, pending: false };
}

function questionBody() {
  return pendingQuestion
    ? Object.assign({ ok: true, pending: true }, pendingQuestion)
    : { ok: true, pending: false };
}

/** 从 ask_user_question 的参数里抽出第一条问题：气泡只放得下一句，选项另外计数。 */
function questionTextOf(args) {
  try {
    const parsed = typeof args === 'string' ? JSON.parse(args) : args;
    const list = parsed && Array.isArray(parsed.questions) ? parsed.questions : [];
    const first = list.find((q) => q && typeof q.question === 'string');
    if (!first) return null;
    const options = Array.isArray(first.options)
      ? first.options.map((o) => (o && (o.label || o.value)) || '').filter(Boolean)
      : [];
    return {
      text: String(first.question).slice(0, 160),
      header: typeof first.header === 'string' ? first.header.slice(0, 40) : '',
      options: options.slice(0, 8),
      count: list.length
    };
  } catch {
    return null;
  }
}

/** 咨询选项：模型弹出提问时看板也要冒提醒，答完或超时立刻收掉。 */
function trackQuestion(ctx, session, event) {
  if (!event) return;
  const sid = session && session.id ? session.id : 'default';
  if (event.type === 'tool/call' || event.type === 'tool/ptc-dispatch') {
    const d = event.data || {};
    if (d.name !== 'ask_user_question' || d.isError) return;
    const info = questionTextOf(d.arguments);
    if (!info) return;
    const callId = String(event.type === 'tool/ptc-dispatch' ? (d.subCallId || '') : (d.callId || ''));
    if (pendingQuestion && pendingQuestion.callId && pendingQuestion.callId === callId) return;
    pendingQuestion = {
      sessionId: sid,
      callId: callId || ('q' + Date.now()),
      title: sessionTitleOf(ctx, session, sid),
      header: info.header,
      text: info.text,
      options: info.options,
      count: info.count,
      ts: Date.now()
    };
    broadcastSse('question', questionBody());
    return;
  }
  // 提问是否结束不能只认 callId：PTC 子调用会多出 ':ptc:N' 后缀，回复/结果
  // 往往对不上，旧提问就会挂到下一次刷新、被 SSE 快照反复重放。同一会话里
  // 只要出现任何 tool/result 或用户消息，这条提问就已经结束。
  if (event.type === 'tool/result') {
    if (pendingQuestion && pendingQuestion.sessionId === sid) {
      pendingQuestion = null;
      broadcastSse('question', questionBody());
    }
    return;
  }
  if (event.type === 'user/message') {
    if (pendingQuestion && pendingQuestion.sessionId === sid) {
      pendingQuestion = null;
      broadcastSse('question', questionBody());
    }
  }
}

function trackApproval(ctx, session, event) {
  if (!event) return;
  const sid = session && session.id ? session.id : 'default';
  if (event.type === 'session/title') {
    if (event.data && typeof event.data.title === 'string') {
      sessionTitles.set(sid, event.data.title);
      if (lastTurn && lastTurn.sessionId === sid) lastTurn.title = event.data.title;
    }
    return;
  }
  if (event.type === 'turn/end') {
    if (!sessionTitles.get(sid)) sessionTitles.set(sid, sessionTitleOf(ctx, session, sid));
    return;
  }
  if (event.type === 'approval/asked') {
    const d = event.data || {};
    pendingApproval = {
      sessionId: sid,
      id: String(d.id || ''),
      title: sessionTitleOf(ctx, session, sid),
      toolName: d.toolName || '',
      reason: d.reason || '',
      ts: Date.now()
    };
    broadcastSse('approval', approvalBody());
    return;
  }
  if (event.type === 'approval/decided') {
    const id = event.data && event.data.id ? String(event.data.id) : '';
    if (pendingApproval && (!id || pendingApproval.id === id)) {
      pendingApproval = null;
      broadcastSse('approval', approvalBody());
    }
  }
}

function sendJSON(res, status, body, head) {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(head ? undefined : buf);
}

const ASSET_UPSTREAM = 'https://redive.estertion.win/spine/';
const ASSET_UPSTREAM_DIR = { still: 'still/unit/', unit: 'unit/', common: 'common/' };
// 立绘、角色骨架、公共骨骼都按需下载：分发包里一个实体文件都不带，
// 只有 files-index.json 记着源站上有什么。
const LAZY_RX = /^(still|unit|common)\/([0-9A-Za-z_]+)\.(skel|atlas|png|cysp)$/;
const pendingStill = new Map();

/** 素材不预先下载：第一次有人要，才去源站拉一个，之后就是本地文件。 */
function fetchStill(rel) {
  const m = LAZY_RX.exec(rel);
  if (!m) return Promise.resolve(false);
  let job = pendingStill.get(rel);
  if (job) return job;
  job = (async () => {
    const url = ASSET_UPSTREAM + ASSET_UPSTREAM_DIR[m[1]] + m[2] + '.' + m[3];
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) return false;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) return false;
    const target = path.join(ROOT, rel.split('/').join(path.sep));
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const tmp = target + '.part';
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, target);
    return true;
  })().catch(() => false);
  pendingStill.set(rel, job);
  job.then(() => pendingStill.delete(rel));
  return job;
}

function serveFile(req, res, target, st) {
  const headers = {
    'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'public, max-age=86400',
    'Access-Control-Allow-Origin': '*'
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(target).pipe(res);
}

function sendFile(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('method not allowed');
    return;
  }
  const target = resolvePath(req.url || '/');
  if (!target) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (target === path.join(ROOT, 'manifest.json') && manifest) {
    res.writeHead(200, {
      'Content-Type': MIME['.json'],
      'Content-Length': manifest.length,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(req.method === 'HEAD' ? undefined : manifest);
    return;
  }
  const rel = path.relative(ROOT, target).split(path.sep).join('/');
  fs.stat(target, (err, st) => {
    if (!err && st.isFile()) {
      serveFile(req, res, target, st);
      return;
    }
    fetchStill(rel).then((ok) => {
      if (!ok) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      fs.stat(target, (err2, st2) => {
        if (err2 || !st2.isFile()) {
          res.writeHead(404);
          res.end('not found');
          return;
        }
        serveFile(req, res, target, st2);
      });
    });
  });
}

/** 是不是余额路由（回环兜底那条路也要认它）。 */
function isBalancePath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === BALANCE_ROUTE;
  } catch {
    return false;
  }
}

function isLastTurnPath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === LAST_ROUTE;
  } catch {
    return false;
  }
}

function isApprovalPath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === APPROVAL_ROUTE;
  } catch {
    return false;
  }
}

function isUsagePath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === USAGE_ROUTE;
  } catch {
    return false;
  }
}

function isDebugPath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === DEBUG_ROUTE;
  } catch {
    return false;
  }
}

async function handleDebug(req, res) {
  const body = await readBody(req);
  try {
    // GET 走的是 query（Image 信标），POST 走 body；两种都记下来
    fs.appendFileSync(DEBUG_FILE, new Date().toISOString() + ' ' + String(req.method || '?') + ' ' + String(req.url || '') + ' ' + body.slice(0, 4000) + '\n');
  } catch {}
  sendJSON(res, 200, { ok: true });
}

const SHOT_ROUTE = '/ameth-shot';
function isShotPath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === SHOT_ROUTE;
  } catch {
    return false;
  }
}

// 临时排障：把前端 canvas 的截图存成 png，用来亲眼看画出来的是什么
function handleShot(req, res) {
  let buf = '';
  req.on('data', (c) => {
    buf += c;
    if (buf.length > 8e6) req.destroy();
  });
  req.on('end', () => {
    try {
      const payload = JSON.parse(buf || '{}');
      const tag = String(payload.tag || 'shot').replace(/[^a-zA-Z0-9_-]/g, '');
      const dataUrl = String(payload.dataUrl || '');
      const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const stamp = Date.now();
      const file = path.join(here, '.shot_' + tag + '_' + stamp + '.png');
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      try {
        const meta = Object.assign({}, payload);
        delete meta.dataUrl;
        fs.writeFileSync(path.join(here, '.shot_' + tag + '_' + stamp + '.json'), JSON.stringify(meta, null, 2));
      } catch {}
      fs.appendFileSync(DEBUG_FILE, new Date().toISOString() + ' SHOT ' + file + '\n');
      sendJSON(res, 200, { ok: true, file: path.basename(file) });
    } catch (e) {
      sendJSON(res, 400, { ok: false, error: String(e && e.message ? e.message : e) });
    }
  });
}

function isSettingsPath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === SETTINGS_ROUTE;
  } catch {
    return false;
  }
}

function isEventsPath(rawPath) {
  try {
    return new URL(rawPath, 'http://127.0.0.1').pathname === EVENTS_ROUTE;
  } catch {
    return false;
  }
}

// ---------- SSE：状态由 DSH 主动推，看板不再轮询 ----------
// 外部小窗是独立 Electron 进程，拿不到宿主的 ctx 事件总线；这里用回环端口上的
// 一条 text/event-stream 长连接把审批、上一轮、失败、余额、账本推出去。
const sseClients = new Set();
let sseHeartbeat = null;

// 排障用：窗口关掉后「小人还收不收得到推送」靠现象说不清，这里把连接与广播写进
// <DATA_HOME>/pcr-character/sse.log，超过 512KB 自动清空重来。
const SSE_LOG = path.join(DATA_HOME, 'pcr-character', 'sse.log');
function sseLog(msg) {
  try {
    fs.mkdirSync(path.dirname(SSE_LOG), { recursive: true });
    let size = 0;
    try { size = fs.statSync(SSE_LOG).size; } catch {}
    if (size > 512 * 1024) fs.writeFileSync(SSE_LOG, '', 'utf8');
    fs.appendFileSync(SSE_LOG, new Date().toISOString() + ' ' + msg + '\n');
  } catch {}
}

function sseWrite(res, event, data) {
  try {
    res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
  } catch {}
}

export function broadcastSse(event, data) {
  sseLog('broadcast ' + event + ' clients=' + sseClients.size);
  if (!sseClients.size) return;
  for (const res of Array.from(sseClients)) {
    if (res.destroyed || res.writableEnded) {
      sseClients.delete(res);
      continue;
    }
    sseWrite(res, event, data);
  }
}

function ensureSseHeartbeat() {
  if (sseHeartbeat) return;
  sseHeartbeat = setInterval(() => {
    if (!sseClients.size) {
      clearInterval(sseHeartbeat);
      sseHeartbeat = null;
      return;
    }
    for (const res of sseClients) {
      try {
        // 用命名事件而不是注释行：EventSource 不把注释暴露给 JS，客户端就没法判断
        // 这条连接是死是活。发一个 ping 事件，客户端能拿它当心跳看门狗。
        res.write('event: ping\ndata: {}\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25000);
  if (typeof sseHeartbeat.unref === 'function') sseHeartbeat.unref();
}

function handleEventsRequest(ctx, req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405, { Allow: 'GET' });
    res.end('method not allowed');
    return true;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  sseClients.add(res);
  sseLog('connect clients=' + sseClients.size + ' ua=' + String(req.headers['user-agent'] || '').slice(0, 60));
  ensureSseHeartbeat();
  const drop = () => {
    if (!sseClients.has(res)) return;
    sseClients.delete(res);
    sseLog('close clients=' + sseClients.size);
  };
  res.on('close', drop);
  req.on('close', drop);
  res.on('error', drop);
  const send = (event, data) => {
    if (!res.destroyed && !res.writableEnded) sseWrite(res, event, data);
  };
  // 先给一份全量快照：刚打开的窗也能立刻显示余额和挂起的审批。
  send('approval', approvalBody());
  send('question', questionBody());
  send('lastTurn', lastTurnBody());
  send('settings', { ok: true, settings });
  send('usage', usageBody());
  getBalance(ctx)
    .then((body) => send('balance', body))
    .catch(() => send('balance', { ok: false, error: '读取失败', updatedAt: Date.now() }));
  return true;
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = '';
    req.on('data', (c) => { buf += c; if (buf.length > 1e6) req.destroy(); });
    req.on('end', () => resolve(buf));
    req.on('error', () => resolve(''));
  });
}

async function handleSettings(req, res) {
  if (req.method === 'PUT' || req.method === 'POST') {
    try {
      const parsed = JSON.parse(await readBody(req));
      for (const key of ['budget', 'warn', 'sessionBudget', 'wbBudget', 'wbWarn', 'wbSessionBudget', 'bubbleSec']) {
        if (typeof parsed[key] === 'number' && isFinite(parsed[key]) && parsed[key] >= 0) settings[key] = parsed[key];
      }
      if (typeof parsed.bubble === 'boolean') settings.bubble = parsed.bubble;
      saveSettings();
      broadcastSse('settings', { ok: true, settings });
    } catch {
      sendJSON(res, 400, { ok: false, error: '读不懂这段 JSON' });
      return;
    }
  }
  sendJSON(res, 200, { ok: true, settings });
}

function makeServer(ctx) {
  return http.createServer((req, res) => {
    try {
      if (isEventsPath(req.url || '/')) {
        handleEventsRequest(ctx, req, res);
        return;
      }
      if (isBalancePath(req.url || '/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { Allow: 'GET, HEAD' });
          res.end('method not allowed');
          return;
        }
        getBalance(ctx)
          .then((body) => sendJSON(res, 200, body, req.method === 'HEAD'))
          .catch(() => sendJSON(res, 500, { ok: false, error: '读取失败' }));
        return;
      }
      if (isLastTurnPath(req.url || '/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { Allow: 'GET, HEAD' });
          res.end('method not allowed');
          return;
        }
        sendJSON(res, 200, lastTurnBody(), req.method === 'HEAD');
        return;
      }
      if (isApprovalPath(req.url || '/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { Allow: 'GET, HEAD' });
          res.end('method not allowed');
          return;
        }
        sendJSON(res, 200, approvalBody(), req.method === 'HEAD');
        return;
      }
      if (isUsagePath(req.url || '/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { Allow: 'GET, HEAD' });
          res.end('method not allowed');
          return;
        }
        sendUsage(req, res);
        return;
      }
      if (isSettingsPath(req.url || '/')) {
        handleSettings(req, res).catch(() => sendJSON(res, 500, { ok: false, error: '设置写不进去' }));
        return;
      }
      sendJSON(res, 404, { ok: false, error: 'not found' }, req.method === 'HEAD');
    } catch {
      try { res.destroy(); } catch {}
    }
  });
}

function listen(server, ports, i) {
  if (i >= ports.length) return Promise.reject(new Error('没有空余端口'));
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      if (err && err.code === 'EADDRINUSE') resolve(listen(server, ports, i + 1));
      else reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(ports[i], '127.0.0.1');
  });
}

export function apply(ctx) {
  try {
    migrateLegacy('.ameth-usage.json');
    migrateLegacy('.ameth-settings.json');
  } catch {}

  loadUsage();
  loadSettings();

  if (ctx && typeof ctx.on === 'function') {
    try {
      ctx.on('session/event', (session, event) => {
        const sid = session && session.id ? session.id : 'default';
        trackApproval(ctx, session, event);
        trackQuestion(ctx, session, event);
        trackTurn(sid, event, session);
      });
    } catch (err) {
      console.warn('[pcr-character-board] 用量监听注册失败:', err && err.message);
    }
    try {
      ctx.on('session/disposed', (session) => {
        if (session && session.id) {
          turnAggs.delete(session.id);
          sessionTitles.delete(session.id);
          if (pendingApproval && pendingApproval.sessionId === session.id) pendingApproval = null;
          if (pendingQuestion && pendingQuestion.sessionId === session.id) pendingQuestion = null;
        }
      });
    } catch {}
  }

  let routeDispose = null;
  let webServer = null;
  try {
    webServer = ctx && typeof ctx.get === 'function' ? ctx.get('webServer') : null;
  } catch {}
  if (webServer && typeof webServer.register === 'function') {
    const offs = [];
    try {
      offs.push(webServer.register({
        kind: 'exact',
        path: BALANCE_ROUTE,
        handler: (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            res.end('method not allowed');
            return;
          }
          getBalance(ctx)
            .then((body) => sendJSON(res, 200, body, req.method === 'HEAD'))
            .catch(() => sendJSON(res, 500, { ok: false, error: '读取失败' }));
        }
      }));
      offs.push(webServer.register({
        kind: 'exact',
        path: LAST_ROUTE,
        handler: (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            res.end('method not allowed');
            return;
          }
          sendJSON(res, 200, lastTurnBody(), req.method === 'HEAD');
        }
      }));
      offs.push(webServer.register({
        kind: 'exact',
        path: APPROVAL_ROUTE,
        handler: (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            res.end('method not allowed');
            return;
          }
          sendJSON(res, 200, approvalBody(), req.method === 'HEAD');
        }
      }));
      offs.push(webServer.register({
        kind: 'exact',
        path: USAGE_ROUTE,
        handler: (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            res.end('method not allowed');
            return;
          }
          sendUsage(req, res);
        }
      }));
      offs.push(webServer.register({
        kind: 'exact',
        path: SETTINGS_ROUTE,
        handler: (req, res) => {
          handleSettings(req, res).catch(() => sendJSON(res, 500, { ok: false, error: '设置写不进去' }));
        }
      }));
      console.log('[pcr-character-board] 记账路由已挂载');
    } catch (err) {
      console.warn('[pcr-character-board] 记账路由注册失败:', err && err.message);
    }
    routeDispose = () => {
      for (const off of offs) {
        try { off && off(); } catch {}
      }
    };
  }

  const server = makeServer(ctx);
  listen(server, PORTS, 0).then((port) => {
    console.log('[pcr-character-board] 记账服务 http://127.0.0.1:' + port + '/');
  }).catch((err) => {
    console.warn('[pcr-character-board] 记账服务起不来:', err && err.message);
  });

  const dispose = () => {
    try { server.close(); } catch {}
    try { routeDispose && routeDispose(); } catch {}
  };

  if (ctx && typeof ctx.effect === 'function') {
    ctx.effect(() => dispose);
  } else if (ctx && typeof ctx.on === 'function') {
    ctx.on('dispose', dispose);
  }
}

/**
 * 把 /ameth-* 请求交给记账处理。返回 true 表示已接手；false 交给素材回环。
 * 余额请求是异步的，这里先返回 true，再让 Promise 自己写响应。
 */
function handleMetricsRequest(ctx, req, res) {
  ensureMetrics();
  const url = req.url || '/';
  if (isEventsPath(url)) return handleEventsRequest(ctx, req, res);
  if (isBalancePath(url)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('method not allowed');
      return true;
    }
    getBalance(ctx)
      .then((body) => sendJSON(res, 200, body, req.method === 'HEAD'))
      .catch(() => sendJSON(res, 500, { ok: false, error: '读取失败' }));
    return true;
  }
  if (isLastTurnPath(url)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('method not allowed');
      return true;
    }
    sendJSON(res, 200, lastTurnBody(), req.method === 'HEAD');
    return true;
  }
  if (isApprovalPath(url)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('method not allowed');
      return true;
    }
    sendJSON(res, 200, approvalBody(), req.method === 'HEAD');
    return true;
  }
  if (isUsagePath(url)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('method not allowed');
      return true;
    }
    sendUsage(req, res);
    return true;
  }
  if (isSettingsPath(url)) {
    handleSettings(req, res).catch(() => sendJSON(res, 500, { ok: false, error: '设置写不进去' }));
    return true;
  }
  return false;
}

/** 挂到 PCR 的 apply 上：只听会话事件，HTTP 由宿主回环转发。 */
export function applyMetrics(ctx) {
  const offs = [];
  if (ctx && typeof ctx.on === 'function') {
    try {
      const off = ctx.on('session/event', (session, event) => {
        ensureMetrics();
        const sid = session && session.id ? session.id : 'default';
        trackApproval(ctx, session, event);
        trackQuestion(ctx, session, event);
        trackTurn(sid, event, session);
        // 一轮结束：账本、失败、余额一起推。余额有 15 秒缓存，不会每轮都打上游。
        if (event && event.type === 'turn/end' && !sessionIsSubagent(session)) {
          const reason = event.data && event.data.reason;
          broadcastSse('turn', {
            ok: true,
            lastTurn: lastTurnBody(),
            usage: usageBody(true),
            failure: turnFailed(reason)
              ? {
                  id: sid + ':' + (event.seq != null ? event.seq : Date.now()),
                  title: sessionTitleOf(ctx, session, sid),
                  ts: Date.now()
                }
              : null
          });
          getBalance(ctx)
            .then((body) => broadcastSse('balance', body))
            .catch(() => {});
        }
      });
      if (typeof off === 'function') offs.push(off);
    } catch (err) {
      console.warn('[pcr-character] 记账监听注册失败:', err && err.message);
    }
    try {
      const off = ctx.on('session/disposed', (session) => {
        if (session && session.id) {
          turnAggs.delete(session.id);
          sessionTitles.delete(session.id);
          if (pendingApproval && pendingApproval.sessionId === session.id) pendingApproval = null;
          if (pendingQuestion && pendingQuestion.sessionId === session.id) pendingQuestion = null;
        }
      });
      if (typeof off === 'function') offs.push(off);
    } catch {}
  }
  return {
    handle(req, res) {
      return handleMetricsRequest(ctx, req, res);
    },
    dispose() {
      for (const off of offs) {
        try { off(); } catch {}
      }
      offs.length = 0;
    },
  };
}
