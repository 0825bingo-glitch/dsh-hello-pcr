/**
 * 精灵伴侣的渲染核心：把一套 cysp 骨架塞进一个 canvas，循环播放一个动作。
 * 不碰 React，方便单独测试。
 *
 * opts.source —— 素材来源，四个方法都要返回 Promise：
 *   loadBin(rel)   -> Uint8Array
 *   loadText(rel)  -> string
 *   loadImage(rel) -> 已经解码完的 <img>
 *   classes()      -> { [type]: 'common/xx_COMMON_BATTLE.cysp' }
 */

function amethScene(opts) {
  var canvas = opts.canvas;
  var SP = opts.SP;
  var source = opts.source;
  var fill = typeof opts.fill === 'number' ? opts.fill : 0.98;

  var gl = null, shader = null, batcher = null, skelRenderer = null, mvp = null;
  var texture = null, skeleton = null, state = null, stateData = null, data = null, bounds = null;
  var animSources = []; // 与 data.animations 一一对应：class / chara / extra
  var bodylessNames = null; // 整段没有可见身体附件的动作名，null 表示还没算
  var view = null, content = null, current = '', loopName = '', revertTimer = 0;
  var raf = 0, last = 0, disposed = false;
  // 帧调度：小人 30fps、立绘 12fps；操作/切换形态时短时升到 60fps。
  // 外部模式的常驻小窗也按 30fps 跑；说话/动作靠 boost 保持流畅。
  // 页面隐藏或看板不在视口时停 rAF，别让后台继续画。
  var active = true, wantRun = false, nextFrameAt = 0, boostUntil = 0;
  var FRAME_MS_CHIBI = 1000 / 30;
  var FRAME_MS_STILL = 1000 / 12;
  var FRAME_MS_ACTIVE = 1000 / 60;
  var unit = null, token = 0;
  var cache = { bin: {}, text: {}, img: {} };
  var classes = {};

  // 「立绘」形态：一条对话用的大图，槽位固定是 base / eyeClose / eyeOpen / mouth*
  var mode = 'chibi';
  var stillId = '190011';
  function stillPath(id, ext) {
    return 'still/' + id + '.' + ext;
  }
  var stillData = null, stillSkeleton = null, stillTex = null, stillBase = null, stillContent = null;
  // 小人「真正有像素」的范围（在临时大缓冲区上量一次），百分比就是按它的高度算
  var chibiContent = null;
  // 人物中心在幕布里的纵向位置（0=顶、1=底）。0.5 居中；让「脚贴幕布底」就传 1 - charH/(2*幕布高)
  var charAnchorY = 0.5;
  // 人物中心在画布里的横向比例。默认 0.375（旧的「4 倍宽、中心在 1.5 格」），
  // 界面会按实际留白重设：多人单位的内容更宽，留白比例也跟着变。
  var charAnchorX = 0.375;
  // 立绘幕布上方留白（占人物高度的比例）。0 = 画布就是人物外包框（DSH 内的老行为）；
  // 外部窗里窗口等于幕布，头顶要留出按钮/气泡的位置，这里才会大于 0。
  var stillPadTop = 0;
  var EXPRESSIONS = ['normal', 'joy', 'anger', 'sad', 'shy', 'surprised'];
  var expression = 'normal';
  var blinkLeft = 0, nextBlink = 2.5, talking = false, mouthClock = 0;

  function log(msg) {
    try { if (source && source.log) source.log(String(msg)); } catch (e) {}
  }

  // ---- 一次性性能诊断 ----
  // 默认关闭：?ameth-perf=1 或 localStorage['ameth-board-perf']='1' 才采样。
  // 采样只记统计和长任务归因，不碰渲染；__amethPerf.snapshot() 取当前窗口的统计。
  var PERF_KEY = 'ameth-board-perf';
  var PERF_ENABLED = (function () {
    try {
      if (typeof window === 'undefined') return false;
      var search = String((window.location && window.location.search) || '');
      if (/(?:^|[?&])ameth-perf=1(?:&|$)/.test(search)) return true;
      return !!(window.localStorage && window.localStorage.getItem(PERF_KEY) === '1');
    } catch (eP) { return false; }
  })();
  var perf = {
    enabled: PERF_ENABLED, label: '', startedAt: 0, frames: 0,
    deltas: [], update: [], paint: [], longFrames: 0,
    longTasks: 0, longTaskTotal: 0, longTaskMax: 0, longTaskItems: [], lastAt: 0,
    renderer: '', vendor: '', context: null
  };
  var perfObserver = null;

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }
  function round2(v) { return Math.round(v * 100) / 100; }
  function shortStr(v) { return String(v == null ? '' : v).slice(0, 120); }
  function pushCap(list, value) { list.push(value); if (list.length > 600) list.shift(); }
  function perfStats(list) {
    var s = list.slice().sort(function (a, b) { return a - b; });
    function at(p) {
      if (!s.length) return 0;
      var i = Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1));
      return round2(s[i]);
    }
    return { count: s.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: s.length ? round2(s[s.length - 1]) : 0 };
  }
  function perfReset() {
    perf.frames = 0; perf.deltas = []; perf.update = []; perf.paint = [];
    perf.longFrames = 0; perf.longTasks = 0; perf.longTaskTotal = 0; perf.longTaskMax = 0; perf.longTaskItems = [];
    perf.lastAt = 0; perf.startedAt = nowMs(); perf.label = '';
    return true;
  }
  function perfLabel(name) {
    var label = String(name || '').slice(0, 40);
    perfReset();
    perf.label = label;
    return perf.label;
  }
  function initPerf() {
    if (!PERF_ENABLED) return;
    perf.startedAt = nowMs();
    try {
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      perf.renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      perf.vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      var attrs = gl.getContextAttributes ? gl.getContextAttributes() : null;
      perf.context = attrs ? {
        alpha: !!attrs.alpha, antialias: !!attrs.antialias,
        premultipliedAlpha: !!attrs.premultipliedAlpha,
        preserveDrawingBuffer: !!attrs.preserveDrawingBuffer
      } : null;
    } catch (eG) {}
    if (typeof PerformanceObserver === 'function') {
      try {
        perfObserver = new PerformanceObserver(function (list) {
          var items = list.getEntries();
          for (var i = 0; i < items.length; i++) {
            var e = items[i];
            var d = e.duration || 0;
            perf.longTasks++;
            perf.longTaskTotal += d;
            if (d > perf.longTaskMax) perf.longTaskMax = d;
            var rawAttrs = e.attribution || [];
            var attribution = [];
            for (var j = 0; j < rawAttrs.length && j < 5; j++) {
              var a = rawAttrs[j] || {};
              attribution.push({
                name: shortStr(a.name),
                entryType: shortStr(a.entryType),
                containerType: shortStr(a.containerType),
                containerName: shortStr(a.containerName),
                containerId: shortStr(a.containerId),
                containerSrc: shortStr(a.containerSrc)
              });
            }
            perf.longTaskItems.push({
              name: shortStr(e.name),
              startTime: round2(e.startTime || 0),
              atMs: round2(Math.max(0, (e.startTime || 0) - perf.startedAt)),
              duration: round2(d),
              attribution: attribution
            });
            if (perf.longTaskItems.length > 20) perf.longTaskItems.shift();
          }
        });
        perfObserver.observe({ entryTypes: ['longtask'] });
      } catch (eO) { perfObserver = null; }
    }
  }
  function perfSnapshot() {
    var now = nowMs();
    var elapsed = perf.startedAt ? Math.max(0, (now - perf.startedAt) / 1000) : 0;
    var dpr = 1;
    try { dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1; } catch (eD) {}
    var cw = (canvas && canvas.clientWidth) || 0;
    var ch = (canvas && canvas.clientHeight) || 0;
    var interval = targetInterval(now);
    return {
      enabled: perf.enabled,
      label: perf.label,
      elapsedSec: round2(elapsed),
      frames: perf.frames,
      fps: elapsed > 0 ? round2(perf.frames / elapsed) : 0,
      targetFps: interval > 0 ? Math.round(1000 / interval) : 0,
      frameMs: perfStats(perf.deltas),
      updateMs: perfStats(perf.update),
      paintMs: perfStats(perf.paint),
      longFrames: perf.longFrames,
      longTasks: { count: perf.longTasks, totalMs: round2(perf.longTaskTotal), maxMs: round2(perf.longTaskMax), items: perf.longTaskItems.slice() },
      renderer: perf.renderer,
      vendor: perf.vendor,
      context: perf.context,
      canvas: { width: canvas ? canvas.width : 0, height: canvas ? canvas.height : 0, cssW: Math.round(cw), cssH: Math.round(ch), dpr: round2(dpr) },
      mode: mode,
      unit: unit ? unit.id : null,
      active: !!active,
      hidden: typeof document !== 'undefined' ? !!document.hidden : false,
      raf: !!raf,
      boostMs: Math.max(0, Math.round(boostUntil - now))
    };
  }

  function sliceCysp(u8) {
    var count = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getInt32(12, true);
    return u8.subarray(32 * (count + 1));
  }

  function animCount(u8) {
    return new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getInt32(12, true);
  }

  // 跨场景共享的素材缓存：切形态会重建场景，但素材没必要再取一遍
  var sharedCache = { bin: {}, text: {}, img: {} };

  function cached(kind, rel) {
    var box = sharedCache[kind];
    if (box[rel]) return Promise.resolve(box[rel]);
    var load = kind === 'bin' ? source.loadBin : kind === 'text' ? source.loadText : source.loadImage;
    return Promise.resolve(load(rel)).then(function (v) {
      box[rel] = v;
      cache[kind][rel] = v;
      return v;
    });
  }

  // 拼出骨架缓冲：公共骨架体 + 动画总条数(1 字节) + 职业动画 + 角色动画 + 附加动画
  function assemble(base, cls, chara, extras) {
    var all = [cls, chara].concat(extras);
    var total = 0;
    for (var i = 0; i < all.length; i++) total += animCount(all[i]);
    if (total > 255) throw new Error('too many animations: ' + total);

    var body = base.subarray(64);
    var parts = all.map(sliceCysp);
    var size = body.length + 1;
    for (var j = 0; j < parts.length; j++) size += parts[j].length;

    var buf = new Uint8Array(size);
    buf.set(body, 0);
    buf[body.length] = total;
    var at = body.length + 1;
    for (var k = 0; k < parts.length; k++) { buf.set(parts[k], at); at += parts[k].length; }
    return buf;
  }

  function initGL() {
    // 外部窗常驻刷新：保留 drawingBuffer 会让 Chromium 每帧多拷一份画布，
    // 这里只在外部窗关掉；DSH 内的看板仍保留原设置。
    var externalWindow = false;
    try { externalWindow = !!(typeof window !== 'undefined' && window.amethExternal); } catch (eExt) {}
    // 只关掉外部窗的 preserveDrawingBuffer；MSAA 仍保留，人物边缘在 1.5x 屏上更干净。
    var options = { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, preserveDrawingBuffer: !externalWindow };
    gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
    if (!gl) throw new Error('这台浏览器没有给出 WebGL');
    shader = SP.webgl.Shader.newTwoColoredTextured(gl);
    batcher = new SP.webgl.PolygonBatcher(gl, false);
    skelRenderer = new SP.webgl.SkeletonRenderer(gl, false);
    // 素材里的 png 是预乘过的（rgb ≤ a），混合也要按预乘来，否则半透明边缘会被再乘一次发黑
    skelRenderer.premultipliedAlpha = true;
    mvp = new SP.webgl.Matrix4();
  }

  function computeBounds(sk) {
    sk.setToSetupPose();
    sk.updateWorldTransform();
    var offset = new SP.Vector2(), size = new SP.Vector2();
    sk.getBounds(offset, size, []);
    offset.y = 0;
    return { offset: offset, size: size };
  }

  function applyView() {
    var w = canvas.width, h = canvas.height;
    mvp.ortho2d(view.left, view.bottom, view.w, view.h);
    gl.viewport(0, 0, w, h);
  }

  function fitView() {
    // 还没建好骨架时取景无从谈起，直接跳过（以前这里会炸掉整个插槽）
    if (!skeleton || !bounds || !bounds.size) return;
    var cw = cssW || canvas.clientWidth || 1;
    var ch = cssH || canvas.clientHeight || 1;
    var dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    var w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    var s = bounds.size, o = bounds.offset;
    var cx = o.x + s.x / 2, cy = o.y + s.y / 2;
    var zoom = Math.max(s.x / w, s.y / h) * 1.08;
    view = {
      left: cx - (w * zoom) / 2,
      bottom: cy - (h * zoom) / 2,
      w: w * zoom,
      h: h * zoom
    };
    applyView();
  }

  // 加载空档里画布上还留着上一形态的像素，干脆藏起来，只让界面上的「加载中」露脸
  function showCanvas(on) {
    if (canvas && canvas.style) canvas.style.visibility = on ? 'visible' : 'hidden';
  }

  function paint() {
    if (!skeleton) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    shader.bind();
    shader.setUniformi(SP.webgl.Shader.SAMPLER, 0);
    shader.setUniform4x4f(SP.webgl.Shader.MVP_MATRIX, mvp.values);
    batcher.begin(shader);
    skelRenderer.draw(batcher, skeleton);
    batcher.end();
    shader.unbind();
  }

  function updatePose(dt) {
    if (mode === 'still') {
      updateStill(dt);
      return;
    }
    // 换形态的空档里骨架先到、动画状态后到，这时候只摆姿势、不推进时间
    if (!state) {
      if (skeleton) skeleton.updateWorldTransform();
      return;
    }
    state.update(dt || 0);
    state.apply(skeleton);
    skeleton.updateWorldTransform();
  }

  function drawScene() {
    updatePose(0);
    paint();
  }

  // 用画出来的像素反推它到底占了多少，别拿骨骼边界（里面混着看不见的占位块）
  function measure() {
    var w = canvas.width, h = canvas.height;
    if (!w || !h) return null;
    var buf;
    try {
      buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    } catch (e) {
      return null;
    }
    var minX = w, minY = h, maxX = -1, maxY = -1, footMinY = h;
    for (var y = 0; y < h; y++) {
      var row = y * w * 4;
      for (var x = 0; x < w; x++) {
        var alpha = buf[row + x * 4 + 3];
        if (alpha > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        // 脚底另算一条线：content 的底边包含落地阴影，阴影会随档位变厚，
        // 拿它当窗口下界会让四档鞋底离屏幕底各差几个像素。这里按不透明
        // 像素取最低点，只用于外部窗口吸底 / 换档锚点。
        if (alpha > 128 && y < footMinY) footMinY = y;
      }
    }
    if (maxX < 0) return null;
    // 每个带取一遍不透明区间，空白处好让点击漏下去
    var BAND = 6, runs = [];
    for (var by = maxY; by >= minY; by -= BAND) {
      var top = Math.max(minY, by - BAND + 1);
      var start = -1;
      for (var bx = minX; bx <= maxX + 1; bx++) {
        // 条带内按「多数行不透明」判实心：以前任一行命中就算，发丝/羽饰的
        // 稀疏像素会把人物之间的空隙也连成实心，点在人旁边的空白也能抓到
        var solid = false;
        if (bx <= maxX) {
          var cnt = 0, rows = 0;
          for (var yy = top; yy <= by; yy++) {
            rows++;
            if (buf[(yy * w + bx) * 4 + 3] > 40) cnt++;
          }
          solid = rows > 0 && cnt * 2 >= rows;
        }
        if (solid && start < 0) start = bx;
        else if (!solid && start >= 0) {
          // readPixels 的行号是从下往上数的，这里直接翻成画布坐标
          runs.push([start, bx - 1, h - 1 - by, h - 1 - top]);
          start = -1;
        }
      }
    }
    // readPixels 是自下而上的，这里换成自上而下的行号
    return {
      x: minX,
      y: h - 1 - maxY,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
      footY: footMinY < h ? h - 1 - footMinY : h - 1 - minY,
      runs: runs
    };
  }

  function measureWorld() {
    var m = measure();
    if (!m) return null;
    var w = canvas.width, h = canvas.height;
    var ux = view.w / w;
    var uy = view.h / h;
    var footY = m.footY != null ? m.footY : m.y + m.h - 1;
    return {
      left: view.left + m.x * ux,
      right: view.left + (m.x + m.w) * ux,
      top: view.bottom + view.h - m.y * uy,
      bottom: view.bottom + view.h - (m.y + m.h) * uy,
      footBottom: view.bottom + view.h - (footY + 1) * uy,
      runs: m.runs
    };
  }

  function viewForWorld(r, ratio) {
    var w = canvas.width, h = canvas.height;
    var cw = Math.max(1e-3, r.right - r.left);
    var ch = Math.max(1e-3, r.top - r.bottom);
    var nw = Math.max(cw / ratio, (ch / ratio) * (w / h));
    var nh = nw * (h / w);
    var cx = (r.left + r.right) / 2;
    var cy = (r.top + r.bottom) / 2;
    return { left: cx - nw / 2, bottom: cy - nh / 2, w: nw, h: nh };
  }

  var hitArea = null;
  var hitRuns = null;   // 归一化的点击 run（0~1），坐标在 hitShape() 里实时折算
  var hitRunsCount = 0;
  var cssW = 0, cssH = 0;
  // 取景不该只按待机那一帧算：攻击、胜利这些大幅动作会把人和武器甩到框外
  var unionWorld = null;

  function poseAt(name, ratio) {
    var anim = data.findAnimation(name);
    if (!anim) return false;
    state.clearTracks();
    state.setAnimation(0, name, false);
    state.update(Math.max(0.001, anim.duration * ratio));
    state.apply(skeleton);
    skeleton.updateWorldTransform();
    return true;
  }

  // 把会大幅摆动的动作都摆几帧，合出一个「最大占用范围」，取景按它算
  // uv 是像素还是 0..1，看数值就能分辨（老素材里两种都出现过）
  function uvPixelsSpan(att) {
    if (!att.uvs || !att.uvs.length) return 999;
    var page = (att.region && att.region.page && att.region.page.width) || 512;
    var umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (var i = 0; i + 1 < att.uvs.length; i += 2) {
      var u = att.uvs[i], v = att.uvs[i + 1];
      if (u < umin) umin = u;
      if (u > umax) umax = u;
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    var k = umax <= 1.5 && vmax <= 1.5 ? page : 1;
    return Math.max((umax - umin) * k, (vmax - vmin) * k);
  }

  // 直接按骨骼几何算范围：不依赖 readPixels，也就不会因为画布没准备好而失效
  function geomBounds() {
    if (!skeleton) return null;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var vw = [];
    for (var i = 0; i < skeleton.slots.length; i++) {
      var slot = skeleton.slots[i];
      var att = slot.getAttachment();
      if (!att) continue;
      if (att.uvs && uvPixelsSpan(att) < 2) continue; // 910/911 那批看不见的占位块
      var n = 0;
      if (att instanceof SP.MeshAttachment) {
        n = att.worldVerticesLength;
        if (!n) continue;
        att.computeWorldVertices(slot, 0, n, vw, 0, 2);
      } else if (att instanceof SP.RegionAttachment) {
        n = 8;
        att.computeWorldVertices(slot.bone, vw, 0, 2);
      } else continue;
      for (var j = 0; j < n; j += 2) {
        var x = vw[j], y = vw[j + 1];
        if (x !== x || y !== y) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (minX === Infinity) return null;
    return { left: minX, right: maxX, bottom: minY, top: maxY };
  }

  // 把所有动作都摆几帧，合出一个「最大占用范围」，取景按它算
  var idleBox = null;
  var unionTried = false;
  function extentInfo() {
    if (!unionWorld || !idleBox) return null;
    var w = Math.max(1e-3, unionWorld.right - unionWorld.left);
    var h = Math.max(1e-3, unionWorld.top - unionWorld.bottom);
    return { w: w, h: h, idleW: idleBox.w, idleH: idleBox.h };
  }

  // 量「全部动作的最大范围」：几何包围盒会被占位块骗（910×912 那种），
  // 所以按真实像素来 —— 挑几个代表性动作各取两帧，画一遍、量 alpha 框，取并集。
  function sampleUnion() {
    if (!skeleton || !state || !data) return null;
    var g = null;
    try { g = geomBounds(); } catch (e) { g = null; }
    if (!g) return null;
    var saved = view;
    var pad = Math.max(g.right - g.left, g.top - g.bottom) * 2;
    view = viewForWorld({ left: g.left - pad, right: g.right + pad, bottom: g.bottom - pad, top: g.top + pad }, 1);
    applyView();
    var anims = data.animations.map(function (a) { return a.name; }).filter(function (n) { return n.indexOf('000000_') !== 0; });
    var want = [/_idle$/, /_attack$/, /_die$/, /_joy_long$/, /_landing$/, /_run$/];
    var pick = [], w, i, hit;
    for (w = 0; w < want.length; w++) {
      hit = null;
      for (i = 0; i < anims.length; i++) { if (want[w].test(anims[i])) { hit = anims[i]; break; } }
      if (hit && pick.indexOf(hit) < 0) pick.push(hit);
    }
    if (!pick.length) pick = anims.slice(0, 4);
    var box = null, idle = null;
    for (i = 0; i < pick.length; i++) {
      var ratios = [0, 0.5];
      for (var j = 0; j < ratios.length; j++) {
        if (!poseAt(pick[i], ratios[j])) continue;
        paint();
        var r = measureWorld();
        if (!r) continue;
        if (/_idle$/.test(pick[i]) && j === 0) idle = r;
        if (!box) box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        else {
          if (r.left < box.left) box.left = r.left;
          if (r.right > box.right) box.right = r.right;
          if (r.top > box.top) box.top = r.top;
          if (r.bottom < box.bottom) box.bottom = r.bottom;
        }
      }
    }
    view = saved;
    applyView();
    state.clearTracks();
    state.setAnimation(0, loopName, true);
    state.update(0);
    state.apply(skeleton);
    skeleton.updateWorldTransform();
    paint();
    if (!box || !idle) return null;
    idleBox = { w: Math.max(1e-3, idle.right - idle.left), h: Math.max(1e-3, idle.top - idle.bottom) };
    return (unionWorld = box);
  }

  function buildHit(runs, dpr) {
    if (!runs || !runs.length) return null;
    var parts = [];
    for (var i = 0; i < runs.length; i++) {
      var a = runs[i];
      var x0 = (a[0] / dpr).toFixed(1), x1 = ((a[1] + 1) / dpr).toFixed(1);
      var y0 = (a[2] / dpr).toFixed(1), y1 = ((a[3] + 1) / dpr).toFixed(1);
      parts.push('M' + x0 + ' ' + y0 + 'H' + x1 + 'V' + y1 + 'H' + x0 + 'Z');
    }
    return 'path("' + parts.join('') + '")';
  }

  function setContent(r, runs) {
    var w = canvas.width, h = canvas.height;
    var dpr = w / (cssW || canvas.clientWidth || w);
    var ux = view.w / w;
    var uy = view.h / h;
    var left = (r.left - view.left) / ux;
    var right = (r.right - view.left) / ux;
    var top = (view.bottom + view.h - r.top) / uy;
    var bottom = (view.bottom + view.h - r.bottom) / uy;
    var footBottom = (view.bottom + view.h - (isFinite(r.footBottom) ? r.footBottom : r.bottom)) / uy;
    content = {
      left: left / dpr,
      top: top / dpr,
      right: right / dpr,
      bottom: bottom / dpr,
      footBottom: footBottom / dpr,
      width: (right - left) / dpr,
      height: (bottom - top) / dpr
    };
    var rr = runs || (r && r.runs) || null;
    if (log) {
      var ymin = 1e9, ymax = -1, lastRun = '-';
      if (rr && rr.length) {
        for (var ri = 0; ri < rr.length; ri++) { if (rr[ri][2] < ymin) ymin = rr[ri][2]; if (rr[ri][3] > ymax) ymax = rr[ri][3]; }
        lastRun = rr[rr.length - 1][0] + ',' + rr[rr.length - 1][2] + '-' + rr[rr.length - 1][3];
      }
      log('sethit runs=' + (rr ? rr.length : 'null') + ' dpr=' + dpr.toFixed(3)
        + ' cv=' + w + 'x' + h + ' css=' + Math.round(cssW || 0) + 'x' + Math.round(cssH || 0)
        + ' yspan=' + (ymax >= 0 ? (ymin + '-' + ymax) : '-')
        + ' last=' + lastRun);
    }
    // 没有新 runs 就把旧点击路径作废：切形态/换角色后旧形状还挂着，点哪儿都偏
    // 多次测量会互相覆盖：stillView 的整张测量（runs 多）比中途的部分测量（runs 少）全，
    // 只让更全的一侧生效，否则后面一次「只量到上半身」的测量会把好路径顶掉
    // 存「归一化」的 run（0~1，相对这次测量的缓冲区），真正的坐标等到
    // hitShape() 被调用时再按当时的画布尺寸折算。
    // 以前在测量那一刻就折算成 CSS 像素存下来：只要之后画布又变过一次尺寸
    // （首帧切换几乎必然发生），存好的路径就整体偏掉 —— 屏幕上就是「可点区域在旁边」。
    var measW = Math.max(1, w), measH = Math.max(1, h);
    if (rr && rr.length) {
      var norm = [];
      for (var hi = 0; hi < rr.length; hi++) {
        norm.push([rr[hi][0] / measW, (rr[hi][1] + 1) / measW, rr[hi][2] / measH, (rr[hi][3] + 1) / measH]);
      }
      if (!hitRuns || norm.length >= hitRuns.length) { hitRuns = norm; hitRunsCount = norm.length; }
    }
  }

  // 小人的真实像素范围：立绘那边同样做，两边百分比才是同一个意思
  function measureChibi() {
    chibiContent = null;
    if (!skeleton) return;
    var keepW = canvas.width, keepH = canvas.height;
    var keepView = view;
    try {
      canvas.width = 1024;
      canvas.height = 1024;
      var g = null;
      try { g = geomBounds(); } catch (e) { g = null; }
      if (g) {
        var pad = Math.max(g.right - g.left, g.top - g.bottom) * 0.35;
        view = viewForWorld({ left: g.left - pad, right: g.right + pad, bottom: g.bottom - pad, top: g.top + pad }, 0.98);
      } else {
        fitView();
      }
      if (!view) fitView();
      if (view) applyView();
      updatePose(0);
      paint();
      var m = measureWorld();
      var mw = m ? (m.right - m.left) : 0, mh = m ? (m.top - m.bottom) : 0;
      if (m && mw > 1 && mh > 1) {
        chibiContent = { w: mw, h: mh, cx: (m.left + m.right) / 2, cy: (m.top + m.bottom) / 2 };
      }
    } catch (e) { chibiContent = null; }
    canvas.width = keepW;
    canvas.height = keepH;
    view = keepView;
    if (view) applyView();
  }

  function refit() {
    if (log) log('refit:enter mode=' + mode + ' chibi=' + (chibiContent ? Math.round(chibiContent.w) + 'x' + Math.round(chibiContent.h) : 'null') + ' target=' + charTargetH + ' cv=' + canvas.width + 'x' + canvas.height);
    // 小人：按「加载时量好的真实范围」定尺，人物高度 = 界面给的 charTargetH。
    // 这样百分比和真实像素一一对应，拖动/调大小也不会因为重新量像素而漂移。
    if (mode !== 'still' && chibiContent && charTargetH > 0) {
      var dprC = canvas.width / (cssW || canvas.width || 1);
      var sU = (charTargetH * dprC) / Math.max(1, chibiContent.h);
      var vwC = canvas.width / sU, vhC = canvas.height / sU;
      // 幕布左 1 格、人物 1 格、右 2 格：人物中心放在画布 37.5% 处，不再居中，右侧才有足够动作空间
      view = { left: chibiContent.cx - vwC * charAnchorX, bottom: chibiContent.cy - vhC * (1 - charAnchorY), w: vwC, h: vhC };
      applyView();
      drawScene();
      var rr = measureWorld();
      if (rr) setContent(rr);
      if (log) log('refit:chibi target=' + charTargetH + ' sU=' + sU.toFixed(4)
        + ' artWorld=' + (rr ? Math.round(rr.top - rr.bottom) : 'null')
        + ' artCss=' + (rr ? Math.round((rr.top - rr.bottom) * sU / dprC) : 'null')
        + ' artBuf=' + (rr ? Math.round((rr.top - rr.bottom) * sU) : 'null')
        + ' cv=' + canvas.width + 'x' + canvas.height + ' css=' + Math.round(cssW) + 'x' + Math.round(cssH));
      return true;
    }

    // 立绘（以及拿不到并集时的兜底）：先用一个「肯定装得下」的大视角画一遍，量出真正有像素的区域；
    // 几何包围盒会把透明留白也算进去（占位块尤其夸张），按它取景人就会显小。
    var g = null;
    try { g = geomBounds(); } catch (e) { g = null; }
    if (g) {
      var pad = Math.max(g.right - g.left, g.top - g.bottom) * 0.35;
      view = viewForWorld({ left: g.left - pad, right: g.right + pad, bottom: g.bottom - pad, top: g.top + pad }, 0.98);
      applyView();
    }
    drawScene();
    var r = measureWorld();
    if (!r) return false;
    // 只按「非空白部分」定尺，再留一点余量给动作
    // 1.18 / (0.7 × 0.8) ≈ 2.11：在上一次 70% 的基础上再缩到 80%
    var mw = Math.max(1e-3, (r.right - r.left) * 2.108);
    var mh = Math.max(1e-3, (r.top - r.bottom) * 2.108);
    var rcx = (r.left + r.right) / 2, rcy = (r.top + r.bottom) / 2;
    view = viewForWorld({ left: rcx - mw / 2, right: rcx + mw / 2, bottom: rcy - mh / 2, top: rcy + mh / 2 }, fill);
    applyView();
    drawScene();
    var r2 = measureWorld() || r;
    setContent(r2);
    if (log) log('refit:geom art=' + (r2 ? Math.round((r2.right - r2.left)) + 'x' + Math.round((r2.top - r2.bottom)) : 'null')
      + ' css=' + (r2 ? Math.round((r2.right - r2.left) / (canvas.width / (cssW || canvas.width || 1))) + 'x' + Math.round((r2.top - r2.bottom) / (canvas.width / (cssW || canvas.width || 1))) : 'null'));
    return true;
  }

  function canRun() {
    if (disposed || !active || !wantRun || !skeleton) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    return mode === 'still' || !!state;
  }

  function targetInterval(now) {
    if (now < boostUntil) return FRAME_MS_ACTIVE;
    if (mode === 'still') return talking ? 1000 / 30 : FRAME_MS_STILL;
    return FRAME_MS_CHIBI;
  }

  function boost(ms) {
    var until = nowMs() + (ms || 1500);
    if (until > boostUntil) boostUntil = until;
    kick();
  }

  function kick() {
    if (raf || !canRun()) return;
    last = 0;
    nextFrameAt = 0;
    if (perf.enabled) perf.lastAt = 0;
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (!canRun()) return;
    if (!last) { last = now; nextFrameAt = now; }
    var interval = targetInterval(now);
    if (!nextFrameAt) nextFrameAt = now;
    if (now + 0.5 < nextFrameAt) {
      raf = requestAnimationFrame(frame);
      return;
    }
    // 落后太多时直接对齐当前帧，不补画；避免卡顿后出现一串追赶帧。
    if (nextFrameAt < now - interval) nextFrameAt = now;
    nextFrameAt += interval;
    var dt = (now - last) / 1000;
    last = now;
    if (!isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.25) dt = 0.25;

    var t0 = 0;
    if (perf.enabled) {
      if (perf.lastAt) {
        var delta = now - perf.lastAt;
        pushCap(perf.deltas, delta);
        if (delta > 50) perf.longFrames++;
      }
      perf.lastAt = now;
      t0 = nowMs();
    }
    updatePose(dt);
    var t1 = perf.enabled ? nowMs() : 0;
    paint();
    if (perf.enabled) {
      var t2 = nowMs();
      pushCap(perf.update, t1 - t0);
      pushCap(perf.paint, t2 - t1);
      perf.frames++;
    }

    raf = requestAnimationFrame(frame);
  }

  function patchAttachments(target) {
    // 这份 3.6 运行时不会补 region/mesh 的 offset 与 uv，缺了整张图都是 NaN
    var src = target || data;
    for (var i = 0; i < src.skins.length; i++) {
      var atts = src.skins[i].attachments;
      for (var j = 0; j < atts.length; j++) {
        var map = atts[j];
        if (!map) continue;
        for (var k in map) {
          var a = map[k];
          if (a instanceof SP.RegionAttachment) a.updateOffset();
          else if (a instanceof SP.MeshAttachment) a.updateUVs();
        }
      }
    }
  }

  // ---- 立绘形态 ----

  function mouthName() {
    if (!talking) return 'mouthClose';
    var k = Math.floor(mouthClock * 9) % 3;
    return k === 0 ? 'mouthOpen' : (k === 1 ? 'mouthOpen2' : 'mouthIdle');
  }

  function stillApply() {
    var skin = stillData.findSkin(expression) || stillData.findSkin('normal');
    var def = stillData.findSkin('default');
    stillSkeleton.setSkinByName(skin.name);
    var slots = stillSkeleton.slots;
    var eye = blinkLeft > 0 ? 'eyeClose' : 'eyeOpen';
    var mouth = mouthName();
    for (var i = 0; i < slots.length; i++) {
      var nm = stillData.slots[i].name;
      var want = null;
      if (nm === 'base') want = 'base';
      else if (nm === 'eyeOpen' || nm === 'eyeClose') want = eye;
      else if (nm.indexOf('mouth') === 0) want = mouth;
      var att = null;
      if (want) {
        if (nm === 'base') att = def ? def.getAttachment(i, 'base') : null;
        else att = skin.getAttachment(i, want) || (def ? def.getAttachment(i, want) : null);
      }
      slots[i].setAttachment(att || null);
    }
  }

  function updateStill(dt) {
    dt = dt || 0;
    blinkLeft -= dt;
    nextBlink -= dt;
    if (blinkLeft <= 0 && nextBlink <= 0) {
      blinkLeft = 0.13;
      nextBlink = 2.6 + Math.random() * 3.2;
    }
    if (talking) mouthClock += dt;
    if (!stillSkeleton) return;
    stillApply();
    stillSkeleton.updateWorldTransform();
  }

  // 整张立绘都放进画布里，缩到框子的 70%，居中
  // 幕布加高后人物再缩 0.9 倍：0.97 × 0.9 ÷ (480/373)
  var STILL_FILL = 0.68;
  var fitInfo = null;
  // 立绘人物的目标高度（CSS 像素）：由界面按百分比传进来，取景只认它，不认幕布高度
  var charTargetH = 0;
  var lastStillView = null;
  function setCharHeight(px) { charTargetH = Math.max(40, Math.round(Number(px) || 0)); }
  // 立绘取景：先量化出来的内容框，再按它定尺 —— 立绘 png 四周有透明边，
  // 用素材外框（stillBase）当尺子会把人画小、并在底部留出一圈空白。
  function refitStill() {
    if (!stillSkeleton || !stillBase) return false;
    var cw0 = canvas.width, ch0 = canvas.height;
    if (!cw0 || !ch0) return false;
    var b = stillBase;
    var pad = Math.max(b.w, b.h) * 0.4;
    view = viewForWorld({ left: b.x - pad, right: b.x + b.w + pad, top: b.y + b.h + pad, bottom: b.y - pad }, 1);
    applyView();
    stillApply();
    stillSkeleton.updateWorldTransform();
    paint();
    var m = measureWorld();
    if (!m) return false;
    var mw = m.right - m.left, mh = m.top - m.bottom;
    if (!(mw > 0) || !(mh > 0)) return false;
    var dprS = cw0 / (cssW || cw0);
    var targetH = (charTargetH > 0 ? charTargetH : 300) * dprS;
    var sUnit = targetH / mh;
    if (sUnit * mw > cw0 * 0.98) sUnit = (cw0 * 0.98) / mw;   // 宽了就让着宽
    var vw = cw0 / sUnit, vh = ch0 / sUnit;
    // 底对齐：内容底边贴画布下沿，脚底就是画布下沿
    view = { left: (m.left + m.right) / 2 - vw / 2, bottom: m.bottom, w: vw, h: vh };
    lastStillView = { sUnit: sUnit, cv: cw0 + 'x' + ch0, css: (cssW || 0) + 'x' + (cssH || 0),
      bw: b.w, bh: b.h, artH: Math.round(mh * sUnit), view: view, charTargetH: charTargetH };
    applyView();
    stillApply();
    stillSkeleton.updateWorldTransform();
    paint();
    return true;
  }

  // 人物在画布里的真实宽高比（app 用它算幕布宽度，保证不裁）
  function contentAspect() {
    // 用几何外框（stillBase）算宽高比：它是骨架自带的，跟画布大小、测量时机都无关。
    // 以前用 stillContent（像素测量结果），画布一变它就可能量出个 2/3 之类的怪比例，
    // 于是画布宽度被算成人物高的一半 —— 屏幕上就是「人突然缩小一半」。
    if (stillBase && stillBase.h > 0 && stillBase.w > 0) {
      var asp = stillBase.w / stillBase.h;
      if (asp > 0.3 && asp < 3) return asp;
    }
    if (!stillContent) return 0;
    return stillContent.h > 0 ? stillContent.w / stillContent.h : 0;
  }

  // 小人实际内容的宽高比：多人单位的实测宽度比单人宽得多，
  // 固定用素材比例会让幕布算窄，按钮/对话框只能压在人物身上。
  function chibiAspect() {
    if (!chibiContent || !(chibiContent.h > 0)) return 0;
    var asp = chibiContent.w / chibiContent.h;
    return asp > 0.2 && asp < 4 ? asp : 0;
  }

  function stillView() {
    // 先把画布缓冲区对齐到 CSS 尺寸×dpr：不然首帧按旧缓冲区取景，人物会偏大，调一次大小才对
    var dprS = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    // 幕布可能几千像素宽，缓冲区不能跟着涨到显存里放不下；
    // 这里把 dpr 压到「最长边不超过 8192」，画面只是采样精度降一点，取景比例不变
    // CSS 尺寸以 style 为准：React 刚渲染完时 cssW 还是上一次 resize 留下的旧值，
    // 按旧值对齐缓冲区，首帧就会按错误的画布取景（人偏大/偏小），动一下才对
    var st = canvas.style || {};
    var styleW = parseFloat(st.width) || 0;
    var styleH = parseFloat(st.height) || 0;
    var cw0 = styleW || cssW || canvas.clientWidth || 1;
    var ch0 = styleH || cssH || canvas.clientHeight || 1;
    cssW = cw0;
    cssH = ch0;
    dprS = Math.min(dprS, 8192 / Math.max(1, cw0), 8192 / Math.max(1, ch0));
    var wantW = Math.round(cw0 * dprS);
    var wantH = Math.round(ch0 * dprS);
    if (canvas.width !== wantW || canvas.height !== wantH) {
      canvas.width = wantW;
      canvas.height = wantH;
    }
    var w = canvas.width, h = canvas.height;
    var b = stillBase;
    if (!b) return;

    // 取景只认几何尺寸：用建模时量好的 stillBase，不去看像素。
    // 以前按「量出来的像素框」定比例，一旦画布把立绘切掉，量到的框就偏小 → 人物被放大 → 切得更多，
    // 于是越调越大的死循环；几何量是固定的，怎么 resize 都不会跑。
    var bw = Math.max(1, b.w);
    var bh = Math.max(1, b.h);
    var dpr = w / (cssW || w);
    // 按「缓冲区高度」等比缩放到 STILL_FILL：缓冲区多大人物就多高，永远整张进框。
    // 这样即使缓冲区被别处改成非 dpr 尺寸（以前就是被 React 的 width 属性冲掉），
    // 也只会整体缩小，绝不会出现「人物比框大、上下被切」。
    // 按「真正有像素的范围」定尺：留白多的角色不会被缩得比别人小
    // 只用几何外框：像素量测（stillContent）会被画布尺寸、测量时机带歪，
    // 一旦量小了人物就被放大画出画布 —— 屏幕上就是「幕布没变、人变大了」
    var c = { w: bw, h: bh, cx: b.x + bw / 2, cy: b.y + bh / 2 };
    var cw2 = Math.max(1, c.w), ch2 = Math.max(1, c.h);
    // 缩放只认界面给的「人物目标高」（CSS 像素），不从画布尺寸反推：
    // 首帧 canvas.style 还是上一帧的值，用画布高定尺会正好差一个 STILL_FILL，
    // 表现为「刚加载偏大，按一下大小才对」
    // 人物永远填满画布：画布高本身就是「人物该多高」（app 那边 HEIGHT = 目标像素高）。
    // 不再读 charTargetH —— 那是另一条路径传进来的数，一旦和画布不同步，
    // 就会出现「幕布没变、人变小了」这种错位。
    stillViewN++;
    if (Math.abs(ch2 - lastCh2) > 0.5 || Math.abs(h - lastH2) > 0.5) {
      lastCh2 = ch2; lastH2 = h;
      if (log) log('sv content=' + Math.round(cw2) + 'x' + Math.round(ch2) + ' buf=' + w + 'x' + h
        + ' sUnit=' + (h / ch2).toFixed(4) + ' target=' + charTargetH);
    }
    // 还原到「整张进框」：宽高都装得下，居中；不做像素测量、不读目标高
    // 高度说了算：人物高度刚好填满画布；画布宽度由 app 按同一比例算，保证不裁
    var sUnit, vw, vh, cx, cy;
    cx = c.cx;
    cy = c.cy;
    if (stillPadTop > 0 && charTargetH > 0) {
      // 外部窗：画布比人物大一圈，四周要留出浮层的位置。
      // 人物按 charTargetH 定尺，再按锚点摆进画布，多出来的就是留白。
      var dprShow = w / (cssW || w);
      sUnit = (charTargetH * dprShow) / Math.max(1, c.h);
      vw = w / sUnit;
      vh = h / sUnit;
      view = { left: cx - vw * charAnchorX, bottom: cy - vh * (1 - charAnchorY), w: vw, h: vh };
    } else {
      sUnit = h / Math.max(1, c.h);
      vw = w / sUnit;
      vh = h / sUnit;
      view = { left: cx - vw / 2, bottom: cy - vh / 2, w: vw, h: vh };
    }
    applyView();
    updatePose(0);
    paint();
    var r2 = measureWorld();
    if (r2) setContent(r2);
    if (log) log('stillview cv=' + w + 'x' + h + ' css=' + Math.round(cw0) + 'x' + Math.round(ch0)
      + ' unit=' + sUnit.toFixed(4) + ' art=' + Math.round(c.content ? c.h * sUnit : bh * sUnit)
      + ' target=' + charTargetH + ' content=' + (stillContent ? Math.round(stillContent.w) + 'x' + Math.round(stillContent.h) : 'null'));
    lastStillView = {
      sUnit: sUnit, cv: w + 'x' + h, css: (cssW || 0) + 'x' + (cssH || 0),
      bw: Math.round(bw), bh: Math.round(bh), artH: Math.round(bh * sUnit),
      view: { left: Math.round(view.left), bottom: Math.round(view.bottom), w: Math.round(view.w), h: Math.round(view.h) },
      charTargetH: charTargetH
    };
    fitInfo = r2 ? { boxW: Math.round(r2.right - r2.left), boxH: Math.round(r2.top - r2.bottom), cvW: w, cvH: h, cssW: cssW, cssH: cssH } : null;
    if (chipHook) {
      var artBuf = Math.round(bh * sUnit);
      var dprShow = cssW ? w / cssW : 1;
      try {
        chipHook('cv ' + w + 'x' + h + '  css ' + Math.round(cssW) + 'x' + Math.round(cssH)
          + '  dpr ' + dprShow.toFixed(2)
          + '  art ' + artBuf + '=css ' + Math.round(artBuf / (dprShow || 1))
          + '  target ' + charTargetH
          + '  ct ' + (r2 ? Math.round(r2.right - r2.left) + 'x' + Math.round(r2.top - r2.bottom) : 'null'));
      } catch (eC) {}
    }
    showCanvas(true);
  }

  function clearCanvas() {
    // 换立绘前调用：停帧、清屏，画布上不再留上一张的画面
    stop();
    if (gl) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    hitArea = null;
    hitRuns = null;
    hitRunsCount = 0;
  }

  function disposeStill() {
    hitArea = null; hitRuns = null; hitRunsCount = 0; // 立绘骨架一卸，旧点击路径就不能再留着
    if (stillTex) { try { stillTex.dispose(); } catch (e) {} stillTex = null; }
    stillData = null;
    stillSkeleton = null;
    stillContent = null;
  }

  function buildStill(id) {
    showCanvas(false);
    var sid = id || stillId;
    return Promise.all([
      cached('bin', stillPath(sid, 'skel')),
      cached('text', stillPath(sid, 'atlas')),
      cached('img', stillPath(sid, 'png'))
    ]).then(function (got) {
      disposeStill();
      stillId = sid;
      stillTex = new SP.webgl.GLTexture(gl, got[2]);
      var atlas = new SP.TextureAtlas(got[1], function () { return stillTex; });
      var raw = new Uint8Array(got[0]);
      stillData = new SP.SkeletonBinary(new SP.AtlasAttachmentLoader(atlas)).readSkeletonData(raw.buffer);
      patchAttachments(stillData);
      stillSkeleton = new SP.Skeleton(stillData);
      skeleton = stillSkeleton;
      stillSkeleton.setSkinByName(EXPRESSIONS.indexOf(expression) >= 0 ? expression : 'normal');
      stillSkeleton.setToSetupPose();
      stillApply();
      stillSkeleton.updateWorldTransform();
      // 只留身体那一片量尺寸：立绘里那些背景石块和翅膀会把画面撑得很宽
      var slots = stillSkeleton.slots;
      var kept = [];
      for (var i = 0; i < slots.length; i++) {
        kept.push(slots[i].getAttachment());
        if (stillData.slots[i].name !== 'base') slots[i].setAttachment(null);
      }
      stillSkeleton.updateWorldTransform();
      var off = new SP.Vector2(), sz = new SP.Vector2();
      stillSkeleton.getBounds(off, sz, []);
      stillBase = { x: off.x, y: off.y, w: sz.x, h: sz.y };
      // 眼睛的位置就代表脸在哪，取景以它为准，比整张图稳
      stillFace = null;
      for (var q = 0; q < stillData.slots.length; q++) {
        if (stillData.slots[q].name !== 'eyeOpen') continue;
        var eAtt = stillData.findSkin('normal').getAttachment(q, 'eyeOpen');
        if (!eAtt) break;
        var ev = new Float32Array(8);
        eAtt.computeWorldVertices(stillSkeleton.slots[q].bone, ev, 0, 2);
        var ex = [ev[0], ev[2], ev[4], ev[6]], ey = [ev[1], ev[3], ev[5], ev[7]];
        var minX = Math.min(ex[0], ex[1], ex[2], ex[3]);
        var maxX = Math.max(ex[0], ex[1], ex[2], ex[3]);
        var minY = Math.min(ey[0], ey[1], ey[2], ey[3]);
        var maxY = Math.max(ey[0], ey[1], ey[2], ey[3]);
        stillFace = { cx: (minX + maxX) / 2, top: maxY, w: maxX - minX };
        break;
      }
      for (var k = 0; k < slots.length; k++) slots[k].setAttachment(kept[k]);
      stillSkeleton.updateWorldTransform();
      // 量一遍真正有像素的范围：每张立绘周围留白不同，
      // 只按几何框定高，看起来就是一个角色大一个角色小
      try {
        // 测量要用足够大的缓冲区：拿当前画布（可能还是小人尺寸）去画，
        // 内容会被裁到画布边上，量出来偏小 → 再按它定尺，人物反而比目标大
        var keepW = canvas.width, keepH = canvas.height;
        canvas.width = 1024;
        canvas.height = 1024;
        var big = Math.max(stillBase.w, stillBase.h);
        var padBig = big * 0.6;
        view = viewForWorld({
          left: stillBase.x - padBig, right: stillBase.x + stillBase.w + padBig,
          bottom: stillBase.y - padBig, top: stillBase.y + stillBase.h + padBig
        }, 0.98);
        applyView();
        // 不能走 updatePose(0)：此刻 mode 还是 'chibi'，它会拿小人的 AnimationState
        // 去 apply 立绘骨架，track 指向不存在的 slot，报 undefined.color。只摆姿势即可。
        stillApply();
        stillSkeleton.updateWorldTransform();
        paint();
        var mc = measureWorld();
        // measureWorld 给的是 left/right/top/bottom，没有 width/height 字段
        var mcw = mc ? (mc.right - mc.left) : 0;
        var mch = mc ? (mc.top - mc.bottom) : 0;
        if (mc && mcw > 1 && mch > 1) {
          stillContent = {
            w: mcw, h: mch,
            cx: (mc.left + mc.right) / 2, cy: (mc.top + mc.bottom) / 2
          };
        } else {
          stillContent = null;
        }
        if (log) log('stillmeasure mc=' + (mc ? Math.round(mcw) + 'x' + Math.round(mch) : 'null')
          + ' buf=' + canvas.width + 'x' + canvas.height + ' base=' + Math.round(stillBase.w) + 'x' + Math.round(stillBase.h));
        canvas.width = keepW;
        canvas.height = keepH;
      } catch (eMC) {
        stillContent = null;
        if (log) log('stillmeasure:err ' + (eMC && eMC.message) + ' @ ' + String((eMC && eMC.stack) || '').split('\n').slice(0, 4).join(' | '));
      }
      if (shotHook && !firstShot) { firstShot = true; try { shotHook('stillfirst'); } catch (eF) {} }
      return true;
    });
  }

  // 立绘首帧取景：等一帧让布局落定，再重算两遍（幂等，尺寸不变时结果也不变）
  var settledShot = false;
  var stillViewN = 0, lastCh2 = 0, lastH2 = 0;
  var firstShot = false;
  var shotHook = null;
  function setShotHook(fn) { shotHook = fn || null; }
  var chipHook = null;
  function setChipHook(fn) { chipHook = fn || null; }
  function settleStillView() {
    if (typeof requestAnimationFrame !== 'function') return;
    var runs = 0;
    function tick() {
      if (disposed || mode !== 'still' || !stillSkeleton) return;
      // 首帧可能还是按上一个形态的 CSS 尺寸算的；每拍都按当前 style 重新对齐缓冲
      var sw = parseFloat((canvas.style && canvas.style.width) || '') || 0;
      var sh = parseFloat((canvas.style && canvas.style.height) || '') || 0;
      if (sw > 0 && sh > 0 && (Math.abs(cssW - sw) > 0.5 || Math.abs(cssH - sh) > 0.5)) resize(sw, sh);
      stillView();
      if (++runs < 2) requestAnimationFrame(tick);
      else if (shotHook && !settledShot) { settledShot = true; try { shotHook('stillready'); } catch (eS) {} }
    }
    requestAnimationFrame(tick);
  }

  function setMode(next) {
    if (next !== 'still' && next !== 'chibi') return Promise.resolve(false);
    if (next === mode && skeleton) return Promise.resolve(false);
    stop();
    var mine = ++token;
    if (next === 'still') {
      return buildStill().then(function () {
        if (disposed || mine !== token) return false;
        mode = 'still';
        state = null;
        stateData = null;
        current = '';
        stillView();
        start();
        boost(900);
        // 首帧常常还在布局里（clientWidth/样式刚变），按稳定后的尺寸再取一次景
        settleStillView();
        return true;
      });
    }
    mode = 'chibi';
    log('sc:setMode:chibi:unit=' + (unit ? unit.id : 'none'));
    // 启动就直接进立绘的话，小人一次都没加载过：这里不能假装成功，得让上层把角色给我
    if (!unit) return Promise.resolve(false);
    // 走 setUnit 同一条路：这样「切形态」和「换角色」不会各自加载一份
    return setUnit(unit).then(function () { return true; });
  }

  // 换一张立绘：素材按 id 走，宿主机第一次会去源站拉一次再缓存
  function setStill(id) {
    showCanvas(false);
    id = String(id || '');
    if (!/^[0-9A-Za-z_]+$/.test(id)) return Promise.reject(new Error('立绘编号不对：' + id));
    if (id === stillId && stillSkeleton && mode === 'still') return Promise.resolve(false);
    var mine = ++token;
    if (mode !== 'still') stop();
    return buildStill(id).then(function () {
      if (disposed || mine !== token) return false;
      mode = 'still';
      state = null;
      stateData = null;
      current = '';
      stillView();
      start();
      boost(900);
      settleStillView();
      return true;
    });
  }

  function setExpression(name) {
    if (EXPRESSIONS.indexOf(name) < 0) return false;
    expression = name;
    if (mode === 'still' && stillSkeleton) {
      updatePose(0);
      paint();
    }
    return true;
  }

  function setTalking(on) {
    talking = !!on;
    mouthClock = 0;
    if (talking) boost(1200);
  }

  function idleName() {
    // 单位专属骨架的动画名用的是单位 id（107001_idle），不是职业号
    var want = unit.id + '_idle';
    if (data.findAnimation(want)) return want;
    want = unit.type + '_idle';
    if (data.findAnimation(want)) return want;
    for (var i = 0; i < data.animations.length; i++) {
      if (/_idle$/.test(data.animations[i].name)) return data.animations[i].name;
    }
    return data.animations[0].name;
  }

  function disposeSkeleton() {
    unionWorld = null;
    unionTried = false;
    idleBox = null;
    if (revertTimer) {
      clearTimeout(revertTimer);
      revertTimer = 0;
      // 上一个是「点了列表、等着回待机」的动作：底子要还原成默认待机，
      // 不然紧接着点一个一次性动作，播完会退回那个临时动作上去
      if (holdActive) { holdActive = false; loopName = DEFAULT_LOOP || loopName; }
    }
    if (texture) {
      try { texture.dispose(); } catch (e) {}
      texture = null;
    }
    data = null;
    animSources = [];
    bodylessNames = null;
    skeleton = null;
    stateData = null;
    state = null;
  }

  function build(u) {
    return Promise.all([
      cached('bin', (u.files && u.files.base) || 'common/000000_CHARA_BASE.cysp'),
      cached('bin', (u.files && u.files.class) || classes[u.type]),
      cached('bin', u.files.cysp),
      cached('text', u.files.atlas),
      cached('img', u.files.png)
    ]).then(function (got) {
      // 只有真的自带「单位专属公共骨骼」时才跳过附加动作；
      // 普通角色虽然 files.base/class 也填了路径，但那只是兜底到 000000 的同一份，
      // 不能因此把它们那 28 个公共附加动作丢掉（丢了菜单里就没有「公共」这一组）
      var ownSkeleton = !!(u.files && u.files.own);
      var extras = ownSkeleton ? [] : ['DEAR', 'NO_WEAPON', 'POSING', 'RACE', 'RUN_JUMP', 'SMILE'].map(function (n) {
        return cached('bin', 'common/000000_' + n + '.cysp');
      });
      return Promise.all(extras).then(function (extra) {
        var buf = assemble(got[0], got[1], got[2], extra);
        disposeSkeleton();
        texture = new SP.webgl.GLTexture(gl, got[4]);
        var atlas = new SP.TextureAtlas(got[3], function () { return texture; });
        data = new SP.SkeletonBinary(new SP.AtlasAttachmentLoader(atlas)).readSkeletonData(buf.buffer);
        patchAttachments();

        // 拼接顺序固定是 职业通用 → 单位专属 → 公共附加；记下来源，动作菜单才能正确分组
        animSources = [];
        var ci;
        for (ci = 0; ci < animCount(got[1]); ci++) animSources.push('class');
        for (ci = 0; ci < animCount(got[2]); ci++) animSources.push('chara');
        for (ci = 0; ci < extra.length; ci++) {
          for (var ei = 0; ei < animCount(extra[ci]); ei++) animSources.push('extra');
        }

        skeleton = new SP.Skeleton(data);
        skeleton.setSkinByName('default');
        skeleton.setToSetupPose();
        bounds = computeBounds(skeleton);

        stateData = new SP.AnimationStateData(data);
        stateData.defaultMix = 0.2;
        state = new SP.AnimationState(stateData);
        loopName = idleName();
        DEFAULT_LOOP = loopName;
        current = loopName;
        state.setAnimation(0, loopName, true);
        return { unit: u.id, animations: data.animations.length, playing: loopName };
      });
    });
  }

  var loadingPromise = null;

  function loadUnit(u) {
    hitArea = null; hitRuns = null; hitRunsCount = 0; // 换骨架，点击路径重来
    unit = u;
    var mine = ++token;
    stop();
    log('sc:loadUnit:' + u.id + ':start');
    showCanvas(false);
    var p = build(u).then(function (info) {
      log('sc:loadUnit:' + u.id + ':built');
      if (disposed || mine !== token) return info;
      // 量一次「非透明区域」：之后人物高度就按界面给的 charTargetH 一一对应
      measureChibi();
      fitView();
      refit();
      start();
      boost(900);
      showCanvas(true);
      return info;
    });
    loadingPromise = p;
    p.then(function () { if (loadingPromise === p) loadingPromise = null; },
           function () { if (loadingPromise === p) loadingPromise = null; showCanvas(true); });
    return p;
  }

  function bootstrap(first) {
    initGL();
    initPerf();
    return Promise.resolve(source.classes()).then(function (map) {
      classes = map || {};
      return loadUnit(first);
    });
  }

  function setUnit(u) {
    if (!u || disposed || !u.files) return Promise.resolve(null);
    log('sc:setUnit:' + u.id + ':mode=' + mode);
    if (mode === 'still') {
      // 从立绘切回小人：只加载目标这一个。以前是先 setMode('chibi') 把旧角色铺上去，
      // 再加载新角色；两次异步加载抢同一块画布，谁后完成就显示谁。
      mode = 'chibi';
      state = null;
      stateData = null;
      current = '';
      disposeStill();
      return loadUnit(u);
    }
    if (unit && unit.id === u.id && skeleton) return Promise.resolve(null);
    return loadUnit(u);
  }

  // 高兴、胜利 跳完之后接对应的“收”动作（按后缀配，不写死角色）
  var CHAIN = {
    joy_short: 'joy_short_return',
    joy_long: 'joy_long_return'
  };

  function chained(name) {
    var cut = name.indexOf('_');
    if (cut < 0) return null;
    var head = name.slice(0, cut);
    var tail = name.slice(cut + 1);
    var next = CHAIN[tail];
    return next ? head + '_' + next : null;
  }

  // 点动作列表里的常驻动作，播多久回默认待机
  var HOLD_MS = 2000;
  var holdActive = false;
  // 默认待机名（建骨架时记下来，回退时用它，而不是「上一个点过的动作」）
  var DEFAULT_LOOP = '';

  function playOnce(name, after) {
    // 一次性动作永远回默认待机；如果之前点过列表里的常驻动作，先把临时底清掉。
    if (holdActive) { holdActive = false; loopName = DEFAULT_LOOP || loopName; }
    var anim = data.findAnimation(name);
    if (!anim) { after(); return false; }
    if (name !== current) stateData.setMix(current, name, 0.2);
    state.setAnimation(0, name, false);
    current = name;
    var ms = Math.max(120, anim.duration * 1000 - 120);
    revertTimer = setTimeout(function () {
      revertTimer = 0;
      if (disposed || !state || !stateData) return;
      after();
    }, ms);
    return true;
  }

  function backToLoop() {
    var back = loopName || DEFAULT_LOOP;
    if (!back) return;
    loopName = back;
    if (back !== current) stateData.setMix(current, back, 0.2);
    state.setAnimation(0, back, true);
    current = back;
  }

  function setAnimation(name, options) {
    if (mode === 'still') return false;
    if (!data || !state || !stateData) return false;
    var anim = data.findAnimation(name);
    if (!anim) return false;
    var once = !!(options && options.once);
    var hold = !!(options && options.hold);
    if (revertTimer) { clearTimeout(revertTimer); revertTimer = 0; }
    if (!once) {
      if (name !== current) stateData.setMix(current, name, 0.2);
      state.setAnimation(0, name, true);
      current = name;
      loopName = name;
      holdActive = !!hold;
      // 只有「从动作列表里点出来」的要有时间限制：hold=true 时 2 秒回默认待机。
      // 启动恢复、换角色重建这类内部调用不带 hold，就照旧常驻。
      if (hold) {
        var back = DEFAULT_LOOP;
        revertTimer = setTimeout(function () {
          revertTimer = 0;
          if (disposed || !state || !stateData || !back) return;
          holdActive = false;
          loopName = back;
          if (back !== current) stateData.setMix(current, back, 0.2);
          state.setAnimation(0, back, true);
          current = back;
        }, HOLD_MS);
      }
      boost(1600);
      return true;
    }
    playOnce(name, function () {
      var next = chained(name);
      if (next && data.findAnimation(next)) playOnce(next, backToLoop);
      else backToLoop();
    });
    boost(1600);
    return true;
  }

  // 把几段动作串成一次完整表演：普通段按自身时长播完，带 hold 的循环段停指定毫秒。
  // 共用 revertTimer，所以换动作、换角色、dispose 都能把整条序列取消。
  function playSequence(steps, after) {
    if (mode === 'still') return false;
    if (!data || !state || !stateData) return false;
    if (!steps || !steps.length) return false;
    boost(1600);
    if (revertTimer) { clearTimeout(revertTimer); revertTimer = 0; }
    holdActive = false;
    loopName = DEFAULT_LOOP || loopName;
    var i = 0;
    function next() {
      if (disposed || !state || !stateData) return;
      if (i >= steps.length) {
        if (typeof after === 'function') after();
        else backToLoop();
        return;
      }
      var step = steps[i++];
      var nm = step && step.name;
      var anim = nm ? data.findAnimation(nm) : null;
      if (!anim) { next(); return; }
      var hold = step.hold > 0 ? step.hold : 0;
      if (hold) {
        if (nm !== current) stateData.setMix(current, nm, 0.2);
        state.setAnimation(0, nm, true);
        current = nm;
        revertTimer = setTimeout(function () {
          revertTimer = 0;
          next();
        }, hold);
      } else {
        playOnce(nm, next);
      }
    }
    next();
    return true;
  }

  function start() {
    wantRun = true;
    kick();
  }

  function stop() {
    wantRun = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // 看板被别的页面/窗口盖住时，由 app 的 IntersectionObserver 调这里停帧。
  function setActive(on) {
    active = !!on;
    if (!active) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else {
      kick();
    }
  }

  function onDocVisibility() {
    if (typeof document !== 'undefined' && document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else {
      kick();
    }
  }

  function resize(w, h) {
    if (w && h) { cssW = Math.round(w); cssH = Math.round(h); }
    else { cssW = canvas.clientWidth || cssW; cssH = canvas.clientHeight || cssH; }
    // 立绘形态下骨架在 stillSkeleton 里，skeleton 是空的
    if (!skeleton && !stillSkeleton) return;
    stop();
    if (log) log('resize:css=' + cssW + 'x' + cssH + ' buf=' + canvas.width + 'x' + canvas.height + ' mode=' + mode);
    if (mode === 'still') stillView();
    else { fitView(); refit(); }
    start();
  }

  function hitShape() {
    if (!hitRuns || !hitRuns.length) return null;
    var cw = cssW || canvas.clientWidth || canvas.width || 0;
    var ch = cssH || canvas.clientHeight || canvas.height || 0;
    if (!(cw > 1) || !(ch > 1)) return null;
    var px = [];
    for (var i = 0; i < hitRuns.length; i++) {
      var a = hitRuns[i];
      px.push([a[0] * cw, a[1] * cw - 1, a[2] * ch, a[3] * ch - 1]);
    }
    return buildHit(px, 1);
  }

  function contentRect() {
    return content ? { left: content.left, top: content.top, right: content.right, bottom: content.bottom, footBottom: content.footBottom, width: content.width, height: content.height } : null;
  }

  // 有些技能是纯演出：整段把身体、头发、脸都藏起来，只留特效。
  // 这种动作在列表里点开是空镜头，直接不进动作列表。
  // 用一份临时骨架按时间采样；结果缓存到 bodylessNames，换骨架时清掉。
  function collectBodyless() {
    if (bodylessNames || !data) return;
    bodylessNames = {};
    if (!SP.MixPose || !SP.MixDirection) return;
    var skip = /^(?:Ex\d+|Center|shadow|skull|grip|weapon.*|effect.*|ef\d*|smoke.*)$/i;
    var body = [];
    for (var i = 0; i < data.slots.length; i++) {
      if (!skip.test(data.slots[i].name)) body.push(i);
    }
    if (!body.length) return;
    var times = [0, 0.05, 0.15, 0.3, 0.5, 0.7, 0.85, 0.95, 0.999];
    var found = {};
    try {
      var probe = new SP.Skeleton(data);
      probe.setSkinByName('default');
      for (var ai = 0; ai < data.animations.length; ai++) {
        var anim = data.animations[ai];
        var seen = false;
        for (var ti = 0; ti < times.length && !seen; ti++) {
          probe.setToSetupPose();
          anim.apply(probe, 0, anim.duration * times[ti], false, [], 1, SP.MixPose.Setup, SP.MixDirection.In);
          probe.updateWorldTransform();
          for (var bi = 0; bi < body.length; bi++) {
            var slot = probe.slots[body[bi]];
            if (slot.getAttachment() && slot.color.a > 0.01) { seen = true; break; }
          }
        }
        if (!seen) found[anim.name] = 1;
      }
    } catch (e) {
      bodylessNames = {};
      return;
    }
    bodylessNames = found;
  }

  function animationList() {
    if (mode === 'still') {
      return EXPRESSIONS.map(function (n) { return { name: n, duration: 0, expression: true }; });
    }
    if (!data) return [];
    collectBodyless();
    var out = [];
    for (var i = 0; i < data.animations.length; i++) {
      var a = data.animations[i];
      if (bodylessNames && bodylessNames[a.name]) continue;
      out.push({ name: a.name, duration: a.duration, source: animSources[i] || '' });
    }
    return out;
  }

  function unitId() {
    return unit ? unit.id : null;
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', onDocVisibility);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onDocVisibility);
    if (perfObserver) { try { perfObserver.disconnect(); } catch (eP) {} perfObserver = null; }
    disposeSkeleton();
    disposeStill();
    try { if (shader && shader.dispose) shader.dispose(); } catch (e) {}
    try { if (batcher && batcher.dispose) batcher.dispose(); } catch (e) {}
    try { if (skelRenderer && skelRenderer.dispose) skelRenderer.dispose(); } catch (e) {}
    try {
      if (canvas && gl && !canvas.isConnected) {
        var loseCtx = gl.getExtension('WEBGL_lose_context');
        if (loseCtx) loseCtx.loseContext();
      }
    } catch (eLose) {}
  }

  return {
    fitInfo: function () { return fitInfo; },
    contentAspect: contentAspect,
    chibiAspect: chibiAspect,
    setCharHeight: setCharHeight,
    setShotHook: setShotHook,
    setChipHook: setChipHook,
    debugInfo: function () { return lastStillView; },
    extent: extentInfo,
    bootstrap: bootstrap,
    start: start,
    stop: stop,
    setActive: setActive,
    perfSnapshot: perfSnapshot,
    perfReset: perfReset,
    setPerfLabel: perfLabel,
    resize: resize,
    // 立绘整张的宽高比，画布按它定高，免得上下留一大片空白
    stillAspect: function () { return stillBase && stillBase.h ? (stillBase.w / stillBase.h) : 0; },
    refitView: function () {
      // 立绘取景只认 stillView（画布高=人物高）；不能走小人的 fitView/refit，
      // 那条路按 2.108 倍留白定尺，会把人物缩到一半 —— 就是「立绘突然变小」的来源。
      if (mode === 'still') { stillView(); return true; }
      if (!skeleton || !bounds || !bounds.size) return false;
      fitView();
      return refit();
    },
    ready: function () { return !!(skeleton && bounds && bounds.size); },
    loading: function () { return !!loadingPromise; },
    canvas: function () { return canvas; },
    setCharAnchor: function (a) { charAnchorY = Math.max(0, Math.min(1, Number(a) || 0.5)); },
    setCharAnchorX: function (a) { charAnchorX = Math.max(0, Math.min(1, Number(a) || 0.375)); },
    setStillPad: function (t) { stillPadTop = Math.max(0, Number(t) || 0); },
    setAnimation: setAnimation,
    playSequence: playSequence,
    setUnit: setUnit,
    setMode: setMode,
    setStill: setStill,
    stillId: function () { return stillId; },
    setExpression: setExpression,
    setTalking: setTalking,
    mode: function () { return mode; },
    expression: function () { return expression; },
    expressions: function () { return EXPRESSIONS.slice(); },
    animations: animationList,
    unit: unitId,
    playing: function () { return current; },
    contentRect: contentRect,
    hitShape: hitShape,
    clearCanvas: clearCanvas,
    dispose: dispose
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = amethScene;
