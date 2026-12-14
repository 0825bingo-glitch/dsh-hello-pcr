/**
 * 爱梅斯挂件的界面层（重写版，只保留小人形态）
 *
 * 结构约定（smoke.cjs 会检查）：
 *   root(fixed, 整层穿透)
 *     ├─ sprite(data-ameth-sprite, 穿透)
 *     │    ├─ canvas(只负责画)
 *     │    └─ hit(data-ameth-hit, 接收指针事件, clip-path 按像素裁)
 *     └─ 独立菜单（data-ameth-picker / data-ameth-ledger / data-ameth-action）
 *
 * 几何只有一套：
 *   小人画布 WIDTH×HEIGHT，content 是人物在画布内的矩形；
 *   位置 pos 是画布左上角的屏幕坐标；拖动 = 指针位置 − 按下时的偏移；
 *   夹取只保证「人物矩形至少留 KEEP 像素在窗口里」。
 */
function amethPlugin(React, SP, boardPaletteFor, storage) {
  var h = React.createElement;
  // 外部页会传一个内存 storage 进来；DSH 内不传，仍旧用页面自己的 localStorage。
  var boardStorage = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  // 外部窗传进来的是内存 shim；它自己会把整份 keys 写回 host，不需要再镜像。
  var isExternalStorage = !!storage;
  // host 的 Settings 面板入口：由 apply(ctx) 赋值，按钮只负责调用。
  var boardSettingsOpener = null;
  // 宿主客户端上下文：用来直接读 uiSession 里挂起的审批，不必等宿主半重启。
  var boardCtx = null;
  var boardUiSession = null;
  var boardSessions = null;

  // ---------- 常量 ----------
  // PCR-Character 宿主自己发的素材路由（2b）
  var ROUTE = '/pcr-character/board-assets';
  var PORTS = [51423, 51424, 51425, 51426, 51427, 51428, 51429];
  var ENDPOINTS = {
    balance: '/ameth-balance',
    usage: '/ameth-usage',
    settings: '/ameth-settings',
    lastTurn: '/ameth-last-turn',
    approval: '/ameth-approval',
    events: '/ameth-events'
  };

  var POS_KEY = 'ameth.companion.pos.v2';       // 按形态保存的画布位置 {x,y,mode}
  var HOME_KEY = 'ameth.companion.home.v1';      // 两种形态共用的默认位置：人物底边中点的屏幕 x
  var QUOTA_KEY = 'ameth.companion.quota.v1';    // 单会话饭量提醒记录：{ date, ids: [], wbIds: [] }
  var SESSION_BUDGET_KEY = 'ameth.companion.sessionBudget.v1'; // 单会话饭量本地兜底，旧宿主也能先保存
  var WB_SESSION_BUDGET_KEY = 'ameth.companion.wbSessionBudget.v1'; // WorkBuddy 单会话积分阈值本地兜底
  var DAILY_WARN_KEY = 'ameth.companion.dailyWarn.v1';         // 今日总饭量提醒：{ date, low, wbLow }
  var BALANCE_WARN_KEY = 'ameth.companion.balanceWarn.v1';     // 白饭不足提醒：{ date, low, wbLow }
  var UNIT_KEY = 'ameth.companion.unit.v2';
  var ANIM_KEY = 'ameth.companion.anim.v2';
  var SIZE_KEY = 'ameth.companion.size.v9';
  var MODE_KEY = 'ameth.companion.mode.v1';     // chibi | still
  var STILL_KEY = 'ameth.companion.still.v1';   // 上次选的立绘 id
  var RANDOM_KEY = 'ameth.companion.random.v1'; // 加载随机：'' 关 | form 随机形态 | character 随机角色+形态
  var VISIBLE_KEY = 'ameth.companion.visible.v1'; // 旧版显隐，仅用于迁移
  var ENABLED_KEY = 'ameth.companion.enabled.v1'; // 桌宠总开关：关闭时不挂载
  var EXTERNAL_KEY = 'ameth.companion.external.v1'; // 外部模式：小人搬到独立置顶窗时，DSH 内不挂 Companion
  var IDLE_CHAT_KEY = 'ameth.companion.idleChat.v1'; // 闲聊计时开关，默认开
  var BOARD_USER_NAME_KEY = 'ameth.companion.boardUserName.v1'; // 看板台词里的「佑树」替换为 { enabled, name }
  var BIND_CHARACTER_KEY = 'ameth.companion.bindCharacter.v1'; // 角色设定是否跟随看板当前角色
  function bindCharacterNow() {
    try { return !!boardStorage && boardStorage.getItem(BIND_CHARACTER_KEY) === 'true'; } catch (e) { return false; }
  }
  function persistBindCharacter(on) {
    try { if (boardStorage) boardStorage.setItem(BIND_CHARACTER_KEY, on ? 'true' : 'false'); } catch (e) {}
    if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
      try {
        window.dispatchEvent(new window.CustomEvent('pcr-board:bind-character', { detail: { enabled: !!on } }));
      } catch (e) {}
    }
  }
  // 新版 WorkBuddy 插件把余额挂在 /usage 的 pool.accounts[] 上，
  // account-credits 只留作旧版插件的兜底，别当主接口。
  var WB_USAGE_ENDPOINT = '/plugins/dsh-connect-workbuddy/usage';
  var WB_CREDITS_ENDPOINT = '/plugins/dsh-connect-workbuddy/account-credits';
  var WB_CREDITS_POLL_MS = 5 * 60 * 1000;
  var STILL_BASE_PHYS = 480;                    // 立绘 100% 时的物理高度
  // 立绘三件套第一次要由宿主去源站补下载；这段单独等，别算进 boot 的 15 秒上限。
  var STILL_WARM_MS = 60000;
  // 失败提示只挂一会儿：err 会压住气泡和演出，粘住就等于整块看板点不动。
  var ERR_HINT_MS = 8000;
  // 授权/失败是「会话名 + 固定状态 + 角色台词」三行；没有台词时只显示前两行。
  var APPROVAL_WAIT_TEXT = '正在等待授权';
var QUESTION_WAIT_TEXT = '想听你的选择';
  var FAILURE_STOP_TEXT = '任务已中止';
  // 设置页「预览看板对话」用：点击后先留 1 秒，再开始；一般每 2.5 秒走一格，COMPLETE 按横幅自己的时长走满。
  var TALK_DEMO_START_MS = 1000;
  var TALK_DEMO_MS = 2500;
  var TALK_DEMO_TITLE = '预览中';
  var TALK_DEMO_VALUE = 9999.99;
  var TALK_DEMO_STEPS = [
    { kind: 'complete' },
    { kind: 'approval' },
    { kind: 'question' },
    { kind: 'failure' },
    { kind: 'warn', warn: 'balance' },
    { kind: 'warn', warn: 'session' },
    { kind: 'warn', warn: 'today' },
    { kind: 'idle' },
    { kind: 'click' }
  ];
  var STILL_IDLE_MIN_MS = 10 * 60 * 1000;        // 待机说话的最短间隔
  var STILL_IDLE_MAX_MS = 20 * 60 * 1000;        // 待机说话的最长间隔
  // 台词取当前看板角色的浅色 accent；上面的会话名/数值/预警信息取主题设定的浅色 accent。
  var BUBBLE_ACCENT = 'var(--ameth-board-accent, var(--pcr-bubble-accent, var(--pcr-accent, var(--dsw-alias-state-business-primary, #7c4bd8))))';
  var THEME_ACCENT = 'var(--pcr-bubble-accent, var(--pcr-accent, var(--dsw-alias-state-business-primary, #7c4bd8)))';
  var BUBBLE_FIXED_TEXT = '#111'; // 「已完成」「正在等待授权」「任务已中止」固定黑字，不跟主题或角色色走。
  // 看板里的字统一用随插件打包的资源圆体；加载失败按系统简中黑体回退。
  var BOARD_FONT = '"Ameth Dialog Rounded", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif';
  function bubbleAccentFor(id) {
    if (typeof boardPaletteFor !== 'function' || !id) return '';
    var palette = null;
    try { palette = boardPaletteFor(String(id)); } catch (ePalette) { return ''; }
    if (!palette) return '';
    var scheme = palette.light || palette.dark;
    return scheme && typeof scheme.accent === 'string' ? scheme.accent : '';
  }
  var LEDGER_DEFAULTS = { budget: 10, warn: 5, sessionBudget: 0, wbBudget: 500, wbWarn: 300, wbSessionBudget: 0 };

  // 小人：100% 时人物取景高 340 CSS 像素
  // 100% = 人物「物理像素」高 340（屏幕上数出来的那种），换算成 CSS 要除以设备像素比
  var CHIBI_BASE_PHYS = 240;   // 100% 时画出来的物理高度就是 240（绘制按设定值，读数的实测会少 2~4% 的 alpha 边）
  var CHIBI_RATIO = 168 / 196;   // 单人素材宽高比，仅作实测失败时的兜底
  // 幕布高度 = 人物高度 × 该系数。原先 1.5，气球飞行时人往上升会顶到画布上沿被切，
  // 抬到 2.0：人物占下半截，上面留一整条给飞行/跳起来的动作
  var CHIBI_HEAD = 2.0;
  // 幕布左右留白按「人物高度」计，不跟人物宽度挂钩：
  // 多人单位的内容比单人宽得多，按宽度倍数留白会把幕布撑到屏幕外。
  // 这两个数从旧的「4 倍宽、中心在 1.5 格」反推，单人尺寸与以前完全一致。
  // 外部窗顶栏「重新加载」用的循环箭头（白色描边，和按钮栏图标风格一致）。
  var RELOAD_ICON = "data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2048%2048%22%3E%3Cg%20fill%3D%22none%22%20stroke%3D%22white%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M39%2017%20A16%2016%200%201%200%2040%2030%22%2F%3E%3Cpath%20d%3D%22M39%208%20L39%2018%20L29%2018%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E";
  // 立绘幕布留白（占人物高度的比例）。DSH 内画布就是人物外包框，浮层可以溢出到窗口外；
  // 外部窗里窗口等于幕布，四周没有余量，按钮和对话框只能压在人物身上。
  // 只对外部窗生效：那边必须给浮层留出位置。
  // 上方不留白：立绘的气泡本来就压在下半身，头顶留白只会把人缩小。
  // 左右留白足够让按钮/菜单落进去，复用 DSH 内那套「人物填满画布高」的取景，最稳。
  var STILL_PAD_TOP = 0;
  var STILL_PAD_LEFT = 0.30;
  var STILL_PAD_RIGHT = 0.30;
  var CHIBI_PAD_LEFT = 0.86;
  var CHIBI_PAD_RIGHT = 1.71;
  var SIZE_MIN = 0.5;
  var SIZE_MAX = 2.0;
  // 四档尺寸：100% 就是原来 100% 那个大小，75/125/150 各偏一档
  var SIZE_TIERS = [
    { key: 'small', label: '75%', scale: 0.75 },
    { key: 'normal', label: '100%', scale: 1 },
    { key: 'large', label: '125%', scale: 1.25 },
    { key: 'xlarge', label: '150%', scale: 1.5 }
  ];
  var SIZE_DEFAULT = 1;
  var DEFAULT_HOME_X = 410.84; // 默认站位：人物底边中点的屏幕 x（与当前存档一致）

  var MARGIN = 24;          // 没有锚点时离右下角的距离（兜底）
  var BOTTOM_GAP = 96;      // 默认离底部（给输入框让位）
  var KEEP = 120;           // 拖动时人物至少留多少像素在屏幕里
  var DRAG_THRESHOLD = 4;   // 超过这么多像素才算拖动，否则算点击

  // ---------- 小工具 ----------
  function viewport() {
    return {
      w: (typeof window !== 'undefined' && window.innerWidth) || 1280,
      h: (typeof window !== 'undefined' && window.innerHeight) || 800
    };
  }

  function clampNum(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function readJSON(key) {
    try {
      var raw = boardStorage ? boardStorage.getItem(key) : null;
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  // 角色/形态/立绘三把键在 DSH 页写本地时顺手镜像给 host：
  // 外部窗关掉以后（哪怕 DSH 页面当时没开），下次挂载还能从 host 取回最后的选择。
  var MIRROR_KEYS = {};
  MIRROR_KEYS[UNIT_KEY] = true;
  MIRROR_KEYS[STILL_KEY] = true;
  MIRROR_KEYS[MODE_KEY] = true;
  function mirrorCompanionKey(key, raw) {
    if (isExternalStorage) return;
    var keys = {};
    keys[key] = raw;
    fetchJSON('/ameth-external/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys: keys })
    }).catch(function () {});
  }
  function writeJSON(key, value) {
    var raw = JSON.stringify(value);
    try { if (boardStorage) boardStorage.setItem(key, raw); } catch (e) {}
    if (MIRROR_KEYS[key]) mirrorCompanionKey(key, raw);
  }

  function readExternalMode() {
    return readJSON(EXTERNAL_KEY) === true;
  }

  function writeExternalMode(on) {
    writeJSON(EXTERNAL_KEY, !!on);
    try {
      if (typeof window !== 'undefined' && window.dispatchEvent) {
        window.dispatchEvent(new CustomEvent('pcr-board:external', { detail: { enabled: !!on } }));
      }
    } catch (e) {}
  }

  function applyCompanionKeys(keys) {
    if (!keys || !boardStorage) return false;
    var changed = false;
    Object.keys(keys).forEach(function (key) {
      if (key.indexOf('ameth.companion.') !== 0 || key === EXTERNAL_KEY || key === 'ameth.companion.panel.v1') return;
      if (typeof keys[key] !== 'string') return;
      try {
        if (boardStorage.getItem(key) !== keys[key]) {
          boardStorage.setItem(key, keys[key]);
          changed = true;
        }
      } catch (e) {}
    });
    return changed;
  }

  // 新版 WorkBuddy 插件把余额挂在 /usage 的 pool.accounts[] 上，
  // account-credits 只在旧版插件上存在，留作兜底。
  function wbRounded(n) {
    var v = Number(n);
    return isFinite(v) ? Math.round(v * 100) / 100 : 0;
  }
  function wbCreditsText(n) {
    var v = wbRounded(n);
    var s = v.toFixed(2).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
  }
  function wbFetchJSON(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json().then(function (data) { return data || null; }, function () { return null; });
    }, function () { return null; });
  }
  function wbRows(list, region) {
    if (!Array.isArray(list)) return [];
    var rows = [];
    list.forEach(function (a) {
      if (!a) return;
      var id = a.id == null ? a.accountName : a.id;
      rows.push({
        key: region + ':' + String(id == null ? '' : id),
        name: a.accountName || '',
        // 余额读不到的账号也留着：它证明插件在，只是这次没读到数。
        credits: typeof a.credits === 'number' && isFinite(a.credits) ? wbRounded(a.credits) : null,
        selected: !!a.selected
      });
    });
    return rows;
  }
  // /usage 的账号行把 id 叫 accountId、把当前号标成 current；先归一成 account-credits 的形状。
  function wbRowsFromUsage(doc, region) {
    if (!doc) return null;
    if (doc.status === 'signed-out') return null; // 插件在但没登录：没有账号可看，整块照样收起来
    var pool = doc.pool;
    var list = pool && Array.isArray(pool.accounts) ? pool.accounts : (Array.isArray(doc.accounts) ? doc.accounts : null);
    if (!list) return null;
    return wbRows(list.map(function (a) {
      if (!a) return null;
      return {
        id: a.accountId != null ? a.accountId : a.id,
        accountName: a.accountName,
        credits: a.credits,
        selected: a.selected === true || a.current === true
      };
    }), region);
  }
  // 余额只用来显示「还剩多少」；消耗看账本逐轮上报的 workbuddyCredits。
  function wbApplyRows(rows, region) {
    // 一个账号都没有就是「没装插件 / 没登录」，直接当作读不到，让调用方继续往下试。
    if (!rows.length) return null;
    var total = 0;
    var readable = 0;
    rows.forEach(function (row) {
      if (row.credits == null) return;
      total += row.credits;
      readable += 1;
    });
    return {
      available: true,
      region: region || '',
      total: readable ? wbRounded(total) : null,
      accounts: rows.length,
      selected: rows.some(function (r) { return r.selected; })
    };
  }
  var wbCreditsFetchedAt = 0;
  // 返回 undefined 表示这次被节流跳过；null 表示插件不存在或这次读不到。
  function loadWorkBuddyCredits(force) {
    var now = Date.now();
    if (!force && now - wbCreditsFetchedAt < WB_CREDITS_POLL_MS) return Promise.resolve(undefined);
    wbCreditsFetchedAt = now;
    function readUsage(region) {
      return wbFetchJSON(WB_USAGE_ENDPOINT + '?region=' + region + '&detail=fast').then(function (doc) {
        if (!doc) return null;
        var rows = wbRowsFromUsage(doc, region);
        if (rows === null) return null;
        return wbApplyRows(rows, region);
      });
    }
    // 旧版插件没有 /usage，退回按账号读余额的 account-credits。
    function readCredits(region) {
      return wbFetchJSON(WB_CREDITS_ENDPOINT + '?region=' + region).then(function (doc) {
        if (!doc || !Array.isArray(doc.accounts)) return null;
        return wbApplyRows(wbRows(doc.accounts, region), region);
      });
    }
    return readUsage('cn').then(function (cn) {
      if (cn) return cn;
      return readUsage('global').then(function (global) {
        if (global) return global;
        return readCredits('cn').then(function (fallback) {
          if (fallback) return fallback;
          return readCredits('global');
        });
      });
    }, function () { return null; });
  }

  // 共享默认位置只存人物底边中点的横向坐标；两种形态各自的画布宽高不同，
  // 不能直接存画布 left/top，否则切形态后同一个 x 会偏到另一处。
  // 没有存档时也用默认锚点，不再落回右下角。
  function readHomeX() {
    var v = readJSON(HOME_KEY);
    if (v == null) return DEFAULT_HOME_X;
    if (typeof v === 'object' && v && isFinite(v.x)) return Number(v.x);
    var n = Number(v);
    return isFinite(n) ? n : DEFAULT_HOME_X;
  }

  function writeHomeX(x) {
    if (isFinite(x)) writeJSON(HOME_KEY, Math.round(x * 100) / 100);
  }

  function readRandomMode() {
    var v = readJSON(RANDOM_KEY);
    return v === 'form' || v === 'character' ? v : '';
  }

  function readEnabled() {
    var saved = readJSON(ENABLED_KEY);
    if (saved === true) return true;
    if (saved === false) return false;
    // 兼容旧版「隐藏桌宠」：以前只写了 visible=false
    return readJSON(VISIBLE_KEY) !== false;
  }

  function readIdleChatEnabled() {
    var saved = readJSON(IDLE_CHAT_KEY);
    return saved !== false;
  }
  function normalizeBoardUserName(value) {
    var raw = value && typeof value === 'object' ? value : {};
    var text = raw.name == null ? '' : String(raw.name);
    text = text.replace(/[\r\n\t]/g, ' ').trim();
    var chars = [];
    try {
      if (typeof Intl !== 'undefined' && Intl.Segmenter) {
        var segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
        chars = Array.from(segmenter.segment(text), function (part) { return part.segment; });
      }
    } catch (e) {}
    if (!chars.length) chars = Array.from(text);
    return { enabled: !!raw.enabled, name: chars.slice(0, 5).join('') || '佑树' };
  }
  function readBoardUserName() {
    return normalizeBoardUserName(readJSON(BOARD_USER_NAME_KEY));
  }

  function readSize() {
    var v = Number(readJSON(SIZE_KEY));
    if (!isFinite(v) || v <= 0) return SIZE_DEFAULT;
    v = clampNum(Math.round(v * 100) / 100, SIZE_MIN, SIZE_MAX);
    // 档位化之后没有百分比微调了：旧存档里的 1.15 这种值要吸附到最近的档，
    // 否则四个档位一个都不亮，看着像坏了
    var best = SIZE_TIERS[0];
    for (var i = 1; i < SIZE_TIERS.length; i++) {
      if (Math.abs(SIZE_TIERS[i].scale - v) < Math.abs(best.scale - v)) best = SIZE_TIERS[i];
    }
    return best.scale;
  }

  // ---------- 网络 ----------
  function apiURLs(path) {
    var out = [];
    var origin = '', protocol = '';
    try {
      if (typeof location !== 'undefined' && location.protocol !== 'file:') {
        origin = location.origin;
        protocol = location.protocol;
      }
    } catch (e) {}
    // 桌面壳的 dsh-app:// 没有宿主的 /ameth-* 路由；先走回环端口，
    // 自定义协议只留作最后兜底，别让每次轮询都在控制台刷 404。
    if (origin && /^https?:$/.test(protocol)) out.push(origin + path);
    for (var i = 0; i < PORTS.length; i++) out.push('http://127.0.0.1:' + PORTS[i] + path);
    if (origin && !/^https?:$/.test(protocol)) out.push(origin + path);
    return out;
  }

  // SSE 只有一条连接，不能像 fetch 那样逐个候选回退：先探到能答话的根，再挂 EventSource。
  var apiBase = '';

  function apiBaseCandidates() {
    var out = [];
    var origin = '', protocol = '';
    try {
      if (typeof location !== 'undefined' && location.protocol !== 'file:') {
        origin = location.origin;
        protocol = location.protocol;
      }
    } catch (e) {}
    if (origin && /^https?:$/.test(protocol)) out.push(origin);
    for (var i = 0; i < PORTS.length; i++) out.push('http://127.0.0.1:' + PORTS[i]);
    if (origin && !/^https?:$/.test(protocol)) out.push(origin);
    return out;
  }

  function resolveApiBase() {
    var bases = apiBaseCandidates();
    if (apiBase) bases = [apiBase].concat(bases.filter(function (b) { return b !== apiBase; }));
    function step(i) {
      if (i >= bases.length) return Promise.reject(new Error('连不上'));
      return fetch(bases[i] + ENDPOINTS.settings, { cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) return Promise.reject(new Error(String(r.status)));
          return r.json();
        })
        .then(function (body) {
          // 只认真的记账服务：桌面壳或 SPA 的兜底页也会回 200，但不会是这段 JSON。
          if (!body || body.ok !== true || !body.settings) return Promise.reject(new Error('不是记账服务'));
          apiBase = bases[i];
          return bases[i];
        })
        .catch(function () { return step(i + 1); });
    }
    return step(0);
  }

  // 素材类 JSON（manifest / names）挂在 ROUTE 下；余额、账本在站点根
  // 素材前缀：谁先成功就记住谁。桌面壳的 origin 是 dsh-app://app，宿主的 same-origin
  // 路由没挂上时那里一律 404 —— 所以每一步都必须有回环端口兜底，不能只发相对路径。
  var assetBase = '';

  function assetBases() {
    var out = [];
    if (assetBase) out.push(assetBase);
    var origin = '', protocol = '';
    try {
      if (typeof location !== 'undefined' && location.protocol !== 'file:') {
        origin = location.origin;
        protocol = location.protocol;
      }
    } catch (e) {}
    if (origin && /^https?:$/.test(protocol)) out.push(origin + ROUTE);
    for (var i = 0; i < PORTS.length; i++) out.push('http://127.0.0.1:' + PORTS[i] + ROUTE);
    if (origin && !/^https?:$/.test(protocol)) out.push(origin + ROUTE);
    // 同一候选只试一次：重复的 URL 在缺素材时会把一次 30 秒上游超时翻成好几次
    var uniq = [];
    for (var u = 0; u < out.length; u++) { if (uniq.indexOf(out[u]) < 0) uniq.push(out[u]); }
    return uniq;
  }

  function assetURLs(rel) {
    var bases = assetBases();
    var out = [];
    for (var i = 0; i < bases.length; i++) out.push(bases[i] + '/' + rel);
    return out;
  }

  function assetJSON(rel) {
    var urls = assetURLs(rel);
    var bases = assetBases();
    function step(i) {
      if (i >= urls.length) return Promise.reject(new Error('连不上素材服务'));
      return fetch(urls[i], { cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error(String(r.status));
          assetBase = bases[i];
          return r.json();
        })
        .catch(function () { return step(i + 1); });
    }
    return step(0);
  }

  function fetchJSON(path, init) {
    var urls = apiURLs(path);
    function step(i) {
      if (i >= urls.length) return Promise.reject(new Error('都连不上'));
      return fetch(urls[i], Object.assign({ cache: 'no-store' }, init || {}))
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error(String(r.status))); })
        .catch(function () { return step(i + 1); });
    }
    return step(0);
  }

  // 骨架/图集/贴图也走同一套候选：相对路径只会打到页面 origin，
  // 而桌面壳里那个 origin 常常没有这些路由 —— 一律按 base 逐个试，成功就记住
  function assetGet(rel, cache) {
    // 立绘曾经 404 过的话，force-cache 会把那次失败也当成可复用的缓存；
    // 宿主现在会按需补下载，所以立绘一律走 no-cache 重新问一次。
    // 小人素材仍用 force-cache，避免每次换角色都重新拉大文件。
    if (rel.indexOf('still/') === 0) cache = 'no-cache';
    var urls = assetURLs(rel);
    function step(i) {
      if (i >= urls.length) return Promise.reject(new Error('取不到 ' + rel + ' (连不上素材服务)'));
      return fetch(urls[i], { cache: cache })
        .then(function (r) {
          if (!r.ok) throw new Error('取不到 ' + rel + ' (' + r.status + ')');
          assetBase = urls[i].slice(0, urls[i].length - rel.length - 1);
          return r;
        })
        .catch(function (e) { return i + 1 < urls.length ? step(i + 1) : Promise.reject(e); });
    }
    return step(0);
  }

  // 场景层约定 loadBin 返回 Uint8Array（它要按 byteOffset 切片），这里别直接扔 ArrayBuffer
  function fetchBytes(rel) {
    return assetGet(rel, 'force-cache')
      .then(function (r) { return r.arrayBuffer(); })
      .then(function (buf) { return new Uint8Array(buf); });
  }

  function loadText(rel) {
    return assetGet(rel, 'force-cache').then(function (r) { return r.text(); });
  }

  function loadImage(rel) {
    var urls = assetURLs(rel);
    return new Promise(function (resolve, reject) {
      function step(i) {
        if (i >= urls.length) { reject(new Error('图片读不出来：' + rel)); return; }
        var img = new Image();
        // 回环端口与页面不同源，画到 WebGL 前必须走 CORS 取图；
        // 宿主那边每个响应都带了 Access-Control-Allow-Origin: *
        img.crossOrigin = 'anonymous';
        img.onload = function () {
          assetBase = urls[i].slice(0, urls[i].length - rel.length - 1);
          resolve(img);
        };
        img.onerror = function () { step(i + 1); };
        img.src = urls[i];
      }
      step(0);
    });
  }

  // 立绘三件套（skel/atlas/png）第一次要由宿主去源站补下载。
  // 先单独把它们要一遍，下载完再进 boot —— boot 的 15 秒就只算本地解码，
  // 慢网下最多是「多等一会儿」，不会再变成「加载超时 + 一块空画布」。
  function warmStillAssets(id) {
    if (!id) return Promise.resolve(false);
    var rels = ['still/' + id + '.skel', 'still/' + id + '.atlas', 'still/' + id + '.png'];
    var all = Promise.all(rels.map(function (rel) {
      return assetGet(rel, 'no-cache').then(function () { return true; }).catch(function () { return false; });
    })).then(function (list) {
      // Promise.all 交出来的是数组，不是 true；不折成布尔的话这里永远判失败。
      for (var i = 0; i < list.length; i++) { if (list[i] !== true) return false; }
      return true;
    });
    var warmMs = (typeof window !== 'undefined' && window.__pcrWarmMs) || STILL_WARM_MS;
    var timer = new Promise(function (resolve) { setTimeout(function () { resolve(false); }, warmMs); });
    return Promise.race([all, timer]).then(function (v) { return v === true; });
  }

  // 小人素材也要在进 boot 之前先拉齐：首次选新角色时宿主从源站懒拉
  // cysp/atlas/png + base/class 骨骼，挤进 boot 的 15 秒超时就会「加载不出来」。
  // 这里和立绘一样在外面等，旧画面一直留着，拉完再清场 boot。
  function warmUnitAssets(u) {
    if (!u || !u.files) return Promise.resolve(false);
    var f = u.files;
    var rels = [
      f.base || 'common/000000_CHARA_BASE.cysp',
      f.class || 'common/' + String(u.type).padStart(2, '0') + '_COMMON_BATTLE.cysp',
      f.cysp, f.atlas, f.png
    ];
    // 没有专属骨骼的单位还要 6 个公共附加动作；少了它们公共动作菜单会空。
    if (!f.own) {
      ['DEAR', 'NO_WEAPON', 'POSING', 'RACE', 'RUN_JUMP', 'SMILE'].forEach(function (n) {
        rels.push('common/000000_' + n + '.cysp');
      });
    }
    var all = Promise.all(rels.map(function (rel) {
      return assetGet(rel, 'force-cache').then(function () { return true; }).catch(function () { return false; });
    })).then(function (list) {
      for (var i = 0; i < list.length; i++) { if (list[i] !== true) return false; }
      return true;
    });
    var timer = new Promise(function (resolve) { setTimeout(function () { resolve(false); }, STILL_WARM_MS); });
    return Promise.race([all, timer]).then(function (v) { return v === true; });
  }

  // ---------- 中文名 ----------
  function labelOf(names, id, jp) {
    var zh = names && names[id];
    if (zh && jp && zh !== jp) return zh + '（' + jp + '）';
    return zh || jp || id;
  }

  // ---------- 形态配对（小人 ↔ 立绘） ----------
  // names.json 的 groups / stillGroups 是同一套角色口径：group.id 相同就是同一个角色，
  // items[].form 是形态名（本体/夏日/新年/枪手…）。切形态时按「同角色同形态」配对。
  // 默认看板存档：小人 131701、立绘 131711、形态 chibi。
  var DEFAULT_UNIT = '131701';
  var DEFAULT_STILL = '131711';
  var DEFAULT_MODE = 'chibi';
  // 看板暂不放入这三个小人：真步组的 110201/123401 与 191301 カズマサ。
  var HIDDEN_UNIT_IDS = { '110201': true, '123401': true, '191301': true };

  function normForm(f) {
    // 「本体①」「夏日②」这类只是同一形态的多张立绘，序号不算形态差异
    return String(f || '').replace(/[①②③④⑤⑥⑦⑧⑨]/g, '').trim();
  }

  // 立绘的常服/本体不能按「本体①/②/③」的顺序猜：3★ 图（...31）是本体，
  // 1★/2★/4★ 图（...11/21/41）是常服的不同画法。
  // 例：爱梅斯 123031（3★ 学校制服）= 本体，190011（1★ 黑红哥特）= 常服。
  function formLabel(f, id) {
    var raw = String(f || '');
    if (!/^本体/.test(raw)) return raw;
    var tail = String(id || '').slice(-2);
    if (tail === '11') return '本体';
    if (tail === '31') return '常服';
    if (tail === '21') return '本体（2★）';
    if (tail === '41') return '本体（4★）';
    if (tail === '91') return '本体（特殊）';
    return raw;
  }

  function unitFormLabel(f) {
    return String(f || '');
  }

  // 立绘的名字来源和小人相反：names.stills[id] 是日文名，group item 的 name 是中文名。
  // 所以不能复用 labelOf（它按「中文（日文）」排），否则会显示成「アカリ（茜里）」。
  function stillLabelOf(stills, id, cn) {
    var jp = stills && stills[id];
    if (cn && jp && cn !== jp) return cn + '（' + jp + '）';
    return cn || jp || id;
  }

  function findGroup(kind, names, id) {
    if (!names) return null;
    var list = kind === 'stills' ? (names.stillGroups || []) : (names.groups || []);
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      var items = g.items || [];
      for (var j = 0; j < items.length; j++) {
        if (items[j].id === id) return { group: g, item: items[j] };
      }
    }
    return null;
  }

  // 从一边的 id 求出另一边的 id：同形态 → 同角色本体 → 该角色第一项；都没有就 null
  function pairedId(kind, names, id) {
    var from = kind === 'stills' ? 'units' : 'stills';
    var hit = findGroup(from, names, id);
    if (!hit) return null;
    var want = normForm(hit.item.form);
    var list = kind === 'stills' ? (names.stillGroups || []) : (names.groups || []);
    var g = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === hit.group.id) { g = list[i]; break; }
    }
    if (!g) return null;
    var items = g.items || [];
    var same = items.filter(function (it) { return normForm(it.form) === want; });
    if (same.length) return same[0].id;
    var base = items.filter(function (it) { return /本体/.test(it.form || ''); });
    if (base.length) return base[0].id;
    return items.length ? items[0].id : null;
  }

  function stillForUnit(names, uid, units, avoidId) {
    // 同一形态有多张立绘时随机取；本体会把 3★ 本体和 1★/2★/4★ 常服一起放进池子
    var hit = findGroup('units', names, uid);
    var gid = hit ? hit.group.id : null;
    var want = hit ? normForm(hit.item.form) : '';
    var gs = (names && names.stillGroups) || [];
    var pool = [];
    for (var gi = 0; gi < gs.length; gi++) {
      if (gs[gi].id !== gid) continue;
      pool = (gs[gi].items || []).filter(function (it) { return normForm(it.form) === want; }).map(function (it) { return it.id; });
      break;
    }
    if (pool.length) {
      if (avoidId && pool.length > 1) {
        var alt = pool.filter(function (id) { return id !== avoidId; });
        if (alt.length) pool = alt;
      }
      return pool[Math.floor(Math.random() * pool.length)];
    }
    // 没有同形态立绘时，才用小人贴图 ID 在同一角色组内兜底
    var u = unitById(units, uid);
    var atlas = u && u.files && u.files.atlas;
    var atlasId = atlas ? String(atlas).split('/').pop().replace(/\.atlas$/, '') : '';
    var sh = atlasId ? findGroup('stills', names, atlasId) : null;
    if (gid && sh && sh.group.id === gid) return atlasId;
    return pairedId('stills', names, uid) || DEFAULT_STILL;
  }

  function unitForStill(names, sid) {
    var hit = findGroup('units', names, sid);
    var gid = hit ? hit.group.id : null;
    if (gid) {
      // 同角色里优先可用的小人：优先同形态，其次本体，再次任意一个能用的
      var want = normForm(hit.item.form);
      var uG = null;
      var gs = (names && names.groups) || [];
      for (var i = 0; i < gs.length; i++) { if (gs[i].id === gid) { uG = gs[i]; break; } }
      if (uG) {
        var items = uG.items || [];
        var ordered = items.filter(function (it) { return normForm(it.form) === want; })
          .concat(items.filter(function (it) { return /本体/.test(it.form || ''); }))
          .concat(items);
        if (ordered.length) return ordered[0].id;
      }
    }
    return pairedId('units', names, sid) || DEFAULT_UNIT;
  }

  function unitById(list, id) {
    for (var i = 0; i < (list || []).length; i++) {
      if (list[i].id === id && list[i].ok) return list[i];
    }
    return null;
  }

  // 立绘随机后，优先配同一角色、同一形态且确实可用的小人；没有再退当前/任意可用。
  function availableUnitForStill(names, units, sid, fallbackId) {
    var hit = findGroup('stills', names, sid);
    var gid = hit ? hit.group.id : '';
    var want = hit ? normForm(hit.item.form) : '';
    var groups = (names && names.groups) || [];
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].id !== gid) continue;
      var items = groups[i].items || [];
      var ordered = items.filter(function (it) { return normForm(it.form) === want; })
        .concat(items.filter(function (it) { return /本体/.test(it.form || ''); }))
        .concat(items);
      for (var j = 0; j < ordered.length; j++) {
        var u = unitById(units, ordered[j].id);
        if (u) return u;
      }
      break;
    }
    var fb = unitById(units, fallbackId);
    if (fb) return fb;
    for (var k = 0; k < (units || []).length; k++) {
      if (units[k] && units[k].ok) return units[k];
    }
    return null;
  }

  // 立绘 id 反查同角色组里可用的小人 id。立绘和小人是两套编号，只认同组：
  // 找不到就返回空串，绝不能退到别的角色——那等于把设置页的下拉换成别人。
  function unitIdForStillSibling(names, units, sid) {
    var hit = findGroup('stills', names, sid);
    if (!hit) return '';
    var gid = hit.group.id;
    var want = normForm(hit.item.form);
    var groups = (names && names.groups) || [];
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].id !== gid) continue;
      var items = groups[i].items || [];
      var ordered = items.filter(function (it) { return normForm(it.form) === want; })
        .concat(items.filter(function (it) { return /本体/.test(it.form || ''); }))
        .concat(items);
      for (var j = 0; j < ordered.length; j++) {
        var u = unitById(units, ordered[j].id);
        if (u) return u.id;
      }
    }
    return '';
  }

  // 页面每次加载时抽一次：form 只换当前角色下的形态，character 换到任意角色任意形态。
  function randomLoadPick(names, units, mode, unitId, stillId, randomMode) {
    if (!names || (randomMode !== 'form' && randomMode !== 'character')) return null;
    var kind = mode === 'still' ? 'stills' : 'units';
    var currentId = kind === 'stills' ? stillId : unitId;
    var pool = [];
    if (randomMode === 'form') {
      var hit = findGroup(kind, names, currentId);
      if (!hit) return null;
      (hit.group.items || []).forEach(function (it) {
        if (kind === 'units') {
          if (unitById(units, it.id)) pool.push(it.id);
        } else {
          pool.push(it.id);
        }
      });
    } else if (kind === 'units') {
      (units || []).forEach(function (u) {
        if (u && u.ok) pool.push(u.id);
      });
    } else {
      (names.stillGroups || []).forEach(function (g) {
        (g.items || []).forEach(function (it) { pool.push(it.id); });
      });
    }
    if (!pool.length) return null;
    var candidates = pool.length > 1
      ? pool.filter(function (id) { return id !== currentId; })
      : pool;
    if (!candidates.length) candidates = pool;
    var chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (kind === 'units') {
      var sid = pairedId('stills', names, chosen) || stillForUnit(names, chosen, units, stillId);
      return { unitId: chosen, stillId: sid || stillId };
    }
    var u = availableUnitForStill(names, units, chosen, unitId);
    return { unitId: u ? u.id : unitId, stillId: chosen };
  }

  // ---------- 排查用的日志（默认关闭） ----------
  // /ameth-debug 的 POST 路由已经停用；再往上打只会得到 405 和 CORS 报错。
  // 需要时用 ?ameth-debug=1 或 localStorage['ameth-board-debug']='1' 打开，只写控制台。
  var DBG_ENABLED = (function () {
    try {
      if (typeof location !== 'undefined' && /[?&]ameth-debug=1(?:&|$)/.test(location.search)) return true;
      if (boardStorage) return boardStorage.getItem('ameth-board-debug') === '1';
    } catch (e) {}
    return false;
  })();

  function dbg(tag, payload) {
    if (!DBG_ENABLED) return;
    try { console.debug('[pcr-character]', tag, payload); } catch (e) {}
  }

  // ---------- 组件 ----------
  function Companion(props) {
    var external = !!(props && props.external);
    // 尺寸
    var sizeState = React.useState(readSize);
    var scale = sizeState[0];
    var setScale = sizeState[1];

    // 外部窗和 DSH 内共用同一份形态存档：两边都能切小人/立绘。
    var modeState = React.useState(function () { return readJSON(MODE_KEY) === 'still' ? 'still' : DEFAULT_MODE; });
    var mode = modeState[0];
    var setMode = modeState[1];
    var stillState = React.useState(function () { return readJSON(STILL_KEY) || DEFAULT_STILL; });
    var stillId = stillState[0];
    var setStillId = stillState[1];
    var aspectState = React.useState(1.394);
    var stillAspect = aspectState[0];
    var setStillAspect = aspectState[1];
    var stillsState = React.useState([]);
    var stills = stillsState[0];
    var setStills = stillsState[1];
    // 小人实测内容宽高比：由场景在加载骨架时量出来，0 表示还没量到
    var chibiAspectState = React.useState(0);
    var chibiAspect = chibiAspectState[0];
    var setChibiAspect = chibiAspectState[1];

    // 鼠标进入人物范围时，在人物左侧浮出「切换形态」按钮。
    // 先只在立绘模式挂；小人模式的另一颗按钮等这边确认手感后再加。
    var switchHoverState = React.useState(false);
    var switchHover = switchHoverState[0];
    var setSwitchHover = switchHoverState[1];
    var switchBtnHoverRef = React.useRef(false);
    var switchHideTimerRef = React.useRef(0);
    // 记下按钮栏上一次的矩形：鼠标移开后余额卡还要停在原位。
    var railGeomRef = React.useRef(null);
    // 小人模式悬浮余额卡：只在刚移上人物时冒 2 秒，不跟着按钮常驻。
    var BALANCE_VISIBLE_MS = 2000;
  var TURN_BUBBLE_MS = 3500;   // 账单 / 授权对话框淡入、停留、淡出共 3.5 秒
    var COMPLETE_MS = 3000;      // 会话完成 COMPLETE! 横幅的总时长
    // 演出印章（COMPLETE! / LOSE / SOLD OUT / CRITICAL / 開花可能）的统一尺寸系数
    var OVERLAY_SHRINK = 0.72;
    var balanceVisibleState = React.useState(false);
    var balanceVisible = balanceVisibleState[0];
    var setBalanceVisible = balanceVisibleState[1];
    var balanceTimerRef = React.useRef(0);
    var balanceEpochState = React.useState(0);
    var balanceEpoch = balanceEpochState[0];
    var setBalanceEpoch = balanceEpochState[1];
    // 峰谷切换时自动冒一次余额卡：记下已经报过的切换时刻，避免 500ms 调度器重复触发。
    var balancePeakShownRef = React.useRef(0);
    var balanceBootAtRef = React.useRef(Date.now());
    var balanceBlockedRef = React.useRef(false);
    var showBalanceBrieflyRef = React.useRef(null);
    React.useEffect(function () {
      return function () {
        if (switchHideTimerRef.current) clearTimeout(switchHideTimerRef.current);
        if (balanceTimerRef.current) clearTimeout(balanceTimerRef.current);
      };
    }, []);

    // 100% = 人物非透明区域「物理像素」高；小人 240，立绘 480
    var DPR = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    var ASPECT = mode === 'still' ? (stillAspect || 1.394) : (chibiAspect || CHIBI_RATIO);
    var CHAR_H = Math.round(((mode === 'still' ? STILL_BASE_PHYS : CHIBI_BASE_PHYS) / DPR) * scale);
    var CHAR_W = Math.round(CHAR_H * ASPECT);
    // 小人：幕布 4 倍宽（左 1 格、人物 1 格、右 2 格）、1.5 倍高，脚贴幕布底；立绘：幕布就是人物外包框
    // 外部窗的立绘也要留白：窗口就是幕布，没有余量浮层就只能压在人物身上。
    var padStill = mode === 'still' && external;
    var stillPadTop = padStill ? Math.round(CHAR_H * STILL_PAD_TOP) : 0;
    var stillPadLeft = padStill ? Math.round(CHAR_H * STILL_PAD_LEFT) : 0;
    var stillPadRight = padStill ? Math.round(CHAR_H * STILL_PAD_RIGHT) : 0;
    var HEIGHT = mode === 'still' ? (CHAR_H + stillPadTop) : Math.round(CHAR_H * CHIBI_HEAD);
    var WIDTH = mode === 'still' ? (CHAR_W + stillPadLeft + stillPadRight) : (CHAR_W + Math.round(CHAR_H * (CHIBI_PAD_LEFT + CHIBI_PAD_RIGHT)));
    // 人物中心在幕布里的横向偏移（CSS px）：左边留白 + 半个身宽
    var ANCHOR_X = mode === 'still' ? (stillPadLeft + CHAR_W / 2) : (Math.round(CHAR_H * CHIBI_PAD_LEFT) + CHAR_W / 2);
    // 立绘脚贴幕布底：内容中心离底 = 内容高的一半，按画布高折算成比例
    var ANCHOR_Y = mode === 'still' ? 1 : 1 - CHAR_H / (2 * HEIGHT);
    // 人物中心在幕布里的横向比例，交给场景按它取景
    var ANCHOR_RATIO = ANCHOR_X / Math.max(1, WIDTH);
    // 给定人物高度，算立绘幕布尺寸与纵向锚点（外部窗要留白，DSH 内不留）
    function stillBox(charH, asp) {
      var w = Math.round(charH * (asp > 0.2 && asp < 3 ? asp : 1.394));
      if (!external) return { w: w, h: charH, anchor: 1, pad: 0 };
      var padT = Math.round(charH * STILL_PAD_TOP);
      var h = charH + padT;
      return { w: w + Math.round(charH * STILL_PAD_LEFT) + Math.round(charH * STILL_PAD_RIGHT), h: h, anchor: padT ? 1 - charH / (2 * h) : 1, pad: STILL_PAD_TOP };
    }
    // 给定人物高度和宽高比，算幕布尺寸与横向锚点（boot 传参用，避免闭包里读到旧值）
    function chibiBox(charH, asp) {
      var w = Math.round(charH * (asp || CHIBI_RATIO));
      var padL = Math.round(charH * CHIBI_PAD_LEFT);
      var padR = Math.round(charH * CHIBI_PAD_RIGHT);
      return { w: w + padL + padR, h: Math.round(charH * CHIBI_HEAD), anchorX: (padL + w / 2) / Math.max(1, w + padL + padR) };
    }

    // 外部窗口就是这块舞台：尺寸随角色/倍率变化时，让 helper 同步窗口大小。
    React.useEffect(function () {
      if (!external) return;
      try {
        if (window.amethExternal && window.amethExternal.resize) window.amethExternal.resize(WIDTH, HEIGHT);
      } catch (e) {}
    }, [external, WIDTH, HEIGHT]);

    // 外部模式窗口自己会移动，舞台内部坐标固定 0,0。
    // 位置
    // 横向一律按共享人物中心重算：5×→4× 幕布变更后，旧存档的 left 会错位；纵向优先沿用本形态存档。
    var homeXRef = React.useRef(null);
    var posState = React.useState(function () {
      if (external) return { x: 0, y: 0 };
      var saved = readJSON(POS_KEY);
      var v = viewport();
      var savedMode = saved && saved.mode ? String(saved.mode) : '';
      var savedY = saved && isFinite(saved.y) && (!savedMode || savedMode === mode) ? Number(saved.y) : null;
      var homeX = readHomeX();
      if (homeX != null) {
        homeXRef.current = homeX;
        return {
          x: homeX - ANCHOR_X,
          y: savedY != null ? savedY : v.h - HEIGHT
        };
      }
      // 小人幕布左 1 格、人物 1 格、右 2 格；立绘幕布就是人物外包框
      return { x: mode === 'still' ? v.w - WIDTH - MARGIN : v.w - CHAR_W - MARGIN, y: v.h - HEIGHT };
    });
    var pos = posState[0];
    var setPos = posState[1];
    var posRef = React.useRef(pos);
    var anchorRef = React.useRef(null); // 换挡锚点：人物底部中心的屏幕坐标
    // 立绘表情的临时表演计时器：点列表里的表情 2 秒、点角色 2.5 秒后回到默认的「平常」
    var EXPR_HOLD_MS = 2000;
    var SHY_EXPR_MS = 2500;
    var exprTimerRef = React.useRef(0);
    // 统一锚点规则：无论换挡、换形态、换角色、换立绘，
    // 都以「人物非透明区域底边的中间」为标准 —— 变化前记住它，变化后放回它。
    // 目标形态下「人有多高」（CSS px）：加载牌要按【目标】的身高抬到中间，
    // 不能用当前渲染的 CHAR_H —— 切形态时那次渲染的 mode 还是旧的，
    // 小人的 120 去抬立绘的 240，牌子就只看得到脚
    function bodyHeightFor(targetMode, sc) {
      var base = targetMode === 'still' ? STILL_BASE_PHYS : CHIBI_BASE_PHYS;
      return Math.round((base / DPR) * (sc || scale));
    }
    var busyBodyHRef = React.useRef(0);

    function captureAnchor() {
      var c = contentRef.current;
      if (c) {
        var bottom = external && isFinite(c.footBottom) ? c.footBottom : c.bottom;
        return { x: posRef.current.x + (c.left + c.right) / 2, y: posRef.current.y + bottom };
      }
      return { x: posRef.current.x + ANCHOR_X, y: posRef.current.y + HEIGHT };
    }
    function replayAnchor(a, targetMode) {
      if (!a) return false;
      var c = contentRef.current;
      if (!c) return false;
      var m = targetMode || mode;
      var bottom = external && isFinite(c.footBottom) ? c.footBottom : c.bottom;
      // 立绘永远贴底：纵向不按锚点回放，只把横向中心放回去
      var ny = m === 'still' ? stillBottomY() : a.y - bottom;
      posRef.current = { x: a.x - (c.left + c.right) / 2, y: ny };
      setPos(posRef.current);
      return true;
    }
    function replayAnchorFrames(a, times) {
      var n = 0;
      var tick = function () {
        if (!a || n++ > (times || 4)) { anchorRef.current = null; return; }
        replayAnchor(a);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }


    posRef.current = pos;

    // 内容矩形（人物在画布里的位置），用于夹取与命中
    var contentState = React.useState(null);
    var content = contentState[0];
    var setContent = contentState[1];
    var contentRef = React.useRef(content);
    contentRef.current = content;

    // 外部窗口要按真正的人物矩形夹取；把非透明区域的比例交给主进程。
    React.useEffect(function () {
      if (!external || !content) return;
      try {
        if (window.amethExternal && window.amethExternal.setContentBox) {
          window.amethExternal.setContentBox({
            left: content.left / WIDTH,
            top: content.top / HEIGHT,
            right: content.right / WIDTH,
            bottom: content.bottom / HEIGHT,
            footBottom: isFinite(content.footBottom) ? content.footBottom / HEIGHT : null,
            // 立绘在外部窗里永远贴底：主进程据此把 y 锁在工作区下沿。
            mode: mode
          });
        }
      } catch (e) {}
    }, [external, content, WIDTH, HEIGHT, mode]);

    // 场景
    var sceneRef = React.useRef(null);
    var canvasRef = React.useRef(null);

    // 数据
    var unitState = React.useState(function () { return readJSON(UNIT_KEY) || DEFAULT_UNIT; });
    var unitId = unitState[0];
    var setUnitId = unitState[1];

    // cast 是异步拉取的，晚到时让这层重算一次气泡主题色。
    var paletteVersionState = React.useState(0);
    var setPaletteVersion = paletteVersionState[1];
    React.useEffect(function () {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
      function onPaletteChange() { setPaletteVersion(function (n) { return n + 1; }); }
      window.addEventListener('pcr-character:palettes', onPaletteChange);
      return function () { window.removeEventListener('pcr-character:palettes', onPaletteChange); };
    }, []);

    var animState = React.useState(function () { return readJSON(ANIM_KEY) || ''; });
    var anim = animState[0];
    var setAnim = animState[1];

    var unitsState = React.useState([]);
    var units = unitsState[0];
    var setUnits = unitsState[1];

    var namesState = React.useState(null);
    var names = namesState[0];
    var setNames = namesState[1];

    // 小人按角色组命名：同组多形态用 form 区分；不再把日文名拼进选项。
    var unitGroupOf = {};
    var unitFormOf = {};
    ((names && names.groups) || []).forEach(function (g) {
      (g.items || []).forEach(function (it) {
        unitGroupOf[it.id] = g;
        unitFormOf[it.id] = it.form;
      });
    });
    function unitLabel(u) {
      var g = unitGroupOf[u.id];
      var base = (g && g.zh) || labelOf(names && names.units, u.id, u.name);
      var form = unitFormLabel(unitFormOf[u.id]);
      var many = !!(g && (g.items || []).length > 1);
      if (form && (many || form !== '本体')) return base + '（' + form + '）';
      return base;
    }
    // 立绘按「角色组」而不是按日文名分组：真步（マホ）/真步（真歩）是同一角色，
    // 不能因为日文写法不同就被拆成两个名字；组内多张立绘用形态区分。
    var stillGroupOf = {};
    // 同一个角色组里可能有多张 1★/4★ 图都叫「常服」，重名时补 ID，避免选项看起来一模一样。
    var stillFormLabelOf = {};
    ((names && names.stillGroups) || []).forEach(function (g) {
      var items = g.items || [];
      var counts = {};
      items.forEach(function (it) {
        var f = formLabel(it.form, it.id);
        counts[f] = (counts[f] || 0) + 1;
      });
      items.forEach(function (it) {
        stillGroupOf[it.id] = g;
        var f = formLabel(it.form, it.id);
        stillFormLabelOf[it.id] = counts[f] > 1 ? f + ' · ' + it.id : f;
      });
    });
    function stillLabel(it) {
      var g = stillGroupOf[it.id];
      var base = (g && g.zh) || stillLabelOf(names && names.stills, it.id, it.name);
      var form = stillFormLabelOf[it.id] || '';
      var many = !!(g && (g.items || []).length > 1);
      if (form && (many || form !== '本体')) return base + '（' + form + '）';
      return base;
    }
    // 老存档里换立绘只写了 stillId，unitId 还停在旧角色：这里补一次反查，
    // 免得设置页的下拉永远停在与画面不符的那个人身上。
    React.useEffect(function () {
      if (mode !== 'still' || !stillId || !names) return;
      var paired = unitIdForStillSibling(names, units, stillId);
      if (paired && paired !== unitId) { setUnitId(paired); writeJSON(UNIT_KEY, paired); }
    }, [mode, stillId, unitId, names, units]);
    // 当前角色对应哪本台词册：角色组 id 就是 ameth / kokkoro / kyaru。
    function talkCharacterId() {
      var group = mode === 'still' ? stillGroupOf[stillId] : unitGroupOf[unitId];
      return group && group.id ? group.id : '';
    }
    // 从当前角色分册里随机取一句；没有分册返回空串。
    // 台词色按「角色」取：立绘 id 和小人形态 id 不是同一套编号，光拿 id 查不到色板，
    // 会停在上一套颜色；先查角色组 id，再退回本形态与另一形态的 id。
    var bubbleAccent = bubbleAccentFor(talkCharacterId()) ||
      bubbleAccentFor(mode === 'still' ? stillId : unitId) ||
      bubbleAccentFor(stillId) || bubbleAccentFor(unitId);
    function pickTalkLine(scene) {
      var id = talkCharacterId();
      var pack = id && TALK_LINES[id];
      var pool = pack && pack[scene];
      if (!pool || !pool.length) return '';
      return pool[Math.floor(Math.random() * pool.length)];
    }
    var BOARD_NAME_FORMS = (typeof TALK_NAME_FORMS === 'object' && TALK_NAME_FORMS) || {};
    var BOARD_NAME_ALIASES = (typeof TALK_NAME_ALIASES === 'object' && TALK_NAME_ALIASES) || {};
    var BOARD_NAME_HONORIFICS = '哥哥|弟弟|姐姐|妹妹|前辈|学长|学弟|学妹|君|酱|大人|老师|同学|殿下|先生|小姐|阿姨|叔叔|师父|师傅|少爷|王子|骑士君|主人';
    // 把「佑树」和角色习惯的称呼换成看板用户名；台词没提到玩家时保持原样。
    function applyBoardName(line) {
      var cfg = boardUserNameRef.current;
      if (!line || !cfg || !cfg.enabled || !cfg.name || cfg.name === '佑树') return line;
      var cid = talkCharacterId();
      var name = cfg.name;
      var forms = BOARD_NAME_FORMS[cid] || [];
      var text = String(line);
      if (text.indexOf(name) >= 0) return text;

      // 原句偶有「骑、骑士先生」这种口吃，先整体并掉，免得替换后留下「骑、折石」。
      text = text.replace(/骑、骑士(?:先生|君)/g, function () { return name; });
      text = text.replace(new RegExp('佑树(' + BOARD_NAME_HONORIFICS + ')?', 'g'), function (m, suffix) {
        return name + (suffix || forms[0] || '');
      });
      var aliases = (BOARD_NAME_ALIASES['default'] || []).concat(BOARD_NAME_ALIASES[cid] || []);
      for (var i = 0; i < aliases.length; i++) {
        // 「那个人」在这些角色的台词里是当面叫玩家，换成「名字＋你」句子才顺。
        if (!aliases[i]) continue;
        text = text.split(aliases[i]).join(aliases[i] === '那个人' ? name + '你' : name);
      }
      if (text.indexOf(name) >= 0) return text;

      for (var j = 0; j < forms.length; j++) {
        var form = forms[j];
        if (form === '哥哥') {
          var big = text.indexOf('大哥哥');
          if (big >= 0) return text.slice(0, big) + name + '哥哥' + text.slice(big + 3);
          if (text.indexOf('哥、哥哥') >= 0) return text.split('哥、哥哥').join(name + '哥哥');
        }
        var at = text.indexOf(form);
        if (at >= 0) return text.slice(0, at) + name + form + text.slice(at + form.length);
      }
      if (text.indexOf(name) >= 0) return text;

      // 没有称呼玩家的台词是角色自述，不硬塞名字。
      return text;
    }
    function talkLine(scene) {
      return applyBoardName(pickTalkLine(scene) || '');
    }

    var busyState = React.useState(true);
    var busy = busyState[0];
    var setBusy = busyState[1];

    var errState = React.useState(null);
    var err = errState[0];
    var setErr = errState[1];
    // 错误提示的自动撤牌计时器：err 只是「提示 + 短暂停摆」，不是永久死状态。
    var errTimerRef = React.useRef(0);

    // 提示一条错误，过一会儿自己撤掉；任何新的操作也会把它顶掉。
    function failHint(msg) {
      if (errTimerRef.current) { clearTimeout(errTimerRef.current); errTimerRef.current = 0; }
      setErr(msg);
      errTimerRef.current = setTimeout(function () {
        errTimerRef.current = 0;
        setErr(null);
      }, ERR_HINT_MS);
    }

    // 立绘素材补齐失败：撤加载牌、回滚选中项、清换挡锚点。
    // 一次下载失败绝不允许把看板锁死：错误挂 ERR_HINT_MS 就撤，点一下人物即重试。
    function rollbackWarm(prevStill, prevMode, prevUnit) {
      setWarmNote('');
      setBusy(false);
      if (prevStill !== undefined) { setStillId(prevStill); writeJSON(STILL_KEY, prevStill); }
      if (prevMode) { setMode(prevMode); writeJSON(MODE_KEY, prevMode); }
      // 换立绘时顺手换过的小人也要退回去，否则画面回到旧角色、下拉停在新角色。
      if (prevUnit !== undefined) { setUnitId(prevUnit); writeJSON(UNIT_KEY, prevUnit); }
      anchorRef.current = null;
      if (busyAnchorRef) busyAnchorRef.current = null;
      failHint('素材下载失败或超时，请再试一次');
    }

    // 立绘素材首次下载的提示：下载在 boot 之外等，牌子上的字要跟着变，
    // 否则慢网时只剩一个不动的「加载中…」，看着像卡死。
    var warmNoteState = React.useState('');
    var warmNote = warmNoteState[0];
    var setWarmNote = warmNoteState[1];

    // 角色按钮专用的独立选择菜单。
    var pickerState = React.useState(false);
    var pickerOpen = pickerState[0];
    var setPickerOpen = pickerState[1];
    var pickerListRef = React.useRef(null);
    var pickerScrollRef = React.useRef(false);
    // 角色菜单顶部切页：第一页自选角色，第二页加载随机设置。
    var pickerPageState = React.useState('units');
    var pickerPage = pickerPageState[0];
    var setPickerPage = pickerPageState[1];
    // 角色设定跟随看板角色；开关同时出现在设置页和角色菜单第二页。
    var bindCharacterState = React.useState(bindCharacterNow);
    var bindCharacter = bindCharacterState[0];
    var setBindCharacter = bindCharacterState[1];
    var bindSyncSeq = React.useRef(0);
    function toggleBindCharacter() {
      if (busy) return;
      var next = !bindCharacter;
      // 绑定可以和加载随机同时开：随机抽到的角色会经 syncBoundCharacter 写回角色设定。
      setBindCharacter(next);
      persistBindCharacter(next);
    }
    React.useEffect(function () {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
      function onBindChange(event) {
        setBindCharacter(!!(event && event.detail && event.detail.enabled));
      }
      window.addEventListener('pcr-board:bind-character', onBindChange);
      return function () { window.removeEventListener('pcr-board:bind-character', onBindChange); };
    }, []);
    // 绑定开启时，把看板当前角色写回角色设定。宿主不认识的角色（联动等）不写，
    // 保留切换前的人格，满足「没有对应人格就保留原角色」。
    function syncBoundCharacter(id) {
      if (!id) return;
      var seq = ++bindSyncSeq.current;
      fetchJSON('/pcr-character/status').then(function (status) {
        if (seq !== bindSyncSeq.current) return;
        var list = status && Array.isArray(status.characters) ? status.characters : [];
        var ids = [];
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          var cid = typeof item === 'string' ? item : item && item.id;
          if (cid) ids.push(cid);
        }
        if (ids.indexOf(id) < 0 || status.character === id) return;
        return fetchJSON('/pcr-character/save', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ character: id })
        }).then(function (next) {
          if (seq !== bindSyncSeq.current) return;
          if (typeof window.CustomEvent !== 'function') return;
          try {
            window.dispatchEvent(new window.CustomEvent('pcr-character:character-changed', { detail: next }));
          } catch (e) {}
        });
      }).catch(function () {});
    }
    React.useEffect(function () {
      if (!bindCharacter || busy || err || !names) return;
      var id = talkCharacterId();
      if (id) syncBoundCharacter(id);
      // 取消绑定或切角色时让上一笔同步作废，避免旧请求把人格写回去。
      return function () { bindSyncSeq.current += 1; };
    }, [bindCharacter, busy, err, mode, unitId, stillId, names]);
    // 加载随机默认关闭；选一个会自动顶掉另一个。
    // 和绑定可以同时开：随机结果由 syncBoundCharacter 写回角色设定。
    var randomModeState = React.useState(readRandomMode);
    var randomMode = randomModeState[0];
    var applyRandomMode = randomModeState[1];
    function chooseRandomMode(next) {
      if (busy) return;
      var v = (next === 'form' || next === 'character') ? next : '';
      applyRandomMode(v);
      writeJSON(RANDOM_KEY, v);
    }
    // 记账按钮专用的独立菜单：和角色菜单同一套壳，只装记账内容。
    var ledgerState = React.useState(false);
    var ledgerOpen = ledgerState[0];
    var setLedgerOpen = ledgerState[1];
    // 记账菜单顶部切页：第一页统计，第二页预算/预警设置。
    var ledgerPageState = React.useState('stats');
    var ledgerPage = ledgerPageState[0];
    var setLedgerPage = ledgerPageState[1];
    // 统计页的时间范围：今日 / 近7天 / 近30天，点上面的卡片切换。
    var ledgerRangeState = React.useState('today');
    var ledgerRange = ledgerRangeState[0];
    var setLedgerRange = ledgerRangeState[1];
    // 统计页的分组方式：按会话（原来）或按模型。
    var ledgerGroupState = React.useState('session');
    var ledgerGroup = ledgerGroupState[0];
    var setLedgerGroup = ledgerGroupState[1];
    // 动作按钮专用的独立菜单：同样只装动作清单。
    var actionState = React.useState(false);
    var actionOpen = actionState[0];
    var setActionOpen = actionState[1];
    // 自定义悬浮提示：原生 title 的方框换不掉，改用游戏内提示框贴图。
    var tipState = React.useState(null);
    var tip = tipState[0];
    var setTip = tipState[1];
    // 收菜单 = 把三个独立菜单一起收起。
    function closeMenu() {
      setPickerOpen(false);
      setLedgerOpen(false);
      setActionOpen(false);
      pickerScrollRef.current = false;
    }

    var openState = React.useState({});      // 分组/特殊动作的展开状态（默认都收着）
    var openMap = openState[0];
    var setOpenMap = openState[1];
    function toggleOpen(key) {
      setOpenMap(function (m) {
        var next = {};
        for (var k in m) next[k] = m[k];
        // 分组默认收着：点一下展开，再点一下收起
        next[key] = !next[key];
        return next;
      });
    }
    var hoverState = React.useState('');
    var hover = hoverState[0];
    var setHover = hoverState[1];

    var balState = React.useState(null);
    var bal = balState[0];
    var setBal = balState[1];
    // 预警检查用：余额和设置的最新快照。
    var balRef = React.useRef(null);
    var settingsRef = React.useRef({});

    // 点击聊天和待机聊天：中字、主题色。
    var bubbleChatState = React.useState('');
    var bubbleChat = bubbleChatState[0];
    var setBubbleChat = bubbleChatState[1];
    var idleChatTimerRef = React.useRef(0);
    var idleChatGuardRef = React.useRef({});
    var idleChatOnState = React.useState(readIdleChatEnabled);
    var idleChatOn = idleChatOnState[0];
    var setIdleChatOn = idleChatOnState[1];
    var boardUserNameState = React.useState(readBoardUserName);
    var boardUserName = boardUserNameState[0];
    var setBoardUserName = boardUserNameState[1];
    var boardUserNameRef = React.useRef(boardUserName);
    boardUserNameRef.current = boardUserName;
    var bubbleBillState = React.useState(null);
    var bubbleBill = bubbleBillState[0];
    var setBubbleBill = bubbleBillState[1];
    var bubbleApprovalState = React.useState(null);
    var bubbleApproval = bubbleApprovalState[0];
    var setBubbleApproval = bubbleApprovalState[1];
    var approvalIdRef = React.useRef('');
    var questionSeenRef = React.useRef('');
    // 已经弹过一次的审批 id：3.5 秒收起后不再重复弹，直到这条审批结束。
    var approvalSeenRef = React.useRef('');
    var bubbleFailureState = React.useState(null);
    var bubbleFailure = bubbleFailureState[0];
    var setBubbleFailure = bubbleFailureState[1];
    var bubbleWarnState = React.useState(null);
    var bubbleWarn = bubbleWarnState[0];
    var setBubbleWarn = bubbleWarnState[1];
    var warnTimerRef = React.useRef(0);
    // 当前对话框类型：让延迟的饭量预警避开账单、授权和失败。
    var bubbleKindRef = React.useRef('');
    var talkLineRef = React.useRef(null);
    // 轮询气泡的 effect 是空依赖，不能直接闭包捕获 talkLine；从 ref 取当前角色分册。
    talkLineRef.current = talkLine;
    function currentTalkLine(scene) {
      return talkLineRef.current ? talkLineRef.current(scene) : '';
    }
    var talkDemoTimerRef = React.useRef(0);
    var talkDemoSeqRef = React.useRef(0);
    // 每个会话已经处理到的 turn/end seq，避免刷新页面时把旧失败再弹一遍。
    var failureSeqRef = React.useRef({});
    var bubbleAutoState = React.useState(false);
    var bubbleAuto = bubbleAutoState[0];
    var setBubbleAuto = bubbleAutoState[1];
    var bubbleEpochState = React.useState(0);
    var bubbleEpoch = bubbleEpochState[0];
    var setBubbleEpoch = bubbleEpochState[1];
    var bubbleTimerRef = React.useRef(0);
    // 对话框和余额卡共用一条触发顺序：后触发的拿更高层级。
    var layerSeqRef = React.useRef(0);
    var bubbleLayerRef = React.useRef(0);
    var balanceLayerRef = React.useRef(0);
    function raiseBubbleLayer() { bubbleLayerRef.current = ++layerSeqRef.current; }
    function raiseBalanceLayer() { balanceLayerRef.current = ++layerSeqRef.current; }
    var lastSeqRef = React.useRef(0);
    var lastPrimedRef = React.useRef(false);
    var completeState = React.useState(false);
    var completeOn = completeState[0];
    var setCompleteOn = completeState[1];
    var completeEpochState = React.useState(0);
    var completeEpoch = completeEpochState[0];
    var setCompleteEpoch = completeEpochState[1];
    var completeTimerRef = React.useRef(0);
    function showComplete() {
      if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
      setCompleteEpoch(function (n) { return n + 1; });
      setCompleteOn(true);
      completeTimerRef.current = setTimeout(function () {
        completeTimerRef.current = 0;
        setCompleteOn(false);
      }, COMPLETE_MS);
    }
    function stopBubbleTimer() {
      if (bubbleTimerRef.current) {
        clearTimeout(bubbleTimerRef.current);
        bubbleTimerRef.current = 0;
      }
    }
    function clearBubbleText() {
      stopBubbleTimer();
      bubbleKindRef.current = '';
      setBubbleAuto(false);
      setBubbleChat('');
      setBubbleBill(null);
      setBubbleApproval(null);
      setBubbleFailure(null);
      setBubbleWarn(null);
      approvalIdRef.current = '';
    }
    function armBubbleTimer(ms) {
      if (ms > 0) bubbleTimerRef.current = setTimeout(clearBubbleText, ms);
    }
    function showChatBubble(text, ms) {
      var line = text == null ? '' : String(text);
      if (!line) return;
      raiseBubbleLayer();
      stopBubbleTimer();
      bubbleKindRef.current = 'chat';
      setBubbleBill(null);
      setBubbleApproval(null);
      setBubbleFailure(null);
      setBubbleWarn(null);
      approvalIdRef.current = '';
      setBubbleAuto(true);
      setBubbleEpoch(function (n) { return n + 1; });
      setBubbleChat(line);
      armBubbleTimer(ms > 0 ? ms : TURN_BUBBLE_MS);
    }
    function showBubbleBill(data, ms) {
      raiseBubbleLayer();
      stopBubbleTimer();
      bubbleKindRef.current = 'bill';
      setBubbleChat('');
      setBubbleApproval(null);
      setBubbleFailure(null);
      setBubbleWarn(null);
      approvalIdRef.current = '';
      setBubbleAuto(ms > 0);
      setBubbleEpoch(function (n) { return n + 1; });
      var bill = data || { amount: 0, tokens: 0 };
      setBubbleBill({
        amount: bill.amount,
        tokens: bill.tokens,
        credits: Number(bill.credits) || 0,
        workbuddy: !!bill.workbuddy,
        title: bill.title,
        line: currentTalkLine('bill')
      });
      armBubbleTimer(ms);
      playReaction('joy', ms > 0 ? ms : TURN_BUBBLE_MS);
    }
    function showApprovalBubble(title, line, kind) {
      raiseBubbleLayer();
      stopBubbleTimer();
      var isQuestion = kind === 'question';
      bubbleKindRef.current = isQuestion ? 'question' : 'approval';
      setBubbleChat('');
      setBubbleBill(null);
      setBubbleFailure(null);
      setBubbleWarn(null);
      setBubbleAuto(true);
      setBubbleEpoch(function (n) { return n + 1; });
      setBubbleApproval({
        kind: isQuestion ? 'question' : 'approval',
        title: title || '当前会话',
        line: line === undefined ? currentTalkLine('approval') : String(line || '')
      });
      armBubbleTimer(TURN_BUBBLE_MS);
      playReaction('surprised', TURN_BUBBLE_MS);
      playTalkAction('approval');
    }
    // 咨询选项复用授权气泡：标题放 header，正文和「申请授权」共用同一组角色台词。
    function showQuestionBubble(q) {
      showApprovalBubble((q && q.header) || '咨询选项', currentTalkLine('approval'), 'question');
    }
    function hideApprovalBubble() {
      stopBubbleTimer();
      if (bubbleKindRef.current === 'approval' || bubbleKindRef.current === 'question') bubbleKindRef.current = '';
      setBubbleApproval(null);
      approvalIdRef.current = '';
      questionSeenRef.current = '';
    }
    function showFailureBubble(title) {
      raiseBubbleLayer();
      stopBubbleTimer();
      bubbleKindRef.current = 'failure';
      setBubbleChat('');
      setBubbleBill(null);
      setBubbleApproval(null);
      setBubbleWarn(null);
      setBubbleFailure({ title: title || '当前会话', line: currentTalkLine('failure') });
      setBubbleAuto(true);
      setBubbleEpoch(function (n) { return n + 1; });
      armBubbleTimer(TURN_BUBBLE_MS);
      playReaction('anger', TURN_BUBBLE_MS);
      playTalkAction('failure');
    }
    function showWarnBubble(kind, title, limit, wbLimit) {
      raiseBubbleLayer();
      stopBubbleTimer();
      bubbleKindRef.current = 'warn';
      setBubbleChat('');
      setBubbleBill(null);
      setBubbleApproval(null);
      setBubbleFailure(null);
      approvalIdRef.current = '';
      setBubbleAuto(true);
      setBubbleEpoch(function (n) { return n + 1; });
      setBubbleWarn({
        kind: kind || 'today',
        title: title || '当前会话',
        limit: limit == null ? null : Number(limit) || 0,
        wbLimit: wbLimit == null ? null : Number(wbLimit) || 0,
        line: currentTalkLine('warn')
      });
      armBubbleTimer(TURN_BUBBLE_MS);
      playReaction('sad', TURN_BUBBLE_MS);
      playTalkAction('warn');
    }
    // 设置页的「预览看板对话」：只借用真实气泡，不写入任何真实账单/审批状态。
    function stopTalkDemo() {
      talkDemoSeqRef.current += 1;
      if (talkDemoTimerRef.current) {
        clearTimeout(talkDemoTimerRef.current);
        talkDemoTimerRef.current = 0;
      }
    }
    function runTalkDemoStep(seq, index) {
      if (seq !== talkDemoSeqRef.current) return;
      var step = TALK_DEMO_STEPS[index];
      if (!step) { clearBubbleText(); return; }
      if (step.kind === 'bill') {
        showBubbleBill({ amount: TALK_DEMO_VALUE, tokens: TALK_DEMO_VALUE, title: TALK_DEMO_TITLE }, TURN_BUBBLE_MS);
      } else if (step.kind === 'complete') {
        showComplete();
        showBubbleBill({ amount: TALK_DEMO_VALUE, tokens: TALK_DEMO_VALUE, title: TALK_DEMO_TITLE }, TURN_BUBBLE_MS);
      } else if (step.kind === 'approval') {
        showApprovalBubble(TALK_DEMO_TITLE);
      } else if (step.kind === 'question') {
        showQuestionBubble({ header: TALK_DEMO_TITLE });
      } else if (step.kind === 'failure') {
        showFailureBubble(TALK_DEMO_TITLE);
      } else if (step.kind === 'warn') {
        if (step.warn === 'balance') showWarnBubble('balance', TALK_DEMO_TITLE, TALK_DEMO_VALUE);
        else if (step.warn === 'session') showWarnBubble('session', TALK_DEMO_TITLE, TALK_DEMO_VALUE);
        else showWarnBubble('today', TALK_DEMO_TITLE, TALK_DEMO_VALUE);
      } else {
        var demoLine = talkLine(step.kind);
        if (demoLine) showChatBubble(demoLine, TURN_BUBBLE_MS);
      }
      var stepMs = step.kind === 'complete' ? COMPLETE_MS : TALK_DEMO_MS;
      if (index + 1 < TALK_DEMO_STEPS.length) {
        talkDemoTimerRef.current = setTimeout(function () { runTalkDemoStep(seq, index + 1); }, stepMs);
      } else {
        talkDemoTimerRef.current = setTimeout(function () {
          if (seq === talkDemoSeqRef.current) clearBubbleText();
        }, stepMs);
      }
    }
    function startTalkDemo() {
      stopTalkDemo();
      var seq = talkDemoSeqRef.current;
      // 点完按钮通常还要把设置面板收起来、把视线挪回看板，先空出一秒。
      talkDemoTimerRef.current = setTimeout(function () {
        talkDemoTimerRef.current = 0;
        runTalkDemoStep(seq, 0);
      }, TALK_DEMO_START_MS);
    }
    function quotaShown(date, sessionId) {
      var v = readJSON(QUOTA_KEY);
      return !!(v && v.date === date && Array.isArray(v.ids) && v.ids.indexOf(sessionId) >= 0);
    }
    function markQuotaShown(date, sessionId) {
      var v = readJSON(QUOTA_KEY);
      if (!v || v.date !== date || !Array.isArray(v.ids)) v = { date: date, ids: [], wbIds: [] };
      if (v.ids.indexOf(sessionId) < 0) v.ids.push(sessionId);
      if (v.ids.length > 50) v.ids = v.ids.slice(v.ids.length - 50);
      writeJSON(QUOTA_KEY, v);
    }
    // 钱和积分各自记一次：早上 ¥ 过线弹过，下午积分过线还要能再弹。
    function wbQuotaShown(date, sessionId) {
      var v = readJSON(QUOTA_KEY);
      return !!(v && v.date === date && Array.isArray(v.wbIds) && v.wbIds.indexOf(sessionId) >= 0);
    }
    function markWbQuotaShown(date, sessionId) {
      var v = readJSON(QUOTA_KEY);
      if (!v || v.date !== date || !Array.isArray(v.wbIds)) v = { date: date, ids: (v && Array.isArray(v.ids)) ? v.ids : [], wbIds: [] };
      if (v.wbIds.indexOf(sessionId) < 0) v.wbIds.push(sessionId);
      if (v.wbIds.length > 50) v.wbIds = v.wbIds.slice(v.wbIds.length - 50);
      writeJSON(QUOTA_KEY, v);
    }
    function dailyWarnShown(date) {
      var v = readJSON(DAILY_WARN_KEY);
      return !!(v && v.date === date && v.low);
    }
    function wbDailyWarnShown(date) {
      var v = readJSON(DAILY_WARN_KEY);
      return !!(v && v.date === date && v.wbLow);
    }
    function markDailyWarn(date) {
      var v = readJSON(DAILY_WARN_KEY);
      writeJSON(DAILY_WARN_KEY, { date: date, low: true, wbLow: !!(v && v.date === date && v.wbLow) });
    }
    function markWbDailyWarn(date) {
      var v = readJSON(DAILY_WARN_KEY);
      writeJSON(DAILY_WARN_KEY, { date: date, low: !!(v && v.date === date && v.low), wbLow: true });
    }
    function balanceWarnShown(date) {
      var v = readJSON(BALANCE_WARN_KEY);
      return !!(v && v.date === date && v.low);
    }
    function wbBalanceWarnShown(date) {
      var v = readJSON(BALANCE_WARN_KEY);
      return !!(v && v.date === date && v.wbLow);
    }
    function markBalanceWarn(date) {
      var v = readJSON(BALANCE_WARN_KEY);
      writeJSON(BALANCE_WARN_KEY, { date: date, low: true, wbLow: !!(v && v.date === date && v.wbLow) });
    }
    function markWbBalanceWarn(date) {
      var v = readJSON(BALANCE_WARN_KEY);
      writeJSON(BALANCE_WARN_KEY, { date: date, low: !!(v && v.date === date && v.low), wbLow: true });
    }
    // 单会话饭量先记在本机；本机没有记录时再用后端返回值。
    function localSessionBudget() {
      var v = readJSON(SESSION_BUDGET_KEY);
      if (v == null || v === '') return null;
      var n = Number(v);
      return isFinite(n) && n >= 0 ? n : null;
    }
    function localWbSessionBudget() {
      var v = readJSON(WB_SESSION_BUDGET_KEY);
      if (v == null || v === '') return null;
      var n = Number(v);
      return isFinite(n) && n >= 0 ? n : null;
    }
    function shownSessionBudget(st) {
      var local = localSessionBudget();
      if (local != null) return local;
      return Number(st && st.sessionBudget) || 0;
    }
    function shownWbSessionBudget(st) {
      var local = localWbSessionBudget();
      if (local != null) return local;
      return Number(st && st.wbSessionBudget) || 0;
    }
    function ledgerSnapshot() {
      var st = settingsRef.current || {};
      return {
        budget: st.budget == null ? LEDGER_DEFAULTS.budget : (Number(st.budget) || 0),
        warn: st.warn == null ? LEDGER_DEFAULTS.warn : (Number(st.warn) || 0),
        sessionBudget: shownSessionBudget(st),
        wbBudget: st.wbBudget == null ? LEDGER_DEFAULTS.wbBudget : (Number(st.wbBudget) || 0),
        wbWarn: st.wbWarn == null ? LEDGER_DEFAULTS.wbWarn : (Number(st.wbWarn) || 0),
        wbSessionBudget: shownWbSessionBudget(st)
      };
    }
    // 设置页只看汇总、会话/模型分组和每日表，不带逐日事件，避免每 1.5 秒搬一大包数据。
    function ledgerUsageSnapshot() {
      var u = usageRef.current;
      if (!u || !u.ok) return null;
      function total(v) {
        v = v || {};
        return {
          amount: Number(v.amount) || 0,
          tokens: Number(v.tokens) || 0,
          officialTokens: Number(v.officialTokens) || 0,
          workbuddyTokens: Number(v.workbuddyTokens) || 0,
          workbuddyCredits: Number(v.workbuddyCredits) || 0,
          otherTokens: Number(v.otherTokens) || 0
        };
      }
      var out = {
        ok: true,
        hasSessions: !!u.sessions,
        hasModels: !!u.models,
        today: total(u.today),
        week: total(u.week),
        month: total(u.month),
        sessions: {},
        models: {},
        daily: (Array.isArray(u.daily) ? u.daily : (u.days || [])).map(function (d) {
          return {
            date: d.date,
            amount: Number(d.amount) || 0,
            tokens: Number(d.tokens) || 0,
            officialTokens: Number(d.officialTokens) || 0,
            workbuddyTokens: Number(d.workbuddyTokens) || 0,
            workbuddyCredits: Number(d.workbuddyCredits) || 0,
            otherTokens: Number(d.otherTokens) || 0
          };
        })
      };
      ['today', 'week', 'month'].forEach(function (id) {
        out.sessions[id] = sessionsForUsage(u, id);
        out.models[id] = modelsForUsage(u, id);
      });
      return out;
    }
    // 今日总饭量、单会话、白饭不足三种预警：账单收起后只弹最靠前的一条，
    // 其余的下一轮再补；每一条各自去重，避免同一轮刷屏。
    // 每一项都能同时管钱和积分：哪边过线说哪边，两边都过线才并排写。
    // 三项阈值都只有在大于 0 时才提醒；填 0 等于关掉那一项。
    function maybeWarnings(turn) {
      if (!turn || !turn.sessionId) return;
      var date = turn.today && turn.today.date;
      if (!date) return;
      var settings = settingsRef.current || {};
      var sessionId = turn.sessionId;
      var wb = wbCreditsRef.current;
      // 没装 WorkBuddy 时 wb 一直是 null：积分那一半整条不参与，阈值也不看。
      var wbOn = !!wb;
      var dailyLimit = Number(settings.budget);
      var sessionLimit = localSessionBudget();
      if (sessionLimit == null) {
        sessionLimit = Number(turn.sessionBudget);
        if (!isFinite(sessionLimit)) sessionLimit = Number(settings.sessionBudget);
      }
      var wbDailyLimit = wbOn ? (settings.wbBudget == null ? LEDGER_DEFAULTS.wbBudget : Number(settings.wbBudget)) : 0;
      var wbWarnLimit = wbOn ? (settings.wbWarn == null ? LEDGER_DEFAULTS.wbWarn : Number(settings.wbWarn)) : 0;
      var wbSessionLimit = wbOn ? localWbSessionBudget() : null;
      if (wbOn && wbSessionLimit == null) {
        wbSessionLimit = turn.sessionWbBudget != null ? Number(turn.sessionWbBudget) : Number(settings.wbSessionBudget);
        if (!isFinite(wbSessionLimit)) wbSessionLimit = 0;
      }
      if (!isFinite(wbDailyLimit)) wbDailyLimit = LEDGER_DEFAULTS.wbBudget;
      if (!isFinite(wbWarnLimit)) wbWarnLimit = LEDGER_DEFAULTS.wbWarn;
      var spentToday = Number(turn.today && turn.today.amount);
      var spentSession = Number(turn.sessionToday);
      var b = balRef.current;
      var balance = (b && b.ok && b.balance != null) ? Number(b.balance) : NaN;
      var warnLimit = Number(settings.warn);
      // 积分侧：余额读不到时 total 是 null，别当成 0 报「白饭不足」。
      var wbTotal = (wb && wb.total != null) ? Number(wb.total) : NaN;
      var wbSpentToday = (usageRef.current && usageRef.current.today) ? Number(usageRef.current.today.workbuddyCredits) || 0 : 0;
      var wbSpentSession = Number(turn.sessionTodayCredits);
      // 同一格的两边各自判定：哪边过线写哪边，两边都过线才并排写。
      function pickOf(kind, title, moneyOver, moneyLimit, creditsOver, creditsLimit) {
        if (!moneyOver && !creditsOver) return null;
        return {
          kind: kind,
          title: title,
          limit: moneyOver ? moneyLimit : null,
          wbLimit: creditsOver ? creditsLimit : null
        };
      }
      var pick =
        pickOf('balance', '',
          warnLimit > 0 && isFinite(balance) && balance < warnLimit && !balanceWarnShown(date), warnLimit,
          wbWarnLimit > 0 && isFinite(wbTotal) && wbTotal < wbWarnLimit && !wbBalanceWarnShown(date), wbWarnLimit) ||
        pickOf('session', turn.title || sessionId || '当前会话',
          sessionLimit > 0 && isFinite(spentSession) && spentSession > sessionLimit && !quotaShown(date, sessionId), sessionLimit,
          wbSessionLimit > 0 && isFinite(wbSpentSession) && wbSpentSession > wbSessionLimit && !wbQuotaShown(date, sessionId), wbSessionLimit) ||
        pickOf('today', '',
          dailyLimit > 0 && isFinite(spentToday) && spentToday > dailyLimit && !dailyWarnShown(date), dailyLimit,
          wbDailyLimit > 0 && isFinite(wbSpentToday) && wbSpentToday > wbDailyLimit && !wbDailyWarnShown(date), wbDailyLimit);
      if (!pick) return;
      if (warnTimerRef.current) { clearTimeout(warnTimerRef.current); warnTimerRef.current = 0; }
      warnTimerRef.current = setTimeout(function () {
        warnTimerRef.current = 0;
        if (bubbleKindRef.current) return;
        // 弹过的两边都记下；没弹的那边不记，下次过线还能再弹。
        var hasMoney = pick.limit != null;
        var hasWb = pick.wbLimit != null;
        if (pick.kind === 'balance') {
          if (hasMoney) markBalanceWarn(date);
          if (hasWb) markWbBalanceWarn(date);
        } else if (pick.kind === 'session') {
          if (hasMoney) markQuotaShown(date, sessionId);
          if (hasWb) markWbQuotaShown(date, sessionId);
        } else {
          if (hasMoney) markDailyWarn(date);
          if (hasWb) markWbDailyWarn(date);
        }
        showWarnBubble(pick.kind, pick.title, pick.limit, pick.wbLimit);
      }, TURN_BUBBLE_MS + 250);
    }
    // 宿主客户端的审批插件会把挂起请求 publish 到 uiSession.sessionStatus。
    // 直接读它：不额外发 HTTP，也不依赖宿主半有没有重启。
    function boardService(name) {
      if (name === 'uiSession' && boardUiSession) return boardUiSession;
      if (name === 'sessions' && boardSessions) return boardSessions;
      var ctx = boardCtx;
      if (!ctx) return null;
      try {
        if (ctx[name]) return ctx[name];
      } catch (e) {}
      try {
        if (typeof ctx.get === 'function') return ctx.get(name);
      } catch (e) {}
      return null;
    }
    function uiApprovalSource() {
      var ui = boardService('uiSession');
      if (!ui || !ui.sessionStatus || typeof ui.sessionStatus.getSnapshot !== 'function') return null;
      return ui;
    }
    function sessionTitleOf(sessionId) {
      var sessions = boardService('sessions');
      var title = '';
      try {
        var list = sessions && sessions.list && sessions.list.getSnapshot();
        var row = list && list.byId && list.byId[sessionId];
        if (row) title = row.title || row.name || row.label || '';
      } catch (e) {}
      if (!title) {
        try {
          if (sessions && typeof sessions.get === 'function') {
            var s = sessions.get(sessionId);
            if (s) title = s.title || s.name || s.label || '';
          }
        } catch (e) {}
      }
      return title;
    }
    function readUiApproval() {
      var ui = uiApprovalSource();
      if (!ui) return null;
      var snapshot = null;
      try { snapshot = ui.sessionStatus.getSnapshot(); } catch (e) { return null; }
      if (!snapshot || typeof snapshot.forEach !== 'function') return null;
      var best = null;
      snapshot.forEach(function (status, sessionId) {
        var pending = status && status.pendingInteraction;
        if (!pending || pending.kind !== 'approval') return;
        var title = sessionTitleOf(sessionId);
        var row = null;
        try {
          var sessions = boardService('sessions');
          var list = sessions && sessions.list && sessions.list.getSnapshot();
          row = list && list.byId && list.byId[sessionId];
        } catch (e) {}
        var score = ((row && row.retainedBy && row.retainedBy.mainView) ? 2 : 0) + (status.running ? 1 : 0);
        if (best && score <= best.score) return;
        best = {
          id: String(pending.key || pending.callId || pending.toolName || sessionId || 'pending'),
          title: title || sessionId || '当前会话',
          score: score
        };
      });
      return best;
    }
    // 对话以失败收尾：turn/end 的 reason 带 error / interrupted；
    // 用户自己点停止的 aborted 不弹，只有退出登录导致的 aborted 才算。
    function turnFailureOf(reason) {
      if (!reason || typeof reason !== 'object') return false;
      if (reason.kind === 'error' || reason.kind === 'interrupted') return true;
      return !!(reason.kind === 'aborted' && reason.reason &&
        reason.reason.kind === 'hook' && reason.reason.reason === 'deepseek-account/signed-out');
    }
    // 读主视图里已经 retain 的会话事件窗，找最后一次 turn/end。
    // 每个会话只认第一次看到的新 seq，刷新页面不会把旧失败再弹一遍。
    function readTurnFailure() {
      var sessions = boardService('sessions');
      if (!sessions || typeof sessions.binding !== 'function') return null;
      var list = null;
      try { list = sessions.list && sessions.list.getSnapshot(); } catch (e) { return null; }
      var byId = list && list.byId;
      if (!byId) return null;
      var best = null;
      for (var id in byId) {
        if (!Object.prototype.hasOwnProperty.call(byId, id)) continue;
        var row = byId[id];
        if (isSubagentRow(row)) continue;
        var binding = null;
        try { binding = sessions.binding(id); } catch (e) { binding = null; }
        if (!binding || !binding.eventSource || typeof binding.eventSource.getSnapshot !== 'function') continue;
        var entries = null;
        try { entries = binding.eventSource.getSnapshot().entries; } catch (e) { entries = null; }
        if (!entries || !entries.length) continue;
        var end = null;
        for (var i = entries.length - 1; i >= 0; i--) {
          var entry = entries[i];
          var ev = entry && entry.type === 'event' ? entry.event : null;
          if (ev && ev.type === 'turn/end') { end = ev; break; }
        }
        if (!end) continue;
        var seq = Number(end.seq) || 0;
        var seen = failureSeqRef.current[id];
        var failed = turnFailureOf(end.data && end.data.reason);
        if (seen === undefined) {
          failureSeqRef.current[id] = seq;
          if (!failed) continue;
          // 刚打开看板时，最近十秒内结束的失败也补一次。
          if (Date.now() - (Number(end.time) || 0) > 10000) continue;
        } else {
          if (seq <= seen) continue;
          failureSeqRef.current[id] = seq;
          if (!failed) continue;
        }
        var score = ((row && row.retainedBy && row.retainedBy.mainView) ? 2 : 0) + ((row && row.running) ? 1 : 0);
        if (best && score <= best.score) continue;
        best = { id: id + ':' + seq, title: sessionTitleOf(id) || id || '当前会话', score: score };
      }
      return best;
    }
    // 子智能体的完成事件不该顶掉主对话的账单；宿主半旧代码也靠这里兜底。
    function isSubagentRow(row) {
      if (!row || typeof row !== 'object') return false;
      if (row.origin === 'subagent') return true;
      if (row.parentSession || row.parentSessionId) return true;
      var summary = row.summary;
      var meta = row.meta;
      return !!(summary && (summary.origin === 'subagent' || summary.parentSession || summary.parentSessionId)) ||
        !!(meta && (meta.origin === 'subagent' || meta.parentSession || meta.parentSessionId));
    }
    function isSubagentSessionId(id) {
      if (!id) return false;
      var sessions = boardService('sessions');
      if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return false;
      var list = null;
      try { list = sessions.list.getSnapshot(); } catch (e) { return false; }
      var row = list && list.byId && list.byId[id];
      return isSubagentRow(row);
    }
    // 组件卸载时清掉对话框计时器，避免定时器在后台继续跑。
    React.useEffect(function () {
      return function () {
        if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
        if (warnTimerRef.current) clearTimeout(warnTimerRef.current);
        if (ledgerSaveTimerRef.current) clearTimeout(ledgerSaveTimerRef.current);
        if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
      };
    }, []);

    var lastState = React.useState(null);
    var last = lastState[0];
    var setLast = lastState[1];
    var tickState = React.useState(Date.now());
    var setTick = tickState[1];
    var usageState = React.useState(null);
    var usage = usageState[0];
    var setUsage = usageState[1];
    // 设置页通过 getState 读记账统计；effect 闭包里拿不到最新的 usage，用 ref 传。
    var usageRef = React.useRef(null);
    React.useEffect(function () {
      usageRef.current = usage;
    }, [usage]);
    var wbCreditsState = React.useState(null);
    var wbCredits = wbCreditsState[0];
    var setWbCredits = wbCreditsState[1];
    var wbCreditsRef = React.useRef(null);
    React.useEffect(function () {
      wbCreditsRef.current = wbCredits;
    }, [wbCredits]);
    // WorkBuddy 的余额/计价数据：挂载时强制拉一次，读不到就每分钟重试。
    // 探测到插件没装（路由 404）就立刻停手，别在没有 WB 的机器上空转。
    // 之前只拉一次且吃 5 分钟节流——插件路由晚于看板挂载时，第一次会失败，
    // 设置页的 wbBudget/wbWarn 就一直是隐藏的。拿到后随 wbCredits 状态一起派发。
    // 两个路由任一个不是 404，就说明插件在。新版只有 /usage、旧版只有
    // account-credits，只探其中一个会把另一半误判成「没装」。
    function wbRouteAbsent(url) {
      if (typeof fetch !== 'function') return Promise.resolve(true);
      return fetch(url, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store'
      }).then(function (res) {
        // 只有 404 才算没这个路由；5xx/网络抖动是暂时读不到，继续重试。
        return !!res && res.status === 404;
      }, function () { return false; });
    }
    function wbPluginPresent() {
      return wbRouteAbsent(WB_USAGE_ENDPOINT + '?region=cn&detail=fast').then(function (usageGone) {
        if (!usageGone) return true;
        return wbRouteAbsent(WB_CREDITS_ENDPOINT + '?region=cn').then(function (creditsGone) {
          return !creditsGone;
        });
      });
    }
    React.useEffect(function () {
      if (typeof window === 'undefined') return undefined;
      if (wbCredits !== null) return undefined;
      var stop = false;
      var timer = 0;
      function giveUp() {
        if (timer) { clearInterval(timer); timer = 0; }
      }
      function attempt() {
        loadWorkBuddyCredits(true).then(function (wb) {
          if (stop) return;
          if (wb != null) {
            giveUp();
            setWbCredits(wb);
            return;
          }
          wbPluginPresent().then(function (present) {
            if (stop || present) return;
            giveUp();
          });
        }).catch(function () {});
      }
      attempt();
      timer = setInterval(attempt, 60000);
      return function () {
        stop = true;
        giveUp();
      };
    }, [wbCredits]);

    var ledgerSaveState = React.useState({ saving: false, note: '' });
    var ledgerSave = ledgerSaveState[0];
    var setLedgerSave = ledgerSaveState[1];
    var ledgerSaveTimerRef = React.useRef(null);

    // 五项饭量（官方 API 三项 + WorkBuddy 两项）：失焦或回车才提交，别每敲一个数字就发一次保存请求。
    function saveLedgerNumber(name, input) {
      var cur = (usage && usage.settings) ? usage.settings : {};
      var raw = input ? String(input.value || '').trim() : '';
      var n = Number(raw);
      if (!raw || !isFinite(n) || n < 0) {
        var restore = name === 'sessionBudget' ? shownSessionBudget(cur)
          : name === 'wbSessionBudget' ? shownWbSessionBudget(cur)
          : (cur[name] == null ? 0 : cur[name]);
        if (input) input.value = String(restore);
        setLedgerSave({ saving: false, note: '请输入不小于 0 的数字' });
        return;
      }
      if (ledgerSaveTimerRef.current) { clearTimeout(ledgerSaveTimerRef.current); ledgerSaveTimerRef.current = 0; }
      var patch = {};
      patch[name] = n;
      // 旧宿主不认识 sessionBudget，先写本机，重启后也不会丢。
      if (name === 'sessionBudget') writeJSON(SESSION_BUDGET_KEY, n);
      if (name === 'wbSessionBudget') writeJSON(WB_SESSION_BUDGET_KEY, n);
      setLedgerSave({ saving: true, note: '' });
      // 用 text/plain 的 POST：跨端口时不会触发 CORS 预检，旧宿主也能直接保存。
      fetchJSON(ENDPOINTS.settings, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(patch)
      }).then(function (r) {
        if (!r || !r.ok) throw new Error('save failed');
        var next = (r.settings && typeof r.settings === 'object') ? r.settings : Object.assign({}, cur, patch);
        settingsRef.current = Object.assign({}, settingsRef.current, next);
        setUsage(function (prev) { return prev ? Object.assign({}, prev, { settings: next }) : prev; });
        if (input && input.isConnected) {
          input.value = String(name === 'sessionBudget' ? shownSessionBudget(next)
            : name === 'wbSessionBudget' ? shownWbSessionBudget(next)
            : (next[name] == null ? n : next[name]));
        }
        var backendHasBudget = !!(r.settings && Object.prototype.hasOwnProperty.call(r.settings, 'sessionBudget'));
        setLedgerSave({ saving: false, note: name === 'sessionBudget' && !backendHasBudget ? '已保存到本机，重启宿主后提醒' : '已保存' });
        ledgerSaveTimerRef.current = setTimeout(function () {
          ledgerSaveTimerRef.current = 0;
          setLedgerSave({ saving: false, note: '' });
        }, 1600);
      }).catch(function () {
        setLedgerSave({ saving: false, note: '保存失败，请再试一次' });
      });
    }

    // 设置面板也走同一条保存链路；成功后把设置快照交回去，页面不用再猜默认值。
    function saveLedgerSettings(patch) {
      var clean = {};
      ['budget', 'warn', 'sessionBudget', 'wbBudget', 'wbWarn', 'wbSessionBudget'].forEach(function (key) {
        if (patch && patch[key] != null) {
          var n = Number(patch[key]);
          if (isFinite(n) && n >= 0) clean[key] = n;
        }
      });
      if (!Object.keys(clean).length) return Promise.resolve(ledgerSnapshot());
      if (clean.sessionBudget != null) writeJSON(SESSION_BUDGET_KEY, clean.sessionBudget);
      if (clean.wbSessionBudget != null) writeJSON(WB_SESSION_BUDGET_KEY, clean.wbSessionBudget);
      return fetchJSON(ENDPOINTS.settings, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(clean)
      }).then(function (r) {
        if (!r || !r.ok) throw new Error('保存失败');
        var next = (r.settings && typeof r.settings === 'object') ? r.settings : Object.assign({}, settingsRef.current, clean);
        settingsRef.current = Object.assign({}, settingsRef.current, next);
        setUsage(function (prev) { return prev ? Object.assign({}, prev, { settings: next }) : prev; });
        return ledgerSnapshot();
      });
    }

    var searchState = React.useState('');
    var search = searchState[0];
    var setSearch = searchState[1];

    // 打开独立角色菜单后，把当前选中的那一行卷到清单中间。
    // 用清单自己的 scrollTop，不用 scrollIntoView，避免把整个宿主页面一起卷动。
    React.useEffect(function () {
      if (!pickerOpen || !pickerScrollRef.current) return;
      var list = pickerListRef.current;
      if (!list) return;
      var target = list.querySelector('[data-ameth-picker-selected="1"]');
      if (!target) return;
      var lr = list.getBoundingClientRect();
      var tr = target.getBoundingClientRect();
      var next = list.scrollTop + (tr.top - lr.top) - (lr.height - tr.height) / 2;
      list.scrollTop = Math.max(0, next);
      pickerScrollRef.current = false;
    }, [pickerOpen, mode, unitId, stillId, search, openMap]);

    // 菜单或按钮组收起时，提示框跟着一起消失，避免留在半空。
    React.useEffect(function () {
      if (tip && (!switchHover || pickerOpen || ledgerOpen || actionOpen)) setTip(null);
    }, [tip, switchHover, pickerOpen, ledgerOpen, actionOpen]);

    var dragRef = React.useRef(null);
    var classMapRef = React.useRef({});
    var classMap = classMapRef.current;
    var sceneApiRef = React.useRef(null);
    // 每次 boot 递增；旧的异步回调晚回来时不许再改位置、内容或 busy。
    var bootSeqRef = React.useRef(0);
    var spriteRef = React.useRef(null);
    // 看板是否在视口内；场景重建或从别的页面切回来时按这个恢复调度。
    var boardVisibleRef = React.useRef(true);
    var boardVisibleKnownRef = React.useRef(false);

    // ---------- 位置夹取 ----------
    // 立绘永远贴着窗口底边：y 由窗口高和人物底边决定，不看拖动量
    function stillBottomY() {
      var v = viewport();
      var c = contentRef.current;
      var bottom = c ? c.bottom : HEIGHT;
      return v.h - bottom;
    }

    function clampPos(next) {
      if (external) return { x: 0, y: 0 };
      var v = viewport();
      var c = contentRef.current;
      var left = c ? c.left : 0;
      var right = c ? c.right : WIDTH;
      var top = c ? c.top : 0;
      var bottom = c ? c.bottom : HEIGHT;
      // 立绘：只允许左右移动，纵向永远固定在窗口底边
      if (mode === 'still') {
        return { x: clampNum(next.x, 0, Math.max(0, v.w - WIDTH)), y: stillBottomY() };
      }
      // 小人：人物矩形（非透明区域）整个留在窗口内；5 倍宽的幕布可以出界
      var minX = -left;
      var maxX = v.w - right;
      var minY = -top;
      var maxY = v.h - bottom;
      if (minX > maxX) { minX = maxX = (minX + maxX) / 2; }
      if (minY > maxY) { minY = maxY = (minY + maxY) / 2; }
      return { x: clampNum(next.x, minX, maxX), y: clampNum(next.y, minY, maxY) };
    }

    // 把小人放到「人物底部中心 = (cx, by)」的位置：先按旧人物矩形算中心，
    // 再按新人物矩形（同尺寸假设 content 不变时成立）反推幕布左上角
    function chibiBottomRect(cx, by) {
      var c = contentRef.current;
      var left = c ? c.left : CHAR_W;
      var halfW = c ? (c.right - c.left) / 2 : CHAR_W / 2;
      return { x: cx - halfW - left, y: by - (c ? c.bottom : HEIGHT) };
    }

    function commitPos(next) {
      var p = clampPos(next);
      posRef.current = p;
      setPos(p);
      return p;
    }

    // 拖完、或每次场景重建稳定后，把「当前形态的位置」和「两形态共用的人物底边中点 x」一起记下。
    // 下次切换到另一形态、或重启时另一形态没有自己的存档，就按这个共享锚点摆回去。
    function rememberPos(m) {
      if (!m || external) return;
      var p = posRef.current;
      if (!p || !isFinite(p.x) || !isFinite(p.y)) return;
      writeJSON(POS_KEY, { x: p.x, y: p.y, mode: m });
      var a = captureAnchor();
      if (a && isFinite(a.x)) writeHomeX(a.x);
    }

    // ---------- 场景 ----------
    function applyContent(scene) {
      if (!scene || !scene.contentRect) return;
      // 幕布宽度按实测内容宽高比算：多人单位比单人宽得多，
      // 沿用固定比例会把幕布算窄，按钮只能被夹到人物身上
      if (mode === 'chibi' && scene.chibiAspect) {
        var aspC = scene.chibiAspect();
        if (aspC && Math.abs(aspC - chibiAspect) > 0.01) setChibiAspect(aspC);
      }
      var rect = scene.contentRect();
      if (rect && rect.width > 1 && rect.height > 1) {
        setContent({ left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, footBottom: rect.footBottom });
        // 立绘的画布本身就是人物包围框，直接用整块当点击区最稳：
        // 用像素路径时，runs 是在测量那一次的缓冲区里算出来的，画布尺寸一变就整体错位
        if (scene.hitShape) {
          setHitPath(scene.hitShape() || '');
        }
        var cvEl = canvasRef.current;
        if (cvEl) {
          var bw = cvEl.clientWidth || 0, bh = cvEl.clientHeight || 0;
          if (bw > 1 && bh > 1) setHitBox({ w: bw, h: bh });
        }
      }
    }

    var hitPathState = React.useState('');
    var hitPath = hitPathState[0];
    // 点击层的实际尺寸：必须跟「算点击路径时那块画布」同尺寸。
    // WIDTH/HEIGHT 是 React 状态算的，boot 里是直接改 canvas.style 的，
    // 首帧切换时两者不同步 —— 路径坐标会超出这层，clip 变空，谁都点不到
    var hitBoxState = React.useState(null);
    var hitBox = hitBoxState[0];
    var setHitBox = hitBoxState[1];
    var setHitPath = hitPathState[1];

    function boot(list0, dims, unitOverride, stillOverride) {
      var bootId = ++bootSeqRef.current;
      var staleBoot = function () { return bootSeqRef.current !== bootId; };
      var prevContent = contentRef.current;
      var prevPos = posRef.current;
      var bootTimer = 0;
      function endBoot() {
        if (bootTimer) { clearTimeout(bootTimer); bootTimer = 0; }
      }
      // 同步抛错（比如 WebGL 初始化失败）也必须把加载牌撤掉，否则整层会永久卡在 busy。
      function failBoot(e) {
        if (staleBoot()) return;
        endBoot();
        // 失败时把上一份人物矩形放回去：宁可位置旧一点，也不要让菜单/对话框掉到左下角。
        if (!contentRef.current && prevContent) {
          contentRef.current = prevContent;
          setContent(prevContent);
        }
        if (prevPos && isFinite(prevPos.x) && isFinite(prevPos.y)) {
          posRef.current = prevPos;
          setPos(prevPos);
        }
        setBusy(false);
        failHint('加载失败：' + (e && e.message ? e.message : e));
      }
      // dims/modeOverride 可选：换挡/切形态/换角色时立刻用新值启动，不等下一次渲染
      // （setMode/setScale/setUnitId 都要等重渲染，闭包里的 mode/CHAR_H/unitId 还是旧值）
      var d = dims || null;
      // 任何一项没给全时退回当前渲染值，绝不让 undefined 流进场景
      var B_CHAR_H = d && isFinite(d.charH) ? d.charH : CHAR_H;
      var B_W = d && isFinite(d.w) ? d.w : WIDTH;
      var B_H = d && isFinite(d.h) ? d.h : HEIGHT;
      var B_ANCHOR = d && isFinite(d.anchor) ? d.anchor : ANCHOR_Y;
      var B_ANCHOR_X = d && isFinite(d.anchorX) ? d.anchorX : ANCHOR_RATIO;
      var B_MODE = d && d.mode ? d.mode : mode;
      var B_STILL = d && d.still ? d.still : (stillOverride || stillId);
      var B_UNIT = (unitOverride && unitOverride.id) || unitId;
      var list1 = list0 || unitsState[0] || [];
      var canvas = canvasRef.current;
      if (!canvas) return;
      // 旧场景一律先清掉：同一个页面里可能残留着上一份挂了但没人销毁的场景
      try {
        var liveScenes = window.__amuScenes || (window.__amuScenes = []);
        for (var si = liveScenes.length - 1; si >= 0; si--) {
          var oldScene = liveScenes[si];
          var oldCv = null;
          try { oldCv = oldScene && oldScene.canvas ? oldScene.canvas() : null; } catch (eOldCv) {}
          if (oldCv && oldCv.isConnected) continue;
          try { if (oldScene && oldScene.dispose) oldScene.dispose(); } catch (eOldDispose) {}
          liveScenes.splice(si, 1);
        }
      } catch (eSweep) {}
      if (canvas.__amethScene && canvas.__amethScene.dispose) {
        try { canvas.__amethScene.dispose(); } catch (e) {}
      }
      canvas.__amethScene = null;
      sceneApiRef.current = null;
      sceneRef.current = null;
      // 旧场景要销毁了，表情的临时表演计时器也一并撤掉
      if (exprTimerRef.current) { clearTimeout(exprTimerRef.current); exprTimerRef.current = 0; }
      // 重启前先清场：旧画面、旧内容矩形、旧点击路径全部作废，
      // 否则新场景没建好前，屏幕上还挂着上一档的残影（大小/点按位置全错）
      setContent(null);
      contentRef.current = null;
      setHitPath('');
      setBusy(true);
      setErr(null);
      // 素材请求可能永远不返回；给整次 boot 一个上限，超时就恢复界面，别让人一直卡着。
      bootTimer = setTimeout(function () {
        if (staleBoot()) return;
        endBoot();
        if (!contentRef.current && prevContent) {
          contentRef.current = prevContent;
          setContent(prevContent);
        }
        if (prevPos && isFinite(prevPos.x) && isFinite(prevPos.y)) {
          posRef.current = prevPos;
          setPos(prevPos);
        }
        setBusy(false);
        failHint('加载超时，请再试一次');
      }, 15000);

      var scene;
      try {
        scene = amethScene({
          canvas: canvas,
          SP: SP,
          source: {
            // 类骨骼的路径表在清单到手时一次算好（boot 时 state 还没更新，不能读 unitsState）
            classes: function () { return classMap; },
            loadBin: fetchBytes,
            loadText: loadText,
            loadImage: loadImage,
            log: function (msg) { dbg('scene', { msg: String(msg) }); }
          }
        });
      } catch (eScene) {
        failBoot(eScene);
        return;
      }
      sceneApiRef.current = scene;
      sceneRef.current = scene;
      canvas.__amethScene = scene;
      (window.__amuScenes || (window.__amuScenes = [])).push(scene);
      if (scene.setActive && boardVisibleKnownRef.current) scene.setActive(boardVisibleRef.current);
      if (scene.setChipHook) scene.setChipHook(function (t) { dbg('chip', { msg: String(t) }); });
      // 诊断只在显式打开时挂到 window，平时连对象都不建，避免误触和额外引用。
      try {
        var perfOn = false;
        try {
          perfOn = /[?&]ameth-perf=1(?:&|$)/.test(window.location.search) || !!(boardStorage && boardStorage.getItem('ameth-board-perf') === '1');
        } catch (ePerfFlag) {}
        if (perfOn && scene.perfSnapshot) {
          window.__amethPerf = {
            snapshot: function () {
              var s = sceneApiRef.current;
              return s && s.perfSnapshot ? s.perfSnapshot() : null;
            },
            reset: function () {
              var s = sceneApiRef.current;
              if (s && s.perfReset) return s.perfReset();
              return null;
            },
            label: function (name) {
              var s = sceneApiRef.current;
              if (s && s.setPerfLabel) return s.setPerfLabel(name);
              return null;
            },
            help: function () {
              return '看板性能诊断：?ameth-perf=1 或 localStorage ameth-board-perf=1。snapshot()/reset()/label(name)；longTasks.items 是最近 20 条长任务。';
            }
          };
        }
      } catch (ePerf) {}

      var target = null;
      for (var i = 0; i < list1.length; i++) {
        if (list1[i].id === B_UNIT && list1[i].ok) { target = list1[i]; break; }
      }
      if (!target) {
        for (var j = 0; j < list1.length; j++) {
          if (list1[j].ok) { target = list1[j]; break; }
        }
      }
      if (!target) { failBoot(new Error('没有可用的小人素材')); return; }

      try {
      if (scene.setCharHeight) scene.setCharHeight(B_CHAR_H);
      if (scene.setCharAnchor) scene.setCharAnchor(B_ANCHOR);
      if (scene.setCharAnchorX) scene.setCharAnchorX(B_ANCHOR_X);
      if (scene.setStillPad) scene.setStillPad(d && isFinite(d.stillPad) ? d.stillPad : (padStill ? STILL_PAD_TOP : 0));
      scene.bootstrap(target).then(function () {
        if (staleBoot()) return null;
        scene.resize(B_W, B_H);
        if (scene.refitView) scene.refitView();
        var list = scene.animations() || [];
        var want = anim || '';
        var hit = list.some(function (a) { return a.name === want; });
        if (!hit) {
          // 没存过、或存的这个角色没有：退回 idle（单位专属骨架的 idle 是 <unit>_idle）
          for (var k = 0; k < list.length; k++) {
            if (/_idle$/.test(list[k].name)) { want = list[k].name; hit = true; break; }
          }
        }
        if (hit) scene.setAnimation(want);
        if (B_MODE === 'chibi') playTalkAction('load');
        applyContent(scene);
        // 整场重建后布局要两帧才稳：立刻量的点击区可能还是旧缓冲的形状，
        // 所以再排两帧重抓一次；「加载中」也撑到这一步才撤 —— 免得人还没站稳就被点
        var chibiFrames = 0;
        var chibiTick = function () {
          if (staleBoot()) return;
          chibiFrames++;
          applyContent(scene);
          if (B_MODE === 'chibi' && anchorRef.current) replayAnchor(anchorRef.current);
          if (chibiFrames < 3) { requestAnimationFrame(chibiTick); return; }
          // 立绘形态后面还要接着下立绘素材，这里绝不能撤「加载中」：
          // 一撤，下立绘的那几秒就没人挂着了（用户看到的就是「中间消失一段」）
          if (B_MODE === 'still') return;
          if (B_MODE === 'chibi' && homeXRef.current != null) {
            replayAnchor({ x: homeXRef.current, y: viewport().h }, 'chibi');
            homeXRef.current = null;
          }
          anchorRef.current = null;
          rememberPos('chibi');
          endBoot();
          setErr(null);
          setBusy(false);
        };
        requestAnimationFrame(chibiTick);
        // 换挡重启：按 tier 点击时存下的锚点（人物底部中心）重放位置，绝不用 clamp 现算
        if (B_MODE === 'chibi' && anchorRef.current) {
          // 锚点重放：内容测量头一两帧还不稳，所以再连排几帧补正
          replayAnchor(anchorRef.current);
          replayAnchorFrames(anchorRef.current, 4);
        } else if (B_MODE !== 'still') {
          // 立绘形态别在这里收手：立绘骨架还没建，位置要等 setStill 完成后再放回去
          commitPos(posRef.current);
          anchorRef.current = null;
        }
        if (B_MODE !== 'still') {
          scene.start();
          return null;
        }
        // 存的是立绘形态：小人骨架先建好当前这一帧，再直接换成立绘
        return scene.setStill(B_STILL).catch(function (e) {
          if (staleBoot() || B_STILL === DEFAULT_STILL) throw e;
          // 目标立绘下载失败：退回随包自带的默认立绘，绝不留一块空白画布。
          setStillId(DEFAULT_STILL);
          writeJSON(STILL_KEY, DEFAULT_STILL);
          // 立绘退回默认时，小人也要配到默认立绘的角色上，不然两边各说各话
          try {
            var fbUnitId = unitForStill(names, DEFAULT_STILL);
            if (fbUnitId && fbUnitId !== unitId) { setUnitId(fbUnitId); writeJSON(UNIT_KEY, fbUnitId); }
          } catch (eUnit) {}
          setWarmNote('');
          failHint('该立绘下载失败，已换成默认立绘');
          return scene.setStill(DEFAULT_STILL);
        }).then(function () {
          if (staleBoot()) return;
          if (scene.contentAspect) {
            var asp = scene.contentAspect();
            if (asp && asp > 0.3 && asp < 3) setStillAspect(asp);
          }
          // 素材命中缓存时 setStill 几十毫秒就回来，React 还没重渲染，
          // canvas.style 仍是小人的旧尺寸 —— 先把目标尺寸直接写上再取景，
          // 否则整条点击路径都按旧幕布坐标算，刷新后的第一次立绘就点不到
          var stW = B_W || WIDTH, stH = B_H || HEIGHT;
          canvas.style.width = stW + 'px';
          canvas.style.height = stH + 'px';
          scene.resize(stW, stH);
          if (scene.refitView) scene.refitView();
          applyContent(scene);
          // 有锚点就把底边中点放回原处；没有才退回 clamp
          if (anchorRef.current) replayAnchor(anchorRef.current);
          else commitPos(posRef.current);
          scene.start();
          // 立绘要连等三帧：缓冲从大人的幕布缩到立绘尺寸要几次布局才稳，
          // 每帧重抓内容矩形与点击区，全稳了才撤「加载中」
          var stillFrames = 0;
          var stillTick = function () {
            if (staleBoot()) return;
            stillFrames++;
            applyContent(scene);
            // 立绘的内容矩形也要几帧才稳，每帧把底边中点按新矩形重放一次
            if (anchorRef.current) replayAnchor(anchorRef.current);
            if (stillFrames < 3) { requestAnimationFrame(stillTick); return; }
            if (anchorRef.current) replayAnchor(anchorRef.current);
            if (homeXRef.current != null) {
              replayAnchor({ x: homeXRef.current, y: viewport().h }, 'still');
              homeXRef.current = null;
            }
            // 用目标形态的宽度和内容底边收一次，别让 boot 闭包里的旧 mode 影响 clamp
            posRef.current = {
              x: clampNum(posRef.current.x, 0, Math.max(0, viewport().w - B_W)),
              y: stillBottomY()
            };
            setPos(posRef.current);
            anchorRef.current = null;
            rememberPos('still');
            endBoot();
            setErr(null);
            setBusy(false);
          };
          requestAnimationFrame(stillTick);
        });
      }).catch(failBoot);
      } catch (eBoot) {
        failBoot(eBoot);
      }
    }

    // 首次：取清单 + 中文名，然后建场景
    var pendingList = null;
    React.useEffect(function () {
      var alive = true;
      assetJSON('manifest.json')
        .then(function (m) {
          if (!alive) return;
          var list = (m.units || []).filter(function (u) { return u.ok && !HIDDEN_UNIT_IDS[u.id]; });
          list.forEach(function (u) {
            var t = String(u.type);
            classMapRef.current[t] = 'common/' + (t.length < 2 ? '0' + t : t) + '_COMMON_BATTLE.cysp';
          });
          setUnits(list);
          pendingList = list;
          return assetJSON('names.json').catch(function () { return null; });
        })
        .then(function (n) {
          if (!alive) return;
          // names.json 里同时带小人（units/groups）和立绘（stills/stillGroups）两套中文名与分组，别只留小人那半
          if (n) {
            setNames({
              units: n.units || {},
              groups: n.groups || [],
              stills: n.stills || {},
              stillGroups: n.stillGroups || []
            });
          }
          // 只在首次加载抽一次；之后手动换角色/形态都按用户的选择走。
          var pick = randomLoadPick(n, pendingList, mode, unitId, stillId, randomMode);
          if (pick) {
            if (pick.unitId) { setUnitId(pick.unitId); writeJSON(UNIT_KEY, pick.unitId); }
            if (pick.stillId) { setStillId(pick.stillId); writeJSON(STILL_KEY, pick.stillId); }
            boot(pendingList, null, unitById(pendingList, pick.unitId), pick.stillId);
          } else {
            boot(pendingList);
          }
        })
        .catch(function (e) {
          if (!alive) return;
          setBusy(false);
          failHint('取清单失败：' + (e && e.message ? e.message : e));
        });
      return function () { alive = false; };
    }, []);

    // 切会话或关掉看板时宿主会把整个组件连 canvas 一起丢掉；
    // 这里不主动销毁的话，场景的 rAF 和 WebGL 上下文会一直活着，切得越多漏得越多
    React.useEffect(function () {
      return function () {
        var scene = sceneApiRef.current;
        if (scene && scene.dispose) { try { scene.dispose(); } catch (eDispose) {} }
        var cv = canvasRef.current;
        if (cv && cv.__amethScene === scene) cv.__amethScene = null;
        sceneApiRef.current = null;
        sceneRef.current = null;
        // 这一份组件已经卸载：把还在路上的 boot 作废，别再往旧画布上挂东西
        bootSeqRef.current += 1;
      };
    }, []);

    // 立绘清单（懒下载在宿主做，这里只拿 id + 日文名）
    React.useEffect(function () {
      assetJSON('still/stills.json')
        .then(function (list) { if (Array.isArray(list)) setStills(list); })
        .catch(function () {});
    }, []);

    // 尺寸变化：重排画布
    React.useEffect(function () {
      var scene = sceneApiRef.current;
      if (!scene) return;
      // 人物高度由界面给死，渲染器不再自己按包围盒猜比例
      if (scene.setCharHeight) scene.setCharHeight(CHAR_H);
      if (scene.setCharAnchor) scene.setCharAnchor(ANCHOR_Y);
      if (scene.setCharAnchorX) scene.setCharAnchorX(ANCHOR_RATIO);
      if (scene.setStillPad) scene.setStillPad(padStill ? STILL_PAD_TOP : 0);
      scene.resize(WIDTH, HEIGHT);
      if (scene.refitView) scene.refitView();
      // 画布尺寸一变，取景与点击区都要跟着重抓：这里不抓，hitPath 会停在旧缓冲的坐标上
      applyContent(scene);
      // 小人换档：保持「人物底部中心」不动。
      // 关键：applyContent 后 contentRef 是【新】人物的矩形；要用换挡前存下的
      // prevContent（旧矩形）算旧底部中心，再用新矩形反推新幕布位置。
      if (mode === 'chibi') {
        var pc = posRef.current.__prevContent; // 换挡前的旧人物矩形
        if (pc) {
          var cx = posRef.current.x + (pc.left + pc.right) / 2;
          var by = posRef.current.y + pc.bottom;
          var c1 = contentRef.current; // 新人物矩形
          var halfW = c1 ? (c1.right - c1.left) / 2 : CHAR_W / 2;
          var nx = cx - halfW - (c1 ? c1.left : CHAR_W);
          var ny = by - (c1 ? c1.bottom : HEIGHT);
          commitPos({ x: nx, y: ny });
        }
      }
      posRef.current.__prevContent = contentRef.current;
      dbg('resize', {
        art: content && content.height ? Math.round(content.height) : 0,
        target: HEIGHT, cssH: HEIGHT, scale: scale,
        cv: scene.canvas ? scene.canvas().height : 0
      });
      // mode / 立绘宽高比都会改变 WIDTH/HEIGHT：漏了它们，切形态后画布样式变了但缓冲区没跟着换，
      // 结果就是「人物被横向压扁」——同一个缓冲区被拉进另一个宽高比的盒子里
    }, [scale, mode, stillAspect, chibiAspect, external]);

    // 看板被设置页盖住、滚出视口或所在标签页隐藏时停掉 rAF；
    // 重新可见再恢复。没有 IntersectionObserver 的旧环境就按常驻处理。
    React.useEffect(function () {
      if (typeof IntersectionObserver !== 'function') return undefined;
      var el = spriteRef.current;
      if (!el) return undefined;
      var observer = new IntersectionObserver(function (entries) {
        if (!entries || !entries.length) return;
        var entry = entries[entries.length - 1];
        var visible = !!entry && entry.isIntersecting;
        boardVisibleRef.current = visible;
        boardVisibleKnownRef.current = true;
        var scene = sceneApiRef.current;
        if (scene && scene.setActive) scene.setActive(visible);
      }, { threshold: 0.01 });
      observer.observe(el);
      return function () {
        observer.disconnect();
      };
    }, []);

    // 窗口变化：小人保持相对窗口左下角的位置；出界才拉回
    React.useEffect(function () {
      function onWinResize() {
        var v = viewport();
        var p = posRef.current;
        if (mode === 'still') { commitPos(p); return; }
        var c = contentRef.current;
        var minX = c ? -c.left : -CHAR_W;
        var maxX = c ? v.w - c.right : v.w - CHAR_W * 2;
        var minY = c ? -c.top : -HEIGHT;
        var maxY = c ? v.h - c.bottom : 0;
        var inX = p.x >= minX && p.x <= maxX;
        var inY = p.y >= minY && p.y <= maxY;
        if (inX && inY) { commitPos(p); return; } // 还在窗口内：一动不动
        commitPos(p); // clampPos 本身就把出界部分推回最近的边
      }
      window.addEventListener('resize', onWinResize);
      return function () { window.removeEventListener('resize', onWinResize); };
    }, [mode, WIDTH, HEIGHT]);

    // 状态由 DSH 主动推：一条 SSE 长连接，审批/上一轮/失败/余额/账本都是推送。
    // 页面里不再有 500ms 轮询器；断线由 EventSource 自己重连，端口变了再探一次根地址。
    React.useEffect(function () {
      var stop = false;
      var source = null;
      var retryTimer = 0;
      var peakTimer = 0;
      var errorCount = 0;
      var lastFailureId = '';
      // 心跳看门狗：回环连接可能是「半死」的（对端进程被挂起/端口换了以后
      // EventSource 既不报 error 也不再送数据），光靠 onerror 自愈不了。
      var lastBeat = Date.now();
      var watchTimer = 0;

      function applySettings(s) {
        if (stop || !s || !s.ok || !s.settings) return;
        settingsRef.current = Object.assign({}, settingsRef.current, s.settings);
      }

      function applyApproval(a) {
        if (stop || !a || !a.pending) {
          if (approvalSeenRef.current || approvalIdRef.current) {
            approvalSeenRef.current = '';
            hideApprovalBubble();
          }
          return;
        }
        var id = String(a.id || a.sessionId || 'pending');
        if (approvalSeenRef.current === id) return;
        approvalSeenRef.current = id;
        approvalIdRef.current = id;
        showApprovalBubble(a.title || a.sessionId || '当前会话');
      }

      function applyQuestion(q) {
        if (stop || !q || !q.pending) {
          if (questionSeenRef.current) {
            questionSeenRef.current = '';
            if (bubbleKindRef.current === 'question') hideApprovalBubble();
          }
          return;
        }
        var id = String(q.callId || q.sessionId || 'question');
        if (questionSeenRef.current === id) return;
        questionSeenRef.current = id;
        showQuestionBubble(q);
      }

      function applyLast(l) {
        if (stop || !l || !l.ok) return;
        var seq = Number(l.seq) || 0;
        if (!lastPrimedRef.current) {
          lastPrimedRef.current = true;
          lastSeqRef.current = seq;
          if (l.turn != null && !isSubagentSessionId(l.sessionId)) setLast(l);
          return;
        }
        if (seq <= lastSeqRef.current) return;
        lastSeqRef.current = seq;
        if (isSubagentSessionId(l.sessionId)) return;
        setLast(l);
        playTalkAction('bill');
        showComplete();
        if (l.turn != null && (Number(l.amount) > 0 || Number(l.tokens) > 0)) {
          showBubbleBill({
            amount: l.amount,
            tokens: l.tokens,
            credits: l.credits,
            workbuddy: l.workbuddy,
            title: l.title || l.sessionId || '当前会话'
          }, TURN_BUBBLE_MS);
          maybeWarnings(l);
        }
      }

      function applyFailure(f) {
        if (stop || !f) return;
        var id = String(f.id || f.ts || 'failure');
        if (id === lastFailureId) return;
        lastFailureId = id;
        showFailureBubble(f.title || '当前会话');
      }

      // 峰谷切换：只挂一个到点触发的一次性定时器，不再每 500ms 看表。
      function offerPeak(nextChangeAt, tries) {
        if (stop) return;
        if (balancePeakShownRef.current === nextChangeAt) return;
        if (!balanceBlockedRef.current && showBalanceBrieflyRef.current && showBalanceBrieflyRef.current()) {
          balancePeakShownRef.current = nextChangeAt;
          return;
        }
        if (tries < 5) peakTimer = setTimeout(function () { offerPeak(nextChangeAt, tries + 1); }, 2000);
      }

      function schedulePeak(b) {
        if (peakTimer) { clearTimeout(peakTimer); peakTimer = 0; }
        if (stop || !b || !b.ok || !b.nextChangeAt) return;
        var changeAt = Number(b.nextChangeAt) * 1000;
        if (!isFinite(changeAt)) return;
        var delay = changeAt + 250 - Date.now();
        if (delay <= 0 || delay > 86400000) return;
        peakTimer = setTimeout(function () {
          peakTimer = 0;
          fetchJSON(ENDPOINTS.balance)
            .then(function (nb) { if (!stop) { balRef.current = nb; setBal(nb); schedulePeak(nb); } })
            .catch(function () {});
          offerPeak(b.nextChangeAt, 0);
        }, delay);
      }

      function applyBalance(b) {
        if (stop || !b) return;
        balRef.current = b;
        setBal(b);
        schedulePeak(b);
      }

      function applySnapshot(m) {
        if (stop || !m) return;
        if (m.settings) applySettings(m.settings);
        if (m.usage) setUsage(m.usage);
        if (m.approval) applyApproval(m.approval);
        if (m.question) applyQuestion(m.question);
        if (m.balance) applyBalance(m.balance);
        if (m.lastTurn) applyLast(m.lastTurn);
        loadWorkBuddyCredits()
          .then(function (wb) { if (!stop && wb !== undefined) setWbCredits(wb); })
          .catch(function () {});
      }

      function onTurn(m) {
        if (stop || !m) return;
        try { console.log('[pcr-character] sse turn ' + (isExternalStorage ? 'external' : 'board') + ' seq=' + (m.lastTurn && m.lastTurn.seq)); } catch (e) {}
        if (m.usage) setUsage(m.usage);
        if (m.lastTurn) applyLast(m.lastTurn);
        if (m.failure) applyFailure(m.failure);
      }

      function closeSource() {
        if (!source) return;
        try { source.close(); } catch (e) {}
        source = null;
      }

      function connect() {
        if (stop) return;
        resolveApiBase().then(function (base) {
          if (stop) return;
          closeSource();
          var es = new EventSource(base + ENDPOINTS.events);
          source = es;
          try { console.log('[pcr-character] sse connect ' + (isExternalStorage ? 'external' : 'board') + ' ' + base); } catch (e) {}
          es.onopen = function () { try { console.log('[pcr-character] sse open ' + (isExternalStorage ? 'external' : 'board')); } catch (e) {} };
          function on(event, fn) {
            es.addEventListener(event, function (e) {
              errorCount = 0;
              lastBeat = Date.now();
              var data = null;
              try { data = JSON.parse(e.data); } catch (err) { return; }
              fn(data);
            });
          }
          on('snapshot', applySnapshot);
          on('turn', onTurn);
          on('approval', applyApproval);
          on('question', applyQuestion);
          on('balance', applyBalance);
          on('settings', applySettings);
          on('failure', applyFailure);
          // 「预览看板对话」由主机推事件过来，外部页不用再轮询 status。
          on('preview', function () {
            if (!isExternalStorage) return;
            try { window.dispatchEvent(new CustomEvent('pcr-board:talk-demo')); } catch (e) {}
          });
          // 心跳：只用来喂看门狗，内容没有意义。
          on('ping', function () {});
          es.onerror = function () {
            if (stop) return;
            errorCount += 1;
            try { console.log('[pcr-character] sse error ' + (isExternalStorage ? 'external' : 'board') + ' readyState=' + (es && es.readyState) + ' n=' + errorCount); } catch (e) {}
            // 连不上时 readyState 会停在 CONNECTING(0) 而不是 CLOSED(2)，两种都算：
            // 连续三次还不行，就主动关掉重探根地址（端口可能变了）。
            if (errorCount >= 3) {
              closeSource();
              console.log('[pcr-character] sse error x' + errorCount + ', retry from ' + (apiBase || 'auto'));
              if (!retryTimer) retryTimer = setTimeout(function () { retryTimer = 0; connect(); }, 3000);
            }
          };
        }).catch(function () {
          if (stop || retryTimer) return;
          retryTimer = setTimeout(function () { retryTimer = 0; connect(); }, 3000);
        });
      }

      function revive() {
        if (stop) return;
        if (Date.now() - lastBeat < 50000) return;
        closeSource();
        connect();
      }

      connect();
      watchTimer = setInterval(function () {
        if (stop) { clearInterval(watchTimer); watchTimer = 0; return; }
        // 服务端 25 秒一次心跳；50 秒没动静就当这条线死了。
        var idle = Date.now() - lastBeat;
        if (idle > 50000) {
          console.log('[pcr-character] sse silent ' + Math.round(idle / 1000) + 's, reconnect' );
          closeSource();
          connect();
        }
      }, 20000);
      function onVisibility() {
        if (!document.hidden) revive();
      }
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', onVisibility);
      }
      // 窗口重新拿到焦点、系统恢复联网时也补一次：DSH 主窗关掉再打开后，
      // 这条长连接可能已经半死不活，光靠心跳看门狗要等 50 秒。
      function onWake() { revive(); }
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('focus', onWake);
        window.addEventListener('pageshow', onWake);
        window.addEventListener('online', onWake);
      }
      return function () {
        stop = true;
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
        if (peakTimer) { clearTimeout(peakTimer); peakTimer = 0; }
        if (watchTimer) { clearInterval(watchTimer); watchTimer = 0; }
        if (typeof document !== 'undefined' && document.removeEventListener) {
          document.removeEventListener('visibilitychange', onVisibility);
        }
        if (typeof window !== 'undefined' && window.removeEventListener) {
          window.removeEventListener('focus', onWake);
          window.removeEventListener('pageshow', onWake);
          window.removeEventListener('online', onWake);
        }
        closeSource();
      };
    }, []);

    // 预警检查用：余额和设置的最新快照。
    React.useEffect(function () { balRef.current = bal; }, [bal]);
    React.useEffect(function () {
      if (usage && usage.settings) {
        settingsRef.current = Object.assign({}, settingsRef.current, usage.settings);
      }
    }, [usage]);

    // 闲聊：每 10–20 分钟固定冒一句，不因点击/拖拽等互动重置。
    // 用快照判断当前是否适合说话，避免定时器闭包拿到旧的 busy/菜单状态；
    // 到点时如果正在忙/有气泡，就隔 15 秒再试，不重新抽 10–20 分钟。
    React.useEffect(function () {
      idleChatGuardRef.current = {
        still: mode === 'still' && !!stillId,
        chibi: mode === 'chibi' && !!unitId,
        ready: !busy && !err && !pickerOpen && !ledgerOpen && !actionOpen
      };
    });
    React.useEffect(function () {
      var alive = true;
      function clearIdleChat() {
        if (idleChatTimerRef.current) {
          clearTimeout(idleChatTimerRef.current);
          idleChatTimerRef.current = 0;
        }
      }
      function nextIdleWait() {
        return STILL_IDLE_MIN_MS + Math.random() * (STILL_IDLE_MAX_MS - STILL_IDLE_MIN_MS);
      }
      function scheduleIdleChat(wait) {
        clearIdleChat();
        if (!alive) return;
        idleChatTimerRef.current = setTimeout(function () {
          idleChatTimerRef.current = 0;
          var guard = idleChatGuardRef.current || {};
          if (!alive) return;
          if (!guard.still && !guard.chibi) {
            scheduleIdleChat(15000);
            return;
          }
          if (!guard.ready || bubbleKindRef.current) {
            scheduleIdleChat(15000);
            return;
          }
          var idleLine = currentTalkLine('idle');
          if (idleLine) {
            showChatBubble(idleLine, TURN_BUBBLE_MS);
            playIdleTalkAction();
          }
          scheduleIdleChat(nextIdleWait());
        }, wait);
      }
      // 计时只跟开关走：点人物、拖拽、换形态、开菜单都不重置，
      // 到点时再用 guard 判断当前有没有角色、能不能说话。
      if (idleChatOn) scheduleIdleChat(nextIdleWait());
      else clearIdleChat();
      return function () {
        alive = false;
        clearIdleChat();
      };
    }, [idleChatOn]);
    React.useEffect(function () {
      if (typeof window === 'undefined') return undefined;
      function onTalkDemo() { startTalkDemo(); }
      window.addEventListener('pcr-board:talk-demo', onTalkDemo);
      return function () {
        window.removeEventListener('pcr-board:talk-demo', onTalkDemo);
        stopTalkDemo();
      };
    }, [mode, stillId, unitId]);
    React.useEffect(function () {
      if (typeof window === 'undefined') return undefined;
      function onIdleChatSwitch(event) {
        var next = event && event.detail && typeof event.detail.enabled === 'boolean'
          ? event.detail.enabled
          : readIdleChatEnabled();
        setIdleChatOn(next);
      }
      window.addEventListener('pcr-board:idle-chat', onIdleChatSwitch);
      return function () { window.removeEventListener('pcr-board:idle-chat', onIdleChatSwitch); };
    }, []);
    React.useEffect(function () {
      if (typeof window === 'undefined') return undefined;
      function onBoardUserNameSwitch(event) {
        setBoardUserName(
          event && event.detail
            ? normalizeBoardUserName(event.detail)
            : readBoardUserName(),
        );
      }
      window.addEventListener('pcr-board:user-name', onBoardUserNameSwitch);
      return function () { window.removeEventListener('pcr-board:user-name', onBoardUserNameSwitch); };
    }, []);

    // 记账菜单打开时拉余额/用量
    React.useEffect(function () {
      if (!ledgerOpen) return;
      var stop = false;
      function tick() {
        if (stop) return;
        fetchJSON(ENDPOINTS.balance).then(function (b) { if (!stop) setBal(b); }).catch(function () { if (!stop) setBal({ ok: false, error: '读取失败' }); });
        fetchJSON(ENDPOINTS.usage).then(function (u) { if (!stop) setUsage(u); }).catch(function () {});
        loadWorkBuddyCredits()
          .then(function (wb) { if (!stop && wb !== undefined) setWbCredits(wb); })
          .catch(function () {});
      }
      tick();
      var timer = setInterval(tick, 60000);
      return function () { stop = true; clearInterval(timer); };
    }, [ledgerOpen]);

    // 记账菜单打开期间保持「难过」；关掉菜单再回「平常」。
    // 如果期间有对话框表情接手，关菜单时不要把它一起清掉。
    React.useEffect(function () {
      if (!ledgerOpen || mode !== 'still' || busy || err) return;
      if (bubbleKindRef.current) return;
      if (!playReaction('sad', 0)) return;
      return function () {
        var scene = sceneApiRef.current;
        if (!scene || !scene.expression) return;
        if (scene.expression() !== 'sad') return;
        if (bubbleKindRef.current) return;
        playExpression('normal', 0);
      };
    }, [ledgerOpen, mode, busy, err]);

    // 记账菜单打开时，小人随机演一个「联携·站立 / 落地」。
    React.useEffect(function () {
      if (!ledgerOpen || mode !== 'chibi' || busy || err) return;
      playTalkAction('ledger');
    }, [ledgerOpen, mode, busy, err]);

    // 任一菜单打开时余额卡立刻作废；这样菜单关掉后它不会又冒出来。
    React.useEffect(function () {
      if (!pickerOpen && !ledgerOpen && !actionOpen) return;
      dismissBalanceCard();
    }, [pickerOpen, ledgerOpen, actionOpen]);

    // 峰谷切换的自动展示要等菜单/加载结束再补，不能因为当时被挡住就永远丢掉。
    React.useEffect(function () {
      balanceBlockedRef.current = busy || pickerOpen || ledgerOpen || actionOpen;
    }, [busy, pickerOpen, ledgerOpen, actionOpen]);

    // 余额卡出现的 2 秒里补一拍，别拿一分钟前的旧数。
    React.useEffect(function () {
      if (!balanceVisible) return;
      var stop = false;
      fetchJSON(ENDPOINTS.balance).then(function (b) { if (!stop) setBal(b); }).catch(function () {});
      fetchJSON(ENDPOINTS.usage).then(function (u) { if (!stop) setUsage(u); }).catch(function () {});
      return function () { stop = true; };
    }, [balanceVisible]);

    // 余额卡的倒计时只在卡片可见的两秒里需要秒针；平时不为了它每秒重渲染整块看板。
    React.useEffect(function () {
      if (!balanceVisible) return;
      setTick(Date.now());
      var timer = setInterval(function () { setTick(Date.now()); }, 1000);
      return function () { clearInterval(timer); };
    }, [balanceVisible]);

    // ---------- 拖拽 ----------
    function onPointerDown(e) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (external) {
        dragRef.current = { sx: e.screenX, sy: e.screenY, cx: e.clientX, cy: e.clientY, moved: false };
      } else {
        dragRef.current = {
          sx: e.clientX,
          sy: e.clientY,
          ox: e.clientX - posRef.current.x,
          oy: e.clientY - posRef.current.y,
          moved: false
        };
      }
      if (e.currentTarget.setPointerCapture) {
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err2) {}
      }
      if (e.preventDefault) e.preventDefault();
    }

    // 拖动中播放「气球飞行」：000000_balloon_flying_loop 是循环动作，松手后由落地动作接回
    function playDragLoop() {
      var sc = sceneApiRef.current;
      if (!sc || busy || mode === 'still') return;
      var list = sc.animations() || [];
      var fly = list.filter(function (a) { return /_balloon_flying_loop$/.test(a.name); })[0]
        || list.filter(function (a) { return /_balloon_flying_up$/.test(a.name); })[0]
        || list.filter(function (a) { return /_balloon_/.test(a.name); })[0];
      if (fly) sc.setAnimation(fly.name, { once: false });
    }

    function onPointerMove(e) {
      var d = dragRef.current;
      if (!d) return;
      if (external) {
        if (!d.moved) {
          if (Math.abs(e.clientX - d.cx) + Math.abs(e.clientY - d.cy) <= DRAG_THRESHOLD) return;
          d.moved = true;
          playDragLoop();
          // 主进程用全局光标坐标移动窗口；这里只负责越过阈值后发车。
          try { if (window.amethExternal && window.amethExternal.startDrag) window.amethExternal.startDrag(); } catch (err3) {}
        }
        return;
      }
      if (!d.moved) {
        if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) <= DRAG_THRESHOLD) return;
        d.moved = true;
        // 开始拖动：让小人拎着气球飞——公共附加里的 balloon_flying_loop 正好是循环的
        playDragLoop();
      }
      // 绝对位置：指针位置 − 按下时记录的偏移，不做累加
      // 立绘形态只吃横向，纵向交给 clampPos 固定在窗口底边
      commitPos({ x: e.clientX - d.ox, y: mode === 'still' ? posRef.current.y : e.clientY - d.oy });
    }

    function onPointerUp() {
      var d = dragRef.current;
      dragRef.current = null;
      if (!d) return;
      if (external) {
        try { if (window.amethExternal && window.amethExternal.endDrag) window.amethExternal.endDrag(); } catch (err4) {}
      } else {
        rememberPos(mode);
      }
      if (d.moved) {
        // 拖完松手：表演一次落地
        var sc = sceneApiRef.current;
        if (sc && !busy) {
          var ls = sc.animations() || [];
          var land = [unitId + '_landing', typeOf(unitId) + '_landing']
            .filter(function (n) { return ls.some(function (a) { return a.name === n; }); })[0]
            || (ls.filter(function (a) { return /_landing$/.test(a.name); })[0] || {}).name;
          // 先把循环底换成待机：不放这一下，落地播完会回到「气球飞行」继续飞
          var idleBack = (ls.filter(function (a) { return /_idle$/.test(a.name); })[0] || {}).name;
          if (idleBack) sc.setAnimation(idleBack, { once: false });
          if (land) sc.setAnimation(land, { once: true });
        }
      }
      if (!d.moved) {
        // 上一次加载失败时，点一下人物就是重试：先撤掉错误，再按当前形态重跑一次。
        // 没有这一下，err 挂着会把气泡和演出全压住，看着就是「点不动」。
        if (err) {
          if (errTimerRef.current) { clearTimeout(errTimerRef.current); errTimerRef.current = 0; }
          setErr(null);
          setPickerOpen(false);
          setLedgerOpen(false);
          setActionOpen(false);
          boot(unitsState[0]);
          return;
        }
        // 点一下：立绘播 2.5 秒害羞，小人播受伤；同时收起已经打开的独立菜单
        if (mode === 'still') {
          if (!busy) {
            playExpression('shy', SHY_EXPR_MS);
            // 授权气泡是重要提醒，点人物时不要把它顶掉。
            if (bubbleKindRef.current !== 'approval') {
              var stillClickLine = talkLine('click');
              if (stillClickLine) showChatBubble(stillClickLine, TURN_BUBBLE_MS);
            }
          }
        } else {
          var scene = sceneApiRef.current;
          if (scene && !busy) {
            // 点一下随机演一个：通用受伤、专属战斗结算、公共击掌；没有的就不参与抽选
            var list = scene.animations() || [];
            // 受伤动作可能挂在单位 id 上（单位专属骨架），也可能挂在职业号上（通用骨架）
            var cands = [unitId + '_damage', typeOf(unitId) + '_damage'];
            var dmg = cands.filter(function (n) { return list.some(function (a) { return a.name === n; }); })[0]
              || (list.filter(function (a) { return /_damage$/.test(a.name); })[0] || {}).name;
            var clickAnims = [];
            if (dmg) clickAnims.push(dmg);
            var result = list.filter(function (a) {
              return a.source === 'chara' && /(^|_)joyResult$/.test(a.name);
            })[0];
            if (result) clickAnims.push(result.name);
            var hightouch = list.filter(function (a) {
              return a.source === 'extra' && /(^|_)friend_hightouch$/.test(a.name);
            })[0];
            if (hightouch) clickAnims.push(hightouch.name);
            var dear = list.filter(function (a) {
              return a.source === 'extra' && /(^|_)dear_smile$/.test(a.name);
            })[0];
            if (dear) clickAnims.push(dear.name);
            if (clickAnims.length) {
              scene.setAnimation(clickAnims[Math.floor(Math.random() * clickAnims.length)], { once: true });
            }
          }
          // 和立绘一样：授权气泡是重要提醒，点人物时不要把它顶掉。
          if (!busy && bubbleKindRef.current !== 'approval') {
            var chibiClickLine = talkLine('click');
            if (chibiClickLine) showChatBubble(chibiClickLine, TURN_BUBBLE_MS);
          }
        }
        setPickerOpen(false);
        setLedgerOpen(false);
        setActionOpen(false);
      }
    }

    // 点到角色外（面板外、人物外）的任何地方：菜单自动收起。
    // 用捕获阶段监听，赶在页面其它处理器之前；命中人物或面板则放行。
    React.useEffect(function () {
      function onDocDown(e) {
        var t = e.target;
        if (t && t.closest) {
          if (t.closest('[data-ameth-hit]') || t.closest('[data-ameth-sub]')) return;
        }
        // 点在菜单外时先把正在编辑的预算/预警提交掉：菜单一收，输入框就卸载了，
        // 失焦事件来不及跑，刚敲进去的数字会丢。
        var active = document.activeElement;
        if (active && active.closest && active.closest('[data-ameth-ledger-settings]')) {
          try { active.blur(); } catch (err) {}
        }
        setPickerOpen(function (o) { return o ? false : o; });
        setLedgerOpen(function (o) { return o ? false : o; });
        setActionOpen(function (o) { return o ? false : o; });
      }
      window.addEventListener('pointerdown', onDocDown, true);
      return function () { window.removeEventListener('pointerdown', onDocDown, true); };
    }, []);

    // ---------- 动作 ----------
    // 单位所属的职业类型（动作名前缀 / 受伤动作都要用）
    function typeOf(id) {
      var hit = (units || []).filter(function (x) { return x.id === id; })[0];
      return hit ? String(hit.type) : '';
    }

    // 动作名一律去掉开头的数字前缀（44_ / 106901_ …），再查中文
    function animLabel(name) {
      var tail = String(name).replace(/^\d+_/, '');
      var map = {
        idle: '待机', standBy: '战斗待机', walk: '走路', run: '奔跑',
        attack: '攻击', attack_skipQuest: '攻击（快）',
        damage: '受伤', die: '倒地', landing: '落地',
        run_gamestart: '起跑', run_loading: '起跑（载入）',
        joy_short: '高兴', joy_long: '胜利',
        joyResult: '战斗结算',
        skill0: '技能一', skill1: '技能二', skill2: '技能三', skill3: '技能四', skillSp1: '特殊技一',
        // 同一技能的多段/变体：主名的圈号按顺序排下来
        skill0_1: '技能一②', skill0_2: '技能一③', skill0_3: '技能一④', skill0_4: '技能一⑤',
        skill1_1: '技能二②', skill1_2: '技能二③', skill1_3: '技能二④',
        skill2_1: '技能三②', skill2_2: '技能三③', skill2_3: '技能三④',
        skillSp1_1: '特殊技一②', skillSp2: '特殊技二', skillSp3: '特殊技三', skillSp3_1: '特殊技三②',
        skill_evolution: '技能进化', skill_evolution0: '技能进化①', skill_evolution2: '技能进化③',
        sleep_0: '睡觉①', sleep_1: '睡觉②', sleep_2: '睡觉③', room_jump: '房间跳',
        multi_standBy: '联携·站立', multi_idle_standBy: '联携·待机', multi_idle_noWeapon: '空手·待机',
        joy: '高兴', shy: '害羞', anger: '生气', sad: '难过', surprised: '惊讶', normal: '平常',
        dear: '亲爱', no_weapon: '空手', posing: '摆姿势', race: '赛跑', run_jump: '跑跳', smile: '微笑',
        attack_skip: '攻击（跳过）', skill: '技能', skill_sp1: '必杀', sp1: '必杀',
        win: '胜利', lose: '失败', talk: '说话', idle_noWeapon: '空手·待机',
        // 公共附加（000000_ 前缀剥掉后的整名）
        balloon_in: '气球·进场', balloon_out: '气球·离场',
        balloon_flying_up: '气球·升空', balloon_flying_loop: '气球·飞行', balloon_flying_down: '气球·降落',
        dear_idol: '亲爱·偶像', dear_jump: '亲爱·跳', dear_smile: '亲爱·微笑',
        eat_jun: '吃东西·纯', eat_normal: '吃东西',
        friend_hightouch: '击掌', mana_idle: '玛娜·待机', mana_jump: '玛娜·跳',
        stamina_karin_ojigi: '体力·鞠躬', smile: '微笑',
        noWeapon_idle: '空手·待机', noWeapon_joy_short: '空手·高兴',
        noWeapon_run: '空手·跑', noWeapon_run_super: '空手·冲刺',
        run_jump: '跑·跳', run_highJump: '跑·高跳', run_springJump: '跑·弹簧跳',
        unit_race_run_carpet: '赛跑·地毯', unit_race_eat_shaveice: '赛跑·吃刨冰',
        unit_race_surfing: '冲浪', unit_race_surfing_in: '冲浪·上板',
        unit_race_surfing_out: '冲浪·下板', unit_race_surfing_up: '冲浪·站起'
      };
      var hit2 = map[tail];
      if (hit2) return hit2;
      // 兜底也要中文：000000_/职业号前缀已在上面剥掉，剩下的按词表逐段翻译
      var seg = {
        idle: '待机', standBy: '待机', walk: '走路', run: '奔跑', jump: '跳', attack: '攻击',
        damage: '受伤', die: '倒地', landing: '落地', joy: '高兴', short: '短', long: '长',
        return: '收', multi: '联携', no: '空', weapon: '武器', skill: '技能', sp1: '必杀',
        gamestart: '起跑', loading: '载入', skipQuest: '跳过任务', dear: '亲爱', posing: '摆姿势',
        race: '赛跑', smile: '微笑', result: '结算',
        evolution: '进化', sleep: '睡觉', room: '房间', sp2: '特殊技二', sp3: '特殊技三'
      };
      var parts = tail.split('_').map(function (w) { return seg[w] || w; });
      return parts.join('·');
    }

    // 去掉 44_ / 106901_ / 000000_ 前缀，只留动作本体名。
    function animTail(name) { return String(name).replace(/^\d+_/, ''); }

    // 对话动作：小人只演一次，播完由 scene 回到默认待机。
    // 动作名可能带职业号/单位 id 前缀，统一按剥掉前缀的尾名找。
    var TALK_ANIMS = {
      bill: [['class', 'joy_long'], ['class', 'joy_short'], ['extra', 'noWeapon_joy_short'], ['extra', 'smile']],
      approval: [['class', 'standBy']],
      failure: [[null, 'die']],
      ledger: [['class', 'multi_standBy']],
      picker: [['class', 'run_gamestart']],
      action: [['class', 'attack']],
      load: [['class', 'landing']],
      warn: [['extra', 'eat_jun'], ['extra', 'eat_normal'], ['extra', 'unit_race_eat_shaveice']]
    };
    function playTalkAction(kind) {
      var scene = sceneApiRef.current;
      if (!scene || !scene.animations || !scene.setAnimation) return false;
      if (scene.mode && scene.mode() !== 'chibi') return false;
      var list = scene.animations() || [];
      var specs = TALK_ANIMS[kind] || [];
      var names = [];
      for (var i = 0; i < specs.length; i++) {
        var source = specs[i][0];
        var tail = specs[i][1];
        for (var j = 0; j < list.length; j++) {
          var a = list[j];
          if (source && a.source !== source) continue;
          if (animTail(a.name) !== tail) continue;
          if (names.indexOf(a.name) < 0) names.push(a.name);
          break;
        }
      }
      if (!names.length) return false;
      var pick = names[Math.floor(Math.random() * names.length)];
      try {
        return scene.setAnimation(pick, { once: true });
      } catch (e) {
        dbg('talk:throw', (e && e.message) || String(e));
        return false;
      }
    }

    // 闲聊动作池：按动作列表白名单抽。
    // 通用只放攻击（快），专属除倒地全放，公共只放指定的几个，
    // 冲浪/气球用完整序列，不在动作列表里的碎片不参与。
    var IDLE_EXTRA = {
      dear_idol: 1, dear_jump: 1, mana_jump: 1,
      stamina_karin_ojigi: 1, run_jump: 1
    };
    function idleSequence(list, tails) {
      var steps = [];
      for (var i = 0; i < tails.length; i++) {
        var found = '';
        for (var j = 0; j < list.length; j++) {
          var a = list[j];
          if (a.source !== 'extra') continue;
          if (animTail(a.name) !== tails[i]) continue;
          found = a.name;
          break;
        }
        if (!found) return null;
        steps.push({ name: found, hold: i === 1 ? 3000 : 0 });
      }
      return steps;
    }
    function playIdleTalkAction() {
      var scene = sceneApiRef.current;
      if (!scene || !scene.animations || !scene.setAnimation) return false;
      if (scene.mode && scene.mode() !== 'chibi') return false;
      var list = scene.animations() || [];
      var pool = [];
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        var tail = animTail(a.name);
        if (/_return$/.test(a.name)) continue;
        var use = false;
        if (a.source === 'class' && tail === 'attack_skipQuest') use = true;
        else if (a.source === 'chara' && !/(^|_)die$/.test(a.name)) use = true;
        else if (a.source === 'extra' && IDLE_EXTRA[tail]) use = true;
        if (!use) continue;
        if (pool.indexOf(a.name) < 0) pool.push(a.name);
      }
      if (scene.playSequence) {
        var seqs = [
          ['unit_race_surfing_in', 'unit_race_surfing', 'unit_race_surfing_out'],
          ['balloon_flying_up', 'balloon_flying_loop', 'balloon_flying_down']
        ];
        for (var s = 0; s < seqs.length; s++) {
          var steps = idleSequence(list, seqs[s]);
          if (steps) pool.push({ seq: steps });
        }
      }
      if (!pool.length) return false;
      var pick = pool[Math.floor(Math.random() * pool.length)];
      try {
        if (pick && pick.seq) return scene.playSequence(pick.seq);
        return scene.setAnimation(pick, { once: true });
      } catch (e) {
        return false;
      }
    }

    // 对话框绑定的表情只在立绘形态播放；
    // 账单/授权/失败的轮询 effect 只建一次，不能读闭包里的旧 mode/busy，所以问场景本身。
    // 不能用 scene.ready()：它量的是小人骨架的 bounds，立绘不走那条路。
    function playReaction(name, holdMs) {
      var scene = sceneApiRef.current;
      if (!scene || !scene.setExpression) return false;
      if (scene.mode && scene.mode() !== 'still') return false;
      return playExpression(name, holdMs);
    }

    // 立绘表情的临时表演：holdMs 后回到「平常」。点动作列表和点角色共用这只计时器。
    function playExpression(name, holdMs) {
      var scene = sceneApiRef.current;
      if (!scene || !scene.setExpression) return false;
      var ok = false;
      try {
        ok = scene.setExpression(name);
      } catch (eX) {
        dbg('expr:throw', (eX && eX.message) || String(eX));
      }
      dbg('expr:pick', name + ' ok=' + ok);
      if (!ok) return false;
      if (exprTimerRef.current) { clearTimeout(exprTimerRef.current); exprTimerRef.current = 0; }
      if (name !== 'normal' && holdMs > 0) {
        exprTimerRef.current = setTimeout(function () {
          exprTimerRef.current = 0;
          var sc2 = sceneApiRef.current;
          if (!sc2 || !sc2.setExpression) return;
          try { sc2.setExpression('normal'); } catch (eR) { dbg('expr:revert', (eR && eR.message) || String(eR)); }
        }, holdMs);
      }
      return true;
    }

    function chooseAnim(item) {
      var scene = sceneApiRef.current;
      if (!scene) return;
      // 立绘形态下 actions 列的是表情：走 setExpression，不能走 setAnimation（那边会直接返回 false）
      if (mode === 'still') {
        playExpression(item.name, EXPR_HOLD_MS);
        // 点完动作菜单不收：可以连着点下一个
        setAnim('');
        return;
      }
      var loop = !item.once;
      var okAnim = false;
      try {
        if (item.seq && item.seq.length && scene.playSequence) {
          okAnim = scene.playSequence(item.seq);
        } else {
          okAnim = scene.setAnimation(item.name, { once: !loop, hold: loop });
        }
      } catch (eA) {
        dbg('anim:throw', (eA && eA.message) || String(eA));
      }
      dbg('anim:pick', item.name + ' once=' + (!loop) + ' ok=' + okAnim + ' mode=' + mode);
      setTimeout(function () {
        var sc = sceneApiRef.current;
        if (sc && sc.playing) dbg('anim:now', item.name + ' → ' + sc.playing());
      }, 400);
      // 默认动作固定是待机：常驻动作也只是「临时表演」，不写进存档
      setAnim(loop ? item.name : '');
      writeJSON(ANIM_KEY, '');
      // 点完动作菜单不收：可以连着点下一个
    }

    function chooseUnit(u) {
      if (busy || !u || !u.ok) return;
      // 换角色 = 整场重启加载，锚点保持「底边中点」不动
      var prevUnit = unitId;
      anchorRef.current = captureAnchor();
      setUnitId(u.id);
      writeJSON(UNIT_KEY, u.id);
      // 素材先在 boot 之外拉齐，旧画面留着；拉完才清场 boot，避免首次加载超时。
      busyAnchorRef.current = anchorRef.current;
      busyBodyHRef.current = bodyHeightFor(mode);
      setBusy(true);
      setErr(null);
      setWarmNote('首次下载角色素材，请稍候…');
      warmUnitAssets(u).catch(function () { return false; }).then(function (ok) {
        setWarmNote('');
        if (!ok) { rollbackWarm(undefined, undefined, prevUnit); return; }
        if (!canvasRef.current) { setBusy(false); return; }
        var sc = sceneApiRef.current;
        if (sc && sc.clearCanvas) sc.clearCanvas();
        setHitPath('');
        setContent(null);
        contentRef.current = null;
        boot(unitsState[0], null, u);
      });
      // 独立角色菜单里选人时保持菜单；点到菜单外才收起。
      if (!pickerOpen) closeMenu();
    }

    function chooseStill(id) {
      if (busy || !id) return;
      // 换立绘 = 整场重启加载，锚点保持「底边中点」不动
      var prevStill = stillId;
      var prevUnit = unitId;
      anchorRef.current = captureAnchor();
      setStillId(id);
      writeJSON(STILL_KEY, id);
      // 设置页「角色」下拉读的是 unitId：换立绘必须把同角色的小人一并换过去，
      // 不然画面已是新角色，下拉还停在旧角色（切铃莓、面板显示可可萝）。
      var pairedUnit = unitIdForStillSibling(names, unitsState[0], id);
      if (pairedUnit && pairedUnit !== prevUnit) {
        setUnitId(pairedUnit);
        writeJSON(UNIT_KEY, pairedUnit);
      }
      // 先把三件套下载好，旧画面一直留着；下载完才清场进 boot。
      // 不等重渲染：闭包里的 stillId 还是旧立绘，必须把新 id 显式交给 boot
      busyAnchorRef.current = anchorRef.current;
      busyBodyHRef.current = bodyHeightFor('still');
      setBusy(true);
      setErr(null);
      setWarmNote('首次下载立绘素材，请稍候…');
      warmStillAssets(id).catch(function () { return false; }).then(function (ok) {
        setWarmNote('');
        if (!ok) { rollbackWarm(prevStill, undefined, prevUnit); return; }
        // 下载完了才清场：这一刻起旧图与新图不会叠在一起
        if (!canvasRef.current) { setBusy(false); return; }
        var sc = sceneApiRef.current;
        if (sc && sc.clearCanvas) sc.clearCanvas();
        setHitPath('');
        setContent(null);
        contentRef.current = null;
        // 这里必须给全目标尺寸：只传 mode/still 会让 boot 读到 undefined 的 charH/w/h，
        // 场景可能卡在建好之前，表现就是“切换后一直加载中、按钮栏/对话框掉到左下角”。
        var dprS = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        var stHS = Math.round((STILL_BASE_PHYS / dprS) * scale);
        var boxSt = stillBox(stHS, stillAspect);
        boot(unitsState[0], {
          mode: 'still',
          still: id,
          charH: stHS,
          w: boxSt.w,
          h: boxSt.h,
          anchor: boxSt.anchor,
          stillPad: boxSt.pad
        });
      });
      if (!pickerOpen) closeMenu();
    }

    function toggleMode(next) {
      if (busy || next === mode) return;
      // 没有对应形态的角色不切：宁可停在原形态，也不能把画面换成别人。
      if (next === 'still' && !pairedId('stills', names, unitId)) return;
      if (next === 'chibi' && !unitIdForStillSibling(names, unitsState[0], stillId)) return;
      // 外部窗：形态切换直接冷启动。原地把幕布从小人换成立绘（或反过来），
      // 尺寸不同步会把按钮栏挤到另一边；重启一次让窗口和幕布从头按新形态算。
      if (external) {
        setMode(next);
        writeJSON(MODE_KEY, next);
        var doReload = function () { reloadExternal(); };
        if (next === 'still') {
          var tgtStillE = stillForUnit(names, unitId, units, stillId) || DEFAULT_STILL;
          // 外部窗切形态不做预热，写状态直接冷启动。
          // 立绘素材由新页面 boot 时加载；拉不下来会当场回退默认立绘（131711，随包自带）。
          setStillId(tgtStillE);
          writeJSON(STILL_KEY, tgtStillE);
          doReload();
          return;
        }
        var tgtUnitE = unitForStill(names, stillId);
        var unitE = unitById(unitsState[0], tgtUnitE) || unitById(unitsState[0], DEFAULT_UNIT) || (unitsState[0] || [])[0];
        if (unitE) { setUnitId(unitE.id); writeJSON(UNIT_KEY, unitE.id); }
        doReload();
        return;
      }
      // DSH 内：形态切换 = 整场重启加载；「底边中点」锚点交给 boot 重放。
      // boot 必须被告知目标形态：setMode 要等下一次渲染，闭包里的 mode 还是旧的
      anchorRef.current = captureAnchor();
      busyAnchorRef.current = anchorRef.current;
      busyBodyHRef.current = bodyHeightFor(next);
      setMode(next);
      writeJSON(MODE_KEY, next);
      var dprT = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      if (next === 'still') {
        // 绑对象：这一边是哪个角色哪个形态，另一边就跟着换 ——
        // 「可可萝·夏日小人 → 立绘」应该落到可可萝夏日的立绘，而不是默认那张
        var tgtStill = stillForUnit(names, unitId, units, stillId);
        var prevMode = mode;
        var prevStill = stillId;
        setStillId(tgtStill);
        writeJSON(STILL_KEY, tgtStill);
        // 同上：素材先落地，再进 boot；下载期间小人还在原处站着
        setBusy(true);
        setErr(null);
        setWarmNote('首次下载立绘素材，请稍候…');
        warmStillAssets(tgtStill).catch(function () { return false; }).then(function (ok) {
          setWarmNote('');
          if (!ok) { rollbackWarm(prevStill, prevMode); return; }
          if (!canvasRef.current) { setBusy(false); return; }
          var stH = Math.round((STILL_BASE_PHYS / dprT) * scale);
          var boxTs = stillBox(stH, stillAspect);
          boot(unitsState[0], {
            mode: 'still',
            still: tgtStill,
            charH: stH,
            w: boxTs.w,
            h: boxTs.h,
            anchor: boxTs.anchor,
            stillPad: boxTs.pad
          });
        });
      } else {
        var tgtUnitId = unitForStill(names, stillId);
        var tgtUnit = unitById(unitsState[0], tgtUnitId) || unitById(unitsState[0], DEFAULT_UNIT) || (unitsState[0] || [])[0];
        if (tgtUnit) {
          setUnitId(tgtUnit.id);
          writeJSON(UNIT_KEY, tgtUnit.id);
        }
        var cbH = Math.round((CHIBI_BASE_PHYS / dprT) * scale);
        var boxC = chibiBox(cbH, chibiAspect);
        boot(unitsState[0], {
          mode: 'chibi',
          charH: cbH,
          w: boxC.w,
          h: boxC.h,
          anchor: 1 - cbH / (2 * boxC.h),
          anchorX: boxC.anchorX
        }, tgtUnit || null);
      }
    }

    // 进入人物 → 出按钮；从人物移到按钮的途中留 180ms 缓冲，按钮不会在指针半路消失。
    function showModeSwitch() {
      if (busy) return;
      if (switchHideTimerRef.current) {
        clearTimeout(switchHideTimerRef.current);
        switchHideTimerRef.current = 0;
      }
      setSwitchHover(true);
    }

    // 菜单会盖住余额卡：一打开就把它收掉，关菜单后也不要再补显示。
    function dismissBalanceCard() {
      if (balanceTimerRef.current) {
        clearTimeout(balanceTimerRef.current);
        balanceTimerRef.current = 0;
      }
      setBalanceVisible(false);
    }

    function showBalanceBriefly() {
      if (busy || pickerOpen || ledgerOpen || actionOpen) return false;
      raiseBalanceLayer();
      if (balanceTimerRef.current) clearTimeout(balanceTimerRef.current);
      setBalanceEpoch(function (n) { return n + 1; });
      setBalanceVisible(true);
      balanceTimerRef.current = setTimeout(function () {
        balanceTimerRef.current = 0;
        setBalanceVisible(false);
      }, BALANCE_VISIBLE_MS);
      return true;
    }
    showBalanceBrieflyRef.current = showBalanceBriefly;

    function hideModeSwitchSoon() {
      if (switchHideTimerRef.current) clearTimeout(switchHideTimerRef.current);
      switchHideTimerRef.current = setTimeout(function () {
        switchHideTimerRef.current = 0;
        if (!switchBtnHoverRef.current) {
          setSwitchHover(false);
          setTip(null);
          // 余额卡不跟着按钮一起收：它有自己的 2 秒计时器。
        }
      }, 180);
    }

    // 按钮悬浮提示：用游戏内的提示框贴图，文字自己画；原生 title 换不了皮肤。
    function showRailTip(e, text) {
      if (!e || !e.currentTarget) return;
      var r = e.currentTarget.getBoundingClientRect();
      var v = viewport();
      // 提示框只包住文字：按字数估宽，再留一点内边距；比原来的 198×90 小得多。
      var tw = Math.max(64, Math.round(String(text || '').length * 14 + 24));
      var th = 30;
      var left = clampNum(r.left + r.width / 2 - tw / 2, 8, v.w - tw - 8);
      var top = r.top - th - 8;
      if (top < 8) top = r.bottom + 8;
      if (top + th > v.h - 8) top = v.h - th - 8;
      setTip({ text: text, w: tw, h: th, left: Math.round(left), top: Math.round(top) });
    }
    function hideRailTip() {
      setTip(null);
    }

    function switchModeFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      var switchTarget = mode === 'still' ? 'chibi' : 'still';
      toggleMode(switchTarget);
    }

    // 当前选中项所属的分组 key。独立菜单打开时先展开这一组，才能滚到所选。
    function pickerGroupKey() {
      if (mode === 'still') {
        var sgs = (names && names.stillGroups) || [];
        for (var i = 0; i < sgs.length; i++) {
          var sitems = sgs[i].items || [];
          for (var j = 0; j < sitems.length; j++) {
            if (sitems[j].id === stillId) return 'sg:' + sgs[i].id;
          }
        }
        return '';
      }
      var gs = (names && names.groups) || [];
      for (var k = 0; k < gs.length; k++) {
        var items = gs[k].items || [];
        for (var n = 0; n < items.length; n++) {
          if (items[n].id === unitId) return 'g:' + gs[k].id;
        }
      }
      return 'g:other';
    }

    // 角色按钮：打开独立的角色菜单，不再借一级菜单的壳。
    function openUnitPickerFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      closeMenu();
      setSearch('');
      setPickerPage('units');
      var key = pickerGroupKey();
      if (key) {
        setOpenMap(function (m) {
          if (m[key]) return m;
          var next = {};
          for (var k in m) next[k] = m[k];
          next[key] = true;
          return next;
        });
      }
      pickerScrollRef.current = true;
      setPickerOpen(true);
      playTalkAction('picker');
    }

    // 记账按钮：独立菜单，内容沿用记账二级菜单。
    function openLedgerFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      closeMenu();
      setLedgerPage('stats');
      setLedgerRange('today');
      setLedgerGroup('session');
      setLedgerOpen(true);
    }

    // 设置按钮：只打开宿主已有的 Settings 面板，并定位到本插件的 section。
    function openSettingsFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      closeMenu();
      dismissBalanceCard();
      // 外部窗口没有 DSH 的 slot 上下文：让 helper 聚焦 DSH，再由 DSH 页轮询到请求后打开设置。
      if (external && window.amethExternal && typeof window.amethExternal.openSettings === 'function') {
        try { window.amethExternal.openSettings(); } catch (err) {}
        return;
      }
      if (boardSettingsOpener) boardSettingsOpener();
    }

    // 单抽按钮：立刻抽一个角色，和设置页的「每次加载随机」无关。
    function randomCharacterFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      if (busy) return;
      var pick = randomLoadPick(names, unitsState[0], mode, unitId, stillId, 'character');
      if (!pick) return;
      closeMenu();
      if (mode === 'still') {
        if (pick.unitId) { setUnitId(pick.unitId); writeJSON(UNIT_KEY, pick.unitId); }
        if (pick.stillId) chooseStill(pick.stillId);
      } else {
        var u = unitById(unitsState[0], pick.unitId);
        if (u) chooseUnit(u);
      }
    }

    // 动作按钮：独立菜单，内容沿用动作二级菜单。
    function openActionFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      closeMenu();
      setActionOpen(true);
      playTalkAction('action');
    }

    function stepSizeTier(dir) {
      var idx = 0;
      for (var i = 1; i < SIZE_TIERS.length; i++) {
        if (Math.abs(SIZE_TIERS[i].scale - scale) < Math.abs(SIZE_TIERS[idx].scale - scale)) idx = i;
      }
      var next = idx + dir;
      if (next < 0 || next >= SIZE_TIERS.length) return;
      setSizeTier(SIZE_TIERS[next]);
    }

    function sizeStepFromButton(e, dir) {
      if (e && e.stopPropagation) e.stopPropagation();
      setTip(null);
      // 不收起按钮列：换挡结束后它要跟着新的人物位置和大小重新贴上去。
      stepSizeTier(dir);
    }

    // 外部窗顶栏的「重新加载」：先把内存 storage 落盘，再让 host 冷启动 helper。
    function reloadExternal(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (!external) return;
      var flushing = null;
      try { flushing = window.__amethExternalFlush ? window.__amethExternalFlush() : null; } catch (eF) {}
      var doIt = function () {
        try {
          var rp = window.amethExternal && window.amethExternal.restart && window.amethExternal.restart();
          if (rp && typeof rp.catch === 'function') rp.catch(function () {});
        } catch (eRl) {}
      };
      if (flushing && typeof flushing.then === 'function') flushing.then(doIt, doIt);
      else doIt();
    }

    function exitExternalMode(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (!external) return;
      var flushing = null;
      try { flushing = window.__amethExternalFlush ? window.__amethExternalFlush() : null; } catch (err5) {}
      function closeWindow() {
        try { if (window.amethExternal && window.amethExternal.close) window.amethExternal.close(); } catch (err6) {}
      }
      if (flushing && typeof flushing.then === 'function') flushing.then(closeWindow, closeWindow);
      else closeWindow();
      // 写状态失败也不能把窗口卡住。
      setTimeout(closeWindow, 600);
    }

    // 给「看板设定」页用的小桥：设置页通过 window.__amethCompanion 控制形态/角色/大小，
    // 不依赖构建产物里的内部实现。状态变化时发 ameth-companion:state，页面只监听事件。
    // 总开关在 BoardRoot 里：关闭时整个 Companion 不挂载，也不请求素材。
    React.useEffect(function () {
      if (typeof window === 'undefined') return;
      function tierKey(sc) {
        var best = SIZE_TIERS[0];
        for (var i = 1; i < SIZE_TIERS.length; i++) {
          if (Math.abs(SIZE_TIERS[i].scale - sc) < Math.abs(best.scale - sc)) best = SIZE_TIERS[i];
        }
        return best.key;
      }
      function tierByKey(key) {
        for (var i = 0; i < SIZE_TIERS.length; i++) if (SIZE_TIERS[i].key === key) return SIZE_TIERS[i];
        return null;
      }
      var api = {
        version: 1,
        getState: function () {
          var current = unitById(units, unitId);
          return {
            ready: !busy && !err,
            busy: !!busy,
            error: err || null,
            mode: mode,
            unitId: unitId,
            unitName: current ? unitLabel(current) : unitId,
            size: tierKey(scale),
            scale: scale,
            stillId: stillId,
            characterId: talkCharacterId(),
            randomMode: readRandomMode(),
            ledger: ledgerSnapshot(),
            usage: ledgerUsageSnapshot(),
            workbuddy: wbCreditsRef.current,
            units: (units || []).map(function (u) {
              return { id: u.id, name: unitLabel(u) };
            })
          };
        },
        setMode: function (next) {
          if (next === 'chibi' || next === 'still') toggleMode(next);
        },
        setUnit: function (id) {
          if (busy) return;
          var u = unitById(units, id);
          if (!u) return;
          // 立绘模式下角色下拉必须换立绘；chooseUnit 只重启小人，画面还是旧立绘。
          if (mode === 'still') {
            var want = findGroup('units', names, u.id);
            var sid = stillForUnit(names, u.id, units, stillId);
            var hit = sid ? findGroup('stills', names, sid) : null;
            // 无立绘的角色不能被 DEFAULT_STILL 兜成别人。
            if (!want || !hit || hit.group.id !== want.group.id) return;
            setUnitId(u.id);
            writeJSON(UNIT_KEY, u.id);
            chooseStill(sid);
            return;
          }
          chooseUnit(u);
        },
        setSize: function (key) {
          if (busy) return;
          var t = tierByKey(key);
          if (t) setSizeTier(t);
        },
        setRandomMode: function (next) {
          var v = (next === 'form' || next === 'character') ? next : '';
          // 和绑定可以同时开：随机结果由绑定同步写回角色设定。
          applyRandomMode(v);
          writeJSON(RANDOM_KEY, v);
          publish();
        },
        saveLedger: function (patch) {
          return saveLedgerSettings(patch).then(function (next) {
            publish();
            return next;
          });
        }
      };
      window.__amethCompanion = api;
      function publish() {
        if (typeof window.CustomEvent !== 'function') return;
        try {
          window.dispatchEvent(new window.CustomEvent('ameth-companion:state', { detail: api.getState() }));
        } catch (e) {}
      }
      publish();
      return function () {
        if (window.__amethCompanion === api) {
          try { delete window.__amethCompanion; } catch (e) { window.__amethCompanion = null; }
        }
      };
    }, [mode, unitId, stillId, scale, busy, err, units, names, bindCharacter, wbCredits]);

    // ---------- 样式 ----------
    var spriteStyle = {
      position: 'fixed',
      left: pos.x + 'px',
      top: pos.y + 'px',
      width: WIDTH + 'px',
      height: HEIGHT + 'px',
      pointerEvents: 'none'
    };

    // 小人骨架自带 shadow 槽，再叠 CSS 椭圆会看到两层；只在立绘模式补静态椭圆。
    // 以前把 drop-shadow 挂在整块画布上，每帧都要重新算一遍；这里只按人物包围框画一次。
    var shadowStyle = null;
    if (content && mode === 'still') {
      var shadowW = Math.max(24, (content.right - content.left) * 0.46);
      var shadowH = Math.max(6, shadowW * 0.16);
      shadowStyle = {
        position: 'absolute',
        left: (content.left + content.right) / 2 - shadowW / 2 + 'px',
        top: content.bottom - shadowH * 0.5 + 'px',
        width: shadowW + 'px',
        height: shadowH + 'px',
        borderRadius: '50%',
        background: 'radial-gradient(ellipse at center, rgba(18,12,26,0.42) 0%, rgba(18,12,26,0.24) 46%, rgba(18,12,26,0) 74%)',
        pointerEvents: 'none',
        zIndex: 0
      };
    }

    var hitStyle = {
      position: 'absolute',
      left: 0,
      top: 0,
      width: (hitBox ? hitBox.w : WIDTH) + 'px',
      height: (hitBox ? hitBox.h : HEIGHT) + 'px',
      pointerEvents: 'auto',
      cursor: 'grab',
      touchAction: 'none'
    };
    if (hitPath) hitStyle.clipPath = hitPath;

    // 菜单贴着「人物本身」摆，而不是整块幕布：
    // 小人幕布是 5 倍宽、2 倍高（留了飞行空间），拿幕布算位置会把菜单甩到离人很远的地方
    var chRect = contentRef.current;
    var charLeft = pos.x + (chRect ? chRect.left : 0);
    var charTop = pos.y + (chRect ? chRect.top : 0);
    var charRight = pos.x + (chRect ? chRect.right : WIDTH);
    var charBottom = pos.y + (chRect ? chRect.bottom : HEIGHT);
    var charCx = (charLeft + charRight) / 2;
    var vpNow = viewport();
    var charGap = 8;

    // 角色按钮与切换/大小按钮：立绘模式叠在左上角；小人模式贴在小人左侧外面一点，排成两列。
    var switchButton = null;
    if ((mode === 'still' || mode === 'chibi') && switchHover && !pickerOpen && !ledgerOpen && !actionOpen) {
      var switchStillMode = mode === 'still';
      var switchBase = switchStillMode
        ? clampNum((charBottom - charTop) * 0.12, 32, 50)
        : clampNum(32 * scale, 24, 48);
      var switchModeSize = Math.round(switchBase * 1.5 * 0.9);
      var switchSize = Math.round(switchModeSize * 0.75);
      var switchGap = Math.max(4, Math.round(switchModeSize * 0.08));
      // 角色/记账/设置/单抽按钮占左侧一列，切换/大小按钮仍排在右侧一列。
      var railW = switchModeSize * 2 + switchGap;
      var switchAnchorLeft = switchStillMode
        ? Math.round(clampNum(charLeft - switchModeSize * 0.3, 6, vpNow.w - switchModeSize - 6))
        : Math.round(charLeft - railW - 6);
      var switchLeft;
      if (switchStillMode) {
        switchLeft = switchAnchorLeft - switchModeSize - switchGap;
      } else {
        // 小人模式：优先放人物左侧；左边放不下就整组翻到右侧，两边都放不下时选空间大的一边。
        var railLeftPos = charLeft - railW - 6;
        var railRightPos = charRight + 6;
        var railRoomLeft = railLeftPos >= 6;
        var railRoomRight = railRightPos + railW <= vpNow.w - 6;
        if (railRoomLeft) switchLeft = railLeftPos;
        else if (railRoomRight) switchLeft = railRightPos;
        else switchLeft = (charLeft - 6 >= vpNow.w - charRight - 6) ? railLeftPos : railRightPos;
      }
      switchLeft = Math.round(clampNum(switchLeft, 6, Math.max(6, vpNow.w - railW - 6)));
      railGeomRef.current = { left: switchLeft, width: railW };
      // 小人外部窗每列多一颗（关闭 / 重载），整排按 5 颗算；
      // 顶边 clamp 上界随之抬高一行，最下面的按钮才不会被挤出窗口。
      var railRows = external && !switchStillMode ? 5 : 4;
      var railH = switchModeSize * railRows + switchGap * (railRows - 1);
      // 立绘模式按钮组顶边对齐人物头顶；比原来的 charTop - 0.5 个再下移半个图标。
      var switchTopRaw = charTop;
      var switchTop = Math.round(clampNum(switchTopRaw, 6, vpNow.h - railH - 6));
      var tierIdx = 0;
      for (var ti = 1; ti < SIZE_TIERS.length; ti++) {
        if (Math.abs(SIZE_TIERS[ti].scale - scale) < Math.abs(SIZE_TIERS[tierIdx].scale - scale)) tierIdx = ti;
      }
      var atMinSize = tierIdx <= 0;
      var atMaxSize = tierIdx >= SIZE_TIERS.length - 1;

      function railIconButton(opts) {
        var btnSize = opts.mode ? switchModeSize : switchSize;
        var iconScale = opts.iconScale == null ? 1 : opts.iconScale;
        return h('button', {
          key: opts.key,
          'data-ameth-mode-switch': opts.modeSwitch ? '1' : undefined,
          'data-ameth-unit-picker': opts.unitPicker ? '1' : undefined,
          'data-ameth-ledger': opts.ledger ? '1' : undefined,
          'data-ameth-settings': opts.settings ? '1' : undefined,
          'data-ameth-random-unit': opts.randomUnit ? '1' : undefined,
          'data-ameth-action': opts.action ? '1' : undefined,
          'data-ameth-size-step': opts.step == null ? undefined : String(opts.step),
          'data-ameth-external-close': opts.externalClose ? '1' : undefined,
          'data-ameth-external-reload': opts.externalReload ? '1' : undefined,
          type: 'button',
          'aria-label': opts.title,
          disabled: !!opts.disabled,
          onPointerEnter: function (e) {
            if (!opts.disabled) showRailTip(e, opts.title);
          },
          onPointerLeave: hideRailTip,
          onFocus: function (e) {
            if (!opts.disabled) showRailTip(e, opts.title);
          },
          onBlur: hideRailTip,
          style: {
            width: btnSize + 'px',
            height: btnSize + 'px',
            flex: '0 0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
            border: 0,
            background: 'transparent',
            cursor: opts.disabled ? 'default' : 'pointer',
            pointerEvents: 'auto',
            opacity: opts.disabled ? 0.35 : 0.96,
            filter: 'drop-shadow(0 5px 10px rgba(0,0,0,0.45))',
            transition: 'opacity 120ms ease'
          },
          onPointerDown: function (e) { e.stopPropagation(); },
          onClick: opts.onClick
        }, h('img', {
          src: /^data:/.test(opts.icon) ? opts.icon : assetURLs(opts.icon)[0],
          alt: '',
          draggable: false,
          'data-ameth-icon-try': '0',
          onError: function (e) {
            var img = e.currentTarget;
            if (/^data:/.test(opts.icon)) return;
            var urls = assetURLs(opts.icon);
            var n = parseInt(img.getAttribute('data-ameth-icon-try') || '0', 10);
            if (n + 1 < urls.length) {
              img.setAttribute('data-ameth-icon-try', String(n + 1));
              img.src = urls[n + 1];
            }
          },
          style: { width: (iconScale * 100) + '%', height: (iconScale * 100) + '%', objectFit: 'contain', display: 'block', pointerEvents: 'none' }
        }));
      }

      switchButton = h('div', {
        key: 'switch-rail',
        'data-ameth-mode-rail': '1',
        style: {
          position: 'fixed',
          left: switchLeft + 'px',
          top: switchTop + 'px',
          width: railW + 'px',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: switchGap + 'px',
          pointerEvents: 'auto',
          zIndex: 62
        },
        onPointerEnter: function () {
          switchBtnHoverRef.current = true;
          showModeSwitch();
        },
        onPointerLeave: function () {
          switchBtnHoverRef.current = false;
          hideModeSwitchSoon();
        },
        onPointerDown: function (e) { e.stopPropagation(); }
      },
        h('div', {
          key: 'tool-column',
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: switchGap + 'px',
            width: switchModeSize + 'px'
          }
        },
          // 外部小人窗：关闭按钮加在左列最上面。
          external && !switchStillMode ? railIconButton({
            key: 'external-close',
            mode: true,
            externalClose: true,
            icon: 'ui/common/p014_45x48.png',
            iconScale: 0.8075,
            title: '关闭外部模式',
            disabled: busy,
            onClick: exitExternalMode
          }) : null,
          railIconButton({
            key: 'unit-picker',
            mode: true,
            unitPicker: true,
            iconScale: 0.81,
            icon: 'ui/character.png',
            title: '选择角色',
            disabled: busy,
            onClick: openUnitPickerFromButton
          }),
          railIconButton({
            key: 'ledger-picker',
            mode: true,
            ledger: true,
            iconScale: 0.9,
            icon: 'ui/ledger.png',
            title: '记账',
            disabled: busy,
            onClick: openLedgerFromButton
          }),
          // 外部模式的「打开DSH」按钮先收起：窗口唤回不可靠，这里一律回车设置，
          // 由设置按钮负责把 DSH 主窗拉起来再打开设置面板。
          railIconButton({
            key: 'settings-picker',
            mode: true,
            settings: true,
            iconScale: 0.9,
            icon: 'ui/settings.png',
            title: '设置',
            disabled: busy,
            onClick: openSettingsFromButton
          }),
          railIconButton({
            key: 'random-picker',
            mode: true,
            randomUnit: true,
            iconScale: 0.81,
            icon: 'ui/gacha.png',
            title: '单抽出奇迹',
            disabled: busy,
            onClick: randomCharacterFromButton
          })
        ),
        h('div', {
          key: 'switch-column',
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: switchGap + 'px',
            width: switchModeSize + 'px'
          }
        },
          // 外部小人窗：重载按钮加在右列最上面。
          external && !switchStillMode ? railIconButton({
            key: 'external-reload',
            mode: true,
            externalReload: true,
            icon: 'ui/common/p078_28x30.png',
            iconScale: 0.81,
            title: '重新加载',
            disabled: busy,
            onClick: reloadExternal
          }) : null,
          // 外部窗也要能切形态：这一颗专门切小人/立绘，退出外部模式走下面那颗。
          external ? railIconButton({
            key: 'mode-switch-external',
            mode: true,
            modeSwitch: true,
            icon: 'ui/mode-toggle.png',
            title: switchStillMode ? '切换到小人' : '切换到立绘',
            disabled: busy,
            onClick: switchModeFromButton
          }) : null,
          // 非外部窗时这一颗是形态切换；外部窗的关闭/重载已挪到顶部一行。
          !external ? railIconButton({
            key: 'mode-switch',
            mode: true,
            modeSwitch: true,
            icon: 'ui/mode-toggle.png',
            title: switchStillMode ? '切换到小人' : '切换到立绘',
            disabled: busy,
            onClick: switchModeFromButton
          }) : null,
          railIconButton({
            key: 'size-up',
            icon: 'ui/zoom-in.png',
            title: '放大一档',
            step: 1,
            disabled: busy || atMaxSize,
            onClick: function (e) { sizeStepFromButton(e, 1); }
          }),
          railIconButton({
            key: 'size-down',
            icon: 'ui/zoom-out.png',
            title: '缩小一档',
            step: -1,
            disabled: busy || atMinSize,
            onClick: function (e) { sizeStepFromButton(e, -1); }
          }),
          railIconButton({
            key: 'action-picker',
            mode: true,
            action: true,
            iconScale: 0.9,
            icon: 'ui/action.png',
            title: '动作',
            disabled: busy,
            onClick: openActionFromButton
          })
        ),
        // 外部立绘窗：关闭在上、重载在下，单独一列贴在人物右侧。
        external && switchStillMode ? h('div', {
          key: 'still-external-column',
          'data-ameth-external-col': '1',
          style: {
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            gap: switchGap + 'px', width: switchModeSize + 'px',
            position: 'absolute', left: (charRight + 6) + 'px', top: switchTop + 'px'
          }
        },
          railIconButton({
            key: 'external-close',
            mode: true,
            externalClose: true,
            icon: 'ui/common/p014_45x48.png',
            iconScale: 0.8075,
            title: '关闭外部模式',
            disabled: busy,
            onClick: exitExternalMode
          }),
          railIconButton({
            key: 'external-reload',
            mode: true,
            externalReload: true,
            icon: 'ui/common/p078_28x30.png',
            iconScale: 0.81,
            title: '重新加载',
            disabled: busy,
            onClick: reloadExternal
          })
        ) : null
      );
    }

    function row(title, active, onClick, extra, picked) {
      var hot = hover === title;
      return h('div', {
        key: 'row-' + title,
        'data-ameth-picker-selected': picked ? '1' : undefined,
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '6px 8px', borderRadius: '8px', cursor: 'pointer',
          background: active ? menuAccentMix(24, 'transparent') : (hot ? menuAccentMix(10, 'transparent') : 'transparent'),
          opacity: extra === 'off' ? 0.45 : 1
        },
        onPointerEnter: function () { setHover(title); },
        onPointerLeave: function () { setHover(''); },
        onClick: onClick
      }, title);
    }

    // 分组标题：小人页与立绘页共用。写成组件级函数，别塞进 if 分支里——
    // 分支内的函数声明只在那个块里可见，另一个分支调用会 ReferenceError，整块面板直接消失。
    function groupHead(key, title, count, activeInside, filtering) {
      var open = filtering ? true : !!openMap[key];
      return h('div', {
        key: 'g-' + key,
        style: {
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '6px 8px', margin: '2px 0', borderRadius: '8px', cursor: 'pointer',
          background: activeInside ? menuAccentMix(20, 'transparent') : menuAccentMix(7, 'transparent')
        },
        onClick: function () { toggleOpen(key); }
      }, h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (open ? '▾ ' : '▸ ') + title),
        h('span', { style: { opacity: 0.6, fontSize: '10px', marginLeft: '6px' } }, String(count)));
    }

    // ---------- 面板内容 ----------
    var animRows = [];
    var animList = [];
    if (actionOpen) {
      var scene0 = sceneApiRef.current;
      var list0 = (scene0 && scene0.animations) ? scene0.animations() : [];
      animList = list0;
      // 立绘形态（6 个表情）不分组，直接平铺
      var flatMode = mode === 'still';
      if (flatMode) list0.forEach(function (a) {
        animRows.push(h('div', {
          key: 'fa-' + a.name,
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '6px 8px', borderRadius: '8px', cursor: 'pointer',
            background: hover === 'fa-' + a.name ? menuAccentMix(10, 'transparent') : 'transparent'
          },
          onPointerEnter: function () { setHover('fa-' + a.name); },
          onPointerLeave: function () { setHover(''); },
          onClick: function () { chooseAnim({ name: a.name, once: false }); }
        }, h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, animLabel(a.name)),
          h('span', { style: { opacity: 0.55, fontSize: '10px', marginLeft: '8px', flexShrink: 0 } }, '一次')));
      });
      // 循环类：待机/站立/走/跑，外加带 loop 的公共动作（气球飞行等）。
      // 有些职业的通用动作名也以单位 id 开头（106901_run_loading），所以不再靠名字前缀猜归属。
      var loopNames = /_(idle|standBy|walk|run|run_loading|loop|multi_idle_noWeapon|noWeapon_run_super|unit_race_surfing|unit_race_run_carpet)$/;
      // 三组对齐素材里的三段：职业通用 / 单位专属 / 公共附加
      var CATS = [
        { id: 'gen', title: '通用' },
        { id: 'own', title: '专属' },
        { id: 'pub', title: '公共' }
      ];
      var buckets = {};
      CATS.forEach(function (c) { buckets[c.id] = []; });
      // 气球、冲浪是分段素材：列表只留「完整」和循环段，零碎的上/下板不再单列。
      var seqParts = {};
      list0.forEach(function (a) {
        var part = animTail(a.name);
        if (part === 'balloon_flying_up' || part === 'balloon_flying_loop' || part === 'balloon_flying_down' ||
            part === 'unit_race_surfing_in' || part === 'unit_race_surfing_out' || part === 'unit_race_surfing') {
          seqParts[part] = a;
        }
      });
      var seqHidden = /^(balloon_in|balloon_out|balloon_flying_up|balloon_flying_down|unit_race_surfing_in|unit_race_surfing_out|unit_race_surfing_up)$/;
      list0.forEach(function (a) {
        if (/_return$/.test(a.name)) return;              // 「收」已经接在对应动作后面自动播
        if (seqHidden.test(animTail(a.name))) return;
        // 优先用 scene 记下的来源：class=职业通用、chara=单位专属、extra=公共附加。
        // 旧场景没有 source 时，退回按名字前缀判断。
        var cat;
        // 自带职业骨架的角色，专属段里的 <id>_die 其实就是通用倒地；
        // 按通用归类，避免在「专属」里多出一个和通用重复的倒下。
        if (/(^|_)die$/.test(a.name) && a.source !== 'class') cat = 'gen';
        else if (a.source === 'class') cat = 'gen';
        else if (a.source === 'chara') cat = 'own';
        else if (a.source === 'extra') cat = 'pub';
        else {
          var mm = a.name.match(/^([0-9]+)_/);
          if (!mm) cat = 'pub';
          else if (mm[1] === '000000') cat = 'pub';
          else if (mm[1].length >= 3) cat = 'own';
          else cat = 'gen';
        }
        buckets[cat].push({ anim: a, once: !loopNames.test(a.name), label: animLabel(a.name) });
      });
      // 一次播完的完整段：升空/上板 → 循环段停 3 秒 → 降落/下板。
      function pushSeq(key, label, first, middle, last) {
        if (!first || !middle || !last) return;
        buckets.pub.unshift({
          anim: { name: key, duration: 0, source: 'extra' },
          once: true,
          label: label,
          seq: [{ name: first.name }, { name: middle.name, hold: 3000 }, { name: last.name }]
        });
      }
      pushSeq('000000_balloon_full', '气球·完整',
        seqParts.balloon_flying_up, seqParts.balloon_flying_loop, seqParts.balloon_flying_down);
      pushSeq('000000_surfing_full', '冲浪·完整',
        seqParts.unit_race_surfing_in, seqParts.unit_race_surfing, seqParts.unit_race_surfing_out);

      if (!list0.length) {
        animRows.push(h('div', {
          key: 'anim-empty',
          style: { padding: '10px 8px', fontSize: '11px', opacity: 0.7 }
        }, '动作还没加载出来，稍等一会儿再点开。'));
      }
      if (!flatMode) CATS.forEach(function (c) {
        var items = buckets[c.id];
        // 三组永远都画出来：空组也给一行说明，不然看起来像「少了第三类」
        var key = 'a:' + c.id;
        // 默认收着：只有用户亲手点开过（值为 true）才展开
        var open = !!openMap[key];
        animRows.push(h('div', {
          key: 'h-' + c.id,
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '6px 8px', margin: '6px 0 2px', borderRadius: '8px', cursor: 'pointer',
            position: 'sticky', top: '0', zIndex: 2,
            fontSize: '12px', fontWeight: 600, letterSpacing: '1px',
            background: menuAccentMix(7, 'rgba(250,248,252,0.97)'), border: '1px solid ' + menuAccentMix(22, 'transparent')
          },
          onClick: function () { toggleOpen(key); }
        }, h('span', null, (open ? '▾ ' : '▸ ') + c.title), h('span', { style: { opacity: 0.6, fontSize: '10px' } }, String(items.length))));
        if (!open) return;
        if (!items.length) {
          animRows.push(h('div', {
            key: 'a-empty-' + c.id,
            style: { padding: '5px 8px 5px 18px', fontSize: '11px', opacity: 0.55 }
          }, '（这个角色没有这一类的动作）'));
        }
        items.forEach(function (it) {
          animRows.push(h('div', {
            key: 'a-' + it.anim.name,
            style: {
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '5px 8px 5px 18px', borderRadius: '8px', cursor: 'pointer',
              background: anim === it.anim.name && !it.once
                ? menuAccentMix(24, 'transparent')
                : (hover === 'a-' + it.anim.name ? menuAccentMix(10, 'transparent') : 'transparent')
            },
            onPointerEnter: function () { setHover('a-' + it.anim.name); },
            onPointerLeave: function () { setHover(''); },
            onClick: function () { chooseAnim({ name: it.anim.name, once: it.once, seq: it.seq }); }
          }, h('span', null, it.label),
            h('span', { style: { opacity: 0.55, fontSize: '10px' } }, it.once ? '一次' : '常态')));
        });
      });
    }

    var unitRows = [];
    var wantUnitList = pickerOpen;
    if (wantUnitList && mode === 'still') {
      // 立绘模式：按角色分组的立绘清单，和小人那边同一套分组口径
      var kws = search.trim();
      var stillNames = (names && names.stills) || {};
      var stillInfo = {};
      stills.forEach(function (it) { stillInfo[it.id] = it; });
      var stillSeen = {};
      function stillMatch(id, nm) {
        if (!kws) return true;
        var zh = stillNames[id] || '';
        return id.indexOf(kws) === 0 || (nm || '').indexOf(kws) >= 0 || zh.indexOf(kws) >= 0;
      }
      function stillRow(it) {
        var txt = stillLabel(it);
        return row(txt, it.id === stillId, (function (sid) { return function () { chooseStill(sid); }; })(it.id), undefined, it.id === stillId);
      }
      var sg = (names && names.stillGroups) || [];
      var shown2 = 0;
      sg.forEach(function (g) {
        var items = (g.items || []).filter(function (it) {
          return stillMatch(it.id, it.name) && (stillInfo[it.id] || true);
        });
        if (!items.length) return;
        items.forEach(function (it) { stillSeen[it.id] = true; });
        var title = (g.zh ? (g.zh + (g.jp ? '（' + g.jp + '）' : '')) : (g.jp || g.id));
        var activeInside = items.some(function (it) { return it.id === stillId; });
        var open = kws ? true : !!openMap['sg:' + g.id];
        unitRows.push(groupHead('sg:' + g.id, title, items.length, activeInside, !!kws));
        if (open) items.forEach(function (it) { unitRows.push(stillRow(it)); });
        shown2 += items.length;
      });
      if (!shown2) unitRows.push(h('div', { key: 'none', style: { padding: '8px 6px', opacity: 0.6, fontSize: '11px' } }, stills.length ? '没有匹配的立绘' : '立绘清单加载中…'));

    } else if (wantUnitList) {
      var kw = search.trim();
      var unitMap = {};
      units.forEach(function (u) { unitMap[u.id] = u; });
      var groups0 = (names && names.groups) || [];
      var groupedIds = {};
      groups0.forEach(function (g) {
        (g.items || []).forEach(function (it) { groupedIds[it.id] = true; });
      });
      var seen = {};
      function match(u) {
        if (!kw) return true;
        var zh = (names && names.units && names.units[u.id]) || '';
        return u.id.indexOf(kw) === 0 || (u.name || '').indexOf(kw) >= 0 || zh.indexOf(kw) >= 0;
      }
      function unitRow(u) {
        var text = unitLabel(u);
        return row(text, u.id === unitId,
          (function (item) { return function () { chooseUnit(item); }; })(u), undefined, u.id === unitId);
      }
      groups0.forEach(function (g) {
        var items = (g.items || []).map(function (it) { return unitMap[it.id]; }).filter(Boolean).filter(match);
        if (!items.length) return;
        items.forEach(function (u) { seen[u.id] = true; });
        var title = (g.zh ? (g.zh + (g.jp ? '（' + g.jp + '）' : '')) : (g.jp || g.id));
        var activeInside = items.some(function (u) { return u.id === unitId; });
        var open = kw ? true : !!openMap['g:' + g.id];
        unitRows.push(groupHead('g:' + g.id, title, items.length, activeInside, !!kw));
        if (open) items.forEach(function (u) { unitRows.push(unitRow(u)); });
      });
      var restAll = units.filter(function (u) { return !groupedIds[u.id]; });
      var rest = restAll.filter(match);
      if (rest.length) {
        var activeRest = rest.some(function (u) { return u.id === unitId; });
        var openRest = kw ? true : !!openMap['g:other'];
        unitRows.push(groupHead('g:other', '其他', rest.length, activeRest, !!kw));
        if (openRest) rest.forEach(function (u) { unitRows.push(unitRow(u)); });
      }
      if (!unitRows.length) {
        unitRows.push(h('div', { key: 'empty', style: { padding: '10px', opacity: 0.7 } }, '没有匹配的角色'));
      }

    }

    // 记账菜单设置页的三个数字输入：总饭量、白饭不足、单会话饭量。输入框在失焦或回车时提交。
    var ledgerInputStyle = {
      width: '66px',
      boxSizing: 'border-box',
      padding: '3px 5px',
      borderRadius: '7px',
      border: '1px solid ' + menuAccentMix(30, 'transparent'),
      background: menuAccentMix(4, 'rgba(255,255,255,0.88)'),
      color: '#453d52',
      fontSize: '11px',
      lineHeight: '16px',
      textAlign: 'right',
      outline: 'none',
      fontFamily: 'inherit'
    };
    function ledgerNumberField(name, label, value, unit) {
      return h('label', {
        key: name,
        ['data-ameth-ledger-' + name]: '1',
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
          padding: '7px 8px', borderRadius: '8px', background: menuAccentMix(7, 'transparent'),
          fontSize: '11px', color: '#4a4157'
        }
      },
        h('span', { style: { opacity: 0.82 } }, label),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '3px' } },
          h('span', { style: { fontSize: '10px', opacity: 0.7 } }, unit ? '' : '¥'),
          h('input', {
            ['data-ameth-ledger-' + name + '-input']: '1',
            type: 'number',
            min: '0',
            step: '1',
            inputMode: 'decimal',
            className: 'ameth-ledger-number',
            defaultValue: String(value == null ? 0 : value),
            style: ledgerInputStyle,
            onBlur: function (e) { saveLedgerNumber(name, e.currentTarget); },
            onKeyDown: function (e) {
              if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
            }
          }),
          unit ? h('span', { style: { fontSize: '10px', opacity: 0.7 } }, unit) : null
        )
      );
    }

    // 记账菜单顶部的页签：统计 / 设置。
    function ledgerPageTab(id, label) {
      var active = ledgerPage === id;
      return h('button', {
        key: 'ledger-tab-' + id,
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        'data-ameth-ledger-page': id,
        onClick: function () { setLedgerPage(id); },
        style: {
          flex: '1 1 0',
          appearance: 'none',
          border: '1px solid ' + (active ? menuAccentMix(30, 'transparent') : 'transparent'),
          background: active ? menuAccentMix(20, 'rgba(255,255,255,0.7)') : 'transparent',
          color: active ? menuAccentMix(60, '#2f2538') : '#6a6177',
          borderRadius: '7px',
          padding: '4px 0',
          fontSize: '11px',
          fontWeight: active ? 600 : 500,
          lineHeight: '15px',
          cursor: 'pointer',
          fontFamily: 'inherit'
        }
      }, label);
    }

    function ledgerRangeLabel(id) {
      return id === 'week' ? '近7天' : (id === 'month' ? '近30天' : '今日');
    }

    // 统计页顶部的时间范围卡片；卡片本身也是切换按钮。
    function ledgerRangeCard(id, label, total, credits) {
      var active = ledgerRange === id;
      return h('button', {
        key: 'ledger-range-' + id,
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        'data-ameth-ledger-range': id,
        onClick: function () { setLedgerRange(id); },
        style: {
          flex: '1 1 0',
          appearance: 'none',
          border: '1px solid ' + (active ? menuAccentMix(34, 'transparent') : 'transparent'),
          background: active ? menuAccentMix(18, 'transparent') : menuAccentMix(8, 'transparent'),
          color: active ? menuAccentMix(60, '#2f2538') : '#6a6177',
          borderRadius: '8px',
          padding: '6px 2px',
          cursor: 'pointer',
          fontFamily: 'inherit',
          textAlign: 'center'
        }
      },
        h('div', { style: { fontSize: '10px', lineHeight: '14px', opacity: active ? 0.9 : 0.65 } }, label),
        h('div', { style: { fontSize: '12px', lineHeight: '17px', fontWeight: active ? 600 : 400, fontVariantNumeric: 'tabular-nums' } }, '¥' + money(total)),
        Number(credits) > 0 ? h('div', { style: { fontSize: '9px', lineHeight: '12px', color: THEME_ACCENT, fontVariantNumeric: 'tabular-nums' } }, wbCreditsText(credits) + ' 积分') : null);
    }

    // 会话 / 模型两种分组方式；默认按会话，切换只影响下面的列表。
    function ledgerGroupTab(id, label) {
      var active = ledgerGroup === id;
      return h('button', {
        key: 'ledger-group-' + id,
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        'data-ameth-ledger-group': id,
        onClick: function () { setLedgerGroup(id); },
        style: {
          flex: '1 1 0',
          appearance: 'none',
          border: '1px solid ' + (active ? menuAccentMix(26, 'transparent') : 'transparent'),
          background: active ? menuAccentMix(12, 'transparent') : 'transparent',
          color: active ? menuAccentMix(58, '#2f2538') : '#7a7286',
          borderRadius: '6px',
          padding: '3px 2px',
          cursor: 'pointer',
          fontFamily: 'inherit',
          fontSize: '10px',
          lineHeight: '15px'
        }
      }, label);
    }

    // 各会话统计：优先用后端按范围聚合好的 sessions；旧宿主只有 7 天逐日事件，能拆多少算多少。
    function sessionsForUsage(u, rangeId) {
      var pack = u && u.sessions;
      var list = pack && pack[rangeId];
      if (Array.isArray(list)) return list;
      var days = (u && u.days) || [];
      if (rangeId === 'month') return [];
      var picked = rangeId === 'today' ? days.slice(0, 1) : days;
      var map = {};
      picked.forEach(function (day) {
        (day.events || []).forEach(function (ev) {
          if (!ev.sessionId) return;
          var slot = map[ev.sessionId] || (map[ev.sessionId] = {
            sessionId: ev.sessionId,
            title: ev.title || ev.sessionId,
            amount: 0,
            tokens: 0,
            officialTokens: 0,
            workbuddyCredits: 0,
            otherTokens: 0
          });
          if (ev.title) slot.title = ev.title;
          slot.amount += Number(ev.amount) || 0;
          slot.tokens += Number(ev.tokens) || 0;
          slot.officialTokens += Number(ev.officialTokens) || 0;
          slot.workbuddyCredits += Number(ev.workbuddyCredits) || 0;
          slot.otherTokens += Number(ev.otherTokens) || 0;
        });
      });
      return Object.keys(map).map(function (id) { return map[id]; })
        .sort(function (a, b) { return b.amount - a.amount || b.tokens - a.tokens; });
    }
    function ledgerSessionsFor(rangeId) {
      return sessionsForUsage(usage, rangeId);
    }
    // 按模型统计只读后端聚合好的 models；旧记录没有逐模型金额，不在前端硬拆。
    function modelsForUsage(u, rangeId) {
      var pack = u && u.models;
      var list = pack && pack[rangeId];
      return Array.isArray(list) ? list : [];
    }
    function ledgerModelsFor(rangeId) {
      return modelsForUsage(usage, rangeId);
    }

    var ledgerRows = [];
    if (ledgerOpen) {
      if (!usage || !usage.ok) {
        ledgerRows.push(h('div', { key: 'nog', style: { padding: '10px', opacity: 0.7 } }, '记账还没取到'));
      } else {
        var t = usage.today || {};
        var wk = usage.week || {};
        var mo = usage.month || {};
        var st = usage.settings || {};
        var sessionBudgetValue = shownSessionBudget(st);
        var wbBudgetValue = st.wbBudget == null ? LEDGER_DEFAULTS.wbBudget : st.wbBudget;
        var wbWarnValue = st.wbWarn == null ? LEDGER_DEFAULTS.wbWarn : st.wbWarn;
        var wbSessionBudgetValue = shownWbSessionBudget(st);

        if (ledgerPage === 'settings') {
          ledgerRows.push(h('div', {
            key: 'ledger-settings',
            'data-ameth-ledger-settings': '1',
            style: { display: 'flex', flexDirection: 'column', gap: '7px', padding: '8px 4px 2px' }
          },
            ledgerNumberField('budget', '每日总饭量提醒', st.budget),
            ledgerNumberField('warn', '白饭不足提醒', st.warn),
            ledgerNumberField('sessionBudget', '每日单会话饭量', sessionBudgetValue),
            wbCredits ? ledgerNumberField('wbBudget', 'WorkBuddy 每日总饭量提醒', wbBudgetValue, '积分') : null,
            wbCredits ? ledgerNumberField('wbWarn', 'WorkBuddy 白饭不足提醒', wbWarnValue, '积分') : null,
            wbCredits ? ledgerNumberField('wbSessionBudget', 'WorkBuddy 单会话积分', wbSessionBudgetValue, '积分') : null
          ));
          if (ledgerSave.saving || ledgerSave.note) {
            ledgerRows.push(h('div', {
              key: 'ledger-save-note',
              style: {
                padding: '4px 8px 0', minHeight: '15px', lineHeight: '15px', fontSize: '10px', opacity: 0.75,
                color: ledgerSave.note.indexOf('失败') >= 0 ? '#b23b4e' : 'inherit'
              }
            }, ledgerSave.saving ? '保存中…' : ledgerSave.note));
          }
          ledgerRows.push(h('div', {
            key: 'ledger-settings-hint',
            style: { padding: '4px 8px 0', fontSize: '10px', lineHeight: '15px', opacity: 0.55 }
          }, '填 0 不提醒'));
        } else {
          // 三个时间范围卡片本身就是切换按钮；下面只列当前范围的各会话。
          ledgerRows.push(h('div', {
            key: 'stats',
            role: 'tablist',
            'aria-label': '记账统计范围',
            style: { display: 'flex', gap: '6px', padding: '4px 2px 8px' }
          },
            ledgerRangeCard('today', '今日', t.amount, t.workbuddyCredits),
            ledgerRangeCard('week', '近7天', wk.amount, wk.workbuddyCredits),
            ledgerRangeCard('month', '近30天', mo.amount, mo.workbuddyCredits)));
          ledgerRows.push(h('div', {
            key: 'ledger-groups',
            role: 'tablist',
            'aria-label': '记账分组方式',
            'data-ameth-ledger-groups': '1',
            style: { display: 'flex', gap: '4px', padding: '0 2px 7px' }
          },
            ledgerGroupTab('session', '按会话'),
            ledgerGroupTab('model', '按模型')));
          ledgerRows.push(h('div', {
            key: 'ledger-official-note',
            style: { padding: '0 3px 7px', fontSize: '9px', lineHeight: '14px', opacity: 0.5 }
          }, '金额只算大肥鱼官方 API'));

          var sessionRows = ledgerSessionsFor(ledgerRange);
          var modelRows = ledgerModelsFor(ledgerRange);
          var groupRows = ledgerGroup === 'model' ? modelRows : sessionRows;
          var rangeTotal = ledgerRange === 'week' ? wk.amount : (ledgerRange === 'month' ? mo.amount : t.amount);
          if (!groupRows.length) {
            var emptyText;
            if (ledgerGroup === 'model') {
              emptyText = !usage.models
                ? '模型统计要重启宿主，从新对话开始累计'
                : (Number(rangeTotal) > 0 ? '旧记录没有模型明细，新的对话才会分组' : '这段时间还没有模型');
            } else {
              emptyText = !usage.sessions
                ? '会话统计要重启宿主，从新对话开始累计'
                : (Number(rangeTotal) > 0 ? '旧记录没有会话号，新的对话才会分组' : '这段时间还没有会话');
            }
            ledgerRows.push(h('div', {
              key: 'sessions-empty',
              style: { padding: '5px 3px 2px', fontSize: '10px', lineHeight: '15px', opacity: 0.55 }
            }, emptyText));
          }
          if (ledgerGroup === 'model') {
            modelRows.forEach(function (row) {
              var mid = row.model || row.key || '';
              var onlyTokens = !(Number(row.amount) > 0 || Number(row.workbuddyCredits) > 0);
              ledgerRows.push(h('div', {
                key: 'model-' + mid,
                'data-ameth-ledger-model': mid,
                style: { padding: '4px 3px', borderTop: '1px solid ' + menuAccentMix(14, 'transparent') }
              },
                h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
                  h('span', { title: row.model || mid, style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '11px' } }, row.model || mid),
                  h('span', { style: { flex: '0 0 auto', fontSize: onlyTokens ? '9px' : '10px', opacity: onlyTokens ? 0.55 : 1, fontVariantNumeric: 'tabular-nums' } }, onlyTokens ? '仅 token' : ledgerValueText(row))),
                h('div', { style: { marginTop: '1px', textAlign: 'right', fontSize: '9px', opacity: 0.55, fontVariantNumeric: 'tabular-nums' } }, mTokens(row.tokens))));
            });
          } else {
            sessionRows.forEach(function (row) {
              var sid = row.sessionId || '';
              var onlyTokens = !(Number(row.amount) > 0 || Number(row.workbuddyCredits) > 0);
              ledgerRows.push(h('div', {
                key: 'session-' + sid,
                'data-ameth-ledger-session': sid,
                style: { padding: '4px 3px', borderTop: '1px solid ' + menuAccentMix(14, 'transparent') }
              },
                h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
                  h('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '11px' } }, row.title || sid),
                  h('span', { style: { flex: '0 0 auto', fontSize: onlyTokens ? '9px' : '10px', opacity: onlyTokens ? 0.55 : 1, fontVariantNumeric: 'tabular-nums' } }, onlyTokens ? '仅 token' : ledgerValueText(row))),
                h('div', { style: { marginTop: '1px', textAlign: 'right', fontSize: '9px', opacity: 0.55, fontVariantNumeric: 'tabular-nums' } }, mTokens(row.tokens))));
            });
          }
        }
      }
    }

    function money(v) {
      var n = Number(v || 0);
      return n.toFixed(2);
    }
    function ledgerValueText(row) {
      var amt = Number(row.amount) || 0;
      var credits = Number(row.workbuddyCredits) || 0;
      if (amt > 0 && credits > 0) return '¥' + money(amt) + ' · ' + wbCreditsText(credits) + ' 积分';
      if (credits > 0) return wbCreditsText(credits) + ' 积分';
      return '¥' + money(amt);
    }
    // 上一轮/账单气泡用同一套口径：官方模型报钱，WorkBuddy 报积分，两边都有就并排。
    // WorkBuddy 的免费模型上报 0 积分，这时候也照实写「0 积分」——写「¥0.00」是在骗人。
    function turnValueText(amount, credits, workbuddy) {
      var amt = Number(amount) || 0;
      var cr = Number(credits) || 0;
      if (amt > 0 && cr > 0) return '¥' + money(amt) + ' · ' + wbCreditsText(cr) + ' 积分';
      if (cr > 0) return wbCreditsText(cr) + ' 积分';
      if (amt > 0) return '¥' + money(amt);
      if (workbuddy) return '0 积分';
      return '¥' + money(amt);
    }
    // 预警气泡里的阈值：哪边过线写哪边，两边都过线才并排。
    // 没装 WorkBuddy 时 wbLimit 一直是 null，「积分」两个字不会出现。
    function warnLimitText(w) {
      var moneyLimit = (w && w.limit != null) ? Number(w.limit) : null;
      var creditsLimit = (w && w.wbLimit != null) ? Number(w.wbLimit) : null;
      var hasMoney = moneyLimit != null && isFinite(moneyLimit);
      var hasCredits = creditsLimit != null && isFinite(creditsLimit);
      if (hasMoney && hasCredits) return '¥' + money(moneyLimit) + ' · ' + wbCreditsText(creditsLimit) + ' 积分';
      if (hasCredits) return wbCreditsText(creditsLimit) + ' 积分';
      return '¥' + money(hasMoney ? moneyLimit : 0);
    }
    function mTokens(v) {
      var m = Number(v || 0) / 1000000;
      return (isFinite(m) ? m.toFixed(3) : '0.000') + 'M';
    }
    function clockText(ms) {
      if (!(ms > 0)) return '--:--:--';
      var s = Math.floor(ms / 1000);
      var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      return (h > 0 ? h + ':' : '') + (m < 10 ? '0' + m : m) + ':' + (sec < 10 ? '0' + sec : sec);
    }
    var balTop = '余额 …';
    var balSub = '';
    var peakLine = '';
    var peakLabel = '';
    var peakClock = '';
    if (bal && bal.ok) {
      balTop = '余额 ¥' + money(bal.balance) + (bal.source === 'apikey' ? ' · Key' : ' · 账号');
      balSub = '赠金 ' + money(bal.bonus) + ' · 充值 ' + money(bal.recharge);
      if (bal.updatedAt) {
        var d0 = new Date(bal.updatedAt);
        balSub += ' · ' + (d0.getHours() < 10 ? '0' : '') + d0.getHours() + ':' + (d0.getMinutes() < 10 ? '0' : '') + d0.getMinutes();
      }
      if (typeof bal.peak === 'boolean' && bal.nextChangeAt) {
        var left = bal.nextChangeAt * 1000 - tickState[0];
        peakLabel = (bal.peak ? '高峰时段' : '空闲时段') + ' · 距切换';
        peakClock = clockText(left);
        peakLine = peakLabel + ' ' + peakClock;
      }
    } else if (bal && bal.error) {
      balTop = '余额 ' + bal.error;
    }
    var lastLine = last ? ('上一轮 ' + turnValueText(last.amount, last.credits, last.workbuddy) + ' · ' + mTokens(last.tokens)) : '上一轮 —';

    // 余额卡的尺寸和字号都乘当前档位，换挡时整张卡跟着人物一起变。
    function balPx(v) { return (v * scale).toFixed(1) + 'px'; }
    function balFont(v) { return Math.round(v * scale) + 'px'; }
    // 小人模式右侧的余额卡：box04 的下半部分是空的，文字只压在下半部分。
    // 背景板再缩 0.9；字号保持原样，只收紧文字区的上下留白。
    var BAL_PLATE = 0.9;
    var BAL_W = Math.round(228 * 0.75 * scale * BAL_PLATE);
    var BAL_H = Math.round(303 * 0.75 * scale * BAL_PLATE);
    var balanceAmountText = '…';
    if (bal && bal.ok) {
      balanceAmountText = '¥' + money(bal.balance);
    } else if (bal && bal.error) {
      balanceAmountText = '—';
    }
    var balanceTodayText = (usage && usage.today) ? ('今日已用 ¥' + money(usage.today.amount)) : '今日已用 —';
    var balancePeakLabel = peakLabel || '峰谷切换 —';
    var balancePeakClock = peakClock;
    var balanceLeft;
    // 按钮栏收起后 switchLeft 会变成 undefined；用上一次的矩形，余额卡才不会跳位置。
    var railGeom = (typeof switchLeft === 'number') ? { left: switchLeft, width: railW } : railGeomRef.current;
    var railOnRight = !!railGeom && railGeom.left > charLeft;
    if (railOnRight) balanceLeft = railGeom.left + railGeom.width + charGap;
    else balanceLeft = charRight + charGap;
    if (balanceLeft + BAL_W > vpNow.w - 8) {
      if (railOnRight) balanceLeft = charLeft - BAL_W - charGap;
      else if (railGeom) balanceLeft = railGeom.left - BAL_W - charGap;
    }
    if (balanceLeft < 8) balanceLeft = charRight + charGap;
    balanceLeft = Math.round(clampNum(balanceLeft, 8, Math.max(8, vpNow.w - BAL_W - 8)));
    var balanceTop = Math.round(clampNum(charTop, 8, Math.max(8, vpNow.h - BAL_H - 8)));
    // 对话框和余额卡都可见时，后触发的盖在上面。
    var bubbleOnTop = bubbleLayerRef.current >= balanceLayerRef.current;
    var bubbleZ = bubbleOnTop ? 61 : 60;
    var balanceZ = bubbleOnTop ? 60 : 61;
    // 余额卡只跟 2 秒计时器走：鼠标移开后不提前收起。
    var balanceCard = (balanceVisible && mode === 'chibi' &&
      !pickerOpen && !ledgerOpen && !actionOpen) ? h('div', {
      key: 'balance-card-' + balanceEpoch,
      'data-ameth-balance-card': '1',
      style: {
        position: 'fixed',
        left: balanceLeft + 'px',
        top: balanceTop + 'px',
        width: BAL_W + 'px',
        height: BAL_H + 'px',
        backgroundImage: 'url("' + assetURLs('ui/balance-box.png')[0] + '")',
        backgroundSize: '100% 100%',
        backgroundRepeat: 'no-repeat',
        pointerEvents: 'none',
        filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.35))',
        animation: 'ameth-balance-fade ' + (BALANCE_VISIBLE_MS / 1000) + 's ease-in-out both',
        zIndex: balanceZ
      }
    },
      h('div', {
        key: 'balance-copy',
        style: {
          position: 'absolute', left: balPx(12), right: balPx(12), top: '50%', bottom: balPx(6),
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          color: '#5b4433', fontSize: balFont(10), lineHeight: 1.35, textAlign: 'center',
          textShadow: '0 1px 0 rgba(255,255,255,0.8)'
        }
      },
        h('div', { key: 'blabel', style: { fontSize: balFont(10), letterSpacing: balPx(2), opacity: 0.6 } }, '余额'),
        h('div', { key: 'bamount', style: { fontSize: balFont(23), fontWeight: 700, lineHeight: 1.1, color: THEME_ACCENT, marginTop: balPx(1) } }, balanceAmountText),
        h('div', { key: 'btoday', style: { fontSize: balFont(10), opacity: 0.75, marginTop: balPx(4) } }, balanceTodayText),
        h('div', { key: 'bpeak-label', style: { fontSize: balFont(13), marginTop: balPx(3), fontWeight: 600, color: peakLabel ? (bal && bal.peak ? '#b24a62' : '#3f7a62') : '#8a7a68' } }, balancePeakLabel),
        balancePeakClock ? h('div', { key: 'bpeak-clock', style: { fontSize: balFont(13), fontWeight: 600, lineHeight: 1.2, color: bal && bal.peak ? '#b24a62' : '#3f7a62' } }, balancePeakClock) : null
      )
    ) : null;

    // 立绘模式：box01 的宽幅板压在角色下半身，文字放在右半部。
    // 背景板再缩 0.9（累计 0.46656）；文字大小保持 0.81。
    var STILL_BAL_PLATE = 0.64 * 0.9 * 0.9 * 0.9;
    var STILL_BAL_TEXT = 0.9 * 0.9;
    function stillBalPx(v) { return (v * scale * STILL_BAL_TEXT).toFixed(1) + 'px'; }
    function stillBalFont(v) { return Math.round(v * scale * STILL_BAL_TEXT) + 'px'; }
    var STILL_BAL_W = Math.round(634 * scale * STILL_BAL_PLATE);
    var STILL_BAL_H = Math.round(208 * scale * STILL_BAL_PLATE);
    var stillBalanceLeft = Math.round(clampNum(
      charCx - STILL_BAL_W / 2,
      8,
      Math.max(8, vpNow.w - STILL_BAL_W - 8)
    ));
    var stillBalanceTop = Math.round(clampNum(
      charBottom - STILL_BAL_H - 8,
      8,
      Math.max(8, vpNow.h - STILL_BAL_H - 8)
    ));
    var stillBalanceCard = (balanceVisible && mode === 'still' &&
      !pickerOpen && !ledgerOpen && !actionOpen) ? h('div', {
      key: 'still-balance-card-' + balanceEpoch,
      'data-ameth-still-balance': '1',
      style: {
        position: 'fixed',
        left: stillBalanceLeft + 'px',
        top: stillBalanceTop + 'px',
        width: STILL_BAL_W + 'px',
        height: STILL_BAL_H + 'px',
        backgroundImage: 'url("' + assetURLs('ui/balance-wide.png')[0] + '")',
        backgroundSize: '100% 100%',
        backgroundRepeat: 'no-repeat',
        pointerEvents: 'none',
        filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.35))',
        animation: 'ameth-balance-fade ' + (BALANCE_VISIBLE_MS / 1000) + 's ease-in-out both',
        zIndex: balanceZ
      }
    },
      h('div', {
        key: 'still-balance-copy',
        style: {
          position: 'absolute', left: '52%', right: stillBalPx(18), top: stillBalPx(9), bottom: stillBalPx(9),
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          color: '#5b4433', fontSize: stillBalFont(10), lineHeight: 1.35, textAlign: 'center',
          textShadow: '0 1px 0 rgba(255,255,255,0.8)',
          transform: 'translateX(' + stillBalPx(23 * 1) + ')'
        }
      },
        h('div', { key: 'sblabel', style: { fontSize: stillBalFont(10), letterSpacing: stillBalPx(2), opacity: 0.6 } }, '余额'),
        h('div', { key: 'sbamount', style: { fontSize: stillBalFont(23), fontWeight: 700, lineHeight: 1.1, color: THEME_ACCENT, marginTop: stillBalPx(1) } }, balanceAmountText),
        h('div', { key: 'sbtoday', style: { fontSize: stillBalFont(10), opacity: 0.75, marginTop: stillBalPx(6) } }, balanceTodayText),
        h('div', { key: 'sbpeak-label', style: { fontSize: stillBalFont(13), marginTop: stillBalPx(5), fontWeight: 600, color: peakLabel ? (bal && bal.peak ? '#b24a62' : '#3f7a62') : '#8a7a68' } }, balancePeakLabel),
        balancePeakClock ? h('div', { key: 'sbpeak-clock', style: { fontSize: stillBalFont(13), fontWeight: 600, lineHeight: 1.2, color: bal && bal.peak ? '#b24a62' : '#3f7a62' } }, balancePeakClock) : null
      )
    ) : null;

    // 小人模式和立绘共用同一套对话框状态，只是换成白色气泡板。
    // 板子按人物实测高度走；1.1 倍是让近方形的气泡里字不显局促。
    // bubble-white-solid.png 168×178：白底只到 y≈150，下面还有三角形的尾巴。
    // 默认放人物头顶，文字区上 3%、下 16%；头顶放不下就放到人物下方，
    // 把板子旋转 180° 让尾巴朝上，文字区上下对调避开尾巴。
    var CHIBI_BUBBLE_PLATE = 0.72 * 1.1;
    // 点击/待机只有一句，板子高度压到约八成，行距也收一档，免得留出太多空白。
    var CHIBI_CHAT_PLATE = 0.85;
    var chibiChatOnly = !!bubbleChat && !bubbleBill && !bubbleApproval && !bubbleFailure && !bubbleWarn;
    var chibiBubbleW = Math.round(CHAR_H * CHIBI_BUBBLE_PLATE);
    var chibiBubbleH = Math.round(chibiBubbleW * (chibiChatOnly ? CHIBI_CHAT_PLATE : 178 / 168));
    var chibiBubbleGap = Math.round(8 * scale);
    // 字号跟着板子宽度走，不跟人物高度走；换像素比、换档时字和板的比例才一致。
    // 再统一乘 0.8 收一档，长句和账单才不会顶到白板边缘。
    var CHIBI_BUBBLE_FONT_SCALE = 0.8;
    var chibiBubbleBaseFont = Math.max(10, Math.round(chibiBubbleW * 0.15));
    function chibiBubbleFont(v) { return Math.max(8, Math.round(chibiBubbleBaseFont * v / 14 * CHIBI_BUBBLE_FONT_SCALE)); }
    function chibiBubblePx(v) { return (v * chibiBubbleW / 100).toFixed(1) + 'px'; }
    var chibiBubbleLeft = Math.round(clampNum(
      charCx - chibiBubbleW / 2,
      8,
      Math.max(8, vpNow.w - chibiBubbleW - 8)
    ));
    var chibiBubbleBelow = false;
    var chibiBubbleTop = Math.round(charTop - chibiBubbleH - chibiBubbleGap);
    if (chibiBubbleTop < 8) {
      chibiBubbleBelow = true;
      chibiBubbleTop = Math.round(clampNum(
        charBottom + chibiBubbleGap,
        8,
        Math.max(8, vpNow.h - chibiBubbleH - 8)
      ));
    }
    var chibiBubble = ((bubbleBill || bubbleApproval || bubbleFailure || bubbleWarn || bubbleChat) &&
      mode === 'chibi' && !!unitId && !busy && !err &&
      !pickerOpen && !ledgerOpen && !actionOpen) ? h('div', {
      key: 'chibi-bubble-' + bubbleEpoch,
      'data-ameth-chibi-bubble': '1',
      style: {
        '--ameth-board-accent': bubbleAccent || undefined,
        position: 'fixed',
        left: chibiBubbleLeft + 'px',
        top: chibiBubbleTop + 'px',
        width: chibiBubbleW + 'px',
        height: chibiBubbleH + 'px',
        pointerEvents: 'none',
        filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.35))',
        animation: bubbleAuto
          ? 'ameth-bubble-bill ' + (TURN_BUBBLE_MS / 1000) + 's ease-in-out both'
          : 'ameth-bubble-in 220ms ease-out both',
        zIndex: bubbleZ
      }
    },
      // 只让白板透到 80%，字保持实色；整块一起透会把字也洗灰。
      h('div', {
        key: 'chibi-bubble-plate',
        'data-ameth-chibi-bubble-plate': '1',
        style: {
          position: 'absolute', left: 0, top: 0, right: 0, bottom: 0,
          backgroundImage: 'url("' + assetURLs('ui/bubble-white-solid.png')[0] + '")',
          backgroundSize: '100% 100%',
          backgroundRepeat: 'no-repeat',
          opacity: 0.8,
          transform: chibiBubbleBelow ? 'rotate(180deg)' : 'none'
        }
      }),
      h('div', {
        key: 'chibi-bubble-text',
        'data-ameth-chibi-bubble-text': '1',
        style: {
          position: 'absolute', left: '9%', right: '9%',
          top: chibiBubbleBelow ? '16%' : '3%', bottom: chibiBubbleBelow ? '3%' : '16%',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: '#6b4a2e', fontFamily: BOARD_FONT, fontSize: chibiBubbleFont(14) + 'px', lineHeight: 1.45,
          fontWeight: 500, letterSpacing: chibiBubblePx(0.4), textAlign: 'center',
          textShadow: '0 1px 0 rgba(255,255,255,0.9)',
          whiteSpace: 'pre-wrap', overflow: 'hidden'
        }
      },
        bubbleFailure ? h('div', {
          key: 'failure',
          style: {
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: chibiBubblePx(1.5), lineHeight: 1.2, width: '100%', minWidth: 0
          }
        },
          h('div', { key: 'failure-title', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleFailure.title),
          h('div', { key: 'failure-state', style: { fontSize: chibiBubbleFont(13), fontWeight: 600, color: BUBBLE_FIXED_TEXT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'nowrap' } }, FAILURE_STOP_TEXT),
          bubbleFailure.line ? h('div', { key: 'failure-label', style: { fontSize: chibiBubbleFont(13), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleFailure.line) : null
        ) : bubbleApproval ? h('div', {
          key: 'approval',
          style: {
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: chibiBubblePx(1.5), lineHeight: 1.2, width: '100%', minWidth: 0
          }
        },
          h('div', { key: 'approval-title', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleApproval.title),
          h('div', { key: 'approval-state', style: { fontSize: chibiBubbleFont(13), fontWeight: 600, color: BUBBLE_FIXED_TEXT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'nowrap' } }, bubbleApproval.kind === 'question' ? QUESTION_WAIT_TEXT : APPROVAL_WAIT_TEXT),
          bubbleApproval.line ? h('div', { key: 'approval-line', style: { fontSize: chibiBubbleFont(13), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleApproval.line) : null
        ) : bubbleBill ? h('div', {
          key: 'bill',
          style: {
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: chibiBubblePx(1), lineHeight: 1.15, width: '100%', minWidth: 0
          }
        },
          h('div', { key: 'bill-label', style: { fontSize: chibiBubbleFont(10), fontWeight: 700, color: THEME_ACCENT, opacity: 0.9, whiteSpace: 'nowrap' } }, '上一轮对话用了'),
          h('div', { key: 'bill-amount', style: { fontSize: chibiBubbleFont(22), fontWeight: 800, color: THEME_ACCENT, lineHeight: 1.0, whiteSpace: 'nowrap' } }, turnValueText(bubbleBill.amount, bubbleBill.credits, bubbleBill.workbuddy)),
          h('div', { key: 'bill-tokens', style: { fontSize: chibiBubbleFont(10), color: THEME_ACCENT, opacity: 0.65, letterSpacing: chibiBubblePx(0.3), whiteSpace: 'nowrap' } }, mTokens(bubbleBill.tokens) + ' tokens'),
          h('div', { key: 'bill-session', style: { display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: chibiBubblePx(2), width: '100%', minWidth: 0 } },
            h('span', { key: 'bill-session-title', style: { fontSize: chibiBubbleFont(11), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, maxWidth: '62%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, bubbleBill.title),
            h('span', { key: 'bill-session-done', style: { fontSize: chibiBubbleFont(10), fontWeight: 500, color: BUBBLE_FIXED_TEXT, lineHeight: 1.2, flexShrink: 0 } }, '已完成')
          ),
          bubbleBill.line ? h('div', { key: 'bill-title', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, letterSpacing: chibiBubblePx(0.4), whiteSpace: 'normal', wordBreak: 'break-word', maxWidth: '100%', textAlign: 'center' } }, bubbleBill.line) : null
        ) : bubbleWarn ? h('div', {
          key: 'warn',
          style: {
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            gap: chibiBubblePx(1.5), lineHeight: 1.2, width: '100%', minWidth: 0
          }
        },
          bubbleWarn.kind === 'session' ? h('div', {
            key: 'warn-session',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-session-title', style: { fontSize: chibiBubbleFont(13), fontWeight: 700, color: THEME_ACCENT, maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleWarn.title),
            h('div', { key: 'warn-session-label', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '饭量超过 ' + warnLimitText(bubbleWarn) + ' 啦'),
            bubbleWarn.line ? h('div', { key: 'warn-session-pig', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          ) : bubbleWarn.kind === 'balance' ? h('div', {
            key: 'warn-balance',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-balance-title', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '白饭已不足 ' + warnLimitText(bubbleWarn)),
            bubbleWarn.line ? h('div', { key: 'warn-balance-label', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          ) : h('div', {
            key: 'warn-today',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-today-label', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '今天饭量超过 ' + warnLimitText(bubbleWarn) + ' 啦'),
            bubbleWarn.line ? h('div', { key: 'warn-today-pig', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          )
        ) : bubbleChat ? h('div', {
          key: 'chat',
          'data-ameth-chibi-chat': '1',
          style: {
            fontSize: chibiBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT,
            lineHeight: 1.35, letterSpacing: chibiBubblePx(0.4)
          }
        }, bubbleChat) : null)
    ) : null;

    // 立绘模式：bubble_wide 宽幅对话框压在人物下半身，尾巴朝上；和余额卡同一位置，余额卡浮在它上面。
    // bubble-wide.png 594×227：内区约 y=52..220，顶部尖角占掉 52px；
    // 所以文字区上 23px、下 3px，按内区中心排，不再按整张图的中心。
    var STILL_BUBBLE_PLATE = 0.45;
    function stillBubblePx(v) { return (v * scale).toFixed(1) + 'px'; }
    function stillBubbleFont(v) { return Math.round(v * scale) + 'px'; }
    var STILL_BUBBLE_W = Math.round(594 * scale * STILL_BUBBLE_PLATE);
    var STILL_BUBBLE_H = Math.round(227 * scale * STILL_BUBBLE_PLATE);
    var stillBubbleLift = Math.round(20 * scale);
    var stillBubbleLeft = Math.round(clampNum(
      charCx - STILL_BUBBLE_W / 2,
      8,
      Math.max(8, vpNow.w - STILL_BUBBLE_W - 8)
    ));
    var stillBubbleTop = Math.round(clampNum(
      charBottom - STILL_BUBBLE_H - 8 - stillBubbleLift,
      8,
      Math.max(8, vpNow.h - STILL_BUBBLE_H - 8)
    ));
    var stillBubble = ((bubbleBill || bubbleApproval || bubbleFailure || bubbleWarn || bubbleChat) && mode === 'still' && stillId && !busy && !err &&
      !pickerOpen && !ledgerOpen && !actionOpen) ? h('div', {
      key: 'still-bubble-' + bubbleEpoch,
      'data-ameth-still-bubble': '1',
      style: {
        '--ameth-board-accent': bubbleAccent || undefined,
        position: 'fixed',
        left: stillBubbleLeft + 'px',
        top: stillBubbleTop + 'px',
        width: STILL_BUBBLE_W + 'px',
        height: STILL_BUBBLE_H + 'px',
        pointerEvents: 'none',
        filter: 'drop-shadow(0 10px 22px rgba(0,0,0,0.35))',
        animation: bubbleAuto
          ? 'ameth-bubble-bill ' + (TURN_BUBBLE_MS / 1000) + 's ease-in-out both'
          : 'ameth-bubble-in 220ms ease-out both',
        zIndex: bubbleZ
      }
    },
      h('div', {
        key: 'still-bubble-plate',
        'data-ameth-still-bubble-plate': '1',
        style: {
          position: 'absolute', left: 0, top: 0, right: 0, bottom: 0,
          backgroundImage: 'url("' + assetURLs('ui/bubble-wide.png')[0] + '")',
          backgroundSize: '100% 100%',
          backgroundRepeat: 'no-repeat',
          opacity: 1
        }
      }),
      h('div', {
        key: 'still-bubble-text',
        style: {
          position: 'absolute',
          left: stillBubblePx(26), right: stillBubblePx(26),
          top: stillBubblePx(23), bottom: stillBubblePx(3),
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: '#6b4a2e', fontFamily: BOARD_FONT, fontSize: stillBubbleFont(14), lineHeight: 1.55,
          fontWeight: 500, letterSpacing: stillBubblePx(0.4), textAlign: 'center',
          textShadow: '0 1px 0 rgba(255,255,255,0.9)',
          whiteSpace: 'pre-wrap', overflow: 'hidden'
        }
      }, bubbleFailure ? h('div', {
        key: 'failure',
        style: {
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: stillBubblePx(3), lineHeight: 1.2, width: '100%'
        }
      },
        h('div', { key: 'failure-title', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleFailure.title),
        h('div', { key: 'failure-state', style: { fontSize: stillBubbleFont(14), fontWeight: 600, color: BUBBLE_FIXED_TEXT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'nowrap' } }, FAILURE_STOP_TEXT),
        bubbleFailure.line ? h('div', { key: 'failure-label', style: { fontSize: stillBubbleFont(13), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleFailure.line) : null
      ) : bubbleApproval ? h('div', {
        key: 'approval',
        style: {
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: stillBubblePx(3), lineHeight: 1.2, width: '100%'
        }
      },
        h('div', { key: 'approval-title', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleApproval.title),
        h('div', { key: 'approval-state', style: { fontSize: stillBubbleFont(14), fontWeight: 600, color: BUBBLE_FIXED_TEXT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'nowrap' } }, bubbleApproval.kind === 'question' ? QUESTION_WAIT_TEXT : APPROVAL_WAIT_TEXT),
        bubbleApproval.line ? h('div', { key: 'approval-line', style: { fontSize: stillBubbleFont(13), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleApproval.line) : null
      ) : bubbleBill ? h('div', {
        key: 'bill',
        style: {
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: stillBubblePx(1.5), lineHeight: 1.2, width: '100%'
        }
      },
        h('div', { key: 'bill-cost', style: { display: 'flex', alignItems: 'baseline', gap: stillBubblePx(6), whiteSpace: 'nowrap' } },
          h('span', { key: 'bill-label', style: { fontSize: stillBubbleFont(12), fontWeight: 700, color: THEME_ACCENT, opacity: 0.9 } }, '上一轮对话用了'),
          h('span', { key: 'bill-amount', style: { fontSize: stillBubbleFont(18), fontWeight: 800, color: THEME_ACCENT, lineHeight: 1.05 } }, turnValueText(bubbleBill.amount, bubbleBill.credits, bubbleBill.workbuddy))
        ),
        h('div', { key: 'bill-tokens', style: { fontSize: stillBubbleFont(10), color: THEME_ACCENT, opacity: 0.65, letterSpacing: stillBubblePx(0.3) } }, mTokens(bubbleBill.tokens) + ' tokens'),
        h('div', { key: 'bill-session', style: { display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: stillBubblePx(5), width: '100%', minWidth: 0 } },
          h('span', { key: 'bill-session-title', style: { fontSize: stillBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, maxWidth: stillBubblePx(145), minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, bubbleBill.title),
          h('span', { key: 'bill-session-done', style: { fontSize: stillBubbleFont(14), fontWeight: 500, color: BUBBLE_FIXED_TEXT, lineHeight: 1.2, flexShrink: 0 } }, '已完成')
        ),
        bubbleBill.line ? h('div', { key: 'bill-title', style: { fontSize: stillBubbleFont(13), fontWeight: 500, color: BUBBLE_ACCENT, letterSpacing: stillBubblePx(0.6), maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleBill.line) : null
      ) : bubbleWarn ? h('div', {
        key: 'warn',
        style: {
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: stillBubblePx(3), lineHeight: 1.2, width: '100%'
        }
      },
        bubbleWarn.kind === 'session' ? h('div', {
          key: 'warn-session',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-session-line', style: { display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: stillBubblePx(5), width: '100%', minWidth: 0 } },
            h('span', { key: 'warn-session-title', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, maxWidth: stillBubblePx(65), minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleWarn.title),
            h('span', { key: 'warn-session-label', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, flexShrink: 0, whiteSpace: 'nowrap' } }, '饭量超过 ' + warnLimitText(bubbleWarn) + ' 啦')
          ),
          bubbleWarn.line ? h('div', { key: 'warn-session-pig', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        ) : bubbleWarn.kind === 'balance' ? h('div', {
          key: 'warn-balance',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-balance-title', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, whiteSpace: 'nowrap' } }, '白饭已不足 ' + warnLimitText(bubbleWarn)),
          bubbleWarn.line ? h('div', { key: 'warn-balance-label', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        ) : h('div', {
          key: 'warn-today',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-today-label', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, whiteSpace: 'nowrap' } }, '今天饭量超过 ' + warnLimitText(bubbleWarn) + ' 啦'),
          bubbleWarn.line ? h('div', { key: 'warn-today-pig', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        )
      ) : bubbleChat ? h('div', {
        key: 'chat',
        'data-ameth-still-chat': '1',
        style: {
          fontSize: stillBubbleFont(18), fontWeight: 500, color: BUBBLE_ACCENT,
          lineHeight: 1.55, letterSpacing: stillBubblePx(0.4)
        }
      }, bubbleChat) : null)
    ) : null;

    // 状态印章：只跟着现有的状态气泡出现，不另开计时器。
    // 失败 LOSE、余额不足 SOLD OUT、饭量预警 CRITICAL、权限申请 開花可能；
    // 失败/饭量/权限用和会话完成同向的入场（立绘从顶部落、小人从底部升）；
    // 余额不足不移动，只在原定位置从超大尺寸快速收缩到当前大小；
    // 四种都先大后收，稳住后随气泡一起收走。
    var statusOverlay = null;
    var statusKind = bubbleFailure ? 'failure'
      : (bubbleWarn && bubbleWarn.kind === 'balance' ? 'balance'
      : (bubbleWarn ? 'warn' : (bubbleApproval ? 'approval' : '')));
    if (statusKind && !busy && !err && !pickerOpen && !ledgerOpen && !actionOpen &&
      ((mode === 'still' && stillId) || (mode === 'chibi' && unitId))) {
      var statusCharW = Math.max(1, charRight - charLeft);
      var statusCharH = Math.max(1, charBottom - charTop);
      var statusW = 0;
      var statusH = 0;
      var statusLeft = 0;
      var statusTop = 0;
      var statusRot = 0;
      var statusSrc = '';
      var statusAlt = '';
      var statusAnim = 'ameth-status-fall';
      var statusScaleAnim = 'ameth-status-in';
      var statusMs = TURN_BUBBLE_MS;
      if (statusKind === 'failure') {
        statusW = Math.round(clampNum(statusCharW * 0.42, 72, 150) * OVERLAY_SHRINK);
        statusH = Math.max(16, Math.round(statusW * 52 / 127));
        statusRot = -7;
        statusSrc = assetURLs('ui/common/p306_127x52.png')[0];
        statusAlt = 'LOSE';
        statusLeft = charCx - statusW / 2;
        statusTop = charTop + statusCharH * (mode === 'still' ? 0.44 : 0.60);
      } else if (statusKind === 'balance') {
        statusW = Math.round(clampNum(statusCharW * 0.52, 96, 190) * OVERLAY_SHRINK);
        statusH = Math.max(18, Math.round(statusW * 117 / 161));
        statusRot = -11;
        statusSrc = assetURLs('ui/common/p631_161x117.png')[0];
        statusAlt = 'SOLD OUT';
        statusScaleAnim = 'ameth-status-balance';
        statusLeft = charCx - statusW / 2;
        statusTop = charTop + statusCharH * (mode === 'still' ? 0.32 : 0.48);
      } else if (statusKind === 'warn') {
        statusW = Math.round(clampNum(
          statusCharW * (mode === 'still' ? 0.52 : 0.50),
          mode === 'still' ? 120 : 96,
          mode === 'still' ? 220 : 180
        ) * OVERLAY_SHRINK);
        statusH = Math.max(14, Math.round(statusW * 37 / 160));
        statusRot = -4;
        statusSrc = assetURLs('ui/battle/p077_160x37.png')[0];
        statusAlt = 'CRITICAL';
        statusLeft = charCx - statusW / 2;
        statusTop = charTop + statusCharH * (mode === 'still' ? 0.46 : 0.44);
      } else {
        statusW = Math.round(clampNum(
          statusCharW * (mode === 'still' ? 0.34 : 0.30),
          mode === 'still' ? 88 : 72,
          mode === 'still' ? 144 : 120
        ) * OVERLAY_SHRINK);
        statusH = Math.max(12, Math.round(statusW * 24 / 78));
        statusRot = 5;
        statusSrc = assetURLs('ui/common/p207_78x24.png')[0];
        statusAlt = '開花可能';
        statusLeft = charCx + statusCharW * 0.18;
        statusTop = charTop + statusCharH * (mode === 'still' ? 0.14 : 0.10);
      }
      statusLeft = Math.round(clampNum(statusLeft, 8, Math.max(8, vpNow.w - statusW - 8)));
      statusTop = Math.round(clampNum(statusTop, 8, Math.max(8, vpNow.h - statusH - 8)));
      var statusFrom = statusKind === 'balance' ? 0 : (mode === 'still'
        ? -Math.ceil(statusTop + statusH + 8)
        : Math.ceil(vpNow.h - statusTop + 8));
      // 外层只做位移和淡入淡出，内层只做缩放；入场位移保持单段，不会在关键帧接缝处顿一下。
      statusOverlay = h('div', {
        key: 'status-' + statusKind + '-' + bubbleEpoch,
        'data-ameth-status': statusKind,
        style: {
          position: 'fixed',
          left: (statusLeft + statusW / 2) + 'px',
          top: (statusTop + statusH / 2) + 'px',
          width: statusW + 'px',
          height: statusH + 'px',
          pointerEvents: 'none',
          userSelect: 'none',
          zIndex: 59,
          transform: 'translate(-50%, -50%)',
          transformOrigin: '50% 50%',
          willChange: 'transform, opacity',
          '--ameth-status-from': statusFrom + 'px',
          '--ameth-status-rot': statusRot + 'deg',
          animation: statusAnim + ' ' + (statusMs / 1000) + 's ' +
            (mode === 'still' ? 'cubic-bezier(.3,.6,.4,1)' : 'cubic-bezier(.2,.7,.3,1)') + ' both'
        }
      },
        h('img', {
          key: 'status-image',
          src: statusSrc,
          alt: statusAlt,
          draggable: false,
          style: {
            display: 'block',
            width: '100%',
            height: '100%',
            transformOrigin: '50% 50%',
            willChange: 'transform',
            animation: statusScaleAnim + ' ' + (statusMs / 1000) + 's ' +
              (mode === 'still' ? 'cubic-bezier(.3,.6,.4,1)' : 'cubic-bezier(.2,.7,.3,1)') + ' both'
          }
        })
      );
    }

    // 会话完成横幅：小人从屏幕底部升到人物中部，立绘从屏幕顶部落到中部。
    // 横幅只负责演出，pointer-events 关掉，不挡拖拽和菜单。
    var completeOverlay = null;
    if (completeOn && !busy && !err && ((mode === 'still' && stillId) || (mode === 'chibi' && unitId))) {
      var charW = Math.max(1, charRight - charLeft);
      var completeW = mode === 'still'
        ? Math.round(clampNum(charW * 0.58, 160, 280) * OVERLAY_SHRINK)
        : Math.round(clampNum(charW * 0.78, 96, 180) * OVERLAY_SHRINK);
      var completeH = Math.max(14, Math.round(completeW * 25 / 163));
      var completeTarget = charTop + (charBottom - charTop) * (mode === 'still' ? 0.44 : 0.47);
      var completeTop = Math.round(clampNum(
        completeTarget,
        completeH / 2 + 8,
        Math.max(completeH / 2 + 8, vpNow.h - completeH / 2 - 8)
      ));
      var completeLeft = Math.round(clampNum(
        charCx,
        completeW / 2 + 8,
        Math.max(completeW / 2 + 8, vpNow.w - completeW / 2 - 8)
      ));
      var completeFrom = mode === 'still'
        ? -Math.ceil(completeTop + completeH / 2 + 8)
        : Math.ceil(vpNow.h - completeTop + completeH / 2 + 8);
      var completeBounce = mode === 'still' ? -Math.max(8, Math.round(completeH * 0.55)) : 0;
      completeOverlay = h('img', {
        key: 'complete-' + completeEpoch,
        'data-ameth-complete': '1',
        src: assetURLs('ui/common/p629_163x25.png')[0],
        alt: 'COMPLETE!',
        draggable: false,
        style: {
          position: 'fixed',
          left: completeLeft + 'px',
          top: completeTop + 'px',
          width: completeW + 'px',
          height: completeH + 'px',
          pointerEvents: 'none',
          userSelect: 'none',
          zIndex: 58,
          willChange: 'transform, opacity',
          filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.3))',
          '--ameth-complete-from': completeFrom + 'px',
          '--ameth-complete-bounce': completeBounce + 'px',
          animation: (mode === 'still' ? 'ameth-complete-still' : 'ameth-complete-chibi') + ' ' +
            (COMPLETE_MS / 1000) + 's ' +
            (mode === 'still' ? 'cubic-bezier(.3,.6,.4,1)' : 'cubic-bezier(.2,.7,.3,1)') + ' both'
        }
      });
    }

    // 换挡 = 按新尺寸整场重启加载，不在同一次加载里就地调大小。
    // 注意不能等下一次渲染：boot 闭包里的 CHAR_H 还是旧档位的，必须把新值算好传进去。
    function setSizeTier(t) {
      if (!t) return;
      // 外部窗换档：先持久化新档位，再让 host 关掉旧窗按新档位冷启动。
      // 原地 resize 会让 contentBox/footBottom 在新旧档测量时序里交错，底部下界随档位漂移。
      if (external && window.amethExternal && typeof window.amethExternal.restart === 'function') {
        setScale(t.scale);
        writeJSON(SIZE_KEY, t.scale);
        var flushP = (typeof window.__amethExternalFlush === 'function') ? window.__amethExternalFlush() : null;
        var doRestart = function () {
          try {
            var rp = window.amethExternal.restart();
            if (rp && typeof rp.catch === 'function') rp.catch(function () {});
          } catch (e) {}
        };
        if (flushP && typeof flushP.then === 'function') flushP.then(doRestart, doRestart);
        else doRestart();
        return;
      }
      setScale(t.scale);
      writeJSON(SIZE_KEY, t.scale);
      anchorRef.current = captureAnchor();
      var dprL = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      if (mode === 'still') {
        busyBodyHRef.current = Math.round((STILL_BASE_PHYS / dprL) * t.scale);
        var stH2 = Math.round((STILL_BASE_PHYS / dprL) * t.scale);
        var boxSs = stillBox(stH2, stillAspect > 0.3 && stillAspect < 3 ? stillAspect : STILL_ASPECT);
        boot(unitsState[0], {
          mode: 'still',
          still: stillId,
          charH: stH2,
          w: boxSs.w,
          h: boxSs.h,
          anchor: boxSs.anchor,
          stillPad: boxSs.pad
        });
        return;
      }
      var ch2 = Math.round((CHIBI_BASE_PHYS / dprL) * t.scale);
      busyBodyHRef.current = ch2;
      var boxS = chibiBox(ch2, chibiAspect);
      boot(unitsState[0], {
        charH: ch2,
        w: boxS.w,
        h: boxS.h,
        anchor: 1 - ch2 / (2 * boxS.h),
        anchorX: boxS.anchorX
      });
    }

    // ---------- 独立菜单共用皮肤 ----------
    // 位置、宽度、高度由三个独立菜单各自覆盖。
    // 菜单色调跟着插件主题的强调色走；主题关掉时退回宿主的业务主色。
    var MENU_ACCENT = 'var(--pcr-accent, var(--dsw-alias-state-business-primary, #7c4bd8))';
    function menuAccentMix(pct, rest) {
      return 'color-mix(in srgb, var(--ameth-menu-accent) ' + pct + '%, ' + rest + ')';
    }
    var menuTitleStyle = { fontWeight: 600, letterSpacing: '1px', color: menuAccentMix(58, '#2f2538') };
    var menuRule = '1px solid ' + menuAccentMix(30, 'transparent');
    var subStyle = {
      position: 'fixed',
      display: 'flex',
      flexDirection: 'column',
      '--ameth-menu-accent': MENU_ACCENT,
      backgroundColor: menuAccentMix(10, 'rgba(255,255,255,0.72)'),
      backgroundImage: 'url("' + assetURLs('ui/menu-wide.png')[0] + '")',
      backgroundSize: '100% 100%',
      backgroundRepeat: 'no-repeat',
      borderRadius: '12px',
      boxShadow: '0 14px 30px rgba(35,28,48,0.32)',
      color: '#4a4157',
      fontSize: '12px',
      pointerEvents: 'auto',
      overflow: 'hidden',
      boxSizing: 'border-box',
      padding: '13px 12px 12px',
      zIndex: 61
    };

    // ---------- 独立角色菜单 ----------
    // 与记账/动作菜单共用一套皮肤；打开时清空搜索、展开当前组、滚到所选。
    var PICKER_W = 236;
    var PICKER_H = Math.min(360, Math.max(220, vpNow.h - 16));
    // 优先贴在人物左侧，左边放不下再翻到右侧；上下与人物顶部对齐。
    var pickerLeft = Math.round(charLeft - PICKER_W - charGap);
    if (pickerLeft < 8) pickerLeft = Math.round(charRight + charGap);
    pickerLeft = Math.round(clampNum(pickerLeft, 8, Math.max(8, vpNow.w - PICKER_W - 8)));
    var pickerTop = Math.round(clampNum(charTop, 8, Math.max(8, vpNow.h - PICKER_H - 8)));
    var pickerStyle = Object.assign({}, subStyle, {
      width: PICKER_W + 'px',
      height: PICKER_H + 'px',
      maxHeight: PICKER_H + 'px',
      left: pickerLeft + 'px',
      top: pickerTop + 'px',
      bottom: 'auto'
    });

    // 角色菜单顶部的页签：自选必定 / 设置。样式跟记账页签保持一致。
    function pickerPageTab(id, label) {
      var active = pickerPage === id;
      return h('button', {
        key: 'picker-tab-' + id,
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        'data-ameth-picker-page': id,
        onClick: function () { setPickerPage(id); },
        style: {
          flex: '1 1 0',
          appearance: 'none',
          border: '1px solid ' + (active ? menuAccentMix(30, 'transparent') : 'transparent'),
          background: active ? menuAccentMix(20, 'rgba(255,255,255,0.7)') : 'transparent',
          color: active ? menuAccentMix(60, '#2f2538') : '#6a6177',
          borderRadius: '7px',
          padding: '4px 0',
          fontSize: '11px',
          fontWeight: active ? 600 : 500,
          lineHeight: '15px',
          cursor: 'pointer',
          fontFamily: 'inherit'
        }
      }, label);
    }

    // 设置页里的加载随机开关：整行可点，选中一个会自动顶掉另一个。
    function pickerRandomRow(key, label, active, disabled, onClick) {
      return h('button', {
        key: 'picker-random-' + key,
        type: 'button',
        'data-ameth-picker-random': key,
        'aria-pressed': active ? 'true' : 'false',
        disabled: !!disabled,
        onClick: onClick,
        style: {
          width: '100%',
          boxSizing: 'border-box',
          appearance: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          border: '1px solid ' + (active ? menuAccentMix(55, 'transparent') : menuAccentMix(18, 'transparent')),
          background: active ? menuAccentMix(22, 'rgba(255,255,255,0.7)') : 'transparent',
          color: active ? menuAccentMix(60, '#2f2538') : '#6a6177',
          borderRadius: '8px',
          padding: '9px 10px',
          fontSize: '12px',
          fontWeight: active ? 600 : 500,
          lineHeight: '16px',
          textAlign: 'left',
          cursor: disabled ? 'default' : 'pointer',
          opacity: disabled ? 0.5 : 1,
          fontFamily: 'inherit'
        }
      },
        h('span', null, label),
        h('span', { style: { fontSize: '12px', opacity: active ? 0.9 : 0 } }, '✓'));
    }

    // 第二页的绑定开关：样式与加载随机一致，选中时显示勾。
    function pickerBindRow(label, active, disabled, onClick) {
      return h('button', {
        key: 'picker-bind',
        type: 'button',
        'data-ameth-picker-bind': '1',
        'aria-pressed': active ? 'true' : 'false',
        disabled: !!disabled,
        onClick: onClick,
        style: {
          width: '100%',
          boxSizing: 'border-box',
          appearance: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          border: '1px solid ' + (active ? menuAccentMix(55, 'transparent') : menuAccentMix(18, 'transparent')),
          background: active ? menuAccentMix(22, 'rgba(255,255,255,0.7)') : 'transparent',
          color: active ? menuAccentMix(60, '#2f2538') : '#6a6177',
          borderRadius: '8px',
          padding: '9px 10px',
          fontSize: '12px',
          fontWeight: active ? 600 : 500,
          lineHeight: '16px',
          textAlign: 'left',
          cursor: disabled ? 'default' : 'pointer',
          opacity: disabled ? 0.5 : 1,
          fontFamily: 'inherit'
        }
      },
        h('span', null, label),
        h('span', { style: { fontSize: '12px', opacity: active ? 0.9 : 0 } }, '✓'));
    }

    // 第二页先放两个加载随机开关：默认都关；末尾是绑定开关，可同时开。
    var pickerSettingsRows = [];
    if (pickerPage === 'settings') {
      pickerSettingsRows.push(
        h('div', {
          key: 'picker-random',
          style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 4px 2px' }
        },
          pickerRandomRow('form', '每次加载随机形态', randomMode === 'form', busy, function () {
            chooseRandomMode(randomMode === 'form' ? '' : 'form');
          }),
          pickerRandomRow('character', '每次加载随机角色', randomMode === 'character', busy, function () {
            chooseRandomMode(randomMode === 'character' ? '' : 'character');
          })
        )
      );
      pickerSettingsRows.push(
        h('div', {
          key: 'picker-bind',
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            padding: '8px 4px 2px',
            marginTop: '2px',
            borderTop: '1px solid ' + menuAccentMix(14, 'transparent')
          }
        },
          pickerBindRow('角色设定跟随看板角色', bindCharacter, busy, toggleBindCharacter)
        )
      );
    }

    var pickerPanel = pickerOpen ? h('div', {
      key: 'unit-picker-panel',
      'data-ameth-picker': '1',
      'data-ameth-sub': '1',
      style: pickerStyle
    },
      h('div', {
        key: 'pickerhead',
        style: {
          position: 'sticky', top: '0', zIndex: 3,
          display: 'flex', flexDirection: 'column',
          background: 'transparent'
        }
      },
        h('div', {
          key: 'pickertitle',
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '2px 4px 3px'
          }
        },
          h('span', { style: menuTitleStyle }, '角色'),
          h('span', {
            style: { cursor: 'pointer', opacity: 0.7, padding: '0 4px' },
            onClick: function () { setPickerOpen(false); }
          }, '×')),
        h('div', {
          key: 'pickertabs',
          role: 'tablist',
          'aria-label': '角色页面',
          'data-ameth-picker-tabs': '1',
          style: { display: 'flex', gap: '4px', padding: '0 4px 7px', borderBottom: menuRule }
        },
          pickerPageTab('units', '自选必定'),
          pickerPageTab('settings', '设置'))),
      h('div', {
        key: 'pickerbody',
        'data-ameth-picker-locked': busy ? '1' : undefined,
        style: {
          display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, padding: '0 2px 4px',
          opacity: busy ? 0.55 : 1,
          pointerEvents: busy ? 'none' : 'auto',
          transition: 'opacity 120ms ease'
        }
      },
        pickerPage === 'units' ? h('div', {
          key: 'pickersearchwrap',
          style: { flex: '0 0 auto', padding: '6px 0 4px' }
        }, h('input', {
          key: 'pickersearch',
          value: search,
          placeholder: '找名字或编号',
          onChange: function (e) { setSearch(e.target.value); },
          style: {
            width: '100%', boxSizing: 'border-box', margin: 0,
            padding: '4px 6px', borderRadius: '8px', border: '1px solid ' + menuAccentMix(30, 'transparent'),
            background: menuAccentMix(4, 'rgba(255,255,255,0.65)'), color: '#453d52', fontSize: '12px', outline: 'none', fontFamily: 'inherit'
          }
        })) : null,
        pickerPage === 'units' ? h('div', {
          key: 'pickerlist',
          ref: pickerListRef,
          'data-ameth-picker-list': '1',
          'data-ameth-scroll': '1',
          style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }
        }, unitRows) : h('div', {
          key: 'pickersettings',
          'data-ameth-picker-settings': '1',
          'data-ameth-scroll': '1',
          style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '6px 2px 2px' }
        }, pickerSettingsRows))
    ) : null;

    // ---------- 独立记账菜单 ----------
    // 与角色菜单同壳，只装记账内容；默认贴人物左侧，放不下再翻到右侧。
    var LEDGER_W = 236;
    var LEDGER_H = Math.min(300, Math.max(220, vpNow.h - 16));
    var ledgerLeft = Math.round(charLeft - LEDGER_W - charGap);
    if (ledgerLeft < 8) ledgerLeft = Math.round(charRight + charGap);
    ledgerLeft = Math.round(clampNum(ledgerLeft, 8, Math.max(8, vpNow.w - LEDGER_W - 8)));
    var ledgerTop = Math.round(clampNum(charTop, 8, Math.max(8, vpNow.h - LEDGER_H - 8)));
    var ledgerStyle = Object.assign({}, subStyle, {
      width: LEDGER_W + 'px',
      height: LEDGER_H + 'px',
      maxHeight: LEDGER_H + 'px',
      left: ledgerLeft + 'px',
      top: ledgerTop + 'px',
      bottom: 'auto'
    });
    var ledgerPanel = ledgerOpen ? h('div', {
      key: 'ledger-panel',
      'data-ameth-ledger': '1',
      'data-ameth-sub': '1',
      style: ledgerStyle
    },
      h('div', {
        key: 'ledgerhead',
        style: {
          position: 'sticky', top: '0', zIndex: 3,
          display: 'flex', flexDirection: 'column',
          background: 'transparent'
        }
      },
        h('div', {
          key: 'ledgertitle',
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '2px 4px 3px'
          }
        },
          h('span', { style: menuTitleStyle }, '记账'),
          h('span', {
            style: { cursor: 'pointer', opacity: 0.7, padding: '0 4px' },
            onClick: function () { setLedgerOpen(false); }
          }, '×')
        ),
        h('div', {
          key: 'ledgertabs',
          role: 'tablist',
          'aria-label': '记账页面',
          'data-ameth-ledger-tabs': '1',
          style: { display: 'flex', gap: '4px', padding: '0 4px 7px', borderBottom: menuRule }
        },
          ledgerPageTab('stats', '通关结算'),
          ledgerPageTab('settings', '设置')
        )),
      h('div', {
        key: 'ledgerbody',
        'data-ameth-scroll': '1',
        style: { flex: '1 1 auto', minHeight: 0, padding: '0 2px 4px', overflowY: 'auto', overflowX: 'hidden' }
      }, ledgerRows)
    ) : null;

    // ---------- 独立动作菜单 ----------
    // 与角色/记账菜单同壳，只装动作清单；立绘模式的表情少，面板矮一点。
    // 外部舞台窄，动作菜单收到 80%，既能贴住人物左侧，也不会把名字挤成一列。
    var ACTION_W = external ? Math.round(208 * 0.8) : 208;
    var ACTION_H = Math.min(mode === 'still' ? 240 : 360, Math.max(220, vpNow.h - 16));
    // 动作菜单一律贴人物左侧：右边是小人做动作的地方，翻过去会挡住。
    var actionLeft = Math.round(charLeft - ACTION_W - charGap);
    actionLeft = Math.round(clampNum(actionLeft, 8, Math.max(8, vpNow.w - ACTION_W - 8)));
    var actionTop = Math.round(clampNum(charTop, 8, Math.max(8, vpNow.h - ACTION_H - 8)));
    var actionStyle = Object.assign({}, subStyle, {
      backgroundImage: 'url("' + assetURLs('ui/menu-slim.png')[0] + '")',
      width: ACTION_W + 'px',
      height: ACTION_H + 'px',
      maxHeight: ACTION_H + 'px',
      left: actionLeft + 'px',
      top: actionTop + 'px',
      bottom: 'auto'
    });
    var actionPanel = actionOpen ? h('div', {
      key: 'action-panel',
      'data-ameth-action': '1',
      'data-ameth-sub': '1',
      style: actionStyle
    },
      h('div', {
        key: 'actionhead',
        style: {
          position: 'sticky', top: '0', zIndex: 3,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '2px 4px 7px', background: 'transparent',
          borderBottom: menuRule
        }
      },
        h('span', { style: menuTitleStyle }, '动作'),
        h('span', {
          style: { cursor: 'pointer', opacity: 0.7, padding: '0 4px' },
          onClick: function () { setActionOpen(false); }
        }, '×')),
      h('div', {
        key: 'actionbody',
        'data-ameth-scroll': '1',
        style: { flex: '1 1 auto', minHeight: 0, padding: '0 2px 4px', overflowY: 'auto', overflowX: 'hidden' }
      }, animRows)
    ) : null;

    var SHOW_METER = false;
    var artH = content && content.height ? Math.round(content.height) : 0;
    var meterChip = (SHOW_METER && !busy && !err) ? h('div', {
      key: 'meter',
      style: {
        position: 'fixed', left: '50%', top: '10px', transform: 'translateX(-50%)',
        padding: '3px 10px', borderRadius: '8px',
        background: 'rgba(30,24,42,0.85)', color: '#ffd9ea', fontSize: '10px',
        pointerEvents: 'none', zIndex: 9999
      }
    }, '人物 CSS ' + CHAR_H + 'px · 物理 ' + Math.round(CHAR_H * DPR) + 'px · 幕布 ' + WIDTH + '×' + HEIGHT + ' · ' + Math.round(scale * 100) + '% · dpr ' + DPR + (function () {
      // 把「画布缓冲」和「样式盒」一起显示：两者比例不等于 dpr 时，画面就会整体缩放
      var cv = canvasRef.current;
      if (!cv) return '';
      var sw = parseFloat(cv.style.width) || 0;
      var sh = parseFloat(cv.style.height) || 0;
      var bw = cv.width || 0;
      var bh = cv.height || 0;
      return ' · 盒 ' + Math.round(sw) + '×' + Math.round(sh) + ' · 缓冲 ' + bw + '×' + bh + ' · 显示比 ' + (sh ? ( bh / sh).toFixed(2) : '?');
    })()) : null;

    var statusChip = err ? h('div', {
      key: 'status',
      style: {
        position: 'fixed', left: '50%', top: '10px', transform: 'translateX(-50%)', padding: '3px 8px', borderRadius: '8px',
        background: 'rgba(120,20,40,0.9)',
        color: '#ffe6f0', fontSize: '10px', pointerEvents: 'none', zIndex: 9999
      }
    }, err + '（点人物重试）') : null;

    // 加载中：浮在人物原地（换挡锚点或旧位置），玻璃牌 + 转圈圈。
    // anchorRef 在动画帧里会被清空，所以换立绘/换角色要先把它抄进 ref，
    // 否则「加载中」在 React 重渲染前会闪一下没地方站（用户看到的就是「不显示」）
    var busyAnchorRef = React.useRef(null);
    if (busy && !busyAnchorRef.current && anchorRef.current) {
      busyAnchorRef.current = { x: anchorRef.current.x, y: anchorRef.current.y };
    } else if (!busy && busyAnchorRef.current) {
      busyAnchorRef.current = null;
    }
    var busyChip = null;
    if (busy && !err) {
      var aB = busyAnchorRef.current || null;
      var cB = contentRef.current;
      var bx = aB ? aB.x : (cB ? posRef.current.x + (cB.left + cB.right) / 2 : posRef.current.x + ANCHOR_X);
      var by = aB ? aB.y : (cB ? posRef.current.y + cB.bottom : posRef.current.y + HEIGHT);
      // 牌子位置：脚底往上 240 物理像素（换算成 CSS），跟形态、人物高度都无关，
      // 换挡/换形态时也不会因为量不到人物而贴到脚上
      by = by - 240 / DPR;
      busyChip = h('div', {
        key: 'busy',
        'data-ameth-busy': '1',
        style: {
          position: 'fixed', left: Math.round(bx) + 'px', top: Math.round(by) + 'px',
          transform: 'translate(-50%, -50%)', padding: '6px 12px', borderRadius: '999px',
          background: 'rgba(30, 22, 44, 0.82)', border: '1px solid rgba(229,139,176,0.5)',
          boxShadow: '0 4px 18px rgba(229,139,176,0.25)',
          color: '#ffd7e6', fontSize: '12px', letterSpacing: '2px', fontWeight: '600',
          pointerEvents: 'none', zIndex: 9999,
          display: 'flex', alignItems: 'center', gap: '7px'
        }
      },
        h('span', {
          key: 'spin',
          style: {
            width: '11px', height: '11px', borderRadius: '50%',
            border: '2px solid rgba(229,139,176,0.35)', borderTopColor: '#e58bb0',
            display: 'inline-block', animation: 'ameth-spin 0.9s linear infinite'
          }
        }),
        warmNote || '加载中…');
    }

    return renderRoot();

    function renderRoot() {
      try {
        return buildRoot();
      } catch (eR) {
        dbg('render', (eR && eR.stack ? eR.stack.split('\n').slice(0, 2).join(' | ') : String(eR)));
        return h('div', {
          key: 'root',
          'data-ameth-sprite': '1',
          style: {
            position: 'fixed', left: '50%', top: '10px', transform: 'translateX(-50%)', maxWidth: '420px', padding: '8px 10px',
            background: 'rgba(120,20,30,0.92)', color: '#ffe8ee', fontSize: '11px', borderRadius: '8px',
            pointerEvents: 'none', zIndex: 70
          }
        }, '渲染出错：' + ((eR && eR.message) || String(eR)));
      }
    }

    function buildRoot() {
    return h('div', {
      key: 'root',
      style: { position: 'fixed', left: '0px', top: '0px', width: '0px', height: '0px', pointerEvents: 'none', fontFamily: BOARD_FONT }
    },
      statusChip,
      busyChip,
      meterChip,
      pickerPanel,
      ledgerPanel,
      actionPanel,
      balanceCard,
      stillBalanceCard,
      chibiBubble,
      stillBubble,
      statusOverlay,
      completeOverlay,
      h('div', { key: 'sprite', ref: spriteRef, 'data-ameth-sprite': '1', style: spriteStyle },
        shadowStyle ? h('div', { key: 'shadow', 'data-ameth-shadow': '1', style: shadowStyle }) : null,
        h('canvas', {
          key: 'cv',
          ref: canvasRef,
          'data-ameth-gl': '1',
          style: { position: 'relative', zIndex: 1, width: WIDTH + 'px', height: HEIGHT + 'px', display: 'block', pointerEvents: 'none' }
        }),
        h('div', {
          key: 'hit',
          'data-ameth-hit': '1',
          style: hitStyle,
          onPointerDown: onPointerDown,
          onPointerMove: onPointerMove,
          onPointerUp: onPointerUp,
          onPointerCancel: onPointerUp,
          onPointerEnter: function () { showModeSwitch(); showBalanceBriefly(); },
          onPointerLeave: hideModeSwitchSoon,
          onContextMenu: function (e) { e.preventDefault(); setPickerOpen(false); setLedgerOpen(false); setActionOpen(false); }
        })
      ),
      tip && h('div', {
        key: 'rail-tip',
        'data-ameth-tooltip': '1',
        style: {
          position: 'fixed',
          left: tip.left + 'px',
          top: tip.top + 'px',
          width: tip.w + 'px',
          height: tip.h + 'px',
          backgroundImage: 'url("' + assetURLs('ui/tooltip.png')[0] + '")',
          backgroundSize: '100% 100%',
          backgroundRepeat: 'no-repeat',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxSizing: 'border-box',
          padding: '4px 10px',
          whiteSpace: 'nowrap',
          color: '#5f4326',
          fontSize: '13px',
          fontWeight: '600',
          letterSpacing: '1px',
          lineHeight: 1.45,
          textAlign: 'center',
          pointerEvents: 'none',
          filter: 'drop-shadow(0 5px 10px rgba(0,0,0,0.35))',
          zIndex: 90
        }
      }, tip.text),
      switchButton
    );
    }
  }

  // 总开关：关闭时返回 null，Companion 完全卸载，素材不会开始加载。
  // 设置页通过 localStorage + pcr-board:enabled 事件控制这里。
  function BoardRoot() {
    var enabledState = React.useState(readEnabled);
    var enabled = enabledState[0];
    var setEnabled = enabledState[1];
    var externalState = React.useState(readExternalMode);
    var external = externalState[0];
    var setExternal = externalState[1];
    var reloadState = React.useState(0);
    var reloadKey = reloadState[0];
    var setReloadKey = reloadState[1];
    var settingsRequestRef = React.useRef(0);
    // host 里的 keys 只在首次挂载前对一次；对完才挂 Companion，避免「同步 → 重挂」来回闪。
    var keysReadyState = React.useState(false);
    var keysReady = keysReadyState[0];
    var setKeysReady = keysReadyState[1];

    React.useEffect(function () {
      if (typeof window === 'undefined') return undefined;
      function onToggle(event) {
        if (!event || !event.detail || typeof event.detail.enabled !== 'boolean') return;
        var next = event.detail.enabled;
        writeJSON(ENABLED_KEY, next);
        setEnabled(next);
      }
      function onExternal(event) {
        if (!event || !event.detail || typeof event.detail.enabled !== 'boolean') return;
        setExternal(event.detail.enabled);
      }
      window.addEventListener('pcr-board:enabled', onToggle);
      window.addEventListener('pcr-board:external', onExternal);
      return function () {
        window.removeEventListener('pcr-board:enabled', onToggle);
        window.removeEventListener('pcr-board:external', onExternal);
      };
    }, []);

    // DSH 重启后 localStorage 可能因 origin 变化丢失；外部窗已经被 host 自动拉起时，
    // 直接把 DSH 内的看板收起来，避免两层小人同时显示。
    React.useEffect(function () {
      if (typeof window === 'undefined') return undefined;
      var stopped = false;
      var timer = 0;
      var tries = 0;
      var keysSynced = false;
      function probe() {
        fetchJSON('/ameth-external/status').then(function (status) {
          if (stopped) return;
          if (status && status.running) {
            writeExternalMode(true);
            setExternal(true);
            setKeysReady(true);
            return;
          }
          // 外部窗关掉时 DSH 页可能不在（缩到托盘/关窗），那一次「关掉把角色搬回来」
          // 的时机就错过了；挂载时向 host 对一次，取回外部窗最后的选择。
          // 只对一次：host 的 state.keys 是磁盘快照，看板自己写的 pos/mode 不会回写，
          // 反复比对会变成「覆盖 → 重挂 → 再覆盖」（刷新后小人反复重新加载）。
          if (!keysSynced) {
            keysSynced = true;
            var changed = false;
            if (status && status.state && status.state.keys) {
              try { changed = applyCompanionKeys(status.state.keys); } catch (e) {}
            }
            if (changed) setReloadKey(function (n) { return n + 1; });
            setKeysReady(true);
          }
          tries += 1;
          if (tries < 10) timer = setTimeout(probe, 500);
        }).catch(function () {
          if (stopped) return;
          // host 还没起来也别把看板卡在空等里。
          setKeysReady(true);
          tries += 1;
          if (tries < 10) timer = setTimeout(probe, 500);
        });
      }
      timer = setTimeout(probe, 400);
      return function () {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    }, []);

    // 设置页选项（角色/小人立绘/大小/随机）改了，顺手镜像给 host 的 keys：
    // 下次 DSH 启动（origin 变了 localStorage 会丢）或外部窗拉起时，按这份选项加载。
    React.useEffect(function () {
      if (typeof window === 'undefined' || !keysReady) return undefined;
      var timer = 0;
      function pushKeys() {
        try { if (readExternalMode()) return; } catch (eExt) {}
        var keys = {};
        try {
          for (var i = 0; i < window.localStorage.length; i += 1) {
            var key = window.localStorage.key(i);
            if (!key || key.indexOf('ameth.companion.') !== 0 || key === EXTERNAL_KEY || key === 'ameth.companion.panel.v1') continue;
            var value = window.localStorage.getItem(key);
            if (typeof value === 'string') keys[key] = value;
          }
        } catch (eKeys) {}
        if (!Object.keys(keys).length) return;
        try {
          fetchJSON('/ameth-external/keys', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ keys: keys }),
          }).catch(function () {});
        } catch (eFetch) {}
      }
      function onCompanionState() {
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(function () { timer = 0; pushKeys(); }, 300);
      }
      window.addEventListener('ameth-companion:state', onCompanionState);
      return function () {
        if (timer) window.clearTimeout(timer);
        window.removeEventListener('ameth-companion:state', onCompanionState);
      };
    }, [keysReady]);


    // 外部窗口关闭/崩溃后，把它的状态搬回 DSH 页，再重新挂载看板。
    // 外部窗按「设置」写下的 settingsRequest 也靠这条轮询读，所以它不能再挂在
    // external 上：DSH 刚被拉起来时页面还没判定成外部模式，请求要等判定完才开始读，
    // 面板就慢一整拍。非外部模式时把周期拉长到 2 秒，别一直空转。
    React.useEffect(function () {
      var stopped = false;
      var timer = 0;
      var interval = external ? 400 : 2000;
      function check() {
        fetchJSON('/ameth-external/status?light=1').then(function (status) {
          if (stopped) return;
          var request = status && Number(status.settingsRequest) || 0;
          if (request > 0 && request !== settingsRequestRef.current) {
            settingsRequestRef.current = request;
            var opened = false;
            try { opened = !!(boardSettingsOpener && boardSettingsOpener()); } catch (e) {}
            if (opened) {
              fetchJSON('/ameth-external/settings-ack', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ request: request }),
              }).catch(function () {});
            }
          }
          if (status && status.running === false) {
            try { if (status.state && status.state.keys) applyCompanionKeys(status.state.keys); } catch (e) {}
            writeExternalMode(false);
            setExternal(false);
            setReloadKey(function (n) { return n + 1; });
            return;
          }
          timer = setTimeout(check, interval);
        }).catch(function () {
          if (!stopped) timer = setTimeout(check, interval);
        });
      }
      // 刚打开时 helper 还在启动，给它一点时间，别把 starting 当 crashed。
      timer = setTimeout(check, 120);
      return function () {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    }, [external]);

    if (!enabled || external) return null;
    if (!keysReady) return null;
    return h(Companion, { key: 'companion-' + reloadKey });
  }

  // 外部置顶窗只渲染小人；总开关、外部开关都由窗外的主页面/helper 控制。
  function ExternalRoot() {
    return h(Companion, { key: 'external', external: true });
  }

  // 由客户端的 BoardGate 在第一次打开看板时调用：只做一次性环境准备，
  // 不注册 slot；slot 由主客户端统一挂 BoardGate。
  function mount(ctx) {
      boardCtx = ctx;
      // 可选依赖：uiSession 发布挂起审批，sessions 提供会话标题。
      // 宿主版本太旧、没有这两个服务时，下面的 HTTP 兜底仍然管用。
      try {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['uiSession', 'sessions'], function (scope) {
            boardUiSession = scope.uiSession || null;
            boardSessions = scope.sessions || null;
            return function () {
              boardUiSession = null;
              boardSessions = null;
            };
          });
        }
      } catch (e) {}
      // 对话框字体随插件打包：先取 CSS，再把里面的相对地址换成本次素材前缀。
      // font-display: swap 会在字体不可用时保持系统字体，所以失败只记一笔，不弹错。
      if (typeof document !== 'undefined' && document.createElement && document.head && !document.getElementById('ameth-font')) {
        var fontRel = 'fonts/dialog/dialog.css';
        var fontDir = fontRel.slice(0, fontRel.lastIndexOf('/') + 1);
        var fontBases = assetBases();
        (function tryFont(i) {
          if (i >= fontBases.length) return;
          var base = fontBases[i];
          fetch(base + '/' + fontRel, { cache: 'no-store' })
            .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
            .then(function (css) {
              if (css.indexOf('@font-face') < 0) throw new Error('字体样式不对');
              var style = document.createElement('style');
              style.id = 'ameth-font';
              style.textContent = css.replace(/url\((\.[^)]+\.woff2)\)/g, function (_, file) {
                return 'url("' + base + '/' + fontDir + file.slice(2) + '")';
              });
              document.head.appendChild(style);
              assetBase = base;
            })
            .catch(function () { tryFont(i + 1); });
        })(0);
      }
      // 加载圈要用的 keyframes；全局只注一次
      if (typeof document !== 'undefined' && document.getElementById && !document.getElementById('ameth-style')) {
        var stEl = document.createElement('style');
        stEl.id = 'ameth-style';
        stEl.textContent = '@keyframes ameth-spin{to{transform:rotate(360deg)}}'
          + '@keyframes ameth-bubble-in{0%{opacity:0;transform:translateY(5px) scale(.985)}100%{opacity:1;transform:translateY(0) scale(1)}}'
          + '@keyframes ameth-bubble-bill{0%{opacity:0;transform:translateY(5px) scale(.985)}12%{opacity:1;transform:translateY(0) scale(1)}82%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-4px) scale(.99)}}'
          + '@keyframes ameth-balance-fade{0%{opacity:0;transform:translateY(6px) scale(.98)}10%{opacity:1;transform:translateY(0) scale(1)}84%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-6px) scale(.98)}}'
          + '@keyframes ameth-complete-chibi{0%{opacity:0;transform:translate(-50%,-50%) translateY(var(--ameth-complete-from,0px)) scale(.92)}16%{opacity:1;transform:translate(-50%,-50%) translateY(calc(var(--ameth-complete-from,0px) * .58)) scale(.99)}58%{opacity:1;transform:translate(-50%,-50%) translateY(0) scale(1)}82%{opacity:1;transform:translate(-50%,-50%) translateY(-2px) scale(1)}100%{opacity:0;transform:translate(-50%,-50%) translateY(-8px) scale(1.01)}}'
          + '@keyframes ameth-complete-still{0%{opacity:0;transform:translate(-50%,-50%) translateY(var(--ameth-complete-from,0px)) scale(1.04)}6%{opacity:1}18%{opacity:1;transform:translate(-50%,-50%) translateY(0) scale(.98)}26%{transform:translate(-50%,-50%) translateY(var(--ameth-complete-bounce,-10px)) scale(1.01)}34%{transform:translate(-50%,-50%) translateY(0) scale(.995)}42%{transform:translate(-50%,-50%) translateY(calc(var(--ameth-complete-bounce,-10px) * .45)) scale(1.005)}50%{transform:translate(-50%,-50%) translateY(0) scale(1)}76%{opacity:1;transform:translate(-50%,-50%) translateY(0) scale(1)}100%{opacity:0;transform:translate(-50%,-50%) translateY(-6px) scale(.99)}}'
          + '@keyframes ameth-status-fall{0%{opacity:0;transform:translate(-50%,-50%) translateY(var(--ameth-status-from,0px))}9%{opacity:1}22%{opacity:1;transform:translate(-50%,-50%) translateY(0)}78%{opacity:1;transform:translate(-50%,-50%) translateY(0)}100%{opacity:0;transform:translate(-50%,-50%) translateY(-6px)}}'
          + '@keyframes ameth-status-in{0%{transform:rotate(var(--ameth-status-rot,0deg)) scale(1.6)}9%{transform:rotate(var(--ameth-status-rot,0deg)) scale(1.18)}18%{transform:rotate(var(--ameth-status-rot,0deg)) scale(.94)}25%{transform:rotate(var(--ameth-status-rot,0deg)) scale(1.04)}31%{transform:rotate(var(--ameth-status-rot,0deg)) scale(.99)}37%{transform:rotate(var(--ameth-status-rot,0deg)) scale(1)}100%{transform:rotate(var(--ameth-status-rot,0deg)) scale(1)}}'
          + '@keyframes ameth-status-balance{0%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(2.4)}9%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(1.45)}18%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(.94)}25%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(1.04)}31%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(.99)}37%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(1)}100%{transform:rotate(var(--ameth-status-rot,-11deg)) scale(1)}}'
          + "[data-ameth-scroll]{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--ameth-menu-accent,#7c4bd8) 70%,transparent) color-mix(in srgb,var(--ameth-menu-accent,#7c4bd8) 12%,transparent)}"
          + "[data-ameth-scroll]::-webkit-scrollbar{width:8px}"
          + "[data-ameth-scroll]::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--ameth-menu-accent,#7c4bd8) 70%,transparent);border-radius:8px}"
          + "[data-ameth-scroll]::-webkit-scrollbar-track{background:color-mix(in srgb,var(--ameth-menu-accent,#7c4bd8) 12%,transparent)}"
          + "input.ameth-ledger-number{appearance:textfield;-moz-appearance:textfield}"
          + "input.ameth-ledger-number::-webkit-outer-spin-button,input.ameth-ledger-number::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}";
        document.head.appendChild(stEl);
      }
      // 从看板打开设置：settings shell 的 store 是公开注册在 sidebar.settings 上的，
      // 通过它自带的 openSection 切到 pcr-character，避免去点 DOM 或另做页面。
      boardSettingsOpener = function () {
        try {
          var host = null;
          try {
            if (typeof ctx.slots.hostFace === 'function') host = ctx.slots.hostFace();
          } catch (e) {}
          var entries = [];
          try {
            if (host && typeof host.entriesOf === 'function') entries = host.entriesOf('sidebar.settings') || [];
          } catch (e) {}
          if (!entries.length) entries = ctx.slots.entries('sidebar.settings') || [];
          for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            var handle = entry && entry.store;
            if (!handle) continue;
            // hostFace().storeOf 会复用 settings shell 的同一个 store 实例；
            // 如果宿主没有暴露这个私有面，再退回 handle.create()。
            var inst = null;
            try {
              if (host && typeof host.storeOf === 'function') inst = host.storeOf(entry, undefined);
            } catch (e) {}
            if (!inst) inst = typeof handle.create === 'function' ? handle.create() : handle;
            var actions = inst && inst.actions;
            if (actions && typeof actions.openSection === 'function') {
              actions.openSection('pcr-character');
              return true;
            }
          }
        } catch (e) {}
        return false;
      };
  }

  return {
    Root: BoardRoot,
    ExternalRoot: ExternalRoot,
    mount: mount
  };
}
