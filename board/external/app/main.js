'use strict'

const { app, BrowserWindow, ipcMain, screen } = require('electron')
const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const ELECTRON_VERSION = '44.7.0'

// 不能和 DSH 共用 userData：Chromium 的单实例锁与缓存会打架。
app.setName('PCR Character External')
try {
  const isolatedUserData = process.env.PCR_EXTERNAL_USER_DATA
  app.setPath('userData', isolatedUserData || path.join(process.env.APPDATA || app.getPath('appData'), 'PCR-Character-External'))
} catch {}

app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('enable-transparent-visuals')
function argValue(name, fallback) {
  const i = process.argv.indexOf('--' + name)
  if (i < 0 || i + 1 >= process.argv.length) return fallback
  return process.argv[i + 1]
}

function parseBoundsArg(raw) {
  if (!raw) return null
  try {
    const b = JSON.parse(raw)
    if (b && Number.isFinite(b.x) && Number.isFinite(b.y) && b.width > 0 && b.height > 0) return b
  } catch {}
  return null
}

const parentPid = Number(argValue('parent-pid', '0')) || 0
const port = Number(argValue('port', '0')) || 0
const initialScale = Math.max(0.5, Math.min(2, Number(argValue('scale', '1')) || 1))
const initialBoundsArg = parseBoundsArg(argValue('bounds', ''))
// DSH 主程序路径（宿主进程的 execPath）；用来在窗口隐藏时把它重新拉起来
const dshExe = String(argValue('dsh-exe', '') || '')

let win = null
let drag = null
let pendingResize = null
let interactive = false
let saveTimer = 0
let windowPostTimer = 0
let quitting = false
let probeBusy = false
let probeKey = ''
let probeAt = 0
// 命中探测定时器：只在鼠标进入窗口后启动，鼠标在外时完全不轮询全局光标。
let hitTimer = null
// 页面会上报人物非透明区域在舞台里的比例；窗口夹取按它算，保证人物完整可见。
let contentBox = null
const focusNative = path.join(__dirname, 'focus-dsh.exe')
let focusServer = null
let focusServerBuf = ''
let focusPending = null
let dshState = 'unknown'
let dshStatePending = false
const DIAG = process.env.PCR_EXTERNAL_DIAG === '1'

function log(line) {
  const text = new Date().toISOString() + ' ' + line
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'helper.log'), text + '\n', 'utf8')
  } catch {}
  try { console.log(text) } catch {}
}

function isAlive(pid) {
  if (!pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return !!err && err.code === 'EPERM'
  }
}

function boundsFile() {
  return path.join(app.getPath('userData'), 'window.json')
}

function readSavedBounds() {
  try {
    const raw = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'))
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && raw.width > 0 && raw.height > 0) return raw
  } catch {}
  return null
}

function saveBounds() {
  if (!win) return
  try {
    const b = win.getBounds()
    fs.writeFileSync(boundsFile(), JSON.stringify(b), 'utf8')
  } catch {}
}

function scheduleSaveBounds() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = 0
    saveBounds()
  }, 400)
  if (typeof saveTimer.unref === 'function') saveTimer.unref()
}

function schedulePostWindow() {
  if (windowPostTimer) return
  windowPostTimer = setTimeout(() => {
    windowPostTimer = 0
    if (!win) return
    postJson('/ameth-external/window', { window: win.getBounds() }).catch(() => {})
  }, 160)
  if (typeof windowPostTimer.unref === 'function') windowPostTimer.unref()
}

function clampBounds(b, width, height, pointer) {
  // 只保证人物矩形完整可见；舞台四角的菜单/气泡留白允许出屏。
  // 没收到页面内容矩形前，用保守的默认值（横向居中、竖向占下半）。
  const box = contentBox || { left: 0.25, top: 0.5, right: 0.75, bottom: 1 }
  const foot = Number.isFinite(box.footBottom) ? box.footBottom : box.bottom
  // 按光标（拖动时）或人物脚底中点（换档时）选显示器。不要用人物矩形做
  // getDisplayMatching：大档窗口会跨屏，矩形与两块屏的交集随尺寸变化，
  // 同一块屏上也会选到不同的 workArea，底部下界就跟着档位变。
  const anchor = pointer || {
    x: b.x + width * ((box.left + box.right) / 2),
    y: b.y + height * foot,
  }
  const display = screen.getDisplayNearestPoint({
    x: Math.round(anchor.x),
    y: Math.round(anchor.y),
  })
  const wa = display.workArea
  const left = width * box.left
  const right = width * box.right
  const top = height * box.top
  // 下界对齐鞋底而不是落地阴影：阴影随档位变厚，拿它算会让四档脚底各差几像素。
  const bottom = height * foot
  const minX = wa.x - left
  const maxX = wa.x + wa.width - right
  const minY = wa.y - top
  const maxY = wa.y + wa.height - bottom
  // 已经贴底时直接吸到下界，避免换档/松手后的整数取整留下 1px 台阶。
  const atBottom = Math.abs((b.y + bottom) - (wa.y + wa.height)) <= 2
  const y = atBottom ? maxY : Math.max(minY, Math.min(maxY, b.y))
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, b.x))),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  }
}

// 与 board/src/app.js 的几何保持一致：100% = 240 物理像素高的小人。
function stageSize(scale, display) {
  const target = display || screen.getPrimaryDisplay()
  const dpr = target.scaleFactor || 1
  const charH = Math.round((240 / dpr) * scale)
  const charW = Math.round(charH * (168 / 196))
  return {
    width: Math.max(240, Math.round(charW * 4)),
    height: Math.max(160, Math.round(charH * 2)),
  }
}

function fitBoundsOnScreen(b, width, height, display) {
  // 用窗口下中点位选屏：人物在舞台下半部，贴底时左上角可能还在另一块屏。
  const target = display || screen.getDisplayNearestPoint({
    x: Math.round(b.x + (b.width || width) * 0.5),
    y: Math.round(b.y + (b.height || height) * 0.75),
  })
  const wa = target.workArea
  const maxX = Math.max(wa.x, wa.x + wa.width - width)
  const maxY = Math.max(wa.y, wa.y + wa.height - height)
  return {
    x: Math.round(Math.max(wa.x, Math.min(maxX, b.x))),
    y: Math.round(Math.max(wa.y, Math.min(maxY, b.y))),
    width: Math.round(width),
    height: Math.round(height),
  }
}

function initialBounds() {
  // host 的 external-state.json 是跨重启的权威位置；helper 自己的 window.json
  // 只作兜底，否则旧 userData 会盖掉刚恢复的位置和尺寸。
  const saved = initialBoundsArg || readSavedBounds()
  const display = saved
    ? screen.getDisplayNearestPoint({
      x: Math.round(saved.x + (saved.width || 1) * 0.5),
      y: Math.round(saved.y + (saved.height || 1) * 0.75),
    })
    : screen.getPrimaryDisplay()
  const size = stageSize(initialScale, display)
  if (saved) return fitBoundsOnScreen(saved, size.width, size.height, display)
  const wa = display.workArea
  return fitBoundsOnScreen({
    x: wa.x + wa.width - size.width - 24,
    y: wa.y + wa.height - size.height - 24,
  }, size.width, size.height, display)
}

function postJson(pathname, body) {
  if (!port) return Promise.resolve(null)
  return new Promise((resolve) => {
    const payload = Buffer.from(JSON.stringify(body || {}), 'utf8')
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
      timeout: 3000,
    }, (res) => {
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode }))
    })
    req.on('error', () => resolve(null))
    req.on('timeout', () => {
      try { req.destroy() } catch {}
      resolve(null)
    })
    req.end(payload)
  })
}

// 「打开 DSH」：从 helper 的父进程往上找带主窗口的进程，把宿主窗口恢复并置前。
function runFocus(command, args, timeout) {
  return new Promise((resolve) => {
    const started = Date.now()
    execFile(command, args, { windowsHide: true, timeout }, (err, stdout) => {
      const ms = Date.now() - started
      if (err) {
        log('focus-dsh failed ' + ms + 'ms ' + (err.message || err) + ' ' + String(stdout || '').trim())
        resolve({ ok: false })
        return
      }
      log('focus-dsh ok ' + ms + 'ms')
      resolve({ ok: true })
    })
  })
}

function finishFocusPending(result) {
  const pending = focusPending
  focusPending = null
  if (!pending) return
  if (pending.timer) clearTimeout(pending.timer)
  pending.resolve(Object.assign({}, result, { ms: Date.now() - pending.started }))
}

// 只有主窗正常显示且在最前面才算 open；最小化/隐藏/被其他窗口盖住时外部窗口要保留「打开DSH」按钮。
function publishDshState(next) {
  const value = String(next || '').trim()
  if (!value || value === dshState) return
  dshState = value
  log('dsh state ' + dshState)
  if (win && !win.isDestroyed()) {
    try { win.webContents.send('external:dsh-state', dshState) } catch {}
  }
}

function requestDshState() {
  if (!focusServer || dshStatePending) return
  dshStatePending = true
  try {
    focusServer.stdin.write('state\n')
  } catch {
    dshStatePending = false
  }
}

function stopFocusServer() {
  const child = focusServer
  focusServer = null
  dshStatePending = false
  if (focusPending) finishFocusPending({ ok: false, handled: false })
  if (!child) return
  try { child.stdin.write('quit\n') } catch {}
  const timer = setTimeout(() => {
    try { child.kill() } catch {}
  }, 400)
  if (timer && typeof timer.unref === 'function') timer.unref()
}

// 长驻模式把 CLR 启动和进程创建成本挪到外部窗口打开时，点击「打开DSH」只走管道。
function startFocusServer() {
  if (focusServer || !parentPid || !fs.existsSync(focusNative)) return
  let child
  try {
    child = spawn(focusNative, ['--serve', String(parentPid)], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
  } catch (err) {
    log('focus server spawn failed ' + (err && err.message || err))
    return
  }
  focusServer = child
  focusServerBuf = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    focusServerBuf += chunk
    let index
    while ((index = focusServerBuf.indexOf('\n')) >= 0) {
      const line = focusServerBuf.slice(0, index).trim()
      focusServerBuf = focusServerBuf.slice(index + 1)
      if (line === 'ready') {
        log('focus server ready')
        requestDshState()
        continue
      }
      if (line.indexOf('state ') === 0) {
        dshStatePending = false
        publishDshState(line.slice(6))
        continue
      }
      if (!focusPending) continue
      if (line === 'focused' || line === 'not-found' || line === 'focus-unconfirmed') {
        finishFocusPending({ ok: line === 'focused', handled: true, line: line })
      }
    }
  })
  child.on('error', (err) => {
    log('focus server error ' + (err && err.message || err))
  })
  child.on('exit', (code, signal) => {
    if (focusServer === child) focusServer = null
    dshStatePending = false
    if (focusPending) finishFocusPending({ ok: false, handled: false })
    log('focus server exit ' + code + ' ' + (signal || ''))
  })
}

function focusViaServer() {
  if (!focusServer) {
    startFocusServer()
    return Promise.resolve({ ok: false, handled: false })
  }
  if (focusPending) return Promise.resolve({ ok: false, handled: false })
  return new Promise((resolve) => {
    const started = Date.now()
    const timer = setTimeout(() => {
      if (!focusPending) return
      finishFocusPending({ ok: false, handled: false })
      log('focus server timeout')
    }, 1200)
    focusPending = { timer: timer, started: started, resolve: resolve }
    try {
      focusServer.stdin.write('focus\n')
    } catch (err) {
      finishFocusPending({ ok: false, handled: false })
    }
  })
}

function runPowerShellFocus() {
  return runFocus('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'focus-dsh.ps1'),
    String(parentPid),
  ], 6000)
}

// 托盘恢复走的是 DSH 自己的 focusPrimaryWindow()；外部强行 ShowWindow 对着已隐藏的
// 窗口有时只捞到 Chromium 的辅助窗，看起来就是「弹了个死界面」。窗口不在前台时改为
// 再拉一次 DSH：单实例锁会把请求交给运行中的实例，由它自己恢复主窗，效果等同托盘。
function launchDshWindow() {
  if (!dshExe) return Promise.resolve({ ok: false, error: 'no-exe' })
  if (!/(^|[\\/])deepseek harness\.exe$/i.test(dshExe)) return Promise.resolve({ ok: false, error: 'not-dsh-exe' })
  return new Promise((resolve) => {
    let done = false
    const settle = (r) => { if (done) return; done = true; resolve(r) }
    try {
      const env = Object.assign({}, process.env)
      delete env.ELECTRON_RUN_AS_NODE
      const child = spawn(dshExe, [], { detached: true, stdio: 'ignore', env: env, cwd: path.dirname(dshExe) })
      child.on('error', (err) => {
        log('launch dsh failed ' + (err && err.message || err))
        settle({ ok: false, error: 'launch-failed' })
      })
      child.unref()
      log('launch dsh ' + dshExe)
      setTimeout(() => { publishDshState('open'); settle({ ok: true, launched: true }) }, 900)
    } catch (err) {
      log('launch dsh threw ' + (err && err.message || err))
      settle({ ok: false, error: 'launch-failed' })
    }
  })
}

function focusDshWindow() {
  if (!parentPid) return Promise.resolve({ ok: false, error: 'no-parent' })
  const relaunch = (previous) => launchDshWindow().then((launched) => {
    if (launched.ok) return launched
    log('launch dsh unavailable (' + (launched.error || '') + '), fallback to focus')
    return focusWindowDirect()
  })
  if (dshState !== 'open') return relaunch(null)
  // 状态可能过时（窗口其实已经隐藏，只是 helper 没报），先试原生聚焦；
  // 聚焦没确认成功就再拉一次 DSH，让单实例锁把主窗恢复出来。
  return focusWindowDirect().then((result) => {
    if (result && result.ok) return result
    log('focus unconfirmed (' + (result && (result.line || result.error || '')) + '), relaunch dsh')
    return relaunch(result)
  })
}

function focusWindowDirect() {
  if (!parentPid) return Promise.resolve({ ok: false, error: 'no-parent' })
  // 优先用随插件编译好的原生小程序：PowerShell 冷启动 + Add-Type 每次要 2 秒左右。
  if (fs.existsSync(focusNative)) {
    const retryNative = () => runFocus(focusNative, [String(parentPid)], 3000).then((once) => {
      if (once.ok) { publishDshState('open'); return once }
      log('focus-dsh native fallback to powershell')
      return runPowerShellFocus().then((fallback) => {
        if (fallback.ok) publishDshState('open')
        return fallback
      })
    })
    return focusViaServer().then((result) => {
      if (result.handled) {
        log('focus-dsh ' + (result.ok ? 'ok' : 'failed') + ' ' + result.ms + 'ms server')
        if (result.ok) { publishDshState('open'); return result }
        // 第一次聚焦可能撞上 DSH 正在隐藏/恢复的瞬间；立刻用原生 helper 再试一次。
        return retryNative()
      }
      return retryNative()
    })
  }
  return runPowerShellFocus()
}

function setInteractive(on) {
  const next = !!on
  if (next !== interactive && DIAG) log('interactive ' + next)
  interactive = next
  if (!win) return
  if (drag) {
    try { win.setIgnoreMouseEvents(false) } catch {}
    return
  }
  try {
    win.setIgnoreMouseEvents(!interactive, { forward: true })
  } catch {}
}

function stopDrag() {
  if (!drag) return
  const stopped = drag
  if (stopped.timer) clearInterval(stopped.timer)
  // 12ms 的拖动计时器可能没赶上最后一次光标位置；松手时按当前光标再夹一次，
  // 避免快速拖到底后留下与档位相关的几像素间隙。
  if (win) {
    const p = screen.getCursorScreenPoint()
    const next = clampBounds({
      x: stopped.wx + (p.x - stopped.sx),
      y: stopped.wy + (p.y - stopped.sy),
    }, stopped.width, stopped.height, p)
    try { win.setBounds({ x: next.x, y: next.y, width: stopped.width, height: stopped.height }) } catch {}
  }
  drag = null
  probeKey = ''
  // 拖动中页面若重算了舞台（例如跨 DPI 屏），等松手再改窗口，避免拖动中途尺寸跳变。
  if (pendingResize) {
    const next = pendingResize
    pendingResize = null
    applyResize(next.width, next.height)
  }
  saveBounds()
  // 松手后立即补一次 window 上报，避免紧接着退出 DSH 时 host 还留着拖动前的位置。
  schedulePostWindow()
  setInteractive(interactive)
}

function startDrag() {
  if (!win || drag) return
  const start = screen.getCursorScreenPoint()
  const b = win.getBounds()
  const cb = win.getContentBounds()
  log('drag start ' + JSON.stringify({ cursor: start, bounds: b, content: cb, box: contentBox }))
  drag = {
    sx: start.x,
    sy: start.y,
    wx: b.x,
    wy: b.y,
    // 拖动期间冻结尺寸：跨 DPI 屏时页面可能重算舞台，实时尺寸会让下界跳动。
    // setBounds 的 width/height 对应内容尺寸；用窗口尺寸会每拖一次多 1px。
    width: cb.width,
    height: cb.height,
    timer: null,
  }
  try { win.setIgnoreMouseEvents(false) } catch {}
  drag.timer = setInterval(() => {
    if (!win || !drag) return
    const p = screen.getCursorScreenPoint()
    const b2 = win.getBounds()
    const next = clampBounds({
      x: drag.wx + (p.x - drag.sx),
      y: drag.wy + (p.y - drag.sy),
    }, drag.width, drag.height, p)
    if (next.x !== b2.x || next.y !== b2.y || b2.width !== drag.width || b2.height !== drag.height) {
      // 显式带尺寸的 setBounds 不会像 setPosition 那样在 Windows/DPI 下累积放大窗口。
      try { win.setBounds({ x: next.x, y: next.y, width: drag.width, height: drag.height }) } catch {}
    }
  }, 12)
  if (drag.timer && typeof drag.timer.unref === 'function') drag.timer.unref()
}

// 穿透模式下 renderer 收不到真实鼠标移动，只能由主进程轮询全局光标，
// 再让页面用 elementFromPoint 判断落点是不是人物/按钮/菜单。
async function probeHit() {
  if (!win || drag || probeBusy) return
  const p = screen.getCursorScreenPoint()
  const b = win.getBounds()
  const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height
  if (!inside) {
    probeKey = ''
    if (interactive) setInteractive(false)
    // 鼠标离开窗口：停掉轮询，别再空转查全局光标，等下一次进窗事件再唤醒。
    disarmProbe()
    return
  }
  const key = (p.x - b.x) + ',' + (p.y - b.y) + ',' + b.x + ',' + b.y
  // 人物动画会走到静止的光标下面；同一位置也要定期重探，不能只认 key。
  if (key === probeKey && Date.now() - probeAt < 1000) return
  probeKey = key
  probeAt = Date.now()
  probeBusy = true
  try {
    const hit = await win.webContents.executeJavaScript(
      'window.__amethHitTest ? !!window.__amethHitTest(' + (p.x - b.x) + ',' + (p.y - b.y) + ') : false'
    )
    setInteractive(!!hit)
  } catch {} finally {
    probeBusy = false
  }
}

// 命中探测按需启动：鼠标进窗才开 100ms 轮询，出窗立刻停，窗外零开销。
function armProbe() {
  if (hitTimer || !win) return
  probeKey = ''
  probeAt = 0
  // 鼠标进窗顺手问一次 DSH 状态：既不需要常驻轮询，又能保证点击按钮前状态是新鲜的。
  requestDshState()
  probeHit().catch(() => {})
  hitTimer = setInterval(() => { probeHit().catch(() => {}) }, 100)
  if (hitTimer && typeof hitTimer.unref === 'function') hitTimer.unref()
}
function disarmProbe() {
  if (!hitTimer) return
  clearInterval(hitTimer)
  hitTimer = null
}
ipcMain.on('external:mouse-inside', () => { armProbe() })

function createWindow() {
  const bounds = initialBounds()
  win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })
  // 构造参数在 Windows 透明窗上会多出几像素；先按内容尺寸定一次，
  // 页面随后同步 548x320 时就不会再触发位移。
  try { win.setContentSize(bounds.width, bounds.height) } catch {}
  try { win.setAlwaysOnTop(true, 'floating') } catch { try { win.setAlwaysOnTop(true) } catch {} }
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false }) } catch {}
  try { win.setIgnoreMouseEvents(true, { forward: true }) } catch {}

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // 外部窗只有 rail 里的返回箭头；Esc 仍作为键盘退出兜底。
  win.webContents.on('before-input-event', (event, input) => {
    if (input && input.type === 'keyDown' && (input.key === 'Escape' || input.key === 'Esc')) {
      try { event.preventDefault() } catch {}
      if (win) win.close()
    }
  })
  win.webContents.on('will-navigate', (event) => {
    try { event.preventDefault() } catch {}
  })
  win.webContents.on('did-fail-load', (event, code, desc) => {
    log('did-fail-load ' + code + ' ' + desc)
  })
  win.webContents.on('render-process-gone', (event, details) => {
    log('render-process-gone ' + JSON.stringify(details))
  })
  // 只记警告/错误；看板场景每帧都有 console.log，不能原样落盘。
  win.webContents.on('console-message', (event, level, message) => {
    const text = String(message || '')
    if (!text || level < 2) return
    log('console[' + level + '] ' + text.slice(0, 2000))
  })
  win.on('move', () => {
    scheduleSaveBounds()
    schedulePostWindow()
  })
  win.on('resize', () => {
    schedulePostWindow()
    if (DIAG && win) log('window resize ' + JSON.stringify({ bounds: win.getBounds(), content: win.getContentBounds() }))
  })
  win.on('close', () => {
    stopDrag()
    saveBounds()
  })
  win.on('closed', () => {
    win = null
    if (!quitting) app.quit()
  })
  win.webContents.on('did-finish-load', () => {
    setTimeout(() => {
      if (!win) return
      win.webContents.executeJavaScript('!!window.__amethExternalBooted').then((ok) => {
        if (!ok && win) {
          log('page boot timeout; closing')
          win.close()
        }
      }).catch(() => {})
    }, 6000)
  })
  win.once('ready-to-show', () => {
    if (!win) return
    try { win.showInactive() } catch { try { win.show() } catch {} }
    postJson('/ameth-external/ready', { window: win.getBounds(), electron: ELECTRON_VERSION })
    try { win.webContents.send('external:dsh-state', dshState) } catch {}
    try { win.moveTop() } catch {}
  })

  // 命中探测按需启动：armProbe/disarmProbe 与鼠标进窗注册在模块顶层（见 probeHit 附近）。

  // 窗口位置由 move/resize 事件上报；不再每秒写一遍 host 的 state 文件。

  const url = 'http://127.0.0.1:' + port + '/ameth-external/?v=' + Date.now()
  win.loadURL(url).catch((err) => log('loadURL failed ' + (err && err.message)))

}

ipcMain.on('external:drag-start', () => startDrag())
ipcMain.on('external:drag-end', () => stopDrag())
// 页面只能把窗口切成可交互；切回穿透必须由主进程的光标轮询决定。
// 穿透状态下 renderer 的 mouseleave/pointermove 不可靠，让页面关穿透会把窗口卡死。
ipcMain.on('external:set-interactive', (event, on) => {
  if (on) setInteractive(true)
})
ipcMain.on('external:content-box', (event, box) => {
  if (!box || typeof box !== 'object') return
  const nums = ['left', 'top', 'right', 'bottom'].map((key) => Number(box[key]))
  if (nums.some((value) => !Number.isFinite(value))) return
  const [left, top, right, bottom] = nums
  if (left < 0 || top < 0 || right > 1 || bottom > 1 || left >= right || top >= bottom) return
  let footBottom = Number(box.footBottom)
  if (!Number.isFinite(footBottom) || footBottom < top || footBottom > bottom) footBottom = bottom
  contentBox = { left, top, right, bottom, footBottom }
  if (DIAG) log('content-box ' + JSON.stringify(contentBox))
  probeKey = ''
  snapBottom()
})
ipcMain.handle('external:open-dsh', () => focusDshWindow())
ipcMain.handle('external:get-dsh-state', () => dshState)
// 外部窗里的「设置」：先把请求记到 host，再去把 DSH 主窗拉回来（单实例锁交给 DSH 自己的
// show()+focus()）。顺序不能反：先拉窗的话要等 launchDshWindow 里那句 900ms 定时器
// 才发请求，面板就整整慢一拍；先置位计数器，DSH 页一挂载读到它就直接开面板。
// 直接 ShowWindow 一个已隐藏的窗口有时只捞到 Chromium 辅助窗，弹出来就是死界面，
// 所以拉窗仍然走 launch / focus 这条老路。
ipcMain.handle('external:open-settings', async () => {
  const postSettings = async () => {
    try {
      return await postJson('/ameth-external/open-settings', {})
    } catch (err) {
      log('open-settings post failed ' + (err && err.message || err))
      return null
    }
  }
  let response = await postSettings()
  let focused = false
  try {
    const launched = await launchDshWindow()
    focused = !!(launched && launched.ok)
  } catch {}
  if (!focused) {
    try {
      const result = await focusDshWindow()
      focused = !!(result && result.ok)
    } catch {}
  }
  // 第一次发的时候 host 可能还没起来（DSH 整个进程不在），窗口起来后补发一次。
  if (!response) response = await postSettings()
  return { ok: !!(response && response.status === 200), focused, status: (response && response.status) || 0 }
})
ipcMain.on('external:close', () => {
  if (win) win.close()
})
ipcMain.on('external:log', (event, message) => {
  if (message) log('renderer: ' + String(message).slice(0, 4000))
})
function applyResize(width, height) {
  if (!win) return { ok: false }
  const w = Math.max(240, Math.min(1600, Math.round(Number(width) || 0)))
  const h = Math.max(160, Math.min(1200, Math.round(Number(height) || 0)))
  const b = win.getContentBounds()
  if (DIAG) log('resize request ' + JSON.stringify({ w: w, h: h, from: b, box: contentBox }))
  // 页面每次挂载都会同步一次舞台尺寸。内容尺寸没变时不要 setBounds：
  // 窗口外框比内容多 1px，反复按外框居中会把位置一点点往右下推。
  if (b.width === w && b.height === h) {
    probeKey = ''
    return { ok: true, width: w, height: h, unchanged: true }
  }
  // 换档时保持人物内容的中心与底边，而不是窗口的中心与底边。
  // contentBox.bottom 在不同档位有细微差别；按窗口底边锚定会让脚底跟着档位上下跳。
  const box = contentBox || { left: 0.25, top: 0.5, right: 0.75, bottom: 1 }
  const centerRatio = (box.left + box.right) / 2
  const foot = Number.isFinite(box.footBottom) ? box.footBottom : box.bottom
  const next = clampBounds({
    x: b.x + b.width * centerRatio - w * centerRatio,
    y: b.y + b.height * foot - h * foot,
  }, w, h)
  try { win.setBounds(next) } catch {}
  scheduleSaveBounds()
  // 换档后的底边/位置立即同步给 host；否则重启恢复会拿到换档前的坐标。
  schedulePostWindow()
  probeKey = ''
  return { ok: true, width: w, height: h }
}

// 新的 contentBox 到达后，如果窗口本来就在底部，再按鞋底吸附一次。
// applyResize 用的是旧 contentBox，和新测量之间有几像素的时序差。
function snapBottom() {
  if (!win || drag || !contentBox) return
  const box = contentBox
  const foot = Number.isFinite(box.footBottom) ? box.footBottom : box.bottom
  const b = win.getContentBounds()
  const anchor = {
    x: b.x + b.width * ((box.left + box.right) / 2),
    y: b.y + b.height * foot,
  }
  const display = screen.getDisplayNearestPoint({
    x: Math.round(anchor.x),
    y: Math.round(anchor.y),
  })
  const target = display.workArea.y + display.workArea.height
  if (Math.abs(b.y + b.height * foot - target) > 8) return
  // 直接按脚底算下界；clampBounds 只会在越界时推回，不会把偏上的窗口推下来。
  const next = clampBounds({
    x: b.x,
    y: target - b.height * foot,
  }, b.width, b.height)
  if (DIAG) log('snap-bottom ' + JSON.stringify({ from: b, foot, target, next }))
  if (next.y === b.y) return
  try { win.setBounds(next) } catch { return }
  scheduleSaveBounds()
  schedulePostWindow()
  probeKey = ''
}

ipcMain.handle('external:resize', (event, width, height) => {
  if (!win) return { ok: false }
  if (drag) {
    pendingResize = { width: width, height: height }
    return { ok: true, deferred: true }
  }
  return applyResize(width, height)
})

// 换档时由 renderer 触发：让 host 关掉本 helper 并按新档位冷启动，避免原地 resize 造成底部下界漂移。
ipcMain.handle('external:restart', async () => {
  try { await postJson('/ameth-external/restart', {}) } catch (err) {}
  return { ok: true }
})

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      try { win.showInactive() } catch {}
    }
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => {
    quitting = true
    stopFocusServer()
    stopDrag()
    saveBounds()
  })
  app.whenReady().then(() => {
    startFocusServer()
    createWindow()
    // 状态由 focus-dsh 在窗口事件里主动推；这里只问一次拿初始值，不再每 1.5 秒轮询。
    requestDshState()
    if (parentPid) {
      const timer = setInterval(() => {
        if (!isAlive(parentPid)) {
          log('parent ' + parentPid + ' is gone; quitting')
          app.quit()
        }
      }, 1500)
      if (typeof timer.unref === 'function') timer.unref()
    }
    log('started parent=' + parentPid + ' port=' + port + ' scale=' + initialScale)
  }).catch((err) => {
    log('whenReady failed ' + (err && err.stack || err))
    app.quit()
  })
}

process.on('uncaughtException', (err) => {
  log('uncaughtException ' + (err && err.stack || err))
})
process.on('unhandledRejection', (err) => {
  log('unhandledRejection ' + (err && err.stack || err))
})