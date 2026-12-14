'use strict';

(function () {
  var rootEl = document.getElementById('ameth-external-root')
  var externalApi = window.amethExternal || null

  function log(message) {
    try { if (externalApi && externalApi.log) externalApi.log(message) } catch (e) {}
  }

  window.addEventListener('error', function (event) {
    log('window error: ' + (event && (event.message || event.error && event.error.stack) || 'unknown'))
  })
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event && event.reason
    log('unhandled rejection: ' + (reason && (reason.stack || reason.message) || String(reason)))
  })

  function readState() {
    return fetch('/ameth-external/state', { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : { keys: {} } })
      .catch(function () { return { keys: {} } })
  }

  // 外部页与 DSH 页面不同源，localStorage 不共享；这里用内存 shim，
  // 启动时从主机读一份，改动防抖写回，关闭后由 DSH 侧读回。
  function makeStorage(initialKeys, onDirty) {
    var store = new Map()
    Object.keys(initialKeys || {}).forEach(function (key) {
      if (typeof initialKeys[key] === 'string') store.set(key, initialKeys[key])
    })
    return {
      get length() { return store.size },
      key: function (index) {
        var keys = Array.from(store.keys())
        return index >= 0 && index < keys.length ? keys[index] : null
      },
      getItem: function (key) {
        return store.has(String(key)) ? store.get(String(key)) : null
      },
      setItem: function (key, value) {
        store.set(String(key), String(value))
        onDirty()
      },
      removeItem: function (key) {
        store.delete(String(key))
        onDirty()
      },
      clear: function () {
        store.clear()
        onDirty()
      },
      _snapshot: function () {
        var out = {}
        store.forEach(function (value, key) { out[key] = value })
        return out
      }
    }
  }

  function boot(initialState) {
    var storage = makeStorage(initialState && initialState.keys, scheduleSave)
    var saveTimer = 0
    var saving = false
    var pending = false

    function snapshot() { return storage._snapshot() }

    function saveNow() {
      if (saving) { pending = true; return Promise.resolve() }
      saving = true
      var body = JSON.stringify({ keys: snapshot() })
      return fetch('/ameth-external/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        cache: 'no-store',
      }).catch(function () {}).then(function () {
        saving = false
        if (pending) { pending = false; return saveNow() }
      })
    }

    function scheduleSave() {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(function () {
        saveTimer = 0
        saveNow()
      }, 150)
    }

    window.__amethBoardStorage = storage
    window.__amethExternalFlush = function () {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0 }
      return saveNow()
    }

    var React = window.React
    var ReactDOM = window.ReactDOM
    var SP = window.spine
    if (!React || !ReactDOM) throw new Error('React 没有加载')
    if (typeof window.amethPlugin !== 'function') throw new Error('amethPlugin 没有加载')
    if (typeof window.amethScene !== 'function') throw new Error('amethScene 没有加载')
    if (!SP) throw new Error('Spine 运行时没有加载')

    function makeBoardPaletteFor(palettes) {
      var byId = Object.create(null)
      var byForm = Object.create(null)
      for (var i = 0; i < palettes.length; i++) {
        var p = palettes[i]
        if (!p || !p.light) continue
        if (p.id) byId[p.id] = p
        if (p.formId) byForm[p.formId] = p
      }
      return function boardPaletteFor(id) {
        if (typeof id !== 'string' || !id) return null
        var palette = byForm[id] || byId[id] || byId['u' + id] || null
        if (!palette) return null
        return { light: { accent: palette.light.accent }, dark: { accent: (palette.dark && palette.dark.accent) || palette.light.accent } }
      }
    }

    var boardPaletteFor = makeBoardPaletteFor([])
    function refreshBoardPalette() {
      fetch('/ameth-external/state', { cache: 'no-store' })
        .then(function (res) { return res.ok ? res.json() : null })
        .then(function (state) {
          var list = state && Array.isArray(state.palettes) ? state.palettes : []
          boardPaletteFor = makeBoardPaletteFor(list)
          if (typeof window.dispatchEvent === 'function' && typeof window.Event === 'function') {
            window.dispatchEvent(new window.Event('pcr-character:palettes'))
          }
        })
        .catch(function () {})
    }
    // 调色板只在启动时拉一次：颜色由外部小窗自己维持，不再每 5 秒强行纠正。
    refreshBoardPalette()

    var mod = window.amethPlugin(React, SP, function (id) { return boardPaletteFor(id) }, storage)
    try { mod.mount({}) } catch (err) { log('mount failed: ' + (err && err.stack || err)) }
    if (!mod.ExternalRoot) throw new Error('ExternalRoot 不存在')

    ReactDOM.createRoot(rootEl).render(React.createElement(mod.ExternalRoot))
    window.__amethExternalBooted = true

    var interactive = false
    function setInteractive(next) {
      if (next === interactive) return
      interactive = next
      try { if (externalApi && externalApi.setInteractive) externalApi.setInteractive(next) } catch (e) {}
    }
    function hitAt(x, y) {
      try {
        var el = document.elementFromPoint(x, y)
        if (!el) return false
        if (el.closest && el.closest('[data-ameth-hit],[data-ameth-mode-rail],[data-ameth-external-col],[data-ameth-picker],[data-ameth-ledger],[data-ameth-action],[data-ameth-balance],[data-ameth-bubble],[data-ameth-approval],button')) return true
        return false
      } catch (e) { return false }
    }
    // 只负责“进入可交互区域时打开”；关闭穿透交给主进程的光标轮询。
    function onMove(event) {
      // forward:true 让穿透窗也收到 mousemove，这就是"鼠标进窗"信号：
      // 通知主进程启动命中轮询（幂等）。鼠标在外时主进程一次都不轮询。
      try { if (externalApi && externalApi.notifyMouse) externalApi.notifyMouse() } catch (e) {}
      if (hitAt(event.clientX, event.clientY)) setInteractive(true)
    }
    window.__amethHitTest = hitAt
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('pointerdown', function (event) {
      if (hitAt(event.clientX, event.clientY)) setInteractive(true)
    }, { passive: true })
    // 穿透/可交互的关闭由主进程轮询负责，页面不监听 mouseleave。
    window.addEventListener('beforeunload', function () {
      try { window.__amethExternalFlush() } catch (e) {}
    })

    log('external page booted')
  }

  readState().then(function (state) {
    try {
      boot(state)
    } catch (err) {
      log('boot failed: ' + (err && err.stack || err))
      rootEl.textContent = ''
      var box = document.createElement('div')
      box.style.cssText = 'position:fixed;left:12px;top:12px;right:12px;padding:10px;border-radius:10px;background:rgba(20,16,30,.92);color:#fff;font:12px/1.5 system-ui;z-index:9999;white-space:pre-wrap'
      box.textContent = '外部模式启动失败：' + (err && err.message || err)
      document.body.appendChild(box)
    }
  })
})()