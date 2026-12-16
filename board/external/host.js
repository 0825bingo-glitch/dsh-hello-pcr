/**
 * 外部模式的主机半：状态、回环路由、Electron helper 生命周期。
 *
 * 外部窗口是独立的 Electron 进程，只加载本文件提供的 /ameth-external/ 页面；
 * 页面里的看板组件仍然是 board/src/app.js，和小人模式共用一套渲染代码。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const ELECTRON_VERSION = '44.7.0'
const STATE_FILE = 'external-state.json'
const PANEL_FILE = 'external-panel.json'
const PALETTES_FILE = 'external-palettes.json'
const LOG_FILE = 'external.log'
const READY_TIMEOUT_MS = 15000

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function atomicWrite(file, text) {
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, file)
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const value = JSON.parse(raw)
    return value && typeof value === 'object' ? value : fallback
  } catch {
    return fallback
  }
}

function normalizeKeys(keys) {
  const out = {}
  if (!keys || typeof keys !== 'object') return out
  for (const [key, value] of Object.entries(keys)) {
    if (typeof key !== 'string' || !key) continue
    if (typeof value !== 'string') continue
    out[key] = value
  }
  return out
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        try { req.destroy() } catch {}
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

export function createExternalHost(opts) {
  const stateDir = opts.stateDir
  const boardDir = opts.boardDir
  const pluginDir = opts.pluginDir
  const getPort = opts.getPort || (() => 0)
  const onPreview = typeof opts.onPreview === 'function' ? opts.onPreview : null
  const stateFile = path.join(stateDir, STATE_FILE)
  const panelFile = path.join(stateDir, PANEL_FILE)
  const logFile = path.join(stateDir, LOG_FILE)
  const palettesFile = path.join(stateDir, PALETTES_FILE)
  const appDir = path.join(boardDir, 'external', 'app')

  let child = null
  let running = false
  let ready = false
  let lastError = ''
  let startedAt = 0
  let lastExit = null
  let readyWaiters = []
  let settingsRequest = 0
  let previewRequest = 0
  let restoring = false
  let disposing = false
  let restarting = false

  function log(line) {
    try {
      fs.appendFileSync(logFile, new Date().toISOString() + ' ' + line + '\n', 'utf8')
    } catch {}
  }

  function electronBinary() {
    const names = process.platform === 'win32' ? ['PCR外部看板.exe', 'electron.exe'] : ['electron']
    const candidates = [process.env.PCR_CHARACTER_ELECTRON]
    for (const name of names) {
      candidates.push(
        path.join(stateDir, 'electron', name),
        path.join(stateDir, 'electron', 'electron-v' + ELECTRON_VERSION + '-win32-x64', name),
        path.join(stateDir, '_electron_mirror', 'electron', name),
        path.join(stateDir, '_electron', name),
      )
    }
    for (const candidate of candidates.filter(Boolean)) {
      try {
        if (fs.statSync(candidate).isFile()) return candidate
      } catch {}
    }
    return null
  }

  function normalizeScale(value) {
    const n = Number(value)
    return Number.isFinite(n) && n >= 0.5 && n <= 2 ? n : 1
  }

  function readState() {
    const raw = readJson(stateFile, null)
    const keys = normalizeKeys(raw && raw.keys)
    const savedScale = scaleFromKeys(keys)
    return {
      external: !!(raw && raw.external),
      // 外部页改档只回写 keys；以 size.v9 为权威，state.scale 只作旧档兜底。
      scale: savedScale == null ? normalizeScale(raw && raw.scale) : savedScale,
      keys,
      window: raw && raw.window && typeof raw.window === 'object' ? raw.window : null,
      palettes: readPalettes(),
      updatedAt: raw && Number(raw.updatedAt) || 0,
    }
  }

  // 心跳只回 keys：/status 的常驻轮询不能每 400ms 把 palettes/panel 几百 KB 重读重发。
  function readKeysOnly() {
    const raw = readJson(stateFile, null)
    return normalizeKeys(raw && raw.keys)
  }

  function writeState(next) {
    const current = readState()
    const value = {
      external: next && typeof next.external === 'boolean' ? next.external : current.external,
      scale: next && next.scale != null ? normalizeScale(next.scale) : current.scale,
      keys: next && next.keys !== undefined ? normalizeKeys(next.keys) : current.keys,
      window: next && next.window !== undefined ? next.window : current.window,
      updatedAt: Date.now(),
    }
    try {
      fs.mkdirSync(stateDir, { recursive: true })
      atomicWrite(stateFile, JSON.stringify(value, null, 2))
    } catch (err) {
      log('write state failed: ' + (err && err.message))
    }
    return value
  }

  function readPanel() {
    const raw = readJson(panelFile, null)
    return raw && typeof raw === 'object' ? raw : null
  }

  function readPalettes() {
    const raw = readJson(palettesFile, null)
    return Array.isArray(raw) ? raw : []
  }

  function writePalettes(list) {
    if (!Array.isArray(list)) return
    try {
      fs.mkdirSync(stateDir, { recursive: true })
      atomicWrite(palettesFile, JSON.stringify(list))
    } catch (err) {
      log('write palettes failed: ' + (err && err.message))
    }
  }

  function writePanel(panel) {
    if (!panel || typeof panel !== 'object') return
    try {
      fs.mkdirSync(stateDir, { recursive: true })
      atomicWrite(panelFile, JSON.stringify(panel))
    } catch (err) {
      log('write panel failed: ' + (err && err.message))
    }
  }

  function scaleFromKeys(keys) {
    if (!keys || typeof keys !== 'object') return null
    let value = keys['ameth.companion.size.v9']
    if (typeof value === 'string') {
      try { value = JSON.parse(value) } catch {}
    }
    const n = Number(value)
    return Number.isFinite(n) && n >= 0.5 && n <= 2 ? n : null
  }

  function status() {
    return {
      ok: true,
      running,
      state: readState(),
      panel: readPanel(),
      ready: running && ready,
      pid: child && child.pid || 0,
      port: getPort(),
      startedAt,
      error: lastError,
      exit: lastExit,
      settingsRequest,
      previewRequest,
      electron: electronBinary(),
      version: ELECTRON_VERSION,
    }
  }

  // 给常驻轮询用的轻量状态：不带 palettes/panel，避免每次几百 KB。
  function statusLight() {
    return {
      ok: true,
      running,
      ready: running && ready,
      state: { keys: readKeysOnly() },
      settingsRequest,
      error: lastError,
      exit: lastExit,
    }
  }

  function restore(attempt) {
    if (disposing) return Promise.resolve({ ok: false, error: 'disposed' })
    const state = readState()
    if (!state.external) return Promise.resolve({ ok: true, skipped: true })
    restoring = true
    // 外部窗自己改档时不会回写 state.scale；以看板保存的尺寸档为准，
    // 否则 DSH 重启后会先用旧档起窗，再由页面 resize，位置会跳一下。
    const savedScale = scaleFromKeys(state.keys)
    const scale = savedScale == null ? state.scale : savedScale
    log('restore external mode scale=' + scale + ' state=' + state.scale)
    return startHelper(scale, state.window)
      .then((result) => {
        if (!result.ok && !disposing && !attempt && result.error === 'helper-failed') {
          // 插件重载时旧 helper 可能还没完全退出，稍等再试一次。
          return new Promise((resolve) => setTimeout(resolve, 1500)).then(() => restore(1))
        }
        if (!result.ok && !disposing) {
          log('restore failed: ' + (result.error || 'unknown'))
          writeState({ external: false })
        }
        return result
      })
      .finally(() => {
        restoring = false
      })
  }

  function settleReady(ok) {
    const waiters = readyWaiters
    readyWaiters = []
    for (const done of waiters) {
      try { done(ok) } catch {}
    }
  }

  function markReady() {
    if (!running) return false
    ready = true
    lastError = ''
    settleReady(true)
    log('helper ready pid=' + (child && child.pid))
    return true
  }

  function killHelper() {
    const proc = child
    child = null
    running = false
    ready = false
    settingsRequest = 0
    if (!proc) return
    try { proc.kill() } catch {}
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL') } catch {}
    }, 1500)
    if (typeof timer.unref === 'function') timer.unref()
  }

  function waitForExit(proc) {
    if (!proc || proc.exitCode != null || proc.signalCode != null) return Promise.resolve()
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      proc.once('exit', finish)
      const timer = setTimeout(finish, 2000)
      if (typeof timer.unref === 'function') timer.unref()
    })
  }

  // 换档：关掉旧 helper，等它真正退出后用新 --scale 冷启动，避免原地 resize 导致底部下界漂移。
  function restartHelper() {
    const state = readState()
    const scale = state.scale
    const bounds = state.window
    restarting = true
    const proc = child
    killHelper()
    return waitForExit(proc)
      .then(() => {
        if (disposing) return { ok: false, error: 'disposed' }
        return startHelper(scale, bounds)
      })
      .catch((err) => {
        log('restart failed: ' + (err && err.message))
        return { ok: false, error: 'restart-failed' }
      })
      .finally(() => { restarting = false })
  }

  function startHelper(scale, bounds) {
    if (running) return Promise.resolve(status())
    const exe = electronBinary()
    if (!exe) {
      lastError = 'electron-missing'
      return Promise.resolve({
        ok: false,
        error: 'electron-missing',
        message: '缺少 Electron 运行时，外部模式无法启动。',
        electron: null,
      })
    }
    const port = getPort()
    if (!port) {
      lastError = 'loopback-not-ready'
      return Promise.resolve({ ok: false, error: 'loopback-not-ready' })
    }
    const env = Object.assign({}, process.env)
    // DSH 的宿主进程带着 ELECTRON_RUN_AS_NODE=1；不删掉，helper 会被当成 Node 跑，窗口根本不会出现。
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_NO_ATTACH_CONSOLE
    env.ELECTRON_ENABLE_LOGGING = '1'
    const args = [
      appDir,
      '--parent-pid', String(process.pid),
      '--dsh-exe', process.execPath,
      '--port', String(port),
      '--scale', String(normalizeScale(scale)),
    ]
    if (bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && bounds.width > 0 && bounds.height > 0) {
      args.push('--bounds', JSON.stringify({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }))
    }
    let fd = null
    try {
      fs.mkdirSync(stateDir, { recursive: true })
      fd = fs.openSync(logFile, 'a')
      log('spawn ' + exe + ' ' + args.join(' '))
      child = spawn(exe, args, {
        cwd: appDir,
        env,
        stdio: ['ignore', fd, fd],
        windowsHide: true,
      })
    } catch (err) {
      lastError = String((err && err.message) || err)
      try { if (fd != null) fs.closeSync(fd) } catch {}
      child = null
      return Promise.resolve({ ok: false, error: 'spawn-failed', message: lastError })
    }
    try { if (fd != null) fs.closeSync(fd) } catch {}
    running = true
    ready = false
    lastError = ''
    lastExit = null
    startedAt = Date.now()
    const proc = child
    proc.on('error', (err) => {
      lastError = String((err && err.message) || err)
      log('helper error: ' + lastError)
      if (child === proc) {
        running = false
        ready = false
        child = null
      }
      if (!restoring && !disposing && !restarting) writeState({ external: false })
      settleReady(false)
    })
    proc.on('exit', (code, signal) => {
      log('helper exit code=' + code + ' signal=' + signal)
      lastExit = { code, signal, at: Date.now() }
      if (child === proc) {
        child = null
        running = false
        ready = false
      }
      // 用户关掉外部窗口（或 helper 崩溃）算关闭；DSH 退出/插件重载/换档重启时保留。
      if (!restoring && !disposing && !restarting) writeState({ external: false })
      if (!ready) settleReady(false)
    })
    return new Promise((resolve) => {
      let done = false
      const finish = (ok) => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (ok) resolve({ ok: true, port, pid: proc.pid, ready: true })
        else resolve({ ok: false, error: lastError || 'helper-failed', port, pid: proc.pid })
      }
      readyWaiters.push(finish)
      const timer = setTimeout(() => {
        if (ready) return finish(true)
        lastError = 'helper-timeout'
        log('helper ready timeout')
        try { proc.kill() } catch {}
        finish(false)
      }, READY_TIMEOUT_MS)
      if (typeof timer.unref === 'function') timer.unref()
    })
  }

  function owns(req) {
    let pathname = '/'
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
    } catch {}
    return pathname === '/ameth-external' || pathname.startsWith('/ameth-external/')
  }

  async function handleAsync(req, res) {
    let pathname = '/'
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
    } catch {}

    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return true
    }

    const send = (code, data) => {
      const body = Buffer.from(JSON.stringify(data), 'utf8')
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length })
      res.end(req.method === 'HEAD' ? undefined : body)
    }

    try {
      if (pathname === '/ameth-external/status') {
        if (req.method === 'POST') {
          const body = await readBody(req)
          if (body && Array.isArray(body.palettes)) writePalettes(body.palettes)
        }
        let light = false
        if (req.method === 'GET' || req.method === 'HEAD') {
          try { light = new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('light') === '1' } catch {}
        }
        send(200, light ? statusLight() : status())
        return true
      }
      if (pathname === '/ameth-external/state') {
        if (req.method === 'GET' || req.method === 'HEAD') {
          send(200, readState())
          return true
        }
        if (req.method === 'POST') {
          const body = await readBody(req)
          const current = readState()
          const keys = body && body.keys ? body.keys : current.keys
          const savedScale = scaleFromKeys(keys)
          const next = writeState({
            keys,
            scale: savedScale == null ? current.scale : savedScale,
            window: body && body.window ? body.window : current.window,
          })
          send(200, { ok: true, updatedAt: next.updatedAt })
          return true
        }
        send(405, { ok: false, error: 'method-not-allowed' })
        return true
      }
      if (pathname === '/ameth-external/keys') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        const body = await readBody(req)
        const patch = normalizeKeys(body && body.keys)
        if (!Object.keys(patch).length) {
          send(400, { ok: false, error: 'keys-required' })
          return true
        }
        // DSH 页选角色时只增量镜像这几个键；外部窗关掉后（哪怕 DSH 页没开着）
        // 下次打开看板仍能用 host 里的最后一次选择。
        const current = readState()
        const keys = Object.assign({}, current.keys, patch)
        const savedScale = scaleFromKeys(keys)
        const next = writeState({ keys, scale: savedScale == null ? current.scale : savedScale })
        send(200, { ok: true, updatedAt: next.updatedAt })
        return true
      }
      if (pathname === '/ameth-external/enable') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        const body = await readBody(req)
        settingsRequest = 0
        previewRequest = 0
        const current = readState()
        const keys = body && body.keys ? body.keys : current.keys
        const savedScale = scaleFromKeys(keys)
        const scale = body && body.scale != null
          ? normalizeScale(body.scale)
          : (savedScale == null ? current.scale : savedScale)
        if (body && body.panel && typeof body.panel === 'object') writePanel(body.panel)
        if (body && Array.isArray(body.palettes)) writePalettes(body.palettes)
        writeState({
          external: true,
          scale,
          keys,
          window: current.window,
        })
        const result = await startHelper(scale, current.window)
        if (!result.ok) {
          lastError = result.error || lastError
          if (!disposing) writeState({ external: false })
        }
        send(result.ok ? 200 : 503, result)
        return true
      }
      if (pathname === '/ameth-external/disable') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        writeState({ external: false })
        killHelper()
        send(200, { ok: true })
        return true
      }
      if (pathname === '/ameth-external/restart') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        await readBody(req)
        // 立即应答，重启在后台进行：host 会关掉当前 helper 并用新档位重新拉起。
        restartHelper().catch((err) => log('restart failed: ' + (err && err.message)))
        send(200, { ok: true })
        return true
      }
      if (pathname === '/ameth-external/open-settings') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        settingsRequest += 1
        send(200, { ok: true, request: settingsRequest })
        return true
      }
      if (pathname === '/ameth-external/preview') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        previewRequest += 1
        send(200, { ok: true, request: previewRequest })
        if (onPreview) {
          try { onPreview({ request: previewRequest }) } catch {}
        }
        return true
      }
      if (pathname === '/ameth-external/preview-ack') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        const body = await readBody(req).catch(() => ({}))
        if (body && Number(body.request) === previewRequest) previewRequest = 0
        send(200, { ok: true })
        return true
      }
      if (pathname === '/ameth-external/settings-ack') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        const body = await readBody(req).catch(() => ({}))
        if (body && Number(body.request) === settingsRequest) settingsRequest = 0
        send(200, { ok: true })
        return true
      }
      if (pathname === '/ameth-external/ready') {
        const body = await readBody(req).catch(() => ({}))
        if (body && body.window) writeState({ keys: readState().keys, window: body.window })
        send(markReady() ? 200 : 409, { ok: running })
        return true
      }
      if (pathname === '/ameth-external/log') {
        const body = await readBody(req).catch(() => ({}))
        if (body && body.message) log('renderer: ' + String(body.message).slice(0, 4000))
        send(200, { ok: true })
        return true
      }
      if (pathname === '/ameth-external/window') {
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method-not-allowed' })
          return true
        }
        const body = await readBody(req).catch(() => ({}))
        if (body && body.window) {
          const current = readState()
          writeState({ keys: current.keys, window: body.window })
        }
        send(200, { ok: true })
        return true
      }
      if (pathname === '/ameth-external/' || pathname === '/ameth-external/index.html') {
        return serveText(res, externalPage(), 'text/html; charset=utf-8')
      }
      if (pathname === '/ameth-external/bootstrap.js') {
        return serveFile(res, path.join(appDir, 'bootstrap.js'))
      }
      if (pathname === '/ameth-external/lines.js') {
        return serveFile(res, path.join(boardDir, 'src', 'lines.js'))
      }
      if (pathname === '/ameth-external/app.js') {
        return serveFile(res, path.join(boardDir, 'src', 'app.js'))
      }
      if (pathname === '/ameth-external/scene.js') {
        return serveFile(res, path.join(boardDir, 'src', 'scene.js'))
      }
      if (pathname === '/ameth-external/vendor/react.production.min.js') {
        return serveFile(res, path.join(boardDir, 'vendor', 'react.production.min.js'))
      }
      if (pathname === '/ameth-external/vendor/react-dom.production.min.js') {
        return serveFile(res, path.join(boardDir, 'vendor', 'react-dom.production.min.js'))
      }
      if (pathname === '/ameth-external/vendor/spine-webgl-site.min.js') {
        return serveFile(res, path.join(boardDir, 'vendor', 'spine-webgl-site.min.js'))
      }
      send(404, { ok: false, error: 'not-found' })
      return true
    } catch (err) {
      lastError = String((err && err.message) || err)
      log('route error: ' + lastError)
      try { send(500, { ok: false, error: lastError }) } catch {}
      return true
    }
  }

  function handle(req, res) {
    if (!owns(req)) return false
    handleAsync(req, res).catch((err) => {
      lastError = String((err && err.message) || err)
      log('unhandled route error: ' + lastError)
      try {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: lastError }))
      } catch {}
    })
    return true
  }

  function serveText(res, text, type) {
    const body = Buffer.from(text, 'utf8')
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-store' })
    res.end(body)
    return true
  }

  function serveFile(res, file) {
    let st
    try { st = fs.statSync(file) } catch { return false }
    if (!st.isFile()) return false
    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-store',
    })
    fs.createReadStream(file).pipe(res)
    return true
  }

  function externalPage() {
    return [
      '<!doctype html>',
      '<html lang="zh-CN">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>PCR外部看板</title>',
      '<style>',
      'html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;}',
      '#ameth-external-root{position:fixed;inset:0;}',
      '*{box-sizing:border-box;}',
      '</style>',
      '</head>',
      '<body>',
      '<div id="ameth-external-root"></div>',
      '<script src="/ameth-external/vendor/react.production.min.js"></script>',
      '<script src="/ameth-external/vendor/react-dom.production.min.js"></script>',
      '<script src="/ameth-external/vendor/spine-webgl-site.min.js"></script>',
      '<script src="/ameth-external/lines.js"></script>',
      '<script src="/ameth-external/app.js"></script>',
      '<script src="/ameth-external/scene.js"></script>',
      '<script src="/ameth-external/bootstrap.js"></script>',
      '</body>',
      '</html>',
    ].join('\n')
  }

  function dispose() {
    // DSH 退出/插件重载不是「用户关掉外部模式」，保留 external 让下次启动恢复。
    disposing = true
    killHelper()
  }

  // 删除外部模式包之前要把正在用的 helper 停掉，否则 exe 被占用删不掉。
  function stopHelper() {
    const proc = child
    killHelper()
    return waitForExit(proc)
  }

  return {
    handle,
    start: startHelper,
    restore,
    dispose,
    stop: stopHelper,
    status,
    readState,
    // 测试/诊断用
    _electronBinary: electronBinary,
    _logFile: logFile,
    _restart: restartHelper,
  }
}
