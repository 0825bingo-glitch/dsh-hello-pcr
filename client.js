/**
 * dsh-hello-pcr — Client 半：设置页「Hello~PCR~」，分「角色设定」「主题设定」「看板设定」「其它小功能」四页。
 *
 * 角色页：开关 + 偶遇 + 标准/高阶/完全体三档人格模式；主题页：角色/背景/遮罩/模糊/不透明度 + 开屏动画；看板页可开关插件自带的 Spine 桌宠，并调整形态/大小/角色；其它小功能页提供刷新与最终交付的收纳，收纳面板沿用旧 dsh-Sort 界面。顶部快捷按钮与自动收纳默认关闭，可在其它小功能页开启。明暗跟随 DSH。读写走宿主半的 /pcr-character/* 与 /deliverables-archive/* 路由；
 * 人格文件由宿主读写 persona-<id>.md / persona-<id>-standard.md / persona-<id>-archive.md，设置改动下一条消息即生效，不需要重启。
 */

window.__ModuleLoader__.load({
  id: 'dsh-hello-pcr',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/pcr-character'
    // 替换开屏素材时递增 v，避免 Electron 继续用旧缓存。
    const SPLASH_URL = API + '/splash?v=3'
    const SPLASH_POSTER_URL = API + '/splash?poster=1&v=3'
    const SPLASH_SEEN_KEY = 'pcr-character-splash-seen'
    const CAST_URL = API + '/cast'
    const ZH = /^zh/i.test((typeof navigator !== 'undefined' && navigator.language) || '')
    const T = (zh, en) => (ZH ? zh : en)

    const QUICK_ACTIONS_KEY = 'pcr-character-quick-actions-enabled'

    function quickActionsEnabled() {
      try {
        return typeof window !== 'undefined' && window.localStorage.getItem(QUICK_ACTIONS_KEY) === '1'
      } catch (err) {
        return false
      }
    }

    function setQuickActionsEnabled(on) {
      try {
        if (typeof window === 'undefined') return
        window.localStorage.setItem(QUICK_ACTIONS_KEY, on ? '1' : '0')
        window.dispatchEvent(new Event('pcr-quick-actions-changed'))
      } catch (err) {
        // localStorage 可能被禁用；此时只在当前界面里生效。
      }
    }

    const CTRL_F5_REFRESH_KEY = 'pcr-character-ctrl-f5-refresh'
    const HARD_RELOAD_PARAM = 'pcr-hard-reload'

    function ctrlF5RefreshEnabled() {
      try {
        return typeof window !== 'undefined' && window.localStorage.getItem(CTRL_F5_REFRESH_KEY) === '1'
      } catch (err) {
        return false
      }
    }

    function setCtrlF5RefreshEnabled(on) {
      try {
        if (typeof window === 'undefined') return
        window.localStorage.setItem(CTRL_F5_REFRESH_KEY, on ? '1' : '0')
        window.dispatchEvent(new Event('pcr-ctrl-f5-refresh-changed'))
      } catch (err) {
        // localStorage 可能被禁用；此时只在当前界面里生效。
      }
    }

    // 浏览器不让我们直接触发 Ctrl+F5；先把一次性参数写进当前地址，再 reload。
    // 不用 location.replace：DSH 桌面端可能拦截页面发起的导航，replace 会被静默丢弃；
    // history.replaceState 只改当前记录，reload 走的是浏览器自己的刷新路径。
    function reloadPage(hard) {
      try {
        if (hard) {
          const url = new URL(window.location.href)
          url.searchParams.set(HARD_RELOAD_PARAM, Date.now().toString(36))
          window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
          window.location.reload()
          return
        }
        window.location.reload()
      } catch (err) {
        try {
          window.location.reload()
        } catch (ignored) {
          // 刷新失败就留在原地
        }
      }
    }

    // Ctrl+F5 默认交给浏览器；开启后由我们接住，走同一条硬刷新路径。
    function isCtrlF5Key(event) {
      if (!event) return false
      if (!event.ctrlKey && !event.metaKey) return false
      return event.key === 'F5' || event.code === 'F5' || event.keyCode === 116
    }

    function installCtrlF5Shortcut() {
      try {
        if (typeof window === 'undefined' || window.__pcrCtrlF5Installed) return
        window.__pcrCtrlF5Installed = true
        window.addEventListener('keydown', function (event) {
          if (event.repeat) return
          if (!ctrlF5RefreshEnabled()) return
          if (!isCtrlF5Key(event)) return
          event.preventDefault()
          event.stopPropagation()
          reloadPage(true)
        }, true)
      } catch (err) {
        // 快捷键装不上不影响按钮刷新
      }
    }

    // 刷新完成后把一次性参数从地址栏抹掉，别把它留在 DSH 的地址里。
    function stripHardReloadParam() {
      try {
        if (typeof window === 'undefined') return
        const url = new URL(window.location.href)
        if (!url.searchParams.has(HARD_RELOAD_PARAM)) return
        url.searchParams.delete(HARD_RELOAD_PARAM)
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
      } catch (err) {
        // 改不了地址就算了，不影响页面。
      }
    }

    stripHardReloadParam()
    installCtrlF5Shortcut()

    const BOARD_ENABLED_KEY = 'ameth.companion.enabled.v1'
    const BOARD_VISIBLE_KEY = 'ameth.companion.visible.v1'
    const BOARD_IDLE_CHAT_KEY = 'ameth.companion.idleChat.v1'
    const BOARD_BIND_CHARACTER_KEY = 'ameth.companion.bindCharacter.v1'
    const BOARD_RANDOM_KEY = 'ameth.companion.random.v1'
    const BOARD_EXTERNAL_KEY = 'ameth.companion.external.v1'
    const BOARD_PANEL_KEY = 'ameth.companion.panel.v1'
    const BOARD_EXTERNAL_PORTS = [51423, 51424, 51425, 51426, 51427, 51428, 51429]

    function boardEnabledNow() {
      try {
        const raw = window.localStorage.getItem(BOARD_ENABLED_KEY)
        if (raw === 'true') return true
        if (raw === 'false') return false
        // 没有明确存档时默认开启；旧版只有显式 visible=false 才算关闭。
        return window.localStorage.getItem(BOARD_VISIBLE_KEY) !== 'false'
      } catch (err) {
        return false
      }
    }

    function persistBoardEnabled(on) {
      try {
        window.localStorage.setItem(BOARD_ENABLED_KEY, on ? 'true' : 'false')
      } catch (err) {
        // localStorage 不可用时，至少让本次切换通过事件生效。
      }
      try {
        window.dispatchEvent(new window.CustomEvent('pcr-board:enabled', { detail: { enabled: !!on } }))
      } catch (err) {
        // 事件不可用就等下一次挂载读 localStorage。
      }
      try {
        if (typeof fetchJSON === 'function') {
          fetchJSON('/pcr-character/board-state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: !!on }),
          }).catch(function () {})
        }
      } catch (err) {
        // 服务端存档失败不影响本次切换。
      }
    }

    function restoreBoardEnabled() {
      if (typeof fetchJSON !== 'function') return Promise.resolve(null)
      return fetchJSON('/pcr-character/board-state')
        .then(function (data) {
          if (data && typeof data.enabled === 'boolean') {
            try { window.localStorage.setItem(BOARD_ENABLED_KEY, data.enabled ? 'true' : 'false') } catch (err) {}
            try {
              window.dispatchEvent(new window.CustomEvent('pcr-board:enabled', { detail: { enabled: data.enabled } }))
            } catch (err) {}
            return data.enabled
          }
          var current = boardEnabledNow()
          try {
            fetchJSON('/pcr-character/board-state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled: current }),
            }).catch(function () {})
          } catch (err) {}
          return current
        })
        .catch(function () { return null })
    }

    function boardExternalNow() {
      try {
        return window.localStorage.getItem(BOARD_EXTERNAL_KEY) === 'true'
      } catch (err) {
        return false
      }
    }

    function persistBoardExternal(on) {
      try {
        window.localStorage.setItem(BOARD_EXTERNAL_KEY, on ? 'true' : 'false')
      } catch (err) {
        // 同看板总开关：localStorage 不可用时至少让事件生效。
      }
      try {
        window.dispatchEvent(new window.CustomEvent('pcr-board:external', { detail: { enabled: !!on } }))
      } catch (err) {
        // 等下一次挂载读 localStorage。
      }
    }

    function readBoardPanelCache() {
      try {
        const raw = window.localStorage.getItem(BOARD_PANEL_KEY)
        if (!raw) return null
        const data = JSON.parse(raw)
        if (!data || typeof data !== 'object' || !Array.isArray(data.units)) return null
        return data
      } catch (err) {
        return null
      }
    }

    function writeBoardPanelCache(panel) {
      try {
        if (!panel || typeof panel !== 'object' || !Array.isArray(panel.units)) return
        window.localStorage.setItem(BOARD_PANEL_KEY, JSON.stringify(panel))
      } catch (err) {
        // 快照只用于外部模式下的展示，写不进去不让设置页失败。
      }
    }

    function boardTierKey(scale) {
      const n = Number(scale)
      if (!Number.isFinite(n)) return 'normal'
      if (n <= 0.875) return 'small'
      if (n <= 1.125) return 'normal'
      if (n <= 1.375) return 'large'
      return 'xlarge'
    }

    function externalKeyValue(keys, name, fallback) {
      if (!keys || typeof keys !== 'object') return fallback
      const raw = keys[name]
      if (typeof raw !== 'string') return fallback
      try {
        const value = JSON.parse(raw)
        return value === null || value === undefined ? fallback : value
      } catch (err) {
        return fallback
      }
    }

    // host 的 external-state.json 里只有 localStorage 键；快照缺失时用这些
    // 键拼一份最小状态，至少让看板设置页的开关/形态/大小不整块消失。
    function boardStateFromExternalState(state) {
      if (!state || !state.keys) return null
      const keys = state.keys
      let scale = Number(externalKeyValue(keys, 'ameth.companion.size.v9', NaN))
      if (!Number.isFinite(scale)) {
        const legacy = Number(externalKeyValue(keys, 'ameth.companion.size.v8', NaN))
        scale = Number.isFinite(legacy) ? legacy : 1
      }
      const mode = externalKeyValue(keys, 'ameth.companion.mode.v1', 'chibi') === 'still' ? 'still' : 'chibi'
      const unitId = String(externalKeyValue(keys, 'ameth.companion.unit.v2', '') || externalKeyValue(keys, 'ameth.companion.unit', '') || '')
      const stillId = String(externalKeyValue(keys, 'ameth.companion.still.v1', '') || externalKeyValue(keys, 'ameth.companion.still', '') || '')
      return {
        ready: true,
        busy: false,
        error: null,
        mode,
        unitId,
        unitName: unitId,
        size: boardTierKey(scale),
        scale,
        stillId,
        characterId: unitId,
        randomMode: '',
        ledger: null,
        usage: null,
        units: unitId ? [{ id: unitId, name: unitId }] : [],
      }
    }

    // host 的 panel 文件与本地缓存都可能缺失（例如 DSH 换了端口/origin），
    // 这时仍给设置页一份空状态，让开关、形态、大小这些控件不至于整块消失。
    function emptyBoardPanelState() {
      return {
        ready: false,
        busy: false,
        error: null,
        mode: 'chibi',
        unitId: '',
        unitName: '',
        size: 'normal',
        scale: 1,
        stillId: '',
        characterId: '',
        randomMode: '',
        ledger: null,
        usage: null,
        workbuddy: null,
        units: [],
      }
    }

    function boardExternalKeys() {
      const out = {}
      try {
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i)
          if (!key || key.indexOf('ameth.companion.') !== 0 || key === BOARD_EXTERNAL_KEY || key === BOARD_PANEL_KEY) continue
          const value = window.localStorage.getItem(key)
          if (typeof value === 'string') out[key] = value
        }
      } catch (err) {
        // 读不到就交空快照，外部页会用默认值。
      }
      return out
    }

    function applyBoardExternalKeys(keys) {
      if (!keys || typeof keys !== 'object') return
      try {
        Object.keys(keys).forEach((key) => {
          if (key.indexOf('ameth.companion.') !== 0 || key === BOARD_EXTERNAL_KEY || key === BOARD_PANEL_KEY) return
          if (typeof keys[key] === 'string') window.localStorage.setItem(key, keys[key])
        })
      } catch (err) {
        // 写不进去也不影响关闭外部模式。
      }
    }

    function boardExternalScale(fallback) {
      try {
        const value = Number(JSON.parse(window.localStorage.getItem('ameth.companion.size.v9')))
        if (Number.isFinite(value) && value >= 0.5 && value <= 2) return value
      } catch (err) {
        // 没有存档时用看板当前状态。
      }
      const alt = Number(fallback)
      return Number.isFinite(alt) && alt > 0 ? alt : 1
    }

    let boardExternalBase = ''

    function boardExternalFetch(path, init, timeoutMs) {
      const bases = boardExternalBase
        ? [boardExternalBase]
        : BOARD_EXTERNAL_PORTS.map((port) => 'http://127.0.0.1:' + port)
      const attempt = (index) => {
        if (index >= bases.length) {
          return Promise.reject(new Error(T('外部模式服务未就绪。', 'External mode service is not ready.')))
        }
        const base = bases[index]
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs || 1500) : 0
        return fetch(base + path, {
          cache: 'no-store',
          ...(init || {}),
          ...(controller ? { signal: controller.signal } : {}),
        })
          .then(async (res) => {
            const data = await res.json().catch(() => null)
            if (res.ok && data) {
              boardExternalBase = base
              return data
            }
            if (data && (data.error || data.message)) {
              const err = new Error(data.message || data.error)
              err.hostError = true
              throw err
            }
            throw new Error('HTTP ' + res.status)
          })
          .catch((err) => {
            if (err && err.hostError) throw err
            if (boardExternalBase === base) boardExternalBase = ''
            return index + 1 < bases.length ? attempt(index + 1) : Promise.reject(err)
          })
          .finally(() => {
            if (timer) window.clearTimeout(timer)
          })
      }
      return attempt(0)
    }

    function boardIdleChatEnabledNow() {
      try {
        return window.localStorage.getItem(BOARD_IDLE_CHAT_KEY) !== 'false'
      } catch (err) {
        return true
      }
    }

    function persistBoardIdleChat(on) {
      try {
        window.localStorage.setItem(BOARD_IDLE_CHAT_KEY, on ? 'true' : 'false')
      } catch (err) {
        // localStorage 不可用时，至少让本次切换通过事件生效。
      }
      try {
        window.dispatchEvent(
          new window.CustomEvent('pcr-board:idle-chat', { detail: { enabled: !!on } }),
        )
      } catch (err) {
        // 事件不可用就等下一次挂载读 localStorage。
      }
    }

    function boardBindCharacterNow() {
      try {
        return window.localStorage.getItem(BOARD_BIND_CHARACTER_KEY) === 'true'
      } catch (err) {
        return false
      }
    }

    function persistBoardBindCharacter(on) {
      try {
        window.localStorage.setItem(BOARD_BIND_CHARACTER_KEY, on ? 'true' : 'false')
      } catch (err) {
        // localStorage 不可用时，至少让本次切换通过事件生效。
      }
      try {
        window.dispatchEvent(
          new window.CustomEvent('pcr-board:bind-character', { detail: { enabled: !!on } }),
        )
      } catch (err) {
        // 事件不可用就等下一次挂载读 localStorage。
      }
    }

    const BOARD_USER_NAME_KEY = 'ameth.companion.boardUserName.v1'
    const MAX_BOARD_USER_NAME = 5

    function boardUserNameChars(value) {
      const text = String(value == null ? '' : value).replace(/[\r\n\t]/g, ' ').trim()
      if (!text) return ''
      try {
        if (typeof Intl !== 'undefined' && Intl.Segmenter) {
          const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
          return Array.from(segmenter.segment(text), (part) => part.segment).slice(0, MAX_BOARD_USER_NAME).join('')
        }
      } catch (err) {}
      return Array.from(text).slice(0, MAX_BOARD_USER_NAME).join('')
    }

    function boardUserNameNow() {
      try {
        const raw = window.localStorage.getItem(BOARD_USER_NAME_KEY)
        const value = raw ? JSON.parse(raw) : null
        if (value && typeof value === 'object') {
          return { enabled: !!value.enabled, name: boardUserNameChars(value.name) || '佑树' }
        }
      } catch (err) {}
      return { enabled: false, name: '佑树' }
    }

    function persistBoardUserName(enabled, name) {
      const value = { enabled: !!enabled, name: boardUserNameChars(name) || '佑树' }
      try {
        window.localStorage.setItem(BOARD_USER_NAME_KEY, JSON.stringify(value))
      } catch (err) {
        // localStorage 不可用时，至少让本次切换通过事件生效。
      }
      try {
        window.dispatchEvent(new window.CustomEvent('pcr-board:user-name', { detail: value }))
      } catch (err) {
        // 事件不可用就等下一次挂载读 localStorage。
      }
      return value
    }

    const CHARACTER_LOAD_RANDOM_KEY = 'pcr-character-random-on-load'

    function randomCharacterOnLoadNow() {
      try {
        return window.localStorage.getItem(CHARACTER_LOAD_RANDOM_KEY) === '1'
      } catch (err) {
        return false
      }
    }

    function persistRandomCharacterOnLoad(on) {
      try {
        window.localStorage.setItem(CHARACTER_LOAD_RANDOM_KEY, on ? '1' : '0')
      } catch (err) {
        // localStorage 不可用时，本次页面内仍按已勾选处理。
      }
    }

    const THEME_LOAD_RANDOM_KEY = 'pcr-theme-random-on-load'

    function randomThemeOnLoadNow() {
      try {
        return window.localStorage.getItem(THEME_LOAD_RANDOM_KEY) === '1'
      } catch (err) {
        return false
      }
    }

    function persistRandomThemeOnLoad(on) {
      try {
        window.localStorage.setItem(THEME_LOAD_RANDOM_KEY, on ? '1' : '0')
      } catch (err) {
        // localStorage 不可用时，本次页面内仍按已勾选处理。
      }
    }

    function percentValue(value) {
      const n = Number(String(value === null || value === undefined ? '' : value).replace('%', '').trim())
      if (!Number.isFinite(n)) return 0
      return Math.min(100, Math.max(0, Math.round(n * 10) / 10))
    }

    // 设置页还没拿到 /status 时的兜底；拿到状态后候选来自 randomCharacterIdsOf。
    const RANDOM_CHARACTER_IDS = ['ameth', 'tia', 'kokkoro', 'neneka', 'houou', 'kyaru', 'kyouka', 'saren', 'miyako', 'pecko', 'mahiru', 'yui']
    // 偶遇下拉：其他角色固定最上，其余按中文名拼音排。
    const RANDOM_NAME_COLLATOR =
      typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
        ? new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base' })
        : null
    const RANDOM_SLOT_FALLBACK = [
      { character: 'tia', weight: '0.5' },
      { character: 'neneka', weight: '0.5' },
      { character: 'others', weight: '2' },
    ]
    const LORE_READ_INTERVALS = [300, 500, 1000]

    /** 状态里的全部角色 id；没拿到状态时由调用方退回内置 12 名。 */
    function randomCharacterIdsOf(status) {
      const list = status && Array.isArray(status.characters) ? status.characters : []
      return list
        .map((item) => (typeof item === 'string' ? item : item && item.id))
        .filter(Boolean)
    }

    function randomDraftOf(config, characters) {
      const rs = config && config.randomSwitch ? config.randomSwitch : {}
      const slots = Array.isArray(rs.slots)
        ? rs.slots
        : rs.tia !== undefined || rs.neneka !== undefined || rs.others !== undefined
          ? [
              { character: 'tia', weight: rs.tia },
              { character: 'neneka', weight: rs.neneka },
              { character: 'others', weight: rs.others },
            ]
          : []
      const allowed = Array.isArray(characters) && characters.length
        ? new Set(characters.concat('others'))
        : null
      return RANDOM_SLOT_FALLBACK.map((fallback, index) => {
        const slot = slots[index]
        if (!slot || typeof slot !== 'object') return { ...fallback }
        return {
          character: !allowed || allowed.has(slot.character) ? slot.character : fallback.character,
          weight:
            typeof slot.weight === 'number'
              ? String(slot.weight)
              : typeof slot.weight === 'string' && slot.weight !== ''
                ? slot.weight
                : fallback.weight,
        }
      })
    }

    const RANDOM_TURNS_FALLBACK = { min: 1, max: 3 }

    function turnNumber(value, fallback) {
      const n = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(n)) return fallback
      return Math.min(10, Math.max(1, Math.round(n)))
    }

    function randomTurnsOf(config) {
      const rs = config && config.randomSwitch ? config.randomSwitch : {}
      const read = (value, fallback) =>
        typeof value === 'number' ? String(value) : typeof value === 'string' && value !== '' ? value : String(fallback)
      return {
        min: read(rs.turnsMin, RANDOM_TURNS_FALLBACK.min),
        max: read(rs.turnsMax, RANDOM_TURNS_FALLBACK.max),
      }
    }

    const S = {
      wrap: {
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        maxWidth: 760,
        padding: '4px 0 28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        lineHeight: 1.6,
      },
      head: { display: 'flex', flexDirection: 'column', gap: 4 },
      title: { margin: 0, fontSize: 15, fontWeight: 600 },
      card: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 10,
        background: 'var(--dsw-alias-fill-elevated)',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      },
      pageBody: { display: 'flex', flexDirection: 'column', gap: 16 },
      row: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' },
      randomGrid: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 },
      randomSlot: { display: 'flex', alignItems: 'center', gap: 3, minWidth: 0 },
      check: { width: 15, height: 15, cursor: 'pointer', accentColor: 'var(--dsw-alias-state-business-primary)' },
      stat: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 },
      hints: { display: 'flex', flexDirection: 'column', gap: 3 },
      hint: (on) => ({
        fontSize: 12,
        lineHeight: 1.5,
        color: on ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-tertiary)',
        fontWeight: 400,
      }),
      searchWrap: { position: 'relative', flex: '1 1 200px', minWidth: 0, maxWidth: 260 },
      suggest: {
        position: 'absolute',
        top: 'calc(100% + 4px)',
        left: 0,
        right: 0,
        zIndex: 20,
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        maxHeight: 220,
        overflowY: 'auto',
        padding: 4,
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-elevated)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
      },
      suggestItem: (active) => ({
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: '5px 8px',
        border: 'none',
        borderRadius: 6,
        background: active ? 'var(--dsw-alias-fill-subtle)' : 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'inherit',
        fontSize: 12.5,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }),
      label: { fontSize: 12.5, fontWeight: 600 },
      name: {
        width: 160,
        padding: '4px 8px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        boxSizing: 'border-box',
      },
      search: {
        flex: '1 1 200px',
        maxWidth: 260,
        padding: '4px 8px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        boxSizing: 'border-box',
      },
      num: {
        width: 48,
        minWidth: 0,
        padding: '4px 6px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        textAlign: 'center',
        boxSizing: 'border-box',
      },
      select: {
        flex: '1 1 0',
        minWidth: 0,
        padding: '4px 6px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        boxSizing: 'border-box',
      },
      area: {
        width: '100%',
        boxSizing: 'border-box',
        minHeight: 300,
        height: '40vh',
        maxHeight: '62vh',
        resize: 'vertical',
        margin: 0,
        padding: '10px 12px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 12,
        lineHeight: 1.7,
      },
      btn: {
        padding: '5px 12px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-fill-elevated)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        cursor: 'pointer',
      },
      btnPrimary: {
        padding: '5px 12px',
        borderRadius: 8,
        border: '1px solid transparent',
        background: 'var(--dsw-alias-state-business-primary)',
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
        fontSize: 12.5,
        cursor: 'pointer',
      },
      tab: (on) => ({
        padding: '5px 14px',
        borderRadius: 8,
        fontSize: 12.5,
        cursor: 'pointer',
        border: '1px solid ' + (on ? 'transparent' : 'var(--dsw-alias-border-l2)'),
        background: on ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-fill-elevated)',
        color: on ? 'var(--dsw-alias-label-primary-foreground, #fff)' : 'var(--dsw-alias-label-primary)',
      }),
      pageBar: {
        display: 'flex',
        gap: 4,
        alignSelf: 'flex-start',
        padding: 3,
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
      },
      pageTab: (on) => ({
        padding: '4px 14px',
        borderRadius: 7,
        border: 'none',
        background: on ? 'var(--dsw-alias-state-business-primary)' : 'transparent',
        color: on ? 'var(--dsw-alias-label-primary-foreground, #fff)' : 'var(--dsw-alias-label-secondary)',
        fontSize: 12.5,
        fontWeight: on ? 600 : 400,
        cursor: 'pointer',
      }),
      badge: (on) => ({
        display: 'inline-block',
        padding: '1px 8px',
        borderRadius: 999,
        fontSize: 11.5,
        border: '1px solid transparent',
        background: on ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-fill-subtle)',
        color: on ? 'var(--dsw-alias-label-primary-foreground, #fff)' : 'var(--dsw-alias-label-tertiary)',
      }),
      themeGroup: {
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        paddingTop: 10,
        borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      themeRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      swatch: {
        width: 12,
        height: 12,
        borderRadius: 99,
        flex: '0 0 auto',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      slider: {
        flex: '1 1 220px',
        minWidth: 140,
        accentColor: 'var(--dsw-alias-state-business-primary)',
      },
      value: {
        width: 52,
        textAlign: 'right',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 12,
        fontVariantNumeric: 'tabular-nums',
      },
      themeNote: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 },
      galleryGrid: { display: 'flex', flexWrap: 'wrap', gap: 8 },
      galleryThumb: {
        width: 108,
        height: 61,
        objectFit: 'cover',
        borderRadius: 6,
        display: 'block',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
      },
      galleryNone: {
        width: 108,
        height: 61,
        borderRadius: 6,
        display: 'block',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'repeating-conic-gradient(#d9d9d9 0% 25%, #f4f4f4 0% 50%) 50% / 10px 10px',
      },
      galleryLabel: { fontSize: 12, textAlign: 'center' },
    }

    async function callJson(url, init) {
      const res = await fetch(url, init)
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        const raw = data && data.error
        const message =
          typeof raw === 'string'
            ? raw
            : raw && typeof raw.message === 'string'
              ? raw.message
              : 'HTTP ' + res.status
        throw new Error(message)
      }
      return data || {}
    }

    let randomLoadPromise = null

    async function rollRandomOnLoad() {
      // 角色设定跟看板绑定时，人格由看板决定；加载随机只继续抽主题。
      const wantCharacter = randomCharacterOnLoadNow() && !boardBindCharacterNow()
      const wantTheme = randomThemeOnLoadNow()
      if (!wantCharacter && !wantTheme) return false
      try {
        const status = await callJson(API + '/status')
        const patch = {}
        if (wantCharacter) {
          const current = status && status.character
          const ids = (Array.isArray(status && status.characters) ? status.characters : [])
            .map((item) => (typeof item === 'string' ? item : item && item.id))
            .filter(Boolean)
          const pool = ids.filter((id) => id !== current)
          if (pool.length) patch.character = pool[Math.floor(Math.random() * pool.length)]
        }
        if (wantTheme) {
          const current = status && status.theme ? status.theme.palette : ''
          const pool = Object.keys(THEME_PALETTES).filter((id) => id !== current)
          if (pool.length) patch.theme = { palette: pool[Math.floor(Math.random() * pool.length)] }
        }
        if (!Object.keys(patch).length) return false
        await callJson(API + '/save', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        })
        return true
      } catch (err) {
        return false
      }
    }

    function ensureRandomOnLoad() {
      if (!randomLoadPromise) randomLoadPromise = rollRandomOnLoad()
      return randomLoadPromise
    }

    const THEME_DEFAULT_BACKGROUND = 'self'
    const THEME_ROTATION_SECONDS = [30, 60, 300, 600, 1800]
    const THEME_ROTATION_LABELS = {
      30: ['30 秒', '30s'],
      60: ['1 分钟', '1 min'],
      300: ['5 分钟', '5 min'],
      600: ['10 分钟', '10 min'],
      1800: ['30 分钟', '30 min'],
    }
    const THEME_CATEGORIES = [
      { id: 'base', zh: '本体', en: 'Base' },
      { id: 'swim', zh: '泳装', en: 'Swim' },
      { id: 'festival', zh: '节日', en: 'Festival' },
      { id: 'special', zh: '特殊', en: 'Special' },
      { id: 'roleplay', zh: '扮演', en: 'Roleplay' },
      { id: 'other', zh: '其它', en: 'Other' },
      { id: 'self', zh: '自身', en: 'Self' },
    ]
    const THEME_ALL_CATEGORIES = THEME_CATEGORIES.map((item) => item.id)
    const THEME_TEXT_COLORS = [
      { id: 'role', zh: '角色色', en: 'Role', swatch: null },
      { id: 'black', zh: '黑色', en: 'Black', swatch: '#111111' },
      { id: 'gray', zh: '灰色', en: 'Gray', swatch: '#808080' },
      { id: 'white', zh: '白色', en: 'White', swatch: '#ffffff' },
      { id: 'red', zh: '红色', en: 'Red', swatch: '#e5484d' },
      { id: 'orange', zh: '橙色', en: 'Orange', swatch: '#f08c00' },
      { id: 'yellow', zh: '黄色', en: 'Yellow', swatch: '#d4a017' },
      { id: 'green', zh: '绿色', en: 'Green', swatch: '#2f9e44' },
      { id: 'cyan', zh: '青色', en: 'Cyan', swatch: '#0c8599' },
      { id: 'blue', zh: '蓝色', en: 'Blue', swatch: '#1c7ed6' },
      { id: 'purple', zh: '紫色', en: 'Purple', swatch: '#7048e8' },
    ]
    const CHARACTER_JP_NAMES = {
      ameth: 'アメス',
      tia: 'ティア',
      kokkoro: 'コッコロ',
      neneka: 'ネネカ',
      houou: 'ホウオウ',
      kyaru: 'キャル',
      kyouka: 'キョウカ',
      saren: 'サレン',
      miyako: 'ミヤコ',
      pecko: 'ペコリーヌ',
      mahiru: 'マヒル',
      yui: 'ユイ',
    }

    const THEME_LEGACY_BACKGROUNDS = { dream: '123001', forest: '105901', feast: '105801' }
    const THEME_DEFAULTS = {
      enabled: true,
      splash: true,
      palette: 'ameth',
      background: THEME_DEFAULT_BACKGROUND,
      overlayColor: 'black',
      rotationSeconds: 300,
      categories: ['swim'],
      textColor: 'role',
      overlay: 15,
      blur: 2,
      surfaceOpacity: 30,
    }

    const THEME_OVERLAY_COLORS = [
      { id: 'black', zh: '黑色', en: 'Black', swatch: '#000000' },
      { id: 'white', zh: '白色', en: 'White', swatch: '#ffffff' },
    ]

    const themeRgb = (hex) => {
      const value = parseInt(hex.slice(1), 16)
      return ((value >> 16) & 255) + ' ' + ((value >> 8) & 255) + ' ' + (value & 255)
    }

    const themePalette = (zh, en, swatch, darkSpec, lightSpec) => {
      const scheme = (spec, dark) => ({
        base: spec.base,
        baseRgb: themeRgb(spec.base),
        elevatedRgb: themeRgb(spec.elevated),
        subtleRgb: themeRgb(spec.subtle),
        border1: spec.border1,
        border2: spec.border2,
        text: spec.text,
        secondary: spec.secondary,
        tertiary: spec.tertiary,
        accent: spec.accent,
        accentFg: spec.accentFg,
        error: spec.error || (dark ? '#ff8b9a' : '#c4314b'),
        success: spec.success || (dark ? '#72dca4' : '#238c5b'),
      })
      return { zh, en, swatch, dark: scheme(darkSpec, true), light: scheme(lightSpec, false) }
    }

    const THEME_PALETTES = {
      // 十二套色板按本体图鉴立绘取色：发色做主色，衣服主色做辅助；
      // swatch 通常是「发色 → 衣服色」的渐变，Ameth 取绿/紫双色发色；dark/light 都从这组颜色推。
      ameth: themePalette(
        '爱梅斯',
        'Ameth',
        'linear-gradient(135deg, #b8d98e 0%, #b3a6dc 100%)',
        {
          base: '#121019',
          elevated: '#201c2c',
          subtle: '#2b263b',
          border1: '#3f345f',
          border2: '#51437f',
          text: '#faf9fc',
          secondary: '#c4c1cd',
          tertiary: '#8a8698',
          accent: '#b3a6dc',
          accentFg: '#0d0b13',
        },
        {
          base: '#f6f5fa',
          elevated: '#ffffff',
          subtle: '#edeaf6',
          border1: '#e2deed',
          border2: '#d1cce1',
          text: '#1a1627',
          secondary: '#514969',
          tertiary: '#7d7693',
          accent: '#4a358d',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #b8d98e / #b3a6dc；衣服是粉黑红，但主题色按发色取绿紫，不用裙摆粉色
      kokkoro: themePalette(
        '可可萝',
        'Kokkoro',
        'linear-gradient(135deg, #e2e6e0 0%, #b9d7cf 45%, #3f8f7a 100%)',
        {
          base: '#0d1917',
          elevated: '#172a26',
          subtle: '#1f3a35',
          border1: '#2c534b',
          border2: '#44796e',
          text: '#f8f8fa',
          secondary: '#c7cccf',
          tertiary: '#8e9d9e',
          accent: '#6cc9a8',
          accentFg: '#080f0e',
        },
        {
          base: '#f6f9f8',
          elevated: '#ffffff',
          subtle: '#f0f5f2',
          border1: '#e9f0ed',
          border2: '#dfe9e4',
          text: '#1a1e20',
          secondary: '#596264',
          tertiary: '#858f8f',
          accent: '#2b6656',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #e2e6e0 / #b9d7cf，衣服 #2f5f55 / #d3b06d
      pecko: themePalette(
        '佩可莉姆',
        'Pecorine',
        'linear-gradient(135deg, #f2d49b 0%, #f7f1e8 55%, #c25a45 100%)',
        {
          base: '#1c100a',
          elevated: '#301b11',
          subtle: '#422517',
          border1: '#5e3521',
          border2: '#8a4f33',
          text: '#fdf6f8',
          secondary: '#d2c6c7',
          tertiary: '#a18f8d',
          accent: '#ed9a70',
          accentFg: '#120a06',
        },
        {
          base: '#fbf2eb',
          elevated: '#ffffff',
          subtle: '#f8e9dc',
          border1: '#f4dfcb',
          border2: '#efd0b2',
          text: '#27191b',
          secondary: '#6a5856',
          tertiary: '#94847f',
          accent: '#9a4420',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #e8b878 / #f2d49b，衣服 #f7f1e8 / #c25a45
      tia: themePalette(
        '缇娅',
        'Tia',
        'linear-gradient(135deg, #e3a7df 0%, #b884e0 55%, #b568d9 100%)',
        {
          base: '#140c1a',
          elevated: '#22142d',
          subtle: '#2e1c3d',
          border1: '#422858',
          border2: '#623d80',
          text: '#fcf7fe',
          secondary: '#cfc5d3',
          tertiary: '#9a8da1',
          accent: '#d89aef',
          accentFg: '#0c0710',
        },
        {
          base: '#faf1fa',
          elevated: '#ffffff',
          subtle: '#f6e7f7',
          border1: '#f2dbf3',
          border2: '#ebcaee',
          text: '#261b2a',
          secondary: '#67586b',
          tertiary: '#928295',
          accent: '#8f2cc0',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #e3a7df / #b884e0，衣服 #4b2a66 / #b568d9
      neneka: themePalette(
        '似似花',
        'Neneka',
        'linear-gradient(135deg, #f2b8d4 0%, #e39bc4 38%, #d95f91 66%, #8e6bd0 100%)',
        {
          base: '#1b0b11',
          elevated: '#2e131d',
          subtle: '#3f1a28',
          border1: '#5a2639',
          border2: '#833a54',
          text: '#fef7fb',
          secondary: '#d3c5cd',
          tertiary: '#a18c96',
          accent: '#ef8ab5',
          accentFg: '#11070b',
        },
        {
          base: '#fbeff5',
          elevated: '#ffffff',
          subtle: '#f8e4ee',
          border1: '#f4d7e6',
          border2: '#efc4db',
          text: '#2a1a22',
          secondary: '#6b5762',
          tertiary: '#96818c',
          accent: '#c42f6b',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #e39bc4 / #f2b8d4，衣服 #d95f91 / #8e6bd0
      houou: themePalette(
        '凤凰',
        'Houou',
        'linear-gradient(135deg, #e0a18f 0%, #c94f63 62%, #d9a55e 100%)',
        {
          base: '#1c0a0e',
          elevated: '#301118',
          subtle: '#421721',
          border1: '#5e212f',
          border2: '#8a3347',
          text: '#fdf6fa',
          secondary: '#d3c4ca',
          tertiary: '#a28b93',
          accent: '#e5b36b',
          accentFg: '#120609',
        },
        {
          base: '#faf0ee',
          elevated: '#ffffff',
          subtle: '#f6e4e2',
          border1: '#f2d8d4',
          border2: '#ecc5bf',
          text: '#28181e',
          secondary: '#6a565b',
          tertiary: '#948083',
          accent: '#8a5c16',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #e0a18f / #f0c0aa，衣服 #c94f63 / #d9a55e
      kyaru: themePalette(
        '凯露',
        'Kyaru',
        'linear-gradient(135deg, #4a4357 0%, #6b5b80 45%, #8f6bd0 100%)',
        {
          base: '#131017',
          elevated: '#201b26',
          subtle: '#2c2535',
          border1: '#3f344b',
          border2: '#5d4f6d',
          text: '#fbf7fd',
          secondary: '#cdc6d2',
          tertiary: '#988e9f',
          accent: '#b99aef',
          accentFg: '#0c0a0e',
        },
        {
          base: '#fbf9fd',
          elevated: '#ffffff',
          subtle: '#f7f5fc',
          border1: '#f4f0fa',
          border2: '#eee9f8',
          text: '#221b29',
          secondary: '#635b6b',
          tertiary: '#8e8796',
          accent: '#6b3bc3',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #4a4357 / #6b5b80，衣服 #8f6bd0 / #56b3a3
      kyouka: themePalette(
        '镜华',
        'Kyouka',
        'linear-gradient(135deg, #cbbce6 0%, #a58fd0 40%, #6f5a9e 72%, #d8c89a 100%)',
        {
          base: '#100f17',
          elevated: '#1b1927',
          subtle: '#252336',
          border1: '#35324e',
          border2: '#504c71',
          text: '#fcf8fe',
          secondary: '#ccc7d2',
          tertiary: '#958ea0',
          accent: '#c3b0f4',
          accentFg: '#0a090e',
        },
        {
          base: '#f6f4fb',
          elevated: '#ffffff',
          subtle: '#f0ecf8',
          border1: '#e9e3f5',
          border2: '#dfd6f1',
          text: '#231d2a',
          secondary: '#625b6c',
          tertiary: '#8c8596',
          accent: '#6e4bc6',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #cbbce6 / #a58fd0，衣服 #6f5a9e / #d8c89a
      saren: themePalette(
        '咲恋',
        'Saren',
        'linear-gradient(135deg, #f3dfae 0%, #fff6d8 52%, #d9a93f 100%)',
        {
          base: '#0c1a1a',
          elevated: '#142c2c',
          subtle: '#1c3d3d',
          border1: '#285657',
          border2: '#3e7e7f',
          text: '#f8f8fb',
          secondary: '#c6ccd1',
          tertiary: '#8d9ca0',
          accent: '#e7c985',
          accentFg: '#1a1305',
        },
        {
          base: '#f7f6ee',
          elevated: '#ffffff',
          subtle: '#f1efe2',
          border1: '#ebe8d5',
          border2: '#e1ddc0',
          text: '#1a1f22',
          secondary: '#5a6262',
          tertiary: '#868e85',
          accent: '#8a6218',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #e7c985 / #f3dfae 取金色做主题色；衣服 #3f9491 / #f4f6f2 只作辅助
      miyako: themePalette(
        '宫子',
        'Miyako',
        'linear-gradient(135deg, #bfe4ea 0%, #eef4fa 48%, #6fa4d8 100%)',
        {
          base: '#0c121a',
          elevated: '#151e2c',
          subtle: '#1d2a3c',
          border1: '#2a3c56',
          border2: '#3f597d',
          text: '#faf9fe',
          secondary: '#c8c8d3',
          tertiary: '#8f93a1',
          accent: '#a8cdf0',
          accentFg: '#080b10',
        },
        {
          base: '#f4f9fc',
          elevated: '#ffffff',
          subtle: '#ecf5f9',
          border1: '#e3f1f6',
          border2: '#d5eaf2',
          text: '#1f2129',
          secondary: '#5c606b',
          tertiary: '#868c96',
          accent: '#2f6fae',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #bfe4ea / #9abce6，衣服 #6fa4d8 / #eef4fa
      mahiru: themePalette(
        '真步',
        'Maho',
        'linear-gradient(135deg, #b79a8f 0%, #d9bcae 42%, #c96f7c 100%)',
        {
          base: '#17110f',
          elevated: '#271c19',
          subtle: '#362723',
          border1: '#4d3732',
          border2: '#71534c',
          text: '#fdf7fa',
          secondary: '#d2c6cb',
          tertiary: '#9f8f92',
          accent: '#e5a0aa',
          accentFg: '#0e0a09',
        },
        {
          base: '#f5f0ef',
          elevated: '#ffffff',
          subtle: '#eee4e3',
          border1: '#e7d8d6',
          border2: '#dbc5c2',
          text: '#281b20',
          secondary: '#68585d',
          tertiary: '#928286',
          accent: '#a84a58',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #b79a8f / #d9bcae，衣服 #c96f7c / #f2e5e2
      yui: themePalette(
        '优衣',
        'Yui',
        'linear-gradient(135deg, #ebacac 0%, #f7f0ea 50%, #d05a68 100%)',
        {
          base: '#1c0b0d',
          elevated: '#2f1216',
          subtle: '#40191e',
          border1: '#5c242b',
          border2: '#863741',
          text: '#fdf6fa',
          secondary: '#d3c5ca',
          tertiary: '#a18c91',
          accent: '#ee939d',
          accentFg: '#110708',
        },
        {
          base: '#fbf1f1',
          elevated: '#ffffff',
          subtle: '#f9e7e8',
          border1: '#f6dcdd',
          border2: '#f2cbcc',
          text: '#29191e',
          secondary: '#6b575c',
          tertiary: '#958286',
          accent: '#b82f3f',
          accentFg: '#ffffff',
        },
      ),
      // 发色 #ebacac / #f5c9c9，衣服 #d05a68 / #f7f0ea
    }

    // 图鉴背景：unit-form-looks 里现成的卡面，按 GUILD 各角色节下的引用分组；不新增图片。
    const THEME_GALLERY = {
      ameth: [
        { id: '123001', zh: '本体', en: 'Base' },
        { id: '131701', zh: '夏日', en: 'Summer' },
        { id: '140801', zh: '枪手', en: 'Gunner' },
      ],
      tia: [
        { id: '140301', zh: '本体', en: 'Base' },
      ],
      kokkoro: [
        { id: '105901', zh: '本体', en: 'Base' },
        { id: '107601', zh: '夏日', en: 'Summer' },
        { id: '111901', zh: '新年', en: 'New Year' },
        { id: '115501', zh: '祭服', en: 'Ceremonial' },
        { id: '125301', zh: '游侠', en: 'Ranger' },
        { id: '137601', zh: '向导幼君', en: 'Guide' },
        { id: '180501', zh: '公主', en: 'Princess' },
      ],
      neneka: [
        { id: '107001', zh: '本体', en: 'Base' },
        { id: '115001', zh: '新年', en: 'New Year' },
        { id: '126601', zh: '夏日', en: 'Summer' },
        { id: '133801', zh: '始源', en: 'Origin' },
      ],
      houou: [
        { id: '134701', zh: '本体', en: 'Base' },
      ],
      kyaru: [
        { id: '106001', zh: '本体', en: 'Base' },
        { id: '107801', zh: '夏日', en: 'Summer' },
        { id: '112001', zh: '新年', en: 'New Year' },
        { id: '121101', zh: '超载', en: 'Overload' },
        { id: '127201', zh: '插班生', en: 'Transfer' },
        { id: '180601', zh: '公主', en: 'Princess' },
        { id: '139101', zh: '霸瞳天星', en: 'Kaiser' },
      ],
      kyouka: [
        { id: '103601', zh: '本体', en: 'Base' },
        { id: '111101', zh: '万圣节', en: 'Halloween' },
        { id: '122701', zh: '夏日', en: 'Summer' },
        { id: '130701', zh: '春日', en: 'Spring' },
        { id: '139001', zh: '哥德', en: 'Gothic' },
      ],
      saren: [
        { id: '102801', zh: '本体', en: 'Base' },
        { id: '110301', zh: '夏日', en: 'Summer' },
        { id: '114501', zh: '圣诞节', en: 'Christmas' },
        { id: '127501', zh: '萨拉萨利亚', en: 'Sarasalia' },
        { id: '133501', zh: '新年', en: 'New Year' },
        { id: '140701', zh: '枪手', en: 'Gunner' },
      ],
      miyako: [
        { id: '100701', zh: '本体', en: 'Base' },
        { id: '108201', zh: '万圣节', en: 'Halloween' },
        { id: '119901', zh: '圣诞节', en: 'Christmas' },
      ],
      pecko: [
        { id: '105801', zh: '本体', en: 'Base' },
        { id: '107501', zh: '夏日', en: 'Summer' },
        { id: '111801', zh: '新年', en: 'New Year' },
        { id: '121001', zh: '超载', en: 'Overload' },
        { id: '127901', zh: '圣诞节', en: 'Christmas' },
        { id: '138301', zh: '阿斯特赖亚', en: 'Astraea' },
        { id: '180401', zh: '公主', en: 'Princess' },
      ],
      mahiru: [
        { id: '101001', zh: '本体', en: 'Base' },
        { id: '110601', zh: '夏日', en: 'Summer' },
        { id: '116001', zh: '灰姑娘', en: 'Cinderella' },
        { id: '123101', zh: '探险家', en: 'Explorer' },
        { id: '131001', zh: '梦想乐园', en: 'Dream Park' },
        { id: '139301', zh: '少女与战车', en: 'Girls und Panzer' },
      ],
      yui: [
        { id: '100201', zh: '本体', en: 'Base' },
        { id: '108801', zh: '新年', en: 'New Year' },
        { id: '115601', zh: '祭服', en: 'Ceremonial' },
        { id: '122601', zh: '夏日', en: 'Summer' },
        { id: '128901', zh: '星素', en: 'Starlight' },
        { id: '136401', zh: '圣诞节', en: 'Christmas' },
        { id: '180201', zh: '公主', en: 'Princess' },
      ],
    }
    const THEME_ALL_GALLERY = (() => {
      const seen = new Set()
      const out = []
      for (const list of Object.values(THEME_GALLERY)) {
        for (const item of list) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          out.push(item)
        }
      }
      return out
    })()
    const THEME_BACKGROUND_NONE = { id: 'none', zh: '无', en: 'None' }
    const THEME_BACKGROUND_SELF = { id: 'self', zh: '所选角色随机', en: 'Selected character' }
    const THEME_BACKGROUND_ALL = { id: 'all', zh: '全角色随机', en: 'All random' }
    const THEME_GALLERY_IDS = new Set(
      Object.values(THEME_GALLERY)
        .flat()
        .map((item) => item.id),
    )

    // 看板角色按形态 id 取主题色。气泡是白底，固定取浅色 accent，
    // 不跟宿主明暗走，否则深色主题的浅 accent 落在白板上会看不清。
    const PALETTE_BY_FORM = new Map()
    function registerPaletteForms(palette, forms) {
      if (!palette || !Array.isArray(forms)) return
      for (const form of forms) {
        if (!form || typeof form.id !== 'string' || !/^\d{6}$/.test(form.id)) continue
        if (!PALETTE_BY_FORM.has(form.id)) PALETTE_BY_FORM.set(form.id, palette)
      }
    }
    for (const [themeId, gallery] of Object.entries(THEME_GALLERY)) {
      registerPaletteForms(THEME_PALETTES[themeId], gallery)
    }
    function boardPaletteFor(id) {
      if (typeof id !== 'string' || !id) return null
      return PALETTE_BY_FORM.get(id) || THEME_PALETTES[id] || THEME_PALETTES['u' + id] || null
    }

    function boardPalettesForExternal() {
      const list = []
      for (const [id, palette] of Object.entries(THEME_PALETTES)) {
        if (!palette) continue
        list.push({ id, zh: palette.zh, en: palette.en, swatch: palette.swatch, light: palette.light, dark: palette.dark })
      }
      for (const [formId, palette] of PALETTE_BY_FORM) {
        if (!palette || THEME_PALETTES[palette.id]) continue
        list.push({ id: palette.id || formId, formId, zh: palette.zh, en: palette.en, swatch: palette.swatch, light: palette.light, dark: palette.dark })
      }
      return list
    }

    function pushExternalPalettes() {
      if (typeof window === 'undefined' || !boardExternalNow()) return
      boardExternalFetch('/ameth-external/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ palettes: boardPalettesForExternal() }),
      }).catch(() => {})
    }

    function normalizeThemeBackground(value) {
      if (value === 'none' || value === 'self' || value === 'all') return value
      if (typeof value === 'string' && (/^\d{6}$/.test(value) || THEME_GALLERY_IDS.has(value))) return value
      if (typeof value === 'string' && THEME_LEGACY_BACKGROUNDS[value]) return THEME_LEGACY_BACKGROUNDS[value]
      return null
    }

    function galleryFor(character) {
      return Array.isArray(THEME_GALLERY[character]) ? THEME_GALLERY[character] : []
    }

    function galleryUrl(id) {
      return API + '/gallery?id=' + encodeURIComponent(id)
    }

    function themeNumber(value, min, max, fallback) {
      if (value === null || value === undefined || value === '') return fallback
      const n = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(n)) return fallback
      return Math.min(max, Math.max(min, Math.round(n * 10) / 10))
    }

    function normalizeThemeClient(raw) {
      const out = { ...THEME_DEFAULTS }
      if (!raw || typeof raw !== 'object') return out
      if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
      if (typeof raw.splash === 'boolean') out.splash = raw.splash
      if (THEME_PALETTES[raw.palette]) out.palette = raw.palette
      const background = normalizeThemeBackground(raw.background)
      if (background) out.background = background
      if (THEME_OVERLAY_COLORS.some((item) => item.id === raw.overlayColor)) out.overlayColor = raw.overlayColor
      if (THEME_ROTATION_SECONDS.includes(Number(raw.rotationSeconds))) out.rotationSeconds = Number(raw.rotationSeconds)
      if (Array.isArray(raw.categories)) {
        const picked = THEME_ALL_CATEGORIES.filter((id) => raw.categories.includes(id))
        if (picked.length) out.categories = picked
      }
      if (THEME_TEXT_COLORS.some((item) => item.id === raw.textColor)) out.textColor = raw.textColor
      out.overlay = themeNumber(raw.overlay, 0, 100, out.overlay)
      out.blur = themeNumber(raw.blur, 0, 24, out.blur)
      out.surfaceOpacity = themeNumber(raw.surfaceOpacity, 30, 100, out.surfaceOpacity)
      return out
    }

    function themeDraftOf(config) {
      const raw = config && typeof config === 'object' && config.theme ? config.theme : config
      return normalizeThemeClient(raw)
    }

    function themePaletteRules(onlyId) {
      const rules = []
      const entries = onlyId
        ? (THEME_PALETTES[onlyId] ? [[onlyId, THEME_PALETTES[onlyId]]] : [])
        : Object.entries(THEME_PALETTES)
      for (const [id, palette] of entries) {
        for (const scheme of ['dark', 'light']) {
          const c = palette[scheme]
          rules.push(
            [
              [
                ':root[data-pcr-theme="' + scheme + '"][data-pcr-palette="' + id + '"]',
                ':root[data-pcr-theme="' + scheme + '"][data-pcr-palette="' + id + '"] body',
                ':root[data-pcr-theme="' + scheme + '"][data-pcr-palette="' + id + '"] #root',
                ':root[data-pcr-theme="' + scheme + '"][data-pcr-palette="' + id + '"] #app',
              ].join(',\n') + ' {',
              '  color-scheme: ' + scheme + ';',
              '  --pcr-base: ' + c.base + ';',
              '  --pcr-base-rgb: ' + c.baseRgb + ';',
              '  --pcr-elevated-rgb: ' + c.elevatedRgb + ';',
              '  --pcr-subtle-rgb: ' + c.subtleRgb + ';',
              '  --pcr-accent: ' + c.accent + ';',
              '  --pcr-accent-fg: ' + c.accentFg + ';',
              // 白底气泡专用：始终取浅色方案的强调色，深色主题下也保证对比度。
              '  --pcr-bubble-accent: ' + palette.light.accent + ';',
              '  --dsw-alias-bg-base: transparent;',
              '  --dsw-alias-bg-layer-1: rgb(var(--pcr-base-rgb) / var(--pcr-surface-alpha));',
              '  --dsw-alias-bg-layer-2: rgb(var(--pcr-elevated-rgb) / var(--pcr-elevated-alpha));',
              '  --dsw-alias-bg-layer-3: rgb(var(--pcr-elevated-rgb) / var(--pcr-elevated-alpha));',
              '  --dsw-specific-sidebar-fill: rgb(var(--pcr-base-rgb) / var(--pcr-sidebar-alpha));',
              '  --dsw-alias-bg-elevated: rgb(var(--pcr-elevated-rgb) / var(--pcr-elevated-alpha));',
              '  --dsw-alias-fill-elevated: rgb(var(--pcr-elevated-rgb) / var(--pcr-elevated-alpha));',
              '  --dsw-alias-fill-subtle: rgb(var(--pcr-subtle-rgb) / var(--pcr-surface-alpha));',
              '  --dsw-alias-fill-strong: rgb(var(--pcr-subtle-rgb) / var(--pcr-elevated-alpha));',
              '  --dsw-alias-border-l1: ' + c.border1 + ';',
              '  --dsw-alias-border-l2: ' + c.border2 + ';',
              '  --dsw-alias-label-primary: var(--pcr-text-color, ' + c.text + ');',
              '  --dsw-alias-label-secondary: var(--pcr-text-color, ' + c.secondary + ');',
              '  --dsw-alias-label-tertiary: var(--pcr-text-color, ' + c.tertiary + ');',
              '  --dsw-alias-label-caption: ' + c.secondary + ';',
              '  --dsw-alias-label-dimmed: ' + c.tertiary + ';',
              '  --dsw-alias-label-primary-dimmed: color-mix(in srgb, ' + c.text + ' 84%, ' + c.base + ');',
              '  --dsw-alias-label-primary-bluish: color-mix(in srgb, ' + c.text + ' 72%, ' + c.accent + ');',
              '  --dsw-alias-label-deep-diving: color-mix(in srgb, ' + c.text + ' 88%, ' + c.base + ');',
              '  --dsw-alias-label-deep-diving-shimmer: color-mix(in srgb, ' + c.text + ' 58%, ' + c.base + ');',
              '  --dsw-alias-label-primary-foreground: ' + c.accentFg + ';',
              '  --dsw-alias-state-business-primary: ' + c.accent + ';',
              '  --dsw-alias-state-business-primary-foreground: ' + c.accentFg + ';',
              '  --dsw-alias-state-error-primary: ' + c.error + ';',
              '  --dsw-alias-state-success-primary: ' + c.success + ';',
              '  --dsw-alias-state-warning-primary: #f0b35a;',
              '  --dsw-alias-bg-overlay: rgb(0 0 0 / 0.34);',
              '}',
            ].join('\n'),
          )
          rules.push(
            [
              ':root[data-pcr-theme="' + scheme + '"][data-pcr-palette="' + id + '"] [class*="sidebarCol"] {',
              '  --dsw-alias-bg-layer-1: rgb(var(--pcr-base-rgb) / var(--pcr-sidebar-alpha));',
              '  --dsw-alias-fill-subtle: rgb(var(--pcr-subtle-rgb) / var(--pcr-sidebar-alpha));',
              '  --dsw-alias-label-primary: ' + c.text + ';',
              '  --dsw-alias-label-secondary: ' + c.secondary + ';',
              '  --dsw-alias-label-tertiary: ' + c.tertiary + ';',
              '  --dsw-alias-label-caption: ' + c.secondary + ';',
              '  --dsw-alias-label-dimmed: ' + c.tertiary + ';',
              '  --dsw-alias-label-primary-dimmed: color-mix(in srgb, ' + c.text + ' 84%, ' + c.base + ');',
              '  --dsw-alias-label-primary-bluish: color-mix(in srgb, ' + c.text + ' 72%, ' + c.accent + ');',
              '  --dsw-alias-label-deep-diving: color-mix(in srgb, ' + c.text + ' 88%, ' + c.base + ');',
              '  --dsw-alias-label-deep-diving-shimmer: color-mix(in srgb, ' + c.text + ' 58%, ' + c.base + ');',
              '}',
            ].join('\n'),
          )
        }
      }
      return rules.join('\n')
    }

    const THEME_CSS = [
      ':root[data-pcr-theme] {',
      '  --pcr-sidebar-alpha: 0.5;',
      '  --pcr-sidebar-top: 0.36;',
      '  --pcr-sidebar-bottom: 0.72;',
      '  --pcr-surface-alpha: 0.30;',
      '  --pcr-elevated-alpha: 0.38;',
      '  --pcr-popup-alpha: 0.55;',
      '  --pcr-bg-blur: 3px;',
      '  --pcr-overlay: rgba(0, 0, 0, 0.25);',
      '  background-color: var(--pcr-base) !important;',
      '}',
      ':root[data-pcr-theme] body {',
      '  background: transparent !important;',
      '  color: var(--dsw-alias-label-primary);',
      '}',
      ':root[data-pcr-theme] #pcr-character-theme-bg {',
      '  position: fixed;',
      '  inset: -32px;',
      '  z-index: 0;',
      '  pointer-events: none;',
      '  overflow: hidden;',
      '  background: var(--pcr-base);',
      '}',
      ':root[data-pcr-theme] #pcr-character-theme-bg .pcr-bg-layer {',
      '  position: absolute;',
      '  inset: 0;',
      '  background-size: cover;',
      '  background-position: center;',
      '  background-repeat: no-repeat;',
      '  filter: blur(var(--pcr-bg-blur));',
      '  transform: scale(1.06);',
      '  opacity: 0;',
      '  transition: opacity 900ms ease;',
      '  will-change: opacity;',
      '}',
      ':root[data-pcr-theme] #pcr-character-theme-bg::after {',
      '  content: "";',
      '  position: absolute;',
      '  inset: 0;',
      '  background: var(--pcr-overlay);',
      '  pointer-events: none;',
      '}',
      ':root[data-pcr-theme][data-pcr-background="none"] #pcr-character-theme-bg { display: none; }',
      ':root[data-pcr-theme] #root,',
      ':root[data-pcr-theme] #app {',
      '  position: relative;',
      '  z-index: 1;',
      '  background-color: transparent !important;',
      '}',
      ':root[data-pcr-theme] #root > div,',
      ':root[data-pcr-theme] #app > div {',
      '  background-color: transparent !important;',
      '}',
      ':root[data-pcr-theme] [class*="frame"]:has(> [class*="centerCol"]) {',
      '  --dsh-windows-content-radius: 0px;',
      '  background-color: transparent !important;',
      '}',
      ':root[data-pcr-theme] [class*="centerCol"],',
      ':root[data-pcr-theme] [class*="mainPanel"] {',
      '  background-color: transparent !important;',
      '}',
      ':root[data-pcr-theme] [data-shortcut-modal="settings"] {',
      '  --dsw-alias-bg-base: rgb(var(--pcr-elevated-rgb));',
      '  --dsw-alias-bg-layer-1: rgb(var(--pcr-elevated-rgb));',
      '  --dsw-alias-bg-layer-2: rgb(var(--pcr-elevated-rgb));',
      '  --dsw-alias-bg-layer-3: rgb(var(--pcr-elevated-rgb));',
      '  --dsw-alias-fill-elevated: rgb(var(--pcr-elevated-rgb));',
      '  --dsw-alias-fill-subtle: rgb(var(--pcr-base-rgb));',
      '  --dsw-alias-fill-strong: rgb(var(--pcr-subtle-rgb));',
      '  background-color: rgb(var(--pcr-elevated-rgb)) !important;',
      '}',
      ':root[data-pcr-theme] ::selection {',
      '  background: var(--pcr-accent);',
      '  color: var(--pcr-accent-fg);',
      '}',
      // DSH reads this fill from a hidden probe to paint the native Windows
      // caption strip. Make only the probe transparent so the caption buttons
      // sit on the same top-strip background as the menu instead of drawing a
      // separate block above it.
      ':root[data-pcr-theme] body > span[style*="--dsw-specific-sidebar-fill"] {',
      '  --dsw-specific-sidebar-fill: transparent;',
      '}',
      ':root[data-pcr-theme][data-pcr-text-custom],',
      ':root[data-pcr-theme][data-pcr-text-custom] body,',
      ':root[data-pcr-theme][data-pcr-text-custom] #root,',
      ':root[data-pcr-theme][data-pcr-text-custom] #app {',
      '  --dsw-alias-label-primary: var(--pcr-text-color);',
      '  --dsw-alias-label-secondary: color-mix(in srgb, var(--pcr-text-color) 76%, var(--pcr-base));',
      '  --dsw-alias-label-tertiary: color-mix(in srgb, var(--pcr-text-color) 58%, var(--pcr-base));',
      '  --dsw-alias-label-caption: color-mix(in srgb, var(--pcr-text-color) 68%, var(--pcr-base));',
      '  --dsw-alias-label-dimmed: color-mix(in srgb, var(--pcr-text-color) 48%, var(--pcr-base));',
      '  --dsw-alias-label-primary-dimmed: color-mix(in srgb, var(--pcr-text-color) 84%, var(--pcr-base));',
      '  --dsw-alias-label-primary-bluish: color-mix(in srgb, var(--pcr-text-color) 72%, var(--pcr-accent));',
      '  --dsw-alias-label-deep-diving: color-mix(in srgb, var(--pcr-text-color) 88%, var(--pcr-base));',
      '  --dsw-alias-label-deep-diving-shimmer: color-mix(in srgb, var(--pcr-text-color) 58%, var(--pcr-base));',
      '}',
      ':root[data-pcr-theme][data-pcr-text-custom] header[data-window-drag] button[class*="tabActive"] {',
      '  color: var(--pcr-text-color);',
      '}',
      // The center column's own fill is --dsw-alias-bg-base, which the theme
      // makes transparent, so the opacity slider never reached it. Paint the
      // surface alpha on the column and square off the corner it exposes.
      ':root[data-pcr-theme] #root [class*="centerCol"] {',
      '  background: rgb(var(--pcr-base-rgb) / var(--pcr-surface-alpha, 0.84)) !important;',
      '  border-top-left-radius: 0 !important;',
      '}',
      // Pop-ups are reading surfaces: keep them substantially more opaque than
      // the conversation body so menu text and dialog fields never sit on the
      // artwork. The settings sheet has its own opaque treatment below.
      ':root[data-pcr-theme] [role="dialog"][aria-modal="true"]:not([data-shortcut-modal="settings"]),',
      ':root[data-pcr-theme] [role="alertdialog"][aria-modal="true"],',
      ':root[data-pcr-theme] [role="menu"],',
      ':root[data-pcr-theme] [role="listbox"] {',
      '  --dsw-alias-bg-layer-1: rgb(var(--pcr-elevated-rgb) / var(--pcr-popup-alpha, 0.94));',
      '  --dsw-alias-bg-layer-2: rgb(var(--pcr-elevated-rgb) / var(--pcr-popup-alpha, 0.94));',
      '  --dsw-alias-bg-layer-3: rgb(var(--pcr-elevated-rgb) / var(--pcr-popup-alpha, 0.94));',
      '  --dsw-alias-bg-elevated: rgb(var(--pcr-elevated-rgb) / var(--pcr-popup-alpha, 0.94));',
      '  --dsw-alias-fill-elevated: rgb(var(--pcr-elevated-rgb) / var(--pcr-popup-alpha, 0.94));',
      '  --dsw-specific-menu: rgb(var(--pcr-elevated-rgb) / var(--pcr-popup-alpha, 0.94));',
      '  backdrop-filter: blur(14px);',
      '}',
      // The sidebar keeps its own translucency through --dsw-specific-sidebar-fill;
      // its root already paints that fill, so the layout column must stay clear.
      // DSH's 24px scroll fade also paints the same translucent fill a second
      // time at the bottom of the list, which shows as a hard band above the
      // account row. Drop it; the sidebar fill itself is uniform.
      ':root[data-pcr-theme] [class*="scrollFade"] {',
      '  display: none !important;',
      '}',
      // The conversation body already carries the surface fill, so the
      // composer seat must stay clear instead of stacking a second tint over
      // the footer band.
      // Keep the capsule translucent so the footer band shows through, but
      // leave the palette's raised tint and DSH's elevation hairline so the
      // input area does not dissolve into the background.
      ':root[data-pcr-theme] [data-composer-card] {',
      '  background: rgb(var(--pcr-elevated-rgb) / 0.55);',
      '  box-shadow: var(--dsw-elevation-soft);',
      '}',
      // User messages join the same raised tint; otherwise every sent line
      // lands as an opaque dark card on top of the artwork.
      ':root[data-pcr-theme] [data-message-bubble] {',
      '  background: rgb(var(--pcr-elevated-rgb) / 0.55);',
      '  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-border-l2) 70%, transparent);',
      '}',
      // The New Session row is the sidebar's one raised button. Give it the
      // same raised tint as the composer/bubbles, but only while the sidebar
      // is expanded; the collapsed rail keeps its bare icon.
      ':root[data-pcr-theme] [class*="root"]:not([class*="collapsed"]) [class*="newSession"] {',
      '  --dsw-alias-button-elevated-fill: rgb(var(--pcr-elevated-rgb) / 0.55);',
      '  --dsw-alias-button-floating-hover: rgb(var(--pcr-elevated-rgb) / 0.7);',
      '  border-color: color-mix(in srgb, var(--dsw-alias-border-l2) 70%, transparent);',
      '}',
      // The changed-files card paints its upper header from --changes-fill
      // and lets its lower file list inherit the card fill. Keep the header
      // slightly more opaque than the list, but let the artwork through too.
      ':root[data-pcr-theme] [data-changed-files] {',
      '  --changes-fill: color-mix(in srgb, var(--dsw-alias-card-fill) 78%, transparent);',
      '  --changes-hover: color-mix(in srgb, var(--dsw-alias-card-fill-hover) 88%, transparent);',
      '  background: rgb(var(--pcr-elevated-rgb) / 0.55);',
      '}',
      // The settings sheet is a neutral utility surface: keep DSH's own label
      // scale so the selected reading color does not repaint its text.
      ':root[data-pcr-theme="light"] [data-shortcut-modal="settings"] {',
      '  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-1000);',
      '  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-700);',
      '  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-600);',
      '  --dsw-alias-label-caption: var(--dsw-static-neutral-bluish-400);',
      '  --dsw-alias-label-dimmed: var(--dsw-static-neutral-bluish-200);',
      '  --dsw-alias-label-primary-dimmed: var(--dsw-static-neutral-bluish-950);',
      '  --dsw-alias-label-primary-bluish: var(--dsw-static-blue-900);',
      '  --dsw-alias-label-deep-diving: color-mix(in srgb, var(--dsw-static-deepseek-500) 70%, var(--dsw-static-blue-950));',
      '  --dsw-alias-label-deep-diving-shimmer: color-mix(in srgb, var(--dsw-static-deepseek-500) 30%, var(--dsw-static-blue-950));',
      '}',
      ':root[data-pcr-theme="dark"] [data-shortcut-modal="settings"] {',
      '  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-50);',
      '  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-300);',
      '  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-400);',
      '  --dsw-alias-label-caption: var(--dsw-static-neutral-bluish-600);',
      '  --dsw-alias-label-dimmed: var(--dsw-static-neutral-bluish-750);',
      '  --dsw-alias-label-primary-dimmed: var(--dsw-static-neutral-bluish-100);',
      '  --dsw-alias-label-primary-bluish: var(--dsw-static-neutral-bluish-50);',
      '  --dsw-alias-label-deep-diving: color-mix(in srgb, var(--dsw-static-deepseek-450) 55%, var(--dsw-static-neutral-bluish-400));',
      '  --dsw-alias-label-deep-diving-shimmer: color-mix(in srgb, var(--dsw-static-blue-300) 65%, var(--dsw-static-deepseek-400));',
      '}',
    ].join('\n')

    const Theme = {
      retired: false,
      config: null,
      style: null,
      paletteStyle: null,
      surfaceStyle: null,
      observer: null,
      character: '',
      rotationTimer: null,
      rotationKey: '',
      rotationList: [],
      rotationIndex: 0,
      rotationToken: 0,
      allGallery: [],
      allForms: {},
      allLoading: false,
      bgHost: null,
      layers: null,
      activeLayer: 0,
      currentImage: '',
      splashNode: null,
      splashCleanup: null,
      splashPlayed: false,
      castReady: false,
      castPromise: null,

      ensureStyle() {
        if (typeof document === 'undefined') return null
        if (this.style && this.style.isConnected) return this.style
        this.style = document.getElementById('pcr-character-theme-style')
        if (!this.style) {
          this.style = document.createElement('style')
          this.style.id = 'pcr-character-theme-style'
          document.head.appendChild(this.style)
        }
        this.style.textContent = THEME_CSS
        return this.style
      },

      ensurePaletteStyle() {
        if (typeof document === 'undefined') return null
        if (this.paletteStyle && this.paletteStyle.isConnected) return this.paletteStyle
        this.paletteStyle = document.getElementById('pcr-character-palette-style')
        if (!this.paletteStyle) {
          this.paletteStyle = document.createElement('style')
          this.paletteStyle.id = 'pcr-character-palette-style'
          document.head.appendChild(this.paletteStyle)
        }
        return this.paletteStyle
      },

      refreshPaletteStyle(id) {
        const style = this.ensurePaletteStyle()
        if (!style) return
        style.textContent = id && THEME_PALETTES[id] ? themePaletteRules(id) : ''
      },

      installCast(data) {
        const list = data && Array.isArray(data.characters) ? data.characters : []
        if (!list.length) return
        for (const character of list) {
          if (!character || typeof character.id !== 'string') continue
          if (character.jp) CHARACTER_JP_NAMES[character.id] = character.jp
          if (character.palette && !THEME_PALETTES[character.id]) THEME_PALETTES[character.id] = character.palette
          registerPaletteForms(character.palette || THEME_PALETTES[character.id], character.forms)
          if (Array.isArray(character.forms) && character.forms.length && !THEME_GALLERY[character.id]) {
            THEME_GALLERY[character.id] = character.forms.filter((form) => form && typeof form.id === 'string' && /^\d{6}$/.test(form.id))
          }
        }
        const seen = new Set()
        const all = []
        for (const gallery of Object.values(THEME_GALLERY)) {
          for (const item of gallery) {
            if (!item || seen.has(item.id)) continue
            seen.add(item.id)
            all.push(item)
          }
        }
        THEME_ALL_GALLERY.length = 0
        THEME_ALL_GALLERY.push(...all)
        THEME_GALLERY_IDS.clear()
        for (const item of all) THEME_GALLERY_IDS.add(item.id)
        this.refreshPaletteStyle(this.config && this.config.palette)
        try {
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof window.Event === 'function') {
            window.dispatchEvent(new window.Event('pcr-character:palettes'))
          }
        } catch (ePalette) {}
        pushExternalPalettes()
      },

      async ensureCast() {
        if (this.castReady) return
        if (this.castPromise) return this.castPromise
        this.castPromise = callJson(CAST_URL, { cache: 'no-store' })
          .then((data) => {
            this.installCast(data)
            this.castReady = true
          })
          .catch(() => {
            this.castReady = true
          })
          .finally(() => {
            this.castPromise = null
          })
        return this.castPromise
      },

      ensureSurfaceStyle() {
        if (typeof document === 'undefined' || !document.head) return null
        if (this.surfaceStyle && this.surfaceStyle.isConnected) return this.surfaceStyle
        this.surfaceStyle = document.getElementById('pcr-character-surface-vars')
        if (!this.surfaceStyle) {
          this.surfaceStyle = document.createElement('style')
          this.surfaceStyle.id = 'pcr-character-surface-vars'
          document.head.appendChild(this.surfaceStyle)
        }
        return this.surfaceStyle
      },

      applySurfaceVars(values) {
        const style = this.ensureSurfaceStyle()
        if (!style) return
        const decls = []
        if (values.alpha !== undefined) {
          const alpha = Number(values.alpha)
          decls.push('--pcr-surface-alpha: ' + alpha)
          decls.push('--pcr-popup-alpha: ' + Math.min(1, Math.round((alpha + 0.25) * 100) / 100))
          const sidebarAlpha = Math.min(0.9, Math.max(0, Math.round((alpha + 0.2) * 100) / 100))
          const sidebarTop = Math.min(0.86, Math.max(0.12, Math.round((alpha + 0.06) * 100) / 100))
          const sidebarBottom = Math.min(0.94, Math.max(0.2, Math.round((alpha + 0.42) * 100) / 100))
          decls.push('--pcr-sidebar-alpha: ' + sidebarAlpha)
          decls.push('--pcr-sidebar-top: ' + sidebarTop)
          decls.push('--pcr-sidebar-bottom: ' + sidebarBottom)
        }
        if (values.elevatedAlpha !== undefined) decls.push('--pcr-elevated-alpha: ' + values.elevatedAlpha)
        if (values.blur !== undefined) decls.push('--pcr-bg-blur: ' + values.blur)
        if (values.overlay !== undefined) decls.push('--pcr-overlay: ' + values.overlay)
        if (values.textColor) decls.push('--pcr-text-color: ' + values.textColor)
        style.textContent = ':root[data-pcr-theme]{' + decls.join(';') + ';}'
      },

      clearSurfaceVars() {
        if (this.surfaceStyle) this.surfaceStyle.textContent = ''
      },

      ensureLayers() {
        if (typeof document === 'undefined' || !document.body) return null
        let host = document.getElementById('pcr-character-theme-bg')
        if (!host) {
          host = document.createElement('div')
          host.id = 'pcr-character-theme-bg'
          host.setAttribute('aria-hidden', 'true')
          const first = document.createElement('div')
          first.className = 'pcr-bg-layer'
          const second = document.createElement('div')
          second.className = 'pcr-bg-layer'
          host.append(first, second)
          document.body.insertBefore(host, document.body.firstChild)
        }
        this.bgHost = host
        this.layers = [host.children[0], host.children[1]]
        return host
      },

      showImage(id) {
        if (typeof document === 'undefined' || !document.body) return
        const host = this.ensureLayers()
        if (!host || !this.layers) return
        if (!id) {
          this.currentImage = ''
          host.style.display = 'none'
          return
        }
        host.style.display = 'block'
        if (this.currentImage === id) return
        const nextIndex = this.currentImage ? 1 - this.activeLayer : 0
        const next = this.layers[nextIndex]
        const prev = this.layers[1 - nextIndex]
        const url = 'url("' + galleryUrl(id) + '")'
        if (!this.currentImage) {
          next.style.transition = 'none'
          prev.style.transition = 'none'
          next.style.backgroundImage = url
          next.style.opacity = '1'
          prev.style.opacity = '0'
          void next.offsetWidth
          next.style.transition = ''
          prev.style.transition = ''
        } else {
          next.style.backgroundImage = url
          void next.offsetWidth
          next.style.opacity = '1'
          prev.style.opacity = '0'
        }
        this.activeLayer = nextIndex
        this.currentImage = id
      },

      apply(raw, character) {
        if (this.retired || typeof document === 'undefined') return
        if (typeof character === 'string' && character) this.character = character
        this.ensureStyle()
        this.config = normalizeThemeClient(raw)
        if (!this.config.enabled) this.dismissSplash()
        this.paint()
        this.bindDsh()
      },

      setCharacter(character) {
        if (!character || character === this.character) return
        this.character = character
        const config = this.config
        if (!config || !config.enabled) return
        const palette = config.palette
        const followsCharacter = config.background === 'self' && (!palette || !galleryFor(palette).length)
        if (!followsCharacter) return
        this.stopRotation()
        this.paint()
      },

      stopRotation() {
        if (this.rotationTimer) clearInterval(this.rotationTimer)
        this.rotationTimer = null
        this.rotationKey = ''
        this.rotationList = []
        this.rotationIndex = 0
        this.rotationToken = (this.rotationToken || 0) + 1
      },

      dispose() {
        this.retired = true
        this.stopRotation()
        if (this.observer) {
          this.observer.disconnect()
          this.observer = null
        }
        if (this.splashCleanup) {
          try { this.splashCleanup() } catch {}
          this.splashCleanup = null
        }
      },

      loadAllGallery() {
        if (this.allGallery.length || this.allLoading) return
        this.allLoading = true
        callJson(API + '/gallery')
          .then((data) => {
            const ids = data && Array.isArray(data.ids) ? data.ids.filter((id) => typeof id === 'string' && THEME_GALLERY_IDS.has(id)) : []
            this.allGallery = ids.map((id) => ({ id }))
            this.allForms = data && data.categories && typeof data.categories === 'object' ? data.categories : {}
            this.allLoading = false
            if (this.config && this.config.enabled && this.config.background === 'all') this.paint()
          })
          .catch(() => {
            this.allLoading = false
          })
      },

      themeGalleryCharacter() {
        const palette = this.config && this.config.palette
        if (palette) return palette
        return this.character || 'ameth'
      },

      rotationGallery(kind) {
        if (kind === 'all') {
          this.loadAllGallery()
          const list = this.allGallery.length ? this.allGallery : THEME_ALL_GALLERY
          const selected = this.config && Array.isArray(this.config.categories) && this.config.categories.length
            ? this.config.categories
            : THEME_ALL_CATEGORIES
          if (!Object.keys(this.allForms).length) return list
          const selfSelected = selected.includes('self')
          const formCategories = selected.filter((id) => id !== 'self')
          const filtered = formCategories.length
            ? list.filter((item) => formCategories.includes(this.allForms[item.id] || 'other'))
            : []
          if (!selfSelected) return filtered
          const seen = new Set()
          return [...filtered, ...galleryFor(this.themeGalleryCharacter())].filter((item) => {
            if (!item || !item.id || seen.has(item.id)) return false
            seen.add(item.id)
            return true
          })
        }
        return galleryFor(this.themeGalleryCharacter())
      },

      rotationImage(kind, list) {
        const seconds = this.config && this.config.rotationSeconds ? this.config.rotationSeconds : 30
        const source = kind === 'all' ? 'all' : this.themeGalleryCharacter()
        const key = source + '|' + kind + '|' + seconds + '|' + list.map((item) => item.id).join(',')
        if (this.rotationKey !== key) {
          this.stopRotation()
          this.rotationKey = key
          this.rotationList = list
          this.rotationIndex = list.length ? Math.floor(Math.random() * list.length) : 0
          const token = this.rotationToken
          if (list.length > 1) {
            this.rotationTimer = setInterval(() => {
              if (token !== this.rotationToken || !this.config || !this.config.enabled || this.config.background !== kind || !this.rotationList.length) {
                this.stopRotation()
                return
              }
              let next = this.rotationIndex
              while (next === this.rotationIndex) next = Math.floor(Math.random() * this.rotationList.length)
              this.rotationIndex = next
              this.showImage(this.rotationList[this.rotationIndex].id)
            }, seconds * 1000)
          }
        }
        return this.rotationList[this.rotationIndex] ? this.rotationList[this.rotationIndex].id : null
      },

      currentScheme() {
        if (typeof document === 'undefined') return 'dark'
        const root = document.documentElement
        const inline = root.style.colorScheme
        if (inline === 'dark' || inline === 'light') return inline
        const body = document.body
        if (body && body.hasAttribute('data-ds-dark-theme')) return 'dark'
        const source = root.getAttribute('data-ds-theme-source')
        if (source === 'dark' || source === 'light') return source
        try {
          if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
        } catch {}
        return 'light'
      },

      paint() {
        if (this.retired || typeof document === 'undefined') return
        const root = document.documentElement
        const config = this.config || normalizeThemeClient(null)
        if (!config.enabled) {
          this.stopRotation()
          this.showImage('')
          root.removeAttribute('data-pcr-theme')
          root.removeAttribute('data-pcr-palette')
          root.removeAttribute('data-pcr-background')
          this.refreshPaletteStyle('')
          root.style.removeProperty('--pcr-surface-alpha')
          root.style.removeProperty('--pcr-elevated-alpha')
          root.style.removeProperty('--pcr-bg-blur')
          root.style.removeProperty('--pcr-overlay')
          root.style.removeProperty('--pcr-text-color')
          root.removeAttribute('data-pcr-text-custom')
          this.clearSurfaceVars()
          this.refreshWindowsChrome()
          return
        }
        const scheme = this.currentScheme()
        const alpha = config.surfaceOpacity / 100
        const background = normalizeThemeBackground(config.background) || 'none'
        let image = null
        if (background === 'self' || background === 'all') {
          image = this.rotationImage(background, this.rotationGallery(background))
        } else {
          this.stopRotation()
          if (background !== 'none') image = background
        }
        root.setAttribute('data-pcr-theme', scheme)
        root.setAttribute('data-pcr-palette', config.palette)
        root.setAttribute('data-pcr-background', background)
        this.refreshPaletteStyle(config.palette)
        const overlayRgb = config.overlayColor === 'white' ? '255, 255, 255' : '0, 0, 0'
        const selectedTextColor = THEME_TEXT_COLORS.find((item) => item.id === config.textColor)
        const customTextColor = selectedTextColor && selectedTextColor.id !== 'role' ? selectedTextColor.swatch : ''
        if (customTextColor) {
          root.setAttribute('data-pcr-text-custom', '')
        } else {
          root.style.removeProperty('--pcr-text-color')
          root.removeAttribute('data-pcr-text-custom')
        }
        this.applySurfaceVars({
          alpha: String(alpha),
          elevatedAlpha: String(Math.min(1, alpha + 0.08)),
          blur: config.blur + 'px',
          overlay: 'rgba(' + overlayRgb + ', ' + config.overlay / 100 + ')',
          textColor: customTextColor,
        })
        this.showImage(image)
        this.refreshWindowsChrome()
      },

      refreshWindowsChrome() {
        if (typeof document === 'undefined' || !document.body) return
        this.chromeTick = (this.chromeTick || 0) + 1
        document.body.style.setProperty('--pcr-windows-titlebar-tick', String(this.chromeTick))
      },

      bindDsh() {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.body) return
        const need = !!(this.config && this.config.enabled)
        if (!need) {
          this.unbindDsh()
          return
        }
        if (this.observer) return
        if (typeof window !== 'undefined' && window.matchMedia) {
          this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
          this.mediaHandler = () => {
            if (this.config && this.config.enabled) this.paint()
          }
          this.mediaQuery.addEventListener('change', this.mediaHandler)
        }
        this.observer = new MutationObserver(() => {
          if (this.config && this.config.enabled) this.paint()
        })
        this.observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-ds-theme-source', 'style'],
        })
        this.observer.observe(document.body, {
          attributes: true,
          attributeFilter: ['data-ds-dark-theme'],
        })
      },

      unbindDsh() {
        if (this.mediaQuery && this.mediaHandler) {
          this.mediaQuery.removeEventListener('change', this.mediaHandler)
          this.mediaQuery = null
          this.mediaHandler = null
        }
        if (!this.observer) return
        this.observer.disconnect()
        this.observer = null
      },

      dismissSplash() {
        if (this.splashCleanup) this.splashCleanup()
      },

      playSplash(options) {
        if (typeof document === 'undefined' || !document.body) return
        if (!this.config || !this.config.enabled) return
        const force = !!(options && options.force)
        if (!force) {
          if (this.splashPlayed) return
          let seen = false
          try {
            seen = sessionStorage.getItem(SPLASH_SEEN_KEY) === '1'
          } catch {
            seen = false
          }
          if (seen) return
          this.splashPlayed = true
        }
        try {
          sessionStorage.setItem(SPLASH_SEEN_KEY, '1')
        } catch {
          /* 忽略隐私模式下的存储失败 */
        }
        if (this.splashCleanup) this.splashCleanup()

        const overlay = document.createElement('div')
        overlay.setAttribute('data-pcr-splash', '')
        overlay.style.cssText = [
          'position:fixed',
          'inset:0',
          'z-index:2147483000',
          'display:flex',
          'align-items:center',
          'justify-content:center',
          'background:#000',
          'overflow:hidden',
          'opacity:0',
          'transition:opacity 420ms ease',
          'cursor:pointer',
          'user-select:none',
          'isolation:isolate',
        ].join(';')

        const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        let media = null
        if (reduced) {
          media = document.createElement('img')
          media.src = SPLASH_POSTER_URL
          media.alt = ''
        } else {
          media = document.createElement('video')
          media.src = SPLASH_URL
          media.poster = SPLASH_POSTER_URL
          media.muted = true
          media.defaultMuted = true
          media.playsInline = true
          media.autoplay = true
          media.preload = 'auto'
          media.setAttribute('muted', '')
          media.setAttribute('playsinline', '')
          media.setAttribute('webkit-playsinline', '')
        }
        media.style.cssText = 'width:100%;height:100%;object-fit:cover;object-position:center;display:block;background:#000;transform:translateZ(0);backface-visibility:hidden;'
        overlay.appendChild(media)

        const hint = document.createElement('div')
        hint.textContent = T('点击跳过', 'Click to skip')
        hint.style.cssText = [
          'position:absolute',
          'right:26px',
          'bottom:22px',
          'padding:4px 11px',
          'border-radius:999px',
          'background:rgba(0,0,0,.34)',
          'color:rgba(255,255,255,.72)',
          'font-size:12px',
          'letter-spacing:.04em',
          'pointer-events:none',
          'transition:opacity 360ms ease',
        ].join(';')
        overlay.appendChild(hint)

        let finished = false
        let revealed = false
        let endTimer = null
        let hintTimer = null
        let revealTimer = null
        const reveal = () => {
          if (finished || revealed) return
          revealed = true
          if (revealTimer) clearTimeout(revealTimer)
          revealTimer = null
          overlay.style.opacity = '1'
        }
        const cleanup = () => {
          if (endTimer) clearTimeout(endTimer)
          if (hintTimer) clearTimeout(hintTimer)
          if (revealTimer) clearTimeout(revealTimer)
          endTimer = null
          hintTimer = null
          revealTimer = null
          document.removeEventListener('keydown', onKey, true)
          overlay.removeEventListener('pointerdown', finish)
        }
        const stopMedia = () => {
          if (media && media.tagName === 'VIDEO') {
            try {
              media.pause()
            } catch {
              /* 忽略 */
            }
          }
        }
        const teardown = () => {
          finished = true
          cleanup()
          stopMedia()
          if (overlay.parentNode) overlay.remove()
          if (this.splashNode === overlay) this.splashNode = null
          if (this.splashCleanup === teardown) this.splashCleanup = null
        }
        const finish = () => {
          if (finished) return
          finished = true
          cleanup()
          overlay.style.opacity = '0'
          overlay.style.pointerEvents = 'none'
          setTimeout(() => {
            stopMedia()
            if (overlay.parentNode) overlay.remove()
            if (this.splashNode === overlay) this.splashNode = null
            if (this.splashCleanup === teardown) this.splashCleanup = null
          }, 460)
        }
        const onKey = (event) => {
          if (event.key === 'Escape' || event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
            event.preventDefault()
            finish()
          }
        }

        this.splashNode = overlay
        this.splashCleanup = teardown
        overlay.addEventListener('pointerdown', finish)
        document.addEventListener('keydown', onKey, true)
        document.body.appendChild(overlay)
        if (reduced) {
          media.addEventListener('load', reveal, { once: true })
          media.addEventListener('error', finish, { once: true })
          revealTimer = setTimeout(reveal, 900)
        } else {
          media.addEventListener('loadeddata', reveal, { once: true })
          media.addEventListener('playing', reveal, { once: true })
          revealTimer = setTimeout(reveal, 1600)
        }
        hintTimer = setTimeout(() => {
          hint.style.opacity = '0'
        }, 1800)

        if (reduced) {
          endTimer = setTimeout(finish, 1200)
          return
        }
        media.addEventListener('ended', finish)
        media.addEventListener('error', finish)
        endTimer = setTimeout(finish, 6200)
        const playback = media.play && media.play()
        if (playback && typeof playback.catch === 'function') {
          playback.catch(() => {
            if (finished) return
            if (endTimer) clearTimeout(endTimer)
            endTimer = setTimeout(finish, 1800)
          })
        }
      },

      maybeSplash() {
        if (this.splashPlayed) return
        const config = this.config || THEME_DEFAULTS
        if (!config.enabled || !config.splash) return
        this.playSplash()
      },

      async syncFromServer() {
        try {
          const next = await callJson(API + '/status')
          // 主题关着时不拉角色表：/cast 只在需要绘制主题时才取。
          if (next && next.theme && next.theme.enabled === true) await this.ensureCast()
          this.apply(next.theme, next.character)
          this.maybeSplash()
          return next.theme
        } catch {
          return null
        }
      },
    }

    if (typeof window !== 'undefined') {
      const previous = window.__PCR_THEME_INSTANCE__
      if (previous && previous !== Theme && typeof previous.dispose === 'function') previous.dispose()
      window.__PCR_THEME_INSTANCE__ = Theme
    }

    const ARCHIVE_API = '/deliverables-archive'

    let archiveHostCtx = null
    let archiveDirectoryPicker = null

    function resolvePicker() {
      if (archiveDirectoryPicker) return archiveDirectoryPicker
      try {
        const svc =
          (archiveHostCtx && typeof archiveHostCtx.get === 'function' && archiveHostCtx.get('uiWorkspace')) ||
          (archiveHostCtx && archiveHostCtx.uiWorkspace)
        if (svc && typeof svc.pickDirectory === 'function') {
          archiveDirectoryPicker = () => svc.pickDirectory()
          return archiveDirectoryPicker
        }
      } catch {
        /* 服务暂时不可用 */
      }
      return null
    }

    const ARCHIVE_S = {
      wrap: {
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        maxWidth: 760,
        padding: '4px 0 28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        lineHeight: 1.6,
      },
      head: { display: 'flex', flexDirection: 'column', gap: 4 },
      title: { margin: 0, fontSize: 13, fontWeight: 600 },
      desc: { margin: 0, color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5 },
      card: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 10,
        background: 'var(--dsw-alias-fill-elevated)',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      },
      row: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' },
      label: { flex: '0 0 auto', width: 92, color: 'var(--dsw-alias-label-secondary)' },
      path: {
        flex: '1 1 auto',
        minWidth: 0,
        padding: '7px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-fill-subtle)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        userSelect: 'text',
      },
      btn: (primary) => ({
        flex: '0 0 auto',
        padding: '7px 14px',
        borderRadius: 8,
        fontSize: 13,
        lineHeight: 1.2,
        cursor: 'pointer',
        border: primary ? '1px solid transparent' : '1px solid var(--dsw-alias-border-l2)',
        background: primary ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-fill-subtle)',
        color: primary ? 'var(--dsw-alias-label-primary-foreground, #fff)' : 'var(--dsw-alias-label-primary)',
      }),
      check: { width: 15, height: 15, cursor: 'pointer', accentColor: 'var(--dsw-alias-state-business-primary)' },
      stat: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 },
      linkBtn: {
        flex: '0 0 auto',
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: 11.5,
        cursor: 'pointer',
        textDecoration: 'underline',
      },
      list: { display: 'flex', flexDirection: 'column', gap: 6 },
      item: { display: 'flex', gap: 10, alignItems: 'baseline', minWidth: 0 },
      name: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      time: { flex: '0 0 auto', color: 'var(--dsw-alias-label-tertiary)', fontSize: 11.5, fontVariantNumeric: 'tabular-nums' },
      browse: {
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 8,
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      browseHead: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
      browseHeadPath: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 },
      smallBtn: {
        flex: '0 0 auto',
        padding: '4px 10px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 12,
        cursor: 'pointer',
      },
      browseList: { display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 220, overflowY: 'auto' },
      entry: {
        textAlign: 'left',
        padding: '5px 8px',
        border: 'none',
        borderRadius: 6,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 12.5,
        cursor: 'pointer',
      },
    }

    function archiveFmtTime(ts) {
      if (!ts) return '—'
      const d = new Date(ts)
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    function ArchivePanel({ embedded } = {}) {
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState('')
      const [note, setNote] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [confirmReset, setConfirmReset] = React.useState(false)
      const [browse, setBrowse] = React.useState(null)

      const apply = React.useCallback((next) => {
        setStatus(next)
      }, [])

      const load = React.useCallback(async () => {
        setBusy('load')
        setError(null)
        try {
          apply(await callJson(`${ARCHIVE_API}/status`))
        } catch (err) {
          setError(
            T(
              `读取状态失败：${err.message}。请确认插件已启用（Host 半需要重启一次才生效）。`,
              `Failed to read status: ${err.message}. Make sure the plugin is enabled.`,
            ),
          )
        } finally {
          setBusy('')
        }
      }, [apply])

      // 自动刷新：面板挂着时每 3 秒静默同步一次（失败不打扰用户，也不打断正在进行的操作）
      const sync = React.useCallback(async () => {
        try {
          apply(await callJson(`${ARCHIVE_API}/status`))
        } catch {
          // 静默失败，保留当前显示
        }
      }, [apply])

      React.useEffect(() => {
        void load()
      }, [load])

      React.useEffect(() => {
        const timer = globalThis.setInterval(() => {
          void sync()
        }, 3000)
        // 切回这个标签页时立刻补一次，避免等满 3 秒
        const onVisible = () => {
          if (!globalThis.document || !globalThis.document.hidden) void sync()
        }
        const doc = globalThis.document
        if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', onVisible)
        return () => {
          globalThis.clearInterval(timer)
          if (doc && typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onVisible)
        }
      }, [sync])

      const save = React.useCallback(
        async (patch) => {
          setBusy('save')
          setError(null)
          setNote(null)
          try {
            const next = await callJson(`${ARCHIVE_API}/save`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(patch || {}),
            })
            apply(next)
            setNote(T('已保存', 'Saved'))
          } catch (err) {
            setError(T(`保存失败：${err.message}`, `Save failed: ${err.message}`))
          } finally {
            setBusy('')
          }
        },
        [apply],
      )

      const toggle = React.useCallback(
        (key) => {
          if (!status) return
          void save({ [key]: !status[key] })
        },
        [save, status],
      )

      const openFolder = React.useCallback(async () => {
        setError(null)
        try {
          await callJson(`${ARCHIVE_API}/open`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
        } catch (err) {
          setError(T(`打开文件夹失败：${err.message}`, `Open folder failed: ${err.message}`))
        }
      }, [])

      const resetRecords = React.useCallback(async () => {
        // 两步确认：第一次点变成「确认清空？」，再点才真的清（只清记录，不动已收纳的文件）
        if (!confirmReset) {
          setConfirmReset(true)
          return
        }
        setBusy('reset')
        setError(null)
        setNote(null)
        try {
          apply(
            await callJson(`${ARCHIVE_API}/reset`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: '{}',
            }),
          )
          setNote(T('已清空收纳记录（文件保留）', 'Records cleared (files kept)'))
        } catch (err) {
          setError(T(`清空失败：${err.message}`, `Clear failed: ${err.message}`))
        } finally {
          setBusy('')
          setConfirmReset(false)
        }
      }, [apply, confirmReset])

      const loadListing = React.useCallback(async (path) => {
        setBusy('browse')
        setError(null)
        try {
          const data = await callJson(`${ARCHIVE_API}/list`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(path ? { path } : {}),
          })
          if (!data.ok) throw new Error(data.error || '无法列出目录')
          setBrowse({ listing: data.listing })
        } catch (err) {
          setError(T(`浏览目录失败：${err.message}`, `Browse failed: ${err.message}`))
          setBrowse(null)
        } finally {
          setBusy('')
        }
      }, [])

      const chooseFolder = React.useCallback(async () => {
        setError(null)
        setNote(null)
        setBusy('pick')
        let picked = null
        let cancelled = false
        let reason = ''
        try {
          // 1) 正常路径：Client 服务 uiWorkspace.pickDirectory()
          const picker = resolveArchivePicker()
          if (picker) {
            try {
              const value = await picker()
              if (value === null || value === undefined) cancelled = true
              else picked = value
            } catch (err) {
              reason = String((err && err.message) || err)
            }
          }
          // 2) 兜底：让 Host 自己打开系统选择框
          if (!cancelled && !picked) {
            try {
              const data = await callJson(`${ARCHIVE_API}/pick`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
              })
              if (data.ok) {
                if (data.path) picked = data.path
                else cancelled = true
              } else {
                reason = data.error || reason
              }
            } catch (err) {
              reason = String((err && err.message) || err)
            }
          }
        } finally {
          setBusy('')
        }
        if (picked) {
          await save({ targetDir: picked })
          return
        }
        if (cancelled) return
        // 3) 系统选择框用不了 → 面板内自带目录浏览
        setNote(
          T(
            `系统文件夹选择框打不开${reason ? `（${reason}）` : ''}，正在尝试面板内目录浏览…`,
            `System picker did not open${reason ? ` (${reason})` : ''}; trying the in-panel browser…`,
          ),
        )
        await loadListing((status && status.targetDir) || undefined)
      }, [loadListing, save, status])

      const recent = (status && status.recent) || []
      const panelStyle = embedded ? { ...ARCHIVE_S.wrap, maxWidth: 'none', padding: 0 } : ARCHIVE_S.wrap
      const cardStyle = embedded
        ? { ...ARCHIVE_S.card, border: 'none', background: 'transparent', padding: 0 }
        : ARCHIVE_S.card

      return h(
        'div',
        { style: panelStyle },
        h(
          'div',
          { style: ARCHIVE_S.head },
          h('h2', { style: ARCHIVE_S.title }, T('最终交付的收纳', 'Deliverable storage')),
          h(
            'p',
            { style: ARCHIVE_S.desc },
            T(
              '标记为最终交付（present）的文件将会自动复制一份到这里',
              'Files marked as final deliverables (present) will be copied here automatically.',
            ),
          ),
          h(
            'p',
            { style: ARCHIVE_S.desc },
            T(
              "工作区是个巨大的垃圾场，每天都有不同的AI娘在这里挖呀挖。但是，现在我把所有宝藏都放在那个地方了！If you want it, then you'll have to take it...（无意义鼓点）",
              "The workspace is a huge dump, and different AI girls dig here every day. But now I have put all the treasure in that place! If you want it, then you'll have to take it... (meaningless drumroll)",
            ),
          ),
        ),

        h(
          'div',
          { style: cardStyle },
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
            h(
              'div',
              { style: ARCHIVE_S.row },
              h('span', { style: ARCHIVE_S.label }, T('收纳目录', 'Folder')),
              h(
                'div',
                { style: ARCHIVE_S.path, title: (status && status.targetDir) || '' },
                (status && status.targetDir) || T('未设置', 'Not set'),
              ),
            ),
            // 按钮换到下一行，左侧缩进与上一行地址文字的左边对齐（label 宽 92 + 间距 8）
            h(
              'div',
              { style: { ...ARCHIVE_S.row, paddingLeft: 100 } },
              h(
                'button',
                {
                  style: ARCHIVE_S.btn(true),
                  type: 'button',
                  disabled: busy === 'pick',
                  title: T('在系统对话框里选一个文件夹', 'Pick a folder in the system dialog'),
                  onClick: () => void chooseFolder(),
                },
                busy === 'pick' ? T('选择中…', 'Picking…') : T('选择文件夹…', 'Browse…'),
              ),
              h(
                'button',
                {
                  style: ARCHIVE_S.btn(false),
                  type: 'button',
                  disabled: busy === 'pick',
                  onClick: () => void openFolder(),
                },
                T('打开文件夹', 'Open'),
              ),
            ),
            // 系统选择框不可用时的面板内目录浏览
            browse && browse.listing
              ? h(
                  'div',
                  { style: { ...ARCHIVE_S.browse, marginLeft: 100 } },
                  h(
                    'div',
                    { style: ARCHIVE_S.browseHead },
                    h('span', { style: ARCHIVE_S.browseHeadPath, title: browse.listing.path }, browse.listing.path),
                    h(
                      'button',
                      { style: ARCHIVE_S.smallBtn, type: 'button', onClick: () => setBrowse(null) },
                      T('关闭', 'Close'),
                    ),
                  ),
                  h(
                    'div',
                    { style: ARCHIVE_S.browseList },
                    (browse.listing.crumbs || []).length > 1
                      ? h(
                          'button',
                          {
                            key: 'up',
                            style: ARCHIVE_S.entry,
                            type: 'button',
                            onClick: () =>
                              void loadListing(browse.listing.crumbs[browse.listing.crumbs.length - 2].path),
                          },
                          `↑ ${T('上一级', 'Up')}`,
                        )
                      : null,
                    (browse.listing.entries || [])
                      .filter((entry) => entry && !entry.hidden)
                      .map((entry) =>
                        h(
                          'button',
                          {
                            key: entry.path,
                            style: ARCHIVE_S.entry,
                            type: 'button',
                            title: entry.path,
                            onClick: () => void loadListing(entry.path),
                          },
                          `📁 ${entry.name}`,
                        ),
                      ),
                  ),
                  h(
                    'div',
                    { style: { ...ARCHIVE_S.row, justifyContent: 'flex-end' } },
                    h(
                      'button',
                      {
                        style: ARCHIVE_S.btn(true),
                        type: 'button',
                        disabled: busy === 'browse',
                        onClick: () => {
                          const chosen = browse.listing.path
                          setBrowse(null)
                          void save({ targetDir: chosen })
                        },
                      },
                      T('用这个文件夹', 'Use this folder'),
                    ),
                  ),
                )
              : null,
          ),
          h(
            'div',
            { style: ARCHIVE_S.row },
            h(
              'label',
              { style: { ...ARCHIVE_S.row, gap: 8, cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                style: ARCHIVE_S.check,
                checked: !!(status && status.enabled),
                disabled: !status || busy === 'save',
                onChange: () => toggle('enabled'),
              }),
              h('span', null, T('启用自动收纳', 'Enable auto-storage')),
            ),
            h('span', { style: { width: 18 } }),
            h(
              'label',
              { style: { ...ARCHIVE_S.row, gap: 8, cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                style: ARCHIVE_S.check,
                checked: !!(status && status.byDate),
                disabled: !status || busy === 'save',
                onChange: () => toggle('byDate'),
              }),
              h('span', null, T('按日期分子文件夹', 'Group by date subfolder')),
            ),
            h('span', { style: { width: 18 } }),
            h(
              'label',
              {
                style: { ...ARCHIVE_S.row, gap: 8, cursor: 'pointer' },
                title: T(
                  '开启后，每次交付前我会先问你这次放进哪个文件夹，并在收纳目录下新建它',
                  'When on, you will be asked to name a folder before each delivery',
                ),
              },
              h('input', {
                type: 'checkbox',
                style: ARCHIVE_S.check,
                checked: !!(status && status.askFolderName),
                disabled: !status || busy === 'save',
                onChange: () => toggle('askFolderName'),
              }),
              h('span', null, T('每次收纳前询问文件夹名', 'Ask folder name each time')),
            ),
          ),
          status
            ? h(
                'div',
                { style: { ...ARCHIVE_S.stat, display: 'flex', alignItems: 'center', gap: 10 } },
                h(
                  'span',
                  { style: { flex: '1 1 auto' } },
                  T(
                    `已收纳 ${status.total} 个文件 · 最近一次 ${archiveFmtTime(status.lastAt)}`,
                    `${status.total} files archived · last ${archiveFmtTime(status.lastAt)}`,
                  ),
                ),
                h(
                  'button',
                  {
                    style: ARCHIVE_S.linkBtn,
                    type: 'button',
                    disabled: busy === 'reset',
                    onClick: () => void resetRecords(),
                  },
                  confirmReset ? T('确认清空？', 'Confirm?') : T('清空收纳记录', 'Clear records'),
                ),
              )
            : null,
        ),

        status && status.enabled && (status.askFolderName || status.byDate)
          ? h(
              'div',
              { style: ARCHIVE_S.stat },
              status.askFolderName
                ? T(
                    `本次会新建文件夹：${status.targetDir}\\<你命名的文件夹>\\<文件名>`,
                    `Layout: ${status.targetDir}\\<your folder>\\<file>`,
                  )
                : T(
                    `实际落盘位置：${status.targetDir}\\<日期>\\<文件名>`,
                    `Layout: ${status.targetDir}\\<date>\\<file>`,
                  ),
            )
          : null,

        recent.length
          ? h(
              'div',
              { style: cardStyle },
              h('div', { style: ARCHIVE_S.label }, T('最近收纳', 'Recently stored')),
              h(
                'div',
                { style: ARCHIVE_S.list },
                ...recent.map((item, index) =>
                  h(
                    'div',
                    { key: `${item.target || item.name}-${index}`, style: ARCHIVE_S.item, title: item.target || '' },
                    h('span', { style: ARCHIVE_S.name }, item.name),
                    h('span', { style: ARCHIVE_S.time }, archiveFmtTime(item.at)),
                  ),
                ),
              ),
            )
          : null,

        note ? h('div', { style: { color: 'var(--dsw-alias-state-success-primary)' } }, note) : null,
        error ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' } }, error) : null,
      )
    }

    let boardPanelSnapshot = readBoardPanelCache()

    function Panel() {
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState('')
      const [note, setNote] = React.useState(null)
      const [error, setError] = React.useState(null)
      const activeMode =
        status && (status.mode === 'standard' || status.mode === 'short')
          ? 'standard'
          : status && status.mode === 'archive'
            ? 'archive'
            : 'full'
      const activeCharacter = status && status.character ? status.character : 'ameth'
      const characterName = (id) => {
        const list = (status && status.characters) || []
        const found = list.find((item) => (typeof item === 'string' ? item : item && item.id) === id)
        if (found && typeof found === 'object') return T(found.name || found.id, found.nameEn || found.name || found.id)
        const fallback = {
          ameth: ['爱梅斯', 'Ameth'],
          tia: ['缇娅', 'Tia'],
          kokkoro: ['可可萝', 'Kokkoro'],
          neneka: ['似似花', 'Neneka'],
          houou: ['凤凰', 'Houou'],
          kyaru: ['凯露', 'Kyaru'],
          kyouka: ['镜华', 'Kyouka'],
          saren: ['咲恋', 'Saren'],
          miyako: ['宫子', 'Miyako'],
          pecko: ['佩可莉姆', 'Pecorine'],
          mahiru: ['真步', 'Maho'],
          yui: ['优衣', 'Yui'],
        }
        const pair = fallback[id] || [id, id]
        return T(pair[0], pair[1])
      }
      const characterLabel = (id) => {
        const list = (status && status.characters) || []
        const found = list.find((item) => (typeof item === 'string' ? item : item && item.id) === id)
        const jp =
          found && typeof found === 'object'
            ? found.nameJp || CHARACTER_JP_NAMES[id] || ''
            : CHARACTER_JP_NAMES[id] || ''
        return jp ? characterName(id) + '（' + jp + '）' : characterName(id)
      }
      const [draft, setDraft] = React.useState('')
      const [saved, setSaved] = React.useState('')
      const [nameDraft, setNameDraft] = React.useState('佑树')
      const [randomDraft, setRandomDraft] = React.useState(() => randomDraftOf(null))
      const [turnsDraft, setTurnsDraft] = React.useState(() => randomTurnsOf(null))
      const [themeDraft, setThemeDraft] = React.useState(() => themeDraftOf(null))
      const [themeSaved, setThemeSaved] = React.useState(() => themeDraftOf(null))
      const [page, setPage] = React.useState('character')
      const [boardState, setBoardState] = React.useState(() => readBoardPanelCache() || (boardExternalNow() ? (boardPanelSnapshot || emptyBoardPanelState()) : null))
      const [boardError, setBoardError] = React.useState(null)
      const [boardEnabled, setBoardEnabled] = React.useState(() => boardEnabledNow())
      const [boardExternal, setBoardExternal] = React.useState(() => boardExternalNow())
      const [boardExternalBusy, setBoardExternalBusy] = React.useState(false)
      const [boardIdleChat, setBoardIdleChat] = React.useState(() => boardIdleChatEnabledNow())
      const [boardNameDraft, setBoardNameDraft] = React.useState(() => boardUserNameNow().name)
      const [boardNameOn, setBoardNameOn] = React.useState(() => boardUserNameNow().enabled)
      const [boardNameNote, setBoardNameNote] = React.useState('')
      const [boardUnitQuery, setBoardUnitQuery] = React.useState('')
      const [boardBindCharacter, setBoardBindCharacter] = React.useState(() => boardBindCharacterNow())
      const [randomCharacterOnLoad, setRandomCharacterOnLoad] = React.useState(() => randomCharacterOnLoadNow())
      const [randomThemeOnLoad, setRandomThemeOnLoad] = React.useState(() => randomThemeOnLoadNow())
      const [boardLedgerNote, setBoardLedgerNote] = React.useState('')
      const [boardLedgerRange, setBoardLedgerRange] = React.useState('today')
      const [boardLedgerGroup, setBoardLedgerGroup] = React.useState('session')
      const [boardLedgerDay, setBoardLedgerDay] = React.useState('')
      const [boardLedgerDayData, setBoardLedgerDayData] = React.useState(null)
      const [boardLedgerDayLoading, setBoardLedgerDayLoading] = React.useState(false)
      const boardLedgerDaySeq = React.useRef(0)
      const boardLedgerTimer = React.useRef(0)
      React.useEffect(() => () => {
        if (boardLedgerTimer.current) window.clearTimeout(boardLedgerTimer.current)
        boardLedgerDaySeq.current += 1
      }, [])
      const syncBoard = React.useCallback(() => {
        if (typeof window === 'undefined') return
        const api = window.__amethCompanion
        if (!api || typeof api.getState !== 'function') {
          // 外部窗口里没有 DSH 内的 Companion 实例；保留最后一次快照，
          // 让看板设定面板维持原样，而不是掉回加载占位。
          const cached = boardPanelSnapshot || readBoardPanelCache() || (boardExternalNow() ? emptyBoardPanelState() : null)
          setBoardState(boardExternalNow() ? cached : null)
          return
        }
        try {
          const next = api.getState()
          if (next && Array.isArray(next.units) && next.units.length) {
            boardPanelSnapshot = next
            writeBoardPanelCache(next)
          }
          setBoardState(next)
        } catch (e) {
          const cached = boardPanelSnapshot || readBoardPanelCache() || (boardExternalNow() ? emptyBoardPanelState() : null)
          setBoardState(boardExternalNow() ? cached : null)
        }
      }, [])
      const hydrateBoardExternal = React.useCallback(() => {
        if (typeof window === 'undefined' || boardExternalBusy) return
        boardExternalFetch('/ameth-external/status').then((status) => {
          if (!status) return
          const state = status.state || {}
          const running = !!status.running
          const savedExternal = !!state.external
          if (!running && !savedExternal) {
            setBoardExternal(false)
            persistBoardExternal(false)
            return
          }
          // host 的 external-state.json 是跨 DSH 重启的权威状态；不要只信
          // localStorage，否则换端口/origin 后设置页会以为外部模式没开。
          setBoardExternal(true)
          persistBoardExternal(true)
          // 外部页改档只回写 host 的 keys；顺手同步回 DSH 的 localStorage，
          // 下次从设置页重新开启时不会拿旧尺寸覆盖 host。
          if (running && state.keys) applyBoardExternalKeys(state.keys)
          const panel = status.panel
          if (panel && Array.isArray(panel.units) && panel.units.length) {
            boardPanelSnapshot = panel
            writeBoardPanelCache(panel)
            setBoardState(panel)
            return
          }
          if (!boardPanelSnapshot) {
            setBoardState(boardStateFromExternalState(state) || emptyBoardPanelState())
          }
        }).catch(() => {})
      }, [boardExternalBusy])

      React.useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onExternal = (event) => {
          if (event && event.detail && typeof event.detail.enabled === 'boolean') {
            setBoardExternal(event.detail.enabled)
          } else {
            setBoardExternal(boardExternalNow())
          }
        }
        const onEnabled = (event) => {
          if (event && event.detail && typeof event.detail.enabled === 'boolean') {
            setBoardEnabled(event.detail.enabled)
          } else {
            setBoardEnabled(boardEnabledNow())
          }
        }
        window.addEventListener('pcr-board:external', onExternal)
        window.addEventListener('pcr-board:enabled', onEnabled)
        return () => {
          window.removeEventListener('pcr-board:external', onExternal)
          window.removeEventListener('pcr-board:enabled', onEnabled)
        }
      }, [])
      React.useEffect(() => {
        if (page !== 'board') return undefined
        hydrateBoardExternal()
        pushExternalPalettes()
        syncBoard()
        const onState = (event) => {
          if (event && event.detail) {
            boardPanelSnapshot = event.detail
            writeBoardPanelCache(event.detail)
            setBoardState(event.detail)
          } else syncBoard()
        }
        window.addEventListener('ameth-companion:state', onState)
        const timer = window.setInterval(syncBoard, 1500)
        const hydrateTimer = boardExternal ? window.setInterval(hydrateBoardExternal, 3000) : 0
        const paletteTimer = window.setInterval(pushExternalPalettes, 3000)
        return () => {
          window.removeEventListener('ameth-companion:state', onState)
          window.clearInterval(timer)
          if (hydrateTimer) window.clearInterval(hydrateTimer)
          window.clearInterval(paletteTimer)
        }
      }, [page, syncBoard, hydrateBoardExternal, boardExternal])
      const boardCall = (method, value) => {
        if (typeof window === 'undefined') return
        const api = window.__amethCompanion
        if (!api || typeof api[method] !== 'function') {
          setBoardError(boardExternal
            ? T('外部模式下请在外部小人上调整；这里显示的是上次设置。', 'Adjust this on the external character; this panel shows the last settings.')
            : T('桌宠暂时没有响应。', 'Companion is not responding.'))
          return
        }
        setBoardError(null)
        try {
          api[method](value)
          syncBoard()
        } catch (e) {
          setBoardError((e && e.message) || String(e))
        }
      }
      const toggleBoardRandom = (key) => {
        const current = boardState && boardState.randomMode
        const next = current === key ? '' : key
        // 和绑定可以同时开：随机结果由看板侧的绑定同步写回角色设定。
        boardCall('setRandomMode', next)
      }
      const saveBoardLedger = (key, input) => {
        const raw = input ? String(input.value || '').trim() : ''
        const n = Number(raw)
        if (!raw || !isFinite(n) || n < 0) {
          const cur = boardState && boardState.ledger ? boardState.ledger[key] : 0
          if (input) input.value = String(cur == null ? 0 : cur)
          setBoardLedgerNote(T('请输入不小于 0 的数字', 'Enter a number >= 0'))
          return
        }
        if (typeof window === 'undefined') return
        const api = window.__amethCompanion
        if (!api || typeof api.saveLedger !== 'function') {
          setBoardLedgerNote(T('桌宠暂时没有响应。', 'Companion is not responding.'))
          return
        }
        setBoardLedgerNote(T('保存中…', 'Saving…'))
        let pending
        try {
          pending = api.saveLedger({ [key]: n })
        } catch (e) {
          setBoardLedgerNote((e && e.message) || T('保存失败', 'Save failed'))
          return
        }
        Promise.resolve(pending)
          .then((next) => {
            if (input && input.isConnected) {
              const v = next && next[key] != null ? next[key] : n
              input.value = String(v)
            }
            setBoardLedgerNote(T('已保存', 'Saved'))
            if (boardLedgerTimer.current) window.clearTimeout(boardLedgerTimer.current)
            boardLedgerTimer.current = window.setTimeout(() => setBoardLedgerNote(''), 1600)
            syncBoard()
          })
          .catch((e) => setBoardLedgerNote((e && e.message) || T('保存失败', 'Save failed')))
      }
      const commitBoardUserName = (enabled) => {
        const next = persistBoardUserName(enabled, boardNameDraft)
        setBoardNameDraft(next.name)
        setBoardNameOn(next.enabled)
        setBoardNameNote(
          next.enabled
            ? T('已载入：' + next.name, 'Loaded: ' + next.name)
            : T('已关闭看板称呼', 'Board name off'),
        )
      }
      const boardRandomRow = (key, zh, en) =>
        h(
          'label',
          {
            style: {
              ...S.row,
              cursor: boardEnabled ? 'pointer' : 'not-allowed',
              opacity: boardEnabled ? 1 : 0.55,
            },
          },
          h('input', {
            type: 'checkbox',
            style: S.check,
            checked: !!boardState && boardState.randomMode === key,
            disabled: !boardEnabled,
            onChange: () => toggleBoardRandom(key),
          }),
          h('span', { style: S.label }, T(zh, en)),
        )
      const boardNumberField = (key, zh, en, unitZh, unitEn) => {
        const value = boardState && boardState.ledger && boardState.ledger[key] != null ? boardState.ledger[key] : 0
        return h(
          'label',
          {
            key,
            'data-ameth-board-number': key,
            style: { display: 'flex', flexDirection: 'column', gap: 4, flex: '0 0 auto', minWidth: 0 },
          },
          h('span', { style: { ...S.stat, whiteSpace: 'nowrap' } }, T(zh, en)),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 4 } },
            h('span', { 'data-ameth-board-number-prefix': key, style: unitZh ? { ...S.stat, display: 'none' } : S.stat }, '¥'),
            h('input', {
              key: key + '-' + value,
              type: 'text',
              inputMode: 'decimal',
              defaultValue: String(value),
              style: { ...S.select, flex: '0 0 auto', width: 72, textAlign: 'right', padding: '0 6px' },
              onBlur: (e) => saveBoardLedger(key, e.currentTarget),
              onKeyDown: (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.currentTarget.blur()
                }
              },
            }),
            unitZh ? h('span', { 'data-ameth-board-number-unit': key, style: S.stat }, T(unitZh, unitEn || unitZh)) : null,
          ),
        )
      }
      const boardMoney = (v) => (Number(v) || 0).toFixed(2)
      const boardTokens = (v) => ((Number(v) || 0) / 1000000).toFixed(3) + 'M'
      const boardCreditsText = (n) => {
        const v = Math.round((Number(n) || 0) * 100) / 100
        const s = v.toFixed(2).replace(/\.?0+$/, '')
        return s === '-0' ? '0' : s
      }
      const boardLedgerTotal = (id) => {
        const u = boardState && boardState.usage
        if (!u) return 0
        const pack = id === 'week' ? u.week : id === 'month' ? u.month : u.today
        return Number(pack && pack.amount) || 0
      }
      const boardLedgerRangeTab = (id, zh, en) => {
        const active = boardLedgerRange === id
        return h(
          'button',
          {
            key: id,
            type: 'button',
            role: 'tab',
            'aria-selected': active,
            'data-ameth-board-ledger-range': id,
            onClick: () => setBoardLedgerRange(id),
            style: {
              width: '100%',
              minWidth: 0,
              padding: '6px 12px',
              borderRadius: 8,
              border: '1px solid ' + (active ? 'transparent' : 'var(--dsw-alias-border-l2)'),
              background: active
                ? 'var(--dsw-alias-state-business-primary)'
                : 'var(--dsw-alias-fill-elevated)',
              color: active
                ? 'var(--dsw-alias-label-primary-foreground, #fff)'
                : 'var(--dsw-alias-label-secondary)',
              fontFamily: 'inherit',
              fontSize: 12,
              cursor: 'pointer',
              fontVariantNumeric: 'tabular-nums',
            },
          },
          T(zh, en) + ' ¥' + boardMoney(boardLedgerTotal(id)),
        )
      }
      const boardLedgerGroupTab = (id, zh, en) => {
        const active = boardLedgerGroup === id
        return h(
          'button',
          {
            key: 'board-ledger-group-' + id,
            type: 'button',
            role: 'tab',
            'aria-selected': active,
            'data-ameth-board-ledger-group': id,
            onClick: () => setBoardLedgerGroup(id),
            style: {
              flex: '0 0 auto',
              padding: '4px 10px',
              borderRadius: 7,
              border: '1px solid ' + (active ? 'transparent' : 'var(--dsw-alias-border-l2)'),
              background: active ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-fill-elevated)',
              color: active ? 'var(--dsw-alias-label-primary-foreground, #fff)' : 'var(--dsw-alias-label-secondary)',
              fontFamily: 'inherit',
              fontSize: 11,
              cursor: 'pointer',
            },
          },
          T(zh, en),
        )
      }
      const boardLedgerSessionRow = (row, index) => {
        const sid = row && row.sessionId ? String(row.sessionId) : 'board-session-' + index
        const onlyTokens = !(Number(row && row.amount) > 0)
        return h(
          'div',
          {
            key: sid,
            'data-ameth-board-ledger-session': sid,
            style: {
              flex: '0 0 44px',
              height: 44,
              boxSizing: 'border-box',
              padding: '5px 0',
              borderTop: '1px solid var(--dsw-alias-border-l1)',
              overflow: 'hidden',
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, lineHeight: '18px' } },
            h(
              'span',
              {
                style: {
                  flex: '1 1 auto',
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                },
              },
              (row && row.title) || sid,
            ),
            h(
              'span',
              {
                style: {
                  flex: '0 0 auto',
                  fontSize: 12,
                  opacity: onlyTokens ? 0.55 : 1,
                  fontVariantNumeric: 'tabular-nums',
                },
              },
              onlyTokens ? T('仅 token', 'Tokens only') : '¥' + boardMoney(row.amount),
            ),
          ),
          h(
            'div',
            {
              style: {
                marginTop: 1,
                textAlign: 'right',
                fontSize: 11,
                lineHeight: '14px',
                color: 'var(--dsw-alias-label-tertiary)',
                fontVariantNumeric: 'tabular-nums',
              },
            },
            boardTokens(row && row.tokens),
          ),
        )
      }
      const boardLedgerModelRow = (row, index) => {
        const model = row && (row.model || row.key) ? String(row.model || row.key) : 'board-model-' + index
        const onlyTokens = !(Number(row && row.amount) > 0)
        return h(
          'div',
          {
            key: model,
            'data-ameth-board-ledger-model': model,
            style: {
              flex: '0 0 44px',
              height: 44,
              boxSizing: 'border-box',
              padding: '5px 0',
              borderTop: '1px solid var(--dsw-alias-border-l1)',
              overflow: 'hidden',
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, lineHeight: '18px' } },
            h(
              'span',
              {
                title: model,
                style: {
                  flex: '1 1 auto',
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                },
              },
              model,
            ),
            h(
              'span',
              {
                style: {
                  flex: '0 0 auto',
                  fontSize: 12,
                  opacity: onlyTokens ? 0.55 : 1,
                  fontVariantNumeric: 'tabular-nums',
                },
              },
              onlyTokens ? T('仅 token', 'Tokens only') : '¥' + boardMoney(row.amount),
            ),
          ),
          h(
            'div',
            {
              style: {
                marginTop: 1,
                textAlign: 'right',
                fontSize: 11,
                lineHeight: '14px',
                color: 'var(--dsw-alias-label-tertiary)',
                fontVariantNumeric: 'tabular-nums',
              },
            },
            boardTokens(row && row.tokens),
          ),
        )
      }
      const closeBoardLedgerDay = () => {
        boardLedgerDaySeq.current += 1
        setBoardLedgerDay('')
        setBoardLedgerDayData(null)
        setBoardLedgerDayLoading(false)
      }
      const openBoardLedgerDay = (date) => {
        const next = String(date || '')
        if (!next) return
        if (next === boardLedgerDay) {
          closeBoardLedgerDay()
          return
        }
        const seq = boardLedgerDaySeq.current + 1
        boardLedgerDaySeq.current = seq
        setBoardLedgerDay(next)
        setBoardLedgerDayData(null)
        setBoardLedgerDayLoading(true)
        amethLedgerFetch('/ameth-usage?date=' + encodeURIComponent(next))
          .then((body) => {
            if (boardLedgerDaySeq.current !== seq) return
            setBoardLedgerDayData(body && body.ok ? body : { ok: false, date: next, sessions: [], models: [] })
          })
          .catch(() => {
            if (boardLedgerDaySeq.current !== seq) return
            setBoardLedgerDayData({ ok: false, date: next, sessions: [], models: [] })
          })
          .then(() => {
            if (boardLedgerDaySeq.current === seq) setBoardLedgerDayLoading(false)
          })
      }
      const boardLedgerDayDetail = () => {
        const date = boardLedgerDay
        if (!date) return null
        const data = boardLedgerDayData && boardLedgerDayData.date === date ? boardLedgerDayData : null
        const ready = !!(data && data.ok)
        const wbDays = (boardState && boardState.workbuddy && boardState.workbuddy.days) || {}
        const credits = Number(wbDays[date]) || 0
        const sessions = ready && Array.isArray(data.sessions) ? data.sessions : []
        const models = ready && Array.isArray(data.models) ? data.models : []
        const column = (title, rows, rowOf) =>
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 180px', minWidth: 0 } },
            h('div', { style: { fontSize: 11, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, title),
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  maxHeight: 5 * 44,
                  overflowY: 'auto',
                  scrollbarGutter: 'stable',
                  scrollbarWidth: 'thin',
                  scrollbarColor: 'var(--dsw-alias-border-l2) transparent',
                },
              },
              rows.length
                ? rows.map(rowOf)
                : h('div', { style: { padding: '5px 0 2px', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } }, T('没有记录', 'No records')),
            ),
          )
        return h(
          'div',
          {
            'data-ameth-board-ledger-day-detail': date,
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              padding: '8px 10px',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: 8,
              background: 'var(--dsw-alias-fill-subtle)',
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
            h('span', { style: { flex: '0 0 auto', fontSize: 12, fontWeight: 600 } }, date.slice(5) + T(' 用量', ' usage')),
            ready
              ? h(
                  'span',
                  {
                    style: {
                      flex: '1 1 auto',
                      minWidth: 0,
                      fontSize: 11,
                      color: 'var(--dsw-alias-label-tertiary)',
                      fontVariantNumeric: 'tabular-nums',
                    },
                  },
                  (Number(data.amount) > 0 ? '¥' + boardMoney(data.amount) : T('仅 token', 'Tokens only')) + ' · ' + boardTokens(data.tokens),
                )
              : h('span', { style: { flex: '1 1 auto' } }),
            h(
              'button',
              {
                type: 'button',
                'data-ameth-board-ledger-day-close': '1',
                onClick: closeBoardLedgerDay,
                style: {
                  flex: '0 0 auto',
                  padding: '2px 8px',
                  borderRadius: 6,
                  border: '1px solid var(--dsw-alias-border-l1)',
                  background: 'transparent',
                  color: 'var(--dsw-alias-label-secondary)',
                  fontSize: 11,
                  cursor: 'pointer',
                },
              },
              T('收起', 'Close'),
            ),
          ),
          !ready
            ? h(
                'div',
                { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } },
                boardLedgerDayLoading ? T('读取中…', 'Loading…') : T('读不到这天的明细', 'Could not load this day'),
              )
            : h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: 12 } },
                column(T('按会话', 'By session'), sessions, boardLedgerSessionRow),
                column(T('按模型', 'By model'), models, boardLedgerModelRow),
              ),
          credits > 0
            ? h(
                'div',
                { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } },
                'WorkBuddy ' + boardCreditsText(credits) + T(' 积分', ' credits'),
              )
            : null,
        )
      }
      const boardLedgerDayRow = (row) => {
        const date = row && row.date ? String(row.date) : ''
        const onlyTokens = !(Number(row && row.amount) > 0)
        const wbDays = (boardState && boardState.workbuddy && boardState.workbuddy.days) || {}
        const credits = Number(wbDays[date]) || 0
        const hasCredits = credits > 0
        const active = boardLedgerDay === date
        const amountText = hasCredits
          ? '¥' + boardMoney(row.amount) + ' / ' + boardCreditsText(credits) + T(' 积分', ' credits')
          : onlyTokens
            ? T('仅 token', 'Tokens only')
            : '¥' + boardMoney(row.amount)
        const open = () => openBoardLedgerDay(date)
        return h(
          'div',
          {
            key: date,
            role: 'button',
            tabIndex: 0,
            'aria-expanded': active,
            'data-ameth-board-ledger-day': date,
            'data-ameth-board-ledger-day-active': active ? '1' : '0',
            title: T('查看这天按会话和按模型', 'View this day by session and model'),
            onClick: open,
            onKeyDown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                open()
              }
            },
            style: {
              display: 'grid',
              gridTemplateColumns: '64px minmax(0, 1fr) minmax(0, 1fr)',
              alignItems: 'center',
              gap: 8,
              flex: '0 0 26px',
              height: 26,
              boxSizing: 'border-box',
              borderTop: '1px solid var(--dsw-alias-border-l1)',
              fontSize: 12,
              fontVariantNumeric: 'tabular-nums',
              cursor: 'pointer',
              background: active ? 'var(--dsw-alias-fill-elevated)' : 'transparent',
              borderRadius: 4,
              outlineOffset: -1,
            },
          },
          h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, date.slice(5)),
          h(
            'span',
            { style: { textAlign: 'right', opacity: hasCredits || !onlyTokens ? 1 : 0.55 } },
            amountText,
          ),
          h(
            'span',
            { style: { textAlign: 'right', color: 'var(--dsw-alias-label-tertiary)' } },
            boardTokens(row.tokens),
          ),
        )
      }
      const boardDailyRows = (u) => {
        const allRows = u && Array.isArray(u.daily) ? u.daily : (u && Array.isArray(u.days) ? u.days : [])
        const wbDays = (boardState && boardState.workbuddy && boardState.workbuddy.days) || {}
        let last = -1
        for (let i = 0; i < allRows.length; i++) {
          const row = allRows[i] || {}
          if (Number(row.amount) > 0 || Number(row.tokens) > 0 || Number(wbDays[row.date]) > 0) last = i
        }
        return last < 0 ? [] : allRows.slice(0, last + 1)
      }
      const boardLedgerDaily = () => {
        const u = boardState && boardState.usage
        const rows = boardDailyRows(u)
        if (!rows.length) return null
        return h(
          'div',
          {
            'data-ameth-board-ledger-daily': '1',
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              paddingTop: 8,
              borderTop: '1px solid var(--dsw-alias-border-l1)',
            },
          },
          h(
            'div',
            {
              style: {
                ...S.stat,
                fontWeight: 600,
                color: 'var(--dsw-alias-label-secondary)',
              },
            },
            T('近30天每日', 'Last 30 days'),
          ),
          boardLedgerDayDetail(),
          h(
            'div',
            {
              style: {
                display: 'grid',
                gridTemplateColumns: '64px minmax(0, 1fr) minmax(0, 1fr)',
                gap: 8,
                fontSize: 11,
                color: 'var(--dsw-alias-label-tertiary)',
              },
            },
            h('span', null, T('日期', 'Date')),
            h('span', { style: { textAlign: 'right' } }, T('金额', 'Amount')),
            h('span', { style: { textAlign: 'right' } }, T('Token', 'Token')),
          ),
          h(
            'div',
            {
              role: 'group',
              'aria-label': T('近30天每日用量', 'Daily usage for 30 days'),
              'data-ameth-board-ledger-days': '1',
              tabIndex: 0,
              style: {
                display: 'flex',
                flexDirection: 'column',
                maxHeight: 7 * 26,
                overflowY: 'auto',
                scrollbarGutter: 'stable',
                scrollbarWidth: 'thin',
                scrollbarColor: 'var(--dsw-alias-border-l2) transparent',
              },
            },
            rows.map(boardLedgerDayRow),
          ),
        )
      }
      const boardLedgerStats = () => {
        const u = boardState && boardState.usage
        if (!u || !u.ok) {
          return h(
            'div',
            { style: S.themeNote },
            T('记账还没取到', 'Ledger is not available yet'),
          )
        }
        const group = boardLedgerGroup
        const rows = group === 'model'
          ? (u.models && u.models[boardLedgerRange]) || []
          : (u.sessions && u.sessions[boardLedgerRange]) || []
        const total = boardLedgerTotal(boardLedgerRange)
        const wb = boardState && boardState.workbuddy
        const wbRangeUsed = wb
          ? boardLedgerRange === 'week'
            ? wb.week
            : boardLedgerRange === 'month'
              ? wb.month
              : wb.used
          : 0
        const wbText = (n) => {
          const v = Math.round((Number(n) || 0) * 100) / 100
          const s = v.toFixed(2).replace(/\.?0+$/, '')
          return s === '-0' ? '0' : s
        }
        const emptyText = group === 'model'
          ? !u.hasModels
            ? T('模型统计要重启宿主，从新对话开始累计', 'Restart the host to track models')
            : total > 0
              ? T('旧记录没有模型明细，新的对话才会分组', 'Old records have no model details; new chats are grouped')
              : T('这段时间还没有模型', 'No models in this period')
          : !u.hasSessions
            ? T('会话统计要重启宿主，从新对话开始累计', 'Restart the host to track sessions')
            : total > 0
              ? T('旧记录没有会话号，新的对话才会分组', 'Old records have no session ids; new chats are grouped')
              : T('这段时间还没有会话', 'No sessions in this period')
        const wbStats = group === 'model' && wb
        ? h(
            'div',
            {
              'data-ameth-board-wb-usage': '1',
              title: T(
                '按账号余额下降累计，只记录看板运行期间的变化',
                'Accumulated from account balance drops; only while the board is running',
              ),
              style: {
                flex: '0 0 auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                padding: '2px 0 4px',
              },
            },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'baseline', gap: 8 } },
              h(
                'span',
                {
                  style: {
                    flex: '1 1 auto',
                    minWidth: 0,
                    fontSize: 12,
                    color: 'var(--dsw-alias-label-tertiary)',
                  },
                },
                T('WorkBuddy 使用量', 'WorkBuddy usage'),
              ),
              h(
                'span',
                {
                  style: {
                    flex: '0 0 auto',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--dsw-alias-state-business-primary)',
                    fontVariantNumeric: 'tabular-nums',
                  },
                },
                wbText(wbRangeUsed),
              ),
            ),
            h(
              'div',
              {
                style: {
                  marginTop: 2,
                  textAlign: 'right',
                  fontSize: 11,
                  color: 'var(--dsw-alias-label-tertiary)',
                },
              },
              T('余额 ', 'Balance ') +
                wbText(wb.total) +
                T(' 积分 · ', ' credits · ') +
                (Number(wb.accounts) || 0) +
                T(' 个账号', ' accounts'),
            ),
          )
          : null
        return h(
          'div',
          {
            'data-ameth-board-ledger': '1',
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              paddingTop: 10,
              borderTop: '1px solid var(--dsw-alias-border-l1)',
            },
          },
          h(
            'div',
            {
              'data-ameth-board-ledger-top': '1',
              style: {
                display: 'flex',
                alignItems: 'flex-start',
                gap: 14,
                flexWrap: 'wrap',
              },
            },
            h(
              'div',
              {
                role: 'tablist',
                'aria-label': T('记账统计范围', 'Ledger range'),
                'data-ameth-board-ledger-ranges': '1',
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  width: 144,
                  flex: '0 0 auto',
                },
              },
              boardLedgerRangeTab('today', '今日', 'Today'),
              boardLedgerRangeTab('week', '近7天', '7 days'),
              boardLedgerRangeTab('month', '近30天', '30 days'),
            ),
            h(
              'div',
              {
                'data-ameth-board-ledger-main': '1',
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  flex: '1 1 320px',
                  minWidth: 0,
                },
              },
              h(
                'div',
                {
                  role: 'tablist',
                  'aria-label': T('记账分组方式', 'Ledger grouping'),
                  'data-ameth-board-ledger-groups': '1',
                  style: { display: 'flex', gap: 6, alignItems: 'center' },
                },
                boardLedgerGroupTab('session', '按会话', 'By session'),
                boardLedgerGroupTab('model', '按模型', 'By model'),
              ),
              rows.length || wbStats
                ? h(
                    'div',
                    {
                      'data-ameth-board-ledger-sessions': '1',
                      'data-ameth-board-ledger-models': '1',
                      'data-ameth-board-ledger-group': group,
                      tabIndex: 0,
                      'aria-label': group === 'model' ? T('各模型用量', 'Usage by model') : T('各会话用量', 'Usage by session'),
                      style: {
                        display: 'flex',
                        flexDirection: 'column',
                        maxHeight: 5 * 44,
                        overflowY: 'auto',
                        scrollbarGutter: 'stable',
                        scrollbarWidth: 'thin',
                        scrollbarColor: 'var(--dsw-alias-border-l2) transparent',
                      },
                    },
                    wbStats,
                    rows.length
                      ? rows.map(group === 'model' ? boardLedgerModelRow : boardLedgerSessionRow)
                      : h(
                          'div',
                          {
                            style: {
                              padding: '5px 0 2px',
                              fontSize: 12,
                              color: 'var(--dsw-alias-label-tertiary)',
                            },
                          },
                          emptyText,
                        ),
                  )
                : h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } }, emptyText),
            ),
          ),
          boardLedgerDaily(),
        )
      }
      const toggleBoardExternal = (next) => {
        const on = !!next
        if (boardExternalBusy) return
        if (on && !boardEnabled) {
          setBoardError(T('请先开启看板角色。', 'Enable the board character first.'))
          return
        }
        if (on && typeof window !== 'undefined' && window.__amethCompanion && typeof window.__amethCompanion.getState === 'function') {
          try {
            const live = window.__amethCompanion.getState()
            if (live && Array.isArray(live.units) && live.units.length) {
              boardPanelSnapshot = live
              writeBoardPanelCache(live)
              setBoardState(live)
            }
          } catch (err) {}
        }
        if (on && boardState && Array.isArray(boardState.units) && boardState.units.length) {
          boardPanelSnapshot = boardState
          writeBoardPanelCache(boardState)
        }
        setBoardExternalBusy(true)
        setBoardError(null)
        const request = on
          ? boardExternalFetch('/ameth-external/enable', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                scale: boardExternalScale(boardState && boardState.scale),
                keys: boardExternalKeys(),
                panel: boardPanelSnapshot,
                palettes: boardPalettesForExternal(),
              }),
            }, 20000)
          : boardExternalFetch('/ameth-external/state')
              .catch(() => null)
              .then((state) =>
                boardExternalFetch('/ameth-external/disable', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: '{}',
                }, 20000).then(() => state),
              )
        request
          .then((data) => {
            if (on) {
              if (data && data.ok === false) throw new Error(data.message || data.error || 'enable-failed')
              persistBoardExternal(true)
              setBoardExternal(true)
              return
            }
            if (data && data.keys) applyBoardExternalKeys(data.keys)
            persistBoardExternal(false)
            setBoardExternal(false)
          })
          .catch((err) => {
            const raw = (err && err.message) || String(err)
            // 旧版 1.5 秒超时会在 helper 还没 ready 时先 abort；现在已给启动请求
            // 单独放宽到 20 秒，这里只兜住仍超时的情况，不再把英文 abort 原文甩给用户。
            const detail = /abort/i.test(raw)
              ? T('请求超时，请重试。', 'Request timed out; please retry.')
              : raw
            setBoardError(
              T(
                on ? '外部模式启动失败：' : '关闭外部模式失败：',
                on ? 'Could not start external mode: ' : 'Could not close external mode: ',
              ) + detail,
            )
          })
          .finally(() => setBoardExternalBusy(false))
      }
      const toggleBoard = (next) => {
        const on = !!next
        if (!on && boardExternal) toggleBoardExternal(false)
        persistBoardEnabled(on)
        setBoardEnabled(on)
        setBoardError(null)
        if (!on) {
          // 看板关掉后记账卡片还要用这份状态；不清空，等记账桥接管后再刷新。
          return
        }
        window.setTimeout(syncBoard, 80)
      }
      const toggleBoardIdleChat = (next) => {
        const on = !!next
        persistBoardIdleChat(on)
        setBoardIdleChat(on)
      }
      const toggleBoardBindCharacter = (next) => {
        // 和「每次加载随机」可以同时开：看板随机出的角色会经绑定写回全局。
        const on = !!next
        persistBoardBindCharacter(on)
        setBoardBindCharacter(on)
      }
      const toggleRandomCharacterOnLoad = (next) => {
        if (boardBindCharacter) return
        const on = !!next
        persistRandomCharacterOnLoad(on)
        setRandomCharacterOnLoad(on)
      }
      const toggleRandomThemeOnLoad = (next) => {
        const on = !!next
        persistRandomThemeOnLoad(on)
        setRandomThemeOnLoad(on)
      }
      const boardUnits =
        page === 'board' && boardState && Array.isArray(boardState.units)
          ? boardState.units.slice().sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh'))
          : []
      const boardUnitSearch = boardUnitQuery.trim().toLowerCase()
      const boardUnitBase = boardUnitSearch
        ? boardUnits.filter((u) => {
            const label = String(u.name || u.id).toLowerCase()
            return label.includes(boardUnitSearch) || String(u.id).toLowerCase().includes(boardUnitSearch)
          })
        : boardUnits
      const boardUnitCurrent = boardState
        ? boardUnits.find((u) => u.id === boardState.unitId) || null
        : null
      const boardUnitOptions =
        boardUnitCurrent && !boardUnitBase.some((u) => u.id === boardUnitCurrent.id)
          ? [boardUnitCurrent, ...boardUnitBase]
          : boardUnitBase
      const [characterQuery, setCharacterQuery] = React.useState('')
      const [paletteQuery, setPaletteQuery] = React.useState('')
      const [, setCastVersion] = React.useState(0)
      const [quickActionsOn, setQuickActionsOn] = React.useState(() => quickActionsEnabled())
      const [ctrlF5On, setCtrlF5On] = React.useState(() => ctrlF5RefreshEnabled())

      const load = React.useCallback(async () => {
        setBusy('load')
        setError(null)
        try {
          await ensureRandomOnLoad()
          await Theme.ensureCast()
          setCastVersion((value) => value + 1)
          const next = await callJson(API + '/status')
          setStatus(next)
          const mode =
            next.mode === 'short' || next.mode === 'standard' ? 'standard' : next.mode === 'archive' ? 'archive' : 'full'
          const text =
            mode === 'standard'
              ? next.standardPersona || ''
              : mode === 'archive'
                ? next.archivePersona || ''
                : next.persona || ''
          setDraft(text)
          setSaved(text)
          setNameDraft(next.userName || '佑树')
          setRandomDraft(randomDraftOf(next, randomCharacterIdsOf(next)))
          setTurnsDraft(randomTurnsOf(next))
          const theme = themeDraftOf(next)
          setThemeDraft(theme)
          setThemeSaved(theme)
          Theme.apply(next.theme, next.character)
        } catch (err) {
          setError(T('读取状态失败：' + err.message, 'Failed to read status: ' + err.message))
        } finally {
          setBusy('')
        }
      }, [])

      React.useEffect(() => {
        void load()
      }, [load])

      // 看板侧的绑定开关与角色切换都会走 window 事件；设置页保持同一份状态。
      React.useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onBind = (event) => {
          const enabled = event && event.detail ? !!event.detail.enabled : boardBindCharacterNow()
          setBoardBindCharacter(enabled)
          if (enabled) setCharacterQuery('')
        }
        const onCharacterChanged = () => {
          void load()
        }
        window.addEventListener('pcr-board:bind-character', onBind)
        window.addEventListener('pcr-character:character-changed', onCharacterChanged)
        return () => {
          window.removeEventListener('pcr-board:bind-character', onBind)
          window.removeEventListener('pcr-character:character-changed', onCharacterChanged)
        }
      }, [load])

      const doRefresh = React.useCallback(() => {
        reloadPage(ctrlF5On)
      }, [ctrlF5On])

      const textOf = React.useCallback((next, mode) => {
        if (mode === 'short' || mode === 'standard') return next.standardPersona || ''
        if (mode === 'archive') return next.archivePersona || ''
        return next.persona || ''
      }, [])

      const save = React.useCallback(
        async (patch, opts) => {
          setBusy('save')
          setError(null)
          setNote(null)
          const rawSource = (patch && patch.mode) || (status && status.mode) || 'full'
          const source = rawSource === 'short' ? 'standard' : rawSource
          try {
            const next = await callJson(API + '/save', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(patch || {}),
            })
            setStatus(next)
            Theme.setCharacter(next.character)
            setNameDraft(next.userName || '佑树')
            setRandomDraft(randomDraftOf(next, randomCharacterIdsOf(next)))
            setTurnsDraft(randomTurnsOf(next))
            if (patch && patch.theme) {
              const theme = themeDraftOf(next)
              setThemeDraft(theme)
              setThemeSaved(theme)
              Theme.apply(next.theme, next.character)
            }
            const textTouched =
              patch &&
              (patch.persona !== undefined ||
                patch.standardPersona !== undefined ||
                patch.archivePersona !== undefined ||
                patch.reset === true ||
                patch.resetStandard === true ||
                patch.resetArchive === true)
            if (!patch || textTouched || (patch && patch.mode) || (patch && patch.character)) {
              const text = textOf(next, source)
              setDraft(text)
              setSaved(text)
            }
            if (textTouched) {
              setNote(T('设定已保存：下一句话起生效。', 'Saved: takes effect from the next turn.'))
            } else if (patch && patch.character) {
              setNote(
                T(
                  '已切到「' + characterName(next.character) + '」：下一句话起用这个角色的人格设定。',
                  'Switched to "' + characterName(next.character) + '": this persona applies from the next turn.',
                ),
              )
            } else if (patch && patch.mode) {
              setNote(
                patch.mode === 'standard' || patch.mode === 'short'
                  ? T('已切到标准，下一句话起生效。', 'Switched to Standard; takes effect from the next turn.')
                  : patch.mode === 'archive'
                    ? T('已切到完全体，下一句话起生效。', 'Switched to Complete; takes effect from the next turn.')
                    : T('已切到高阶，下一句话起生效。', 'Switched to Advanced; takes effect from the next turn.'),
              )
            } else if (patch && patch.theme) {
              setNote(
                next.theme && next.theme.enabled
                  ? T('主题已保存，立即生效。', 'Theme saved and applied now.')
                  : T('主题已关闭：恢复默认外观。', 'Theme off: default appearance restored.'),
              )
            } else if (patch && typeof patch.asYuuki === 'boolean') {
              setNote(
                patch.asYuuki
                  ? T('已开启：下一句话起，跟你说话的人就是佑树。', 'On: from the next turn, I talk to you as Yuuki.')
                  : T('已关闭：下一句话起，不再把你当成佑树。', 'Off: from the next turn you are back to plain "you".'),
              )
            } else if (patch && typeof patch.userName === 'string') {
              const called = next.userName || '佑树'
              setNote(
                next.asYuuki
                  ? T('已保存：下一句话起我就叫你「' + called + '」。', 'Saved: from the next turn I call you "' + called + '".')
                  : T('名字存下了；但「把对话对象当作主人公佑树」关着，暂时用不上。', 'Name saved; it stays unused while "Treat the user as Yuuki" is off.'),
              )
            } else if (patch && patch.randomSwitch) {
              const rs = next.randomSwitch || {}
              setNote(
                rs.enabled
                  ? T('偶遇设置已保存：命中后会停留随机轮数，下一句话起生效。', 'Chance encounter settings saved: a hit now stays for a random number of turns, starting next turn.')
                  : T('偶遇已关闭：下一句话起保持当前角色。', 'Chance encounter off: the current character stays from the next turn.'),
              )
            } else {
              setNote(
                next.enabled
                  ? T('已启用：下一句话起就用这个口吻。', 'Enabled: character voice from the next turn on.')
                  : T('已关闭：下一句话起恢复默认口吻。', 'Disabled: default voice from the next turn on.'),
              )
            }
          } catch (err) {
            setError(T('保存失败：' + err.message, 'Save failed: ' + err.message))
          } finally {
            setBusy('')
          }
        },
        [status, textOf],
      )

      const switchCharacter = React.useCallback(
        (character) => {
          if (boardBindCharacter) return
          if (!status || status.character === character) return
          void save({ character })
        },
        [boardBindCharacter, save, status],
      )

      const reset = React.useCallback(() => {
        const which =
          activeMode === 'standard'
            ? T('标准', 'standard')
            : activeMode === 'archive'
              ? T('完全体', 'complete')
              : T('高阶', 'full')
        const who = characterName(activeCharacter)
        const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm(T('把' + who + '的' + which + '恢复成内置默认？当前的修改会被覆盖。', 'Restore ' + who + '\u2019s built-in ' + which + ' persona? Your edits will be lost.'))
          : true
        if (!ok) return
        if (activeMode === 'standard') void save({ resetStandard: true })
        else if (activeMode === 'archive') void save({ resetArchive: true })
        else void save({ reset: true })
      }, [activeCharacter, activeMode, save, status])

      const persistTheme = React.useCallback(async (draft) => {
        try {
          const next = await callJson(API + '/save', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ theme: draft }),
          })
          setStatus(next)
          setThemeSaved(themeDraftOf(next))
          Theme.apply(next.theme, next.character)
        } catch (err) {
          setError(T('主题自动保存失败：' + err.message, 'Theme auto-save failed: ' + err.message))
        }
      }, [])

      React.useEffect(() => {
        if (!status) return
        if (JSON.stringify(themeDraft) === JSON.stringify(themeSaved)) return
        const timer = setTimeout(() => { void persistTheme(themeDraft) }, 500)
        return () => clearTimeout(timer)
      }, [themeDraft, themeSaved, persistTheme, status])

      const updateTheme = React.useCallback(
        (patch) => {
          const merged = { ...themeDraft, ...patch }
          const next = normalizeThemeClient(merged)
          setThemeDraft(next)
          setNote(null)
          Theme.apply(next, activeCharacter)
        },
        [themeDraft, activeCharacter],
      )

      const enabled = !!(status && status.enabled)
      const asYuuki = !!(status && status.asYuuki)
      const commitName = React.useCallback(() => {
        const value = nameDraft.trim()
        const current = (status && status.userName) || '佑树'
        if (!value) {
          setNameDraft(current)
          return
        }
        if (value === current) return
        void save({ userName: value })
      }, [nameDraft, save, status])
      const randomEnabled = !!(status && status.randomSwitch && status.randomSwitch.enabled)
      const randomTargetIds = (() => {
        const ids = randomCharacterIdsOf(status)
        const list = ids.length ? ids : RANDOM_CHARACTER_IDS
        return list.slice().sort((a, b) => {
          const left = characterName(a)
          const right = characterName(b)
          return RANDOM_NAME_COLLATOR
            ? RANDOM_NAME_COLLATOR.compare(left, right)
            : left.localeCompare(right, 'zh-Hans-CN')
        })
      })()
      const randomValues = () =>
        randomDraft.map((slot) => ({ character: slot.character, weight: percentValue(slot.weight) }))
      const randomTurns = () => ({
        turnsMin: turnNumber(turnsDraft.min, RANDOM_TURNS_FALLBACK.min),
        turnsMax: turnNumber(turnsDraft.max, RANDOM_TURNS_FALLBACK.max),
      })
      const toggleRandom = () => {
        if (!status) return
        void save({ randomSwitch: { enabled: !randomEnabled, slots: randomValues(), ...randomTurns() } })
      }
      const commitRandomCharacter = (index, character) => {
        if (!randomEnabled || randomDraft[index].character === character) return
        const slots = randomValues()
        slots[index] = { ...slots[index], character }
        setRandomDraft((prev) => prev.map((slot, i) => (i === index ? { ...slot, character } : slot)))
        void save({ randomSwitch: { enabled: randomEnabled, slots, ...randomTurns() } })
      }
      const commitRandomNumber = (index) => {
        const value = percentValue(randomDraft[index].weight)
        const slots = randomValues()
        slots[index] = { ...slots[index], weight: value }
        setRandomDraft((prev) => prev.map((slot, i) => (i === index ? { ...slot, weight: String(value) } : slot)))
        const current =
          status && status.randomSwitch && Array.isArray(status.randomSwitch.slots)
            ? status.randomSwitch.slots[index]
            : null
        if (current && percentValue(current.weight) === value) return
        void save({ randomSwitch: { enabled: randomEnabled, slots, ...randomTurns() } })
      }
      const commitTurns = () => {
        let min = turnNumber(turnsDraft.min, RANDOM_TURNS_FALLBACK.min)
        let max = turnNumber(turnsDraft.max, RANDOM_TURNS_FALLBACK.max)
        if (min > max) {
          const swap = min
          min = max
          max = swap
        }
        setTurnsDraft({ min: String(min), max: String(max) })
        const current = status && status.randomSwitch ? status.randomSwitch : null
        if (
          current &&
          turnNumber(current.turnsMin, RANDOM_TURNS_FALLBACK.min) === min &&
          turnNumber(current.turnsMax, RANDOM_TURNS_FALLBACK.max) === max
        ) {
          return
        }
        void save({ randomSwitch: { enabled: randomEnabled, slots: randomValues(), turnsMin: min, turnsMax: max } })
      }
      const loreOnStart = !!(status && status.loreReadOnStart)
      const loreEvery =
        status && LORE_READ_INTERVALS.includes(Number(status.loreReadEvery)) ? Number(status.loreReadEvery) : 0
      const loreBusy = !status || busy === 'save'
      const toggleLoreOnStart = () => {
        if (!status || busy === 'save') return
        void save(
          loreOnStart
            ? { loreReadOnStart: false, loreReadEvery: 0 }
            : { loreReadOnStart: true },
        )
      }
      const toggleLoreEvery = () => {
        if (!status || busy === 'save' || !loreOnStart) return
        void save({ loreReadEvery: loreEvery ? 0 : 500 })
      }
      const commitLoreEvery = (value) => {
        if (!status || busy === 'save' || !loreOnStart) return
        const next = Number(value)
        if (next === loreEvery) return
        void save({ loreReadEvery: next })
      }
      const lastPick = status && status.lastRandomPick
      const encounter = status && status.encounter
      const encounterText =
        encounter && encounter.character
          ? T(
              '偶遇中：' + characterName(encounter.character) + '，还剩 ' + encounter.remaining + ' 轮。',
              'Encounter: ' + characterName(encounter.character) + ', ' + encounter.remaining + ' turn(s) left.',
            )
          : null
      const lastPickText =
        lastPick && lastPick.from
          ? lastPick.to
            ? T(
                '最近一次：' + characterName(lastPick.from) + ' → ' + characterName(lastPick.to) + '（已结束）。',
                'Last encounter: ' + characterName(lastPick.from) + ' → ' + characterName(lastPick.to) + ' (ended).',
              )
            : T(
                '最近一次：想换人，但目标角色的正文是空的，留在了' + characterName(lastPick.from) + '。',
                'Last encounter: tried to switch, but the target had no text, so it stayed ' + characterName(lastPick.from) + '.',
              )
          : T('最近一次：还没有触发过。', 'Last encounter: none yet.')
      const dirty = draft !== saved
      const characterItems = (status && Array.isArray(status.characters) ? status.characters : [])
        .map((item) => {
          const id = typeof item === 'string' ? item : item && item.id
          if (!id) return null
          const meta = typeof item === 'object' ? item : {}
          return {
            id,
            name: meta.name || id,
            nameEn: meta.nameEn || id,
            nameJp: meta.nameJp || CHARACTER_JP_NAMES[id] || '',
          }
        })
        .filter(Boolean)
      const characterSearch = characterQuery.trim().toLowerCase()
      const characterMatches = characterItems.filter((item) => {
        if (!characterSearch) return true
        return [item.id, item.name, item.nameEn, item.nameJp].some((value) =>
          String(value || '').toLowerCase().includes(characterSearch),
        )
      })
      const visibleCharacters = characterSearch
        ? characterItems.filter(
            (item) => item.id === activeCharacter || characterMatches.some((match) => match.id === item.id),
          )
        : characterItems

      const paletteItems = Object.entries(THEME_PALETTES).map(([id, palette]) => ({
        id,
        name: T(palette.zh, palette.en),
        nameEn: palette.en,
        nameJp: CHARACTER_JP_NAMES[id] || '',
        swatch: palette.swatch,
      }))
      const paletteSearch = paletteQuery.trim().toLowerCase()
      const paletteMatches = paletteItems.filter((item) => {
        if (!paletteSearch) return true
        return [item.id, item.name, item.nameEn, item.nameJp].some((value) =>
          String(value || '').toLowerCase().includes(paletteSearch),
        )
      })
      const visiblePalettes = paletteSearch
        ? paletteItems.filter(
            (item) => item.id === themeDraft.palette || paletteMatches.some((match) => match.id === item.id),
          )
        : paletteItems

      const themeGalleryCharacter = themeDraft.palette || activeCharacter
      const currentGallery = galleryFor(themeGalleryCharacter)
      const roleSwatch = (THEME_PALETTES[themeDraft.palette] || THEME_PALETTES.ameth).swatch
      const backgroundOptions = [
        THEME_BACKGROUND_NONE,
        { ...THEME_BACKGROUND_SELF, previewId: currentGallery[0] ? currentGallery[0].id : null },
        { ...THEME_BACKGROUND_ALL, previewId: THEME_ALL_GALLERY.length ? THEME_ALL_GALLERY[Math.floor(THEME_ALL_GALLERY.length / 2)].id : null },
        ...currentGallery,
      ]
      const backgroundForeign =
        themeDraft.background !== 'none' && !backgroundOptions.some((item) => item.id === themeDraft.background)
      const max = (status && status.maxPersonaLength) || 200000
      const tooLong = draft.length > max
      const themeChoice = (on, key, label, swatch, onClick) =>
        h(
          'button',
          {
            key,
            type: 'button',
            style: { ...S.tab(on), display: 'inline-flex', alignItems: 'center', gap: 6 },
            disabled: busy === 'save',
            onClick,
          },
          swatch ? h('span', { style: { ...S.swatch, background: swatch } }) : null,
          label,
        )

      const themeImageChoice = (on, key, label, src, onClick) =>
        h(
          'button',
          {
            key,
            type: 'button',
            style: { ...S.tab(on), display: 'flex', flexDirection: 'column', gap: 5, padding: 5, minWidth: 0 },
            disabled: busy === 'save',
            onClick,
          },
          src ? h('img', { src, alt: '', style: S.galleryThumb, loading: 'lazy' }) : h('span', { style: S.galleryNone }),
          h('span', { style: S.galleryLabel }, label),
        )

      const themeSlider = (key, zh, en, min, max, unit) =>
        h(
          'div',
          { key, style: S.themeRow },
          h('span', { style: { ...S.label, minWidth: 82 } }, T(zh, en)),
          h('input', {
            type: 'range',
            style: S.slider,
            min,
            max,
            step: 1,
            value: themeDraft[key],
            disabled: busy === 'save',
            onChange: (e) => updateTheme({ [key]: Number(e.target.value) }),
          }),
          h('span', { style: S.value }, String(themeDraft[key]) + unit),
        )

      const toggleCategory = (id) => {
        const current = Array.isArray(themeDraft.categories) ? themeDraft.categories : THEME_ALL_CATEGORIES
        if (current.includes(id)) {
          if (current.length <= 1) return
          updateTheme({ categories: current.filter((item) => item !== id) })
          return
        }
        updateTheme({ categories: [...current, id] })
      }

      const splashOn = !!themeDraft.splash
      const themeSection = h(
        'div',
        { style: { ...S.pageBody, display: page === 'theme' ? 'flex' : 'none' } },
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: S.row },
            h(
              'label',
              { style: { ...S.row, gap: 8, cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: themeDraft.enabled,
                disabled: busy === 'save',
                onChange: () => {
                  const turningOn = !themeDraft.enabled
                  const patch = { enabled: turningOn }
                  if (turningOn && backgroundForeign && currentGallery.length) patch.background = currentGallery[0].id
                  updateTheme(patch)
                },
              }),
              h('span', null, T('启用主题', 'Enable theme')),
            ),
            h(
              'span',
              { style: S.badge(themeDraft.enabled) },
              themeDraft.enabled ? T('已启用', 'On') : T('已关闭', 'Off'),
            ),
            h(
              'label',
              {
                style: { ...S.row, gap: 8, cursor: 'pointer', marginLeft: 8, opacity: themeDraft.enabled ? 1 : 0.5 },
                title: T('开启后刷新页面会播放开屏动画；主题设定关闭时不会播放。', 'Plays on refresh when enabled; inactive while the theme is off.'),
                'data-ameth-theme-splash': '1',
              },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: splashOn,
                disabled: busy === 'save' || !themeDraft.enabled,
                onChange: () => updateTheme({ splash: !splashOn }),
              }),
              h('span', null, T('开屏动画', 'Splash animation')),
            ),
            h(
              'button',
              {
                type: 'button',
                style: { ...S.btn, opacity: themeDraft.enabled ? 1 : 0.5 },
                disabled: busy === 'save' || !themeDraft.enabled,
                'data-ameth-theme-splash-preview': '1',
                onClick: () => Theme.playSplash({ force: true }),
              },
              T('预览', 'Preview'),
            ),
          ),
          h(
            'div',
            { style: S.themeGroup },
            h(
              'div',
              { style: { ...S.row, flexWrap: 'nowrap' } },
              h('span', { style: S.label }, T('角色', 'Character')),
              h('span', { style: { ...S.swatch, background: roleSwatch } }),
              h(
                'select',
                {
                  value: themeDraft.palette,
                  style: { ...S.select, flex: '0 0 130px', width: 130, maxWidth: 130 },
                  onChange: (e) => updateTheme({ palette: e.target.value }),
                },
                ...visiblePalettes.map((item) =>
                  h(
                    'option',
                    { key: item.id, value: item.id },
                    item.name + (item.nameJp ? '（' + item.nameJp + '）' : ''),
                  ),
                ),
              ),
              h(
                'div',
                { style: { ...S.searchWrap, flex: '1 1 100px', minWidth: 70, maxWidth: 140 } },
                h('input', {
                  type: 'search',
                  value: paletteQuery,
                  placeholder: T('搜索角色（中文 / 日文 / 英文）', 'Search character (Chinese / Japanese / English)'),
                  style: { ...S.search, width: '100%', maxWidth: 'none' },
                  onChange: (e) => setPaletteQuery(e.target.value),
                  onKeyDown: (e) => {
                    if (e.nativeEvent && e.nativeEvent.isComposing) return
                    if (e.key === 'Escape') {
                      setPaletteQuery('')
                      return
                    }
                    if (e.key === 'Enter' && paletteSearch && paletteMatches.length) {
                      e.preventDefault()
                      setPaletteQuery('')
                      updateTheme({ palette: paletteMatches[0].id })
                    }
                  },
                }),
                paletteSearch
                  ? h(
                      'div',
                      { style: S.suggest, role: 'listbox', 'aria-label': T('匹配的角色', 'Matching characters') },
                      ...paletteMatches.map((item) =>
                        h(
                          'button',
                          {
                            key: item.id,
                            type: 'button',
                            role: 'option',
                            'aria-selected': item.id === themeDraft.palette,
                            title: item.name + (item.nameJp ? '（' + item.nameJp + '）' : ''),
                            style: S.suggestItem(item.id === themeDraft.palette),
                            onMouseDown: (e) => e.preventDefault(),
                            onClick: () => {
                              setPaletteQuery('')
                              updateTheme({ palette: item.id })
                            },
                          },
                          item.name + (item.nameJp ? '（' + item.nameJp + '）' : ''),
                        ),
                      ),
                    )
                  : null,
              ),
              h(
                'label',
                {
                  style: { ...S.row, gap: 6, cursor: 'pointer', flex: '0 0 auto' },
                  'data-ameth-random-theme': '1',
                },
                h('input', {
                  type: 'checkbox',
                  style: S.check,
                  checked: randomThemeOnLoad,
                  disabled: busy === 'save',
                  onChange: (e) => toggleRandomThemeOnLoad(e.target.checked),
                }),
                h('span', { style: S.label }, T('随机（每次加载）', 'Random (each load)')),
              ),
            ),
            h('span', { style: S.label }, T('对话框字体颜色', 'Chat text color')),
            h(
              'div',
              { style: S.row },
              ...THEME_TEXT_COLORS.map((item) =>
                themeChoice(
                  themeDraft.textColor === item.id,
                  'text-color-' + item.id,
                  T(item.zh, item.en),
                  item.id === 'role' ? roleSwatch : item.swatch,
                  () => updateTheme({ textColor: item.id }),
                ),
              ),
            ),
          ),
          h(
            'div',
            { style: S.themeGroup },
            h('span', { style: S.label }, T('背景', 'Background')),
            h(
              'div',
              { style: S.galleryGrid },
              ...backgroundOptions.map((item) => {
                const thumb = item.previewId !== undefined ? item.previewId : item.id
                return themeImageChoice(
                  themeDraft.background === item.id,
                  'bg-' + item.id,
                  T(item.zh, item.en),
                  item.id === 'none' || !thumb ? null : galleryUrl(thumb),
                  () => updateTheme({ background: item.id }),
                )
              }),
            ),
          ),
          themeDraft.background === 'self' || themeDraft.background === 'all'
            ? h(
                'div',
                {
                  style: {
                    ...S.themeGroup,
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 16,
                  },
                },
                h(
                  'div',
                  { style: { ...S.themeRow, flexWrap: 'nowrap' } },
                  h('span', { style: { ...S.label, minWidth: 58, whiteSpace: 'nowrap' } }, T('随机间隔', 'Random interval')),
                  h(
                    'select',
                    {
                      style: {
                        ...S.select,
                        flex: '0 0 auto',
                        width: 82,
                        height: 24,
                        minHeight: 24,
                        maxHeight: 24,
                        padding: '0 4px',
                        lineHeight: '18px',
                      },
                      value: themeDraft.rotationSeconds,
                      disabled: busy === 'save',
                      onChange: (e) => updateTheme({ rotationSeconds: Number(e.target.value) }),
                    },
                    ...THEME_ROTATION_SECONDS.map((seconds) => {
                      const label = THEME_ROTATION_LABELS[seconds] || [seconds + ' 秒', seconds + 's']
                      return h('option', { key: seconds, value: seconds }, T(label[0], label[1]))
                    }),
                  ),
                ),
                themeDraft.background === 'all'
                  ? h(
                      'div',
                      { style: { ...S.themeRow, flexWrap: 'wrap' } },
                      h('span', { style: { ...S.label, minWidth: 64, whiteSpace: 'nowrap' } }, T('图鉴组别', 'Gallery group')),
                      ...THEME_CATEGORIES.map((item) =>
                        themeChoice(
                          (themeDraft.categories || []).includes(item.id),
                          'category-' + item.id,
                          T(item.zh, item.en),
                          null,
                          () => toggleCategory(item.id),
                        ),
                      ),
                    )
                  : null,
              )
            : null,
          h(
            'div',
            { style: S.themeGroup },
            h('span', { style: S.label }, T('背景与面板', 'Background and surfaces')),
            themeSlider('overlay', '遮罩', 'Overlay', 0, 100, '%'),
            h(
              'div',
              { style: { ...S.row, paddingLeft: 90 } },
              ...THEME_OVERLAY_COLORS.map((item) =>
                themeChoice(themeDraft.overlayColor === item.id, 'overlay-color-' + item.id, T(item.zh, item.en), item.swatch, () =>
                  updateTheme({ overlayColor: item.id }),
                ),
              ),
            ),
            themeSlider('blur', '模糊', 'Blur', 0, 24, 'px'),
            themeSlider('surfaceOpacity', '不透明度', 'Opacity', 30, 100, '%'),
          ),
          note ? h('div', { style: { color: 'var(--dsw-alias-state-success-primary)' } }, note) : null,
          error
            ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' } }, error)
            : null,
        ),
      )

      const boardSection = h(
        'div',
        { style: { ...S.pageBody, display: page === 'board' ? 'flex' : 'none' } },
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: { ...S.row, flexWrap: 'wrap', gap: 8 } },
            h(
              'label',
              { style: { ...S.row, gap: 6, flex: '1 1 auto', cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: boardEnabled,
                onChange: (e) => toggleBoard(e.target.checked),
              }),
              h('span', { style: S.label }, T('开启看板角色', 'Enable board character')),
              h(
                'span',
                { style: S.stat },
                boardEnabled ? T('已开启', 'On') : T('已关闭', 'Off'),
              ),
            ),
            h(
              'label',
              {
                style: {
                  ...S.row,
                  gap: 6,
                  flex: '1 1 100%',
                  marginLeft: 0,
                  cursor: boardEnabled && !boardExternalBusy ? 'pointer' : 'default',
                  opacity: boardEnabled ? 1 : 0.55,
                },
                'data-ameth-board-external': '1',
              },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: boardExternal,
                disabled: !boardEnabled || boardExternalBusy,
                onChange: (e) => toggleBoardExternal(e.target.checked),
              }),
              h('span', { style: S.label }, T('外部模式（测试版，仅小人）', 'External mode (beta, character only)')),
              h(
                'span',
                {
                  style: { ...S.themeNote, fontSize: 11.5, marginLeft: 4 },
                  'data-ameth-board-external-note': '1',
                },
                T(
                  '当前功能和性能可能存在BUG（是特性）。——wokale',
                  'Features and performance may have bugs (that is a feature). — wokale',
                ),
              ),
            ),
          ),
          h(
            'div',
            { style: { ...S.row, 'data-ameth-board-bind-character': '1' } },
            h(
              'label',
              {
                style: { ...S.row, gap: 6, cursor: boardEnabled || boardBindCharacter ? 'pointer' : 'default' },
              },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: boardBindCharacter,
                // 看板关着也允许取消绑定，否则角色页会被锁住又无处可解。
                disabled: !boardEnabled && !boardBindCharacter,
                onChange: (e) => toggleBoardBindCharacter(e.target.checked),
              }),
              h('span', { style: S.label }, T('角色设定跟随看板角色', 'Character settings follow board')),
            ),
            h(
              'span',
              { style: S.stat },
              boardBindCharacter ? T('已绑定', 'Bound') : T('未绑定', 'Unbound'),
            ),
          ),
          h(
            'div',
            { style: { ...S.themeNote, marginTop: -6 }, 'data-ameth-board-bind-note': '1' },
            T(
              '看板角色没有对应角色设定时，保留切换前的角色设定。',
              'If the board character has no character setting, the previous character setting stays.',
            ),
          ),
          boardState
            ? h(
                'div',
                {
                  style: { display: 'flex', flexDirection: 'column', gap: 10, opacity: boardEnabled ? 1 : 0.55 },
                  'data-ameth-board-options': '1',
                },
                  h(
                    'div',
                    { style: S.row, 'data-ameth-board-character': '1' },
                    h('span', { style: S.stat }, T('角色', 'Character')),
                    h(
                      'select',
                      {
                        style: { ...S.select, flex: '0 1 170px', width: 170, maxWidth: 170 },
                        value: boardState.unitId || '',
                        disabled: !boardEnabled || boardState.busy,
                        onChange: (e) => {
                          setBoardUnitQuery('')
                          boardCall('setUnit', e.target.value)
                        },
                      },
                      ...(boardUnitOptions.length
                        ? boardUnitOptions.map((u) =>
                            h('option', { key: u.id, value: u.id }, u.name || u.id),
                          )
                        : [
                            h(
                              'option',
                              { key: 'loading', value: boardState.unitId || '' },
                              boardEnabled
                                ? T('角色清单载入中…', 'Loading characters…')
                                : T('开启看板后可选角色', 'Enable the board to choose a character'),
                            ),
                          ]),
                    ),
                    h('input', {
                      type: 'search',
                      'data-ameth-board-unit-search': '1',
                      value: boardUnitQuery,
                      placeholder: T('搜索角色', 'Search character'),
                      'aria-label': T('搜索看板角色', 'Search board character'),
                      style: { ...S.search, flex: '1 1 110px', width: 130, minWidth: 80, maxWidth: 180 },
                      disabled: !boardEnabled || boardState.busy,
                      onChange: (e) => setBoardUnitQuery(e.target.value),
                      onKeyDown: (e) => {
                        if (e.nativeEvent && e.nativeEvent.isComposing) return
                        if (e.key === 'Escape') {
                          setBoardUnitQuery('')
                          return
                        }
                        if (e.key === 'Enter' && boardUnitSearch && boardUnitBase.length) {
                          e.preventDefault()
                          const pick = boardUnitBase[0]
                          setBoardUnitQuery('')
                          boardCall('setUnit', pick.id)
                        }
                      },
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        'data-ameth-board-mode': 'chibi',
                        style: S.tab(boardState.mode !== 'still'),
                        disabled: !boardEnabled || boardState.busy,
                        onClick: () => boardCall('setMode', 'chibi'),
                      },
                      T('小人', 'Chibi'),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        'data-ameth-board-mode': 'still',
                        style: S.tab(boardState.mode === 'still'),
                        disabled: !boardEnabled || boardState.busy,
                        onClick: () => boardCall('setMode', 'still'),
                      },
                      T('立绘', 'Still'),
                    ),
                  ),
                  h(
                    'div',
                    { style: { ...S.themeNote, marginTop: -4 }, 'data-ameth-board-still-note': '1' },
                    T(
                      '立绘首次加载需联网下载资源——我等到花儿都谢了',
                      'Still images need to be downloaded the first time — I waited until the flowers wilted.',
                    ),
                  ),
                  h(
                    'div',
                    { style: S.row, 'data-ameth-board-size': '1' },
                    h('span', { style: S.stat }, T('大小', 'Size')),
                    ...[
                      ['small', '小', 'Small'],
                      ['normal', '中', 'Medium'],
                      ['large', '大', 'Large'],
                      ['xlarge', '巨', 'Huge'],
                    ].map(([id, zh, en]) =>
                      h(
                        'button',
                        {
                          key: id,
                          type: 'button',
                          style: S.tab(boardState.size === id),
                          disabled: !boardEnabled || boardState.busy,
                          onClick: () => boardCall('setSize', id),
                        },
                        T(zh, en),
                      ),
                    ),
                  ),
                  boardState.busy ? h('div', { style: S.themeNote }, T('正在载入…', 'Loading…')) : null,
                  boardState.error
                    ? h(
                        'div',
                        { style: { color: 'var(--dsw-alias-state-error-primary)' } },
                        boardState.error,
                      )
                    : null,
                )
              : null,
          boardState
            ? h(
                'div',
                { style: { ...S.row, gap: 16, flexWrap: 'nowrap' }, 'data-ameth-board-random': '1' },
                boardRandomRow('form', '每次加载随机形态', 'Random form on load'),
                boardRandomRow('character', '每次加载随机角色', 'Random character on load'),
                h(
                  'label',
                  {
                    style: {
                      ...S.row,
                      cursor: boardEnabled ? 'pointer' : 'not-allowed',
                      opacity: boardEnabled ? 1 : 0.55,
                    },
                    'data-ameth-board-idle-chat': '1',
                  },
                  h('input', {
                    type: 'checkbox',
                    style: S.check,
                    checked: boardIdleChat,
                    disabled: !boardEnabled,
                    onChange: (e) => toggleBoardIdleChat(e.target.checked),
                  }),
                  h('span', { style: S.label }, T('待机时随机说话', 'Random talk while idle')),
                ),
              )
            : null,
          boardState
            ? h(
                'div',
                {
                  style: { ...S.row, gap: 8, marginTop: 10, flexWrap: 'wrap', opacity: boardEnabled ? 1 : 0.55 },
                  'data-ameth-board-user-name': '1',
                },
                h(
                  'label',
                  { style: { ...S.row, gap: 8, cursor: 'pointer' } },
                  h('input', {
                    type: 'checkbox',
                    style: S.check,
                    checked: boardNameOn,
                    disabled: !boardEnabled,
                    onChange: () => commitBoardUserName(!boardNameOn),
                  }),
                  h('span', { style: S.label }, T('看板称呼用户名', 'Board display name')),
                ),
                h('input', {
                  type: 'text',
                  style: { ...S.name, width: 96, opacity: boardEnabled && boardNameOn ? 1 : 0.5 },
                  value: boardNameDraft,
                  placeholder: T('佑树', 'Yuuki'),
                  disabled: !boardEnabled || !boardNameOn,
                  onChange: (e) => setBoardNameDraft(boardUserNameChars(e.target.value)),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter') commitBoardUserName(true)
                  },
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    style: {
                      ...S.tab(false),
                      opacity: boardEnabled && boardNameOn ? 1 : 0.45,
                      cursor: boardEnabled && boardNameOn ? 'pointer' : 'not-allowed',
                    },
                    disabled: !boardEnabled || !boardNameOn,
                    onClick: () => commitBoardUserName(true),
                  },
                  T('载入用户名', 'Load name'),
                ),
                boardNameNote ? h('span', { style: S.themeNote }, boardNameNote) : null,
                h(
                  'button',
                  {
                    type: 'button',
                    style: {
                      ...S.tab(false),
                      opacity: boardEnabled ? 1 : 0.45,
                      cursor: boardEnabled ? 'pointer' : 'not-allowed',
                    },
                    disabled: !boardEnabled,
                    'data-ameth-board-talk-demo': '1',
                    onClick: () => {
                      try {
                        window.dispatchEvent(new CustomEvent('pcr-board:talk-demo'));
                      } catch (e) {}
                      // 外部模式把 DSH 里的看板卸载了，预览要转交给外部窗播放。
                      if (boardExternal) {
                        boardExternalFetch('/ameth-external/preview', {
                          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
                        }).catch(() => {});
                      }
                    },
                  },
                  T('预览看板对话', 'Preview board dialogue'),
                ),
              )
            : null,
          boardError
            ? h(
                'div',
                { style: { color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' } },
                boardError,
              )
            : null,
        ),
        boardState
          ? h(
              'div',
              { style: S.card, 'data-ameth-board-ledger-card': '1' },
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  },
                },
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flexWrap: 'wrap' } },
                  h('div', { style: S.label }, T('记账', 'Ledger')),
                  h(
                    'div',
                    { style: S.themeNote },
                    T('金额只算大肥鱼官方 API', 'Amounts are official DeepSeek API only'),
                  ),
                ),
                h('div', { style: S.themeNote }, T('填 0 不提醒', '0 disables alerts')),
              ),
              h(
                'div',
                {
                  'data-ameth-board-ledger-fields': '1',
                  style: { display: 'flex', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap' },
                },
                boardNumberField('budget', '每日总饭量提醒', 'Daily total alert'),
                boardNumberField('warn', '白饭不足提醒', 'Low balance alert'),
                boardNumberField('sessionBudget', '每日单会话饭量', 'Per-session daily'),
                h(
                  'div',
                  {
                    'data-ameth-board-ledger-wb-fields': '1',
                    style: { display: 'flex', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap', flex: '1 0 100%' },
                  },
                  boardNumberField('wbBudget', 'WorkBuddy 每日总饭量提醒', 'WorkBuddy daily total alert', '积分', 'credits'),
                  boardNumberField('wbWarn', 'WorkBuddy 白饭不足提醒', 'WorkBuddy low balance alert', '积分', 'credits'),
                ),
              ),
              boardLedgerNote ? h('div', { style: S.themeNote }, boardLedgerNote) : null,
              boardLedgerStats(),
            )
          : null,
      )

      const pageTabButton = (id, zh, en) =>
        h(
          'button',
          {
            key: id,
            type: 'button',
            role: 'tab',
            'aria-selected': page === id,
            style: S.pageTab(page === id),
            onClick: () => {
              if (page === 'theme' && id !== 'theme') Theme.dismissSplash()
              setPage(id)
              Theme.apply(themeDraft, activeCharacter)
            },
          },
          T(zh, en),
        )

      const miscSection = h(
        'div',
        { style: { ...S.pageBody, display: page === 'misc' ? 'flex' : 'none' } },
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: { ...S.row, gap: 8 } },
            h('span', { style: { ...S.label, fontSize: 13 } }, T('刷新', 'Refresh')),
          ),
          h(
            'div',
            { style: S.hint(true) },
            T('不要打断我思考啦！←其实并不会打断', 'Do not interrupt my thinking! ← It will not actually interrupt.'),
          ),
          h(
            'div',
            { style: { ...S.row, gap: 8 } },
            h(
              'label',
              { style: { ...S.row, gap: 6, cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: quickActionsOn,
                onChange: (event) => {
                  const next = event.target.checked
                  setQuickActionsOn(next)
                  setQuickActionsEnabled(next)
                },
              }),
              h('span', { style: S.label }, T('显示顶部快捷按钮', 'Show top quick actions')),
            ),
            h('span', { style: S.stat }, quickActionsOn ? T('已开启', 'On') : T('默认关闭', 'Off by default')),
            h(
              'label',
              {
                style: { ...S.row, gap: 6, cursor: 'pointer', marginLeft: 16 },
                title: T('开启后刷新会强制重新请求页面，绕过缓存', 'When on, refresh forces a full reload and bypasses the cache'),
              },
              h('input', {
                type: 'checkbox',
                style: S.check,
                checked: ctrlF5On,
                onChange: (event) => {
                  const next = event.target.checked
                  setCtrlF5On(next)
                  setCtrlF5RefreshEnabled(next)
                },
              }),
              h('span', { style: S.label }, T('启用CTRL+F5刷新', 'Enable Ctrl+F5 refresh')),
            ),
            h('span', { style: S.stat }, ctrlF5On ? T('已开启', 'On') : T('默认关闭', 'Off by default')),
          ),
          h(
            'div',
            { style: { ...S.row, gap: 8 } },
            h(
              'button',
              {
                type: 'button',
                style: S.btn,
                title: T('刷新页面', 'Refresh page'),
                onClick: doRefresh,
              },
              T('刷新页面', 'Refresh page'),
            ),
          ),
        ),
        page === 'misc'
          ? h(
              'div',
              { style: { ...S.card, gap: 16, padding: '14px 16px' } },
              h(ArchivePanel, { embedded: true }),
            )
          : null,
      )

      return h(
        'div',
        { style: S.wrap },
        h(
          'div',
          { style: S.head },
          h('h2', { style: S.title }, T('Hello~PCR~', 'Hello~PCR~')),
        ),
        h(
          'div',
          { style: S.pageBar, role: 'tablist' },
          pageTabButton('character', '角色设定', 'Characters'),
          pageTabButton('theme', '主题设定', 'Theme'),
          pageTabButton('board', '看板设定', 'Board'),
          pageTabButton('misc', '其它小功能', 'Extras'),
        ),
        h(
          'div',
          {
            style: {
              ...S.pageBody,
              display: page === 'character' ? 'flex' : 'none',
            },
          },
          h(
            'div',
            { style: S.card },
            h(
              'div',
              { style: { ...S.row, gap: 18, rowGap: 6 } },
              h(
                'span',
                { style: { ...S.row, gap: 8 } },
                h('label', { style: { ...S.row, gap: 8, cursor: 'pointer' } },
                  h('input', {
                    type: 'checkbox',
                    style: S.check,
                    checked: enabled,
                    disabled: !status || busy === 'save',
                    onChange: () => void save({ enabled: !enabled }),
                  }),
                  h('span', null, T('启用角色设定', 'Enable character settings')),
                ),
                h('span', { style: S.badge(enabled) }, enabled ? T('已启用', 'On') : T('已关闭', 'Off')),
              ),
              h(
                'span',
                { style: { ...S.row, gap: 8 } },
                h('label', { style: { ...S.row, gap: 8, cursor: 'pointer' } },
                  h('input', {
                    type: 'checkbox',
                    style: S.check,
                    checked: asYuuki,
                    disabled: !status || busy === 'save',
                    onChange: () => void save({ asYuuki: !asYuuki }),
                  }),
                  h('span', null, T('把对话对象当作主人公佑树', 'Treat the user as the protagonist Yuuki')),
                ),
                h('span', { style: S.badge(asYuuki) }, asYuuki ? T('已开启', 'On') : T('已关闭', 'Off')),
              ),
            ),
            h(
              'div',
              { style: { ...S.row, gap: 8 } },
              h(
                'span',
                { style: S.label },
                T('对话用户名', 'Display name'),
                h(
                  'span',
                  { style: { ...S.stat, fontWeight: 400, marginLeft: 4 } },
                  T('（需开启主人公角色）', '(requires protagonist character)'),
                ),
              ),
              h('input', {
                type: 'text',
                style: S.name,
                value: nameDraft,
                maxLength: 24,
                placeholder: T('佑树', 'Yuuki'),
                disabled: !status || busy === 'save',
                onChange: (e) => setNameDraft(e.target.value),
                onBlur: () => commitName(),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitName()
                  }
                },
              }),
              h('span', { style: S.badge(asYuuki) }, asYuuki ? T('生效中', 'Active') : T('未生效', 'Inactive')),
            ),
            h(
              'div',
              { style: { ...S.row, flexWrap: 'nowrap' } },
              h('span', { style: S.label }, T('角色', 'Character')),
              h(
                'select',
                {
                  value: activeCharacter,
                  style: { ...S.select, flex: '0 0 130px', width: 130, maxWidth: 130 },
                  disabled: !status || busy === 'save' || boardBindCharacter,
                  'aria-label': T('角色', 'Character'),
                  onChange: (e) => switchCharacter(e.target.value),
                },
                ...visibleCharacters.map((item) =>
                  h('option', { key: item.id, value: item.id }, characterLabel(item.id)),
                ),
              ),
              h(
                'div',
                { style: { ...S.searchWrap, flex: '1 1 100px', minWidth: 70, maxWidth: 140 } },
                h('input', {
                  type: 'search',
                  value: characterQuery,
                  placeholder: T('搜索角色（中文 / 日文）', 'Search character (Chinese / Japanese)'),
                  style: { ...S.search, width: '100%', maxWidth: 'none' },
                  disabled: !status || busy === 'save' || boardBindCharacter,
                  onChange: (e) => setCharacterQuery(e.target.value),
                  onKeyDown: (e) => {
                    if (e.nativeEvent && e.nativeEvent.isComposing) return
                    if (e.key === 'Escape') {
                      setCharacterQuery('')
                      return
                    }
                    if (e.key === 'Enter' && characterSearch && characterMatches.length) {
                      e.preventDefault()
                      setCharacterQuery('')
                      switchCharacter(characterMatches[0].id)
                    }
                  },
                }),
                characterSearch && status && busy !== 'save' && !boardBindCharacter
                  ? h(
                      'div',
                      { style: S.suggest, role: 'listbox', 'aria-label': T('匹配的角色', 'Matching characters') },
                      ...characterMatches.map((item) =>
                        h(
                          'button',
                          {
                            key: item.id,
                            type: 'button',
                            role: 'option',
                            'aria-selected': item.id === activeCharacter,
                            title: characterLabel(item.id),
                            style: S.suggestItem(item.id === activeCharacter),
                            onMouseDown: (e) => e.preventDefault(),
                            onClick: () => {
                              setCharacterQuery('')
                              switchCharacter(item.id)
                            },
                          },
                          characterLabel(item.id),
                        ),
                      ),
                    )
                  : null,
              ),
              characterMatches.length || !status
                ? null
                : h('span', { style: S.stat }, T('没有匹配的角色', 'No matching character')),
              h(
                'label',
                {
                  style: { ...S.row, gap: 6, cursor: 'pointer', flex: '0 0 auto' },
                  'data-ameth-random-character': '1',
                },
                h('input', {
                  type: 'checkbox',
                  style: S.check,
                  checked: randomCharacterOnLoad,
                  disabled: busy === 'save' || boardBindCharacter,
                  onChange: (e) => toggleRandomCharacterOnLoad(e.target.checked),
                }),
                h('span', { style: S.label }, T('随机（每次加载）', 'Random (each load)')),
              ),
            ),
            h(
              'div',
              { style: { ...S.themeNote, marginTop: -6 }, 'data-ameth-random-character-note': '1' },
              T(
                '开启后每次加载页面都会更换全局角色，与偶遇无关；看板绑定期间暂停。',
                'Changes the global character on every page load; unrelated to chance encounters.',
              ),
            ),
            boardBindCharacter
              ? h(
                  'div',
                  { style: { ...S.themeNote, marginTop: -6 }, 'data-ameth-bind-lock-note': '1' },
                  T(
                    '角色设定已跟随看板角色。要改角色，先到「看板设定」关掉绑定；绑定期间随机加载角色也会暂停。',
                    'Character settings follow the board character. To change it, turn the binding off in Board settings.',
                  ),
                )
              : null,
            h(
              'div',
              { style: S.row },
              h('span', { style: S.label }, T('设定等级', 'Setting level')),
              h('button', { type: 'button', style: S.tab(activeMode === 'standard'), disabled: busy === 'save', onClick: () => void save({ mode: 'standard' }) }, T('标准', 'Standard')),
              h('button', { type: 'button', style: S.tab(activeMode === 'full'), disabled: busy === 'save', onClick: () => void save({ mode: 'full' }) }, T('高阶', 'Advanced')),
              h('button', { type: 'button', style: S.tab(activeMode === 'archive'), disabled: busy === 'save', onClick: () => void save({ mode: 'archive' }) }, T('完全体', 'Complete')),
              h(
                'span',
                { style: S.stat },
                status
                  ? T('当前文本量：' + textOf(status, activeMode).length + ' 字', 'Current text: ' + textOf(status, activeMode).length + ' chars')
                  : T('当前文本量：读取中…', 'Current text: loading…'),
              ),
            ),
            h(
              'div',
              { style: S.hints },
              h(
                'span',
                { style: S.hint(true) },
                activeMode === 'standard'
                  ? T('标准：对高阶版再进行一次精炼，高度概括角色特点，能节省上下文，适合普通骑士君。', 'Standard: Advanced refined once more into a highly condensed character summary that saves context. For regular Knights.')
                  : activeMode === 'archive'
                    ? status && status.archivePersona
                      ? T('完全体：根据所收集、整理的材料编写的角色设定/描述，文本量最大，适合有厨力的骑士君。', 'Complete: a character setting/description compiled from collected and organized material. The largest text; for devoted Knights.')
                      : T(
                          '完全体：' + characterName(activeCharacter) + '的完全体文本还没填写；填好并保存后生效。',
                          'Complete: the complete text for ' + characterName(activeCharacter) + ' is not written yet; fill and save it to use it.',
                        )
                    : T('高阶：对完全体进行精炼的详细设定，适合希望保留角色细节的骑士君。', 'Advanced: a detailed setting refined from Complete, for Knights who want to keep the character details.'),
              ),
            ),
          ),
          h(
            'div',
            { style: S.card },
            h(
              'div',
              { style: { ...S.row, gap: 8 } },
              h('span', { style: S.label }, T('偶遇', 'Chance encounter')),
              h(
                'label',
                { style: { ...S.row, gap: 8, cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  style: S.check,
                  checked: randomEnabled,
                  disabled: !status || busy === 'save',
                  onChange: () => toggleRandom(),
                }),
                h(
                  'span',
                  null,
                  T(
                    '你不小心遇到了其他人（真的是你不小心吗？）',
                    'You accidentally ran into someone else. (Was it really an accident?)',
                  ),
                ),
              ),
              h('span', { style: S.badge(randomEnabled) }, randomEnabled ? T('已开启', 'On') : T('已关闭', 'Off')),
            ),
            h(
              'span',
              { style: S.themeNote },
              T(
                '概率触发其它角色来对话，命中后随机停留几轮。',
                'Another character may join by chance and stay for a random number of turns.',
              ),
            ),
            h(
              'div',
              { style: S.randomGrid },
              ...randomDraft.map((slot, index) => {
                const used = new Set(
                  randomDraft
                    .filter((item, i) => i !== index && item.character !== 'others')
                    .map((item) => item.character),
                )
                return h(
                  'span',
                  { key: index, style: S.randomSlot },
                  h(
                    'select',
                    {
                      style: S.select,
                      value: slot.character,
                      disabled: !randomEnabled || busy === 'save',
                      onChange: (e) => commitRandomCharacter(index, e.target.value),
                    },
                    h('option', { key: 'others', value: 'others' }, T('其他角色', 'Others')),
                    ...randomTargetIds.map((id) =>
                      h(
                        'option',
                        {
                          key: id,
                          value: id,
                          disabled: id !== 'others' && used.has(id) && id !== slot.character,
                        },
                        characterName(id),
                      ),
                    ),
                  ),
                  h('input', {
                    type: 'number',
                    style: S.num,
                    value: slot.weight,
                    min: 0,
                    max: 100,
                    step: 0.5,
                    disabled: !randomEnabled || busy === 'save',
                    onChange: (e) =>
                      setRandomDraft((prev) =>
                        prev.map((item, i) => (i === index ? { ...item, weight: e.target.value } : item)),
                      ),
                    onBlur: () => commitRandomNumber(index),
                    onKeyDown: (e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.currentTarget.blur()
                      }
                    },
                  }),
                  h('span', { style: S.stat }, '%'),
                )
              }),
            ),
            h(
              'div',
              { style: { ...S.row, gap: 8, flexWrap: 'wrap' } },
              h('span', { style: S.label }, T('停留', 'Stay')),
              h('input', {
                type: 'number',
                style: S.num,
                value: turnsDraft.min,
                min: 1,
                max: 10,
                step: 1,
                disabled: !randomEnabled || busy === 'save',
                onChange: (e) => setTurnsDraft((prev) => ({ ...prev, min: e.target.value })),
                onBlur: () => commitTurns(),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.currentTarget.blur()
                  }
                },
              }),
              h('span', { style: S.stat }, '–'),
              h('input', {
                type: 'number',
                style: S.num,
                value: turnsDraft.max,
                min: 1,
                max: 10,
                step: 1,
                disabled: !randomEnabled || busy === 'save',
                onChange: (e) => setTurnsDraft((prev) => ({ ...prev, max: e.target.value })),
                onBlur: () => commitTurns(),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.currentTarget.blur()
                  }
                },
              }),
              h('span', { style: S.stat }, T('轮（随机）', 'turns (random)')),
            ),
            encounterText || (lastPick && lastPick.from)
              ? h(
                  'div',
                  { style: S.hints },
                  h('span', { style: S.hint(encounterText ? true : !!lastPick.to) }, encounterText || lastPickText),
                )
              : null,
          ),
          activeMode === 'archive'
            ? h(
                'div',
                { style: S.card },
                h(
                  'div',
                  { style: { ...S.row, gap: 8 } },
                  h('span', { style: S.label }, T('正在苦学PCR', 'Studying up on PCR')),
                  h(
                    'span',
                    { style: S.badge(loreOnStart || loreEvery > 0) },
                    loreOnStart || loreEvery > 0 ? T('已开启', 'On') : T('已关闭', 'Off'),
                  ),
                ),
                h(
                  'span',
                  { style: S.themeNote },
                  T(
                    '据说，只有真正手握无限大白饭的勇士才敢直面这里的风暴',
                    'They say only a warrior who truly holds infinite bowls of white rice dares face the storm here.',
                  ),
                  h('br'),
                  T(
                    '警告！警告！TOKEN饕餮来袭！警告！警告！',
                    'Warning! Warning! TOKEN devourer incoming! Warning! Warning!',
                  ),
                ),
                h(
                  'label',
                  { style: { ...S.row, gap: 8, cursor: loreBusy ? 'default' : 'pointer' } },
                  h('input', {
                    type: 'checkbox',
                    style: S.check,
                    checked: loreOnStart,
                    disabled: loreBusy,
                    onChange: () => toggleLoreOnStart(),
                  }),
                  h(
                    'span',
                    null,
                    T(
                      '新会话第一轮阅读角色档案、档案库索引和世界志（参看/lore文件夹）',
                      'Read the character file, archive index, and world chronicle on the first turn of a new session (see /lore folder)',
                    ),
                  ),
                ),
                h(
                  'div',
                  { style: { ...S.row, gap: 8, flexWrap: 'wrap' } },
                  h(
                    'label',
                    {
                      style: {
                        ...S.row,
                        gap: 8,
                        cursor: loreBusy || !loreOnStart ? 'default' : 'pointer',
                        opacity: loreOnStart ? 1 : 0.55,
                      },
                    },
                    h('input', {
                      type: 'checkbox',
                      style: S.check,
                      checked: loreOnStart && loreEvery > 0,
                      disabled: loreBusy || !loreOnStart,
                      onChange: () => toggleLoreEvery(),
                    }),
                    h('span', null, T('定期复习', 'Periodic review')),
                  ),
                  h(
                    'select',
                    {
                      style: {
                        ...S.select,
                        flex: '0 0 auto',
                        width: 'auto',
                        maxWidth: 110,
                      },
                      value: String(loreEvery || 500),
                      disabled: loreBusy || !loreOnStart || loreEvery === 0,
                      onChange: (e) => commitLoreEvery(e.target.value),
                    },
                    ...LORE_READ_INTERVALS.map((value) =>
                      h('option', { key: value, value: String(value) }, T(value + ' 轮', value + ' turns')),
                    ),
                  ),
                  h('span', { style: S.stat }, T('读一次', 'per read')),
                ),
              )
            : null,
        ),
        themeSection,
        boardSection,
        miscSection,
      )
    }


    function installQuickActions(ctx, require) {
      var React = require('react')
      var h = React.createElement
      var useState = React.useState
      var useEffect = React.useEffect
      var useRef = React.useRef

        var SIZE = 28
        var GAP = 4
        var ROW = SIZE * 2 + GAP
        // 侧栏标题栏窄于这个值就算「收成了图标栏」：两个按钮塞不下，整组隐藏。
        var MIN_STRIP = 132

        // 插进侧栏标题栏要靠 portal。页面模块表里有 react-dom（宿主自己也用），
        // 拿不到就退化成固定定位那套，功能不受影响。
        var reactDom = null
        try {
          reactDom = require('react-dom')
        } catch (ignored) {
          reactDom = null
        }
        var createPortal = reactDom && typeof reactDom.createPortal === 'function' ? reactDom.createPortal : null

        /* ------------------------------------------------------------------ *
         * 文案
         * ------------------------------------------------------------------ */

        var TEXT = {
          refreshTitle: '刷新界面（正在生成的回答不会中断）',
        }

        /* ------------------------------------------------------------------ *
         * 图标（16px，颜色跟随 currentColor）
         * ------------------------------------------------------------------ */

        function icon(children) {
          return h(
            'svg',
            {
              width: 16,
              height: 16,
              viewBox: '0 0 24 24',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.8,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              'aria-hidden': 'true',
              style: { display: 'block' },
            },
            children,
          )
        }

        var REFRESH_ICON = icon([
          h('path', { key: 'cycle-a', d: 'M19.4 9.2A8.2 8.2 0 0 0 5 6.9' }),
          h('path', { key: 'cycle-a-head', d: 'M4.7 2.9v4.1h4.1' }),
          h('path', { key: 'cycle-b', d: 'M4.6 14.8a8.2 8.2 0 0 0 14.4 2.3' }),
          h('path', { key: 'cycle-b-head', d: 'M19.3 21.1v-4.1h-4.1' }),
          h('path', {
            key: 'spark',
            d: 'M12 9.6l.65 1.75L14.4 12l-1.75.65L12 14.4l-.65-1.75L9.6 12l1.75-.65z',
            fill: 'currentColor',
            stroke: 'none',
          }),
        ])

        var RESTART_ICON = icon([
          h('path', { key: 'stem', d: 'M12 3v9' }),
          h('path', { key: 'arc', d: 'M6.6 6.6a9 9 0 1 0 12.8 0' }),
        ])

        /* ------------------------------------------------------------------ *
         * 样式
         * ------------------------------------------------------------------ */

        function iconButtonStyle(hover, disabled) {
          return {
            width: SIZE,
            height: SIZE,
            flex: 'none',
            padding: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: 'none',
            borderRadius: '6px',
            background: hover && !disabled ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            cursor: disabled ? 'default' : 'pointer',
            opacity: disabled ? 0.5 : 1,
            WebkitAppRegion: 'no-drag',
          }
        }

        /* ------------------------------------------------------------------ *
         * 小组件
         * ------------------------------------------------------------------ */

        /** 按钮下方的小提示框：悬停或键盘聚焦时出现，纯装饰，不挡鼠标。 */
        function tipStyle(visible) {
          return {
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: '50%',
            transform: 'translateX(-50%)',
            whiteSpace: 'nowrap',
            padding: '2px 7px',
            borderRadius: 4,
            background: 'rgba(20,20,22,.88)',
            color: '#fff',
            fontSize: 11,
            lineHeight: '16px',
            letterSpacing: 0,
            opacity: visible ? 1 : 0,
            transition: 'opacity 120ms ease',
            pointerEvents: 'none',
            zIndex: 140,
            WebkitAppRegion: 'no-drag',
          }
        }

        function IconButton(props) {
          var hoverState = useState(false)
          var hover = hoverState[0]
          var setHover = hoverState[1]
          var focusState = useState(false)
          var focus = focusState[0]
          var setFocus = focusState[1]
          var disabled = props.disabled === true
          var tip = typeof props.tip === 'string' ? props.tip : ''
          return h(
            'div',
            { style: { position: 'relative', display: 'inline-flex', flex: 'none' } },
            h(
              'button',
              {
                type: 'button',
                'aria-label': props.label,
                disabled: disabled,
                onClick: props.onClick,
                onMouseEnter: function () { setHover(true) },
                onMouseLeave: function () { setHover(false) },
                onFocus: function () { setFocus(true) },
                onBlur: function () { setFocus(false) },
                style: iconButtonStyle(hover, disabled),
              },
              props.children,
            ),
            tip === ''
              ? null
              : h(
                  'span',
                  { 'aria-hidden': true, style: tipStyle(!disabled && (hover || focus)) },
                  tip,
                ),
          )
        }

        /* ------------------------------------------------------------------ *
         * 主体
         * ------------------------------------------------------------------ */

        function Controls() {
          var posState = useState(null)
          var pos = posState[0]
          var setPos = posState[1]
          // 插进侧栏标题栏时用的容器（React 渲染到这上面）。为 null 说明在用固定定位。
          var hostState = useState(null)
          var host = hostState[0]
          var setHost = hostState[1]
          var quickState = useState(quickActionsEnabled)
          var quickActionsOn = quickState[0]
          var setQuickActionsOn = quickState[1]
          useEffect(function () {
            function sync() {
              setQuickActionsOn(quickActionsEnabled())
            }
            window.addEventListener('pcr-quick-actions-changed', sync)
            return function () {
              window.removeEventListener('pcr-quick-actions-changed', sync)
            }
          }, [])

          var ctrlF5State = useState(ctrlF5RefreshEnabled)
          var ctrlF5On = ctrlF5State[0]
          var setCtrlF5On = ctrlF5State[1]
          useEffect(function () {
            function sync() {
              setCtrlF5On(ctrlF5RefreshEnabled())
            }
            window.addEventListener('pcr-ctrl-f5-refresh-changed', sync)
            return function () {
              window.removeEventListener('pcr-ctrl-f5-refresh-changed', sync)
            }
          }, [])

          // 自己的容器：量位置时要先把它藏起来，否则 elementFromPoint 命中的永远是它自己。
          var ownRef = useRef(null)

          // 摆位置。两种摆法：插进侧栏标题栏（跟着布局走），或退回固定定位（自己算坐标）。
          // 渲染路径上不允许抛错，整段包在 try 里。
          useEffect(function () {
            if (!quickActionsOn) return undefined
            var frame = 0
            var timer = 0
            var mode = 'none' // 'none' | 'strip' | 'fixed'
            var stripNode = null
            var stripHost = null
            var stripObserver = null
            var stripWatcher = null
            var alive = true

            // 探测某个坐标上已经站着谁。Windows 桌面端的标题栏上有「应用」「编辑」两个
            // 系统菜单按钮，和「收起侧边栏」挤在同一条带子里，位置是写死的，插件拿不到它们的
            // 坐标，只能反过来问页面：这个点是不是空的。
            function isOurs(node) {
              for (var n = node; n && n !== document.documentElement; n = n.parentNode) {
                if (n.nodeType !== 1) break
                if (n.getAttribute && n.getAttribute('data-pcr-character') !== null) return true
              }
              return false
            }

            function freeAt(x, y) {
              try {
                var node = document.elementFromPoint(x, y)
                if (!node) return true
                if (isOurs(node)) return true
                if (node === document.body || node === document.documentElement) return true
                var cls = node.getAttribute && node.getAttribute('class')
                // 标题栏的拖拽层不算占用，点上去是拖窗口，不抢点击
                if (cls && (cls.indexOf('topStrip') >= 0 || cls.indexOf('drag') >= 0)) return true
                return false
              } catch (ignored) {
                return true
              }
            }

            // 两个按钮并排占 left..left+ROW，四角都空才算空。
            function spotFree(left, top) {
              var mid = top + SIZE / 2
              return (
                freeAt(left + 5, mid) &&
                freeAt(left + SIZE - 5, mid) &&
                freeAt(left + SIZE + GAP + 5, mid) &&
                freeAt(left + ROW - 5, mid)
              )
            }

            // 「收起侧边栏」按钮本身。要跳过我们自己插进去的那两个，否则量着量着会量到自己身上。
            function findToggle() {
              try {
                var groups = [
                  document.querySelectorAll('[class*="topStrip"] button'),
                  document.querySelectorAll('button[class*="toggle"]'),
                ]
                for (var g = 0; g < groups.length; g += 1) {
                  var list = groups[g]
                  for (var i = 0; i < list.length; i += 1) {
                    if (!isOurs(list[i])) return list[i]
                  }
                }
                return null
              } catch (ignored) {
                return null
              }
            }

            // 那个按钮外面若是侧栏顶部的标题栏，返回它；Windows 上没有这条带子，返回 null。
            function stripOf(toggle) {
              try {
                var parent = toggle.parentNode
                if (!parent || parent.nodeType !== 1) return null
                var cls = parent.getAttribute('class') || ''
                return cls.indexOf('topStrip') >= 0 ? parent : null
              } catch (ignored) {
                return null
              }
            }

            // 侧栏收成 56px 图标栏时标题栏只剩一条缝，塞不下两个按钮：整组藏起来，
            // 展开回来再显示（ResizeObserver 会再叫一次）。
            function fitStrip() {
              if (stripHost === null || stripNode === null) return
              try {
                stripHost.style.display = stripNode.clientWidth >= MIN_STRIP ? 'inline-flex' : 'none'
              } catch (ignored) {
                // 量不到就保持现状
              }
            }

            function clearStrip() {
              if (stripObserver !== null) {
                try {
                  stripObserver.disconnect()
                } catch (ignored) {}
                stripObserver = null
              }
              if (stripWatcher !== null) {
                try {
                  stripWatcher.disconnect()
                } catch (ignored) {}
                stripWatcher = null
              }
              if (stripHost !== null && stripHost.parentNode) {
                try {
                  stripHost.parentNode.removeChild(stripHost)
                } catch (ignored) {}
              }
              stripHost = null
              stripNode = null
              if (mode === 'strip') {
                mode = 'none'
                if (alive) setHost(null)
              }
            }

            // 标题栏平时是右对齐（flex-end），全屏时改成左对齐（flex-start）。右对齐时我们插在
            // 收起按钮前面就落在它左边；左对齐时要插在它后面，否则会把官方那个按钮顶到右边去。
            function placeHost(strip, toggle) {
              if (stripHost === null) return
              try {
                var justify = ''
                try {
                  var computed = window.getComputedStyle ? window.getComputedStyle(strip) : null
                  justify = computed && computed.justifyContent ? computed.justifyContent : ''
                } catch (ignoredStyle) {
                  justify = ''
                }
                // 不同内核把「从左边开始排」报成 flex-start / start / left 都见过，都算左对齐
                var leftAligned = justify === 'flex-start' || justify === 'start' || justify === 'left'
                if (leftAligned) {
                  if (stripHost.previousSibling !== toggle) strip.insertBefore(stripHost, toggle.nextSibling)
                } else if (stripHost.nextSibling !== toggle) {
                  strip.insertBefore(stripHost, toggle)
                }
              } catch (ignored) {}
            }

            function mountStrip(strip, toggle) {
              if (mode === 'strip' && stripNode === strip && stripHost !== null) {
                fitStrip()
                return
              }
              clearStrip()
              stripHost = document.createElement('div')
              stripHost.setAttribute('data-pcr-character', 'true')
              stripHost.style.cssText =
                'display:inline-flex;align-items:center;gap:' + GAP + 'px;flex:none;margin:0 4px 0 0;pointer-events:auto'
              try {
                strip.insertBefore(stripHost, toggle)
              } catch (ignored) {
                try {
                  strip.appendChild(stripHost)
                } catch (ignoredAgain) {}
              }
              placeHost(strip, toggle)
              stripNode = strip
              mode = 'strip'
              fitStrip()
              if (typeof ResizeObserver === 'function') {
                try {
                  stripObserver = new ResizeObserver(fitStrip)
                  stripObserver.observe(strip)
                } catch (ignored) {}
              }
              // 侧栏折叠/展开时 React 会重建那一列，我们的容器可能被挤掉：盯着，掉了就插回去。
              if (typeof MutationObserver === 'function') {
                try {
                  stripWatcher = new MutationObserver(function () {
                    if (stripHost === null || stripNode === null) return
                    var live = findToggle()
                    if (stripHost.parentNode !== stripNode) {
                      try {
                        if (live && live.parentNode === stripNode) stripNode.insertBefore(stripHost, live)
                        else stripNode.appendChild(stripHost)
                      } catch (ignored) {}
                    }
                    if (live !== null && live.parentNode === stripNode) placeHost(stripNode, live)
                    fitStrip()
                  })
                  stripWatcher.observe(strip, { childList: true })
                } catch (ignored) {}
              }
              // 插进标题栏就不再用固定坐标，把旧坐标清掉
              if (alive) {
                setPos(null)
                setHost(stripHost)
              }
            }

            function measureFixed(toggle) {
              try {
                var rect = toggle.getBoundingClientRect()
                if (!rect || rect.width === 0) return
                var top = Math.round(rect.top + (rect.height - SIZE) / 2)
                var left = Math.round(rect.left - 4 - ROW)
                if (left < 8) left = Math.round(rect.right + 4)

                // Windows 桌面端的「应用」「编辑」两个菜单按钮不在页面里，是 preload 直接塞进来的
                // 固定定位元素（div[data-windows-menu]，里面是 shadow DOM），固定在标题栏左侧。
                // 拿不到它们的尺寸就没法猜，所以直接读它们的盒子，把我们排到右边去。
                var menu = document.querySelector('[data-windows-menu]')
                if (menu !== null) {
                  var menuRect = menu.getBoundingClientRect()
                  if (menuRect && menuRect.width > 0 && left < menuRect.right + 4) {
                    left = Math.round(menuRect.right + 4)
                  }
                }

                // 探测前先把自己的容器藏起来（pointer-events:none）：否则 elementFromPoint
                // 命中的是自己，会一直误判「这儿空着」，永远让不了位。
                var own = ownRef.current
                var pointerEvents = own === null ? null : own.style.pointerEvents
                if (own !== null) own.style.pointerEvents = 'none'
                try {
                  // 还是被占着就继续往右让，一次 8px，最多 400px；实在没地方就留在原位
                  // （宁可挤一点，也不要整组按钮消失）。
                  if (!spotFree(left, top)) {
                    var limit = Math.round(left + 400)
                    var shifted = left + 8
                    while (shifted <= limit && !spotFree(shifted, top)) shifted += 8
                    if (shifted <= limit) left = shifted
                  }
                } finally {
                  if (own !== null) own.style.pointerEvents = pointerEvents === null ? '' : pointerEvents
                }
                if (!alive) return
                setPos(function (previous) {
                  if (previous !== null && previous.left === left && previous.top === top) return previous
                  return { left: left, top: top }
                })
              } catch (ignored) {
                // 位置量不到就先不渲染，下一次事件会再试
              }
            }

            function sync() {
              frame = 0
              if (!alive) return
              var toggle = findToggle()
              if (toggle === null) {
                if (mode === 'strip') clearStrip()
                return
              }
              var strip = stripOf(toggle)
              if (strip !== null && createPortal !== null) {
                mountStrip(strip, toggle)
                return
              }
              if (mode === 'strip') clearStrip()
              mode = 'fixed'
              measureFixed(toggle)
            }

            function schedule() {
              if (!alive) return
              if (!frame) frame = window.requestAnimationFrame(sync)
              window.clearTimeout(timer)
              // 侧栏展开/收起有 150ms 动画，动画结束后再补量一次
              timer = window.setTimeout(sync, 300)
            }

            schedule()
            window.addEventListener('resize', schedule)
            document.addEventListener('click', schedule, true)
            document.addEventListener('transitionend', schedule, true)
            window.addEventListener('keydown', schedule, true)
            return function () {
              alive = false
              if (frame) window.cancelAnimationFrame(frame)
              window.clearTimeout(timer)
              window.removeEventListener('resize', schedule)
              document.removeEventListener('click', schedule, true)
              document.removeEventListener('transitionend', schedule, true)
              window.removeEventListener('keydown', schedule, true)
              clearStrip()
            }
          }, [quickActionsOn])

          function doRefresh() {
            reloadPage(ctrlF5On)
          }

          var pair = [
            h(
              IconButton,
              {
                label: TEXT.refreshTitle,
                tip: '刷新',
                onClick: doRefresh,
              },
              REFRESH_ICON,
            ),
          ]

          // 顶部快捷按钮默认关闭，开关在【其它小功能】页。
          if (!quickActionsOn) return null

          // 插进侧栏标题栏：位置交给 flex 排，侧栏展开/收起、窗口缩放都跟着走。
          if (host !== null && createPortal !== null) {
            return createPortal(
              h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: GAP, pointerEvents: 'auto' } }, pair),
              host,
            )
          }

          if (pos === null) return null

          return h(
            'div',
            {
              'data-pcr-character': 'true',
              ref: ownRef,
              style: {
                position: 'fixed',
                left: pos.left,
                top: pos.top,
                display: 'flex',
                alignItems: 'center',
                gap: GAP,
                pointerEvents: 'auto',
                zIndex: 100,
              },
            },
            pair,
          )
        }

        /* ------------------------------------------------------------------ *
         * 插件
         * ------------------------------------------------------------------ */

        /** 拿到 slots 服务：先试 `ctx.slots` 属性，再退回 `ctx.get('slots')`。 */
        function resolveSlots(ctx) {
          try {
            if (ctx && ctx.slots && typeof ctx.slots.register === 'function') return ctx.slots
          } catch (ignored) {
            // 属性访问抛错就往下试
          }
          try {
            if (ctx && typeof ctx.get === 'function') {
              var viaGet = ctx.get('slots')
              if (viaGet && typeof viaGet.register === 'function') return viaGet
            }
          } catch (ignored) {
            // 两种都拿不到就放弃
          }
          return null
        }

        function apply(ctx) {
          var slots = resolveSlots(ctx)
          if (slots === null) {
            console.warn('[pcr-character] the client has no slots service; nothing to render')
            return
          }

          function register() {
            return slots.register(
              { name: 'shell.overlay', id: 'pcr-quick-actions', order: 15, registrant: 'pcr-quick-actions' },
              Controls,
            )
          }

          function mount() {
            try {
              if (typeof slots.inject === 'function') slots.inject('shell.overlay', register)
              else register()
            } catch (error) {
              console.warn('[pcr-character] failed to register the quick actions overlay', error)
            }
          }

          // 宿主持有 effect 就用它登记清理函数，否则直接挂载。
          try {
            if (typeof ctx.effect === 'function') {
              ctx.effect(() => () => {
                try {
                  if (typeof slots.remove === 'function') slots.remove('shell.overlay', 'pcr-quick-actions')
                } catch (ignored) {
                  // 宿主不允许移除时忽略
                }
              }, 'pcr-character: overlay')
              ctx.effect(mount, 'pcr-character: overlay mount')
              return
            }
          } catch (error) {
            console.warn('[pcr-character] ctx.effect unavailable, mounting directly', error)
          }
          mount()
        }

      apply(ctx)
    }

    /* PCR_BOARD_BEGIN */
    // 看板桌宠：运行时、渲染核与插件壳都收进 PCR 客户端，不再单独装一个包。
    // 工厂只定义不执行：看板没打开时，下面的 spine 运行时和看板代码都不跑。
    const createBoardPlugin = function (React) {
      /* ---- spine 3.6 runtime (inlined unchanged) ---- */
var __extends=this&&this.__extends||function(){var t=Object.setPrototypeOf||{__proto__:[]}instanceof Array&&function(t,e){t.__proto__=e}||function(t,e){for(var r in e)e.hasOwnProperty(r)&&(t[r]=e[r])};return function(e,r){function n(){this.constructor=e}t(e,r),e.prototype=null===r?Object.create(r):(n.prototype=r.prototype,new n)}}(),spine;(function(t){var e=function(){function t(t,e,r){if(null==t)throw new Error("name cannot be null.");if(null==e)throw new Error("timelines cannot be null.");this.name=t,this.timelines=e,this.duration=r}return t.prototype.apply=function(t,e,r,n,i,a,o,s){if(null==t)throw new Error("skeleton cannot be null.");n&&0!=this.duration&&(r%=this.duration,e>0&&(e%=this.duration));for(var h=this.timelines,l=0,u=h.length;l<u;l++)h[l].apply(t,e,r,i,a,o,s)},t.binarySearch=function(t,e,r){void 0===r&&(r=1);var n=0,i=t.length/r-2;if(0==i)return r;for(var a=i>>>1;;){if(t[(a+1)*r]<=e?n=a+1:i=a,n==i)return(n+1)*r;a=n+i>>>1}},t.linearSearch=function(t,e,r){for(var n=0,i=t.length-r;n<=i;n+=r)if(t[n]>e)return n;return-1},t}();t.Animation=e;var r;(function(t){t[t.setup=0]="setup",t[t.current=1]="current",t[t.currentLayered=2]="currentLayered"})(r=t.MixPose||(t.MixPose={}));var n;(function(t){t[t.in=0]="in",t[t.out=1]="out"})(n=t.MixDirection||(t.MixDirection={}));var i;(function(t){t[t.rotate=0]="rotate",t[t.translate=1]="translate",t[t.scale=2]="scale",t[t.shear=3]="shear",t[t.attachment=4]="attachment",t[t.color=5]="color",t[t.deform=6]="deform",t[t.event=7]="event",t[t.drawOrder=8]="drawOrder",t[t.ikConstraint=9]="ikConstraint",t[t.transformConstraint=10]="transformConstraint",t[t.pathConstraintPosition=11]="pathConstraintPosition",t[t.pathConstraintSpacing=12]="pathConstraintSpacing",t[t.pathConstraintMix=13]="pathConstraintMix",t[t.twoColor=14]="twoColor"})(i=t.TimelineType||(t.TimelineType={}));var a=function(){function e(r){if(r<=0)throw new Error("frameCount must be > 0: "+r);this.curves=t.Utils.newFloatArray((r-1)*e.BEZIER_SIZE)}return e.prototype.getFrameCount=function(){return this.curves.length/e.BEZIER_SIZE+1},e.prototype.setLinear=function(t){this.curves[t*e.BEZIER_SIZE]=e.LINEAR},e.prototype.setStepped=function(t){this.curves[t*e.BEZIER_SIZE]=e.STEPPED},e.prototype.getCurveType=function(t){var r=t*e.BEZIER_SIZE;if(r==this.curves.length)return e.LINEAR;var n=this.curves[r];return n==e.LINEAR?e.LINEAR:n==e.STEPPED?e.STEPPED:e.BEZIER},e.prototype.setCurve=function(t,r,n,i,a){var o=.03*(2*-r+i),s=.03*(2*-n+a),h=.006*(3*(r-i)+1),l=.006*(3*(n-a)+1),u=2*o+h,c=2*s+l,d=.3*r+o+.16666667*h,p=.3*n+s+.16666667*l,f=t*e.BEZIER_SIZE,v=this.curves;v[f++]=e.BEZIER;for(var M=d,g=p,m=f+e.BEZIER_SIZE-1;f<m;f+=2)v[f]=M,v[f+1]=g,d+=u,p+=c,u+=h,c+=l,M+=d,g+=p},e.prototype.getCurvePercent=function(r,n){n=t.MathUtils.clamp(n,0,1);var i=this.curves,a=r*e.BEZIER_SIZE,o=i[a];if(o==e.LINEAR)return n;if(o==e.STEPPED)return 0;a++;for(var s=0,h=a,l=a+e.BEZIER_SIZE-1;a<l;a+=2)if(s=i[a],s>=n){var u=void 0,c=void 0;return a==h?(u=0,c=0):(u=i[a-2],c=i[a-1]),c+(i[a+1]-c)*(n-u)/(s-u)}var d=i[a-1];return d+(1-d)*(n-s)/(1-s)},e.LINEAR=0,e.STEPPED=1,e.BEZIER=2,e.BEZIER_SIZE=19,e}();t.CurveTimeline=a;var o=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e<<1),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.rotate<<24)+this.boneIndex},a.prototype.setFrame=function(t,e,r){t<<=1,this.frames[t]=e,this.frames[t+a.ROTATION]=r},a.prototype.apply=function(t,n,i,o,s,h,l){var u=this.frames,c=t.bones[this.boneIndex];if(i<u[0])switch(h){case r.setup:return void(c.rotation=c.data.rotation);case r.current:var d=c.data.rotation-c.rotation;d-=360*(16384-(16384.499999999996-d/360|0)),c.rotation+=d*s}else if(i>=u[u.length-a.ENTRIES])if(h==r.setup)c.rotation=c.data.rotation+u[u.length+a.PREV_ROTATION]*s;else{var p=c.data.rotation+u[u.length+a.PREV_ROTATION]-c.rotation;p-=360*(16384-(16384.499999999996-p/360|0)),c.rotation+=p*s}else{var f=e.binarySearch(u,i,a.ENTRIES),v=u[f+a.PREV_ROTATION],M=u[f],g=this.getCurvePercent((f>>1)-1,1-(i-M)/(u[f+a.PREV_TIME]-M)),m=u[f+a.ROTATION]-v;m-=360*(16384-(16384.499999999996-m/360|0)),m=v+m*g,h==r.setup?(m-=360*(16384-(16384.499999999996-m/360|0)),c.rotation=c.data.rotation+m*s):(m=c.data.rotation+m-c.rotation,m-=360*(16384-(16384.499999999996-m/360|0)),c.rotation+=m*s)}},a.ENTRIES=2,a.PREV_TIME=-2,a.PREV_ROTATION=-1,a.ROTATION=1,a}(a);t.RotateTimeline=o;var s=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*a.ENTRIES),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.translate<<24)+this.boneIndex},a.prototype.setFrame=function(t,e,r,n){t*=a.ENTRIES,this.frames[t]=e,this.frames[t+a.X]=r,this.frames[t+a.Y]=n},a.prototype.apply=function(t,n,i,o,s,h,l){var u=this.frames,c=t.bones[this.boneIndex];if(i<u[0])switch(h){case r.setup:return c.x=c.data.x,void(c.y=c.data.y);case r.current:c.x+=(c.data.x-c.x)*s,c.y+=(c.data.y-c.y)*s}else{var d=0,p=0;if(i>=u[u.length-a.ENTRIES])d=u[u.length+a.PREV_X],p=u[u.length+a.PREV_Y];else{var f=e.binarySearch(u,i,a.ENTRIES);d=u[f+a.PREV_X],p=u[f+a.PREV_Y];var v=u[f],M=this.getCurvePercent(f/a.ENTRIES-1,1-(i-v)/(u[f+a.PREV_TIME]-v));d+=(u[f+a.X]-d)*M,p+=(u[f+a.Y]-p)*M}h==r.setup?(c.x=c.data.x+d*s,c.y=c.data.y+p*s):(c.x+=(c.data.x+d-c.x)*s,c.y+=(c.data.y+p-c.y)*s)}},a.ENTRIES=3,a.PREV_TIME=-3,a.PREV_X=-2,a.PREV_Y=-1,a.X=1,a.Y=2,a}(a);t.TranslateTimeline=s;var h=function(a){function o(t){return a.call(this,t)||this}return __extends(o,a),o.prototype.getPropertyId=function(){return(i.scale<<24)+this.boneIndex},o.prototype.apply=function(i,a,s,h,l,u,c){var d=this.frames,p=i.bones[this.boneIndex];if(s<d[0])switch(u){case r.setup:return p.scaleX=p.data.scaleX,void(p.scaleY=p.data.scaleY);case r.current:p.scaleX+=(p.data.scaleX-p.scaleX)*l,p.scaleY+=(p.data.scaleY-p.scaleY)*l}else{var f=0,v=0;if(s>=d[d.length-o.ENTRIES])f=d[d.length+o.PREV_X]*p.data.scaleX,v=d[d.length+o.PREV_Y]*p.data.scaleY;else{var M=e.binarySearch(d,s,o.ENTRIES);f=d[M+o.PREV_X],v=d[M+o.PREV_Y];var g=d[M],m=this.getCurvePercent(M/o.ENTRIES-1,1-(s-g)/(d[M+o.PREV_TIME]-g));f=(f+(d[M+o.X]-f)*m)*p.data.scaleX,v=(v+(d[M+o.Y]-v)*m)*p.data.scaleY}if(1==l)p.scaleX=f,p.scaleY=v;else{var y=0,x=0;u==r.setup?(y=p.data.scaleX,x=p.data.scaleY):(y=p.scaleX,x=p.scaleY),c==n.out?(f=Math.abs(f)*t.MathUtils.signum(y),v=Math.abs(v)*t.MathUtils.signum(x)):(y=Math.abs(y)*t.MathUtils.signum(f),x=Math.abs(x)*t.MathUtils.signum(v)),p.scaleX=y+(f-y)*l,p.scaleY=x+(v-x)*l}}},o}(s);t.ScaleTimeline=h;var l=function(t){function n(e){return t.call(this,e)||this}return __extends(n,t),n.prototype.getPropertyId=function(){return(i.shear<<24)+this.boneIndex},n.prototype.apply=function(t,i,a,o,s,h,l){var u=this.frames,c=t.bones[this.boneIndex];if(a<u[0])switch(h){case r.setup:return c.shearX=c.data.shearX,void(c.shearY=c.data.shearY);case r.current:c.shearX+=(c.data.shearX-c.shearX)*s,c.shearY+=(c.data.shearY-c.shearY)*s}else{var d=0,p=0;if(a>=u[u.length-n.ENTRIES])d=u[u.length+n.PREV_X],p=u[u.length+n.PREV_Y];else{var f=e.binarySearch(u,a,n.ENTRIES);d=u[f+n.PREV_X],p=u[f+n.PREV_Y];var v=u[f],M=this.getCurvePercent(f/n.ENTRIES-1,1-(a-v)/(u[f+n.PREV_TIME]-v));d+=(u[f+n.X]-d)*M,p+=(u[f+n.Y]-p)*M}h==r.setup?(c.shearX=c.data.shearX+d*s,c.shearY=c.data.shearY+p*s):(c.shearX+=(c.data.shearX+d-c.shearX)*s,c.shearY+=(c.data.shearY+p-c.shearY)*s)}},n}(s);t.ShearTimeline=l;var u=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*a.ENTRIES),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.color<<24)+this.slotIndex},a.prototype.setFrame=function(t,e,r,n,i,o){t*=a.ENTRIES,this.frames[t]=e,this.frames[t+a.R]=r,this.frames[t+a.G]=n,this.frames[t+a.B]=i,this.frames[t+a.A]=o},a.prototype.apply=function(t,n,i,o,s,h,l){var u=t.slots[this.slotIndex],c=this.frames;if(i<c[0])switch(h){case r.setup:return void u.color.setFromColor(u.data.color);case r.current:var d=u.color,p=u.data.color;d.add((p.r-d.r)*s,(p.g-d.g)*s,(p.b-d.b)*s,(p.a-d.a)*s)}else{var f=0,v=0,M=0,g=0;if(i>=c[c.length-a.ENTRIES]){var m=c.length;f=c[m+a.PREV_R],v=c[m+a.PREV_G],M=c[m+a.PREV_B],g=c[m+a.PREV_A]}else{var y=e.binarySearch(c,i,a.ENTRIES);f=c[y+a.PREV_R],v=c[y+a.PREV_G],M=c[y+a.PREV_B],g=c[y+a.PREV_A];var x=c[y],w=this.getCurvePercent(y/a.ENTRIES-1,1-(i-x)/(c[y+a.PREV_TIME]-x));f+=(c[y+a.R]-f)*w,v+=(c[y+a.G]-v)*w,M+=(c[y+a.B]-M)*w,g+=(c[y+a.A]-g)*w}if(1==s)u.color.set(f,v,M,g);else{var d=u.color;h==r.setup&&d.setFromColor(u.data.color),d.add((f-d.r)*s,(v-d.g)*s,(M-d.b)*s,(g-d.a)*s)}}},a.ENTRIES=5,a.PREV_TIME=-5,a.PREV_R=-4,a.PREV_G=-3,a.PREV_B=-2,a.PREV_A=-1,a.R=1,a.G=2,a.B=3,a.A=4,a}(a);t.ColorTimeline=u;var c=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*a.ENTRIES),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.twoColor<<24)+this.slotIndex},a.prototype.setFrame=function(t,e,r,n,i,o,s,h,l){t*=a.ENTRIES,this.frames[t]=e,this.frames[t+a.R]=r,this.frames[t+a.G]=n,this.frames[t+a.B]=i,this.frames[t+a.A]=o,this.frames[t+a.R2]=s,this.frames[t+a.G2]=h,this.frames[t+a.B2]=l},a.prototype.apply=function(t,n,i,o,s,h,l){var u=t.slots[this.slotIndex],c=this.frames;if(i<c[0])switch(h){case r.setup:return u.color.setFromColor(u.data.color),void u.darkColor.setFromColor(u.data.darkColor);case r.current:var d=u.color,p=u.darkColor,f=u.data.color,v=u.data.darkColor;d.add((f.r-d.r)*s,(f.g-d.g)*s,(f.b-d.b)*s,(f.a-d.a)*s),p.add((v.r-p.r)*s,(v.g-p.g)*s,(v.b-p.b)*s,0)}else{var M=0,g=0,m=0,y=0,x=0,w=0,A=0;if(i>=c[c.length-a.ENTRIES]){var T=c.length;M=c[T+a.PREV_R],g=c[T+a.PREV_G],m=c[T+a.PREV_B],y=c[T+a.PREV_A],x=c[T+a.PREV_R2],w=c[T+a.PREV_G2],A=c[T+a.PREV_B2]}else{var E=e.binarySearch(c,i,a.ENTRIES);M=c[E+a.PREV_R],g=c[E+a.PREV_G],m=c[E+a.PREV_B],y=c[E+a.PREV_A],x=c[E+a.PREV_R2],w=c[E+a.PREV_G2],A=c[E+a.PREV_B2];var b=c[E],C=this.getCurvePercent(E/a.ENTRIES-1,1-(i-b)/(c[E+a.PREV_TIME]-b));M+=(c[E+a.R]-M)*C,g+=(c[E+a.G]-g)*C,m+=(c[E+a.B]-m)*C,y+=(c[E+a.A]-y)*C,x+=(c[E+a.R2]-x)*C,w+=(c[E+a.G2]-w)*C,A+=(c[E+a.B2]-A)*C}if(1==s)u.color.set(M,g,m,y),u.darkColor.set(x,w,A,1);else{var d=u.color,p=u.darkColor;h==r.setup&&(d.setFromColor(u.data.color),p.setFromColor(u.data.darkColor)),d.add((M-d.r)*s,(g-d.g)*s,(m-d.b)*s,(y-d.a)*s),p.add((x-p.r)*s,(w-p.g)*s,(A-p.b)*s,0)}}},a.ENTRIES=8,a.PREV_TIME=-8,a.PREV_R=-7,a.PREV_G=-6,a.PREV_B=-5,a.PREV_A=-4,a.PREV_R2=-3,a.PREV_G2=-2,a.PREV_B2=-1,a.R=1,a.G=2,a.B=3,a.A=4,a.R2=5,a.G2=6,a.B2=7,a}(a);t.TwoColorTimeline=c;var d=function(){function a(e){this.frames=t.Utils.newFloatArray(e),this.attachmentNames=new Array(e)}return a.prototype.getPropertyId=function(){return(i.attachment<<24)+this.slotIndex},a.prototype.getFrameCount=function(){return this.frames.length},a.prototype.setFrame=function(t,e,r){this.frames[t]=e,this.attachmentNames[t]=r},a.prototype.apply=function(t,i,a,o,s,h,l){var u=t.slots[this.slotIndex];if(l==n.out&&h==r.setup){var c=u.data.attachmentName;return void u.setAttachment(null==c?null:t.getAttachment(this.slotIndex,c))}var d=this.frames;if(a<d[0]){if(h==r.setup){var p=u.data.attachmentName;u.setAttachment(null==p?null:t.getAttachment(this.slotIndex,p))}}else{var f=0;f=a>=d[d.length-1]?d.length-1:e.binarySearch(d,a,1)-1;var v=this.attachmentNames[f];t.slots[this.slotIndex].setAttachment(null==v?null:t.getAttachment(this.slotIndex,v))}},a}();t.AttachmentTimeline=d;var p=null,f=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e),r.frameVertices=new Array(e),null==p&&(p=t.Utils.newFloatArray(64)),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.deform<<27)+ +this.attachment.id+this.slotIndex},a.prototype.setFrame=function(t,e,r){this.frames[t]=e,this.frameVertices[t]=r},a.prototype.apply=function(n,i,a,o,s,h,l){var u=n.slots[this.slotIndex],c=u.getAttachment();if(c instanceof t.VertexAttachment&&c.applyDeform(this.attachment)){var d=u.attachmentVertices;0==d.length&&(s=1);var p=this.frameVertices,f=p[0].length,v=this.frames;if(a<v[0]){var M=c;switch(h){case r.setup:return void(d.length=0);case r.current:if(1==s){d.length=0;break}var g=t.Utils.setArraySize(d,f);if(null==M.bones)for(var m=M.vertices,y=0;y<f;y++)g[y]+=(m[y]-g[y])*s;else{s=1-s;for(var y=0;y<f;y++)g[y]*=s}}}else{var x=t.Utils.setArraySize(d,f);if(a>=v[v.length-1]){var w=p[v.length-1];if(1==s)t.Utils.arrayCopy(w,0,x,0,f);else if(h==r.setup){var M=c;if(null==M.bones)for(var A=M.vertices,T=0;T<f;T++){var E=A[T];x[T]=E+(w[T]-E)*s}else for(var b=0;b<f;b++)x[b]=w[b]*s}else for(var C=0;C<f;C++)x[C]+=(w[C]-x[C])*s}else{var R=e.binarySearch(v,a),I=p[R-1],S=p[R],P=v[R],V=this.getCurvePercent(R-1,1-(a-P)/(v[R-1]-P));if(1==s)for(var F=0;F<f;F++){var L=I[F];x[F]=L+(S[F]-L)*V}else if(h==r.setup){var M=c;if(null==M.bones)for(var _=M.vertices,k=0;k<f;k++){var L=I[k],E=_[k];x[k]=E+(L+(S[k]-L)*V-E)*s}else for(var N=0;N<f;N++){var L=I[N];x[N]=(L+(S[N]-L)*V)*s}}else for(var D=0;D<f;D++){var L=I[D];x[D]+=(L+(S[D]-L)*V-x[D])*s}}}}},a}(a);t.DeformTimeline=f;var v=function(){function r(e){this.frames=t.Utils.newFloatArray(e),this.events=new Array(e)}return r.prototype.getPropertyId=function(){return i.event<<24},r.prototype.getFrameCount=function(){return this.frames.length},r.prototype.setFrame=function(t,e){this.frames[t]=e.time,this.events[t]=e},r.prototype.apply=function(t,r,n,i,a,o,s){if(null!=i){var h=this.frames,l=this.frames.length;if(r>n)this.apply(t,r,Number.MAX_VALUE,i,a,o,s),r=-1;else if(r>=h[l-1])return;if(!(n<h[0])){var u=0;if(r<h[0])u=0;else{u=e.binarySearch(h,r);for(var c=h[u];u>0&&h[u-1]==c;)u--}for(;u<l&&n>=h[u];u++)i.push(this.events[u])}}},r}();t.EventTimeline=v;var M=function(){function a(e){this.frames=t.Utils.newFloatArray(e),this.drawOrders=new Array(e)}return a.prototype.getPropertyId=function(){return i.drawOrder<<24},a.prototype.getFrameCount=function(){return this.frames.length},a.prototype.setFrame=function(t,e,r){this.frames[t]=e,this.drawOrders[t]=r},a.prototype.apply=function(i,a,o,s,h,l,u){var c=i.drawOrder,d=i.slots;if(u==n.out&&l==r.setup)return void t.Utils.arrayCopy(i.slots,0,i.drawOrder,0,i.slots.length);var p=this.frames;if(o<p[0])return void(l==r.setup&&t.Utils.arrayCopy(i.slots,0,i.drawOrder,0,i.slots.length));var f=0;f=o>=p[p.length-1]?p.length-1:e.binarySearch(p,o)-1;var v=this.drawOrders[f];if(null==v)t.Utils.arrayCopy(d,0,c,0,d.length);else for(var M=0,g=v.length;M<g;M++)c[M]=d[v[M]]},a}();t.DrawOrderTimeline=M;var g=function(a){function o(e){var r=a.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*o.ENTRIES),r}return __extends(o,a),o.prototype.getPropertyId=function(){return(i.ikConstraint<<24)+this.ikConstraintIndex},o.prototype.setFrame=function(t,e,r,n){t*=o.ENTRIES,this.frames[t]=e,this.frames[t+o.MIX]=r,this.frames[t+o.BEND_DIRECTION]=n},o.prototype.apply=function(t,i,a,s,h,l,u){var c=this.frames,d=t.ikConstraints[this.ikConstraintIndex];if(a<c[0])switch(l){case r.setup:return d.mix=d.data.mix,void(d.bendDirection=d.data.bendDirection);case r.current:d.mix+=(d.data.mix-d.mix)*h,d.bendDirection=d.data.bendDirection}else{if(a>=c[c.length-o.ENTRIES])return void(l==r.setup?(d.mix=d.data.mix+(c[c.length+o.PREV_MIX]-d.data.mix)*h,d.bendDirection=u==n.out?d.data.bendDirection:c[c.length+o.PREV_BEND_DIRECTION]):(d.mix+=(c[c.length+o.PREV_MIX]-d.mix)*h,u==n.in&&(d.bendDirection=c[c.length+o.PREV_BEND_DIRECTION])));var p=e.binarySearch(c,a,o.ENTRIES),f=c[p+o.PREV_MIX],v=c[p],M=this.getCurvePercent(p/o.ENTRIES-1,1-(a-v)/(c[p+o.PREV_TIME]-v));l==r.setup?(d.mix=d.data.mix+(f+(c[p+o.MIX]-f)*M-d.data.mix)*h,d.bendDirection=u==n.out?d.data.bendDirection:c[p+o.PREV_BEND_DIRECTION]):(d.mix+=(f+(c[p+o.MIX]-f)*M-d.mix)*h,u==n.in&&(d.bendDirection=c[p+o.PREV_BEND_DIRECTION]))}},o.ENTRIES=3,o.PREV_TIME=-3,o.PREV_MIX=-2,o.PREV_BEND_DIRECTION=-1,o.MIX=1,o.BEND_DIRECTION=2,o}(a);t.IkConstraintTimeline=g;var m=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*a.ENTRIES),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.transformConstraint<<24)+this.transformConstraintIndex},a.prototype.setFrame=function(t,e,r,n,i,o){t*=a.ENTRIES,this.frames[t]=e,this.frames[t+a.ROTATE]=r,this.frames[t+a.TRANSLATE]=n,this.frames[t+a.SCALE]=i,this.frames[t+a.SHEAR]=o},a.prototype.apply=function(t,n,i,o,s,h,l){var u=this.frames,c=t.transformConstraints[this.transformConstraintIndex];if(i<u[0]){var d=c.data;switch(h){case r.setup:return c.rotateMix=d.rotateMix,c.translateMix=d.translateMix,c.scaleMix=d.scaleMix,void(c.shearMix=d.shearMix);case r.current:c.rotateMix+=(d.rotateMix-c.rotateMix)*s,c.translateMix+=(d.translateMix-c.translateMix)*s,c.scaleMix+=(d.scaleMix-c.scaleMix)*s,c.shearMix+=(d.shearMix-c.shearMix)*s}}else{var p=0,f=0,v=0,M=0;if(i>=u[u.length-a.ENTRIES]){var g=u.length;p=u[g+a.PREV_ROTATE],f=u[g+a.PREV_TRANSLATE],v=u[g+a.PREV_SCALE],M=u[g+a.PREV_SHEAR]}else{var m=e.binarySearch(u,i,a.ENTRIES);p=u[m+a.PREV_ROTATE],f=u[m+a.PREV_TRANSLATE],v=u[m+a.PREV_SCALE],M=u[m+a.PREV_SHEAR];var y=u[m],x=this.getCurvePercent(m/a.ENTRIES-1,1-(i-y)/(u[m+a.PREV_TIME]-y));p+=(u[m+a.ROTATE]-p)*x,f+=(u[m+a.TRANSLATE]-f)*x,v+=(u[m+a.SCALE]-v)*x,M+=(u[m+a.SHEAR]-M)*x}if(h==r.setup){var d=c.data;c.rotateMix=d.rotateMix+(p-d.rotateMix)*s,c.translateMix=d.translateMix+(f-d.translateMix)*s,c.scaleMix=d.scaleMix+(v-d.scaleMix)*s,c.shearMix=d.shearMix+(M-d.shearMix)*s}else c.rotateMix+=(p-c.rotateMix)*s,c.translateMix+=(f-c.translateMix)*s,c.scaleMix+=(v-c.scaleMix)*s,c.shearMix+=(M-c.shearMix)*s}},a.ENTRIES=5,a.PREV_TIME=-5,a.PREV_ROTATE=-4,a.PREV_TRANSLATE=-3,a.PREV_SCALE=-2,a.PREV_SHEAR=-1,a.ROTATE=1,a.TRANSLATE=2,a.SCALE=3,a.SHEAR=4,a}(a);t.TransformConstraintTimeline=m;var y=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*a.ENTRIES),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.pathConstraintPosition<<24)+this.pathConstraintIndex},a.prototype.setFrame=function(t,e,r){t*=a.ENTRIES,this.frames[t]=e,this.frames[t+a.VALUE]=r},a.prototype.apply=function(t,n,i,o,s,h,l){var u=this.frames,c=t.pathConstraints[this.pathConstraintIndex];if(i<u[0])switch(h){case r.setup:return void(c.position=c.data.position);case r.current:c.position+=(c.data.position-c.position)*s}else{var d=0;if(i>=u[u.length-a.ENTRIES])d=u[u.length+a.PREV_VALUE];else{var p=e.binarySearch(u,i,a.ENTRIES);d=u[p+a.PREV_VALUE];var f=u[p],v=this.getCurvePercent(p/a.ENTRIES-1,1-(i-f)/(u[p+a.PREV_TIME]-f));d+=(u[p+a.VALUE]-d)*v}h==r.setup?c.position=c.data.position+(d-c.data.position)*s:c.position+=(d-c.position)*s}},a.ENTRIES=2,a.PREV_TIME=-2,a.PREV_VALUE=-1,a.VALUE=1,a}(a);t.PathConstraintPositionTimeline=y;var x=function(t){function n(e){return t.call(this,e)||this}return __extends(n,t),n.prototype.getPropertyId=function(){return(i.pathConstraintSpacing<<24)+this.pathConstraintIndex},n.prototype.apply=function(t,i,a,o,s,h,l){var u=this.frames,c=t.pathConstraints[this.pathConstraintIndex];if(a<u[0])switch(h){case r.setup:return void(c.spacing=c.data.spacing);case r.current:c.spacing+=(c.data.spacing-c.spacing)*s}else{var d=0;if(a>=u[u.length-n.ENTRIES])d=u[u.length+n.PREV_VALUE];else{var p=e.binarySearch(u,a,n.ENTRIES);d=u[p+n.PREV_VALUE];var f=u[p],v=this.getCurvePercent(p/n.ENTRIES-1,1-(a-f)/(u[p+n.PREV_TIME]-f));d+=(u[p+n.VALUE]-d)*v}h==r.setup?c.spacing=c.data.spacing+(d-c.data.spacing)*s:c.spacing+=(d-c.spacing)*s}},n}(y);t.PathConstraintSpacingTimeline=x;var w=function(n){function a(e){var r=n.call(this,e)||this;return r.frames=t.Utils.newFloatArray(e*a.ENTRIES),r}return __extends(a,n),a.prototype.getPropertyId=function(){return(i.pathConstraintMix<<24)+this.pathConstraintIndex},a.prototype.setFrame=function(t,e,r,n){t*=a.ENTRIES,this.frames[t]=e,this.frames[t+a.ROTATE]=r,this.frames[t+a.TRANSLATE]=n},a.prototype.apply=function(t,n,i,o,s,h,l){var u=this.frames,c=t.pathConstraints[this.pathConstraintIndex];if(i<u[0])switch(h){case r.setup:return c.rotateMix=c.data.rotateMix,void(c.translateMix=c.data.translateMix);case r.current:c.rotateMix+=(c.data.rotateMix-c.rotateMix)*s,c.translateMix+=(c.data.translateMix-c.translateMix)*s}else{var d=0,p=0;if(i>=u[u.length-a.ENTRIES])d=u[u.length+a.PREV_ROTATE],p=u[u.length+a.PREV_TRANSLATE];else{var f=e.binarySearch(u,i,a.ENTRIES);d=u[f+a.PREV_ROTATE],p=u[f+a.PREV_TRANSLATE];var v=u[f],M=this.getCurvePercent(f/a.ENTRIES-1,1-(i-v)/(u[f+a.PREV_TIME]-v));d+=(u[f+a.ROTATE]-d)*M,p+=(u[f+a.TRANSLATE]-p)*M}h==r.setup?(c.rotateMix=c.data.rotateMix+(d-c.data.rotateMix)*s,c.translateMix=c.data.translateMix+(p-c.data.translateMix)*s):(c.rotateMix+=(d-c.rotateMix)*s,c.translateMix+=(p-c.translateMix)*s)}},a.ENTRIES=3,a.PREV_TIME=-3,a.PREV_ROTATE=-2,a.PREV_TRANSLATE=-1,a.ROTATE=1,a.TRANSLATE=2,a}(a);t.PathConstraintMixTimeline=w})(spine||(spine={}));var spine;(function(t){var e=function(){function e(e){this.tracks=new Array,this.events=new Array,this.listeners=new Array,this.queue=new n(this),this.propertyIDs=new t.IntSet,this.mixingTo=new Array,this.animationsChanged=!1,this.timeScale=1,this.trackEntryPool=new t.Pool(function(){return new r}),this.data=e}return e.prototype.update=function(t){t*=this.timeScale;for(var e=this.tracks,r=0,n=e.length;r<n;r++){var i=e[r];if(null!=i){i.animationLast=i.nextAnimationLast,i.trackLast=i.nextTrackLast;var a=t*i.timeScale;if(i.delay>0){if(i.delay-=a,i.delay>0)continue;a=-i.delay,i.delay=0}var o=i.next;if(null!=o){var s=i.trackLast-o.delay;if(s>=0){for(o.delay=0,o.trackTime=s+t*o.timeScale,i.trackTime+=a,this.setCurrent(r,o,!0);null!=o.mixingFrom;)o.mixTime+=a,o=o.mixingFrom;continue}}else if(i.trackLast>=i.trackEnd&&null==i.mixingFrom){e[r]=null,this.queue.end(i),this.disposeNext(i);continue}if(null!=i.mixingFrom&&this.updateMixingFrom(i,t)){var h=i.mixingFrom;for(i.mixingFrom=null;null!=h;)this.queue.end(h),h=h.mixingFrom}i.trackTime+=a}}this.queue.drain()},e.prototype.updateMixingFrom=function(t,e){var r=t.mixingFrom;if(null==r)return!0;var n=this.updateMixingFrom(r,e);return r.animationLast=r.nextAnimationLast,r.trackLast=r.nextTrackLast,t.mixTime>0&&(t.mixTime>=t.mixDuration||0==t.timeScale)?(0!=r.totalAlpha&&0!=t.mixDuration||(t.mixingFrom=r.mixingFrom,t.interruptAlpha=r.interruptAlpha,this.queue.end(r)),n):(r.trackTime+=e*r.timeScale,t.mixTime+=e*t.timeScale,!1)},e.prototype.apply=function(r){if(null==r)throw new Error("skeleton cannot be null.");this.animationsChanged&&this._animationsChanged();for(var n=this.events,i=this.tracks,a=!1,o=0,s=i.length;o<s;o++){var h=i[o];if(!(null==h||h.delay>0)){a=!0;var l=0==o?t.MixPose.current:t.MixPose.currentLayered,u=h.alpha;null!=h.mixingFrom?u*=this.applyMixingFrom(h,r,l):h.trackTime>=h.trackEnd&&null==h.next&&(u=0);var c=h.animationLast,d=h.getAnimationTime(),p=h.animation.timelines.length,f=h.animation.timelines;if(1==u)for(var v=0;v<p;v++)f[v].apply(r,c,d,n,1,t.MixPose.setup,t.MixDirection.in);else{var M=h.timelineData,g=0==h.timelinesRotation.length;g&&t.Utils.setArraySize(h.timelinesRotation,p<<1,null);for(var m=h.timelinesRotation,v=0;v<p;v++){var y=f[v],x=M[v]>=e.FIRST?t.MixPose.setup:l;y instanceof t.RotateTimeline?this.applyRotateTimeline(y,r,d,u,x,m,v<<1,g):(t.Utils.webkit602BugfixHelper(u,x),y.apply(r,c,d,n,u,x,t.MixDirection.in))}}this.queueEvents(h,d),n.length=0,h.nextAnimationLast=d,h.nextTrackLast=h.trackTime}}return this.queue.drain(),a},e.prototype.applyMixingFrom=function(r,n,i){var a=r.mixingFrom;null!=a.mixingFrom&&this.applyMixingFrom(a,n,i);var o=0;0==r.mixDuration?(o=1,i=t.MixPose.setup):(o=r.mixTime/r.mixDuration,o>1&&(o=1));var s=o<a.eventThreshold?this.events:null,h=o<a.attachmentThreshold,l=o<a.drawOrderThreshold,u=a.animationLast,c=a.getAnimationTime(),d=a.animation.timelines.length,p=a.animation.timelines,f=a.timelineData,v=a.timelineDipMix,M=0==a.timelinesRotation.length;M&&t.Utils.setArraySize(a.timelinesRotation,d<<1,null);var g,m=a.timelinesRotation,y=a.alpha*r.interruptAlpha,x=y*(1-o),w=0;a.totalAlpha=0;for(var A=0;A<d;A++){var T=p[A];switch(f[A]){case e.SUBSEQUENT:if(!h&&T instanceof t.AttachmentTimeline)continue;if(!l&&T instanceof t.DrawOrderTimeline)continue;g=i,w=x;break;case e.FIRST:g=t.MixPose.setup,w=x;break;case e.DIP:g=t.MixPose.setup,w=y;break;default:g=t.MixPose.setup,w=y;var E=v[A];w*=Math.max(0,1-E.mixTime/E.mixDuration)}a.totalAlpha+=w,T instanceof t.RotateTimeline?this.applyRotateTimeline(T,n,c,w,g,m,A<<1,M):(t.Utils.webkit602BugfixHelper(w,g),T.apply(n,u,c,s,w,g,t.MixDirection.out))}return r.mixDuration>0&&this.queueEvents(a,c),this.events.length=0,a.nextAnimationLast=c,a.nextTrackLast=a.trackTime,o},e.prototype.applyRotateTimeline=function(e,r,n,i,a,o,s,h){if(h&&(o[s]=0),1==i)return void e.apply(r,0,n,null,1,a,t.MixDirection.in);var l=e,u=l.frames,c=r.bones[l.boneIndex];if(n<u[0])return void(a==t.MixPose.setup&&(c.rotation=c.data.rotation));var d=0;if(n>=u[u.length-t.RotateTimeline.ENTRIES])d=c.data.rotation+u[u.length+t.RotateTimeline.PREV_ROTATION];else{var p=t.Animation.binarySearch(u,n,t.RotateTimeline.ENTRIES),f=u[p+t.RotateTimeline.PREV_ROTATION],v=u[p],M=l.getCurvePercent((p>>1)-1,1-(n-v)/(u[p+t.RotateTimeline.PREV_TIME]-v));d=u[p+t.RotateTimeline.ROTATION]-f,d-=360*(16384-(16384.499999999996-d/360|0)),d=f+d*M+c.data.rotation,d-=360*(16384-(16384.499999999996-d/360|0))}var g=a==t.MixPose.setup?c.data.rotation:c.rotation,m=0,y=d-g;if(0==y)m=o[s];else{y-=360*(16384-(16384.499999999996-y/360|0));var x=0,w=0;h?(x=0,w=y):(x=o[s],w=o[s+1]);var A=y>0,T=x>=0;t.MathUtils.signum(w)!=t.MathUtils.signum(y)&&Math.abs(w)<=90&&(Math.abs(x)>180&&(x+=360*t.MathUtils.signum(x)),T=A),m=y+x-x%360,T!=A&&(m+=360*t.MathUtils.signum(x)),o[s]=m}o[s+1]=y,g+=m*i,c.rotation=g-360*(16384-(16384.499999999996-g/360|0))},e.prototype.queueEvents=function(t,e){for(var r=t.animationStart,n=t.animationEnd,i=n-r,a=t.trackLast%i,o=this.events,s=0,h=o.length;s<h;s++){var l=o[s];if(l.time<a)break;l.time>n||this.queue.event(t,l)}var u=!1;for(u=t.loop?0==i||a>t.trackTime%i:e>=n&&t.animationLast<n,u&&this.queue.complete(t);s<h;s++){var c=o[s];c.time<r||this.queue.event(t,o[s])}},e.prototype.clearTracks=function(){var t=this.queue.drainDisabled;this.queue.drainDisabled=!0;for(var e=0,r=this.tracks.length;e<r;e++)this.clearTrack(e);this.tracks.length=0,this.queue.drainDisabled=t,this.queue.drain()},e.prototype.clearTrack=function(t){if(!(t>=this.tracks.length)){var e=this.tracks[t];if(null!=e){this.queue.end(e),this.disposeNext(e);for(var r=e;;){var n=r.mixingFrom;if(null==n)break;this.queue.end(n),r.mixingFrom=null,r=n}this.tracks[e.trackIndex]=null,this.queue.drain()}}},e.prototype.setCurrent=function(t,e,r){var n=this.expandToIndex(t);this.tracks[t]=e,null!=n&&(r&&this.queue.interrupt(n),e.mixingFrom=n,e.mixTime=0,null!=n.mixingFrom&&n.mixDuration>0&&(e.interruptAlpha*=Math.min(1,n.mixTime/n.mixDuration)),n.timelinesRotation.length=0),this.queue.start(e)},e.prototype.setAnimation=function(t,e,r){var n=this.data.skeletonData.findAnimation(e);if(null==n)throw new Error("Animation not found: "+e);return this.setAnimationWith(t,n,r)},e.prototype.setAnimationWith=function(t,e,r){if(null==e)throw new Error("animation cannot be null.");var n=!0,i=this.expandToIndex(t);null!=i&&(i.nextTrackLast==-1?(this.tracks[t]=i.mixingFrom,this.queue.interrupt(i),this.queue.end(i),this.disposeNext(i),i=i.mixingFrom,n=!1):this.disposeNext(i));var a=this.trackEntry(t,e,r,i);return this.setCurrent(t,a,n),this.queue.drain(),a},e.prototype.addAnimation=function(t,e,r,n){var i=this.data.skeletonData.findAnimation(e);if(null==i)throw new Error("Animation not found: "+e);return this.addAnimationWith(t,i,r,n)},e.prototype.addAnimationWith=function(t,e,r,n){if(null==e)throw new Error("animation cannot be null.");var i=this.expandToIndex(t);if(null!=i)for(;null!=i.next;)i=i.next;var a=this.trackEntry(t,e,r,i);if(null==i)this.setCurrent(t,a,!0),this.queue.drain();else if(i.next=a,n<=0){var o=i.animationEnd-i.animationStart;0!=o?(n+=i.loop?o*(1+(i.trackTime/o|0)):o,n-=this.data.getMix(i.animation,e)):n=0}return a.delay=n,a},e.prototype.setEmptyAnimation=function(t,r){var n=this.setAnimationWith(t,e.emptyAnimation,!1);return n.mixDuration=r,n.trackEnd=r,n},e.prototype.addEmptyAnimation=function(t,r,n){n<=0&&(n-=r);var i=this.addAnimationWith(t,e.emptyAnimation,!1,n);return i.mixDuration=r,i.trackEnd=r,i},e.prototype.setEmptyAnimations=function(t){var e=this.queue.drainDisabled;this.queue.drainDisabled=!0;for(var r=0,n=this.tracks.length;r<n;r++){var i=this.tracks[r];null!=i&&this.setEmptyAnimation(i.trackIndex,t)}this.queue.drainDisabled=e,this.queue.drain()},e.prototype.expandToIndex=function(e){return e<this.tracks.length?this.tracks[e]:(t.Utils.ensureArrayCapacity(this.tracks,e-this.tracks.length+1,null),this.tracks.length=e+1,null)},e.prototype.trackEntry=function(t,e,r,n){var i=this.trackEntryPool.obtain();return i.trackIndex=t,i.animation=e,i.loop=r,i.eventThreshold=0,i.attachmentThreshold=0,i.drawOrderThreshold=0,i.animationStart=0,i.animationEnd=e.duration,i.animationLast=-1,i.nextAnimationLast=-1,i.delay=0,i.trackTime=0,i.trackLast=-1,i.nextTrackLast=-1,i.trackEnd=Number.MAX_VALUE,i.timeScale=1,i.alpha=1,i.interruptAlpha=1,i.mixTime=0,i.mixDuration=null==n?0:this.data.getMix(n.animation,e),i},e.prototype.disposeNext=function(t){for(var e=t.next;null!=e;)this.queue.dispose(e),e=e.next;t.next=null},e.prototype._animationsChanged=function(){this.animationsChanged=!1;var t=this.propertyIDs;t.clear();for(var e=this.mixingTo,r=0,n=this.tracks.length;r<n;r++){var i=this.tracks[r];null!=i&&i.setTimelineData(null,e,t)}},e.prototype.getCurrent=function(t){return t>=this.tracks.length?null:this.tracks[t]},e.prototype.addListener=function(t){if(null==t)throw new Error("listener cannot be null.");this.listeners.push(t)},e.prototype.removeListener=function(t){var e=this.listeners.indexOf(t);e>=0&&this.listeners.splice(e,1)},e.prototype.clearListeners=function(){this.listeners.length=0},e.prototype.clearListenerNotifications=function(){this.queue.clear()},e.emptyAnimation=new t.Animation("<empty>",[],0),e.SUBSEQUENT=0,e.FIRST=1,e.DIP=2,e.DIP_MIX=3,e}();t.AnimationState=e;var r=function(){function r(){this.timelineData=new Array,this.timelineDipMix=new Array,this.timelinesRotation=new Array}return r.prototype.reset=function(){this.next=null,this.mixingFrom=null,this.animation=null,this.listener=null,this.timelineData.length=0,this.timelineDipMix.length=0,this.timelinesRotation.length=0},r.prototype.setTimelineData=function(r,n,i){null!=r&&n.push(r);var a=null!=this.mixingFrom?this.mixingFrom.setTimelineData(this,n,i):this;null!=r&&n.pop();var o=n,s=n.length-1,h=this.animation.timelines,l=this.animation.timelines.length,u=t.Utils.setArraySize(this.timelineData,l);this.timelineDipMix.length=0;var c=t.Utils.setArraySize(this.timelineDipMix,l);t:for(var d=0;d<l;d++){var p=h[d].getPropertyId();if(i.add(p))if(null!=r&&r.hasTimeline(p)){for(var f=s;f>=0;f--){var v=o[f];if(!v.hasTimeline(p)&&v.mixDuration>0){u[d]=e.DIP_MIX,c[d]=v;continue t}}u[d]=e.DIP}else u[d]=e.FIRST;else u[d]=e.SUBSEQUENT}return a},r.prototype.hasTimeline=function(t){for(var e=this.animation.timelines,r=0,n=e.length;r<n;r++)if(e[r].getPropertyId()==t)return!0;return!1},r.prototype.getAnimationTime=function(){if(this.loop){var t=this.animationEnd-this.animationStart;return 0==t?this.animationStart:this.trackTime%t+this.animationStart}return Math.min(this.trackTime+this.animationStart,this.animationEnd)},r.prototype.setAnimationLast=function(t){this.animationLast=t,this.nextAnimationLast=t},r.prototype.isComplete=function(){return this.trackTime>=this.animationEnd-this.animationStart},r.prototype.resetRotationDirections=function(){this.timelinesRotation.length=0},r}();t.TrackEntry=r;var n=function(){function t(t){this.objects=[],this.drainDisabled=!1,this.animState=t}return t.prototype.start=function(t){this.objects.push(i.start),this.objects.push(t),this.animState.animationsChanged=!0},t.prototype.interrupt=function(t){this.objects.push(i.interrupt),this.objects.push(t)},t.prototype.end=function(t){this.objects.push(i.end),this.objects.push(t),this.animState.animationsChanged=!0;
},t.prototype.dispose=function(t){this.objects.push(i.dispose),this.objects.push(t)},t.prototype.complete=function(t){this.objects.push(i.complete),this.objects.push(t)},t.prototype.event=function(t,e){this.objects.push(i.event),this.objects.push(t),this.objects.push(e)},t.prototype.drain=function(){if(!this.drainDisabled){this.drainDisabled=!0;for(var t=this.objects,e=this.animState.listeners,r=0;r<t.length;r+=2){var n=t[r],a=t[r+1];switch(n){case i.start:null!=a.listener&&a.listener.start&&a.listener.start(a);for(var o=0;o<e.length;o++)e[o].start&&e[o].start(a);break;case i.interrupt:null!=a.listener&&a.listener.interrupt&&a.listener.interrupt(a);for(var o=0;o<e.length;o++)e[o].interrupt&&e[o].interrupt(a);break;case i.end:null!=a.listener&&a.listener.end&&a.listener.end(a);for(var o=0;o<e.length;o++)e[o].end&&e[o].end(a);case i.dispose:null!=a.listener&&a.listener.dispose&&a.listener.dispose(a);for(var o=0;o<e.length;o++)e[o].dispose&&e[o].dispose(a);this.animState.trackEntryPool.free(a);break;case i.complete:null!=a.listener&&a.listener.complete&&a.listener.complete(a);for(var o=0;o<e.length;o++)e[o].complete&&e[o].complete(a);break;case i.event:var s=t[r++ +2];null!=a.listener&&a.listener.event&&a.listener.event(a,s);for(var o=0;o<e.length;o++)e[o].event&&e[o].event(a,s)}}this.clear(),this.drainDisabled=!1}},t.prototype.clear=function(){this.objects.length=0},t}();t.EventQueue=n;var i;(function(t){t[t.start=0]="start",t[t.interrupt=1]="interrupt",t[t.end=2]="end",t[t.dispose=3]="dispose",t[t.complete=4]="complete",t[t.event=5]="event"})(i=t.EventType||(t.EventType={}));var a=function(){function t(){}return t.prototype.start=function(t){},t.prototype.interrupt=function(t){},t.prototype.end=function(t){},t.prototype.dispose=function(t){},t.prototype.complete=function(t){},t.prototype.event=function(t,e){},t}();t.AnimationStateAdapter2=a})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){if(this.animationToMixTime={},this.defaultMix=0,null==t)throw new Error("skeletonData cannot be null.");this.skeletonData=t}return t.prototype.setMix=function(t,e,r){var n=this.skeletonData.findAnimation(t);if(null==n)throw new Error("Animation not found: "+t);var i=this.skeletonData.findAnimation(e);if(null==i)throw new Error("Animation not found: "+e);this.setMixWith(n,i,r)},t.prototype.setMixWith=function(t,e,r){if(null==t)throw new Error("from cannot be null.");if(null==e)throw new Error("to cannot be null.");var n=t.name+"."+e.name;this.animationToMixTime[n]=r},t.prototype.getMix=function(t,e){var r=t.name+"."+e.name,n=this.animationToMixTime[r];return void 0===n?this.defaultMix:n},t}();t.AnimationStateData=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t,e){void 0===e&&(e=""),this.assets={},this.errors={},this.toLoad=0,this.loaded=0,this.textureLoader=t,this.pathPrefix=e}return e.downloadText=function(t,e,r){var n=new XMLHttpRequest;n.open("GET",t,!0),n.onload=function(){200==n.status?e(n.responseText):r(n.status,n.responseText)},n.onerror=function(){r(n.status,n.responseText)},n.send()},e.downloadBinary=function(t,e,r){var n=new XMLHttpRequest;n.open("GET",t,!0),n.responseType="arraybuffer",n.onload=function(){200==n.status?e(new Uint8Array(n.response)):r(n.status,n.responseText)},n.onerror=function(){r(n.status,n.responseText)},n.send()},e.prototype.loadText=function(t,r,n){var i=this;void 0===r&&(r=null),void 0===n&&(n=null),t=this.pathPrefix+t,this.toLoad++,e.downloadText(t,function(e){i.assets[t]=e,r&&r(t,e),i.toLoad--,i.loaded++},function(e,r){i.errors[t]="Couldn't load text "+t+": status "+status+", "+r,n&&n(t,"Couldn't load text "+t+": status "+status+", "+r),i.toLoad--,i.loaded++})},e.prototype.loadData=function(t,e,r){var n=this;void 0===e&&(e=null),void 0===r&&(r=null),t=this.pathPrefix+t,this.toLoad++;var i=new XMLHttpRequest;i.onreadystatechange=function(){i.readyState==XMLHttpRequest.DONE&&(i.status>=200&&i.status<300?(n.assets[t]=i.response,e&&e(t,i.response)):(n.errors[t]="Couldn't load text "+t+": status "+i.status+", "+i.response,r&&r(t,"Couldn't load text "+t+": status "+i.status+", "+i.response)),n.toLoad--,n.loaded++)},i.open("GET",t,!0),i.responseType="arraybuffer",i.send()},e.prototype.loadTexture=function(t,e,r){var n=this;void 0===e&&(e=null),void 0===r&&(r=null),t=this.pathPrefix+t,this.toLoad++;var i=new Image;i.crossOrigin="anonymous",i.onload=function(r){var a=n.textureLoader(i);n.assets[t]=a,n.toLoad--,n.loaded++,e&&e(t,i)},i.onerror=function(e){n.errors[t]="Couldn't load image "+t,n.toLoad--,n.loaded++,r&&r(t,"Couldn't load image "+t)},i.src=t},e.prototype.loadTextureData=function(t,e,r,n){var i=this;void 0===r&&(r=null),void 0===n&&(n=null),t=this.pathPrefix+t,this.toLoad++;var a=new Image;a.onload=function(e){var n=i.textureLoader(a);i.assets[t]=n,i.toLoad--,i.loaded++,r&&r(t,a)},a.onerror=function(e){i.errors[t]="Couldn't load image "+t,i.toLoad--,i.loaded++,n&&n(t,"Couldn't load image "+t)},a.src=e},e.prototype.loadTextureAtlas=function(r,n,i){var a=this;void 0===n&&(n=null),void 0===i&&(i=null);var o=r.lastIndexOf("/")>=0?r.substring(0,r.lastIndexOf("/")):"";r=this.pathPrefix+r,this.toLoad++,e.downloadText(r,function(e){var s={count:0},h=new Array;try{new t.TextureAtlas(e,function(e){h.push(o+"/"+e);var r=document.createElement("img");return r.width=16,r.height=16,new t.FakeTexture(r)})}catch(t){var l=t;return a.errors[r]="Couldn't load texture atlas "+r+": "+l.message,i&&i(r,"Couldn't load texture atlas "+r+": "+l.message),a.toLoad--,void a.loaded++}for(var u=function(l){var u=!1;a.loadTexture(l,function(l,c){if(s.count++,s.count==h.length)if(u)a.errors[r]="Couldn't load texture atlas page "+l+"} of atlas "+r,i&&i(r,"Couldn't load texture atlas page "+l+" of atlas "+r),a.toLoad--,a.loaded++;else try{var d=new t.TextureAtlas(e,function(t){return a.get(o+"/"+t)});a.assets[r]=d,n&&n(r,d),a.toLoad--,a.loaded++}catch(t){var p=t;a.errors[r]="Couldn't load texture atlas "+r+": "+p.message,i&&i(r,"Couldn't load texture atlas "+r+": "+p.message),a.toLoad--,a.loaded++}},function(t,e){u=!0,s.count++,s.count==h.length&&(a.errors[r]="Couldn't load texture atlas page "+t+"} of atlas "+r,i&&i(r,"Couldn't load texture atlas page "+t+" of atlas "+r),a.toLoad--,a.loaded++)})},c=0,d=h;c<d.length;c++){var p=d[c];u(p)}},function(t,e){a.errors[r]="Couldn't load texture atlas "+r+": status "+status+", "+e,i&&i(r,"Couldn't load texture atlas "+r+": status "+status+", "+e),a.toLoad--,a.loaded++})},e.prototype.get=function(t){return t=this.pathPrefix+t,this.assets[t]},e.prototype.remove=function(t){t=this.pathPrefix+t;var e=this.assets[t];e.dispose&&e.dispose(),this.assets[t]=null},e.prototype.removeAll=function(){for(var t in this.assets){var e=this.assets[t];e.dispose&&e.dispose()}this.assets={}},e.prototype.isLoadingComplete=function(){return 0==this.toLoad},e.prototype.getToLoad=function(){return this.toLoad},e.prototype.getLoaded=function(){return this.loaded},e.prototype.dispose=function(){this.removeAll()},e.prototype.hasErrors=function(){return Object.keys(this.errors).length>0},e.prototype.getErrors=function(){return this.errors},e}();t.AssetManager=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t){this.atlas=t}return e.prototype.newRegionAttachment=function(e,r,n){var i=this.atlas.findRegion(n);if(null==i)throw new Error("Region not found in atlas: "+n+" (region attachment: "+r+")");i.renderObject=i;var a=new t.RegionAttachment(r);return a.setRegion(i),a},e.prototype.newMeshAttachment=function(e,r,n){var i=this.atlas.findRegion(n);if(null==i)throw new Error("Region not found in atlas: "+n+" (mesh attachment: "+r+")");i.renderObject=i;var a=new t.MeshAttachment(r);return a.region=i,a},e.prototype.newBoundingBoxAttachment=function(e,r){return new t.BoundingBoxAttachment(r)},e.prototype.newPathAttachment=function(e,r){return new t.PathAttachment(r)},e.prototype.newPointAttachment=function(e,r){return new t.PointAttachment(r)},e.prototype.newClippingAttachment=function(e,r){return new t.ClippingAttachment(r)},e}();t.AtlasAttachmentLoader=e})(spine||(spine={}));var spine;(function(t){var e;(function(t){t[t.Normal=0]="Normal",t[t.Additive=1]="Additive",t[t.Multiply=2]="Multiply",t[t.Screen=3]="Screen"})(e=t.BlendMode||(t.BlendMode={}))})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t,e,r){if(this.children=new Array,this.x=0,this.y=0,this.rotation=0,this.scaleX=0,this.scaleY=0,this.shearX=0,this.shearY=0,this.ax=0,this.ay=0,this.arotation=0,this.ascaleX=0,this.ascaleY=0,this.ashearX=0,this.ashearY=0,this.appliedValid=!1,this.a=0,this.b=0,this.worldX=0,this.c=0,this.d=0,this.worldY=0,this.sorted=!1,null==t)throw new Error("data cannot be null.");if(null==e)throw new Error("skeleton cannot be null.");this.data=t,this.skeleton=e,this.parent=r,this.setToSetupPose()}return e.prototype.update=function(){this.updateWorldTransformWith(this.x,this.y,this.rotation,this.scaleX,this.scaleY,this.shearX,this.shearY)},e.prototype.updateWorldTransform=function(){this.updateWorldTransformWith(this.x,this.y,this.rotation,this.scaleX,this.scaleY,this.shearX,this.shearY)},e.prototype.updateWorldTransformWith=function(e,r,n,i,a,o,s){this.ax=e,this.ay=r,this.arotation=n,this.ascaleX=i,this.ascaleY=a,this.ashearX=o,this.ashearY=s,this.appliedValid=!0;var h=this.parent;if(null==h){var l=n+90+s,u=t.MathUtils.cosDeg(n+o)*i,c=t.MathUtils.cosDeg(l)*a,d=t.MathUtils.sinDeg(n+o)*i,p=t.MathUtils.sinDeg(l)*a,f=this.skeleton;return f.flipX&&(e=-e,u=-u,c=-c),f.flipY&&(r=-r,d=-d,p=-p),this.a=u,this.b=c,this.c=d,this.d=p,this.worldX=e+f.x,void(this.worldY=r+f.y)}var v=h.a,M=h.b,g=h.c,m=h.d;switch(this.worldX=v*e+M*r+h.worldX,this.worldY=g*e+m*r+h.worldY,this.data.transformMode){case t.TransformMode.Normal:var l=n+90+s,u=t.MathUtils.cosDeg(n+o)*i,c=t.MathUtils.cosDeg(l)*a,d=t.MathUtils.sinDeg(n+o)*i,p=t.MathUtils.sinDeg(l)*a;return this.a=v*u+M*d,this.b=v*c+M*p,this.c=g*u+m*d,void(this.d=g*c+m*p);case t.TransformMode.OnlyTranslation:var l=n+90+s;this.a=t.MathUtils.cosDeg(n+o)*i,this.b=t.MathUtils.cosDeg(l)*a,this.c=t.MathUtils.sinDeg(n+o)*i,this.d=t.MathUtils.sinDeg(l)*a;break;case t.TransformMode.NoRotationOrReflection:var y=v*v+g*g,x=0;y>1e-4?(y=Math.abs(v*m-M*g)/y,M=g*y,m=v*y,x=Math.atan2(g,v)*t.MathUtils.radDeg):(v=0,g=0,x=90-Math.atan2(m,M)*t.MathUtils.radDeg);var w=n+o-x,A=n+s-x+90,u=t.MathUtils.cosDeg(w)*i,c=t.MathUtils.cosDeg(A)*a,d=t.MathUtils.sinDeg(w)*i,p=t.MathUtils.sinDeg(A)*a;this.a=v*u-M*d,this.b=v*c-M*p,this.c=g*u+m*d,this.d=g*c+m*p;break;case t.TransformMode.NoScale:case t.TransformMode.NoScaleOrReflection:var T=t.MathUtils.cosDeg(n),E=t.MathUtils.sinDeg(n),b=v*T+M*E,C=g*T+m*E,y=Math.sqrt(b*b+C*C);y>1e-5&&(y=1/y),b*=y,C*=y,y=Math.sqrt(b*b+C*C);var R=Math.PI/2+Math.atan2(C,b),I=Math.cos(R)*y,S=Math.sin(R)*y,u=t.MathUtils.cosDeg(o)*i,c=t.MathUtils.cosDeg(90+s)*a,d=t.MathUtils.sinDeg(o)*i,p=t.MathUtils.sinDeg(90+s)*a;return(this.data.transformMode!=t.TransformMode.NoScaleOrReflection?v*m-M*g<0:this.skeleton.flipX!=this.skeleton.flipY)&&(I=-I,S=-S),this.a=b*u+I*d,this.b=b*c+I*p,this.c=C*u+S*d,void(this.d=C*c+S*p)}this.skeleton.flipX&&(this.a=-this.a,this.b=-this.b),this.skeleton.flipY&&(this.c=-this.c,this.d=-this.d)},e.prototype.setToSetupPose=function(){var t=this.data;this.x=t.x,this.y=t.y,this.rotation=t.rotation,this.scaleX=t.scaleX,this.scaleY=t.scaleY,this.shearX=t.shearX,this.shearY=t.shearY},e.prototype.getWorldRotationX=function(){return Math.atan2(this.c,this.a)*t.MathUtils.radDeg},e.prototype.getWorldRotationY=function(){return Math.atan2(this.d,this.b)*t.MathUtils.radDeg},e.prototype.getWorldScaleX=function(){return Math.sqrt(this.a*this.a+this.c*this.c)},e.prototype.getWorldScaleY=function(){return Math.sqrt(this.b*this.b+this.d*this.d)},e.prototype.updateAppliedTransform=function(){this.appliedValid=!0;var e=this.parent;if(null==e)return this.ax=this.worldX,this.ay=this.worldY,this.arotation=Math.atan2(this.c,this.a)*t.MathUtils.radDeg,this.ascaleX=Math.sqrt(this.a*this.a+this.c*this.c),this.ascaleY=Math.sqrt(this.b*this.b+this.d*this.d),this.ashearX=0,void(this.ashearY=Math.atan2(this.a*this.b+this.c*this.d,this.a*this.d-this.b*this.c)*t.MathUtils.radDeg);var r=e.a,n=e.b,i=e.c,a=e.d,o=1/(r*a-n*i),s=this.worldX-e.worldX,h=this.worldY-e.worldY;this.ax=s*a*o-h*n*o,this.ay=h*r*o-s*i*o;var l=o*a,u=o*r,c=o*n,d=o*i,p=l*this.a-c*this.c,f=l*this.b-c*this.d,v=u*this.c-d*this.a,M=u*this.d-d*this.b;if(this.ashearX=0,this.ascaleX=Math.sqrt(p*p+v*v),this.ascaleX>1e-4){var g=p*M-f*v;this.ascaleY=g/this.ascaleX,this.ashearY=Math.atan2(p*f+v*M,g)*t.MathUtils.radDeg,this.arotation=Math.atan2(v,p)*t.MathUtils.radDeg}else this.ascaleX=0,this.ascaleY=Math.sqrt(f*f+M*M),this.ashearY=0,this.arotation=90-Math.atan2(M,f)*t.MathUtils.radDeg},e.prototype.worldToLocal=function(t){var e=this.a,r=this.b,n=this.c,i=this.d,a=1/(e*i-r*n),o=t.x-this.worldX,s=t.y-this.worldY;return t.x=o*i*a-s*r*a,t.y=s*e*a-o*n*a,t},e.prototype.localToWorld=function(t){var e=t.x,r=t.y;return t.x=e*this.a+r*this.b+this.worldX,t.y=e*this.c+r*this.d+this.worldY,t},e.prototype.worldToLocalRotation=function(e){var r=t.MathUtils.sinDeg(e),n=t.MathUtils.cosDeg(e);return Math.atan2(this.a*r-this.c*n,this.d*n-this.b*r)*t.MathUtils.radDeg},e.prototype.localToWorldRotation=function(e){var r=t.MathUtils.sinDeg(e),n=t.MathUtils.cosDeg(e);return Math.atan2(n*this.c+r*this.d,n*this.a+r*this.b)*t.MathUtils.radDeg},e.prototype.rotateWorld=function(e){var r=this.a,n=this.b,i=this.c,a=this.d,o=t.MathUtils.cosDeg(e),s=t.MathUtils.sinDeg(e);this.a=o*r-s*i,this.b=o*n-s*a,this.c=s*r+o*i,this.d=s*n+o*a,this.appliedValid=!1},e}();t.Bone=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t,e,n){if(this.x=0,this.y=0,this.rotation=0,this.scaleX=1,this.scaleY=1,this.shearX=0,this.shearY=0,this.transformMode=r.Normal,t<0)throw new Error("index must be >= 0.");if(null==e)throw new Error("name cannot be null.");this.index=t,this.name=e,this.parent=n}return t}();t.BoneData=e;var r;(function(t){t[t.Normal=0]="Normal",t[t.OnlyTranslation=1]="OnlyTranslation",t[t.NoRotationOrReflection=2]="NoRotationOrReflection",t[t.NoScale=3]="NoScale",t[t.NoScaleOrReflection=4]="NoScaleOrReflection"})(r=t.TransformMode||(t.TransformMode={}))})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t,e){if(null==e)throw new Error("data cannot be null.");this.time=t,this.data=e}return t}();t.Event=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){this.name=t}return t}();t.EventData=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t,e){if(this.mix=1,this.bendDirection=0,null==t)throw new Error("data cannot be null.");if(null==e)throw new Error("skeleton cannot be null.");this.data=t,this.mix=t.mix,this.bendDirection=t.bendDirection,this.bones=new Array;for(var r=0;r<t.bones.length;r++)this.bones.push(e.findBone(t.bones[r].name));this.target=e.findBone(t.target.name)}return e.prototype.getOrder=function(){return this.data.order},e.prototype.apply=function(){this.update()},e.prototype.update=function(){var t=this.target,e=this.bones;switch(e.length){case 1:this.apply1(e[0],t.worldX,t.worldY,this.mix);break;case 2:this.apply2(e[0],e[1],t.worldX,t.worldY,this.bendDirection,this.mix)}},e.prototype.apply1=function(e,r,n,i){e.appliedValid||e.updateAppliedTransform();var a=e.parent,o=1/(a.a*a.d-a.b*a.c),s=r-a.worldX,h=n-a.worldY,l=(s*a.d-h*a.b)*o-e.ax,u=(h*a.a-s*a.c)*o-e.ay,c=Math.atan2(u,l)*t.MathUtils.radDeg-e.ashearX-e.arotation;e.ascaleX<0&&(c+=180),c>180?c-=360:c<-180&&(c+=360),e.updateWorldTransformWith(e.ax,e.ay,e.arotation+c*i,e.ascaleX,e.ascaleY,e.ashearX,e.ashearY)},e.prototype.apply2=function(e,r,n,i,a,o){if(0==o)return void r.updateWorldTransform();e.appliedValid||e.updateAppliedTransform(),r.appliedValid||r.updateAppliedTransform();var s=e.ax,h=e.ay,l=e.ascaleX,u=e.ascaleY,c=r.ascaleX,d=0,p=0,f=0;l<0?(l=-l,d=180,f=-1):(d=0,f=1),u<0&&(u=-u,f=-f),c<0?(c=-c,p=180):p=0;var v=r.ax,M=0,g=0,m=0,y=e.a,x=e.b,w=e.c,A=e.d,T=Math.abs(l-u)<=1e-4;T?(M=r.ay,g=y*v+x*M+e.worldX,m=w*v+A*M+e.worldY):(M=0,g=y*v+e.worldX,m=w*v+e.worldY);var E=e.parent;y=E.a,x=E.b,w=E.c,A=E.d;var b=1/(y*A-x*w),C=n-E.worldX,R=i-E.worldY,I=(C*A-R*x)*b-s,S=(R*y-C*w)*b-h;C=g-E.worldX,R=m-E.worldY;var P=(C*A-R*x)*b-s,V=(R*y-C*w)*b-h,F=Math.sqrt(P*P+V*V),L=r.data.length*c,_=0,k=0;t:if(T){L*=l;var N=(I*I+S*S-F*F-L*L)/(2*F*L);N<-1?N=-1:N>1&&(N=1),k=Math.acos(N)*a,y=F+L*N,x=L*Math.sin(k),_=Math.atan2(S*y-I*x,I*y+S*x)}else{y=l*L,x=u*L;var D=y*y,B=x*x,U=I*I+S*S,O=Math.atan2(S,I);w=B*F*F+D*U-D*B;var X=-2*B*F,Y=B-D;if(A=X*X-4*Y*w,A>=0){var W=Math.sqrt(A);X<0&&(W=-W),W=-(X+W)/2;var G=W/Y,q=w/W,z=Math.abs(G)<Math.abs(q)?G:q;if(z*z<=U){R=Math.sqrt(U-z*z)*a,_=O-Math.atan2(R,z),k=Math.atan2(R/u,(z-F)/l);break t}}var j=t.MathUtils.PI,H=F-y,Q=H*H,Z=0,K=0,J=F+y,$=J*J,tt=0;w=-y*F/(D-B),w>=-1&&w<=1&&(w=Math.acos(w),C=y*Math.cos(w)+F,R=x*Math.sin(w),A=C*C+R*R,A<Q&&(j=w,Q=A,H=C,Z=R),A>$&&(K=w,$=A,J=C,tt=R)),U<=(Q+$)/2?(_=O-Math.atan2(Z*a,H),k=j*a):(_=O-Math.atan2(tt*a,J),k=K*a)}var et=Math.atan2(M,v)*f,rt=e.arotation;_=(_-et)*t.MathUtils.radDeg+d-rt,_>180?_-=360:_<-180&&(_+=360),e.updateWorldTransformWith(s,h,rt+_*o,e.ascaleX,e.ascaleY,0,0),rt=r.arotation,k=((k+et)*t.MathUtils.radDeg-r.ashearX)*f+p-rt,k>180?k-=360:k<-180&&(k+=360),r.updateWorldTransformWith(v,M,rt+k*o,r.ascaleX,r.ascaleY,r.ashearX,r.ashearY)},e}();t.IkConstraint=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){this.order=0,this.bones=new Array,this.bendDirection=1,this.mix=1,this.name=t}return t}();t.IkConstraintData=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t,e){if(this.position=0,this.spacing=0,this.rotateMix=0,this.translateMix=0,this.spaces=new Array,this.positions=new Array,this.world=new Array,this.curves=new Array,this.lengths=new Array,this.segments=new Array,null==t)throw new Error("data cannot be null.");if(null==e)throw new Error("skeleton cannot be null.");this.data=t,this.bones=new Array;for(var r=0,n=t.bones.length;r<n;r++)this.bones.push(e.findBone(t.bones[r].name));this.target=e.findSlot(t.target.name),this.position=t.position,this.spacing=t.spacing,this.rotateMix=t.rotateMix,this.translateMix=t.translateMix}return e.prototype.apply=function(){this.update()},e.prototype.update=function(){var r=this.target.getAttachment();if(r instanceof t.PathAttachment){var n=this.rotateMix,i=this.translateMix,a=i>0,o=n>0;if(a||o){var s=this.data,h=s.spacingMode,l=h==t.SpacingMode.Length,u=s.rotateMode,c=u==t.RotateMode.Tangent,d=u==t.RotateMode.ChainScale,p=this.bones.length,f=c?p:p+1,v=this.bones,M=t.Utils.setArraySize(this.spaces,f),g=null,m=this.spacing;if(d||l){d&&(g=t.Utils.setArraySize(this.lengths,p));for(var y=0,x=f-1;y<x;){var w=v[y],A=w.data.length;if(A<e.epsilon)d&&(g[y]=0),M[++y]=0;else{var T=A*w.a,E=A*w.c,b=Math.sqrt(T*T+E*E);d&&(g[y]=b),M[++y]=(l?A+m:m)*b/A}}}else for(var y=1;y<f;y++)M[y]=m;var C=this.computeWorldPositions(r,f,c,s.positionMode==t.PositionMode.Percent,h==t.SpacingMode.Percent),R=C[0],I=C[1],S=s.offsetRotation,P=!1;if(0==S)P=u==t.RotateMode.Chain;else{P=!1;var V=this.target.bone;S*=V.a*V.d-V.b*V.c>0?t.MathUtils.degRad:-t.MathUtils.degRad}for(var y=0,V=3;y<p;y++,V+=3){var w=v[y];w.worldX+=(R-w.worldX)*i,w.worldY+=(I-w.worldY)*i;var T=C[V],E=C[V+1],F=T-R,L=E-I;if(d){var _=g[y];if(0!=_){var k=(Math.sqrt(F*F+L*L)/_-1)*n+1;w.a*=k,w.c*=k}}if(R=T,I=E,o){var N=w.a,D=w.b,B=w.c,U=w.d,O=0,X=0,Y=0;if(O=c?C[V-1]:0==M[y+1]?C[V+2]:Math.atan2(L,F),O-=Math.atan2(B,N),P){X=Math.cos(O),Y=Math.sin(O);var W=w.data.length;R+=(W*(X*N-Y*B)-F)*n,I+=(W*(Y*N+X*B)-L)*n}else O+=S;O>t.MathUtils.PI?O-=t.MathUtils.PI2:O<-t.MathUtils.PI&&(O+=t.MathUtils.PI2),O*=n,X=Math.cos(O),Y=Math.sin(O),w.a=X*N-Y*B,w.b=X*D-Y*U,w.c=Y*N+X*B,w.d=Y*D+X*U}w.appliedValid=!1}}}},e.prototype.computeWorldPositions=function(r,n,i,a,o){var s=this.target,h=this.position,l=this.spaces,u=t.Utils.setArraySize(this.positions,3*n+2),c=null,d=r.closed,p=r.worldVerticesLength,f=p/6,v=e.NONE;if(!r.constantSpeed){var M=r.lengths;f-=d?1:2;var g=M[f];if(a&&(h*=g),o)for(var m=0;m<n;m++)l[m]*=g;c=t.Utils.setArraySize(this.world,8);for(var m=0,y=0,x=0;m<n;m++,y+=3){var w=l[m];h+=w;var A=h;if(d)A%=g,A<0&&(A+=g),x=0;else{if(A<0){v!=e.BEFORE&&(v=e.BEFORE,r.computeWorldVertices(s,2,4,c,0,2)),this.addBeforePosition(A,c,0,u,y);continue}if(A>g){v!=e.AFTER&&(v=e.AFTER,r.computeWorldVertices(s,p-6,4,c,0,2)),this.addAfterPosition(A-g,c,0,u,y);continue}}for(;;x++){var T=M[x];if(!(A>T)){if(0==x)A/=T;else{var E=M[x-1];A=(A-E)/(T-E)}break}}x!=v&&(v=x,d&&x==f?(r.computeWorldVertices(s,p-4,4,c,0,2),r.computeWorldVertices(s,0,4,c,4,2)):r.computeWorldVertices(s,6*x+2,8,c,0,2)),this.addCurvePosition(A,c[0],c[1],c[2],c[3],c[4],c[5],c[6],c[7],u,y,i||m>0&&0==w)}return u}d?(p+=2,c=t.Utils.setArraySize(this.world,p),r.computeWorldVertices(s,2,p-4,c,0,2),r.computeWorldVertices(s,0,2,c,p-4,2),c[p-2]=c[0],c[p-1]=c[1]):(f--,p-=4,c=t.Utils.setArraySize(this.world,p),r.computeWorldVertices(s,2,p,c,0,2));for(var b=t.Utils.setArraySize(this.curves,f),C=0,R=c[0],I=c[1],S=0,P=0,V=0,F=0,L=0,_=0,k=0,N=0,D=0,B=0,U=0,O=0,X=0,Y=0,m=0,W=2;m<f;m++,W+=6)S=c[W],P=c[W+1],V=c[W+2],F=c[W+3],L=c[W+4],_=c[W+5],k=.1875*(R-2*S+V),N=.1875*(I-2*P+F),D=.09375*(3*(S-V)-R+L),B=.09375*(3*(P-F)-I+_),U=2*k+D,O=2*N+B,X=.75*(S-R)+k+.16666667*D,Y=.75*(P-I)+N+.16666667*B,C+=Math.sqrt(X*X+Y*Y),X+=U,Y+=O,U+=D,O+=B,C+=Math.sqrt(X*X+Y*Y),X+=U,Y+=O,C+=Math.sqrt(X*X+Y*Y),X+=U+D,Y+=O+B,C+=Math.sqrt(X*X+Y*Y),b[m]=C,R=L,I=_;if(a&&(h*=C),o)for(var m=0;m<n;m++)l[m]*=C;for(var G=this.segments,q=0,m=0,y=0,x=0,z=0;m<n;m++,y+=3){var w=l[m];h+=w;var A=h;if(d)A%=C,A<0&&(A+=C),x=0;else{if(A<0){this.addBeforePosition(A,c,0,u,y);continue}if(A>C){this.addAfterPosition(A-C,c,p-4,u,y);continue}}for(;;x++){var j=b[x];if(!(A>j)){if(0==x)A/=j;else{var E=b[x-1];A=(A-E)/(j-E)}break}}if(x!=v){v=x;var H=6*x;for(R=c[H],I=c[H+1],S=c[H+2],P=c[H+3],V=c[H+4],F=c[H+5],L=c[H+6],_=c[H+7],k=.03*(R-2*S+V),N=.03*(I-2*P+F),D=.006*(3*(S-V)-R+L),B=.006*(3*(P-F)-I+_),U=2*k+D,O=2*N+B,X=.3*(S-R)+k+.16666667*D,Y=.3*(P-I)+N+.16666667*B,q=Math.sqrt(X*X+Y*Y),G[0]=q,H=1;H<8;H++)X+=U,Y+=O,U+=D,O+=B,q+=Math.sqrt(X*X+Y*Y),G[H]=q;X+=U,Y+=O,q+=Math.sqrt(X*X+Y*Y),G[8]=q,X+=U+D,Y+=O+B,q+=Math.sqrt(X*X+Y*Y),G[9]=q,z=0}for(A*=q;;z++){var Q=G[z];if(!(A>Q)){if(0==z)A/=Q;else{var E=G[z-1];A=z+(A-E)/(Q-E)}break}}this.addCurvePosition(.1*A,R,I,S,P,V,F,L,_,u,y,i||m>0&&0==w)}return u},e.prototype.addBeforePosition=function(t,e,r,n,i){var a=e[r],o=e[r+1],s=e[r+2]-a,h=e[r+3]-o,l=Math.atan2(h,s);n[i]=a+t*Math.cos(l),n[i+1]=o+t*Math.sin(l),n[i+2]=l},e.prototype.addAfterPosition=function(t,e,r,n,i){var a=e[r+2],o=e[r+3],s=a-e[r],h=o-e[r+1],l=Math.atan2(h,s);n[i]=a+t*Math.cos(l),n[i+1]=o+t*Math.sin(l),n[i+2]=l},e.prototype.addCurvePosition=function(t,e,r,n,i,a,o,s,h,l,u,c){(0==t||isNaN(t))&&(t=1e-4);var d=t*t,p=d*t,f=1-t,v=f*f,M=v*f,g=f*t,m=3*g,y=f*m,x=m*t,w=e*M+n*y+a*x+s*p,A=r*M+i*y+o*x+h*p;l[u]=w,l[u+1]=A,c&&(l[u+2]=Math.atan2(A-(r*v+i*g*2+o*d),w-(e*v+n*g*2+a*d)))},e.prototype.getOrder=function(){return this.data.order},e.NONE=-1,e.BEFORE=-2,e.AFTER=-3,e.epsilon=1e-5,e}();t.PathConstraint=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){this.order=0,this.bones=new Array,this.name=t}return t}();t.PathConstraintData=e;var r;(function(t){t[t.Fixed=0]="Fixed",t[t.Percent=1]="Percent"})(r=t.PositionMode||(t.PositionMode={}));var n;(function(t){t[t.Length=0]="Length",t[t.Fixed=1]="Fixed",t[t.Percent=2]="Percent"})(n=t.SpacingMode||(t.SpacingMode={}));var i;(function(t){t[t.Tangent=0]="Tangent",t[t.Chain=1]="Chain",t[t.ChainScale=2]="ChainScale"})(i=t.RotateMode||(t.RotateMode={}))})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){this.toLoad=new Array,this.assets={},this.clientId=t}return t.prototype.loaded=function(){var t=0;for(var e in this.assets)t++;return t},t}(),r=function(){function t(t){void 0===t&&(t=""),this.clientAssets={},this.queuedAssets={},this.rawAssets={},this.errors={},this.pathPrefix=t}return t.prototype.queueAsset=function(t,r,n){var i=this.clientAssets[t];return null!==i&&void 0!==i||(i=new e(t),this.clientAssets[t]=i),null!==r&&(i.textureLoader=r),i.toLoad.push(n),this.queuedAssets[n]!==n&&(this.queuedAssets[n]=n,!0)},t.prototype.loadText=function(t,e){var r=this;if(e=this.pathPrefix+e,this.queueAsset(t,null,e)){var n=new XMLHttpRequest;n.onreadystatechange=function(){n.readyState==XMLHttpRequest.DONE&&(n.status>=200&&n.status<300?r.rawAssets[e]=n.responseText:r.errors[e]="Couldn't load text "+e+": status "+n.status+", "+n.responseText)},n.open("GET",e,!0),n.send()}},t.prototype.loadJson=function(t,e){var r=this;if(e=this.pathPrefix+e,this.queueAsset(t,null,e)){var n=new XMLHttpRequest;n.onreadystatechange=function(){n.readyState==XMLHttpRequest.DONE&&(n.status>=200&&n.status<300?r.rawAssets[e]=JSON.parse(n.responseText):r.errors[e]="Couldn't load text "+e+": status "+n.status+", "+n.responseText)},n.open("GET",e,!0),n.send()}},t.prototype.loadTexture=function(t,e,r){var n=this;if(r=this.pathPrefix+r,this.queueAsset(t,e,r)){var i=new Image;i.src=r,i.crossOrigin="anonymous",i.onload=function(t){n.rawAssets[r]=i},i.onerror=function(t){n.errors[r]="Couldn't load image "+r}}},t.prototype.get=function(t,e){e=this.pathPrefix+e;var r=this.clientAssets[t];return null===r||void 0===r||r.assets[e]},t.prototype.updateClientAssets=function(t){for(var e=0;e<t.toLoad.length;e++){var r=t.toLoad[e],n=t.assets[r];if(null===n||void 0===n){var i=this.rawAssets[r];if(null===i||void 0===i)continue;i instanceof HTMLImageElement?t.assets[r]=t.textureLoader(i):t.assets[r]=i}}},t.prototype.isLoadingComplete=function(t){var e=this.clientAssets[t];return null===e||void 0===e||(this.updateClientAssets(e),e.toLoad.length==e.loaded())},t.prototype.dispose=function(){},t.prototype.hasErrors=function(){return Object.keys(this.errors).length>0},t.prototype.getErrors=function(){return this.errors},t}();t.SharedAssetManager=r})(spine||(spine={}));var spine;(function(t){var e=function(){function e(e){if(this._updateCache=new Array,this.updateCacheReset=new Array,this.time=0,this.flipX=!1,this.flipY=!1,this.x=0,this.y=0,null==e)throw new Error("data cannot be null.");this.data=e,this.bones=new Array;for(var r=0;r<e.bones.length;r++){var n=e.bones[r],i=void 0;if(null==n.parent)i=new t.Bone(n,this,null);else{var a=this.bones[n.parent.index];i=new t.Bone(n,this,a),a.children.push(i)}this.bones.push(i)}this.slots=new Array,this.drawOrder=new Array;for(var r=0;r<e.slots.length;r++){var o=e.slots[r],i=this.bones[o.boneData.index],s=new t.Slot(o,i);this.slots.push(s),this.drawOrder.push(s)}this.ikConstraints=new Array;for(var r=0;r<e.ikConstraints.length;r++){var h=e.ikConstraints[r];this.ikConstraints.push(new t.IkConstraint(h,this))}this.transformConstraints=new Array;for(var r=0;r<e.transformConstraints.length;r++){var l=e.transformConstraints[r];this.transformConstraints.push(new t.TransformConstraint(l,this))}this.pathConstraints=new Array;for(var r=0;r<e.pathConstraints.length;r++){var u=e.pathConstraints[r];this.pathConstraints.push(new t.PathConstraint(u,this))}this.color=new t.Color(1,1,1,1),this.updateCache()}return e.prototype.updateCache=function(){var t=this._updateCache;t.length=0,this.updateCacheReset.length=0;for(var e=this.bones,r=0,n=e.length;r<n;r++)e[r].sorted=!1;var i=this.ikConstraints,a=this.transformConstraints,o=this.pathConstraints,s=i.length,h=a.length,l=o.length,u=s+h+l;t:for(var r=0;r<u;r++){for(var c=0;c<s;c++){var d=i[c];if(d.data.order==r){this.sortIkConstraint(d);continue t}}for(var c=0;c<h;c++){var d=a[c];if(d.data.order==r){this.sortTransformConstraint(d);continue t}}for(var c=0;c<l;c++){var d=o[c];if(d.data.order==r){this.sortPathConstraint(d);continue t}}}for(var r=0,n=e.length;r<n;r++)this.sortBone(e[r])},e.prototype.sortIkConstraint=function(t){var e=t.target;this.sortBone(e);var r=t.bones,n=r[0];if(this.sortBone(n),r.length>1){var i=r[r.length-1];this._updateCache.indexOf(i)>-1||this.updateCacheReset.push(i)}this._updateCache.push(t),this.sortReset(n.children),r[r.length-1].sorted=!0},e.prototype.sortPathConstraint=function(e){var r=e.target,n=r.data.index,i=r.bone;null!=this.skin&&this.sortPathConstraintAttachment(this.skin,n,i),null!=this.data.defaultSkin&&this.data.defaultSkin!=this.skin&&this.sortPathConstraintAttachment(this.data.defaultSkin,n,i);for(var a=0,o=this.data.skins.length;a<o;a++)this.sortPathConstraintAttachment(this.data.skins[a],n,i);var s=r.getAttachment();s instanceof t.PathAttachment&&this.sortPathConstraintAttachmentWith(s,i);for(var h=e.bones,l=h.length,a=0;a<l;a++)this.sortBone(h[a]);this._updateCache.push(e);for(var a=0;a<l;a++)this.sortReset(h[a].children);for(var a=0;a<l;a++)h[a].sorted=!0},e.prototype.sortTransformConstraint=function(t){this.sortBone(t.target);var e=t.bones,r=e.length;if(t.data.local)for(var n=0;n<r;n++){var i=e[n];this.sortBone(i.parent),this._updateCache.indexOf(i)>-1||this.updateCacheReset.push(i)}else for(var n=0;n<r;n++)this.sortBone(e[n]);this._updateCache.push(t);for(var a=0;a<r;a++)this.sortReset(e[a].children);for(var a=0;a<r;a++)e[a].sorted=!0},e.prototype.sortPathConstraintAttachment=function(t,e,r){var n=t.attachments[e];if(n)for(var i in n)this.sortPathConstraintAttachmentWith(n[i],r)},e.prototype.sortPathConstraintAttachmentWith=function(e,r){if(e instanceof t.PathAttachment){var n=e.bones;if(null==n)this.sortBone(r);else for(var i=this.bones,a=0;a<n.length;)for(var o=n[a++],s=a+o;a<s;a++){var h=n[a];this.sortBone(i[h])}}},e.prototype.sortBone=function(t){if(!t.sorted){var e=t.parent;null!=e&&this.sortBone(e),t.sorted=!0,this._updateCache.push(t)}},e.prototype.sortReset=function(t){for(var e=0,r=t.length;e<r;e++){var n=t[e];n.sorted&&this.sortReset(n.children),n.sorted=!1}},e.prototype.updateWorldTransform=function(){for(var t=this.updateCacheReset,e=0,r=t.length;e<r;e++){var n=t[e];n.ax=n.x,n.ay=n.y,n.arotation=n.rotation,n.ascaleX=n.scaleX,n.ascaleY=n.scaleY,n.ashearX=n.shearX,n.ashearY=n.shearY,n.appliedValid=!0}for(var i=this._updateCache,e=0,r=i.length;e<r;e++)i[e].update()},e.prototype.setToSetupPose=function(){this.setBonesToSetupPose(),this.setSlotsToSetupPose()},e.prototype.setBonesToSetupPose=function(){for(var t=this.bones,e=0,r=t.length;e<r;e++)t[e].setToSetupPose();for(var n=this.ikConstraints,e=0,r=n.length;e<r;e++){var i=n[e];i.bendDirection=i.data.bendDirection,i.mix=i.data.mix}for(var a=this.transformConstraints,e=0,r=a.length;e<r;e++){var i=a[e],o=i.data;i.rotateMix=o.rotateMix,i.translateMix=o.translateMix,i.scaleMix=o.scaleMix,i.shearMix=o.shearMix}for(var s=this.pathConstraints,e=0,r=s.length;e<r;e++){var i=s[e],o=i.data;i.position=o.position,i.spacing=o.spacing,i.rotateMix=o.rotateMix,i.translateMix=o.translateMix}},e.prototype.setSlotsToSetupPose=function(){var e=this.slots;t.Utils.arrayCopy(e,0,this.drawOrder,0,e.length);for(var r=0,n=e.length;r<n;r++)e[r].setToSetupPose()},e.prototype.getRootBone=function(){return 0==this.bones.length?null:this.bones[0]},e.prototype.findBone=function(t){if(null==t)throw new Error("boneName cannot be null.");for(var e=this.bones,r=0,n=e.length;r<n;r++){var i=e[r];if(i.data.name==t)return i}return null},e.prototype.findBoneIndex=function(t){if(null==t)throw new Error("boneName cannot be null.");for(var e=this.bones,r=0,n=e.length;r<n;r++)if(e[r].data.name==t)return r;return-1},e.prototype.findSlot=function(t){if(null==t)throw new Error("slotName cannot be null.");for(var e=this.slots,r=0,n=e.length;r<n;r++){var i=e[r];if(i.data.name==t)return i}return null},e.prototype.findSlotIndex=function(t){if(null==t)throw new Error("slotName cannot be null.");for(var e=this.slots,r=0,n=e.length;r<n;r++)if(e[r].data.name==t)return r;return-1},e.prototype.setSkinByName=function(t){var e=this.data.findSkin(t);if(null==e)throw new Error("Skin not found: "+t);this.setSkin(e)},e.prototype.setSkin=function(t){if(null!=t)if(null!=this.skin)t.attachAll(this,this.skin);else for(var e=this.slots,r=0,n=e.length;r<n;r++){var i=e[r],a=i.data.attachmentName;
if(null!=a){var o=t.getAttachment(r,a);null!=o&&i.setAttachment(o)}}this.skin=t},e.prototype.getAttachmentByName=function(t,e){return this.getAttachment(this.data.findSlotIndex(t),e)},e.prototype.getAttachment=function(t,e){if(null==e)throw new Error("attachmentName cannot be null.");if(null!=this.skin){var r=this.skin.getAttachment(t,e);if(null!=r)return r}return null!=this.data.defaultSkin?this.data.defaultSkin.getAttachment(t,e):null},e.prototype.setAttachment=function(t,e){if(null==t)throw new Error("slotName cannot be null.");for(var r=this.slots,n=0,i=r.length;n<i;n++){var a=r[n];if(a.data.name==t){var o=null;if(null!=e&&(o=this.getAttachment(n,e),null==o))throw new Error("Attachment not found: "+e+", for slot: "+t);return void a.setAttachment(o)}}throw new Error("Slot not found: "+t)},e.prototype.findIkConstraint=function(t){if(null==t)throw new Error("constraintName cannot be null.");for(var e=this.ikConstraints,r=0,n=e.length;r<n;r++){var i=e[r];if(i.data.name==t)return i}return null},e.prototype.findTransformConstraint=function(t){if(null==t)throw new Error("constraintName cannot be null.");for(var e=this.transformConstraints,r=0,n=e.length;r<n;r++){var i=e[r];if(i.data.name==t)return i}return null},e.prototype.findPathConstraint=function(t){if(null==t)throw new Error("constraintName cannot be null.");for(var e=this.pathConstraints,r=0,n=e.length;r<n;r++){var i=e[r];if(i.data.name==t)return i}return null},e.prototype.getBounds=function(e,r,n){if(null==e)throw new Error("offset cannot be null.");if(null==r)throw new Error("size cannot be null.");for(var i=this.drawOrder,a=Number.POSITIVE_INFINITY,o=Number.POSITIVE_INFINITY,s=Number.NEGATIVE_INFINITY,h=Number.NEGATIVE_INFINITY,l=0,u=i.length;l<u;l++){var c=i[l],d=0,p=null,f=c.getAttachment();if(f instanceof t.RegionAttachment)d=8,p=t.Utils.setArraySize(n,d,0),f.computeWorldVertices(c.bone,p,0,2);else if(f instanceof t.MeshAttachment){var v=f;d=v.worldVerticesLength,p=t.Utils.setArraySize(n,d,0),v.computeWorldVertices(c,0,d,p,0,2)}if(null!=p)for(var M=0,g=p.length;M<g;M+=2){var m=p[M],y=p[M+1];a=Math.min(a,m),o=Math.min(o,y),s=Math.max(s,m),h=Math.max(h,y)}}e.set(a,o),r.set(s-a,h-o)},e.prototype.update=function(t){this.time+=t},e}();t.Skeleton=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){this.offset=0,this.size=t.byteLength,this.buffer=new Uint8Array(t),this.floatBuf=new ArrayBuffer(4),this.floatBufIn=new Uint8Array(this.floatBuf),this.floatBufOut=new Float32Array(this.floatBuf),this.doubleBuf=new ArrayBuffer(8),this.doubleBufIn=new Uint8Array(this.doubleBuf),this.doubleBufOut=new Float64Array(this.doubleBuf)}return t.prototype.readByte=function(){return this.buffer[this.offset++]},t.prototype.readSByte=function(){var t=this.readByte();return t>127&&(t-=256),t},t.prototype.readBool=function(){return 0!=this.readByte()},t.prototype.readShort=function(){var t=this.readByte();return t<<=8,t|=this.readByte()},t.prototype.readInt=function(){var t=this.readByte();return t<<=8,t|=this.readByte(),t<<=8,t|=this.readByte(),t<<=8,t|=this.readByte()},t.prototype.readVarInt=function(t){void 0===t&&(t=!0);var e=this.readByte(),r=127&e;return 128&e&&(e=this.readByte(),r|=(127&e)<<7,128&e&&(e=this.readByte(),r|=(127&e)<<14,128&e&&(e=this.readByte(),r|=(127&e)<<21,128&e&&(e=this.readByte(),r|=(127&e)<<28)))),t||(r=r>>>1^-(1&r)),r},t.prototype.readFloat=function(){return this.floatBufIn[3]=this.readByte(),this.floatBufIn[2]=this.readByte(),this.floatBufIn[1]=this.readByte(),this.floatBufIn[0]=this.readByte(),this.floatBufOut[0]},t.prototype.readString=function(){var t=this.readVarInt();if(0==t)return null;var e=new Uint8Array(this.buffer.buffer.slice(this.offset,this.offset+t-1));return this.offset+=t-1,decodeURIComponent(escape(String.fromCharCode.apply(null,e)))},t.prototype.readColor=function(){var t=[this.readByte()/255,this.readByte()/255,this.readByte()/255,this.readByte()/255];return 1==t[0]&&1==t[1]&&1==t[2]&&1==t[3]&&(t=null),t},t}(),r=function(){function r(t){this.scale=1,this.linkedMeshes=new Array,this.attachmentLoader=t}return r.prototype.readSkeletonData=function(r){var n=this.scale,i=new t.SkeletonData,a=new e(r);i.hash=a.readString(),i.version=a.readString(),i.width=a.readFloat(),i.height=a.readFloat();var o=a.readBool();o&&(i.fps=a.readFloat(),i.imagesPath=a.readString());for(var s=0,h=a.readVarInt();s<h;s++){var l=a.readString(),u=null;if(s>0){var c=a.readVarInt();if(u=i.bones[c],null==u)throw new Error("Parent bone not found: "+c)}var d=new t.BoneData(s,l,u);d.rotation=a.readFloat(),d.x=a.readFloat()*n,d.y=a.readFloat()*n,d.scaleX=a.readFloat(),d.scaleY=a.readFloat(),d.shearX=a.readFloat(),d.shearY=a.readFloat(),d.length=a.readFloat()*n,d.transformMode=a.readByte(),o&&a.readColor(),i.bones.push(d)}for(var s=0,p=a.readVarInt();s<p;s++){var f=a.readString(),v=a.readVarInt(),M=i.bones[v];if(null==M)throw new Error("Slot bone not found: "+v);var d=new t.SlotData(s,f,M),g=a.readColor();null!=g&&d.color.set(g[0],g[1],g[2],g[3]);var m=a.readColor();null!=m&&(d.darkColor=new t.Color(1,1,1,1),d.darkColor.set(m[0],m[1],m[2],m[3])),d.attachmentName=a.readString(),d.blendMode=a.readByte(),i.slots.push(d)}for(var s=0,y=a.readVarInt();s<y;s++){var d=new t.IkConstraintData(a.readString());d.order=a.readVarInt();for(var x=0,h=a.readVarInt();x<h;x++){var v=a.readVarInt(),w=i.bones[v];if(null==w)throw new Error("IK bone not found: "+v);d.bones.push(w)}var A=a.readVarInt();if(d.target=i.bones[A],null==d.target)throw new Error("IK target bone not found: "+A);d.mix=a.readFloat(),d.bendDirection=a.readSByte(),i.ikConstraints.push(d)}for(var s=0,T=a.readVarInt();s<T;s++){var d=new t.TransformConstraintData(a.readString());d.order=a.readVarInt();for(var x=0,h=a.readVarInt();x<h;x++){var v=a.readVarInt(),w=i.bones[v];if(null==w)throw new Error("Transform constraint bone not found: "+v);d.bones.push(w)}var A=a.readVarInt();if(d.target=i.bones[A],null==d.target)throw new Error("Transform constraint target bone not found: "+A);d.local=a.readBool(),d.relative=a.readBool(),d.offsetRotation=a.readFloat(),d.offsetX=a.readFloat(),d.offsetY=a.readFloat(),d.offsetScaleX=a.readFloat(),d.offsetScaleY=a.readFloat(),d.offsetShearY=a.readFloat(),d.rotateMix=a.readFloat(),d.translateMix=a.readFloat(),d.scaleMix=a.readFloat(),d.shearMix=a.readFloat(),i.transformConstraints.push(d)}for(var s=0,E=a.readVarInt();s<E;s++){var d=new t.PathConstraintData(a.readString());d.order=a.readVarInt();for(var x=0,h=a.readVarInt();x<h;x++){var v=a.readVarInt(),w=i.bones[v];if(null==w)throw new Error("Transform constraint bone not found: "+v);d.bones.push(w)}var A=a.readVarInt();if(d.target=i.slots[A],null==d.target)throw new Error("Path target slot not found: "+A);d.positionMode=a.readByte(),d.spacingMode=a.readByte(),d.rotateMode=a.readByte(),d.offsetRotation=a.readFloat(),d.position=a.readFloat(),d.positionMode==t.PositionMode.Fixed&&(d.position*=n),d.spacing=a.readFloat(),d.spacingMode!=t.SpacingMode.Length&&d.spacingMode!=t.SpacingMode.Fixed||(d.spacing*=n),d.rotateMix=a.readFloat(),d.translateMix=a.readFloat(),i.pathConstraints.push(d)}for(var b=new t.Skin("default"),s=0,p=a.readVarInt();s<p;s++)for(var C=a.readVarInt(),x=0,R=a.readVarInt();x<R;x++){var I=a.readString(),S=this.readAttachment(a,b,C,I,i,o);null!=S&&b.addAttachment(C,I,S)}i.skins.push(b),i.defaultSkin=b;for(var s=0,P=a.readVarInt();s<P;s++){for(var V=new t.Skin(a.readString()),x=0,p=a.readVarInt();x<p;x++)for(var C=a.readVarInt(),F=0,R=a.readVarInt();F<R;F++){var I=a.readString(),S=this.readAttachment(a,V,C,I,i,o);null!=S&&V.addAttachment(C,I,S)}i.skins.push(V)}for(var s=0,L=this.linkedMeshes.length;s<L;s++){var _=this.linkedMeshes[s],V=null==_.skin?i.defaultSkin:i.findSkin(_.skin);if(null==V)throw new Error("Skin not found: "+_.skin);var k=V.getAttachment(_.slotIndex,_.parent);if(null==k)throw new Error("Parent mesh not found: "+_.parent);_.mesh.setParentMesh(k),_.mesh.updateUVs()}this.linkedMeshes.length=0;for(var s=0,N=a.readVarInt();s<N;s++){var d=new t.EventData(a.readString());d.intValue=a.readVarInt(!1),d.floatValue=a.readFloat(),d.stringValue=a.readString(),i.events.push(d)}for(var s=0,D=a.readVarInt();s<D;s++){var B=a.readString();this.readAnimation(a,B,i)}return i},r.prototype.readAttachment=function(e,r,i,a,o,s){var h=this.scale,l=e.readString();l||(l=a);var u=e.readByte();switch(u){case t.AttachmentType.Region:var c=e.readString();c||(c=l);var d=this.attachmentLoader.newRegionAttachment(r,l,c);if(null==d)return null;d.path=c,d.rotation=e.readFloat(),d.x=e.readFloat()*h,d.y=e.readFloat()*h,d.scaleX=e.readFloat(),d.scaleY=e.readFloat(),d.width=e.readFloat()*h,d.height=e.readFloat()*h;var p=e.readColor();return null!=p&&d.color.set(p[0],p[1],p[2],p[3]),d.updateOffset(),d;case t.AttachmentType.BoundingBox:var f=this.attachmentLoader.newBoundingBoxAttachment(r,l);if(null==f)return null;var v=e.readVarInt();if(this.readVertices(e,f,v),s){var p=e.readColor();null!=p&&f.color.set(p[0],p[1],p[2],p[3])}return f;case t.AttachmentType.Mesh:var c=e.readString();c||(c=l);var M=this.attachmentLoader.newMeshAttachment(r,l,c);if(null==M)return null;M.path=c;var p=e.readColor();null!=p&&M.color.set(p[0],p[1],p[2],p[3]);for(var g=[],m=0,y=e.readVarInt();m<y;m++)g.push(e.readFloat()),g.push(e.readFloat());for(var x=[],m=0,w=e.readVarInt();m<w;m++)x.push(e.readShort());if(M.triangles=x,M.regionUVs=g,this.readVertices(e,M,g.length/2),M.updateUVs(),M.hullLength=2*e.readVarInt(),s){for(var A=[],m=0,T=e.readVarInt();m<T;m++)A.push(e.readShort());e.readFloat(),e.readFloat()}return M;case t.AttachmentType.LinkedMesh:var c=e.readString();c||(c=l);var M=this.attachmentLoader.newMeshAttachment(r,l,c);if(null==M)return null;M.path=c;var p=e.readColor();null!=p&&M.color.set(p[0],p[1],p[2],p[3]);var E=e.readString(),b=e.readString(),C=e.readBool();if(M.inheritDeform=C,this.linkedMeshes.push(new n(M,E,i,b)),s){e.readFloat(),e.readFloat()}return M;case t.AttachmentType.Path:var c=this.attachmentLoader.newPathAttachment(r,l);if(null==c)return null;c.closed=e.readBool(),c.constantSpeed=e.readBool();var v=e.readVarInt();this.readVertices(e,c,v);for(var R=t.Utils.newArray(v/3,0),m=0;m<R.length;m++)R[m]=e.readFloat()*h;if(c.lengths=R,s){var p=e.readColor();null!=p&&c.color.set(p[0],p[1],p[2],p[3])}return c;case t.AttachmentType.Point:var I=this.attachmentLoader.newPointAttachment(r,l);if(null==I)return null;if(I.x=e.readFloat()*h,I.y=e.readFloat()*h,I.rotation=e.readFloat(),s){var p=e.readColor();null!=p&&I.color.set(p[0],p[1],p[2],p[3])}return I;case t.AttachmentType.Clipping:var S=this.attachmentLoader.newClippingAttachment(r,l);if(null==S)return null;var P=e.readVarInt(),V=o.slots[P];if(null==V)throw new Error("Clipping end slot not found: "+P);S.endSlot=V;var v=e.readVarInt();if(this.readVertices(e,S,v),s){var p=e.readColor();null!=p&&S.color.set(p[0],p[1],p[2],p[3])}return S}return null},r.prototype.readVertices=function(e,r,n){var i=this.scale;r.worldVerticesLength=2*n;var a=e.readBool();if(!a){for(var o=new Array,s=0;s<n;s++)o.push(e.readFloat()),o.push(e.readFloat());var h=t.Utils.toFloatArray(o);if(1!=i)for(var s=0,l=o.length;s<l;s++)h[s]*=i;return void(r.vertices=h)}for(var u=new Array,c=new Array,s=0,l=n;s<l;s++){var d=e.readVarInt();c.push(d);for(var p=0;p<d;p++)c.push(e.readVarInt()),u.push(e.readFloat()*i),u.push(e.readFloat()*i),u.push(e.readFloat())}r.bones=c,r.vertices=t.Utils.toFloatArray(u)},r.prototype.readAnimation=function(e,r,n){for(var i=this.scale,a=new Array,o=0,s=0,h=e.readVarInt();s<h;s++)for(var l=e.readVarInt(),u=0,c=e.readVarInt();u<c;u++){var d=e.readByte()+4,p=e.readVarInt();if(d==t.TimelineType.attachment){var f=new t.AttachmentTimeline(p);f.slotIndex=l;for(var v=0,M=0;M<p;M++)f.setFrame(v++,e.readFloat(),e.readString());a.push(f),o=Math.max(o,f.frames[f.getFrameCount()-1])}else if(d==t.TimelineType.color){var f=new t.ColorTimeline(p);f.slotIndex=l;for(var v=0,g=0;g<p;g++){var m=e.readFloat(),y=e.readColor();y||(y=[1,1,1,1]),f.setFrame(v,m,y[0],y[1],y[2],y[3]),v<p-1&&this.readCurve(e,f,v),v++}a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.ColorTimeline.ENTRIES])}else{if(d!=t.TimelineType.deform)throw new Error("Invalid timeline type for a slot: "+d+" ("+l+")");var f=new t.TwoColorTimeline(p);f.slotIndex=l;for(var v=0,x=0;x<p;x++){var m=e.readFloat(),w=e.readColor(),A=e.readColor();w||(w=[1,1,1,1]),A||(A=[1,1,1,1]),f.setFrame(v,m,w[0],w[1],w[2],w[3],A[0],A[1],A[2]),v<p-1&&this.readCurve(e,f,v),v++}a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.TwoColorTimeline.ENTRIES])}}for(var s=0,T=e.readVarInt();s<T;s++)for(var E=e.readVarInt(),u=0,c=e.readVarInt();u<c;u++){var d=e.readByte(),p=e.readVarInt();if(d===t.TimelineType.rotate){var f=new t.RotateTimeline(p);f.boneIndex=E;for(var v=0,b=0;b<p;b++)f.setFrame(v,e.readFloat(),e.readFloat()),v<p-1&&this.readCurve(e,f,v),v++;a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.RotateTimeline.ENTRIES])}else{if(d!==t.TimelineType.translate&&d!==t.TimelineType.scale&&d!==t.TimelineType.shear)throw new Error("Invalid timeline type for a bone: "+d+" ("+E+")");var f=null,C=1;d===t.TimelineType.scale?f=new t.ScaleTimeline(p):d===t.TimelineType.shear?f=new t.ShearTimeline(p):(f=new t.TranslateTimeline(p),C=i),f.boneIndex=E;for(var v=0,R=0;R<p;R++){var m=e.readFloat(),I=e.readFloat(),S=e.readFloat();f.setFrame(v,m,I*C,S*C),v<p-1&&this.readCurve(e,f,v),v++}a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.TranslateTimeline.ENTRIES])}}for(var s=0,P=e.readVarInt();s<P;s++){var V=e.readVarInt(),p=e.readVarInt(),f=new t.IkConstraintTimeline(p);f.ikConstraintIndex=V;for(var v=0,F=0;F<p;F++)f.setFrame(v,e.readFloat(),e.readFloat(),e.readSByte()),v<p-1&&this.readCurve(e,f,v),v++;a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.IkConstraintTimeline.ENTRIES])}for(var s=0,P=e.readVarInt();s<P;s++){var L=e.readVarInt(),p=e.readVarInt(),f=new t.TransformConstraintTimeline(p);f.transformConstraintIndex=L;for(var v=0,_=0;_<p;_++)f.setFrame(v,e.readFloat(),e.readFloat(),e.readFloat(),e.readFloat(),e.readFloat()),v<p-1&&this.readCurve(e,f,v),v++;a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.TransformConstraintTimeline.ENTRIES])}for(var s=0,P=e.readVarInt();s<P;s++)for(var k=e.readVarInt(),N=n.pathConstraints[k],u=0,D=e.readVarInt();u<D;u++){var d=e.readByte()+11,p=e.readVarInt();if(d===t.TimelineType.pathConstraintPosition||d===t.TimelineType.pathConstraintSpacing){var f=null,C=1;d===t.TimelineType.pathConstraintSpacing?(f=new t.PathConstraintSpacingTimeline(p),N.spacingMode!=t.SpacingMode.Length&&N.spacingMode!=t.SpacingMode.Fixed||(C=i)):(f=new t.PathConstraintPositionTimeline(p),N.positionMode==t.PositionMode.Fixed&&(C=i)),f.pathConstraintIndex=k;for(var v=0,B=0;B<p;B++)f.setFrame(v,e.readFloat(),e.readFloat()*C),v<p-1&&this.readCurve(e,f,v),v++;a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.PathConstraintPositionTimeline.ENTRIES])}else if(d===t.TimelineType.pathConstraintMix){var f=new t.PathConstraintMixTimeline(p);f.pathConstraintIndex=k;for(var v=0,U=0;U<p;U++)f.setFrame(v,e.readFloat(),e.readFloat(),e.readFloat()),v<p-1&&this.readCurve(e,f,v),v++;a.push(f),o=Math.max(o,f.frames[(f.getFrameCount()-1)*t.PathConstraintMixTimeline.ENTRIES])}}for(var s=0,P=e.readVarInt();s<P;s++){var O=e.readVarInt(),X=n.skins[O];if(null==X)throw new Error("Skin not found: "+O);for(var u=0,D=e.readVarInt();u<D;u++)for(var l=e.readVarInt(),Y=0,W=e.readVarInt();Y<W;Y++){var G=e.readString(),q=X.getAttachment(l,G);if(null==q)throw new Error("Deform attachment not found: "+G);var z=null!=q.bones,j=q.vertices,H=z?j.length/3*2:j.length,p=e.readVarInt(),f=new t.DeformTimeline(p);f.slotIndex=l,f.attachment=q;for(var v=0,Q=0;Q<p;Q++){var m=e.readFloat(),Z=e.readVarInt(),K=void 0;if(0==Z)K=z?t.Utils.newFloatArray(H):j;else{K=t.Utils.newFloatArray(H);var J=e.readVarInt();if(Z+=J,1==i)for(var $=J;$<Z;$++)K[$]=e.readFloat();else for(var $=J;$<Z;$++)K[$]=e.readFloat()*i;if(!z)for(var $=0,tt=K.length;$<tt;$++)K[$]+=j[$]}f.setFrame(v,m,K),v<p-1&&this.readCurve(e,f,v),v++}a.push(f),o=Math.max(o,f.frames[f.getFrameCount()-1])}}var et=e.readVarInt();if(et>0){for(var f=new t.DrawOrderTimeline(et),h=n.slots.length,s=0;s<et;s++){for(var m=e.readFloat(),rt=e.readVarInt(),nt=t.Utils.newArray(h,-1),it=new Array(h-rt),at=0,ot=0,u=0;u<rt;u++){for(var l=e.readVarInt();at!=l;)it[ot++]=at++;nt[at+e.readVarInt()]=at++}for(;at<h;)it[ot++]=at++;for(var u=h-1;u>=0;u--)nt[u]==-1&&(nt[u]=it[--ot]);f.setFrame(s,m,nt)}a.push(f),o=Math.max(o,f.frames[f.getFrameCount()-1])}var st=e.readVarInt();if(st>0){for(var f=new t.EventTimeline(st),s=0;s<st;s++){var m=e.readFloat(),ht=e.readVarInt(),lt=n.events[ht];if(null==lt)throw new Error("Event not found: "+ht);var ut=new t.Event(t.Utils.toSinglePrecision(m),lt);ut.intValue=e.readVarInt(!1),ut.floatValue=e.readFloat(),ut.stringValue=e.readBool()?e.readString():lt.stringValue,f.setFrame(s,ut)}a.push(f),o=Math.max(o,f.frames[f.getFrameCount()-1])}if(isNaN(o))throw new Error("Error while parsing animation, duration is NaN");n.animations.push(new t.Animation(r,a,o))},r.prototype.readCurve=function(e,r,n){var i=e.readByte();i===t.CurveTimeline.STEPPED?r.setStepped(n):i===t.CurveTimeline.BEZIER&&r.setCurve(n,e.readFloat(),e.readFloat(),e.readFloat(),e.readFloat())},r}();t.SkeletonBinary=r;var n=function(){function t(t,e,r,n){this.mesh=t,this.skin=e,this.slotIndex=r,this.parent=n}return t}()})(spine||(spine={}));var spine;(function(t){var e=function(){function e(){this.minX=0,this.minY=0,this.maxX=0,this.maxY=0,this.boundingBoxes=new Array,this.polygons=new Array,this.polygonPool=new t.Pool(function(){return t.Utils.newFloatArray(16)})}return e.prototype.update=function(e,r){if(null==e)throw new Error("skeleton cannot be null.");var n=this.boundingBoxes,i=this.polygons,a=this.polygonPool,o=e.slots,s=o.length;n.length=0,a.freeAll(i),i.length=0;for(var h=0;h<s;h++){var l=o[h],u=l.getAttachment();if(u instanceof t.BoundingBoxAttachment){var c=u;n.push(c);var d=a.obtain();d.length!=c.worldVerticesLength&&(d=t.Utils.newFloatArray(c.worldVerticesLength)),i.push(d),c.computeWorldVertices(l,0,c.worldVerticesLength,d,0,2)}}r?this.aabbCompute():(this.minX=Number.POSITIVE_INFINITY,this.minY=Number.POSITIVE_INFINITY,this.maxX=Number.NEGATIVE_INFINITY,this.maxY=Number.NEGATIVE_INFINITY)},e.prototype.aabbCompute=function(){for(var t=Number.POSITIVE_INFINITY,e=Number.POSITIVE_INFINITY,r=Number.NEGATIVE_INFINITY,n=Number.NEGATIVE_INFINITY,i=this.polygons,a=0,o=i.length;a<o;a++)for(var s=i[a],h=s,l=0,u=s.length;l<u;l+=2){var c=h[l],d=h[l+1];t=Math.min(t,c),e=Math.min(e,d),r=Math.max(r,c),n=Math.max(n,d)}this.minX=t,this.minY=e,this.maxX=r,this.maxY=n},e.prototype.aabbContainsPoint=function(t,e){return t>=this.minX&&t<=this.maxX&&e>=this.minY&&e<=this.maxY},e.prototype.aabbIntersectsSegment=function(t,e,r,n){var i=this.minX,a=this.minY,o=this.maxX,s=this.maxY;if(t<=i&&r<=i||e<=a&&n<=a||t>=o&&r>=o||e>=s&&n>=s)return!1;var h=(n-e)/(r-t),l=h*(i-t)+e;if(l>a&&l<s)return!0;if(l=h*(o-t)+e,l>a&&l<s)return!0;var u=(a-e)/h+t;return u>i&&u<o||(u=(s-e)/h+t,u>i&&u<o)},e.prototype.aabbIntersectsSkeleton=function(t){return this.minX<t.maxX&&this.maxX>t.minX&&this.minY<t.maxY&&this.maxY>t.minY},e.prototype.containsPoint=function(t,e){for(var r=this.polygons,n=0,i=r.length;n<i;n++)if(this.containsPointPolygon(r[n],t,e))return this.boundingBoxes[n];return null},e.prototype.containsPointPolygon=function(t,e,r){for(var n=t,i=t.length,a=i-2,o=!1,s=0;s<i;s+=2){var h=n[s+1],l=n[a+1];if(h<r&&l>=r||l<r&&h>=r){var u=n[s];u+(r-h)/(l-h)*(n[a]-u)<e&&(o=!o)}a=s}return o},e.prototype.intersectsSegment=function(t,e,r,n){for(var i=this.polygons,a=0,o=i.length;a<o;a++)if(this.intersectsSegmentPolygon(i[a],t,e,r,n))return this.boundingBoxes[a];return null},e.prototype.intersectsSegmentPolygon=function(t,e,r,n,i){for(var a=t,o=t.length,s=e-n,h=r-i,l=e*i-r*n,u=a[o-2],c=a[o-1],d=0;d<o;d+=2){var p=a[d],f=a[d+1],v=u*f-c*p,M=u-p,g=c-f,m=s*g-h*M,y=(l*M-s*v)/m;if((y>=u&&y<=p||y>=p&&y<=u)&&(y>=e&&y<=n||y>=n&&y<=e)){var x=(l*g-h*v)/m;if((x>=c&&x<=f||x>=f&&x<=c)&&(x>=r&&x<=i||x>=i&&x<=r))return!0}u=p,c=f}return!1},e.prototype.getPolygon=function(t){if(null==t)throw new Error("boundingBox cannot be null.");var e=this.boundingBoxes.indexOf(t);return e==-1?null:this.polygons[e]},e.prototype.getWidth=function(){return this.maxX-this.minX},e.prototype.getHeight=function(){return this.maxY-this.minY},e}();t.SkeletonBounds=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(){this.triangulator=new t.Triangulator,this.clippingPolygon=new Array,this.clipOutput=new Array,this.clippedVertices=new Array,this.clippedTriangles=new Array,this.scratch=new Array}return e.prototype.clipStart=function(r,n){if(null!=this.clipAttachment)return 0;this.clipAttachment=n;var i=n.worldVerticesLength,a=t.Utils.setArraySize(this.clippingPolygon,i);n.computeWorldVertices(r,0,i,a,0,2);var o=this.clippingPolygon;e.makeClockwise(o);for(var s=this.clippingPolygons=this.triangulator.decompose(o,this.triangulator.triangulate(o)),h=0,l=s.length;h<l;h++){var u=s[h];e.makeClockwise(u),u.push(u[0]),u.push(u[1])}return s.length},e.prototype.clipEndWithSlot=function(t){null!=this.clipAttachment&&this.clipAttachment.endSlot==t.data&&this.clipEnd()},e.prototype.clipEnd=function(){null!=this.clipAttachment&&(this.clipAttachment=null,this.clippingPolygons=null,this.clippedVertices.length=0,this.clippedTriangles.length=0,this.clippingPolygon.length=0)},e.prototype.isClipping=function(){return null!=this.clipAttachment},e.prototype.clipTriangles=function(e,r,n,i,a,o,s,h){var l=this.clipOutput,u=this.clippedVertices,c=this.clippedTriangles,d=this.clippingPolygons,p=this.clippingPolygons.length,f=h?12:8,v=0;u.length=0,c.length=0;t:for(var M=0;M<i;M+=3){var g=n[M]<<1,m=e[g],y=e[g+1],x=a[g],w=a[g+1];g=n[M+1]<<1;var A=e[g],T=e[g+1],E=a[g],b=a[g+1];g=n[M+2]<<1;for(var C=e[g],R=e[g+1],I=a[g],S=a[g+1],P=0;P<p;P++){var V=u.length;if(!this.clip(m,y,A,T,C,R,d[P],l)){var F=t.Utils.setArraySize(u,V+3*f);F[V]=m,F[V+1]=y,F[V+2]=o.r,F[V+3]=o.g,F[V+4]=o.b,F[V+5]=o.a,h?(F[V+6]=x,F[V+7]=w,F[V+8]=s.r,F[V+9]=s.g,F[V+10]=s.b,F[V+11]=s.a,F[V+12]=A,F[V+13]=T,F[V+14]=o.r,F[V+15]=o.g,F[V+16]=o.b,F[V+17]=o.a,F[V+18]=E,F[V+19]=b,F[V+20]=s.r,F[V+21]=s.g,F[V+22]=s.b,F[V+23]=s.a,F[V+24]=C,F[V+25]=R,F[V+26]=o.r,F[V+27]=o.g,F[V+28]=o.b,F[V+29]=o.a,F[V+30]=I,F[V+31]=S,F[V+32]=s.r,F[V+33]=s.g,F[V+34]=s.b,F[V+35]=s.a):(F[V+6]=x,F[V+7]=w,F[V+8]=A,F[V+9]=T,F[V+10]=o.r,F[V+11]=o.g,F[V+12]=o.b,F[V+13]=o.a,F[V+14]=E,F[V+15]=b,F[V+16]=C,F[V+17]=R,F[V+18]=o.r,F[V+19]=o.g,F[V+20]=o.b,F[V+21]=o.a,F[V+22]=I,F[V+23]=S),V=c.length;var L=t.Utils.setArraySize(c,V+3);L[V]=v,L[V+1]=v+1,L[V+2]=v+2,v+=3;continue t}var _=l.length;if(0!=_){for(var k=T-R,N=C-A,D=m-C,B=R-y,U=1/(k*D+N*(y-R)),O=_>>1,X=this.clipOutput,F=t.Utils.setArraySize(u,V+O*f),Y=0;Y<_;Y+=2){var W=X[Y],G=X[Y+1];F[V]=W,F[V+1]=G,F[V+2]=o.r,F[V+3]=o.g,F[V+4]=o.b,F[V+5]=o.a;var q=W-C,z=G-R,j=(k*q+N*z)*U,H=(B*q+D*z)*U,Q=1-j-H;F[V+6]=x*j+E*H+I*Q,F[V+7]=w*j+b*H+S*Q,h&&(F[V+8]=s.r,F[V+9]=s.g,F[V+10]=s.b,F[V+11]=s.a),V+=f}V=c.length;var L=t.Utils.setArraySize(c,V+3*(O-2));O--;for(var Y=1;Y<O;Y++)L[V]=v,L[V+1]=v+Y,L[V+2]=v+Y+1,V+=3;v+=O+1}}}},e.prototype.clip=function(t,e,r,n,i,a,o,s){var h=s,l=!1,u=null;o.length%4>=2?(u=s,s=this.scratch):u=this.scratch,u.length=0,u.push(t),u.push(e),u.push(r),u.push(n),u.push(i),u.push(a),u.push(t),u.push(e),s.length=0;for(var c=o,d=o.length-4,p=0;;p+=2){for(var f=c[p],v=c[p+1],M=c[p+2],g=c[p+3],m=f-M,y=v-g,x=u,w=u.length-2,A=s.length,T=0;T<w;T+=2){var E=x[T],b=x[T+1],C=x[T+2],R=x[T+3],I=m*(R-g)-y*(C-M)>0;if(m*(b-g)-y*(E-M)>0){if(I){s.push(C),s.push(R);continue}var S=R-b,P=C-E,V=(P*(v-b)-S*(f-E))/(S*(M-f)-P*(g-v));s.push(f+(M-f)*V),s.push(v+(g-v)*V)}else if(I){var S=R-b,P=C-E,V=(P*(v-b)-S*(f-E))/(S*(M-f)-P*(g-v));s.push(f+(M-f)*V),s.push(v+(g-v)*V),s.push(C),s.push(R)}l=!0}if(A==s.length)return h.length=0,!0;if(s.push(s[0]),s.push(s[1]),p==d)break;var F=s;s=u,s.length=0,u=F}if(h!=s){h.length=0;for(var p=0,L=s.length-2;p<L;p++)h[p]=s[p]}else h.length=h.length-2;return l},e.makeClockwise=function(t){for(var e=t,r=t.length,n=e[r-2]*e[1]-e[0]*e[r-1],i=0,a=0,o=0,s=0,h=0,l=r-3;h<l;h+=2)i=e[h],a=e[h+1],o=e[h+2],s=e[h+3],n+=i*s-o*a;if(!(n<0))for(var h=0,u=r-2,l=r>>1;h<l;h+=2){var c=e[h],d=e[h+1],p=u-h;e[h]=e[p],e[h+1]=e[p+1],e[p]=c,e[p+1]=d}},e}();t.SkeletonClipping=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(){this.bones=new Array,this.slots=new Array,this.skins=new Array,this.events=new Array,this.animations=new Array,this.ikConstraints=new Array,this.transformConstraints=new Array,this.pathConstraints=new Array,this.fps=0}return t.prototype.findBone=function(t){if(null==t)throw new Error("boneName cannot be null.");for(var e=this.bones,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findBoneIndex=function(t){if(null==t)throw new Error("boneName cannot be null.");for(var e=this.bones,r=0,n=e.length;r<n;r++)if(e[r].name==t)return r;return-1},t.prototype.findSlot=function(t){if(null==t)throw new Error("slotName cannot be null.");for(var e=this.slots,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findSlotIndex=function(t){if(null==t)throw new Error("slotName cannot be null.");for(var e=this.slots,r=0,n=e.length;r<n;r++)if(e[r].name==t)return r;return-1},t.prototype.findSkin=function(t){if(null==t)throw new Error("skinName cannot be null.");for(var e=this.skins,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findEvent=function(t){if(null==t)throw new Error("eventDataName cannot be null.");for(var e=this.events,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findAnimation=function(t){if(null==t)throw new Error("animationName cannot be null.");for(var e=this.animations,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findIkConstraint=function(t){if(null==t)throw new Error("constraintName cannot be null.");for(var e=this.ikConstraints,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findTransformConstraint=function(t){if(null==t)throw new Error("constraintName cannot be null.");for(var e=this.transformConstraints,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findPathConstraint=function(t){if(null==t)throw new Error("constraintName cannot be null.");for(var e=this.pathConstraints,r=0,n=e.length;r<n;r++){var i=e[r];if(i.name==t)return i}return null},t.prototype.findPathConstraintIndex=function(t){if(null==t)throw new Error("pathConstraintName cannot be null.");for(var e=this.pathConstraints,r=0,n=e.length;r<n;r++)if(e[r].name==t)return r;return-1},t}();t.SkeletonData=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t){this.scale=1,this.linkedMeshes=new Array,this.attachmentLoader=t}return e.prototype.readSkeletonData=function(r){var n=this.scale,i=new t.SkeletonData,a="string"==typeof r?JSON.parse(r):r,o=a.skeleton;if(null!=o&&(i.hash=o.hash,i.version=o.spine,i.width=o.width,i.height=o.height,i.fps=o.fps,i.imagesPath=o.images),a.bones)for(var s=0;s<a.bones.length;s++){var h=a.bones[s],l=null,u=this.getValue(h,"parent",null);if(null!=u&&(l=i.findBone(u),null==l))throw new Error("Parent bone not found: "+u);var c=new t.BoneData(i.bones.length,h.name,l);c.length=this.getValue(h,"length",0)*n,c.x=this.getValue(h,"x",0)*n,c.y=this.getValue(h,"y",0)*n,c.rotation=this.getValue(h,"rotation",0),c.scaleX=this.getValue(h,"scaleX",1),c.scaleY=this.getValue(h,"scaleY",1),c.shearX=this.getValue(h,"shearX",0),c.shearY=this.getValue(h,"shearY",0),c.transformMode=e.transformModeFromString(this.getValue(h,"transform","normal")),i.bones.push(c)}if(a.slots)for(var s=0;s<a.slots.length;s++){var d=a.slots[s],p=d.name,f=d.bone,v=i.findBone(f);if(null==v)throw new Error("Slot bone not found: "+f);var c=new t.SlotData(i.slots.length,p,v),M=this.getValue(d,"color",null);null!=M&&c.color.setFromString(M);var g=this.getValue(d,"dark",null);null!=g&&(c.darkColor=new t.Color(1,1,1,1),c.darkColor.setFromString(g)),c.attachmentName=this.getValue(d,"attachment",null),c.blendMode=e.blendModeFromString(this.getValue(d,"blend","normal")),i.slots.push(c)}if(a.ik)for(var s=0;s<a.ik.length;s++){var m=a.ik[s],c=new t.IkConstraintData(m.name);c.order=this.getValue(m,"order",0);for(var y=0;y<m.bones.length;y++){var f=m.bones[y],x=i.findBone(f);if(null==x)throw new Error("IK bone not found: "+f);c.bones.push(x)}var w=m.target;if(c.target=i.findBone(w),null==c.target)throw new Error("IK target bone not found: "+w);c.bendDirection=this.getValue(m,"bendPositive",!0)?1:-1,c.mix=this.getValue(m,"mix",1),i.ikConstraints.push(c)}if(a.transform)for(var s=0;s<a.transform.length;s++){var m=a.transform[s],c=new t.TransformConstraintData(m.name);c.order=this.getValue(m,"order",0);for(var y=0;y<m.bones.length;y++){var f=m.bones[y],x=i.findBone(f);if(null==x)throw new Error("Transform constraint bone not found: "+f);c.bones.push(x)}var w=m.target;if(c.target=i.findBone(w),null==c.target)throw new Error("Transform constraint target bone not found: "+w);c.local=this.getValue(m,"local",!1),c.relative=this.getValue(m,"relative",!1),c.offsetRotation=this.getValue(m,"rotation",0),c.offsetX=this.getValue(m,"x",0)*n,c.offsetY=this.getValue(m,"y",0)*n,c.offsetScaleX=this.getValue(m,"scaleX",0),c.offsetScaleY=this.getValue(m,"scaleY",0),c.offsetShearY=this.getValue(m,"shearY",0),c.rotateMix=this.getValue(m,"rotateMix",1),c.translateMix=this.getValue(m,"translateMix",1),c.scaleMix=this.getValue(m,"scaleMix",1),c.shearMix=this.getValue(m,"shearMix",1),i.transformConstraints.push(c)}if(a.path)for(var s=0;s<a.path.length;s++){var m=a.path[s],c=new t.PathConstraintData(m.name);c.order=this.getValue(m,"order",0);for(var y=0;y<m.bones.length;y++){var f=m.bones[y],x=i.findBone(f);if(null==x)throw new Error("Transform constraint bone not found: "+f);c.bones.push(x)}var w=m.target;if(c.target=i.findSlot(w),null==c.target)throw new Error("Path target slot not found: "+w);c.positionMode=e.positionModeFromString(this.getValue(m,"positionMode","percent")),c.spacingMode=e.spacingModeFromString(this.getValue(m,"spacingMode","length")),c.rotateMode=e.rotateModeFromString(this.getValue(m,"rotateMode","tangent")),c.offsetRotation=this.getValue(m,"rotation",0),c.position=this.getValue(m,"position",0),c.positionMode==t.PositionMode.Fixed&&(c.position*=n),c.spacing=this.getValue(m,"spacing",0),c.spacingMode!=t.SpacingMode.Length&&c.spacingMode!=t.SpacingMode.Fixed||(c.spacing*=n),c.rotateMix=this.getValue(m,"rotateMix",1),c.translateMix=this.getValue(m,"translateMix",1),i.pathConstraints.push(c)}if(a.skins)for(var A in a.skins){var T=a.skins[A],E=new t.Skin(A);for(var p in T){var b=i.findSlotIndex(p);if(b==-1)throw new Error("Slot not found: "+p);var d=T[p];for(var C in d){var R=this.readAttachment(d[C],E,b,C,i);null!=R&&E.addAttachment(b,C,R)}}i.skins.push(E),"default"==E.name&&(i.defaultSkin=E)}for(var s=0,I=this.linkedMeshes.length;s<I;s++){var S=this.linkedMeshes[s],E=null==S.skin?i.defaultSkin:i.findSkin(S.skin);if(null==E)throw new Error("Skin not found: "+S.skin);var P=E.getAttachment(S.slotIndex,S.parent);if(null==P)throw new Error("Parent mesh not found: "+S.parent);S.mesh.setParentMesh(P),S.mesh.updateUVs()}if(this.linkedMeshes.length=0,a.events)for(var V in a.events){var F=a.events[V],c=new t.EventData(V);c.intValue=this.getValue(F,"int",0),c.floatValue=this.getValue(F,"float",0),c.stringValue=this.getValue(F,"string",""),i.events.push(c)}if(a.animations)for(var L in a.animations){var _=a.animations[L];this.readAnimation(_,L,i)}return i},e.prototype.readAttachment=function(e,n,i,a,o){var s=this.scale;a=this.getValue(e,"name",a);var h=this.getValue(e,"type","region");switch(h){case"region":var l=this.getValue(e,"path",a),u=this.attachmentLoader.newRegionAttachment(n,a,l);if(null==u)return null;u.path=l,u.x=this.getValue(e,"x",0)*s,u.y=this.getValue(e,"y",0)*s,u.scaleX=this.getValue(e,"scaleX",1),
u.scaleY=this.getValue(e,"scaleY",1),u.rotation=this.getValue(e,"rotation",0),u.width=e.width*s,u.height=e.height*s;var c=this.getValue(e,"color",null);return null!=c&&u.color.setFromString(c),u.updateOffset(),u;case"boundingbox":var d=this.attachmentLoader.newBoundingBoxAttachment(n,a);if(null==d)return null;this.readVertices(e,d,e.vertexCount<<1);var c=this.getValue(e,"color",null);return null!=c&&d.color.setFromString(c),d;case"mesh":case"linkedmesh":var l=this.getValue(e,"path",a),p=this.attachmentLoader.newMeshAttachment(n,a,l);if(null==p)return null;p.path=l;var c=this.getValue(e,"color",null);null!=c&&p.color.setFromString(c);var f=this.getValue(e,"parent",null);if(null!=f)return p.inheritDeform=this.getValue(e,"deform",!0),this.linkedMeshes.push(new r(p,this.getValue(e,"skin",null),i,f)),p;var v=e.uvs;return this.readVertices(e,p,v.length),p.triangles=e.triangles,p.regionUVs=v,p.updateUVs(),p.hullLength=2*this.getValue(e,"hull",0),p;case"path":var l=this.attachmentLoader.newPathAttachment(n,a);if(null==l)return null;l.closed=this.getValue(e,"closed",!1),l.constantSpeed=this.getValue(e,"constantSpeed",!0);var M=e.vertexCount;this.readVertices(e,l,M<<1);for(var g=t.Utils.newArray(M/3,0),m=0;m<e.lengths.length;m++)g[m]=e.lengths[m]*s;l.lengths=g;var c=this.getValue(e,"color",null);return null!=c&&l.color.setFromString(c),l;case"point":var y=this.attachmentLoader.newPointAttachment(n,a);if(null==y)return null;y.x=this.getValue(e,"x",0)*s,y.y=this.getValue(e,"y",0)*s,y.rotation=this.getValue(e,"rotation",0);var c=this.getValue(e,"color",null);return null!=c&&y.color.setFromString(c),y;case"clipping":var x=this.attachmentLoader.newClippingAttachment(n,a);if(null==x)return null;var w=this.getValue(e,"end",null);if(null!=w){var A=o.findSlot(w);if(null==A)throw new Error("Clipping end slot not found: "+w);x.endSlot=A}var M=e.vertexCount;this.readVertices(e,x,M<<1);var c=this.getValue(e,"color",null);return null!=c&&x.color.setFromString(c),x}return null},e.prototype.readVertices=function(e,r,n){var i=this.scale;r.worldVerticesLength=n;var a=e.vertices;if(n==a.length){var o=t.Utils.toFloatArray(a);if(1!=i)for(var s=0,h=a.length;s<h;s++)o[s]*=i;return void(r.vertices=o)}for(var l=new Array,u=new Array,s=0,h=a.length;s<h;){var c=a[s++];u.push(c);for(var d=s+4*c;s<d;s+=4)u.push(a[s]),l.push(a[s+1]*i),l.push(a[s+2]*i),l.push(a[s+3])}r.bones=u,r.vertices=t.Utils.toFloatArray(l)},e.prototype.readAnimation=function(e,r,n){var i=this.scale,a=new Array,o=0;if(e.slots)for(var s in e.slots){var h=e.slots[s],l=n.findSlotIndex(s);if(l==-1)throw new Error("Slot not found: "+s);for(var u in h){var c=h[u];if("attachment"==u){var d=new t.AttachmentTimeline(c.length);d.slotIndex=l;for(var p=0,f=0;f<c.length;f++){var v=c[f];d.setFrame(p++,v.time,v.name)}a.push(d),o=Math.max(o,d.frames[d.getFrameCount()-1])}else if("color"==u){var d=new t.ColorTimeline(c.length);d.slotIndex=l;for(var p=0,f=0;f<c.length;f++){var v=c[f],M=new t.Color;M.setFromString(v.color),d.setFrame(p,v.time,M.r,M.g,M.b,M.a),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.ColorTimeline.ENTRIES])}else{if("twoColor"!=u)throw new Error("Invalid timeline type for a slot: "+u+" ("+s+")");var d=new t.TwoColorTimeline(c.length);d.slotIndex=l;for(var p=0,f=0;f<c.length;f++){var v=c[f],g=new t.Color,m=new t.Color;g.setFromString(v.light),m.setFromString(v.dark),d.setFrame(p,v.time,g.r,g.g,g.b,g.a,m.r,m.g,m.b),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.TwoColorTimeline.ENTRIES])}}}if(e.bones)for(var y in e.bones){var x=e.bones[y],w=n.findBoneIndex(y);if(w==-1)throw new Error("Bone not found: "+y);for(var u in x){var c=x[u];if("rotate"===u){var d=new t.RotateTimeline(c.length);d.boneIndex=w;for(var p=0,f=0;f<c.length;f++){var v=c[f];d.setFrame(p,v.time,v.angle),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.RotateTimeline.ENTRIES])}else{if("translate"!==u&&"scale"!==u&&"shear"!==u)throw new Error("Invalid timeline type for a bone: "+u+" ("+y+")");var d=null,A=1;"scale"===u?d=new t.ScaleTimeline(c.length):"shear"===u?d=new t.ShearTimeline(c.length):(d=new t.TranslateTimeline(c.length),A=i),d.boneIndex=w;for(var p=0,f=0;f<c.length;f++){var v=c[f],T=this.getValue(v,"x",0),E=this.getValue(v,"y",0);d.setFrame(p,v.time,T*A,E*A),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.TranslateTimeline.ENTRIES])}}}if(e.ik)for(var b in e.ik){var C=e.ik[b],R=n.findIkConstraint(b),d=new t.IkConstraintTimeline(C.length);d.ikConstraintIndex=n.ikConstraints.indexOf(R);for(var p=0,f=0;f<C.length;f++){var v=C[f];d.setFrame(p,v.time,this.getValue(v,"mix",1),this.getValue(v,"bendPositive",!0)?1:-1),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.IkConstraintTimeline.ENTRIES])}if(e.transform)for(var b in e.transform){var C=e.transform[b],R=n.findTransformConstraint(b),d=new t.TransformConstraintTimeline(C.length);d.transformConstraintIndex=n.transformConstraints.indexOf(R);for(var p=0,f=0;f<C.length;f++){var v=C[f];d.setFrame(p,v.time,this.getValue(v,"rotateMix",1),this.getValue(v,"translateMix",1),this.getValue(v,"scaleMix",1),this.getValue(v,"shearMix",1)),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.TransformConstraintTimeline.ENTRIES])}if(e.paths)for(var b in e.paths){var C=e.paths[b],I=n.findPathConstraintIndex(b);if(I==-1)throw new Error("Path constraint not found: "+b);var S=n.pathConstraints[I];for(var u in C){var c=C[u];if("position"===u||"spacing"===u){var d=null,A=1;"spacing"===u?(d=new t.PathConstraintSpacingTimeline(c.length),S.spacingMode!=t.SpacingMode.Length&&S.spacingMode!=t.SpacingMode.Fixed||(A=i)):(d=new t.PathConstraintPositionTimeline(c.length),S.positionMode==t.PositionMode.Fixed&&(A=i)),d.pathConstraintIndex=I;for(var p=0,f=0;f<c.length;f++){var v=c[f];d.setFrame(p,v.time,this.getValue(v,u,0)*A),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.PathConstraintPositionTimeline.ENTRIES])}else if("mix"===u){var d=new t.PathConstraintMixTimeline(c.length);d.pathConstraintIndex=I;for(var p=0,f=0;f<c.length;f++){var v=c[f];d.setFrame(p,v.time,this.getValue(v,"rotateMix",1),this.getValue(v,"translateMix",1)),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[(d.getFrameCount()-1)*t.PathConstraintMixTimeline.ENTRIES])}}}if(e.deform)for(var P in e.deform){var V=e.deform[P],F=n.findSkin(P);if(null==F)throw new Error("Skin not found: "+P);for(var s in V){var h=V[s],l=n.findSlotIndex(s);if(l==-1)throw new Error("Slot not found: "+h.name);for(var u in h){var c=h[u],L=F.getAttachment(l,u);if(null==L)throw new Error("Deform attachment not found: "+c.name);var _=null!=L.bones,k=L.vertices,N=_?k.length/3*2:k.length,d=new t.DeformTimeline(c.length);d.slotIndex=l,d.attachment=L;for(var p=0,D=0;D<c.length;D++){var v=c[D],B=void 0,U=this.getValue(v,"vertices",null);if(null==U)B=_?t.Utils.newFloatArray(N):k;else{B=t.Utils.newFloatArray(N);var O=this.getValue(v,"offset",0);if(t.Utils.arrayCopy(U,0,B,O,U.length),1!=i)for(var f=O,X=f+U.length;f<X;f++)B[f]*=i;if(!_)for(var f=0;f<N;f++)B[f]+=k[f]}d.setFrame(p,v.time,B),this.readCurve(v,d,p),p++}a.push(d),o=Math.max(o,d.frames[d.getFrameCount()-1])}}}var Y=e.drawOrder;if(null==Y&&(Y=e.draworder),null!=Y){for(var d=new t.DrawOrderTimeline(Y.length),W=n.slots.length,p=0,D=0;D<Y.length;D++){var G=Y[D],q=null,z=this.getValue(G,"offsets",null);if(null!=z){q=t.Utils.newArray(W,-1);for(var j=t.Utils.newArray(W-z.length,0),H=0,Q=0,f=0;f<z.length;f++){var Z=z[f],l=n.findSlotIndex(Z.slot);if(l==-1)throw new Error("Slot not found: "+Z.slot);for(;H!=l;)j[Q++]=H++;q[H+Z.offset]=H++}for(;H<W;)j[Q++]=H++;for(var f=W-1;f>=0;f--)q[f]==-1&&(q[f]=j[--Q])}d.setFrame(p++,G.time,q)}a.push(d),o=Math.max(o,d.frames[d.getFrameCount()-1])}if(e.events){for(var d=new t.EventTimeline(e.events.length),p=0,f=0;f<e.events.length;f++){var K=e.events[f],J=n.findEvent(K.name);if(null==J)throw new Error("Event not found: "+K.name);var $=new t.Event(t.Utils.toSinglePrecision(K.time),J);$.intValue=this.getValue(K,"int",J.intValue),$.floatValue=this.getValue(K,"float",J.floatValue),$.stringValue=this.getValue(K,"string",J.stringValue),d.setFrame(p++,$)}a.push(d),o=Math.max(o,d.frames[d.getFrameCount()-1])}if(isNaN(o))throw new Error("Error while parsing animation, duration is NaN");n.animations.push(new t.Animation(r,a,o))},e.prototype.readCurve=function(t,e,r){if(t.curve)if("stepped"===t.curve)e.setStepped(r);else if("[object Array]"===Object.prototype.toString.call(t.curve)){var n=t.curve;e.setCurve(r,n[0],n[1],n[2],n[3])}},e.prototype.getValue=function(t,e,r){return void 0!==t[e]?t[e]:r},e.blendModeFromString=function(e){if(e=e.toLowerCase(),"normal"==e)return t.BlendMode.Normal;if("additive"==e)return t.BlendMode.Additive;if("multiply"==e)return t.BlendMode.Multiply;if("screen"==e)return t.BlendMode.Screen;throw new Error("Unknown blend mode: "+e)},e.positionModeFromString=function(e){if(e=e.toLowerCase(),"fixed"==e)return t.PositionMode.Fixed;if("percent"==e)return t.PositionMode.Percent;throw new Error("Unknown position mode: "+e)},e.spacingModeFromString=function(e){if(e=e.toLowerCase(),"length"==e)return t.SpacingMode.Length;if("fixed"==e)return t.SpacingMode.Fixed;if("percent"==e)return t.SpacingMode.Percent;throw new Error("Unknown position mode: "+e)},e.rotateModeFromString=function(e){if(e=e.toLowerCase(),"tangent"==e)return t.RotateMode.Tangent;if("chain"==e)return t.RotateMode.Chain;if("chainscale"==e)return t.RotateMode.ChainScale;throw new Error("Unknown rotate mode: "+e)},e.transformModeFromString=function(e){if(e=e.toLowerCase(),"normal"==e)return t.TransformMode.Normal;if("onlytranslation"==e)return t.TransformMode.OnlyTranslation;if("norotationorreflection"==e)return t.TransformMode.NoRotationOrReflection;if("noscale"==e)return t.TransformMode.NoScale;if("noscaleorreflection"==e)return t.TransformMode.NoScaleOrReflection;throw new Error("Unknown transform mode: "+e)},e}();t.SkeletonJson=e;var r=function(){function t(t,e,r,n){this.mesh=t,this.skin=e,this.slotIndex=r,this.parent=n}return t}()})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){if(this.attachments=new Array,null==t)throw new Error("name cannot be null.");this.name=t}return t.prototype.addAttachment=function(t,e,r){if(null==r)throw new Error("attachment cannot be null.");var n=this.attachments;t>=n.length&&(n.length=t+1),n[t]||(n[t]={}),n[t][e]=r},t.prototype.getAttachment=function(t,e){var r=this.attachments[t];return r?r[e]:null},t.prototype.attachAll=function(t,e){for(var r=0,n=0;n<t.slots.length;n++){var i=t.slots[n],a=i.getAttachment();if(a&&r<e.attachments.length){var o=e.attachments[r];for(var s in o){var h=o[s];if(a==h){var l=this.getAttachment(r,s);null!=l&&i.setAttachment(l);break}}}r++}},t}();t.Skin=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(e,r){if(this.attachmentVertices=new Array,null==e)throw new Error("data cannot be null.");if(null==r)throw new Error("bone cannot be null.");this.data=e,this.bone=r,this.color=new t.Color,this.darkColor=null==e.darkColor?null:new t.Color,this.setToSetupPose()}return e.prototype.getAttachment=function(){return this.attachment},e.prototype.setAttachment=function(t){this.attachment!=t&&(this.attachment=t,this.attachmentTime=this.bone.skeleton.time,this.attachmentVertices.length=0)},e.prototype.setAttachmentTime=function(t){this.attachmentTime=this.bone.skeleton.time-t},e.prototype.getAttachmentTime=function(){return this.bone.skeleton.time-this.attachmentTime},e.prototype.setToSetupPose=function(){this.color.setFromColor(this.data.color),null!=this.darkColor&&this.darkColor.setFromColor(this.data.darkColor),null==this.data.attachmentName?this.attachment=null:(this.attachment=null,this.setAttachment(this.bone.skeleton.getAttachment(this.data.index,this.data.attachmentName)))},e}();t.Slot=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(e,r,n){if(this.color=new t.Color(1,1,1,1),e<0)throw new Error("index must be >= 0.");if(null==r)throw new Error("name cannot be null.");if(null==n)throw new Error("boneData cannot be null.");this.index=e,this.name=r,this.boneData=n}return e}();t.SlotData=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){this._image=t}return t.prototype.getImage=function(){return this._image},t.filterFromString=function(t){switch(t.toLowerCase()){case"nearest":return r.Nearest;case"linear":return r.Linear;case"mipmap":return r.MipMap;case"mipmapnearestnearest":return r.MipMapNearestNearest;case"mipmaplinearnearest":return r.MipMapLinearNearest;case"mipmapnearestlinear":return r.MipMapNearestLinear;case"mipmaplinearlinear":return r.MipMapLinearLinear;default:throw new Error("Unknown texture filter "+t)}},t.wrapFromString=function(t){switch(t.toLowerCase()){case"mirroredtepeat":return n.MirroredRepeat;case"clamptoedge":return n.ClampToEdge;case"repeat":return n.Repeat;default:throw new Error("Unknown texture wrap "+t)}},t}();t.Texture=e;var r;(function(t){t[t.Nearest=9728]="Nearest",t[t.Linear=9729]="Linear",t[t.MipMap=9987]="MipMap",t[t.MipMapNearestNearest=9984]="MipMapNearestNearest",t[t.MipMapLinearNearest=9985]="MipMapLinearNearest",t[t.MipMapNearestLinear=9986]="MipMapNearestLinear",t[t.MipMapLinearLinear=9987]="MipMapLinearLinear"})(r=t.TextureFilter||(t.TextureFilter={}));var n;(function(t){t[t.MirroredRepeat=33648]="MirroredRepeat",t[t.ClampToEdge=33071]="ClampToEdge",t[t.Repeat=10497]="Repeat"})(n=t.TextureWrap||(t.TextureWrap={}));var i=function(){function t(){this.u=0,this.v=0,this.u2=0,this.v2=0,this.width=0,this.height=0,this.rotate=!1,this.offsetX=0,this.offsetY=0,this.originalWidth=0,this.originalHeight=0}return t}();t.TextureRegion=i;var a=function(t){function e(){return null!==t&&t.apply(this,arguments)||this}return __extends(e,t),e.prototype.setFilters=function(t,e){},e.prototype.setWraps=function(t,e){},e.prototype.dispose=function(){},e}(t.Texture);t.FakeTexture=a})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t,e){this.pages=new Array,this.regions=new Array,this.load(t,e)}return e.prototype.load=function(e,a){if(null==a)throw new Error("textureLoader cannot be null.");for(var o=new r(e),s=new Array(4),h=null;;){var l=o.readLine();if(null==l)break;if(l=l.trim(),0==l.length)h=null;else if(h){var u=new i;u.name=l,u.page=h,u.rotate="true"==o.readValue(),o.readTuple(s);var c=parseInt(s[0]),d=parseInt(s[1]);o.readTuple(s);var p=parseInt(s[0]),f=parseInt(s[1]);u.u=c/h.width,u.v=d/h.height,u.rotate?(u.u2=(c+f)/h.width,u.v2=(d+p)/h.height):(u.u2=(c+p)/h.width,u.v2=(d+f)/h.height),u.x=c,u.y=d,u.width=Math.abs(p),u.height=Math.abs(f),4==o.readTuple(s)&&4==o.readTuple(s)&&o.readTuple(s),u.originalWidth=parseInt(s[0]),u.originalHeight=parseInt(s[1]),o.readTuple(s),u.offsetX=parseInt(s[0]),u.offsetY=parseInt(s[1]),u.index=parseInt(o.readValue()),u.texture=h.texture,this.regions.push(u)}else{h=new n,h.name=l,2==o.readTuple(s)&&(h.width=parseInt(s[0]),h.height=parseInt(s[1]),o.readTuple(s)),o.readTuple(s),h.minFilter=t.Texture.filterFromString(s[0]),h.magFilter=t.Texture.filterFromString(s[1]);var v=o.readValue();h.uWrap=t.TextureWrap.ClampToEdge,h.vWrap=t.TextureWrap.ClampToEdge,"x"==v?h.uWrap=t.TextureWrap.Repeat:"y"==v?h.vWrap=t.TextureWrap.Repeat:"xy"==v&&(h.uWrap=h.vWrap=t.TextureWrap.Repeat),h.texture=a(l),h.texture.setFilters(h.minFilter,h.magFilter),h.texture.setWraps(h.uWrap,h.vWrap),h.width=h.texture.getImage().width,h.height=h.texture.getImage().height,this.pages.push(h)}}},e.prototype.findRegion=function(t){for(var e=0;e<this.regions.length;e++)if(this.regions[e].name==t)return this.regions[e];return null},e.prototype.dispose=function(){for(var t=0;t<this.pages.length;t++)this.pages[t].texture.dispose()},e}();t.TextureAtlas=e;var r=function(){function t(t){this.index=0,this.lines=t.split(/\r\n|\r|\n/)}return t.prototype.readLine=function(){return this.index>=this.lines.length?null:this.lines[this.index++]},t.prototype.readValue=function(){var t=this.readLine(),e=t.indexOf(":");if(e==-1)throw new Error("Invalid line: "+t);return t.substring(e+1).trim()},t.prototype.readTuple=function(t){var e=this.readLine(),r=e.indexOf(":");if(r==-1)throw new Error("Invalid line: "+e);for(var n=0,i=r+1;n<3;n++){var a=e.indexOf(",",i);if(a==-1)break;t[n]=e.substr(i,a-i).trim(),i=a+1}return t[n]=e.substring(i).trim(),n+1},t}(),n=function(){function t(){}return t}();t.TextureAtlasPage=n;var i=function(t){function e(){return null!==t&&t.apply(this,arguments)||this}return __extends(e,t),e}(t.TextureRegion);t.TextureAtlasRegion=i})(spine||(spine={}));var spine;(function(t){var e=function(){function e(e,r){if(this.rotateMix=0,this.translateMix=0,this.scaleMix=0,this.shearMix=0,this.temp=new t.Vector2,null==e)throw new Error("data cannot be null.");if(null==r)throw new Error("skeleton cannot be null.");this.data=e,this.rotateMix=e.rotateMix,this.translateMix=e.translateMix,this.scaleMix=e.scaleMix,this.shearMix=e.shearMix,this.bones=new Array;for(var n=0;n<e.bones.length;n++)this.bones.push(r.findBone(e.bones[n].name));this.target=r.findBone(e.target.name)}return e.prototype.apply=function(){this.update()},e.prototype.update=function(){this.data.local?this.data.relative?this.applyRelativeLocal():this.applyAbsoluteLocal():this.data.relative?this.applyRelativeWorld():this.applyAbsoluteWorld()},e.prototype.applyAbsoluteWorld=function(){for(var e=this.rotateMix,r=this.translateMix,n=this.scaleMix,i=this.shearMix,a=this.target,o=a.a,s=a.b,h=a.c,l=a.d,u=o*l-s*h>0?t.MathUtils.degRad:-t.MathUtils.degRad,c=this.data.offsetRotation*u,d=this.data.offsetShearY*u,p=this.bones,f=0,v=p.length;f<v;f++){var M=p[f],g=!1;if(0!=e){var m=M.a,y=M.b,x=M.c,w=M.d,A=Math.atan2(h,o)-Math.atan2(x,m)+c;A>t.MathUtils.PI?A-=t.MathUtils.PI2:A<-t.MathUtils.PI&&(A+=t.MathUtils.PI2),A*=e;var T=Math.cos(A),E=Math.sin(A);M.a=T*m-E*x,M.b=T*y-E*w,M.c=E*m+T*x,M.d=E*y+T*w,g=!0}if(0!=r){var b=this.temp;a.localToWorld(b.set(this.data.offsetX,this.data.offsetY)),M.worldX+=(b.x-M.worldX)*r,M.worldY+=(b.y-M.worldY)*r,g=!0}if(n>0){var C=Math.sqrt(M.a*M.a+M.c*M.c),R=Math.sqrt(o*o+h*h);C>1e-5&&(C=(C+(R-C+this.data.offsetScaleX)*n)/C),M.a*=C,M.c*=C,C=Math.sqrt(M.b*M.b+M.d*M.d),R=Math.sqrt(s*s+l*l),C>1e-5&&(C=(C+(R-C+this.data.offsetScaleY)*n)/C),M.b*=C,M.d*=C,g=!0}if(i>0){var y=M.b,w=M.d,I=Math.atan2(w,y),A=Math.atan2(l,s)-Math.atan2(h,o)-(I-Math.atan2(M.c,M.a));A>t.MathUtils.PI?A-=t.MathUtils.PI2:A<-t.MathUtils.PI&&(A+=t.MathUtils.PI2),A=I+(A+d)*i;var C=Math.sqrt(y*y+w*w);M.b=Math.cos(A)*C,M.d=Math.sin(A)*C,g=!0}g&&(M.appliedValid=!1)}},e.prototype.applyRelativeWorld=function(){for(var e=this.rotateMix,r=this.translateMix,n=this.scaleMix,i=this.shearMix,a=this.target,o=a.a,s=a.b,h=a.c,l=a.d,u=o*l-s*h>0?t.MathUtils.degRad:-t.MathUtils.degRad,c=this.data.offsetRotation*u,d=this.data.offsetShearY*u,p=this.bones,f=0,v=p.length;f<v;f++){var M=p[f],g=!1;if(0!=e){var m=M.a,y=M.b,x=M.c,w=M.d,A=Math.atan2(h,o)+c;A>t.MathUtils.PI?A-=t.MathUtils.PI2:A<-t.MathUtils.PI&&(A+=t.MathUtils.PI2),A*=e;var T=Math.cos(A),E=Math.sin(A);M.a=T*m-E*x,M.b=T*y-E*w,M.c=E*m+T*x,M.d=E*y+T*w,g=!0}if(0!=r){var b=this.temp;a.localToWorld(b.set(this.data.offsetX,this.data.offsetY)),M.worldX+=b.x*r,M.worldY+=b.y*r,g=!0}if(n>0){var C=(Math.sqrt(o*o+h*h)-1+this.data.offsetScaleX)*n+1;M.a*=C,M.c*=C,C=(Math.sqrt(s*s+l*l)-1+this.data.offsetScaleY)*n+1,M.b*=C,M.d*=C,g=!0}if(i>0){var A=Math.atan2(l,s)-Math.atan2(h,o);A>t.MathUtils.PI?A-=t.MathUtils.PI2:A<-t.MathUtils.PI&&(A+=t.MathUtils.PI2);var y=M.b,w=M.d;A=Math.atan2(w,y)+(A-t.MathUtils.PI/2+d)*i;var C=Math.sqrt(y*y+w*w);M.b=Math.cos(A)*C,M.d=Math.sin(A)*C,g=!0}g&&(M.appliedValid=!1)}},e.prototype.applyAbsoluteLocal=function(){var t=this.rotateMix,e=this.translateMix,r=this.scaleMix,n=this.shearMix,i=this.target;i.appliedValid||i.updateAppliedTransform();for(var a=this.bones,o=0,s=a.length;o<s;o++){var h=a[o];h.appliedValid||h.updateAppliedTransform();var l=h.arotation;if(0!=t){var u=i.arotation-l+this.data.offsetRotation;u-=360*(16384-(16384.499999999996-u/360|0)),l+=u*t}var c=h.ax,d=h.ay;0!=e&&(c+=(i.ax-c+this.data.offsetX)*e,d+=(i.ay-d+this.data.offsetY)*e);var p=h.ascaleX,f=h.ascaleY;r>0&&(p>1e-5&&(p=(p+(i.ascaleX-p+this.data.offsetScaleX)*r)/p),f>1e-5&&(f=(f+(i.ascaleY-f+this.data.offsetScaleY)*r)/f));var v=h.ashearY;if(n>0){var u=i.ashearY-v+this.data.offsetShearY;u-=360*(16384-(16384.499999999996-u/360|0)),h.shearY+=u*n}h.updateWorldTransformWith(c,d,l,p,f,h.ashearX,v)}},e.prototype.applyRelativeLocal=function(){var t=this.rotateMix,e=this.translateMix,r=this.scaleMix,n=this.shearMix,i=this.target;i.appliedValid||i.updateAppliedTransform();for(var a=this.bones,o=0,s=a.length;o<s;o++){var h=a[o];h.appliedValid||h.updateAppliedTransform();var l=h.arotation;0!=t&&(l+=(i.arotation+this.data.offsetRotation)*t);var u=h.ax,c=h.ay;0!=e&&(u+=(i.ax+this.data.offsetX)*e,c+=(i.ay+this.data.offsetY)*e);var d=h.ascaleX,p=h.ascaleY;r>0&&(d>1e-5&&(d*=(i.ascaleX-1+this.data.offsetScaleX)*r+1),p>1e-5&&(p*=(i.ascaleY-1+this.data.offsetScaleY)*r+1));var f=h.ashearY;n>0&&(f+=(i.ashearY+this.data.offsetShearY)*n),h.updateWorldTransformWith(u,c,l,d,p,h.ashearX,f)}},e.prototype.getOrder=function(){return this.data.order},e}();t.TransformConstraint=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(t){if(this.order=0,this.bones=new Array,this.rotateMix=0,this.translateMix=0,this.scaleMix=0,this.shearMix=0,this.offsetRotation=0,this.offsetX=0,this.offsetY=0,this.offsetScaleX=0,this.offsetScaleY=0,this.offsetShearY=0,this.relative=!1,this.local=!1,null==t)throw new Error("name cannot be null.");this.name=t}return t}();t.TransformConstraintData=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(){this.convexPolygons=new Array,this.convexPolygonsIndices=new Array,this.indicesArray=new Array,this.isConcaveArray=new Array,this.triangles=new Array,this.polygonPool=new t.Pool(function(){return new Array}),this.polygonIndicesPool=new t.Pool(function(){return new Array})}return e.prototype.triangulate=function(t){var r=t,n=t.length>>1,i=this.indicesArray;i.length=0;for(var a=0;a<n;a++)i[a]=a;var o=this.isConcaveArray;o.length=0;for(var a=0,s=n;a<s;++a)o[a]=e.isConcave(a,n,r,i);var h=this.triangles;for(h.length=0;n>3;){for(var l=n-1,a=0,u=1;;){t:if(!o[a]){for(var c=i[l]<<1,d=i[a]<<1,p=i[u]<<1,f=r[c],v=r[c+1],M=r[d],g=r[d+1],m=r[p],y=r[p+1],x=(u+1)%n;x!=l;x=(x+1)%n)if(o[x]){var w=i[x]<<1,A=r[w],T=r[w+1];if(e.positiveArea(m,y,f,v,A,T)&&e.positiveArea(f,v,M,g,A,T)&&e.positiveArea(M,g,m,y,A,T))break t}break}if(0==u){do{if(!o[a])break;a--}while(a>0);break}l=a,a=u,u=(u+1)%n}h.push(i[(n+a-1)%n]),h.push(i[a]),h.push(i[(a+1)%n]),i.splice(a,1),o.splice(a,1),n--;var E=(n+a-1)%n,b=a==n?0:a;o[E]=e.isConcave(E,n,r,i),o[b]=e.isConcave(b,n,r,i)}return 3==n&&(h.push(i[2]),h.push(i[0]),h.push(i[1])),h},e.prototype.decompose=function(t,r){var n=t,i=this.convexPolygons;this.polygonPool.freeAll(i),i.length=0;var a=this.convexPolygonsIndices;this.polygonIndicesPool.freeAll(a),a.length=0;var o=this.polygonIndicesPool.obtain();o.length=0;var s=this.polygonPool.obtain();s.length=0;for(var h=-1,l=0,u=0,c=r.length;u<c;u+=3){var d=r[u]<<1,p=r[u+1]<<1,f=r[u+2]<<1,v=n[d],M=n[d+1],g=n[p],m=n[p+1],y=n[f],x=n[f+1],w=!1;if(h==d){var A=s.length-4,T=e.winding(s[A],s[A+1],s[A+2],s[A+3],y,x),E=e.winding(y,x,s[0],s[1],s[2],s[3]);T==l&&E==l&&(s.push(y),s.push(x),o.push(f),w=!0)}w||(s.length>0?(i.push(s),a.push(o)):(this.polygonPool.free(s),this.polygonIndicesPool.free(o)),s=this.polygonPool.obtain(),s.length=0,s.push(v),s.push(M),s.push(g),s.push(m),s.push(y),s.push(x),o=this.polygonIndicesPool.obtain(),o.length=0,o.push(d),o.push(p),o.push(f),l=e.winding(v,M,g,m,y,x),h=d)}s.length>0&&(i.push(s),a.push(o));for(var u=0,c=i.length;u<c;u++)if(o=a[u],0!=o.length){var b=o[0],C=o[o.length-1];s=i[u];for(var A=s.length-4,R=s[A],I=s[A+1],S=s[A+2],P=s[A+3],V=s[0],F=s[1],L=s[2],_=s[3],k=e.winding(R,I,S,P,V,F),N=0;N<c;N++)if(N!=u){var D=a[N];if(3==D.length){var B=D[0],U=D[1],O=D[2],X=i[N],y=X[X.length-2],x=X[X.length-1];if(B==b&&U==C){var T=e.winding(R,I,S,P,y,x),E=e.winding(y,x,V,F,L,_);T==k&&E==k&&(X.length=0,D.length=0,s.push(y),s.push(x),o.push(O),R=S,I=P,S=y,P=x,N=0)}}}}for(var u=i.length-1;u>=0;u--)s=i[u],0==s.length&&(i.splice(u,1),this.polygonPool.free(s),o=a[u],a.splice(u,1),this.polygonIndicesPool.free(o));return i},e.isConcave=function(t,e,r,n){var i=n[(e+t-1)%e]<<1,a=n[t]<<1,o=n[(t+1)%e]<<1;return!this.positiveArea(r[i],r[i+1],r[a],r[a+1],r[o],r[o+1])},e.positiveArea=function(t,e,r,n,i,a){return t*(a-n)+r*(e-a)+i*(n-e)>=0},e.winding=function(t,e,r,n,i,a){var o=r-t,s=n-e;return i*s-a*o+o*e-t*s>=0?1:-1},e}();t.Triangulator=e})(spine||(spine={}));var spine;(function(t){var e=function(){function t(){this.array=new Array}return t.prototype.add=function(t){var e=this.contains(t);return this.array[0|t]=0|t,!e},t.prototype.contains=function(t){return void 0!=this.array[0|t]},t.prototype.remove=function(t){this.array[0|t]=void 0},t.prototype.clear=function(){this.array.length=0},t}();t.IntSet=e;var r=function(){function t(t,e,r,n){void 0===t&&(t=0),void 0===e&&(e=0),void 0===r&&(r=0),void 0===n&&(n=0),this.r=t,this.g=e,this.b=r,this.a=n}return t.prototype.set=function(t,e,r,n){return this.r=t,this.g=e,this.b=r,this.a=n,this.clamp(),this},t.prototype.setFromColor=function(t){return this.r=t.r,this.g=t.g,this.b=t.b,this.a=t.a,this},t.prototype.setFromString=function(t){return t="#"==t.charAt(0)?t.substr(1):t,this.r=parseInt(t.substr(0,2),16)/255,this.g=parseInt(t.substr(2,2),16)/255,this.b=parseInt(t.substr(4,2),16)/255,this.a=(8!=t.length?255:parseInt(t.substr(6,2),16))/255,this},t.prototype.add=function(t,e,r,n){return this.r+=t,this.g+=e,this.b+=r,this.a+=n,this.clamp(),this},t.prototype.clamp=function(){return this.r<0?this.r=0:this.r>1&&(this.r=1),this.g<0?this.g=0:this.g>1&&(this.g=1),this.b<0?this.b=0:this.b>1&&(this.b=1),this.a<0?this.a=0:this.a>1&&(this.a=1),this},t.WHITE=new t(1,1,1,1),t.RED=new t(1,0,0,1),t.GREEN=new t(0,1,0,1),t.BLUE=new t(0,0,1,1),t.MAGENTA=new t(1,0,1,1),t}();t.Color=r;var n=function(){function t(){}return t.clamp=function(t,e,r){return t<e?e:t>r?r:t},t.cosDeg=function(e){return Math.cos(e*t.degRad)},t.sinDeg=function(e){return Math.sin(e*t.degRad)},t.signum=function(t){return t>0?1:t<0?-1:0},t.toInt=function(t){return t>0?Math.floor(t):Math.ceil(t)},t.cbrt=function(t){var e=Math.pow(Math.abs(t),1/3);return t<0?-e:e},t.randomTriangular=function(e,r){return t.randomTriangularWith(e,r,.5*(e+r))},t.randomTriangularWith=function(t,e,r){var n=Math.random(),i=e-t;return n<=(r-t)/i?t+Math.sqrt(n*i*(r-t)):e-Math.sqrt((1-n)*i*(e-r))},t.PI=3.1415927,t.PI2=2*t.PI,t.radiansToDegrees=180/t.PI,t.radDeg=t.radiansToDegrees,t.degreesToRadians=t.PI/180,t.degRad=t.degreesToRadians,t}();t.MathUtils=n;var i=function(){function t(){}return t.prototype.apply=function(t,e,r){return t+(e-t)*this.applyInternal(r)},t}();t.Interpolation=i;var a=function(t){function e(e){var r=t.call(this)||this;return r.power=2,r.power=e,r}return __extends(e,t),e.prototype.applyInternal=function(t){return t<=.5?Math.pow(2*t,this.power)/2:Math.pow(2*(t-1),this.power)/(this.power%2==0?-2:2)+1},e}(i);t.Pow=a;var o=function(t){function e(e){return t.call(this,e)||this}return __extends(e,t),e.prototype.applyInternal=function(t){return Math.pow(t-1,this.power)*(this.power%2==0?-1:1)+1},e}(a);t.PowOut=o;var s=function(){function t(){}return t.arrayCopy=function(t,e,r,n,i){for(var a=e,o=n;a<e+i;a++,o++)r[o]=t[a]},t.setArraySize=function(t,e,r){void 0===r&&(r=0);var n=t.length;if(n==e)return t;if(t.length=e,n<e)for(var i=n;i<e;i++)t[i]=r;return t},t.ensureArrayCapacity=function(e,r,n){return void 0===n&&(n=0),e.length>=r?e:t.setArraySize(e,r,n)},t.newArray=function(t,e){for(var r=new Array(t),n=0;n<t;n++)r[n]=e;return r},t.newFloatArray=function(e){if(t.SUPPORTS_TYPED_ARRAYS)return new Float32Array(e);for(var r=new Array(e),n=0;n<r.length;n++)r[n]=0;return r},t.newShortArray=function(e){if(t.SUPPORTS_TYPED_ARRAYS)return new Int16Array(e);for(var r=new Array(e),n=0;n<r.length;n++)r[n]=0;return r},t.toFloatArray=function(e){return t.SUPPORTS_TYPED_ARRAYS?new Float32Array(e):e},t.toSinglePrecision=function(e){return t.SUPPORTS_TYPED_ARRAYS?Math.fround(e):e},t.webkit602BugfixHelper=function(t,e){},t.SUPPORTS_TYPED_ARRAYS="undefined"!=typeof Float32Array,t}();t.Utils=s;var h=function(){function t(){}return t.logBones=function(t){for(var e=0;e<t.bones.length;e++){var r=t.bones[e];console.log(r.data.name+", "+r.a+", "+r.b+", "+r.c+", "+r.d+", "+r.worldX+", "+r.worldY)}},t}();t.DebugUtils=h;var l=function(){function t(t){this.items=new Array,this.instantiator=t}return t.prototype.obtain=function(){return this.items.length>0?this.items.pop():this.instantiator()},t.prototype.free=function(t){t.reset&&t.reset(),this.items.push(t)},t.prototype.freeAll=function(t){for(var e=0;e<t.length;e++)t[e].reset&&t[e].reset(),this.items[e]=t[e]},t.prototype.clear=function(){this.items.length=0},t}();t.Pool=l;var u=function(){function t(t,e){void 0===t&&(t=0),void 0===e&&(e=0),this.x=t,this.y=e}return t.prototype.set=function(t,e){return this.x=t,this.y=e,this},t.prototype.length=function(){var t=this.x,e=this.y;return Math.sqrt(t*t+e*e)},t.prototype.normalize=function(){var t=this.length();return 0!=t&&(this.x/=t,this.y/=t),this},t}();t.Vector2=u;var c=function(){function t(){this.maxDelta=.064,this.framesPerSecond=0,this.delta=0,this.totalTime=0,this.lastTime=Date.now()/1e3,this.frameCount=0,this.frameTime=0}return t.prototype.update=function(){var t=Date.now()/1e3;this.delta=t-this.lastTime,this.frameTime+=this.delta,this.totalTime+=this.delta,this.delta>this.maxDelta&&(this.delta=this.maxDelta),this.lastTime=t,this.frameCount++,this.frameTime>1&&(this.framesPerSecond=this.frameCount/this.frameTime,this.frameTime=0,this.frameCount=0)},t}();t.TimeKeeper=c;var d=function(){function t(t){void 0===t&&(t=32),this.addedValues=0,this.lastValue=0,this.mean=0,this.dirty=!0,this.values=new Array(t)}return t.prototype.hasEnoughData=function(){return this.addedValues>=this.values.length},t.prototype.addValue=function(t){this.addedValues<this.values.length&&this.addedValues++,this.values[this.lastValue++]=t,this.lastValue>this.values.length-1&&(this.lastValue=0),this.dirty=!0},t.prototype.getMean=function(){if(this.hasEnoughData()){if(this.dirty){for(var t=0,e=0;e<this.values.length;e++)t+=this.values[e];this.mean=t/this.values.length,this.dirty=!1}return this.mean}return 0},t}();t.WindowedMean=d})(spine||(spine={})),function(){Math.fround||(Math.fround=function(t){return function(e){return t[0]=e,t[0]}}(new Float32Array(1)))}();var spine;(function(t){var e=function(){function t(t){if(null==t)throw new Error("name cannot be null.");this.name=t}return t}();t.Attachment=e;var r=function(t){function e(r){var n=t.call(this,r)||this;return n.id=(65535&e.nextID++)<<11,n.worldVerticesLength=0,n}return __extends(e,t),e.prototype.computeWorldVertices=function(t,e,r,n,i,a){r=i+(r>>1)*a;var o=t.bone.skeleton,s=t.attachmentVertices,h=this.vertices,l=this.bones;if(null!=l){for(var u=0,c=0,d=0;d<e;d+=2){var p=l[u];u+=p+1,c+=p}var f=o.bones;if(0==s.length)for(var v=i,M=3*c;v<r;v+=a){var g=0,m=0,p=l[u++];for(p+=u;u<p;u++,M+=3){var y=f[l[u]],x=h[M],w=h[M+1],A=h[M+2];g+=(x*y.a+w*y.b+y.worldX)*A,m+=(x*y.c+w*y.d+y.worldY)*A}n[v]=g,n[v+1]=m}else for(var T=s,v=i,M=3*c,E=c<<1;v<r;v+=a){var g=0,m=0,p=l[u++];for(p+=u;u<p;u++,M+=3,E+=2){var y=f[l[u]],x=h[M]+T[E],w=h[M+1]+T[E+1],A=h[M+2];g+=(x*y.a+w*y.b+y.worldX)*A,m+=(x*y.c+w*y.d+y.worldY)*A}n[v]=g,n[v+1]=m}}else{s.length>0&&(h=s);for(var y=t.bone,b=y.worldX,C=y.worldY,R=y.a,M=y.b,I=y.c,S=y.d,P=e,v=i;v<r;P+=2,v+=a){var x=h[P],w=h[P+1];n[v]=x*R+w*M+b,n[v+1]=x*I+w*S+C}}},e.prototype.applyDeform=function(t){return this==t},e.nextID=0,e}(e);t.VertexAttachment=r})(spine||(spine={}));var spine;(function(t){var e;(function(t){t[t.Region=0]="Region",t[t.BoundingBox=1]="BoundingBox",
t[t.Mesh=2]="Mesh",t[t.LinkedMesh=3]="LinkedMesh",t[t.Path=4]="Path",t[t.Point=5]="Point",t[t.Clipping=6]="Clipping"})(e=t.AttachmentType||(t.AttachmentType={}))})(spine||(spine={}));var spine;(function(t){var e=function(e){function r(r){var n=e.call(this,r)||this;return n.color=new t.Color(1,1,1,1),n}return __extends(r,e),r}(t.VertexAttachment);t.BoundingBoxAttachment=e})(spine||(spine={}));var spine;(function(t){var e=function(e){function r(r){var n=e.call(this,r)||this;return n.color=new t.Color(.2275,.2275,.8078,1),n}return __extends(r,e),r}(t.VertexAttachment);t.ClippingAttachment=e})(spine||(spine={}));var spine;(function(t){var e=function(e){function r(r){var n=e.call(this,r)||this;return n.color=new t.Color(1,1,1,1),n.inheritDeform=!1,n.tempColor=new t.Color(0,0,0,0),n}return __extends(r,e),r.prototype.updateUVs=function(){var e=0,r=0,n=0,i=0;null==this.region?(e=r=0,n=i=1):(e=this.region.u,r=this.region.v,n=this.region.u2-e,i=this.region.v2-r);var a=this.regionUVs;null!=this.uvs&&this.uvs.length==a.length||(this.uvs=t.Utils.newFloatArray(a.length));var o=this.uvs;if(this.region.rotate)for(var s=0,h=o.length;s<h;s+=2)o[s]=e+a[s+1]*n,o[s+1]=r+i-a[s]*i;else for(var s=0,h=o.length;s<h;s+=2)o[s]=e+a[s]*n,o[s+1]=r+a[s+1]*i},r.prototype.applyDeform=function(t){return this==t||this.inheritDeform&&this.parentMesh==t},r.prototype.getParentMesh=function(){return this.parentMesh},r.prototype.setParentMesh=function(t){this.parentMesh=t,null!=t&&(this.bones=t.bones,this.vertices=t.vertices,this.worldVerticesLength=t.worldVerticesLength,this.regionUVs=t.regionUVs,this.triangles=t.triangles,this.hullLength=t.hullLength,this.worldVerticesLength=t.worldVerticesLength)},r}(t.VertexAttachment);t.MeshAttachment=e})(spine||(spine={}));var spine;(function(t){var e=function(e){function r(r){var n=e.call(this,r)||this;return n.closed=!1,n.constantSpeed=!1,n.color=new t.Color(1,1,1,1),n}return __extends(r,e),r}(t.VertexAttachment);t.PathAttachment=e})(spine||(spine={}));var spine;(function(t){var e=function(e){function r(r){var n=e.call(this,r)||this;return n.color=new t.Color(.38,.94,0,1),n}return __extends(r,e),r.prototype.computeWorldPosition=function(t,e){return e.x=this.x*t.a+this.y*t.b+t.worldX,e.y=this.x*t.c+this.y*t.d+t.worldY,e},r.prototype.computeWorldRotation=function(e){var r=t.MathUtils.cosDeg(this.rotation),n=t.MathUtils.sinDeg(this.rotation),i=r*e.a+n*e.b,a=r*e.c+n*e.d;return Math.atan2(a,i)*t.MathUtils.radDeg},r}(t.VertexAttachment);t.PointAttachment=e})(spine||(spine={}));var spine;(function(t){var e=function(e){function r(r){var n=e.call(this,r)||this;return n.x=0,n.y=0,n.scaleX=1,n.scaleY=1,n.rotation=0,n.width=0,n.height=0,n.color=new t.Color(1,1,1,1),n.offset=t.Utils.newFloatArray(8),n.uvs=t.Utils.newFloatArray(8),n.tempColor=new t.Color(1,1,1,1),n}return __extends(r,e),r.prototype.updateOffset=function(){var t=this.width/this.region.originalWidth*this.scaleX,e=this.height/this.region.originalHeight*this.scaleY,n=-this.width/2*this.scaleX+this.region.offsetX*t,i=-this.height/2*this.scaleY+this.region.offsetY*e,a=n+this.region.width*t,o=i+this.region.height*e,s=this.rotation*Math.PI/180,h=Math.cos(s),l=Math.sin(s),u=n*h+this.x,c=n*l,d=i*h+this.y,p=i*l,f=a*h+this.x,v=a*l,M=o*h+this.y,g=o*l,m=this.offset;m[r.OX1]=u-p,m[r.OY1]=d+c,m[r.OX2]=u-g,m[r.OY2]=M+c,m[r.OX3]=f-g,m[r.OY3]=M+v,m[r.OX4]=f-p,m[r.OY4]=d+v},r.prototype.setRegion=function(t){this.region=t;var e=this.uvs;t.rotate?(e[2]=t.u,e[3]=t.v2,e[4]=t.u,e[5]=t.v,e[6]=t.u2,e[7]=t.v,e[0]=t.u2,e[1]=t.v2):(e[0]=t.u,e[1]=t.v2,e[2]=t.u,e[3]=t.v,e[4]=t.u2,e[5]=t.v,e[6]=t.u2,e[7]=t.v2)},r.prototype.computeWorldVertices=function(t,e,n,i){var a=this.offset,o=t.worldX,s=t.worldY,h=t.a,l=t.b,u=t.c,c=t.d,d=0,p=0;d=a[r.OX1],p=a[r.OY1],e[n]=d*h+p*l+o,e[n+1]=d*u+p*c+s,n+=i,d=a[r.OX2],p=a[r.OY2],e[n]=d*h+p*l+o,e[n+1]=d*u+p*c+s,n+=i,d=a[r.OX3],p=a[r.OY3],e[n]=d*h+p*l+o,e[n+1]=d*u+p*c+s,n+=i,d=a[r.OX4],p=a[r.OY4],e[n]=d*h+p*l+o,e[n+1]=d*u+p*c+s},r.OX1=0,r.OY1=1,r.OX2=2,r.OY2=3,r.OX3=4,r.OY3=5,r.OX4=6,r.OY4=7,r.X1=0,r.Y1=1,r.C1R=2,r.C1G=3,r.C1B=4,r.C1A=5,r.U1=6,r.V1=7,r.X2=8,r.Y2=9,r.C2R=10,r.C2G=11,r.C2B=12,r.C2A=13,r.U2=14,r.V2=15,r.X3=16,r.Y3=17,r.C3R=18,r.C3G=19,r.C3B=20,r.C3A=21,r.U3=22,r.V3=23,r.X4=24,r.Y4=25,r.C4R=26,r.C4G=27,r.C4B=28,r.C4A=29,r.U4=30,r.V4=31,r}(t.Attachment);t.RegionAttachment=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t,e){this.jitterX=0,this.jitterY=0,this.jitterX=t,this.jitterY=e}return e.prototype.begin=function(t){},e.prototype.transform=function(e,r,n,i){e.x+=t.MathUtils.randomTriangular(-this.jitterX,this.jitterY),e.y+=t.MathUtils.randomTriangular(-this.jitterX,this.jitterY)},e.prototype.end=function(){},e}();t.JitterEffect=e})(spine||(spine={}));var spine;(function(t){var e=function(){function e(t){this.centerX=0,this.centerY=0,this.radius=0,this.angle=0,this.worldX=0,this.worldY=0,this.radius=t}return e.prototype.begin=function(t){this.worldX=t.x+this.centerX,this.worldY=t.y+this.centerY},e.prototype.transform=function(r,n,i,a){var o=this.angle*t.MathUtils.degreesToRadians,s=r.x-this.worldX,h=r.y-this.worldY,l=Math.sqrt(s*s+h*h);if(l<this.radius){var u=e.interpolation.apply(0,o,(this.radius-l)/this.radius),c=Math.cos(u),d=Math.sin(u);r.x=c*s-d*h+this.worldX,r.y=d*s+c*h+this.worldY}},e.prototype.end=function(){},e.interpolation=new t.PowOut(2),e}();t.SwirlEffect=e})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(e){function r(r,n){return void 0===n&&(n=""),e.call(this,function(e){return new t.webgl.GLTexture(r,e)},n)||this}return __extends(r,e),r}(t.AssetManager);e.AssetManager=r})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(t){var e=function(){function e(e,r){this.position=new t.Vector3(0,0,0),this.direction=new t.Vector3(0,0,-1),this.up=new t.Vector3(0,1,0),this.near=0,this.far=100,this.zoom=1,this.viewportWidth=0,this.viewportHeight=0,this.projectionView=new t.Matrix4,this.inverseProjectionView=new t.Matrix4,this.projection=new t.Matrix4,this.view=new t.Matrix4,this.tmp=new t.Vector3,this.viewportWidth=e,this.viewportHeight=r,this.update()}return e.prototype.update=function(){var t=this.projection,e=this.view,r=this.projectionView,n=this.inverseProjectionView,i=this.zoom,a=this.viewportWidth,o=this.viewportHeight;t.ortho(i*(-a/2),i*(a/2),i*(-o/2),i*(o/2),this.near,this.far),e.lookAt(this.position,this.direction,this.up),r.set(t.values),r.multiply(e),n.set(r.values).invert()},e.prototype.screenToWorld=function(t,e,r){var n=t.x,i=r-t.y-1,a=this.tmp;return a.x=2*n/e-1,a.y=2*i/r-1,a.z=2*t.z-1,a.project(this.inverseProjectionView),t.set(a.x,a.y,a.z),t},e.prototype.setViewport=function(t,e){this.viewportWidth=t,this.viewportHeight=e},e}();t.OrthoCamera=e})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(t){function r(r,n,i){void 0===i&&(i=!1);var a=t.call(this,n)||this;return a.texture=null,a.boundUnit=0,a.useMipMaps=!1,a.context=r instanceof e.ManagedWebGLRenderingContext?r:new e.ManagedWebGLRenderingContext(r),a.useMipMaps=i,a.restore(),a.context.addRestorable(a),a}return __extends(r,t),r.prototype.setFilters=function(t,e){var r=this.context.gl;this.bind(),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MIN_FILTER,t),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_MAG_FILTER,e)},r.prototype.setWraps=function(t,e){var r=this.context.gl;this.bind(),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_WRAP_S,t),r.texParameteri(r.TEXTURE_2D,r.TEXTURE_WRAP_T,e)},r.prototype.update=function(t){var e=this.context.gl;this.texture||(this.texture=this.context.gl.createTexture()),this.bind(),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,this._image),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,t?e.LINEAR_MIPMAP_LINEAR:e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),t&&e.generateMipmap(e.TEXTURE_2D)},r.prototype.restore=function(){this.texture=null,this.update(this.useMipMaps)},r.prototype.bind=function(t){void 0===t&&(t=0);var e=this.context.gl;this.boundUnit=t,e.activeTexture(e.TEXTURE0+t),e.bindTexture(e.TEXTURE_2D,this.texture)},r.prototype.unbind=function(){var t=this.context.gl;t.activeTexture(t.TEXTURE0+this.boundUnit),t.bindTexture(t.TEXTURE_2D,null)},r.prototype.dispose=function(){this.context.removeRestorable(this);var t=this.context.gl;t.deleteTexture(this.texture)},r}(t.Texture);e.GLTexture=r})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function e(e){this.lastX=0,this.lastY=0,this.buttonDown=!1,this.currTouch=null,this.touchesPool=new t.Pool(function(){return new t.webgl.Touch(0,0,0)}),this.listeners=new Array,this.element=e,this.setupCallbacks(e)}return e.prototype.setupCallbacks=function(t){var e=this;t.addEventListener("mousedown",function(r){if(r instanceof MouseEvent){for(var n=t.getBoundingClientRect(),i=r.clientX-n.left,a=r.clientY-n.top,o=e.listeners,s=0;s<o.length;s++)o[s].down(i,a);e.lastX=i,e.lastY=a,e.buttonDown=!0}},!0),t.addEventListener("mousemove",function(r){if(r instanceof MouseEvent){for(var n=t.getBoundingClientRect(),i=r.clientX-n.left,a=r.clientY-n.top,o=e.listeners,s=0;s<o.length;s++)e.buttonDown?o[s].dragged(i,a):o[s].moved(i,a);e.lastX=i,e.lastY=a}},!0),t.addEventListener("mouseup",function(r){if(r instanceof MouseEvent){for(var n=t.getBoundingClientRect(),i=r.clientX-n.left,a=r.clientY-n.top,o=e.listeners,s=0;s<o.length;s++)o[s].up(i,a);e.lastX=i,e.lastY=a,e.buttonDown=!1}},!0),t.addEventListener("touchstart",function(r){if(null==e.currTouch){for(var n=r.changedTouches,i=0;i<n.length;i++){var a=n[i],o=t.getBoundingClientRect(),s=a.clientX-o.left,h=a.clientY-o.top;e.currTouch=e.touchesPool.obtain(),e.currTouch.identifier=a.identifier,e.currTouch.x=s,e.currTouch.y=h;break}for(var l=e.listeners,u=0;u<l.length;u++)l[u].down(e.currTouch.x,e.currTouch.y);console.log("Start "+e.currTouch.x+", "+e.currTouch.y),e.lastX=e.currTouch.x,e.lastY=e.currTouch.y,e.buttonDown=!0,r.preventDefault()}},!1),t.addEventListener("touchend",function(r){for(var n=r.changedTouches,i=0;i<n.length;i++){var a=n[i];if(e.currTouch.identifier===a.identifier){var o=t.getBoundingClientRect(),s=e.currTouch.x=a.clientX-o.left,h=e.currTouch.y=a.clientY-o.top;e.touchesPool.free(e.currTouch);for(var l=e.listeners,u=0;u<l.length;u++)l[u].up(s,h);console.log("End "+s+", "+h),e.lastX=s,e.lastY=h,e.buttonDown=!1,e.currTouch=null;break}}r.preventDefault()},!1),t.addEventListener("touchcancel",function(r){for(var n=r.changedTouches,i=0;i<n.length;i++){var a=n[i];if(e.currTouch.identifier===a.identifier){var o=t.getBoundingClientRect(),s=e.currTouch.x=a.clientX-o.left,h=e.currTouch.y=a.clientY-o.top;e.touchesPool.free(e.currTouch);for(var l=e.listeners,u=0;u<l.length;u++)l[u].up(s,h);console.log("End "+s+", "+h),e.lastX=s,e.lastY=h,e.buttonDown=!1,e.currTouch=null;break}}r.preventDefault()},!1),t.addEventListener("touchmove",function(r){if(null!=e.currTouch){for(var n=r.changedTouches,i=0;i<n.length;i++){var a=n[i];if(e.currTouch.identifier===a.identifier){for(var o=t.getBoundingClientRect(),s=a.clientX-o.left,h=a.clientY-o.top,l=e.listeners,u=0;u<l.length;u++)l[u].dragged(s,h);console.log("Drag "+s+", "+h),e.lastX=e.currTouch.x=s,e.lastY=e.currTouch.y=h;break}}r.preventDefault()}},!1)},e.prototype.addListener=function(t){this.listeners.push(t)},e.prototype.removeListener=function(t){var e=this.listeners.indexOf(t);e>-1&&this.listeners.splice(e,1)},e}();e.Input=r;var n=function(){function t(t,e,r){this.identifier=t,this.x=e,this.y=r}return t}();e.Touch=n})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function r(e){if(this.logo=null,this.spinner=null,this.angle=0,this.fadeOut=0,this.timeKeeper=new t.TimeKeeper,this.backgroundColor=new t.Color(.135,.135,.135,1),this.tempColor=new t.Color,this.firstDraw=0,this.renderer=e,this.timeKeeper.maxDelta=9,null===r.logoImg){var n=navigator.userAgent.indexOf("Safari")>-1;r.logoImg=new Image,r.logoImg.src=r.SPINE_LOGO_DATA,n||(r.logoImg.crossOrigin="anonymous"),r.logoImg.onload=function(t){r.loaded++},r.spinnerImg=new Image,r.spinnerImg.src=r.SPINNER_DATA,n||(r.spinnerImg.crossOrigin="anonymous"),r.spinnerImg.onload=function(t){r.loaded++}}}return r.prototype.draw=function(t){if(void 0===t&&(t=!1),!(t&&this.fadeOut>r.FADE_SECONDS)){this.timeKeeper.update();var n=Math.abs(Math.sin(this.timeKeeper.totalTime+.75));this.angle-=360*this.timeKeeper.delta*(1+1.5*Math.pow(n,5));var i=this.renderer,a=i.canvas,o=i.context.gl,s=i.camera.position.x,h=i.camera.position.y;if(i.camera.position.set(a.width/2,a.height/2,0),i.camera.viewportWidth=a.width,i.camera.viewportHeight=a.height,i.resize(e.ResizeMode.Stretch),t){if(this.fadeOut+=this.timeKeeper.delta*(this.timeKeeper.totalTime<1?2:1),this.fadeOut>r.FADE_SECONDS)return void i.camera.position.set(s,h,0);n=1-this.fadeOut/r.FADE_SECONDS,this.tempColor.setFromColor(this.backgroundColor),this.tempColor.a=1-(n-1)*(n-1),i.begin(),i.quad(!0,0,0,a.width,0,a.width,a.height,0,a.height,this.tempColor,this.tempColor,this.tempColor,this.tempColor),i.end()}else o.clearColor(this.backgroundColor.r,this.backgroundColor.g,this.backgroundColor.b,this.backgroundColor.a),o.clear(o.COLOR_BUFFER_BIT),this.tempColor.a=1;if(this.tempColor.set(1,1,1,this.tempColor.a),2==r.loaded){null===this.logo&&(this.logo=new e.GLTexture(i.context,r.logoImg),this.spinner=new e.GLTexture(i.context,r.spinnerImg)),this.logo.update(!1),this.spinner.update(!1);var l=this.logo.getImage().width,u=this.logo.getImage().height,c=this.spinner.getImage().width,d=this.spinner.getImage().height;i.batcher.setBlendMode(o.SRC_ALPHA,o.ONE_MINUS_SRC_ALPHA),i.begin(),i.drawTexture(this.logo,(a.width-l)/2,(a.height-u)/2,l,u,this.tempColor),i.drawTextureRotated(this.spinner,(a.width-c)/2,(a.height-d)/2,c,d,c/2,d/2,this.angle,this.tempColor),i.end(),i.camera.position.set(s,h,0)}}},r.FADE_SECONDS=1,r.loaded=0,r.spinnerImg=null,r.logoImg=null,r.SPINNER_DATA="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAAChCAMAAAB3TUS6AAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJbWFnZVJlYWR5ccllPAAAAYNQTFRFAAAA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AA/0AAkTDRyAAAAIB0Uk5TAAABAgMEBQYHCAkKCwwODxAREhMUFRYXGBkaHB0eICEiIyQlJicoKSorLC0uLzAxMjM0Nzg5Ojs8PT4/QEFDRUlKS0xNTk9QUlRWWFlbXF1eYWJjZmhscHF0d3h5e3x+f4CIiYuMj5GSlJWXm56io6arr7rAxcjO0dXe6Onr8fmb5sOOAAADuElEQVQYGe3B+3vTVBwH4M/3nCRt13br2Lozhug2q25gYQubcxqVKYoMCYoKjEsUdSpeiBc0Kl7yp9t2za39pely7PF5zvuiQKc+/e2f8K+f9g2oyQ77Ag4VGX+HketQ0XYYe0JQ0CdhogwF+WFiBgr6JkxUoKCDMMGgoP0w9gdUtB3GfoCKVsPYAVQ0H8YuQUWVMHYGKuJhrAklPQkjJpT0bdj3O9S0FfZ9ADXxP8MjVSiqFfa8B2VVV8+df14QtB4iwn+BpuZEgyM38WMQHDYhnbkgukrIh5ygZ48glyn6KshlL+jbhVRcxCzk0ApiC5CI5kVsgTAy9jiI/WxBGmqIFBMjqwYphwRZaiLNwsjqQdoVSFISGRwjM4OMFUjBRcYCYWT0XZD2SwUS0LzIKCGH2SDja0LxKiJjCrm0gowVFI6aIs1CTouPg5QvUTgSKXMMuVUeBSmEopFITBPGwO8HCYbCTYtImTAWejuI3CMUjmZFT5NjbM/9GvQcMkhADdFRIxxD7aug4wGDFGSVTcLx0MzutQ2CpmmapmmapmmapmmapmmaphWBmGFV6rNNcaLC0GUuv3LROftUo8wJk0a10207sVED6IIf+9673LIwQeW2PaCEJX/A+xYmhTbtQUu46g96SJgQZg9Zwxf+EAMTwuwhm3jkD7EwIdweBn+YhQlh9pA2HvpDTEwIs4es4GN/CMekNOxBJ9D2B10nTAyfW7fT1hjYgZ/xYIUwUcycaiwuv2h3tOcZADr7ud/12c0ru2cWSwQ1UAcixIgImqZpmqZpmqZpmqZpmqZp2v8HMSIcF186t8oghbnlOJt1wnHwl7yOGxwSlHacrjWG8dVuej03OApn7jhHtiyMiZa9yD6haLYTebWOsbDXvQRHwchJWSTkV/rQS+EoWttJaTHkJe56KXcJRZt20jY48nnBy9hE4WjLSbvAkIfwMm5zFG/KyWgRRke3vYwGZDjpZHCMruJltCAFrTtpVYxu1ktzCHKwbSdlGqOreynXGGQpOylljI5uebFbBuSZc2IbhBxmvcj9GiSiZ52+HQO5nPb6TkIqajs9L5eQk7jnddxZgGT0jNOxYSI36+Kdj9oG5OPV6QpB6yJuGAYnqIrecLveYlDUKffIOtREl90+BiWV3cgMlNR0I09DSS030oaSttzILpT0phu5BBWRmyAoiLkJgoIMN8GgoJKb4FBQzU0YUFDdTRhQUNVNcCjIdBMEBdE7buQ8lFRz+97lUFN5fe+qu//aMkeB/gU2ae9y2HgbngAAAABJRU5ErkJggg==",r.SPINE_LOGO_DATA="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFIAAAAZCAYAAACis3k0AAAAGXRFWHRTb2Z0d2FyZQBBZG9iZSBJbWFnZVJlYWR5ccllPAAAAtNJREFUaN7tmT2I1EAUxwN+oWgRT0HFKo0WCkJ6ObmAWFwZbCxsXGysLNJaiCyIoDaSwk4ETzvhmnBaCRbBWoQ01ho4PwotjP8cE337mMy8TLK757mBH3fLTWbe/PbN53neNniqZW8FvAVvQAqugwvgDDgO9niLRyTyJagM/ACPF6bsIl9ZRDac/Cc6tLn5xQdRQ496QlKPLxD5QCDxO9jtGM8QfYoIgUlgCipGCRJL5VvlyOdCU09iEXkCfLSIfCrs7Fab6nOsiafu06iDwES9w/uU1QnDC+ekkVS9vEaDsgVeB0d+z1VDtOGxRaYPboP3Gokb4GgXkZp4chZPJKgvZ3U0XkriK/TIt9YUDllFgTAjGwoaoHqfBhMI58yD4BQ4V6/aHYdfxToftvw9F2SiVroawU2/Cv5C4Thv0KB9S5nxlOd4STxjwUjzSdYlgrYijw2BsEfgsaFcM09lhiys94xXQQwugcvgJrgFLjrEE7WUiTuWCQzt/ZXN7FfqGwuGClyVy2xZAFmfDQvNtwFFSspMDGsD+UTWqu1KoVmVooFEJgKRXw0if85RpISEzwsjzeqWzkjkC4PIJ3MUmQgITAHlQwTFhnZhELkEntfZRwR+AvfAgXmJHOqU02XligWT8ppg67NXbdCXeq7afUQ6L8C2DalEZNt2YyQ94Qy8/ekjMpBMbfyl5iTjG7YAI8cNecROAb4kJmTjaXAF3AGvwQewOiuRxEtlSaT4j2h2lMsUueQEoMlIKpTvAmKhxPMtC876jEX6rE8l8TNx/KVbn6xlWU9NWcSDUsO4NGWpQOTZFpHPOooMXcswmW2XFk3ixb2v0Nq+XVKP00QNaffBLyWwBI/AkTlfMYZDXMf12kc6yjwEjoFdO/5me5oi/6tnyhlZX6OtgmX1c2Uh0k3khmbB2b9TRfpd/jfTUeRDJvHdYg5wE7kPXAN3wQ1weDvH+xufEgpi5qIl3QAAAABJRU5ErkJggg==",r}();e.LoadingScreen=r})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(t){t.M00=0,t.M01=4,t.M02=8,t.M03=12,t.M10=1,t.M11=5,t.M12=9,t.M13=13,t.M20=2,t.M21=6,t.M22=10,t.M23=14,t.M30=3,t.M31=7,t.M32=11,t.M33=15;var e=function(){function e(){this.temp=new Float32Array(16),this.values=new Float32Array(16);var e=this.values;e[t.M00]=1,e[t.M11]=1,e[t.M22]=1,e[t.M33]=1}return e.prototype.set=function(t){return this.values.set(t),this},e.prototype.transpose=function(){var e=this.temp,r=this.values;return e[t.M00]=r[t.M00],e[t.M01]=r[t.M10],e[t.M02]=r[t.M20],e[t.M03]=r[t.M30],e[t.M10]=r[t.M01],e[t.M11]=r[t.M11],e[t.M12]=r[t.M21],e[t.M13]=r[t.M31],e[t.M20]=r[t.M02],e[t.M21]=r[t.M12],e[t.M22]=r[t.M22],e[t.M23]=r[t.M32],e[t.M30]=r[t.M03],e[t.M31]=r[t.M13],e[t.M32]=r[t.M23],e[t.M33]=r[t.M33],this.set(e)},e.prototype.identity=function(){var e=this.values;return e[t.M00]=1,e[t.M01]=0,e[t.M02]=0,e[t.M03]=0,e[t.M10]=0,e[t.M11]=1,e[t.M12]=0,e[t.M13]=0,e[t.M20]=0,e[t.M21]=0,e[t.M22]=1,e[t.M23]=0,e[t.M30]=0,e[t.M31]=0,e[t.M32]=0,e[t.M33]=1,this},e.prototype.invert=function(){var e=this.values,r=this.temp,n=e[t.M30]*e[t.M21]*e[t.M12]*e[t.M03]-e[t.M20]*e[t.M31]*e[t.M12]*e[t.M03]-e[t.M30]*e[t.M11]*e[t.M22]*e[t.M03]+e[t.M10]*e[t.M31]*e[t.M22]*e[t.M03]+e[t.M20]*e[t.M11]*e[t.M32]*e[t.M03]-e[t.M10]*e[t.M21]*e[t.M32]*e[t.M03]-e[t.M30]*e[t.M21]*e[t.M02]*e[t.M13]+e[t.M20]*e[t.M31]*e[t.M02]*e[t.M13]+e[t.M30]*e[t.M01]*e[t.M22]*e[t.M13]-e[t.M00]*e[t.M31]*e[t.M22]*e[t.M13]-e[t.M20]*e[t.M01]*e[t.M32]*e[t.M13]+e[t.M00]*e[t.M21]*e[t.M32]*e[t.M13]+e[t.M30]*e[t.M11]*e[t.M02]*e[t.M23]-e[t.M10]*e[t.M31]*e[t.M02]*e[t.M23]-e[t.M30]*e[t.M01]*e[t.M12]*e[t.M23]+e[t.M00]*e[t.M31]*e[t.M12]*e[t.M23]+e[t.M10]*e[t.M01]*e[t.M32]*e[t.M23]-e[t.M00]*e[t.M11]*e[t.M32]*e[t.M23]-e[t.M20]*e[t.M11]*e[t.M02]*e[t.M33]+e[t.M10]*e[t.M21]*e[t.M02]*e[t.M33]+e[t.M20]*e[t.M01]*e[t.M12]*e[t.M33]-e[t.M00]*e[t.M21]*e[t.M12]*e[t.M33]-e[t.M10]*e[t.M01]*e[t.M22]*e[t.M33]+e[t.M00]*e[t.M11]*e[t.M22]*e[t.M33];if(0==n)throw new Error("non-invertible matrix");var i=1/n;return r[t.M00]=e[t.M12]*e[t.M23]*e[t.M31]-e[t.M13]*e[t.M22]*e[t.M31]+e[t.M13]*e[t.M21]*e[t.M32]-e[t.M11]*e[t.M23]*e[t.M32]-e[t.M12]*e[t.M21]*e[t.M33]+e[t.M11]*e[t.M22]*e[t.M33],r[t.M01]=e[t.M03]*e[t.M22]*e[t.M31]-e[t.M02]*e[t.M23]*e[t.M31]-e[t.M03]*e[t.M21]*e[t.M32]+e[t.M01]*e[t.M23]*e[t.M32]+e[t.M02]*e[t.M21]*e[t.M33]-e[t.M01]*e[t.M22]*e[t.M33],r[t.M02]=e[t.M02]*e[t.M13]*e[t.M31]-e[t.M03]*e[t.M12]*e[t.M31]+e[t.M03]*e[t.M11]*e[t.M32]-e[t.M01]*e[t.M13]*e[t.M32]-e[t.M02]*e[t.M11]*e[t.M33]+e[t.M01]*e[t.M12]*e[t.M33],r[t.M03]=e[t.M03]*e[t.M12]*e[t.M21]-e[t.M02]*e[t.M13]*e[t.M21]-e[t.M03]*e[t.M11]*e[t.M22]+e[t.M01]*e[t.M13]*e[t.M22]+e[t.M02]*e[t.M11]*e[t.M23]-e[t.M01]*e[t.M12]*e[t.M23],r[t.M10]=e[t.M13]*e[t.M22]*e[t.M30]-e[t.M12]*e[t.M23]*e[t.M30]-e[t.M13]*e[t.M20]*e[t.M32]+e[t.M10]*e[t.M23]*e[t.M32]+e[t.M12]*e[t.M20]*e[t.M33]-e[t.M10]*e[t.M22]*e[t.M33],r[t.M11]=e[t.M02]*e[t.M23]*e[t.M30]-e[t.M03]*e[t.M22]*e[t.M30]+e[t.M03]*e[t.M20]*e[t.M32]-e[t.M00]*e[t.M23]*e[t.M32]-e[t.M02]*e[t.M20]*e[t.M33]+e[t.M00]*e[t.M22]*e[t.M33],r[t.M12]=e[t.M03]*e[t.M12]*e[t.M30]-e[t.M02]*e[t.M13]*e[t.M30]-e[t.M03]*e[t.M10]*e[t.M32]+e[t.M00]*e[t.M13]*e[t.M32]+e[t.M02]*e[t.M10]*e[t.M33]-e[t.M00]*e[t.M12]*e[t.M33],r[t.M13]=e[t.M02]*e[t.M13]*e[t.M20]-e[t.M03]*e[t.M12]*e[t.M20]+e[t.M03]*e[t.M10]*e[t.M22]-e[t.M00]*e[t.M13]*e[t.M22]-e[t.M02]*e[t.M10]*e[t.M23]+e[t.M00]*e[t.M12]*e[t.M23],r[t.M20]=e[t.M11]*e[t.M23]*e[t.M30]-e[t.M13]*e[t.M21]*e[t.M30]+e[t.M13]*e[t.M20]*e[t.M31]-e[t.M10]*e[t.M23]*e[t.M31]-e[t.M11]*e[t.M20]*e[t.M33]+e[t.M10]*e[t.M21]*e[t.M33],r[t.M21]=e[t.M03]*e[t.M21]*e[t.M30]-e[t.M01]*e[t.M23]*e[t.M30]-e[t.M03]*e[t.M20]*e[t.M31]+e[t.M00]*e[t.M23]*e[t.M31]+e[t.M01]*e[t.M20]*e[t.M33]-e[t.M00]*e[t.M21]*e[t.M33],r[t.M22]=e[t.M01]*e[t.M13]*e[t.M30]-e[t.M03]*e[t.M11]*e[t.M30]+e[t.M03]*e[t.M10]*e[t.M31]-e[t.M00]*e[t.M13]*e[t.M31]-e[t.M01]*e[t.M10]*e[t.M33]+e[t.M00]*e[t.M11]*e[t.M33],r[t.M23]=e[t.M03]*e[t.M11]*e[t.M20]-e[t.M01]*e[t.M13]*e[t.M20]-e[t.M03]*e[t.M10]*e[t.M21]+e[t.M00]*e[t.M13]*e[t.M21]+e[t.M01]*e[t.M10]*e[t.M23]-e[t.M00]*e[t.M11]*e[t.M23],r[t.M30]=e[t.M12]*e[t.M21]*e[t.M30]-e[t.M11]*e[t.M22]*e[t.M30]-e[t.M12]*e[t.M20]*e[t.M31]+e[t.M10]*e[t.M22]*e[t.M31]+e[t.M11]*e[t.M20]*e[t.M32]-e[t.M10]*e[t.M21]*e[t.M32],r[t.M31]=e[t.M01]*e[t.M22]*e[t.M30]-e[t.M02]*e[t.M21]*e[t.M30]+e[t.M02]*e[t.M20]*e[t.M31]-e[t.M00]*e[t.M22]*e[t.M31]-e[t.M01]*e[t.M20]*e[t.M32]+e[t.M00]*e[t.M21]*e[t.M32],r[t.M32]=e[t.M02]*e[t.M11]*e[t.M30]-e[t.M01]*e[t.M12]*e[t.M30]-e[t.M02]*e[t.M10]*e[t.M31]+e[t.M00]*e[t.M12]*e[t.M31]+e[t.M01]*e[t.M10]*e[t.M32]-e[t.M00]*e[t.M11]*e[t.M32],r[t.M33]=e[t.M01]*e[t.M12]*e[t.M20]-e[t.M02]*e[t.M11]*e[t.M20]+e[t.M02]*e[t.M10]*e[t.M21]-e[t.M00]*e[t.M12]*e[t.M21]-e[t.M01]*e[t.M10]*e[t.M22]+e[t.M00]*e[t.M11]*e[t.M22],e[t.M00]=r[t.M00]*i,e[t.M01]=r[t.M01]*i,e[t.M02]=r[t.M02]*i,e[t.M03]=r[t.M03]*i,e[t.M10]=r[t.M10]*i,e[t.M11]=r[t.M11]*i,e[t.M12]=r[t.M12]*i,e[t.M13]=r[t.M13]*i,e[t.M20]=r[t.M20]*i,e[t.M21]=r[t.M21]*i,e[t.M22]=r[t.M22]*i,e[t.M23]=r[t.M23]*i,e[t.M30]=r[t.M30]*i,e[t.M31]=r[t.M31]*i,e[t.M32]=r[t.M32]*i,e[t.M33]=r[t.M33]*i,this},e.prototype.determinant=function(){var e=this.values;return e[t.M30]*e[t.M21]*e[t.M12]*e[t.M03]-e[t.M20]*e[t.M31]*e[t.M12]*e[t.M03]-e[t.M30]*e[t.M11]*e[t.M22]*e[t.M03]+e[t.M10]*e[t.M31]*e[t.M22]*e[t.M03]+e[t.M20]*e[t.M11]*e[t.M32]*e[t.M03]-e[t.M10]*e[t.M21]*e[t.M32]*e[t.M03]-e[t.M30]*e[t.M21]*e[t.M02]*e[t.M13]+e[t.M20]*e[t.M31]*e[t.M02]*e[t.M13]+e[t.M30]*e[t.M01]*e[t.M22]*e[t.M13]-e[t.M00]*e[t.M31]*e[t.M22]*e[t.M13]-e[t.M20]*e[t.M01]*e[t.M32]*e[t.M13]+e[t.M00]*e[t.M21]*e[t.M32]*e[t.M13]+e[t.M30]*e[t.M11]*e[t.M02]*e[t.M23]-e[t.M10]*e[t.M31]*e[t.M02]*e[t.M23]-e[t.M30]*e[t.M01]*e[t.M12]*e[t.M23]+e[t.M00]*e[t.M31]*e[t.M12]*e[t.M23]+e[t.M10]*e[t.M01]*e[t.M32]*e[t.M23]-e[t.M00]*e[t.M11]*e[t.M32]*e[t.M23]-e[t.M20]*e[t.M11]*e[t.M02]*e[t.M33]+e[t.M10]*e[t.M21]*e[t.M02]*e[t.M33]+e[t.M20]*e[t.M01]*e[t.M12]*e[t.M33]-e[t.M00]*e[t.M21]*e[t.M12]*e[t.M33]-e[t.M10]*e[t.M01]*e[t.M22]*e[t.M33]+e[t.M00]*e[t.M11]*e[t.M22]*e[t.M33]},e.prototype.translate=function(e,r,n){var i=this.values;return i[t.M03]+=e,i[t.M13]+=r,i[t.M23]+=n,this},e.prototype.copy=function(){return(new e).set(this.values)},e.prototype.projection=function(e,r,n,i){this.identity();var a=1/Math.tan(n*(Math.PI/180)/2),o=(r+e)/(e-r),s=2*r*e/(e-r),h=this.values;return h[t.M00]=a/i,h[t.M10]=0,h[t.M20]=0,h[t.M30]=0,h[t.M01]=0,h[t.M11]=a,h[t.M21]=0,h[t.M31]=0,h[t.M02]=0,h[t.M12]=0,h[t.M22]=o,h[t.M32]=-1,h[t.M03]=0,h[t.M13]=0,h[t.M23]=s,h[t.M33]=0,this},e.prototype.ortho2d=function(t,e,r,n){return this.ortho(t,t+r,e,e+n,0,1)},e.prototype.ortho=function(e,r,n,i,a,o){this.identity();var s=2/(r-e),h=2/(i-n),l=-2/(o-a),u=-(r+e)/(r-e),c=-(i+n)/(i-n),d=-(o+a)/(o-a),p=this.values;return p[t.M00]=s,p[t.M10]=0,p[t.M20]=0,p[t.M30]=0,p[t.M01]=0,p[t.M11]=h,p[t.M21]=0,p[t.M31]=0,p[t.M02]=0,p[t.M12]=0,p[t.M22]=l,p[t.M32]=0,p[t.M03]=u,p[t.M13]=c,p[t.M23]=d,p[t.M33]=1,this},e.prototype.multiply=function(e){var r=this.temp,n=this.values,i=e.values;return r[t.M00]=n[t.M00]*i[t.M00]+n[t.M01]*i[t.M10]+n[t.M02]*i[t.M20]+n[t.M03]*i[t.M30],r[t.M01]=n[t.M00]*i[t.M01]+n[t.M01]*i[t.M11]+n[t.M02]*i[t.M21]+n[t.M03]*i[t.M31],r[t.M02]=n[t.M00]*i[t.M02]+n[t.M01]*i[t.M12]+n[t.M02]*i[t.M22]+n[t.M03]*i[t.M32],r[t.M03]=n[t.M00]*i[t.M03]+n[t.M01]*i[t.M13]+n[t.M02]*i[t.M23]+n[t.M03]*i[t.M33],r[t.M10]=n[t.M10]*i[t.M00]+n[t.M11]*i[t.M10]+n[t.M12]*i[t.M20]+n[t.M13]*i[t.M30],r[t.M11]=n[t.M10]*i[t.M01]+n[t.M11]*i[t.M11]+n[t.M12]*i[t.M21]+n[t.M13]*i[t.M31],r[t.M12]=n[t.M10]*i[t.M02]+n[t.M11]*i[t.M12]+n[t.M12]*i[t.M22]+n[t.M13]*i[t.M32],r[t.M13]=n[t.M10]*i[t.M03]+n[t.M11]*i[t.M13]+n[t.M12]*i[t.M23]+n[t.M13]*i[t.M33],r[t.M20]=n[t.M20]*i[t.M00]+n[t.M21]*i[t.M10]+n[t.M22]*i[t.M20]+n[t.M23]*i[t.M30],r[t.M21]=n[t.M20]*i[t.M01]+n[t.M21]*i[t.M11]+n[t.M22]*i[t.M21]+n[t.M23]*i[t.M31],r[t.M22]=n[t.M20]*i[t.M02]+n[t.M21]*i[t.M12]+n[t.M22]*i[t.M22]+n[t.M23]*i[t.M32],r[t.M23]=n[t.M20]*i[t.M03]+n[t.M21]*i[t.M13]+n[t.M22]*i[t.M23]+n[t.M23]*i[t.M33],r[t.M30]=n[t.M30]*i[t.M00]+n[t.M31]*i[t.M10]+n[t.M32]*i[t.M20]+n[t.M33]*i[t.M30],r[t.M31]=n[t.M30]*i[t.M01]+n[t.M31]*i[t.M11]+n[t.M32]*i[t.M21]+n[t.M33]*i[t.M31],r[t.M32]=n[t.M30]*i[t.M02]+n[t.M31]*i[t.M12]+n[t.M32]*i[t.M22]+n[t.M33]*i[t.M32],r[t.M33]=n[t.M30]*i[t.M03]+n[t.M31]*i[t.M13]+n[t.M32]*i[t.M23]+n[t.M33]*i[t.M33],this.set(this.temp)},e.prototype.multiplyLeft=function(e){var r=this.temp,n=this.values,i=e.values;return r[t.M00]=i[t.M00]*n[t.M00]+i[t.M01]*n[t.M10]+i[t.M02]*n[t.M20]+i[t.M03]*n[t.M30],r[t.M01]=i[t.M00]*n[t.M01]+i[t.M01]*n[t.M11]+i[t.M02]*n[t.M21]+i[t.M03]*n[t.M31],r[t.M02]=i[t.M00]*n[t.M02]+i[t.M01]*n[t.M12]+i[t.M02]*n[t.M22]+i[t.M03]*n[t.M32],r[t.M03]=i[t.M00]*n[t.M03]+i[t.M01]*n[t.M13]+i[t.M02]*n[t.M23]+i[t.M03]*n[t.M33],r[t.M10]=i[t.M10]*n[t.M00]+i[t.M11]*n[t.M10]+i[t.M12]*n[t.M20]+i[t.M13]*n[t.M30],r[t.M11]=i[t.M10]*n[t.M01]+i[t.M11]*n[t.M11]+i[t.M12]*n[t.M21]+i[t.M13]*n[t.M31],r[t.M12]=i[t.M10]*n[t.M02]+i[t.M11]*n[t.M12]+i[t.M12]*n[t.M22]+i[t.M13]*n[t.M32],r[t.M13]=i[t.M10]*n[t.M03]+i[t.M11]*n[t.M13]+i[t.M12]*n[t.M23]+i[t.M13]*n[t.M33],r[t.M20]=i[t.M20]*n[t.M00]+i[t.M21]*n[t.M10]+i[t.M22]*n[t.M20]+i[t.M23]*n[t.M30],r[t.M21]=i[t.M20]*n[t.M01]+i[t.M21]*n[t.M11]+i[t.M22]*n[t.M21]+i[t.M23]*n[t.M31],r[t.M22]=i[t.M20]*n[t.M02]+i[t.M21]*n[t.M12]+i[t.M22]*n[t.M22]+i[t.M23]*n[t.M32],r[t.M23]=i[t.M20]*n[t.M03]+i[t.M21]*n[t.M13]+i[t.M22]*n[t.M23]+i[t.M23]*n[t.M33],r[t.M30]=i[t.M30]*n[t.M00]+i[t.M31]*n[t.M10]+i[t.M32]*n[t.M20]+i[t.M33]*n[t.M30],r[t.M31]=i[t.M30]*n[t.M01]+i[t.M31]*n[t.M11]+i[t.M32]*n[t.M21]+i[t.M33]*n[t.M31],r[t.M32]=i[t.M30]*n[t.M02]+i[t.M31]*n[t.M12]+i[t.M32]*n[t.M22]+i[t.M33]*n[t.M32],r[t.M33]=i[t.M30]*n[t.M03]+i[t.M31]*n[t.M13]+i[t.M32]*n[t.M23]+i[t.M33]*n[t.M33],this.set(this.temp)},e.prototype.lookAt=function(r,n,i){e.initTemps();var a=e.xAxis,o=e.yAxis,s=e.zAxis;s.setFrom(n).normalize(),a.setFrom(n).normalize(),a.cross(i).normalize(),o.setFrom(a).cross(s).normalize(),this.identity();var h=this.values;return h[t.M00]=a.x,h[t.M01]=a.y,h[t.M02]=a.z,h[t.M10]=o.x,h[t.M11]=o.y,h[t.M12]=o.z,h[t.M20]=-s.x,h[t.M21]=-s.y,h[t.M22]=-s.z,e.tmpMatrix.identity(),e.tmpMatrix.values[t.M03]=-r.x,e.tmpMatrix.values[t.M13]=-r.y,e.tmpMatrix.values[t.M23]=-r.z,this.multiply(e.tmpMatrix),this},e.initTemps=function(){null===e.xAxis&&(e.xAxis=new t.Vector3),null===e.yAxis&&(e.yAxis=new t.Vector3),null===e.zAxis&&(e.zAxis=new t.Vector3)},e.xAxis=null,e.yAxis=null,e.zAxis=null,e.tmpMatrix=new e,e}();t.Matrix4=e})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(t){var e=function(){function e(e,r,n,i){this.attributes=r,this.verticesLength=0,this.dirtyVertices=!1,this.indicesLength=0,this.dirtyIndices=!1,this.elementsPerVertex=0,this.context=e instanceof t.ManagedWebGLRenderingContext?e:new t.ManagedWebGLRenderingContext(e),this.elementsPerVertex=0;for(var a=0;a<r.length;a++)this.elementsPerVertex+=r[a].numElements;this.vertices=new Float32Array(n*this.elementsPerVertex),this.indices=new Uint16Array(i),this.context.addRestorable(this)}return e.prototype.getAttributes=function(){return this.attributes},e.prototype.maxVertices=function(){return this.vertices.length/this.elementsPerVertex},e.prototype.numVertices=function(){return this.verticesLength/this.elementsPerVertex},e.prototype.setVerticesLength=function(t){this.dirtyVertices=!0,this.verticesLength=t},e.prototype.getVertices=function(){return this.vertices},e.prototype.maxIndices=function(){return this.indices.length},e.prototype.numIndices=function(){return this.indicesLength},e.prototype.setIndicesLength=function(t){this.dirtyIndices=!0,this.indicesLength=t},e.prototype.getIndices=function(){return this.indices},e.prototype.getVertexSizeInFloats=function(){for(var t=0,e=0;e<this.attributes.length;e++){var r=this.attributes[e];t+=r.numElements}return t},e.prototype.setVertices=function(t){if(this.dirtyVertices=!0,t.length>this.vertices.length)throw Error("Mesh can't store more than "+this.maxVertices()+" vertices");this.vertices.set(t,0),this.verticesLength=t.length},e.prototype.setIndices=function(t){if(this.dirtyIndices=!0,t.length>this.indices.length)throw Error("Mesh can't store more than "+this.maxIndices()+" indices");this.indices.set(t,0),this.indicesLength=t.length},e.prototype.draw=function(t,e){this.drawWithOffset(t,e,0,this.indicesLength>0?this.indicesLength:this.verticesLength/this.elementsPerVertex)},e.prototype.drawWithOffset=function(t,e,r,n){var i=this.context.gl;(this.dirtyVertices||this.dirtyIndices)&&this.update(),this.bind(t),this.indicesLength>0?i.drawElements(e,n,i.UNSIGNED_SHORT,2*r):i.drawArrays(e,r,n),this.unbind(t)},e.prototype.bind=function(t){var e=this.context.gl;e.bindBuffer(e.ARRAY_BUFFER,this.verticesBuffer);for(var r=0,n=0;n<this.attributes.length;n++){var i=this.attributes[n],a=t.getAttributeLocation(i.name);e.enableVertexAttribArray(a),e.vertexAttribPointer(a,i.numElements,e.FLOAT,!1,4*this.elementsPerVertex,4*r),r+=i.numElements}this.indicesLength>0&&e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,this.indicesBuffer)},e.prototype.unbind=function(t){for(var e=this.context.gl,r=0;r<this.attributes.length;r++){var n=this.attributes[r],i=t.getAttributeLocation(n.name);e.disableVertexAttribArray(i)}e.bindBuffer(e.ARRAY_BUFFER,null),this.indicesLength>0&&e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,null)},e.prototype.update=function(){var t=this.context.gl;this.dirtyVertices&&(this.verticesBuffer||(this.verticesBuffer=t.createBuffer()),t.bindBuffer(t.ARRAY_BUFFER,this.verticesBuffer),t.bufferData(t.ARRAY_BUFFER,this.vertices.subarray(0,this.verticesLength),t.DYNAMIC_DRAW),this.dirtyVertices=!1),this.dirtyIndices&&(this.indicesBuffer||(this.indicesBuffer=t.createBuffer()),t.bindBuffer(t.ELEMENT_ARRAY_BUFFER,this.indicesBuffer),t.bufferData(t.ELEMENT_ARRAY_BUFFER,this.indices.subarray(0,this.indicesLength),t.DYNAMIC_DRAW),this.dirtyIndices=!1)},e.prototype.restore=function(){this.verticesBuffer=null,this.indicesBuffer=null,this.update()},e.prototype.dispose=function(){this.context.removeRestorable(this);var t=this.context.gl;t.deleteBuffer(this.verticesBuffer),t.deleteBuffer(this.indicesBuffer)},e}();t.Mesh=e;var r=function(){function t(t,e,r){this.name=t,this.type=e,this.numElements=r}return t}();t.VertexAttribute=r;var n=function(e){function r(){return e.call(this,t.Shader.POSITION,h.Float,2)||this}return __extends(r,e),r}(r);t.Position2Attribute=n;var i=function(e){function r(){return e.call(this,t.Shader.POSITION,h.Float,3)||this}return __extends(r,e),r}(r);t.Position3Attribute=i;var a=function(e){function r(r){return void 0===r&&(r=0),e.call(this,t.Shader.TEXCOORDS+(0==r?"":r),h.Float,2)||this;
}return __extends(r,e),r}(r);t.TexCoordAttribute=a;var o=function(e){function r(){return e.call(this,t.Shader.COLOR,h.Float,4)||this}return __extends(r,e),r}(r);t.ColorAttribute=o;var s=function(e){function r(){return e.call(this,t.Shader.COLOR2,h.Float,4)||this}return __extends(r,e),r}(r);t.Color2Attribute=s;var h;(function(t){t[t.Float=0]="Float"})(h=t.VertexAttributeType||(t.VertexAttributeType={}))})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(t){var e=function(){function e(e,r,n){if(void 0===r&&(r=!0),void 0===n&&(n=10920),this.isDrawing=!1,this.shader=null,this.lastTexture=null,this.verticesLength=0,this.indicesLength=0,n>10920)throw new Error("Can't have more than 10920 triangles per batch: "+n);this.context=e instanceof t.ManagedWebGLRenderingContext?e:new t.ManagedWebGLRenderingContext(e);var i=r?[new t.Position2Attribute,new t.ColorAttribute,new t.TexCoordAttribute,new t.Color2Attribute]:[new t.Position2Attribute,new t.ColorAttribute,new t.TexCoordAttribute];this.mesh=new t.Mesh(e,i,n,3*n),this.srcBlend=this.context.gl.SRC_ALPHA,this.dstBlend=this.context.gl.ONE_MINUS_SRC_ALPHA}return e.prototype.begin=function(t){var e=this.context.gl;if(this.isDrawing)throw new Error("PolygonBatch is already drawing. Call PolygonBatch.end() before calling PolygonBatch.begin()");this.drawCalls=0,this.shader=t,this.lastTexture=null,this.isDrawing=!0,e.enable(e.BLEND),e.blendFunc(this.srcBlend,this.dstBlend)},e.prototype.setBlendMode=function(t,e){var r=this.context.gl;this.srcBlend=t,this.dstBlend=e,this.isDrawing&&(this.flush(),r.blendFunc(this.srcBlend,this.dstBlend))},e.prototype.draw=function(t,e,r){t!=this.lastTexture?(this.flush(),this.lastTexture=t):(this.verticesLength+e.length>this.mesh.getVertices().length||this.indicesLength+r.length>this.mesh.getIndices().length)&&this.flush();var n=this.mesh.numVertices();this.mesh.getVertices().set(e,this.verticesLength),this.verticesLength+=e.length,this.mesh.setVerticesLength(this.verticesLength);for(var i=this.mesh.getIndices(),a=this.indicesLength,o=0;o<r.length;a++,o++)i[a]=r[o]+n;this.indicesLength+=r.length,this.mesh.setIndicesLength(this.indicesLength)},e.prototype.flush=function(){var t=this.context.gl;0!=this.verticesLength&&(this.lastTexture.bind(),this.mesh.draw(this.shader,t.TRIANGLES),this.verticesLength=0,this.indicesLength=0,this.mesh.setVerticesLength(0),this.mesh.setIndicesLength(0),this.drawCalls++)},e.prototype.end=function(){var t=this.context.gl;if(!this.isDrawing)throw new Error("PolygonBatch is not drawing. Call PolygonBatch.begin() before calling PolygonBatch.end()");(this.verticesLength>0||this.indicesLength>0)&&this.flush(),this.shader=null,this.lastTexture=null,this.isDrawing=!1,t.disable(t.BLEND)},e.prototype.getDrawCalls=function(){return this.drawCalls},e.prototype.dispose=function(){this.mesh.dispose()},e}();t.PolygonBatcher=e})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function r(r,n,i){void 0===i&&(i=!0),this.twoColorTint=!1,this.activeRenderer=null,this.QUAD=[0,0,1,1,1,1,0,0,0,0,1,1,1,1,0,0,0,0,1,1,1,1,0,0,0,0,1,1,1,1,0,0],this.QUAD_TRIANGLES=[0,1,2,2,3,0],this.WHITE=new t.Color(1,1,1,1),this.canvas=r,this.context=n instanceof e.ManagedWebGLRenderingContext?n:new e.ManagedWebGLRenderingContext(n),this.twoColorTint=i,this.camera=new e.OrthoCamera(r.width,r.height),this.batcherShader=i?e.Shader.newTwoColoredTextured(this.context):e.Shader.newColoredTextured(this.context),this.batcher=new e.PolygonBatcher(this.context,i),this.shapesShader=e.Shader.newColored(this.context),this.shapes=new e.ShapeRenderer(this.context),this.skeletonRenderer=new e.SkeletonRenderer(this.context,i),this.skeletonDebugRenderer=new e.SkeletonDebugRenderer(this.context)}return r.prototype.begin=function(){this.camera.update(),this.enableRenderer(this.batcher)},r.prototype.drawSkeleton=function(t,e,r,n){void 0===e&&(e=!1),void 0===r&&(r=-1),void 0===n&&(n=-1),this.enableRenderer(this.batcher),this.skeletonRenderer.premultipliedAlpha=e,this.skeletonRenderer.draw(this.batcher,t,r,n)},r.prototype.drawSkeletonDebug=function(t,e,r){void 0===e&&(e=!1),void 0===r&&(r=null),this.enableRenderer(this.shapes),this.skeletonDebugRenderer.premultipliedAlpha=e,this.skeletonDebugRenderer.draw(this.shapes,t,r)},r.prototype.drawTexture=function(t,e,r,n,i,a){void 0===a&&(a=null),this.enableRenderer(this.batcher),null===a&&(a=this.WHITE);var o=this.QUAD,s=0;o[s++]=e,o[s++]=r,o[s++]=a.r,o[s++]=a.g,o[s++]=a.b,o[s++]=a.a,o[s++]=0,o[s++]=1,this.twoColorTint&&(o[s++]=0,o[s++]=0,o[s++]=0,o[s++]=0),o[s++]=e+n,o[s++]=r,o[s++]=a.r,o[s++]=a.g,o[s++]=a.b,o[s++]=a.a,o[s++]=1,o[s++]=1,this.twoColorTint&&(o[s++]=0,o[s++]=0,o[s++]=0,o[s++]=0),o[s++]=e+n,o[s++]=r+i,o[s++]=a.r,o[s++]=a.g,o[s++]=a.b,o[s++]=a.a,o[s++]=1,o[s++]=0,this.twoColorTint&&(o[s++]=0,o[s++]=0,o[s++]=0,o[s++]=0),o[s++]=e,o[s++]=r+i,o[s++]=a.r,o[s++]=a.g,o[s++]=a.b,o[s++]=a.a,o[s++]=0,o[s++]=0,this.twoColorTint&&(o[s++]=0,o[s++]=0,o[s++]=0,o[s++]=0),this.batcher.draw(t,o,this.QUAD_TRIANGLES)},r.prototype.drawTextureUV=function(t,e,r,n,i,a,o,s,h,l){void 0===l&&(l=null),this.enableRenderer(this.batcher),null===l&&(l=this.WHITE);var u=this.QUAD,c=0;u[c++]=e,u[c++]=r,u[c++]=l.r,u[c++]=l.g,u[c++]=l.b,u[c++]=l.a,u[c++]=a,u[c++]=o,this.twoColorTint&&(u[c++]=0,u[c++]=0,u[c++]=0,u[c++]=0),u[c++]=e+n,u[c++]=r,u[c++]=l.r,u[c++]=l.g,u[c++]=l.b,u[c++]=l.a,u[c++]=s,u[c++]=o,this.twoColorTint&&(u[c++]=0,u[c++]=0,u[c++]=0,u[c++]=0),u[c++]=e+n,u[c++]=r+i,u[c++]=l.r,u[c++]=l.g,u[c++]=l.b,u[c++]=l.a,u[c++]=s,u[c++]=h,this.twoColorTint&&(u[c++]=0,u[c++]=0,u[c++]=0,u[c++]=0),u[c++]=e,u[c++]=r+i,u[c++]=l.r,u[c++]=l.g,u[c++]=l.b,u[c++]=l.a,u[c++]=a,u[c++]=h,this.twoColorTint&&(u[c++]=0,u[c++]=0,u[c++]=0,u[c++]=0),this.batcher.draw(t,u,this.QUAD_TRIANGLES)},r.prototype.drawTextureRotated=function(e,r,n,i,a,o,s,h,l,u){void 0===l&&(l=null),void 0===u&&(u=!1),this.enableRenderer(this.batcher),null===l&&(l=this.WHITE);var c=this.QUAD,d=r+o,p=n+s,f=-o,v=-s,M=i-o,g=a-s,m=f,y=v,x=f,w=g,A=M,T=g,E=M,b=v,C=0,R=0,I=0,S=0,P=0,V=0,F=0,L=0;if(0!=h){var _=t.MathUtils.cosDeg(h),k=t.MathUtils.sinDeg(h);C=_*m-k*y,R=k*m+_*y,F=_*x-k*w,L=k*x+_*w,P=_*A-k*T,V=k*A+_*T,I=P+(C-F),S=V+(R-L)}else C=m,R=y,F=x,L=w,P=A,V=T,I=E,S=b;C+=d,R+=p,I+=d,S+=p,P+=d,V+=p,F+=d,L+=p;var N=0;c[N++]=C,c[N++]=R,c[N++]=l.r,c[N++]=l.g,c[N++]=l.b,c[N++]=l.a,c[N++]=0,c[N++]=1,this.twoColorTint&&(c[N++]=0,c[N++]=0,c[N++]=0,c[N++]=0),c[N++]=I,c[N++]=S,c[N++]=l.r,c[N++]=l.g,c[N++]=l.b,c[N++]=l.a,c[N++]=1,c[N++]=1,this.twoColorTint&&(c[N++]=0,c[N++]=0,c[N++]=0,c[N++]=0),c[N++]=P,c[N++]=V,c[N++]=l.r,c[N++]=l.g,c[N++]=l.b,c[N++]=l.a,c[N++]=1,c[N++]=0,this.twoColorTint&&(c[N++]=0,c[N++]=0,c[N++]=0,c[N++]=0),c[N++]=F,c[N++]=L,c[N++]=l.r,c[N++]=l.g,c[N++]=l.b,c[N++]=l.a,c[N++]=0,c[N++]=0,this.twoColorTint&&(c[N++]=0,c[N++]=0,c[N++]=0,c[N++]=0),this.batcher.draw(e,c,this.QUAD_TRIANGLES)},r.prototype.drawRegion=function(t,e,r,n,i,a,o){void 0===a&&(a=null),void 0===o&&(o=!1),this.enableRenderer(this.batcher),null===a&&(a=this.WHITE);var s=this.QUAD,h=0;s[h++]=e,s[h++]=r,s[h++]=a.r,s[h++]=a.g,s[h++]=a.b,s[h++]=a.a,s[h++]=t.u,s[h++]=t.v2,this.twoColorTint&&(s[h++]=0,s[h++]=0,s[h++]=0,s[h++]=0),s[h++]=e+n,s[h++]=r,s[h++]=a.r,s[h++]=a.g,s[h++]=a.b,s[h++]=a.a,s[h++]=t.u2,s[h++]=t.v2,this.twoColorTint&&(s[h++]=0,s[h++]=0,s[h++]=0,s[h++]=0),s[h++]=e+n,s[h++]=r+i,s[h++]=a.r,s[h++]=a.g,s[h++]=a.b,s[h++]=a.a,s[h++]=t.u2,s[h++]=t.v,this.twoColorTint&&(s[h++]=0,s[h++]=0,s[h++]=0,s[h++]=0),s[h++]=e,s[h++]=r+i,s[h++]=a.r,s[h++]=a.g,s[h++]=a.b,s[h++]=a.a,s[h++]=t.u,s[h++]=t.v,this.twoColorTint&&(s[h++]=0,s[h++]=0,s[h++]=0,s[h++]=0),this.batcher.draw(t.texture,s,this.QUAD_TRIANGLES)},r.prototype.line=function(t,e,r,n,i,a){void 0===i&&(i=null),void 0===a&&(a=null),this.enableRenderer(this.shapes),this.shapes.line(t,e,r,n,i)},r.prototype.triangle=function(t,e,r,n,i,a,o,s,h,l){void 0===s&&(s=null),void 0===h&&(h=null),void 0===l&&(l=null),this.enableRenderer(this.shapes),this.shapes.triangle(t,e,r,n,i,a,o,s,h,l)},r.prototype.quad=function(t,e,r,n,i,a,o,s,h,l,u,c,d){void 0===l&&(l=null),void 0===u&&(u=null),void 0===c&&(c=null),void 0===d&&(d=null),this.enableRenderer(this.shapes),this.shapes.quad(t,e,r,n,i,a,o,s,h,l,u,c,d)},r.prototype.rect=function(t,e,r,n,i,a){void 0===a&&(a=null),this.enableRenderer(this.shapes),this.shapes.rect(t,e,r,n,i,a)},r.prototype.rectLine=function(t,e,r,n,i,a,o){void 0===o&&(o=null),this.enableRenderer(this.shapes),this.shapes.rectLine(t,e,r,n,i,a,o)},r.prototype.polygon=function(t,e,r,n){void 0===n&&(n=null),this.enableRenderer(this.shapes),this.shapes.polygon(t,e,r,n)},r.prototype.circle=function(t,e,r,n,i,a){void 0===i&&(i=null),void 0===a&&(a=0),this.enableRenderer(this.shapes),this.shapes.circle(t,e,r,n,i,a)},r.prototype.curve=function(t,e,r,n,i,a,o,s,h,l){void 0===l&&(l=null),this.enableRenderer(this.shapes),this.shapes.curve(t,e,r,n,i,a,o,s,h,l)},r.prototype.end=function(){this.activeRenderer===this.batcher?this.batcher.end():this.activeRenderer===this.shapes&&this.shapes.end(),this.activeRenderer=null},r.prototype.resize=function(t){var e=this.canvas,r=e.clientWidth,i=e.clientHeight;if(e.width==r&&e.height==i||(e.width=r,e.height=i),this.context.gl.viewport(0,0,e.width,e.height),t===n.Stretch);else if(t===n.Expand)this.camera.setViewport(r,i);else if(t===n.Fit){var a=e.width,o=e.height,s=this.camera.viewportWidth,h=this.camera.viewportHeight,l=h/s,u=o/a,c=l<u?s/a:h/o;this.camera.viewportWidth=a*c,this.camera.viewportHeight=o*c}this.camera.update()},r.prototype.enableRenderer=function(t){this.activeRenderer!==t&&(this.end(),t instanceof e.PolygonBatcher?(this.batcherShader.bind(),this.batcherShader.setUniform4x4f(e.Shader.MVP_MATRIX,this.camera.projectionView.values),this.batcherShader.setUniformi("u_texture",0),this.batcher.begin(this.batcherShader),this.activeRenderer=this.batcher):t instanceof e.ShapeRenderer?(this.shapesShader.bind(),this.shapesShader.setUniform4x4f(e.Shader.MVP_MATRIX,this.camera.projectionView.values),this.shapes.begin(this.shapesShader),this.activeRenderer=this.shapes):this.activeRenderer=this.skeletonDebugRenderer)},r.prototype.dispose=function(){this.batcher.dispose(),this.batcherShader.dispose(),this.shapes.dispose(),this.shapesShader.dispose(),this.skeletonDebugRenderer.dispose()},r}();e.SceneRenderer=r;var n;(function(t){t[t.Stretch=0]="Stretch",t[t.Expand=1]="Expand",t[t.Fit=2]="Fit"})(n=e.ResizeMode||(e.ResizeMode={}))})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(t){var e=function(){function e(e,r,n){this.vertexShader=r,this.fragmentShader=n,this.vs=null,this.fs=null,this.program=null,this.tmp2x2=new Float32Array(4),this.tmp3x3=new Float32Array(9),this.tmp4x4=new Float32Array(16),this.vsSource=r,this.fsSource=n,this.context=e instanceof t.ManagedWebGLRenderingContext?e:new t.ManagedWebGLRenderingContext(e),this.context.addRestorable(this),this.compile()}return e.prototype.getProgram=function(){return this.program},e.prototype.getVertexShader=function(){return this.vertexShader},e.prototype.getFragmentShader=function(){return this.fragmentShader},e.prototype.getVertexShaderSource=function(){return this.vsSource},e.prototype.getFragmentSource=function(){return this.fsSource},e.prototype.compile=function(){var t=this.context.gl;try{this.vs=this.compileShader(t.VERTEX_SHADER,this.vertexShader),this.fs=this.compileShader(t.FRAGMENT_SHADER,this.fragmentShader),this.program=this.compileProgram(this.vs,this.fs)}catch(t){throw this.dispose(),t}},e.prototype.compileShader=function(t,e){var r=this.context.gl,n=r.createShader(t);if(r.shaderSource(n,e),r.compileShader(n),!r.getShaderParameter(n,r.COMPILE_STATUS)){var i="Couldn't compile shader: "+r.getShaderInfoLog(n);if(r.deleteShader(n),!r.isContextLost())throw new Error(i)}return n},e.prototype.compileProgram=function(t,e){var r=this.context.gl,n=r.createProgram();if(r.attachShader(n,t),r.attachShader(n,e),r.linkProgram(n),!r.getProgramParameter(n,r.LINK_STATUS)){var i="Couldn't compile shader program: "+r.getProgramInfoLog(n);if(r.deleteProgram(n),!r.isContextLost())throw new Error(i)}return n},e.prototype.restore=function(){this.compile()},e.prototype.bind=function(){this.context.gl.useProgram(this.program)},e.prototype.unbind=function(){this.context.gl.useProgram(null)},e.prototype.setUniformi=function(t,e){this.context.gl.uniform1i(this.getUniformLocation(t),e)},e.prototype.setUniformf=function(t,e){this.context.gl.uniform1f(this.getUniformLocation(t),e)},e.prototype.setUniform2f=function(t,e,r){this.context.gl.uniform2f(this.getUniformLocation(t),e,r)},e.prototype.setUniform3f=function(t,e,r,n){this.context.gl.uniform3f(this.getUniformLocation(t),e,r,n)},e.prototype.setUniform4f=function(t,e,r,n,i){this.context.gl.uniform4f(this.getUniformLocation(t),e,r,n,i)},e.prototype.setUniform2x2f=function(t,e){var r=this.context.gl;this.tmp2x2.set(e),r.uniformMatrix2fv(this.getUniformLocation(t),!1,this.tmp2x2)},e.prototype.setUniform3x3f=function(t,e){var r=this.context.gl;this.tmp3x3.set(e),r.uniformMatrix3fv(this.getUniformLocation(t),!1,this.tmp3x3)},e.prototype.setUniform4x4f=function(t,e){var r=this.context.gl;this.tmp4x4.set(e),r.uniformMatrix4fv(this.getUniformLocation(t),!1,this.tmp4x4)},e.prototype.getUniformLocation=function(t){var e=this.context.gl,r=e.getUniformLocation(this.program,t);if(!r&&!e.isContextLost())throw new Error("Couldn't find location for uniform "+t);return r},e.prototype.getAttributeLocation=function(t){var e=this.context.gl,r=e.getAttribLocation(this.program,t);if(r==-1&&!e.isContextLost())throw new Error("Couldn't find location for attribute "+t);return r},e.prototype.dispose=function(){this.context.removeRestorable(this);var t=this.context.gl;this.vs&&(t.deleteShader(this.vs),this.vs=null),this.fs&&(t.deleteShader(this.fs),this.fs=null),this.program&&(t.deleteProgram(this.program),this.program=null)},e.newColoredTextured=function(t){var r="\n\t\t\t\tattribute vec4 "+e.POSITION+";\n\t\t\t\tattribute vec4 "+e.COLOR+";\n\t\t\t\tattribute vec2 "+e.TEXCOORDS+";\n\t\t\t\tuniform mat4 "+e.MVP_MATRIX+";\n\t\t\t\tvarying vec4 v_color;\n\t\t\t\tvarying vec2 v_texCoords;\n\n\t\t\t\tvoid main () {\n\t\t\t\t\tv_color = "+e.COLOR+";\n\t\t\t\t\tv_texCoords = "+e.TEXCOORDS+";\n\t\t\t\t\tgl_Position = "+e.MVP_MATRIX+" * "+e.POSITION+";\n\t\t\t\t}\n\t\t\t",n="\n\t\t\t\t#ifdef GL_ES\n\t\t\t\t\t#define LOWP lowp\n\t\t\t\t\tprecision mediump float;\n\t\t\t\t#else\n\t\t\t\t\t#define LOWP\n\t\t\t\t#endif\n\t\t\t\tvarying LOWP vec4 v_color;\n\t\t\t\tvarying vec2 v_texCoords;\n\t\t\t\tuniform sampler2D u_texture;\n\n\t\t\t\tvoid main () {\n\t\t\t\t\tgl_FragColor = v_color * texture2D(u_texture, v_texCoords);\n\t\t\t\t}\n\t\t\t";return new e(t,r,n)},e.newTwoColoredTextured=function(t){var r="\n\t\t\t\tattribute vec4 "+e.POSITION+";\n\t\t\t\tattribute vec4 "+e.COLOR+";\n\t\t\t\tattribute vec4 "+e.COLOR2+";\n\t\t\t\tattribute vec2 "+e.TEXCOORDS+";\n\t\t\t\tuniform mat4 "+e.MVP_MATRIX+";\n\t\t\t\tvarying vec4 v_light;\n\t\t\t\tvarying vec4 v_dark;\n\t\t\t\tvarying vec2 v_texCoords;\n\n\t\t\t\tvoid main () {\n\t\t\t\t\tv_light = "+e.COLOR+";\n\t\t\t\t\tv_dark = "+e.COLOR2+";\n\t\t\t\t\tv_texCoords = "+e.TEXCOORDS+";\n\t\t\t\t\tgl_Position = "+e.MVP_MATRIX+" * "+e.POSITION+";\n\t\t\t\t}\n\t\t\t",n="\n\t\t\t\t#ifdef GL_ES\n\t\t\t\t\t#define LOWP lowp\n\t\t\t\t\tprecision mediump float;\n\t\t\t\t#else\n\t\t\t\t\t#define LOWP\n\t\t\t\t#endif\n\t\t\t\tvarying LOWP vec4 v_light;\n\t\t\t\tvarying LOWP vec4 v_dark;\n\t\t\t\tvarying vec2 v_texCoords;\n\t\t\t\tuniform sampler2D u_texture;\n\n\t\t\t\tvoid main () {\n\t\t\t\t\tvec4 texColor = texture2D(u_texture, v_texCoords);\n\t\t\t\t\tgl_FragColor.a = texColor.a * v_light.a;\n\t\t\t\t\tgl_FragColor.rgb = ((texColor.a - 1.0) * v_dark.a + 1.0 - texColor.rgb) * v_dark.rgb + texColor.rgb * v_light.rgb;\n\t\t\t\t}\n\t\t\t";return new e(t,r,n)},e.newColored=function(t){var r="\n\t\t\t\tattribute vec4 "+e.POSITION+";\n\t\t\t\tattribute vec4 "+e.COLOR+";\n\t\t\t\tuniform mat4 "+e.MVP_MATRIX+";\n\t\t\t\tvarying vec4 v_color;\n\n\t\t\t\tvoid main () {\n\t\t\t\t\tv_color = "+e.COLOR+";\n\t\t\t\t\tgl_Position = "+e.MVP_MATRIX+" * "+e.POSITION+";\n\t\t\t\t}\n\t\t\t",n="\n\t\t\t\t#ifdef GL_ES\n\t\t\t\t\t#define LOWP lowp\n\t\t\t\t\tprecision mediump float;\n\t\t\t\t#else\n\t\t\t\t\t#define LOWP\n\t\t\t\t#endif\n\t\t\t\tvarying LOWP vec4 v_color;\n\n\t\t\t\tvoid main () {\n\t\t\t\t\tgl_FragColor = v_color;\n\t\t\t\t}\n\t\t\t";return new e(t,r,n)},e.MVP_MATRIX="u_projTrans",e.POSITION="a_position",e.COLOR="a_color",e.COLOR2="a_color2",e.TEXCOORDS="a_texCoords",e.SAMPLER="u_texture",e}();t.Shader=e})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function r(r,i){if(void 0===i&&(i=10920),this.isDrawing=!1,this.shapeType=n.Filled,this.color=new t.Color(1,1,1,1),this.vertexIndex=0,this.tmp=new t.Vector2,i>10920)throw new Error("Can't have more than 10920 triangles per batch: "+i);this.context=r instanceof e.ManagedWebGLRenderingContext?r:new e.ManagedWebGLRenderingContext(r),this.mesh=new e.Mesh(r,[new e.Position2Attribute,new e.ColorAttribute],i,0),this.srcBlend=this.context.gl.SRC_ALPHA,this.dstBlend=this.context.gl.ONE_MINUS_SRC_ALPHA}return r.prototype.begin=function(t){if(this.isDrawing)throw new Error("ShapeRenderer.begin() has already been called");this.shader=t,this.vertexIndex=0,this.isDrawing=!0;var e=this.context.gl;e.enable(e.BLEND),e.blendFunc(this.srcBlend,this.dstBlend)},r.prototype.setBlendMode=function(t,e){var r=this.context.gl;this.srcBlend=t,this.dstBlend=e,this.isDrawing&&(this.flush(),r.blendFunc(this.srcBlend,this.dstBlend))},r.prototype.setColor=function(t){this.color.setFromColor(t)},r.prototype.setColorWith=function(t,e,r,n){this.color.set(t,e,r,n)},r.prototype.point=function(t,e,r){void 0===r&&(r=null),this.check(n.Point,1),null===r&&(r=this.color),this.vertex(t,e,r)},r.prototype.line=function(t,e,r,i,a){void 0===a&&(a=null),this.check(n.Line,2);this.mesh.getVertices(),this.vertexIndex;null===a&&(a=this.color),this.vertex(t,e,a),this.vertex(r,i,a)},r.prototype.triangle=function(t,e,r,i,a,o,s,h,l,u){void 0===h&&(h=null),void 0===l&&(l=null),void 0===u&&(u=null),this.check(t?n.Filled:n.Line,3);this.mesh.getVertices(),this.vertexIndex;null===h&&(h=this.color),null===l&&(l=this.color),null===u&&(u=this.color),t?(this.vertex(e,r,h),this.vertex(i,a,l),this.vertex(o,s,u)):(this.vertex(e,r,h),this.vertex(i,a,l),this.vertex(i,a,h),this.vertex(o,s,l),this.vertex(o,s,h),this.vertex(e,r,l))},r.prototype.quad=function(t,e,r,i,a,o,s,h,l,u,c,d,p){void 0===u&&(u=null),void 0===c&&(c=null),void 0===d&&(d=null),void 0===p&&(p=null),this.check(t?n.Filled:n.Line,3);this.mesh.getVertices(),this.vertexIndex;null===u&&(u=this.color),null===c&&(c=this.color),null===d&&(d=this.color),null===p&&(p=this.color),t?(this.vertex(e,r,u),this.vertex(i,a,c),this.vertex(o,s,d),this.vertex(o,s,d),this.vertex(h,l,p),this.vertex(e,r,u)):(this.vertex(e,r,u),this.vertex(i,a,c),this.vertex(i,a,c),this.vertex(o,s,d),this.vertex(o,s,d),this.vertex(h,l,p),this.vertex(h,l,p),this.vertex(e,r,u))},r.prototype.rect=function(t,e,r,n,i,a){void 0===a&&(a=null),this.quad(t,e,r,e+n,r,e+n,r+i,e,r+i,a,a,a,a)},r.prototype.rectLine=function(t,e,r,i,a,o,s){void 0===s&&(s=null),this.check(t?n.Filled:n.Line,8),null===s&&(s=this.color);var h=this.tmp.set(a-r,e-i);h.normalize(),o*=.5;var l=h.x*o,u=h.y*o;t?(this.vertex(e+l,r+u,s),this.vertex(e-l,r-u,s),this.vertex(i+l,a+u,s),this.vertex(i-l,a-u,s),this.vertex(i+l,a+u,s),this.vertex(e-l,r-u,s)):(this.vertex(e+l,r+u,s),this.vertex(e-l,r-u,s),this.vertex(i+l,a+u,s),this.vertex(i-l,a-u,s),this.vertex(i+l,a+u,s),this.vertex(e+l,r+u,s),this.vertex(i-l,a-u,s),this.vertex(e-l,r-u,s))},r.prototype.x=function(t,e,r){this.line(t-r,e-r,t+r,e+r),this.line(t-r,e+r,t+r,e-r)},r.prototype.polygon=function(t,e,r,i){if(void 0===i&&(i=null),r<3)throw new Error("Polygon must contain at least 3 vertices");this.check(n.Line,2*r),null===i&&(i=this.color);this.mesh.getVertices(),this.vertexIndex;e<<=1,r<<=1;for(var a=t[e],o=t[e+1],s=e+r,h=e,l=e+r-2;h<l;h+=2){var u=t[h],c=t[h+1],d=0,p=0;h+2>=s?(d=a,p=o):(d=t[h+2],p=t[h+3]),this.vertex(u,c,i),this.vertex(d,p,i)}},r.prototype.circle=function(e,r,i,a,o,s){if(void 0===o&&(o=null),void 0===s&&(s=0),0===s&&(s=Math.max(1,6*t.MathUtils.cbrt(a)|0)),s<=0)throw new Error("segments must be > 0.");null===o&&(o=this.color);var h=2*t.MathUtils.PI/s,l=Math.cos(h),u=Math.sin(h),c=a,d=0;if(e){this.check(n.Filled,3*s+3),s--;for(var p=0;p<s;p++){this.vertex(r,i,o),this.vertex(r+c,i+d,o);var f=c;c=l*c-u*d,d=u*f+l*d,this.vertex(r+c,i+d,o)}this.vertex(r,i,o),this.vertex(r+c,i+d,o)}else{this.check(n.Line,2*s+2);for(var p=0;p<s;p++){this.vertex(r+c,i+d,o);var v=c;c=l*c-u*d,d=u*v+l*d,this.vertex(r+c,i+d,o)}this.vertex(r+c,i+d,o)}c=a,d=0,this.vertex(r+c,i+d,o)},r.prototype.curve=function(t,e,r,i,a,o,s,h,l,u){void 0===u&&(u=null),this.check(n.Line,2*l+2),null===u&&(u=this.color);for(var c=1/l,d=c*c,p=c*c*c,f=3*c,v=3*d,M=6*d,g=6*p,m=t-2*r+a,y=e-2*i+o,x=3*(r-a)-t+s,w=3*(i-o)-e+h,A=t,T=e,E=(r-t)*f+m*v+x*p,b=(i-e)*f+y*v+w*p,C=m*M+x*g,R=y*M+w*g,I=x*g,S=w*g;l-- >0;)this.vertex(A,T,u),A+=E,T+=b,E+=C,b+=R,C+=I,R+=S,this.vertex(A,T,u);this.vertex(A,T,u),this.vertex(s,h,u)},r.prototype.vertex=function(t,e,r){var n=this.vertexIndex,i=this.mesh.getVertices();i[n++]=t,i[n++]=e,i[n++]=r.r,i[n++]=r.g,i[n++]=r.b,i[n++]=r.a,this.vertexIndex=n},r.prototype.end=function(){if(!this.isDrawing)throw new Error("ShapeRenderer.begin() has not been called");this.flush(),this.context.gl.disable(this.context.gl.BLEND),this.isDrawing=!1},r.prototype.flush=function(){0!=this.vertexIndex&&(this.mesh.setVerticesLength(this.vertexIndex),this.mesh.draw(this.shader,this.shapeType),this.vertexIndex=0)},r.prototype.check=function(t,e){if(!this.isDrawing)throw new Error("ShapeRenderer.begin() has not been called");if(this.shapeType==t){if(!(this.mesh.maxVertices()-this.mesh.numVertices()<e))return;this.flush()}else this.flush(),this.shapeType=t},r.prototype.dispose=function(){this.mesh.dispose()},r}();e.ShapeRenderer=r;var n;(function(t){t[t.Point=0]="Point",t[t.Line=1]="Line",t[t.Filled=4]="Filled"})(n=e.ShapeType||(e.ShapeType={}))})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function r(r){this.boneLineColor=new t.Color(1,0,0,1),this.boneOriginColor=new t.Color(0,1,0,1),this.attachmentLineColor=new t.Color(0,0,1,.5),this.triangleLineColor=new t.Color(1,.64,0,.5),this.pathColor=(new t.Color).setFromString("FF7F00"),this.clipColor=new t.Color(.8,0,0,2),this.aabbColor=new t.Color(0,1,0,.5),this.drawBones=!0,this.drawRegionAttachments=!0,this.drawBoundingBoxes=!0,this.drawMeshHull=!0,this.drawMeshTriangles=!0,this.drawPaths=!0,this.drawSkeletonXY=!1,this.drawClipping=!0,this.premultipliedAlpha=!1,this.scale=1,this.boneWidth=2,this.bounds=new t.SkeletonBounds,this.temp=new Array,this.vertices=t.Utils.newFloatArray(2048),this.context=r instanceof e.ManagedWebGLRenderingContext?r:new e.ManagedWebGLRenderingContext(r)}return r.prototype.draw=function(e,n,i){void 0===i&&(i=null);var a=n.x,o=n.y,s=this.context.gl,h=this.premultipliedAlpha?s.ONE:s.SRC_ALPHA;e.setBlendMode(h,s.ONE_MINUS_SRC_ALPHA);var l=n.bones;if(this.drawBones){e.setColor(this.boneLineColor);for(var u=0,c=l.length;u<c;u++){var d=l[u];if(!(i&&i.indexOf(d.data.name)>-1)&&null!=d.parent){var p=a+d.data.length*d.a+d.worldX,f=o+d.data.length*d.c+d.worldY;e.rectLine(!0,a+d.worldX,o+d.worldY,p,f,this.boneWidth*this.scale)}}this.drawSkeletonXY&&e.x(a,o,4*this.scale)}if(this.drawRegionAttachments){e.setColor(this.attachmentLineColor);for(var v=n.slots,u=0,c=v.length;u<c;u++){var M=v[u],g=M.getAttachment();if(g instanceof t.RegionAttachment){var m=g,y=this.vertices;m.computeWorldVertices(M.bone,y,0,2),e.line(y[0],y[1],y[2],y[3]),e.line(y[2],y[3],y[4],y[5]),e.line(y[4],y[5],y[6],y[7]),e.line(y[6],y[7],y[0],y[1])}}}if(this.drawMeshHull||this.drawMeshTriangles)for(var v=n.slots,u=0,c=v.length;u<c;u++){var M=v[u],g=M.getAttachment();if(g instanceof t.MeshAttachment){var x=g,y=this.vertices;x.computeWorldVertices(M,0,x.worldVerticesLength,y,0,2);var w=x.triangles,A=x.hullLength;if(this.drawMeshTriangles){e.setColor(this.triangleLineColor);for(var T=0,E=w.length;T<E;T+=3){var b=2*w[T],C=2*w[T+1],R=2*w[T+2];e.triangle(!1,y[b],y[b+1],y[C],y[C+1],y[R],y[R+1])}}if(this.drawMeshHull&&A>0){e.setColor(this.attachmentLineColor),A=2*(A>>1);for(var I=y[A-2],S=y[A-1],T=0,E=A;T<E;T+=2){var p=y[T],f=y[T+1];e.line(p,f,I,S),I=p,S=f}}}}if(this.drawBoundingBoxes){var P=this.bounds;P.update(n,!0),e.setColor(this.aabbColor),e.rect(!1,P.minX,P.minY,P.getWidth(),P.getHeight());for(var V=P.polygons,F=P.boundingBoxes,u=0,c=V.length;u<c;u++){var L=V[u];e.setColor(F[u].color),e.polygon(L,0,L.length)}}if(this.drawPaths)for(var v=n.slots,u=0,c=v.length;u<c;u++){var M=v[u],g=M.getAttachment();if(g instanceof t.PathAttachment){var _=g,E=_.worldVerticesLength,k=this.temp=t.Utils.setArraySize(this.temp,E,0);_.computeWorldVertices(M,0,E,k,0,2);var N=this.pathColor,D=k[2],B=k[3],U=0,O=0;if(_.closed){e.setColor(N);var X=k[0],Y=k[1],W=k[E-2],G=k[E-1];U=k[E-4],O=k[E-3],e.curve(D,B,X,Y,W,G,U,O,32),e.setColor(r.LIGHT_GRAY),e.line(D,B,X,Y),e.line(U,O,W,G)}E-=4;for(var T=4;T<E;T+=6){var X=k[T],Y=k[T+1],W=k[T+2],G=k[T+3];U=k[T+4],O=k[T+5],e.setColor(N),e.curve(D,B,X,Y,W,G,U,O,32),e.setColor(r.LIGHT_GRAY),e.line(D,B,X,Y),e.line(U,O,W,G),D=U,B=O}}}if(this.drawBones){e.setColor(this.boneOriginColor);for(var u=0,c=l.length;u<c;u++){var d=l[u];i&&i.indexOf(d.data.name)>-1||e.circle(!0,a+d.worldX,o+d.worldY,3*this.scale,r.GREEN,8)}}if(this.drawClipping){var v=n.slots;e.setColor(this.clipColor);for(var u=0,c=v.length;u<c;u++){var M=v[u],g=M.getAttachment();if(g instanceof t.ClippingAttachment){var q=g,E=q.worldVerticesLength,k=this.temp=t.Utils.setArraySize(this.temp,E,0);q.computeWorldVertices(M,0,E,k,0,2);for(var z=0,j=k.length;z<j;z+=2){var p=k[z],f=k[z+1],U=k[(z+2)%k.length],O=k[(z+3)%k.length];e.line(p,f,U,O)}}}}},r.prototype.dispose=function(){},r.LIGHT_GRAY=new t.Color(192/255,192/255,192/255,1),r.GREEN=new t.Color(0,1,0,1),r}();e.SkeletonDebugRenderer=r})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function t(t,e,r){this.vertices=t,this.numVertices=e,this.numFloats=r}return t}(),n=function(){function n(e,n){void 0===n&&(n=!0),this.premultipliedAlpha=!1,this.vertexEffect=null,this.tempColor=new t.Color,this.tempColor2=new t.Color,this.vertexSize=8,this.twoColorTint=!1,this.renderable=new r(null,0,0),this.clipper=new t.SkeletonClipping,this.temp=new t.Vector2,this.temp2=new t.Vector2,this.temp3=new t.Color,this.temp4=new t.Color,this.twoColorTint=n,n&&(this.vertexSize+=4),this.vertices=t.Utils.newFloatArray(1024*this.vertexSize)}return n.prototype.draw=function(r,i,a,o){void 0===a&&(a=-1),void 0===o&&(o=-1);var s=this.clipper,h=this.premultipliedAlpha,l=this.twoColorTint,u=null,c=this.temp,d=this.temp2,p=this.temp3,f=this.temp4,v=this.renderable,M=null,g=null,m=i.drawOrder,y=null,x=i.color,w=l?12:8,A=!1;a==-1&&(A=!0);for(var T=0,E=m.length;T<E;T++){var b=s.isClipping()?2:w,C=m[T];if(a>=0&&a==C.data.index&&(A=!0),A){o>=0&&o==C.data.index&&(A=!1);var R=C.getAttachment(),I=null;if(R instanceof t.RegionAttachment){var S=R;v.vertices=this.vertices,v.numVertices=4,v.numFloats=b<<2,S.computeWorldVertices(C.bone,v.vertices,0,b),g=n.QUAD_TRIANGLES,M=S.uvs,I=S.region.renderObject.texture,y=S.color}else{if(!(R instanceof t.MeshAttachment)){if(R instanceof t.ClippingAttachment){var P=R;s.clipStart(C,P);continue}continue}var V=R;v.vertices=this.vertices,v.numVertices=V.worldVerticesLength>>1,v.numFloats=v.numVertices*b,v.numFloats>v.vertices.length&&(v.vertices=this.vertices=t.Utils.newFloatArray(v.numFloats)),V.computeWorldVertices(C,0,V.worldVerticesLength,v.vertices,0,b),g=V.triangles,I=V.region.renderObject.texture,M=V.uvs,y=V.color}if(null!=I){var F=C.color,L=this.tempColor;L.r=x.r*F.r*y.r,L.g=x.g*F.g*y.g,L.b=x.b*F.b*y.b,L.a=x.a*F.a*y.a,h&&(L.r*=L.a,L.g*=L.a,L.b*=L.a);var _=this.tempColor2;null==C.darkColor?_.set(0,0,0,1):(h?(_.r=C.darkColor.r*L.a,_.g=C.darkColor.g*L.a,_.b=C.darkColor.b*L.a):_.setFromColor(C.darkColor),_.a=h?1:0);var k=C.data.blendMode;if(k!=u&&(u=k,r.setBlendMode(e.WebGLBlendModeConverter.getSourceGLBlendMode(u,h),e.WebGLBlendModeConverter.getDestGLBlendMode(u))),s.isClipping()){s.clipTriangles(v.vertices,v.numFloats,g,g.length,M,L,_,l);var N=new Float32Array(s.clippedVertices),D=s.clippedTriangles;if(null!=this.vertexEffect){var B=this.vertexEffect,U=N;if(l)for(var O=0,X=N.length;O<X;O+=w)c.x=U[O],c.y=U[O+1],p.set(U[O+2],U[O+3],U[O+4],U[O+5]),d.x=U[O+6],d.y=U[O+7],f.set(U[O+8],U[O+9],U[O+10],U[O+11]),B.transform(c,d,p,f),U[O]=c.x,U[O+1]=c.y,U[O+2]=p.r,U[O+3]=p.g,U[O+4]=p.b,U[O+5]=p.a,U[O+6]=d.x,U[O+7]=d.y,U[O+8]=f.r,U[O+9]=f.g,U[O+10]=f.b,U[O+11]=f.a;else for(var O=0,Y=N.length;O<Y;O+=w)c.x=U[O],c.y=U[O+1],p.set(U[O+2],U[O+3],U[O+4],U[O+5]),d.x=U[O+6],d.y=U[O+7],f.set(0,0,0,0),B.transform(c,d,p,f),U[O]=c.x,U[O+1]=c.y,U[O+2]=p.r,U[O+3]=p.g,U[O+4]=p.b,U[O+5]=p.a,U[O+6]=d.x,U[O+7]=d.y}r.draw(I,N,D)}else{var U=v.vertices;if(null!=this.vertexEffect){var B=this.vertexEffect;if(l)for(var O=0,W=0,G=v.numFloats;O<G;O+=w,W+=2)c.x=U[O],c.y=U[O+1],d.x=M[W],d.y=M[W+1],p.setFromColor(L),f.setFromColor(_),B.transform(c,d,p,f),U[O]=c.x,U[O+1]=c.y,U[O+2]=p.r,U[O+3]=p.g,U[O+4]=p.b,U[O+5]=p.a,U[O+6]=d.x,U[O+7]=d.y,U[O+8]=f.r,U[O+9]=f.g,U[O+10]=f.b,U[O+11]=f.a;else for(var O=0,W=0,q=v.numFloats;O<q;O+=w,W+=2)c.x=U[O],c.y=U[O+1],d.x=M[W],d.y=M[W+1],p.setFromColor(L),f.set(0,0,0,0),B.transform(c,d,p,f),U[O]=c.x,U[O+1]=c.y,U[O+2]=p.r,U[O+3]=p.g,U[O+4]=p.b,U[O+5]=p.a,U[O+6]=d.x,U[O+7]=d.y}else if(l)for(var O=2,W=0,z=v.numFloats;O<z;O+=w,W+=2)U[O]=L.r,U[O+1]=L.g,U[O+2]=L.b,U[O+3]=L.a,U[O+4]=M[W],U[O+5]=M[W+1],U[O+6]=_.r,U[O+7]=_.g,U[O+8]=_.b,U[O+9]=_.a;else for(var O=2,W=0,j=v.numFloats;O<j;O+=w,W+=2)U[O]=L.r,U[O+1]=L.g,U[O+2]=L.b,U[O+3]=L.a,U[O+4]=M[W],U[O+5]=M[W+1];var H=v.vertices.subarray(0,v.numFloats);r.draw(I,H,g)}}s.clipEndWithSlot(C)}else s.clipEndWithSlot(C)}s.clipEnd()},n.QUAD_TRIANGLES=[0,1,2,2,3,0],n}();e.SkeletonRenderer=n})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(t){var e=function(){function e(t,e,r){void 0===t&&(t=0),void 0===e&&(e=0),void 0===r&&(r=0),this.x=0,this.y=0,this.z=0,this.x=t,this.y=e,this.z=r}return e.prototype.setFrom=function(t){return this.x=t.x,this.y=t.y,this.z=t.z,this},e.prototype.set=function(t,e,r){return this.x=t,this.y=e,this.z=r,this},e.prototype.add=function(t){return this.x+=t.x,this.y+=t.y,this.z+=t.z,this},e.prototype.sub=function(t){return this.x-=t.x,this.y-=t.y,this.z-=t.z,this},e.prototype.scale=function(t){return this.x*=t,this.y*=t,this.z*=t,this},e.prototype.normalize=function(){var t=this.length();return 0==t?this:(t=1/t,this.x*=t,this.y*=t,this.z*=t,this)},e.prototype.cross=function(t){return this.set(this.y*t.z-this.z*t.y,this.z*t.x-this.x*t.z,this.x*t.y-this.y*t.x)},e.prototype.multiply=function(e){var r=e.values;return this.set(this.x*r[t.M00]+this.y*r[t.M01]+this.z*r[t.M02]+r[t.M03],this.x*r[t.M10]+this.y*r[t.M11]+this.z*r[t.M12]+r[t.M13],this.x*r[t.M20]+this.y*r[t.M21]+this.z*r[t.M22]+r[t.M23])},e.prototype.project=function(e){var r=e.values,n=1/(this.x*r[t.M30]+this.y*r[t.M31]+this.z*r[t.M32]+r[t.M33]);return this.set((this.x*r[t.M00]+this.y*r[t.M01]+this.z*r[t.M02]+r[t.M03])*n,(this.x*r[t.M10]+this.y*r[t.M11]+this.z*r[t.M12]+r[t.M13])*n,(this.x*r[t.M20]+this.y*r[t.M21]+this.z*r[t.M22]+r[t.M23])*n)},e.prototype.dot=function(t){return this.x*t.x+this.y*t.y+this.z*t.z},e.prototype.length=function(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)},e.prototype.distance=function(t){var e=t.x-this.x,r=t.y-this.y,n=t.z-this.z;return Math.sqrt(e*e+r*r+n*n)},e}();t.Vector3=e})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));var spine;(function(t){var e;(function(e){var r=function(){function t(t,e){
void 0===e&&(e={alpha:"true"});var r=this;if(this.restorables=new Array,t instanceof HTMLCanvasElement){var n=t;this.gl=n.getContext("webgl",e)||n.getContext("experimental-webgl",e),this.canvas=n,n.addEventListener("webglcontextlost",function(t){t&&t.preventDefault()}),n.addEventListener("webglcontextrestored",function(t){for(var e=0,n=r.restorables.length;e<n;e++)r.restorables[e].restore()})}else this.gl=t,this.canvas=this.gl.canvas}return t.prototype.addRestorable=function(t){this.restorables.push(t)},t.prototype.removeRestorable=function(t){var e=this.restorables.indexOf(t);e>-1&&this.restorables.splice(e,1)},t}();e.ManagedWebGLRenderingContext=r;var n=function(){function e(){}return e.getDestGLBlendMode=function(r){switch(r){case t.BlendMode.Normal:return e.ONE_MINUS_SRC_ALPHA;case t.BlendMode.Additive:return e.ONE;case t.BlendMode.Multiply:return e.ONE_MINUS_SRC_ALPHA;case t.BlendMode.Screen:return e.ONE_MINUS_SRC_ALPHA;default:throw new Error("Unknown blend mode: "+r)}},e.getSourceGLBlendMode=function(r,n){switch(void 0===n&&(n=!1),r){case t.BlendMode.Normal:return n?e.ONE:e.SRC_ALPHA;case t.BlendMode.Additive:return n?e.ONE:e.SRC_ALPHA;case t.BlendMode.Multiply:return e.DST_COLOR;case t.BlendMode.Screen:return e.ONE;default:throw new Error("Unknown blend mode: "+r)}},e.ZERO=0,e.ONE=1,e.SRC_COLOR=768,e.ONE_MINUS_SRC_COLOR=769,e.SRC_ALPHA=770,e.ONE_MINUS_SRC_ALPHA=771,e.DST_ALPHA=772,e.ONE_MINUS_DST_ALPHA=773,e.DST_COLOR=774,e}();e.WebGLBlendModeConverter=n})(e=t.webgl||(t.webgl={}))})(spine||(spine={}));
      /* ---- rendering core ---- */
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
  var charAnchorX = 0.375; // 小人幕布左 1 格、人物 1 格、右 2 格：人物中心在画布 1.5/4 处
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
    var sUnit = h / Math.max(1, c.h);
    var vw = w / sUnit;
    var vh = h / sUnit;
    var cx = c.cx;
    var cy = c.cy;
    view = { left: cx - vw / 2, bottom: cy - vh / 2, w: vw, h: vh };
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
    disposed = true;
    stop();
    if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onDocVisibility);
    if (perfObserver) { try { perfObserver.disconnect(); } catch (eP) {} perfObserver = null; }
    disposeSkeleton();
    disposeStill();
    try { if (shader && shader.dispose) shader.dispose(); } catch (e) {}
    try { if (batcher && batcher.dispose) batcher.dispose(); } catch (e) {}
    try { if (skelRenderer && skelRenderer.dispose) skelRenderer.dispose(); } catch (e) {}
  }

  return {
    fitInfo: function () { return fitInfo; },
    contentAspect: contentAspect,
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
      if (!skeleton || !bounds || !bounds.size) return false;
      fitView();
      return refit();
    },
    ready: function () { return !!(skeleton && bounds && bounds.size); },
    loading: function () { return !!loadingPromise; },
    canvas: function () { return canvas; },
    setCharAnchor: function (a) { charAnchorY = Math.max(0, Math.min(1, Number(a) || 0.5)); },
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

      /* ---- character lines ---- */
// 六种气泡的角色台词分册。
// 爱梅斯、可可萝、凯露为人工审阅稿；其余角色从原台词库按场景筛选，不补固定句、不凑数。
// 生成部分经过两轮过滤：去掉点到其他角色、对女性说的「妳」、其他角色称呼、残句、节日告别和明显不适配场景的句子；空场景就不显示台词。
var TALK_LINES = {
  "ameth": {
    "bill": [
      "恭喜你！",
      "太好了～",
      "做得很不错吧？",
      "如何，厉害吧？",
      "很好，做得好！",
      "算是……还不错。",
      "你还蛮厉害的嘛。",
      "偶尔这样也不错呢。",
      "你也做得很不错嘛♪",
      "你可以表现得更高兴一点。",
      "真好呢…",
      "你真是太棒了。",
      "这次也做得很漂亮呢。",
      "我就知道你能行。",
      "收下吧，这是奖励哦。"
    ],
    "approval": [
      "可以吗？",
      "拜托你了！",
      "麻烦你啰。",
      "那就拜托你啰。",
      "拜托你了，佑树。",
      "麻烦你了，佑树。",
      "来帮我做点事吧。",
      "那么，就拜托你了。",
      "佑树要帮我选的意思？",
      "但还是得拜托你一下啰。",
      "我想请你帮我按摩。",
      "求求你，拜托了──",
      "可以哦，交给我吧。",
      "我会好好看着的。",
      "别让我等太久哦。"
    ],
    "failure": [
      "抱歉呢。",
      "对不起！",
      "真不甘心。",
      "抱歉抱歉。",
      "对不起，佑树。",
      "或许有点遗憾。",
      "抱歉我说了重话。",
      "我真的感到很抱歉。",
      "抱歉，我有点失态了。",
      "强行呼唤你过来，真抱歉。",
      "抱歉打扰你睡觉。",
      "因为总是让你担心呢。",
      "这次是我没看好。",
      "抱歉，让你白忙一场。",
      "下次不会这样了。"
    ],
    "idle": [
      "加油哦。",
      "辛苦了～！",
      "你也辛苦了。",
      "真的辛苦了。",
      "加油吧，佑树…",
      "你有计划吗？",
      "好啦，你就好好努力吧。",
      "那么就加油啰，我的伙伴♪",
      "一直看着你的我，很清楚哦。",
      "你醒来后大概会忘掉。所以，没关系哦。",
      "最近还好吗？",
      "陪我放松一下吧♪",
      "我会一直陪在你身边。",
      "你现在就只管好好休息吧。",
      "看来你今天工作得很卖力呢。",
      "不用担心。",
      "加油，英雄…",
      "总是要醒来的",
      "你也不明白呢。",
      "保重啊。"
    ],
    "click": [
      "早上好…",
      "怎么回事…",
      "吓我一跳。",
      "你吓到了呢？",
      "什么事也没有。",
      "什么啦？怎么了吗？",
      "……早上好♪ 佑树。",
      "叫我「爱梅斯」就行啰。",
      "欸，到底是发生了什么事？",
      "什么事都没有，忘了吧。",
      "好久不见──！",
      "你好啊，佑树。",
      "叫我有事？",
      "我在哦。",
      "怎么，想我了？"
    ],
    "warn": [
      "总觉得，连我都开始肚子饿了。",
      "你点的看起来也很好吃呢。",
      "我想尝尝小可萝做的饭。",
      "不是肚子饿……是有点累了呢。",
      "听说宫子在『那边』也喜欢吃布丁呢。",
      "感觉都甜饱了。",
      "肚子都饱了，快被甜死了。",
      "让我靠一会儿……就一会儿。",
      "你知道哪家店的东西好吃吗？",
      "但还是要真心诚意说好吃唷。",
      "今天也撑到现在了，差不多该歇一歇了吧。",
      "你也很想给我点心？",
      "再忙也要记得吃饭哦。",
      "今天的份已经够了吧？",
      "稍微歇一下，我不会跑掉的。"
    ]
  },
  "kokkoro": {
    "bill": [
      "完成了。",
      "您好厉害。",
      "成功了……！",
      "太好了，太好了。",
      "真的是太好了。",
      "好的，完成了。",
      "那真是太好了。",
      "令在下十分高兴。",
      "您高兴那就太好了。",
      "在下也正好完成了。",
      "您太棒了。",
      "真不愧是主人。",
      "在下会继续努力的。",
      "能帮上您的忙，太好了。",
      "请您过目。"
    ],
    "approval": [
      "拜托你了。",
      "这样可以吗？",
      "可以拜托你吗？",
      "拜、拜托你了！",
      "呃，不可以吗？",
      "那个，不可以吗…",
      "主人……真的可以吗？",
      "主人，这样可以吗？",
      "主人，麻、麻烦您了。",
      "那么，主人。就拜托您了……！",
      "那…那太麻烦你了",
      "主人，谢谢您的帮助。",
      "请交给在下吧。",
      "在下会办妥的。",
      "您愿意相信在下吗？"
    ],
    "failure": [
      "很遗憾。",
      "非常抱歉！",
      "对不起……",
      "抱歉，主人。",
      "实在非常抱歉。",
      "很抱歉，主人。",
      "是在下对不起您…",
      "很抱歉让您担心了。",
      "谁都会有失败的经验。",
      "是的，真的很遗憾。",
      "在下搞砸了…",
      "计划失败了吗…",
      "在下辜负了您的期待。",
      "这次是在下的失误。",
      "请让在下再试一次。"
    ],
    "idle": [
      "慢慢来吧。",
      "辛苦了，主人。",
      "还是休息一下吧。",
      "您慢慢来，主人。",
      "好了，好好休息吧…",
      "我们一起睡午觉吧…",
      "那么，就先休息一下吧。",
      "今天就请先好好休息吧。",
      "倒是您身体状况如何了？",
      "不，这都是主人努力的成果。",
      "请不必担心。",
      "主人请放心。",
      "您意下如何？",
      "来好好工作吧。",
      "真令人担心…",
      "该如何是好…",
      "我会加油的",
      "作战计划？",
      "话说回来…",
      "主人吃得如何呢？"
    ],
    "click": [
      "怎么了？",
      "这是怎么了？",
      "什么事呢？",
      "有什么事吗？",
      "您怎么了吗？",
      "主人，您怎么了？",
      "佑树君!佑树!",
      "嗯，主人，什么事？",
      "请问发生什么事了吗？",
      "……主人？怎么了呢？",
      "欢迎回来",
      "好久不见了。",
      "在下在这里。",
      "您叫在下吗？",
      "有何吩咐？"
    ],
    "warn": [
      "好好吃啊。",
      "肚子饿了。",
      "好好吃！",
      "肚子快要饿扁…",
      "甜酒能缓解疲劳。",
      "和在下一起吃午餐吧。",
      "在下并不累……只是脚步有点慢。",
      "那么主人，您肚子饿了吗？",
      "那么，我们也来吃早餐吧。",
      "不晓得主人有没有好好吃饭…",
      "请让在下稍微歇一会儿。",
      "今天已经走了很远的路了呢。",
      "请别忘了用饭。",
      "在下给您留了一份。",
      "忙完这一阵，就歇一歇吧。"
    ]
  },
  "kyaru": {
    "bill": [
      "太棒了…",
      "不错嘛，笨蛋。",
      "厉害了呀。",
      "太厉害了！",
      "非常开心。",
      "太好了～～！",
      "好，完成了，笨蛋！",
      "啊～太棒了！",
      "我真的很高兴…",
      "这样也不错嘛。",
      "完美完美！",
      "好厉害好厉害！",
      "哼，这不是做得挺好嘛。",
      "别太得意啊，笨蛋。",
      "这次算你厉害。"
    ],
    "approval": [
      "拜托您…",
      "真的可以吗？",
      "喂，拜托你啦，笨蛋。",
      "可以打扰一下吗？",
      "再帮我强化一次！",
      "你要帮我按摩吗？",
      "那么就拜托你啦…",
      "呐，佑树，拜托你。",
      "拜托了，给我力量！",
      "把它忘了，拜托啦♪",
      "是认真的吗？",
      "真、真的？可以吗……？",
      "知道了，我帮就是了。",
      "就这一次哦。",
      "别搞砸了，笨蛋。"
    ],
    "failure": [
      "真是遗憾呢。",
      "非…非常抱歉。",
      "啊，对不起！",
      "对、对不起……",
      "啊哈哈，抱歉。",
      "真的，很抱歉啊。",
      "真、真是抱歉喔。",
      "越来越觉得不甘心了！",
      "真、真的非常抱歉。",
      "不用道歉啦，笨蛋。",
      "啊～搞砸了…",
      "一切都是我不好！",
      "啧，我的错。",
      "别用那种眼神看我啦。",
      "下次我会做好的。"
    ],
    "idle": [
      "嗯，我努力…",
      "佑树，辛苦了。",
      "好好休息提高魔力…",
      "这是努力的奖励哦！",
      "我差不多想休息了。",
      "呐，休息一下好吗？",
      "今天也是忙到了极点…",
      "所以什么都不用担心。",
      "我才不是在担心你呢，笨蛋…",
      "不如稍稍休息一下吧？",
      "放心吧。",
      "没关系啦。",
      "想跟我聊天？",
      "你那边如何？",
      "总觉得最近…",
      "你也看到了吧？",
      "不过话说回来…",
      "我一直都这么想。",
      "你也正常想想吧。",
      "你也不会游泳吗？"
    ],
    "click": [
      "早上好！",
      "嗯？怎么了？",
      "哼哼，怎么了？",
      "不要突然叫我，笨蛋！",
      "问、问我怎么了…",
      "突然是怎么了啊…",
      "不，什么事都没有。",
      "嗯？还有什么事吗？",
      "喂，到底怎么回事？",
      "你平常都是故意来吓我的吧，笨蛋？",
      "你、你好！",
      "……我回来了～",
      "干嘛？",
      "叫我做什么？",
      "有事快说。"
    ],
    "warn": [
      "好香甜的味道。",
      "肚子饿了，笨蛋。",
      "嗯～好吃～♪",
      "我也去吃饭吧。",
      "这样吃会胖啊！",
      "请我吃东西吧。",
      "不是肚子饿，是累了啦……",
      "来吃美味午餐吧♪",
      "吃了一定会胖的！",
      "你肚子有那么饿了吗？",
      "今天就到这里吧，笨蛋。",
      "再撑一下……就一下。",
      "累了就休息，笨蛋。",
      "别硬撑啊。",
      "我可不会照顾你哦。"
    ]
  },
  "tia": {
    "bill": [
      "开心吗？",
      "太好了呢。",
      "被说杂碎很开心吧？",
      "你的记性还不错嘛。",
      "也是为了可爱的妹妹呢。",
      "恭喜你咯，宅宅君♥嗯—？",
      "这不是感觉挺不错的嘛——…",
      "就算做过，技术未免也太好了吧…",
      "不过嘛，现在能有那么一点点开心…",
      "即使接下来一切顺利，大家一起登出！",
      "能近距离看著我的脸，不是很幸福吗？",
      "我觉得，能来到这个世界上真的太好了…"
    ],
    "approval": [
      "打扰了—。",
      "哎呀这样吗？",
      "哎呀，幸好呢。",
      "麻烦你们来逮捕他～",
      "哎呀算了，等下次吧。",
      "拜托别这样好吗──？",
      "那种事，我怎么会知道。",
      "你得好好感谢涅妃‧涅罗喔。",
      "不过，可不用你帮我按摩肩膀哦。",
      "哎呀，我是在自说自话啦～因为啊。",
      "到两人独处时，就意外地还挺积极的耶？",
      "有像你这么健忘的学生──啊～不会吧。"
    ],
    "failure": [
      "就抱歉了。",
      "不，没办法。",
      "真是，最糟糕了。",
      "……这可不行呢。",
      "我有点无法想像呢～",
      "这也是没办法的吧。",
      "嗯～真拿你没办法～…",
      "不，这倒也无法断言啊…",
      "不管怎么做，都无法过上普通的生活。",
      "既然叫了我，就不要那么干脆地放弃啊。"
    ],
    "idle": [
      "怎么样。",
      "没关系的。",
      "——啊，对了。",
      "就跟平常一样。",
      "一落千丈就对了。",
      "下次要不要试试看？",
      "你也提供给我不少乐趣。",
      "好。辛苦了～我说你啊。",
      "你也要稍微照顾一下她哦。",
      "只是个现场工作人员罢了。",
      "因为太闲了，我一直在思考。",
      "就像我之前跟你说明的那样。",
      "真的拜托你，要多注意身体喔？",
      "顺便连你也一起被卷进去就好了。",
      "辛苦了～……我说啊，你相信神明吗？",
      "缇娅不懂你是指什么耶♡啊，对了对了。",
      "啊～对了对了，我们是在说作业的事呢。",
      "今天要不试试改造成娇小又丰满的样子吧。",
      "是怎么样得到mimi的──像是这一点。",
      "就算你不想，我和你，之后还是会见面的。"
    ],
    "click": [
      "那个啊。",
      "还能怎么了。",
      "金发天使的那个。",
      "假如那个梦崩坏了。",
      "你想想，不是有那个吗？",
      "那个不是梦境，是真实的。",
      "怎么了，整个人愣在那里。",
      "剩下的，就交给你好好安抚吧♪",
      "──嗨♡喂～你在看哪里啦～♪",
      "关心那个懒散的她所隐藏的内心之类的。",
      "难怪会跟那个不妙天使一起玩夫妻游戏。",
      "那个人也是老样子，原本不会跟你有交集的。"
    ],
    "warn": [
      "把我的饭团还来～！",
      "吃著蛋糕，喝著茶哦。",
      "我要搔你腋下捏你肚子了喔…",
      "看在这个饭团的分上，特别优待。",
      "就算很热也不可以露出肚子睡觉喔。",
      "我会喝著茶，享受你苦苦挣扎的模样…",
      "是你变成步履蹒跚的老爷爷时捏的饭团。",
      "走到外面，和你一起吃好吃的，去游乐园…",
      "我哪知道刚煮出来的米饭居然会那么好吃啊…",
      "要是你不想吃坏肚子的话，可得好好教我才行呢。",
      "我顺手拿来吃了，就当作被使唤的报酬～感觉好像不够咸？"
    ]
  },
  "neneka": {
    "bill": [
      "很可爱对吧？",
      "呵呵，太好了。",
      "……果然厉害♪",
      "是啊，确实很开心。",
      "嗯，做得很不错啊。",
      "稍微回到那时候也不错。",
      "倒也可以算是不错的举措。",
      "──那就是开心地跟我对话。",
      "不过这也许算是个不错的假期。",
      "更正，对于能教课而感到开心呢。",
      "今天你得要完美地扮演我的老公。",
      "呵呵，说得不错，你可以再多夸夸我哦？"
    ],
    "approval": [
      "谢谢你。",
      "真令人惊讶。",
      "你竟然能看破呢。",
      "希望你帮忙做的事？",
      "请你自己在旁边逛吧。",
      "怎么可能有办法公开呢…",
      "这点还请你别误会，知道了吗？",
      "那么，就请你再多多为我庆祝咯。",
      "竟然学会拜年了，你也有所成长了呢。",
      "他会露出那种表情──也让我很意外。",
      "不过，你的心意我就心怀感激地收下了。"
    ],
    "failure": [
      "没办法。",
      "真让人拿您没办法呢。",
      "……无法沟通呢。算了。",
      "要吗？真没办法。那么……",
      "唉，你这个人……真是没办法啊。",
      "如今的我，尽管无法将你给击败…",
      "面对无趣的事我也不会觉得痛苦。",
      "光是像这样说几句话，都很痛苦呢。",
      "但一早就吃冰实在是令人无法接受呢。",
      "但待在这样的地方，还无法说是安全呢。",
      "只是无法判断，她到底打算牺牲多少人。"
    ],
    "idle": [
      "怎么样？",
      "呵呵，答对了。",
      "你有好好准备呢。",
      "你也是这么想的吧？",
      "对了，是在闹区那里。",
      "他似乎每天都很担心你。",
      "辛苦了。都准备好了吗？",
      "好了，让我们聊回工作吧。",
      "最坏的情况，就是即刻处刑。",
      "距离今天结束还有很长时间呢。",
      "因为离今天结束还有不少时间呢。",
      "接下来，对了，是关于健康方面…",
      "应该要留意如何才不会引人注意吧。",
      "最坏的情况下，把帐号BAN掉也好。",
      "你那看起来一脸不满的表情是怎么样。",
      "看似准备周全，结果还是容易依靠蛮力…",
      "尤其是佑树。作为诱饵，你非常努力了呢。",
      "现在的他，便是灵魂本身受到了伤害的状态。",
      "关于是否被跟踪，就由我跟你一起去调查吧。",
      "利用此分身，便能向外头的同伴们进行联络。"
    ],
    "click": [
      "怎么了？",
      "那么，等你买东西",
      "重新自我介绍一下…",
      "不，现在跟那个无关呢。",
      "但那个人，尽管并非是你的敌人…",
      "再说，那个不管怎么看都是冒牌货。",
      "不管如何，有把那个装置破坏的必要。",
      "要是不还，我可不知道会发生什么事…",
      "什么事？现在没有时间了，所以长话短说。",
      "啊～那个人是我的亲戚啦～我们有那么像吗？"
    ],
    "warn": [
      "好吃吗？",
      "没有蛋糕吗？",
      "收到蛋糕呢。",
      "我们来吃饭吧。",
      "等到肚子都饿了。",
      "我分你一口蛋糕吧。",
      "午餐吃流水素面吗？",
      "只要蛋糕好吃，好感度就会提升。",
      "这餐我请客，去吃点好吃的东西吧。",
      "喝下这个吧，这是在那边贩卖的甜酒。",
      "我刚刚才吃过金枪鲔，所以就不点餐了…"
    ]
  },
  "houou": {
    "bill": [
      "好开心…",
      "好幸福～！",
      "开心的事…",
      "呼，太好了…",
      "我高兴不起来…",
      "感觉不错的效果！",
      "松松软软的床完成了！",
      "我是不会轻易满足的喔？",
      "那、那两件事能算开心吗…",
      "明明正在被称赞，但我却高兴不起来。"
    ],
    "approval": [
      "谢谢你们！",
      "我好震惊…",
      "真、真的吗？",
      "谢、谢谢你！",
      "谢谢你，骑士先生。",
      "竟然把我当成鸟的伙伴？",
      "拜托一次都别吃～！！？",
      "真的可以吗！？话说凤凤是谁啊！？",
      "我一定会赐予你带我一起走的权利！",
      "没什么没什么，我只是回报了恩情而已。",
      "受不了，居然追到这种地方来！有够缠人呢！"
    ],
    "failure": [
      "算了，也没办法呢。",
      "这个距离来不及──啊啊啊！瓦砾要……",
      "不、不行～！我的权能是属于我的东西啊！？",
      "要是就这样没办法回去，我也会变成僵尸吗？",
      "好吧，既然你们说到这个份上，那就没办法了！"
    ],
    "idle": [
      "话说，咦？",
      "对了，米！",
      "所以，对了！",
      "呵呵呵，如何？",
      "你也要吃吃看吗？",
      "心脏做好准备了吗？",
      "立刻躺进去休息看看吧！",
      "那么，一起来──呼──♪",
      "我先试著跟刚刚那些人谈谈吧。",
      "话说回来，那女孩是叫日和吧。",
      "即使如此，我偶尔还是会想念他。",
      "你是……告诉我庭园事情的村人！？",
      "总觉得村子好像比平常还更混乱耶。",
      "我、我还没做好成为母亲的心理准备…",
      "看在你那份心意上，我会打起精神的♪",
      "为、为什么、我总是遇到这种事～～～～"
    ],
    "click": [
      "那、那个…",
      "那个超巨大的人偶…",
      "算了，先不说那个。",
      "这副手铐是怎么回事？",
      "那个……不是祟神吗！",
      "呵呵呵，你可别吓到喔…",
      "骑士先生，等到那个时候。",
      "那个。我们已经打倒她了……",
      "我想起来了啊～～～骑士先生！"
    ],
    "warn": [
      "我想吃米饭！",
      "刚好肚子又饿了…",
      "是多亏吃了米吗？",
      "哇哇，蛋糕也好大～！",
      "嗯嗯嗯，这米饭的甜味！",
      "多亏我吃了很多米，才能想起重要的事情！",
      "现在不是要吃烤鸡串，是可丽饼啦可丽饼！",
      "可以说记得很清楚的，顶多只有好吃的店。"
    ]
  },
  "kyouka": {
    "bill": [
      "开心呢…",
      "好、好厉害…",
      "太好了～再来…",
      "看起来比平时开心？",
      "我当然不会就此满足。",
      "哇啊，真可爱～抱～抱♪",
      "马上就找到你真是太好了。",
      "不过正顺利地在把魔物赶走…",
      "好可爱啊～海边的伴手礼店里有卖吗？",
      "好厉害，这就是我们三个人的友情力量！"
    ],
    "approval": [
      "真的吗…",
      "怎、怎么会。",
      "不会吧，佑树…",
      "会让你帮忙的啦！",
      "怎、怎么突然这样！",
      "那就再请你吃一口吧。",
      "突然间多了好多孩子！",
      "我是很感谢你这份心意啦！",
      "竟、竟然要别人摸自己的头…",
      "不过，请你等一下也陪我去厕所。",
      "能不能借由这个知识帮上更多人的忙呢？"
    ],
    "failure": [
      "对不起。",
      "是什么不行？",
      "不、不行的说…",
      "那、那真是抱歉了…",
      "我会没办法迈开步伐呢。",
      "不快一点的话会来不及的！",
      "觉得被当成小孩子很不甘心…",
      "……对不起……对不起……！",
      "总不能一直待在这里嘛。没办法。",
      "但一个人练习游泳可能会很寂寞。",
      "但下一次，不再小心一点行动不行呢。",
      "要是去旅行，可能就也没办法再这样了。"
    ],
    "idle": [
      "怎么样？",
      "姑且，偶尔…",
      "练、练习玩单杠！",
      "你也非常疲惫了吧！",
      "你要不要也一起看？",
      "所以，今天要玩什么？",
      "难道，你是在担心我吗？",
      "就是说我们或许还能见面！",
      "感谢你。大家一起加油吧！",
      "佑树，谢谢你也跟著一起来。",
      "我今天很忙没有空陪佑树玩！",
      "你就在旁边给我一些建议就好了！",
      "如果是要让我打起精神就不必了…",
      "因为我们一直被奇怪的事件波及啊。",
      "为了不让我溺水，你要好好撑住我喔…",
      "你也是为了我著想，才会特地去做这些…",
      "如果我没有跟在你身边，会很令人担心呢！",
      "哎……翻上杠的练习，我一点也不想去啊……",
      "像现在这样困扰的时候总是会全力的帮助我…"
    ],
    "click": [
      "那个手？",
      "哥哥，早安！",
      "吓、吓我一跳…",
      "那、那个……呜呜……",
      "那个，能稍微扶我一下吗？",
      "虽、虽然想和那个人一起玩…",
      "那个温柔的眼神是怎么一回事！",
      "那、那个，如果，我是说如果喔？",
      "不过，现在那个人会将力量借给我。",
      "你好，佑树。有准时过来，很了不起呢。"
    ],
    "warn": [
      "好吃吗？",
      "甜甜的好好吃。",
      "好，开始做点心吧。",
      "今天晚餐是吃咖哩喔。",
      "我做了纸杯蛋糕你要吃吗？",
      "杯子蛋糕！？走吧，两位！",
      "不可以在这种时间吃甜食啦！",
      "是跟平时的松饼不一样的美味！",
      "我们在学习美味开口笑的作法。",
      "佑树也一定会说他想要吃点心吧…",
      "啊，这……可能是因为牠刚吃完早餐。",
      "我开动了。嚼嚼……真是太好吃了……！"
    ]
  },
  "saren": {
    "bill": [
      "好开心♪",
      "大海真棒啊！",
      "呵呵，太好了。",
      "这感觉也不错呢。",
      "喂，你现在幸福吗？",
      "请佑树陪著真是太好了。",
      "被你撞见不开心的场面了。",
      "那么，只是这样我就满足了。",
      "如果我有帮上一点忙就太好了。",
      "托你的福，大家都玩得很开心呢。",
      "孩子们看起来都很高兴所以是无所谓…",
      "当然。热闹一点比较开心啊，没问题唷。"
    ],
    "approval": [
      "谢谢你…",
      "哎呀，佑树。",
      "哎呀，是佑树。",
      "不过，真的可以吗？",
      "谢谢你答应我的请求。",
      "也许是这样呢──哎呀？",
      "那么，佑树……麻烦你了！",
      "是啊，当时也有请你帮忙呢。",
      "谢谢，你的这份心意让我很开心。",
      "我们也没那种闲时间，拜托饶了我吧…",
      "说是为了要感谢我们当初帮忙重建牧场。"
    ],
    "failure": [
      "对不起。",
      "对、对不起。",
      "啊，这可不行。",
      "像我就没办法做到呢。",
      "我还是觉得有些寂寞呢。",
      "啊啊，不行不行，要专心！",
      "果然服装不一样的话不行吗？",
      "也就是说……已经来不及了啊。",
      "不行不行，这件事还有待商榷！",
      "所以想拜托你，抱歉造成你的麻烦。",
      "大家快到这边──不行，我们被隔开了！"
    ],
    "idle": [
      "最近呢…",
      "你也真迟钝呢。",
      "今天也要全力以赴！",
      "……3人一起去吃吧。",
      "你努力的方向错了啦。",
      "一直维持著和平的时代。",
      "毕竟，孩子们也很担心吧。",
      "首先要从准备食材开始……",
      "稍微跨越一下也没关系啊……",
      "嗯，我的担心可能是多余的吧。",
      "那么，马上就来制定野餐的计划…",
      "话说回来，那家伙还没有回来呢。",
      "因为还是很担心我，所以追上来了？",
      "为什么你到了现在还在练习这部分啊。",
      "你看起来总是那么悠闲呢，令人羡慕。",
      "你打算今后每年都要和我一起去参拜吗？",
      "偶尔忘记工作，悠闲地玩乐也还不坏呢。",
      "和你在一起工作就会比平时开心好多倍呀♪",
      "你陪我打发时间，我就尽可能帮你实现愿望。",
      "如果不会一直被这种麻烦的因缘缠身就好了…"
    ],
    "click": [
      "请进吧。",
      "我会吓到啦！",
      "什么事都没有喔。",
      "呀啊！怎、怎么了！？",
      "怎么了？突然说这种话。",
      "……什么事也没有发生呢。",
      "那个世界有太多属于我的回忆了。",
      "你是怎么了，摆出那么奇怪的表情…",
      "怎么了吗？我看您脸色似乎有些苍白……",
      "咦？怎么了吗？这么慌张……难不成有魔物？"
    ],
    "warn": [
      "好吃吗？",
      "你肚子饿了吗？",
      "快看，这个蛋糕！",
      "在海边吃炒面面包…",
      "肚子叫得好大声呢……",
      "那么，我来喂你吃东西。",
      "好啦，我们也去吃午餐吧。",
      "也是呢～刚好肚子有一点饿。",
      "喝了这种东西只会让喉咙更渴啊！",
      "看你坐在这里发呆，是肚子痛吗？",
      "那么我就不客气了……哎呀，真美味。",
      "吃了炒面面包后，有种令你怀念的感觉？"
    ]
  },
  "miyako": {
    "bill": [
      "完成了！",
      "好厉害唷～！",
      "有那么开心吗？",
      "宫子已经满足了！",
      "那样也是不错哟～！",
      "但现在更加开心来的…",
      "这样的礼物也很不错呢。",
      "入口即溶、能让人变得幸福。",
      "至今为止和你在一起很开心哟。",
      "不过偶尔给别人送礼物也不错啊♪",
      "太好了～佑树果然是个好人来的～！",
      "当然来的！宫子，觉得自己很幸福来的～"
    ],
    "approval": [
      "真的吗?!",
      "谢谢你来的！",
      "哇──谢谢哟！",
      "好好感谢宫子吧～！",
      "怎么会变成这样啦～！",
      "你、你突然说那什么话！",
      "唔，感觉突然变得好冷哟…",
      "这家伙怎么会变得湿答答的？",
      "佑树！快来帮我！帮宫子强化！",
      "那怎么可以！宫子也要帮忙来的～！",
      "因此才让宫子突然感到怒气冲天呢。",
      "欸！真的吗？你别开玩笑了哟──！！"
    ],
    "failure": [
      "失败了…",
      "做失败的～！",
      "失、失败来的～！",
      "唔～真拿你没办法…",
      "真是拿这家伙没办法。",
      "啊，佑树你没办法穿墙。",
      "没办法，宫子只能奉陪了！",
      "真拿你没办法，就原谅你吧。",
      "和暂时无法见面是两回事来的！",
      "呜呃～光是听到就觉得头痛来的…",
      "因为你消失了，根本就没办法买布丁！",
      "因为实在太想见你，所以放弃成佛了哟！"
    ],
    "idle": [
      "加油哦！",
      "对了，毛巾！",
      "和佑树一起玩…",
      "那就赶紧准备吧！",
      "也带宫子一起去～！",
      "这样你也要一起来吗？",
      "当然，你也要陪我唷！",
      "宫子啊，总是看得到哟！",
      "我太小看山里的天气了！",
      "对了，宫子想到好点子了！",
      "对呀～忍总是不能指望啦～",
      "宫子会一直陪在你身边的哟。",
      "不要 我今天已经等了好久了",
      "因为担心魔物会不会在这里出现？",
      "弄不好的话，说不定你也会死掉…",
      "从下次开始宫子要隐形起来送礼物！",
      "调查～？忍好认真工作喔。路上小心来的～",
      "因为想赶快告诉你，所以急急忙忙地飘来的！",
      "然后等拿到供品之后，再和那家伙一起吃～♪"
    ],
    "click": [
      "怎么了！",
      "有人在吗～？",
      "佑树，你好重～！",
      "是、是指什么事呢～？",
      "那个，宫子也办不到哟。",
      "欢迎回家，亲爱的老公～♪",
      "宫子过去看看是怎么回事～",
      "那个很重要的约定，你也不记得了吗？",
      "虽然不知道怎么回事，但宫子很开心哟！",
      "用按钮来操控机械手臂，用那个来拿奖品…",
      "咦～～那个别找宫子，让这家伙付就好了哟～"
    ],
    "warn": [
      "很美味…",
      "要先吃饭呢～？",
      "我要布丁，快点拿来。",
      "太棒了～是布丁来的～！",
      "待会可以分你一点布丁哟。",
      "人家一直都没有吃到布丁～！",
      "要去很冷的地方让布丁结冻～！",
      "真的真的，要做布丁给宫子吃吗？",
      "宫子喜欢的东西？当然是布丁来的！",
      "从那边传来了某种感觉很好吃的香气！",
      "布丁！！！在哪里哟～～～～～！！！！",
      "完全不行。把布丁放进去，重新做过吧。"
    ]
  },
  "pecko": {
    "bill": [
      "高兴吗？",
      "唔，太好了…",
      "我很开心☆嘿嘿…",
      "原来平安啊！太好了！",
      "我已经完成了我的职责。",
      "今天会是很开心的一天呢☆",
      "我们做到了～！惊喜大成功☆",
      "好可爱，我都想吃掉了☆嗅嗅…",
      "啊哈哈～再带点羞涩会更可爱喔♪",
      "我想和你一起快乐地围坐在餐桌边！",
      "呼……生态系调查大致都完成了呢～！",
      "成功了☆这下子……这下子就……啊呜～"
    ],
    "approval": [
      "不会吧！",
      "佑树，谢谢！",
      "拜托你了，佑树！",
      "竟然说什么一辈子…",
      "谢谢你刚刚保护我。",
      "好！我当然也会帮忙喔！",
      "哎呀，不可以松懈下来呢。",
      "哎呀，搞得像是在说教一样。",
      "怎么会！那孩子不也……！？",
      "那就拜托小卡里莎担任佑树的护卫啰！",
      "没想到佑树，偶尔也会像个孩子一样呢。"
    ],
    "failure": [
      "不行了…",
      "不行，不可以…",
      "真是没办法啊……",
      "对不起 我会注意的",
      "……对不起。我不能说。",
      "我才没办法吃那么多的唷。",
      "把寂寞什么的抛到九霄云外！",
      "说实话，这让我觉得有点寂寞…",
      "对不起！请问可以再来一碗吗！？",
      "就算是你，应该也无法继续战斗了！",
      "抱歉，玩得太开心，有点捉弄过头了！",
      "而且还是在这种最糟糕的时间点……！"
    ],
    "idle": [
      "没关系！",
      "话说我刚才…",
      "说、说说而已啦！",
      "就和平常一样用这把剑…",
      "因为我今天非告诉他不可。",
      "是的，接下来我也要一起战斗！",
      "总之先跟我一起回公会小屋吧。",
      "中午大家一起吃海鲜烧烤怎么样！",
      "……我想到了！这个办法怎么样？",
      "我们也像那样一直相爱下去吧☆佑树♪",
      "佑树!不是说好了让我…一直陪伴你吗!",
      "那个，各位。王宫那边的情况怎么样了呢？",
      "既然都这么决定了，就赶快来进行准备吧♪",
      "因为只靠我一个人努力的话，那样是不够的。",
      "今天的猎物没那么危险，所以放心跟我来吧♪"
    ],
    "click": [
      "那个──",
      "那个 其实我…",
      "啊！佑树！早安！",
      "那个人到底是怎样啊？",
      "如果那个人是我的骑士就好了…",
      "……嗯？咦？怎么了呀？大家都这样。",
      "其实，那个传说的水果我也是第一次听说呢。"
    ],
    "warn": [
      "吃饭的话…",
      "嗯嗯～好吃～！",
      "该吃年糕小豆汤了！",
      "哇───吃得好饱喔☆",
      "一起吃饭关系会变好哦！",
      "想吃美味的东西、想做料理…",
      "肚子饿了吧刚煮好的饭 很香的",
      "快说! 说出口!快说这菜难吃!",
      "所以我们就和平时一样去吃东西吧！",
      "……呼呼……肚子好饿，没力气了……",
      "热腾腾的饭团，可丽饼、烤鱼、章鱼烧…",
      "你可以像刚刚的肚子叫那样回应我喔～？"
    ]
  },
  "mahiru": {
    "bill": [
      "真开心♪",
      "听起来好棒啊♪",
      "呵呵，感觉不错～♪",
      "可以感到温暖与幸福。",
      "能让您安心真是太好了。",
      "有还没湿掉的真是太好了。",
      "好像做了一个很开心的梦呢。",
      "为了王子而做的花冠，完成了！",
      "下定决心离开故乡，真的是太好了。",
      "最近王子先生常常来玩，人家好高兴。"
    ],
    "approval": [
      "多谢你。",
      "人家太感激了…",
      "哎呀，王子先生？",
      "居然这么替人家著想。",
      "对耶～人家都没想到。",
      "咱们只有帮忙修理而已啦♪",
      "谢谢叫人家起来，王子先生♪",
      "谢谢你给了人家 梦一般的时光。",
      "我们从那里摔下来，竟然没事呀？",
      "这么做的话，有时就会突然灵光一闪。",
      "没想到会是跟最喜欢的王子先生一起来…"
    ],
    "failure": [
      "抱歉呀。",
      "那可不行啊。",
      "果然不行吗……",
      "要放弃还太早了。",
      "即便现在无法看见…",
      "抱、抱歉，王子先生。",
      "真对不起呀，王子先生。",
      "这里好暗，人家没办法看清楚。",
      "糟糕了！咱们赶快带她到树荫下吧！",
      "……真是的，都说过别哭了……呜。",
      "在马戏团首次公演失败的时候也一样…",
      "但是，人家也有感到有点抱歉的时候呢。"
    ],
    "idle": [
      "答对了♪",
      "怎、怎么样…",
      "所以在海之家工作。",
      "从以前一直都是这样。",
      "你愿意告诉咱们详情吗。",
      "至于这点就不必担心了唷。",
      "不晓得填充物的状况如何？",
      "咱们一起出去做市场调查吧♪",
      "那么，立刻重新开始练习吧！",
      "您今天是作为客人来游玩的吗？",
      "今天终于要用摘的花来做花冠了。",
      "人家，也想好好地跟大家说说看。",
      "接下来，就开始准备花祭的东西吧…",
      "话说回来，王子先生做了什么梦呀？",
      "从今以后，也要永远和人家在一起唷…",
      "因为人家无论如何都想见到王子先生嘛。",
      "这么多人一起喊，一定可以让牠们听见的。",
      "不过这是工作，人家还是拼了命做好戒备。",
      "你和老爷爷约定要一直等他吗？一个人等吗？",
      "好，茶也都准备好了，王子先生，我们就──"
    ],
    "click": [
      "我叫真步",
      "那个，王子先生？",
      "呵呵，真令人害羞呢♪",
      "怎么了，突然这么慌张？",
      "……哎呀。怎么了吗……？",
      "咦！？到底是发生了什么事？",
      "真的耶。围了好多人……是怎么了呢？",
      "那、那个，如果王子先生可以的话，那个…",
      "把那个魔法加上那个魔法，应用在一起的话…"
    ],
    "warn": [
      "就是切蛋糕！",
      "茶汤就是热茶哦！",
      "包包里面有装点心。",
      "王子先生，这个点心…",
      "需要再来一些点心对吧？",
      "等牠睡饱就会好好醒过来了。",
      "虽然人家很想和您去喝杯茶…",
      "那么，咱们喝完这杯茶就走吧。",
      "啊，听见王子先生的肚子在叫了。",
      "真希望可以一直像这样一边喝著茶…",
      "蛋糕也全是人家喜欢的种类， 呵呵！",
      "王子先生、王子先生要不要喝点茶汤？"
    ]
  },
  "yui": {
    "bill": [
      "好可爱♪",
      "你说可爱？",
      "那我很开心…",
      "这样就成功了吧。",
      "骑士先生，好可爱…",
      "骑士先生吃的这么开心。",
      "我们打赢了呢骑士先生！",
      "当然，今天过得非常开心哦。",
      "呵呵，我很高兴有帮上两位的忙。",
      "只有我一个人的话并没有那么厉害…",
      "像这样悠闲地一看，果然觉得很开心呢。"
    ],
    "approval": [
      "可、可以吗？",
      "呵呵，谢谢你。",
      "你可以帮我强化吗？",
      "怎么会变成他来约我？",
      "骑士君，去年谢谢你了！",
      "那只是暂时帮我一把而已。",
      "似乎能帮忙克服内向的性格。",
      "骑士先生，谢谢你。我开动了。",
      "那这样，可以请你帮我拿一下吗？",
      "从这里开始，能不能让我一个人去？",
      "咦？可以吗？那我就恭敬不如从命了……"
    ],
    "failure": [
      "很抱歉。",
      "我实在无法…",
      "对、对不起喔。",
      "我这样子不行啊。",
      "对不起────！！",
      "甚至都想要放声痛哭…",
      "不过，抱歉，骑士先生。",
      "虽然是平常没办法做的事…",
      "根本没办法不去想啦～～～！",
      "没办法好好看著，可是不看的话…",
      "那个……对、对不起。我们这么吵闹。",
      "虽然真的快饿死了的话，不这么做不行。"
    ],
    "idle": [
      "告诉我…",
      "下次就，呃…",
      "下次我们再一起…",
      "怜也一起到了呢！",
      "但还是下次再说吧。",
      "愿意更加、更加努力！",
      "受伤了要马上告诉我。",
      "危险！三只一起过来了！",
      "我和精灵一起帮你治疗吧？",
      "感觉自己，比平常更加积极…",
      "和骑士先生及怜、日和一起！",
      "我一定要趁今天好好传达给他。",
      "要、要我抱平常心，扮演情侣…",
      "无力感让我只想一直缩在角落里…",
      "准备好的话，我们就去买东西吧？",
      "不知道是为什么，总是会、变得好困…",
      "我觉得比以前更能感应到精灵的状态了。",
      "因为在战斗的时候，我总是被大家保护。",
      "那么温柔、那么勇敢、又总是用心努力著…",
      "我再把地点告诉你，我们先回家一趟再会合…"
    ],
    "click": [
      "那个啊…",
      "怎、怎么了？",
      "我的话，那个…",
      "啊，欢迎回来。",
      "非常害羞的事情吗！",
      "那个我，也对骑士君…",
      "回忆起那个仪式然后呼唤精灵…",
      "咦？那个是……索尔魔珠……！？",
      "早安，骑士先生。昨晚睡得还好吗？",
      "所以，如果有什么事情欢迎随时与我分享呦。"
    ],
    "warn": [
      "好吃吗？",
      "肚子饿不饿？",
      "嗯，很好吃呢♪",
      "饭团还没有吃完喔？",
      "我原本就是这个体重啊？",
      "因此，我才想说该减肥了。",
      "刚刚那是……肚子叫的声音？",
      "对了，你可以多吃几块蛋糕喔。",
      "说不定这么浓的蛋糕比较合男生胃口。",
      "是的，我没事。虽然肚子很饿就是了……"
    ]
  },
  "u100101": {
    "bill": [
      "很开心！",
      "虽然很高兴…",
      "好……好可爱～♪",
      "好厉害好厉害──！",
      "骑士先生，太好了呢。",
      "……她们可以顺利回去吗？",
      "虽然是说不保证能顺利传送…",
      "看到凤凤露出笑容真是太好了。",
      "你看你看，骑士先生！不错吧〜！",
      "好、好可爱～我摸一摸应该没问题吧？",
      "呼……在闹事前就成功净化真是太好了。"
    ],
    "approval": [
      "谢谢你…",
      "咦，真、真的吗！",
      "这、这是真的吗？",
      "我会竭尽全力帮忙的！",
      "唔唔～，居然用这招呀。",
      "学长，今天真的很谢谢你！",
      "欸嘿嘿～谢谢你唷，学长！",
      "那就这样啰，我们互相帮忙吧！",
      "学长，谢谢你之前陪我挑泳衣～！",
      "居然是这样……我，被人欺骗了呀……",
      "可以吗？谢谢！那我们两个人一起搬吧！"
    ],
    "failure": [
      "抱歉喔。",
      "啊，抱歉！",
      "怜对不起～！",
      "对、对不起呢！",
      "那时我好不甘心。",
      "可是，这样是不行的…",
      "对、对不起，骑士先生！",
      "不行，完全想不到啦──！",
      "对不起，我好像太麻烦你了！",
      "我已经无法装作不知道自己的感情了！"
    ],
    "idle": [
      "告诉她…",
      "和你在一起…",
      "我也一起想吧！",
      "不用吃也没关系！",
      "骑士先生那边如何？",
      "一直都是饿扁扁的～！",
      "呼，总算变回平常的我…",
      "这样就可以慢慢聊天了呢！",
      "你陪著我，好好休息了啊。",
      "刚好我也觉得想休息一下了。",
      "得为大家准备好伴手礼才行呢！",
      "嗯，状态很好可以在这里特训吗？",
      "但下次不能再依赖骑士先生了―！",
      "也快到武斗会了，要努力一点才行呢！",
      "骑士先生知道能让我安分休息的方法吗！",
      "虽然是学校，但不是我平时上课的学校呀！",
      "怜总是考虑得这么复杂呢～放轻松放轻松～♪"
    ],
    "click": [
      "那个呀…",
      "那个，那么。",
      "请问怎么了吗？",
      "那么，要道别了吗？",
      "那个──要点什么呢？",
      "那个是，爷爷的照片吗！",
      "嗯……？怎么了呢？骑士先生？",
      "骑士先生，怎么了吗？骑士先生？",
      "你是为了吓我一跳 而悄悄准备的吗？",
      "那个……追赶飞天绒毯的事，就交给我们吧。"
    ],
    "warn": [
      "好吃──！",
      "咦咦！？布丁？",
      "嗯～这个肉好好吃～♪",
      "看起来都特别好吃呢～♪",
      "被处罚不能吃晚餐之类的！",
      "好～骑士先生，我们去吃饭吧！",
      "而我就来猜骑士先生想吃的甜点！",
      "那怎么办呀？要找个地方吃饭吗？",
      "刚刚那声音，是骑士先生的肚子在叫？",
      "烤年糕的味道，很能勾起人的食欲呢～！",
      "变成这样之后肚子就饿了真是帮大忙了！"
    ]
  },
  "u100301": {
    "bill": [
      "最喜欢？",
      "太、太好了…",
      "这样好像也不错。",
      "太好了，只是睡著了。",
      "这些都是美好的回忆唷。",
      "太好了，我们都大丰收呢。",
      "我有变得像你们这么可爱吗？",
      "看来是顺利地迎来新的一年了。",
      "要是能让她开心，我会很高兴的。",
      "能够感受到你的成长，我也很开心。",
      "原来如此，这间旅馆的气氛确实不错。",
      "今天能找到这么好的地方，真是太好了。"
    ],
    "approval": [
      "谢谢你…",
      "也要谢谢你。",
      "所以，谢谢你。",
      "我想向她表达感谢。",
      "我也觉得这有点突然。",
      "今天真的多亏有你帮忙。",
      "所以我还得感谢她们才行呢。",
      "虽然没有这回事，但是谢谢你。",
      "太感谢了，我正好感觉脚有点冷。",
      "这、这样啊。那么，我也会帮忙的。",
      "嗨，居然在这里遇见你，还真是巧呢。",
      "果然动员全体美术社帮忙制作是值得的。"
    ],
    "failure": [
      "不行了…",
      "我不会放弃！",
      "呜！糟糕……！",
      "也不是不行、呢？",
      "他们还不愿意放弃吗…",
      "但是我没办法原谅自己。",
      "不行！已经没有办法了……！",
      "不论是谁都无法成为谁的替代。",
      "也因此变得无法再一心一意地追求强大。",
      "刚才被魔法抓住时，我已经想要放弃了。"
    ],
    "idle": [
      "放心吧。",
      "没关系，我懂。",
      "这下子总算能休息了…",
      "今天我来当你的对手喔。",
      "就拿一个应该没关系吧？",
      "今天的训练已经结束了喔！",
      "所以说，再稍微努力看看吧。",
      "话说回来，他们真的好强啊。",
      "要和你一起执起剑的，我的觉悟！",
      "只要表现得和平时一样就行了啊。",
      "在那边一边乘凉一边吃刨冰怎么样？",
      "照这个情况来看这样推论是很合理……",
      "晚上好像还有活动，我们一起去看吧？",
      "今天就把修练的事情忘掉，尽情的玩吧。",
      "呵呵，我们很清楚你的情况。所以别在意。",
      "就像我刚刚说的，我只能挤出今天这一天了。",
      "不过，我能感受到，身体比平时要更加轻盈。"
    ],
    "click": [
      "早上好！",
      "那个是抽奖？",
      "马修？怎么了？",
      "虽然不知道怎么了，抱歉。",
      "……怎么了？有什么问题吗？",
      "那个男人似乎是经常在庆典时出没的",
      "……怎么回事……？这种异样的感觉……",
      "怎么回事！？这令人毛骨悚然的力量……！",
      "怎、怎么了！？不行啦！这种事情，那个……"
    ],
    "warn": [
      "肚子有些饿了…",
      "这汤真好喝呢。",
      "想吃点甜的东西呢。",
      "一起吃著我煮的温热餐点。",
      "给你，一起吃获得的点心吧？",
      "想要两个人一起吃美味的年菜。",
      "那么，我们准备一下去吃早餐吧。",
      "变身之后，即使不动也会肚子饿吗？",
      "吃饭固然很重要但要注意不能吃太多…",
      "呵呵，那到时候大家一起喝这个茶吧。"
    ]
  },
  "u100401": {
    "bill": [
      "太棒了！",
      "好厉害～！",
      "顺利膨发起来了！",
      "果然哥哥很厉害呢！",
      "嗯，禊最喜欢甜食了！",
      "禊做了一个很开心的梦呦！",
      "哥哥的藏宝图，真是太棒了！",
      "好厉害，你太厉害了，哥哥！！",
      "很适合对吧！？而且我们很可爱啊♪"
    ],
    "approval": [
      "哎呀呀…",
      "大叔，谢谢！",
      "打扰了──！！",
      "怎么突然说这个？",
      "哥哥不用谢谢禊啦。",
      "也要谢谢哥哥借我厨房！",
      "能不能用在什么陷阱里呢？",
      "有没有人，救命呀────！",
      "怎么可能会等呢！来抓我啊～！",
      "真、真的吗？你的脸都红红的啰？",
      "居然真的来了──────！！？？",
      "在这里的话，特训时就不会被人打扰了！"
    ],
    "failure": [
      "不行啦！",
      "啊呜！痛……",
      "糟糕──！！",
      "真拿哥哥没办法。",
      "没办法，放烟花吧♪",
      "哼哼──！认输了吗！",
      "真是拿你没办法呀，哥哥！",
      "真是的～拿你们没办法～！",
      "糟糕了！必须赶快去通知哥哥！",
      "就算哥哥说不行，禊也要拿下来！",
      "糟糕，被大叔发现了！快逃吧！哥哥！"
    ],
    "idle": [
      "怎么样？",
      "两个人一起…",
      "嗯！大家一起！",
      "当然哥哥也一起！",
      "快点，哥哥也一起跳！",
      "未奏希一直在等哥哥哦！",
      "才不会这样，哥哥放心吧～",
      "所以，放心帮我们加油吧！",
      "禊为了探险做了各种准备呦！",
      "不要连哥哥也一起来围观啦！",
      "要赶快做好去海边的准备哦～！",
      "喂，哥哥，干嘛一直看旁边～？",
      "我为哥哥准备了特别的恶作剧哦！",
      "这是未奏希一直想要的恶作剧道具！",
      "哥哥来帮禊一起找觉得可疑的地方吧！",
      "从今以后也要一直跟禊一起探险哦，哥哥！",
      "可是这间可丽饼店，总是没什么客人对吧？",
      "一定要再一起玩喔！啊，当然哥哥也要一起！"
    ],
    "click": [
      "怎么了？",
      "来得正好！",
      "哥哥，早上好！",
      "禊想要那个水枪！",
      "就只顾著那个了呢。",
      "不过没有发生什么事情耶？",
      "能感受到那个人的可疑视线？",
      "哥哥放的那个也很漂亮呢──！",
      "哈哈哈哈哈，吓到了吗？一定吓到了吧？",
      "为了能让那个人教我学习，我要好好预习！",
      "难道说…你们对那个任务感兴趣?想要拜师吗"
    ],
    "warn": [
      "有好多点心！",
      "点心……嗯……",
      "嗯，是杯子蛋糕吧。",
      "……真的好吃吗……？",
      "我想长大，所以要多吃饭♪",
      "这是我亲手制作的纸杯蛋糕。",
      "就稍微偷吃一点拿到的点心吧！",
      "肚子饿了～不能吃掉收到的点心吗？",
      "她们两个，都抱著肚子蹲下去了唷！？",
      "有好多点心要从哪个开始吃呢好迷茫啊！"
    ]
  },
  "u100501": {
    "bill": [
      "真棒呢！",
      "你会高兴吗？",
      "那真是太好了～♪",
      "好厉害！马修消失了！",
      "我最喜欢的就是这个斗篷！",
      "招牌动作也练习的很顺利喔！",
      "这种可爱就是英雄需要守护的！",
      "成、成功了！我独自打倒魔物了！",
      "虽然很开心，但是帽子要掉下来了～！",
      "这种衣服太可爱了，实在是不适合我呢。",
      "哇～！小智姐，好棒喔！是海耶！是海！"
    ],
    "approval": [
      "真的吗！？",
      "谢谢你，大哥！",
      "真的真的谢谢你！",
      "你帮我捡起来了呀。",
      "明白了吧！拜托你们了！",
      "今天也拜托你日行一善啦！",
      "和佑树帮我的时候不太一样…",
      "没想到我能够打赢那么强的魔物…",
      "佑树，谢谢你，我再也不会逃避了！",
      "握手？我很乐意！谢谢你们一直支持我！"
    ],
    "failure": [
      "对不起！",
      "那可不行！",
      "呃，糟糕了！",
      "咕呃，失败了！",
      "总觉得有点寂寞…",
      "无法长大的人，是我…",
      "呜呜，我没办法早起啦。",
      "果然没办法立刻顺利办到呢。",
      "你这样不行哦～得小心点才行。",
      "啊──真是的！没办法了！看我的！",
      "对不起，我还是先不要说话吧……蹦。"
    ],
    "idle": [
      "怎么样？",
      "被糟的情况…",
      "英雄也需要休息！",
      "你可以陪我一起吗？",
      "稍、稍微休息一下…",
      "啊，是纯！辛苦了～！",
      "不过，我也有我的坚持！",
      "有什么建议的话希望你告诉我！",
      "两个人穿同款的盔甲怎么样呢？",
      "总觉得渐渐变得像是修行一样了！",
      "这个不是最近新出的贝鲁鲁玩偶吗！",
      "可是，我觉得就算想不起来也没关系。",
      "不需担心，我可是所谓的超健康儿童喔！",
      "这里工作那么繁忙，要是人手减少的话…",
      "小智姐送我出门的时候，也要我认真工作…",
      "纯说这是一份只有我才能办到的重要工作！",
      "无论如何，我已经很清楚自己有多不成熟了。"
    ],
    "click": [
      "怎么了？",
      "你来得正好！",
      "我每次都会吓到…",
      "发、发生什么事了吗？",
      "那个……不给糖就捣蛋！",
      "我是个很容易被吓到的人哦…",
      "那个男孩是不是在看我们这里？",
      "那个～～大哥你喜欢这种类型吗？",
      "──那个，你们两个为什么要跟过来啊？",
      "有、有小孩子在哭！是不是被狗叫声吓到了？"
    ],
    "warn": [
      "真是美味～♪",
      "好好吃──！",
      "让你有点心动？",
      "我第一次亲手做了蛋糕哦",
      "居然还会做蛋糕，好厉害！",
      "而且我回家路上还吃了甜食！",
      "我、我一点都不好吃啊～～！",
      "这个胡萝卜果冻也超好吃的蹦！",
      "送给一直照顾我的你猛虎纸杯蛋糕！",
      "别生气了～吃个怀旧点心消消气吧～♪",
      "欸？那吃肉好了！只要吃了肉就会变强☆"
    ]
  },
  "u100601": {
    "bill": [
      "太棒了！",
      "太好了～！",
      "人家最可爱了♪",
      "哇啊啊，感觉不错♪",
      "茜里是世界第一可爱吗？",
      "茜里忍不住会觉得很开心。",
      "能做好心理准备或许也不错。",
      "那么，我们快点把任务完成吧！",
      "太好了……姊姊，我们办到了哦！",
      "哥哥给我的活力，可是很厉害的喔。",
      "嘿嘿，只要和哥哥在一起就好开心喔。",
      "虽然很高兴哥哥能陪茜里练习萨克斯风。"
    ],
    "approval": [
      "没想到！",
      "真、真的吗？",
      "谢谢哥哥来救我。",
      "咦咦！？真的吗？",
      "请你再靠过来一点。",
      "谢谢你帮了茜里一把。",
      "可是，要怎么帮忙呢…",
      "刚太突然了，害我吓一跳。",
      "哎呀，两个人都不肯让步呢！",
      "也不怎么会感受到冬天的寒冷了♪",
      "如果姊姊要帮忙的话，茜里也要帮忙♪",
      "哇，谢谢大家！简直就像是在作梦一样。"
    ],
    "failure": [
      "不行了。",
      "对不起！！",
      "对、对不起…",
      "已经不行了…",
      "不赶快去不行。",
      "糟糕！姊姊，后面～！",
      "虽然无法求证，不过…",
      "不对，这么做是不行的！",
      "哥哥，对不起对你说谎了。",
      "……诶～？为什么不行啊～？",
      "对不起，我完全没有注意到…",
      "真、真、真的……很对不起～～～！！"
    ],
    "idle": [
      "休息啊♪",
      "也就是商量！",
      "因为我为了今天…",
      "好，茜里要加油啰～",
      "哥哥，你也要参赛吗…",
      "比平常还要紧贴对方──",
      "呜呜，还让姊姊担心了…",
      "哥哥也想打起精神来吗？",
      "那就在茜里的大腿上睡吧♪",
      "平常都是哥哥当茜里的教练…",
      "还想就这样，一直休息下去…",
      "茜里在正式演奏时也会加油喔！",
      "不过一切都是因为茜里很努力啊！",
      "不，茜里要靠自己的努力来实现。",
      "在哥哥的怀抱里，我觉得非常放心…",
      "哥哥，你愿意和茜里一起并肩作战吗？",
      "但今晚，茜里想和哥哥两个人一起度过♪",
      "下次再一起进行只有两个人的秘密特训吧？",
      "茜里练习把自己打包成礼物，结果被缠住了…"
    ],
    "click": [
      "那个是…",
      "就是那个！",
      "可是，那个…",
      "哎呀、怎么了吗？",
      "脸红的哥哥也很可爱呢。",
      "她生性害羞，对自己没什么自信…",
      "不管是要拍手还是跳舞都非常欢迎！",
      "快看，姐姐！那个是拉菲的弓箭～！",
      "那个啊，我和姐姐之中哥哥觉得哪一个…",
      "那个。这意思是，是要给店里做宣传用的吗？"
    ],
    "warn": [
      "肚子鼓鼓的…",
      "哥哥，茜里想吃甜食。",
      "这里的蛋糕果然好吃～♪",
      "就像一块满是鲜奶油的蛋糕♪",
      "哇啊啊，看起来超好吃的样子。",
      "你会就这样背著我去吃饭对吧？",
      "虽然我现在，肚子饿得受不了……",
      "别闲聊了! 给我专心搬运布丁!",
      "只是吃了一口而已，就超有饱足感。",
      "哥哥的温柔让茜里觉得肚子饱饱的…",
      "嗯……除了布丁之外还有什么提议吗？",
      "然后然后！？我们要去哪间店吃午餐！？"
    ]
  },
  "u100801": {
    "bill": [
      "太棒了！",
      "谁比较可爱？",
      "嘿，挺不错的嘛！",
      "很好，你太厉害了！",
      "呵呵，看来效果不错呢。",
      "啊啊，太可爱也很辛苦呢…",
      "你可是世界上最幸福的人啊♪",
      "可爱……太可爱了我真是……",
      "就是来自可爱的我的，呼・气♪",
      "真是的，你还真是个幸福的人呢…",
      "啊啊，今天早上的我也是可爱过头了！"
    ],
    "approval": [
      "真的吗？",
      "真是感谢你！",
      "你也会帮我对吧？",
      "竟然两个人一起睡觉…",
      "来，佑树也快来帮忙！",
      "那么，我们打扰了──！",
      "我没有其他能拜托的人了。",
      "啊啊，我怎么会这么可爱……",
      "……咦，骗人……为什么……",
      "吸血鬼的礼服竟然具有这般力量…",
      "拜托，不要吵架！不要为了我争执！",
      "所以说，这是来自宇宙最美的我的请求！"
    ],
    "failure": [
      "真没办法…",
      "啊，对不起喔。",
      "已、已经不行了…",
      "呵呵，真拿你没办法♪",
      "啊啊，真是的，没办法了。",
      "很遗憾……我已经全看穿了！",
      "呜呜，这意思是我只能放弃了吗…",
      "没办法，这下得去买个新茶杯了。",
      "我因为自己美过头，而感到很痛苦…",
      "是因为我太耀眼了，无法直视我对吧？",
      "真的就这样和你手牵手，无法松开了呢…"
    ],
    "idle": [
      "怎么样？",
      "呵呵，如何？",
      "告诉他我的美…",
      "今天的我怎么样？",
      "如何，很简单吧♪",
      "也是有这种情况呢。",
      "我和你一起来买东西…",
      "呐，我一直有个疑问。",
      "没错，大家一起变美吧！",
      "今天你可以独占我的美哦♪",
      "连我也想不到会是这种情况…",
      "原来和你一起走是这个意思啊。",
      "我希望你可以至少说明一下理由。",
      "现在的我有种和平常不一样的美吧！",
      "话说回来，这茶杯已经寿终正寝了吗？",
      "不管多么辛苦的训练，她都乐在其中。",
      "要不下次把我画的画拿过来装饰上去吧。",
      "对了，你知道太阳为何会如此耀眼灿烂吗？",
      "从今以后，我要继续作为美的传道者而努力。",
      "她呀，总是说著自己是英雄，非常有冲劲呢。"
    ],
    "click": [
      "你叫我？",
      "你怎么了？",
      "牠们是怎么了。",
      "真是的，什么事…",
      "又没有什么好害羞的。",
      "怎么了，你居然在这里。",
      "把那个人介绍给我认识吧！",
      "那个人这次会怎样夸奖我呢？",
      "比起那个，现在有更重要的事情。",
      "那个呀，你是想和我一起走的对吧？",
      "……嗯？怎么了佑树。为何盯著我看呢？",
      "但是我想那个声音，大概是传说的吸血鬼吧。"
    ],
    "warn": [
      "不过肚子饿了…",
      "一起来吃饭吧。",
      "因为肚子非常饿。",
      "这个蛋糕是你做的？",
      "我在吃饭时的妖娆风采♪",
      "我的肚子果然还是饿了。",
      "为了要变得更美，吃饭也同样重要♪",
      "这美丽的蛋糕 正适合送给可爱的我。",
      "一边喝著红茶，一边仔细地慢慢欣赏吧♪",
      "是个使用点心的美容法呀，颇为独特的呢。",
      "美丽是可以吃出来的，吃些对美容有益的食物吧！",
      "现在的我一碰到杯子就会弄坏，所以，你来喂我喝红茶吧。"
    ]
  },
  "u100901": {
    "bill": [
      "太好了！",
      "挺不错的…",
      "肯定会很开心！",
      "哇哇，好可爱！",
      "我真的非常高兴呢！",
      "看，完美的平衡吧！？",
      "冥风战记的新章节完成了！",
      "有吉格鲁特在，真的是太好了。",
      "不是，就没觉得像是可爱之类的…",
      "不、不是来批评我的，真是太好了…",
      "由于和你一起度过的时光太过开心…",
      "这次的《冥风战记》也写得相当不错哦。"
    ],
    "approval": [
      "感谢你！",
      "谢谢你。",
      "拜托你啰？",
      "真是太感谢了…",
      "尽管感激我吧！",
      "我突然觉得身体好痛！",
      "居然记得我的诞生之日…",
      "竟然露出如此诚挚的眼神！",
      "我怎么可能被这种东西收买！",
      "不知道我一个人能不能搞得定…",
      "这是什么装束，竟然擅自暴露我的真名…",
      "没想到会有那样的守护者阻挡在面前……"
    ],
    "failure": [
      "太遗憾了！",
      "抱、抱歉。",
      "这样啊……真遗憾……",
      "那、那样绝对不行～～！",
      "这、这也是没办法的事呀！",
      "近期内我可能都无法出远门了…",
      "任何人都无法抵抗我的魔眼的魔力！",
      "抱、抱歉！吉格鲁特，你等很久了吗！？",
      "你都说到这个份上了，真拿你没办法啊…",
      "这样的奇迹，即使是神也无法轻易地做到！",
      "只要和灵魂盟友在一起，疾风之冥姬就是无法阻挡的！"
    ],
    "idle": [
      "你也想戴？",
      "啊，对了！",
      "要、要一起喔？",
      "今天碰巧遇到…",
      "但一定要一起去海边喔！",
      "所以，今天你就陪着我吧。",
      "好了，现在就开始练习吧！",
      "海盗团一直在招募新船员…",
      "你也要快点找回前世的记忆！",
      "有人送了西瓜我们一起吃吧！",
      "吉格鲁特你也带了学校的泳衣吗！",
      "吉格鲁特在来生也会和我在一起…",
      "今天就让我为你送上黑暗的祝福吧。",
      "多亏了你我才能一直贯彻自己的信念…",
      "呵呵呵，我放心了──我与你的友情…",
      "吉格鲁特呦！你也对这个小孩说点什么！",
      "如果只有我碰到这种羞耻的情况还能忍受…",
      "总有一天，我要和吉格鲁特一起出海去冒险…"
    ],
    "click": [
      "什么事？",
      "怎么了？",
      "不，那个…",
      "那、那那个…",
      "什么事也没有喔！",
      "可以暂时休息下怎么了？",
      "我会害羞的，所以请不要看",
      "唉呀，那个位置就让给你好了！",
      "难道说把我叫来此处的这封信，是你！",
      "该说是让我不禁沉浸在其中呢，就是那个…"
    ],
    "warn": [
      "饿着肚子当不了海盗！",
      "还准备了如此豪华的蛋糕…",
      "而、而且我的血一定很难吃！",
      "我会好好吃的！我会细细品味的！",
      "最近都没有捉到通缉犯，没什么钱吃饭！",
      "早上一起床就要先喝一杯黑炎龙灼热烘焙豆汤！"
    ]
  },
  "u101101": {
    "bill": [
      "完成了！",
      "我好开心～！",
      "好厉害好厉害！",
      "不过，恭喜哥哥♪",
      "老婆婆，这边完成了！",
      "她穿的衣服超可爱的。",
      "想让他称赞我变可爱了！",
      "认真一看，真的好厉害啊。",
      "没错，就是哥哥最喜欢的妹妹！",
      "不要忘记的话，我会很开心的，哥哥♪",
      "无论是哪边，他都是我最喜欢的哥哥了！"
    ],
    "approval": [
      "谢谢你！",
      "真的可以吗？",
      "我怎么会这样…",
      "竟然在这时候睡著！",
      "竟然有这么多观众～！",
      "请你再多陪在、我身边…",
      "突然被哥哥摸头吓到了啦！",
      "竟然变成哥哥的样子来攻击…",
      "哥哥！？你干嘛突然这么说啊？",
      "所以我才想请哥哥帮我测量尺寸。",
      "嘿嘿，居然在这种地方碰面，真巧呢！",
      "不过哥哥真的帮我庆祝了，我非常高兴！"
    ],
    "failure": [
      "对不起！",
      "绝、绝对不行！",
      "对不起，我搞错了！",
      "呜呜，作战计划失败！",
      "是、是哪里不行……！？",
      "所以我才没办法意志消沉…",
      "我只能放弃，另寻他处了吗？",
      "常言道不行一善，焉得虎子…",
      "没办法，我就暂时放弃那种植物…",
      "总觉得给哥哥添麻烦了，对不起！",
      "对不起，我说了一些摸不著头绪的话。",
      "真搞不懂！牠突然变得很痛苦的样子……"
    ],
    "idle": [
      "如何啊？",
      "你不用担心！",
      "对了，就是席兹！",
      "一定要再一起过来！",
      "有任务在身没关系！",
      "话说不是禁止偷跑吗？",
      "跟哥哥一起度过的时间…",
      "话说哥哥的衣服非常破旧…",
      "今天屡次受哥哥诸多照顾了♪",
      "俗话说，感冒是百病之源呢！",
      "回头一看，今天真的过得很充实。",
      "大家却能像这样悠闲地聚在一起。",
      "如何如何，这可是我的得意之作喔！",
      "但哥哥都没因此受挫，持续地陪我呢。",
      "所以，我很高兴哥哥能够陪我一起来。",
      "光聚集在一起……这是……光之箭……？",
      "呜呜，我一直都是这么一个不中用的孩子。",
      "揉著惺忪的睡眼，一直陪人家读书到深夜～！"
    ],
    "click": [
      "那个呀…",
      "那个，那个？",
      "我等你很久了！",
      "咦？怎么回事……",
      "咦？什么来得正好……",
      "虽然不知道是怎么回事……",
      "请问哥哥是在找什么东西吗？",
      "不是的，那个，我也有在读书…",
      "喔！说人人到，敌人出来迎接了喔，姐姐！",
      "那是怎么回事，姐姐她又又又先偷跑了吗～！"
    ],
    "warn": [
      "好好吃～！",
      "蛋糕吃到饱？",
      "它又在吃蛋糕了！？",
      "啊，这个点心真好吃！",
      "但为什么哥哥会带著饭团啊？",
      "不是啦～，我已经吃很饱了。",
      "我没等哥哥来，就先吃完蛋糕…",
      "才不是那种好像很好吃的名字啦！",
      "说得也是！来把点心接连卖出去吧！",
      "把缝衣针弄掉了用可丽饼把蛋糕裹起来…"
    ]
  },
  "u101201": {
    "bill": [
      "开心吗？",
      "太好了――！",
      "最喜欢你了喔。",
      "佑树真的好厉害…",
      "偶尔这样也不错呢！",
      "让今天成为幸福的一天♪",
      "希望你能开开心心地收下♪",
      "她一定会高兴的♪ 闪闪亮☆",
      "从早上开始就感觉身体状况不错…",
      "工作也完成了，到小碧那里去吧～！",
      "是、是吗，那就太好了♪安全抵达啰♪",
      "咦～为什么～？小栞明明就超可爱的～？"
    ],
    "approval": [
      "谢谢呢…",
      "哎，哎呀…",
      "帮帮我啊ー！",
      "居然有那种事。",
      "超能力突然增强了…",
      "居然能收到你的祝福…",
      "啊哈哈，谢谢你叫醒我…",
      "哎呀，可是会犯困呢~那就…",
      "怎么会不可以呢！最近还好吗？",
      "明明没有超能力，却马上去帮忙…",
      "能不能把这个味道也应用在应援上呢？",
      "嗯嗯！……你也愿意帮忙到最后一刻吗？"
    ],
    "failure": [
      "不行不行！",
      "没办法了！",
      "已经、不行了…",
      "却无法破坏陨石！",
      "你看起来很难过呢！",
      "但是，今天不行不行！",
      "那是不行的吧，耶嘿嘿！",
      "对不起，问了奇怪的问题！",
      "这样子不想办法处理可不行呢！",
      "不管再怎么思考对策也来不及了…",
      "没有中～抽奖结果真是遗憾呢――。"
    ],
    "idle": [
      "怎么样？",
      "你也睡著了？",
      "我也会加油的！",
      "下次推荐给她吧。",
      "你要不要一起去？",
      "必须快点告诉大家…",
      "喂，你也一起午睡嘛。",
      "话说，你整理得真干净。",
      "话说回来，你脸很红喔？",
      "所以说，要不要一起去玩？",
      "呵～呵～呵～，但是没关系！",
      "偶尔要不要试着自己写故事呢？",
      "是我跟你还有小栞一起冒险的图！",
      "让姐姐为我担心，我觉得很难为情…",
      "对了，还有小栞借给我的食谱书啊！",
      "呃，刚才的魔法跟平常没有差……对吧？",
      "是因为为了替你加油，用力过度的缘故吗？",
      "……嗯，又回到镇上了。这次会变怎么样呢？",
      "其实，我之前做了跟你一起在空中飞翔的梦。"
    ],
    "click": [
      "怎么了？",
      "来得正好！",
      "啊啊～那个…",
      "姐姐和那个人…",
      "诶嘿嘿，好害羞啊…",
      "啊哈哈，吓我一跳呢。",
      "我觉得姐姐和那个人很像…",
      "哇～，总觉得突然变得好害羞～！",
      "我要再找到栞 看看到底怎么回事!",
      "就、就是说啊！不要被那个人的话骗了！"
    ],
    "warn": [
      "好好吃！",
      "睡得好饱～！",
      "哈，睡得真饱♪",
      "要不要去吃东西？",
      "一亢奋，肚子就叫了…",
      "看起来很好吃呢──。",
      "之前我睡很饱的时候？",
      "好吃! 这个好吃!超好吃!",
      "我只是喝饮料的时候呛到了。",
      "这些应该和看起来很好吃无关…",
      "但是，我睡得很饱，所以没问题的！",
      "唔嗯、唔嗯……年假睡饱饱，真是舒适～"
    ]
  },
  "u101301": {
    "bill": [
      "真不错…",
      "真是太棒了！",
      "……好厉害～……",
      "像这样的剧情不错吧！",
      "有没有什么不错的店呢…",
      "喔喔，那个已经大成功了喔！",
      "所以啊，我在这里很开心喔～！",
      "又强，又可爱，根本是最强的嘛！",
      "这种舞者风格的魔法少女也不错吧？",
      "和美少女共度快乐时光，其实还不赖吧？"
    ],
    "approval": [
      "谢谢你…",
      "怎么可能呢！",
      "靠著你的帮忙…",
      "耶嘿嘿，谢谢你。",
      "真的假的─────！",
      "等等，你竟然不知道吗！",
      "原来如此，竟然是这样～！",
      "哎呀～原来我不知不觉间睡著了吗…",
      "觉得这次真的受了你不少的帮忙～这样。",
      "没想到这么热血的事情会发生在我身上！"
    ],
    "failure": [
      "那可不行！",
      "真没办法！",
      "真拿你没办法…",
      "啊，不行、不行！",
      "啊啊女主角不行啊！",
      "哎呀～抱歉刚刚失态了。",
      "就没办法很好的表现出来…",
      "我已经放弃了放弃这件事了！",
      "哎呀，输了输了！输得惨兮兮！",
      "我啊～真的是无法容忍这种事情耶！",
      "呀啊──！毫无还手余地一下子就输了！",
      "君子不履险的话，是无法成为主角的吧！"
    ],
    "idle": [
      "怎么样？",
      "啊，对了。",
      "准备好了吗…",
      "我们休息一下吧？",
      "前往今天的战场！",
      "今天要玩个痛快哦！",
      "什么，平时也可以玩？",
      "所以我就来找你商量啰！",
      "工作，我可要挑战一下～！",
      "最近指的是，之前这几天吗？",
      "你今天一整天都要和我在一起！",
      "我先回去准备需要用到的东西！",
      "今天的七七香也是在绝佳状态喔！",
      "对了，美少女游戏模拟约会如何呀？",
      "有种和平常不一样的解放感～开玩笑啦！",
      "稍微表现得被惊艳到也没关系吧～真是的…",
      "我们两人在一起，才是一名完整的魔法少女！"
    ],
    "click": [
      "是那个呢",
      "怎么回事！",
      "那个下次再说！",
      "这种说法，那个…",
      "今天是怎么了呀――？",
      "啊、来了来了那个男人！",
      "喵哈啰――！你好啊――！",
      "如此幸运的展开是怎么回事！",
      "哈哈哈，其实还是有点害羞的啦。",
      "可是刚才那个是最后一个陷阱了……",
      "暮光之都！？为、为什么是那个名字！？",
      "但是但是，隔天发现那个女生转来班上──！"
    ],
    "warn": [
      "好吃吗？",
      "有好多点心！",
      "呜哇，好想吃甜食…",
      "只是单纯想吃蛋糕而已吧？",
      "那样肚子也比较饿，时间点正好。",
      "肯定会被她用斧头切蛋糕的～！？",
      "身体受寒的话会搞坏肚子，别想了！",
      "我想想，还是游个泳再去吃东西吧！",
      "午饭怎么办呢～啊，要不要和七七香去哪里吃饭？",
      "倒是话说料理再不吃就要凉了，我们赶紧开动吧！",
      "一到晚上就突然变冷了呢～吃太多的话，会有小肚子…",
      "在战斗最热烈的时候，能让对手突然想吃甜食不是吗？"
    ]
  },
  "u101401": {
    "bill": [
      "好厉害！",
      "这点子不错。",
      "有点可爱啦…",
      "不过你也很厉害。",
      "干得不错，助手嗯？",
      "我最喜欢魔法少女了…",
      "这边这本感觉也不错喔。",
      "呵呵，感觉越来越开心了…",
      "要是学长愿意教我，我会很高兴就是…",
      "时间宽裕读书就顺利。好，把书架读完♪"
    ],
    "approval": [
      "感谢你。",
      "喂，拜托…",
      "这两天谢谢你。",
      "谢谢你过来一趟。",
      "谢谢你当我的聊天对象。",
      "突然改变发型吓到你了？",
      "老实说，我自己也有点意外。",
      "还在想怎么可能，看来我没认错……！"
    ],
    "failure": [
      "可不行。",
      "还不可以放弃",
      "却又感到寂寞了。",
      "我还是会觉得寂寞。",
      "嗯，真的很抱歉。其实──",
      "身为侦探我是无法视而不见的。",
      "抱歉、抱歉，是我说明的不够好。",
      "不行这座岛上的船根本载不下所有岛民",
      "不然没办法说明天上掉下糖果的现象呢。"
    ],
    "idle": [
      "怎么样？",
      "怎、怎么样？",
      "详情是怎么样？",
      "像是这本书如何？",
      "忍不住就一直叹气。",
      "虽然最近没有就是了。",
      "情况又变得更复杂了呢。",
      "这样子会比较好拟定计划。",
      "平常一直都是这个样子的吗？",
      "看来是在做平时的送货打工呢。",
      "稍、稍微努力一点挑选看看好了…",
      "……这件事还是别告诉她比较好呢。",
      "要如作战计划，把那家伙给抓起来唷！",
      "让我们一起将这谜团给查个水落石出吧。",
      "你可是我的助手，所以要和我一起思考。",
      "她本来是打算等回来之后跟大家一起玩的。",
      "今天也依然，在毫无进展的情况下宣告结束。",
      "但偶尔接下这样的工作，也是侦探的职责呢。"
    ],
    "click": [
      "那个啊？",
      "你怎么了！",
      "咦，那个……？",
      "你好像有点失望呢…",
      "会发生什么事都不奇怪…",
      "那个小道具，很有趣对吧。",
      "不，那个摊贩正好就是线索喔。",
      "要我推理一下这到底是怎么回事吗？",
      "像是感到害羞，或是怕让他失望之类的…",
      "你还记得之前变身成魔物般姿态的那个人吗？"
    ],
    "warn": [
      "很好吃呢。",
      "这便当，有装东西欸。",
      "也就是说体重完全一样。",
      "你的便当，都是谁帮你做的啊？",
      "不对，我并不是在介意体重喔！",
      "很遗憾，我们并不是来吃饭的。",
      "看上去就是一个很普通的便当啊…",
      "现场的各位，请不要再吃料理了！",
      "这个便当盒，不是还挺有重量的吗？",
      "就来对这个便当开始进行彻底的调查吧。"
    ]
  },
  "u101501": {
    "bill": [
      "真开心。",
      "非常高兴喔。",
      "森林好像很高兴…",
      "太棒了，除了暖桌外…",
      "能成为保母真是太好了。",
      "我想他们一定会很高兴的♪",
      "似乎冷静下来了。太好了……",
      "呵呵呵，花儿们一定也会高兴的。",
      "如果能够作为顾问支持他就太好了！",
      "呵呵呵……我，真的是个幸福的人呢。",
      "哎呀，小碧真是的……不过，太好了〜♪"
    ],
    "approval": [
      "打扰了。",
      "哎呀，是这样吗～？",
      "哎呀哎呀，真是急性子呢。",
      "这全都要感谢你陪在我身边。",
      "再说，反而是我该说声谢谢呢。",
      "哎呀～！弹跳的球过去外野了～！",
      "哇……！非常感谢你特地跑这一趟。",
      "哎呀哎呀，那么，差不多该回去了……"
    ],
    "failure": [
      "对不起。",
      "真的很对不起。",
      "不行呢，我真是的…",
      "虽然对大家很抱歉。",
      "不过，抱歉了，小魔物。",
      "糟糕！两个人撞在一起了！",
      "种在精灵之森无法开花吗…",
      "抱歉，我不是笑你写得很奇怪。",
      "但是像这样偷跑出来可不行哦…",
      "的确，这个音量无法吸引客人注意呢。",
      "对不起，我可以再过去看看她的状况吗…",
      "虽然很寂寞，但送别也是我们的工作呢。"
    ],
    "idle": [
      "怎么样？",
      "好担心她呀…",
      "大家，要加油哦！",
      "你有没有什么好建议？",
      "不过，我有点担心呢。",
      "今天你也表现得很棒哦♪",
      "大家努力打造出来的花圃。",
      "好乖好乖，今天也努力了呢♪",
      "难不成你也做了一样的梦吗？",
      "那么我们快去会场做事前准备吧。",
      "我们一起让这座花圃变得更热闹吧…",
      "如此这般，今天请佑树来到这里了喔～",
      "我也真是的，还在这种情况下想什么呀…",
      "不过，我不用这样叮咛，你也没问题的吧。",
      "老实说，有你跟著一起来，我也就放心多了。"
    ],
    "click": [
      "你好啊。",
      "没有人在吗？",
      "我到底是怎么了？",
      "大家都被你吓到了♪",
      "唔～嗯，没什么事喔。",
      "那个浮在海面上的东西…",
      "你说比平时还要觉得害羞？",
      "那个，我已经没事了，你可以放开我啰？",
      "哎呀哎呀，好像有什么事情呢～……哎呀？",
      "校长，打扰了～请问能占用您一些时间吗～？"
    ],
    "warn": [
      "好吃的…",
      "变得好吃吧…",
      "这个很好吃呢♪",
      "啊，吃饭前要洗掉哦？",
      "对了，你吃过早餐了吗？",
      "我们就在这里吃便当吧。",
      "现在是大家吃便当的时间。",
      "无论做什么都该先填饱肚子。",
      "感觉会是酸酸甜甜的青春呢♪",
      "要准备便当、准备替换的衣服…",
      "呵呵呵，吃了很多所以瞌睡虫上身了？",
      "饭后点心还有切成兔子造型的苹果喔～♪"
    ]
  },
  "u101601": {
    "bill": [
      "成功了!",
      "真是太棒了！",
      "当模特好开心！",
      "大海真是太棒了！",
      "好多可爱的泳衣呢～！",
      "现在的人家，超厉害吧！",
      "为大家准备超可爱的活动！",
      "根本没有余裕去想快不快乐。",
      "加上蝴蝶结，肯定会非常可爱吧♪",
      "和秀才一起去参加，应该会很开心♪",
      "成功了！？太棒了！第一次成功了～！",
      "人家还是第一次体验到这么开心的约会！"
    ],
    "approval": [
      "怎么会？",
      "谢谢秀才！",
      "真的假的……？",
      "人家才要感谢你们！",
      "骗人！？真的假的！？",
      "人家想问一件事，可以吗？",
      "秀才，帮了忙真的很谢谢你！",
      "天啊天啊！我们是危险人物！？",
      "哎呀──！是个超可爱的小恶魔呢！",
      "真的假的？怎么突然变了一个人似的！？"
    ],
    "failure": [
      "糟糟糕！",
      "真的很抱歉…",
      "对不起，秀才。",
      "那不是很糟糕！",
      "真是香到不行～！",
      "欸嘿嘿，抱歉抱歉☆",
      "糟糕，作业还没做完…",
      "──唔，人家不会放弃的！",
      "对不起喔？人家没能帮上什么忙。",
      "哈啊……哈啊……不行了，真的不行了～"
    ],
    "idle": [
      "怎么样？",
      "我也要加油！",
      "泳装准备好了！",
      "今天感觉超级好♪",
      "对了，你听人家说喔！",
      "人家也不想让粉丝担心！",
      "大家～上啊上啊～加油～☆",
      "而且在这边努力念书的话…",
      "该不会是下次考试的读书会…",
      "穿上这个，去月光学院怎么样？",
      "话说秀才的法杖好阳春好好笑～♪",
      "今天人家完全不知道秀才在哪里…",
      "虽然总是在逞强，但其实很温柔～！",
      "那就陪人家一起找有卖服装的店家吧！",
      "完全看不懂～对了，请秀才看一下吧！",
      "还有整体形象，稍微改变一点没关系吧？",
      "作为模特更加努力以及考试得20分以上！",
      "为了举办这次的活动，有很多人一起准备喔？",
      "下次人家做给你吃吧，人家会好好露一手的！"
    ],
    "click": [
      "怎么了！",
      "怎么了吗？",
      "铃奈：你好～！",
      "嗯？怎么了吗？",
      "超级害羞的耶～～！",
      "怎么了，整个人僵住。",
      "总觉得超级害羞的啦──！",
      "那个、不、没有、没什么事！",
      "那、那个～你还要继续摸吗？",
      "哇！？吓我一跳～突、突然怎么了呢？",
      "啊哈哈，看来就剩那个家伙还难以亲近呢♪"
    ],
    "warn": [
      "一起吃饭吧！",
      "这真的太好吃了♪",
      "天啊天啊，超级好吃！",
      "蛋糕看上去超美味的！",
      "因为牠只顾著吃甜点啊。",
      "南瓜料理，还有南瓜点心！",
      "吃完午饭睡个午觉恢复精神♪",
      "不过，肚子还一点都不饿呢！",
      "分发给大家的点心是从这里面选吗？",
      "人家有做便当带来，就吃那个好吗？",
      "我用南瓜做了点心～秀才，你也尝尝！",
      "总之就决定去家庭餐厅点饮料自助吧啰！"
    ]
  },
  "u101701": {
    "bill": [
      "很开心吗？",
      "嗯嗯，不错♪",
      "更厉害的东西……？",
      "也是我最喜欢的故乡。",
      "唔哇，那样真不错耶～♪",
      "啊哈～他们都好可爱喔～♪",
      "是因为待在这里很快乐吗～？",
      "喔～高的地方景色真是不错呢～！",
      "我想跟牠说，能回家真是太好了！",
      "你看，这些孩子们也很开心呢～♪～♪",
      "你说我做的风狮爷，像作者一样可爱？"
    ],
    "approval": [
      "哎呀呀？",
      "啊哈～谢谢♪",
      "哎呀、哎呀呀！",
      "哎呀，靠近一点…",
      "谢谢你告诉我这件事～！",
      "谢谢你～我会加油的～！",
      "那么可以请你听听看吗～？",
      "糟了～没想到竟然会这样～！",
      "哎呀，你们为什么很没精神呢～？",
      "佑树佑树～可以拜托你一件事吗～？",
      "竟然挡下了～！？用鹿角接得漂亮～！",
      "剩下的魔物突然集结……组成了阵形！？"
    ],
    "failure": [
      "抱歉呀～！",
      "对不起对不起！",
      "有点失败了呢～",
      "总觉得有点对不起呢？",
      "一直吵你真是对不起。",
      "因为没有带泳衣来所以不行？",
      "姜不行啦！而且它的味道很香啊！",
      "这样啊～虽然遗憾，这也没有办法了～",
      "真抱歉，我把佑树睡觉的地方占走了～♪",
      "这样不行～我这个样子会让大家操心的～",
      "毕竟就算失败了，佑树也不会笑我呢～♪"
    ],
    "idle": [
      "没关系！",
      "你也一样啊？",
      "味道怎么样～？",
      "努力工作哦～？",
      "来，你也一起跳吧！",
      "一起制作南瓜灯吧！",
      "下次再一起跳舞吧～♪",
      "多亏有佑树陪我练习呢～♪",
      "今天就来尽情地跳舞吧～♪",
      "啊哈～被看到也没关系哟～？",
      "先让他在温暖被窝里休息吧？",
      "我说我说，等等能陪我一下吗？",
      "大家一起唱歌跳舞，非常热闹呢～…",
      "嗯！只要一起跳舞，就是朋友啦～！",
      "有佑树陪著的话，我会觉得很放心～♪",
      "话说回来，这下实在有点寡不敌众呢～？",
      "今天不是喔～夏天去火山实在太热了嘛～♪",
      "好～今天也要拿出干劲，出发去巡逻啰～！",
      "和佑树在一起时，时间一眨眼就过去了呢～♪"
    ],
    "click": [
      "那个呢…",
      "怎么了吗～？",
      "你在害羞吗～？",
      "嗨～呵！怎么了吗～？",
      "这样想我有点害羞耶～！",
      "那个，之前很谢谢你喔～？",
      "看你一脸好奇的样子，怎么了吗？",
      "那、那个是什么！？太巨大了吧！？",
      "如果对象是你，随时都超欢迎的喔～！",
      "来，我们再贴近一点，别害羞、别害羞♪",
      "如果是和你一起的话，我随时都非常欢迎哦！"
    ],
    "warn": [
      "好吃吗？",
      "肯定会很好吃♪",
      "已经很好吃了吗？",
      "有人想要点心吗～！",
      "睡一觉后肚子饿了吗？",
      "南瓜开口笑做得超好吃的～♪",
      "好好吃饭，好好跳舞好好休息。",
      "所以我准备了很多冲绳的点心喔♪",
      "呼，在活动身体后，就来吃点甜的…",
      "对了，就去吃饭，把肚子撑饱吧～！",
      "稍微休息一下，之后继续制作点心吧♪",
      "那么，佑树？你要吃饭？还是要我呢～？"
    ]
  },
  "u101801": {
    "bill": [
      "好厉害…",
      "很厉害对吧～",
      "太好了～记得吗？",
      "我真心觉得太好了♪",
      "今天，我真得很开心。",
      "呵呵，很高兴你能这么说。",
      "为什么～？在学校明明成功了……",
      "其实我最喜欢草莓鲜奶油蛋糕了。",
      "大家……都平安无事，真是太好了。",
      "非常开心、让人心跳加速的特别指导唷。"
    ],
    "approval": [
      "谢谢呢！",
      "哎呀，佑树。",
      "那就麻烦你吧。",
      "怎么会这样……！？",
      "真不知该拜托谁才好…",
      "咦、咦！？怎么会！？",
      "居然是在巡逻，真了不起♪",
      "可以帮我看看水里的状况吗？",
      "这么理所当然的事我竟然忘了…",
      "哎呀，大家暑假时要一起出门吗？",
      "噗哈……脚能动了！谢谢你，佑树！",
      "拜托了，不擦掉的话会流到衣服里面去。"
    ],
    "failure": [
      "不行呢…",
      "那可不行。",
      "调整也不行！",
      "啊，抱、抱歉！",
      "那太令人难过了。",
      "不行不行，那怎么行！",
      "不行，我的力气不够…",
      "抱歉，还跟你说这些话！",
      "……抱歉唷，让你们久等了。",
      "因为我没办法拒绝学生的拜托。",
      "但就算是魔物，我也无法放著不管。",
      "就像现在的我们一样──不、不行不行！"
    ],
    "idle": [
      "你也是？",
      "一起去吧！",
      "你们也辛苦了。",
      "要好好休息才行。",
      "我想谈谈未来志愿…",
      "实验结果会是如何呢？",
      "没事的话我就放心了。",
      "你放心，是想给你奖励。",
      "这、这样没关系吗……？",
      "你最近成绩是不是下滑了？",
      "分送礼物的工作还没做完呢。",
      "也常和朋友一起玩角色扮演。",
      "……不用努力也没关系喔……？",
      "虽然有点晚提，我现在跟你说明唷。",
      "OK。既然如此，就再来练习游泳吧♪",
      "呵呵，要加油的话，我们也不能缺席呢！",
      "第一次见面时，你明明连读写都不太会呢…",
      "既然你一直念念不忘那本书，我就先没收了！"
    ],
    "click": [
      "那个―…",
      "脸红通通的…",
      "没、没什么事！",
      "你们两位，早安～！",
      "我想她大概是害羞吧？",
      "没、没事，什么事都没有！",
      "怎么有好多男性过来找我搭话。",
      "内、内裤！？佑树，发生什么事了！？",
      "那个，我们正在找一位男性和一位女性。",
      "比起那个，最后来体验天文学家的工作吧♪",
      "哎呀，怎么了？刚刚上的课有不懂的地方吗？"
    ],
    "warn": [
      "饭有好好吃吗？",
      "嗯～睡得好饱啊～",
      "这里有茶和点心。",
      "你看起来好吃惊呢。",
      "呵呵，甜甜的真好吃～！",
      "那里有一间很好吃的蛋糕店！",
      "你为我准备了 这么漂亮的蛋糕…",
      "如果能吃到两个蛋糕就太幸福了！",
      "因为这正所谓放学后的买点心对吧？",
      "感觉章鱼烧都要从肚子里跑出来了…",
      "让心脏砰砰跳地、让人心跳加速的美味！",
      "很憧憬放学路上买点心吃，和男生约会。"
    ]
  },
  "u102001": {
    "bill": [
      "可爱吗？",
      "太好了太好了♪",
      "好开心呢，哥哥！",
      "欸嘿嘿，真开心呢♪",
      "今天真的好开心喔～♪",
      "哇啊，真可爱～抱～抱♪",
      "暑假的每一天都好开心啊♪",
      "哇～美美最喜欢这个味道了♪",
      "好厉害……！出现了一条光之路。",
      "今天玩得超～级开心的，对不对，哥哥♪"
    ],
    "approval": [
      "可以吗？",
      "咦，可以吗？",
      "怎么会这样……",
      "拜托哥哥抬尾巴了！",
      "诶嘿嘿，吓了一跳吧？",
      "哥哥救命啊～呜哇～！",
      "哥哥，谢谢你让美美过来♪",
      "能不能用在什么陷阱里呢？",
      "要让我骑吗？欸嘿嘿，谢谢～",
      "那么，就让美美来帮忙哥哥唷～♪"
    ],
    "failure": [
      "不能放弃啊",
      "那样不行啦～！",
      "对不起、美美说谎了…",
      "所以好像稍微有些寂寞？",
      "啊唔……！呜哇～好痛喔～",
      "呜呜呜呜……好、好痛喔……",
      "……哥哥。对不起，让你担心了。",
      "美美今天有事呢！不快点走不行了！",
      "不要紧，就算只有美美也不会寂寞喔。",
      "这样的话，就算看不到烟火也不会难过！"
    ],
    "idle": [
      "怎么样？",
      "好像不用担心！",
      "美美会加油的～！",
      "下次要去哪边玩呢？",
      "告诉美美告诉美美～！",
      "……大家一起加油吧。",
      "大家一起欢笑，噜嗒嗒♪",
      "好想跟哥哥一起看烟火喔。",
      "美美总是受到哥哥的帮助嘛。",
      "那哥哥就跟美美一起写作业吧♪",
      "哥哥，你也想对别人恶作剧吗？",
      "啊呜……大家明明这么努力了……",
      "是不是因为和哥哥一起吃的关系呢～？",
      "好～！那小缪也一起去吧。要出门喔～♪",
      "哥哥夸奖我了~喂喂哥哥，我们一起玩吧♪",
      "哇啊♪那美美我们今天就一起聊很多天吧！",
      "嗯♪我们大家一起来帮大哥哥捉魔物啊──！"
    ],
    "click": [
      "那个呀…",
      "哥哥，什么事？",
      "哥哥你怎么了？",
      "能感受到那个人的可疑视线？",
      "哇哇？吓一跳……怎么了吗？",
      "那个呢，明天，美美在学校有跳箱测验…",
      "那个……为什么是野生生物就不能帮助牠呢？"
    ],
    "warn": [
      "好美味♪",
      "还是吃蛋糕？",
      "那先来吃午餐吧♪",
      "哥哥也肚子饿了吗？",
      "诶嘿嘿，有好多点心呢！",
      "我想长大，所以要多吃饭♪",
      "小缪，早安～♪来～吃饭啰～",
      "好吃的～点心～好高兴喔～♪",
      "和小小格里芬一起 去外面吃蛋糕吧。",
      "欸嘿嘿～大家一起去要点心好开心呢～♪"
    ]
  },
  "u102101": {
    "bill": [
      "太好了…",
      "画得不错。",
      "画得还不错。",
      "真、真是太好了…",
      "我应该是很幸福的。",
      "到底是帅气还是可爱…",
      "不过，这样真的好开心♪",
      "但是哥哥夸奖我，我好开心…",
      "总觉得，已经可以演得很不错了…",
      "总感觉心不在焉的，虽然我觉得很开心…",
      "无论是魔物还是魔法，两边都太厉害了…"
    ],
    "approval": [
      "谢谢你…",
      "谢谢你，哥哥。",
      "请你等我一下。",
      "不要突然碰我啦！",
      "是谁帮我盖的……？",
      "大家，谢谢你们……♪",
      "虽然不知道能不能选上…",
      "哥哥，谢谢你今天带我来…",
      "外面，竟然长出了一棵大树…",
      "哥、哥哥可以帮忙试试味道吗…",
      "所以为了表示感谢，才送礼物给我吗…"
    ],
    "failure": [
      "对不起！",
      "对、对不起…",
      "对对、对不起…",
      "如果我失败了呢…",
      "所以，我不会放弃！",
      "对不起，哥哥也道歉吧…",
      "我好寂寞，好想见到你们…",
      "对不起，哥哥，我吵醒你了吗…",
      "这样就没办法帮哥哥消除疲劳了…",
      "对不起，遇见哥哥很开心，太兴奋了…",
      "因为这房子很旧了，这也是没办法的事。"
    ],
    "idle": [
      "没关系…",
      "陪我嘛，哥哥…",
      "大家一起加油吧♪",
      "嗯，我要更加努力♪",
      "想、想和你一起庆祝…",
      "你问我公主抱怎么样？",
      "刚才的发声练习怎么样？",
      "不能再一直这样下去了呢…",
      "因为，我总是受大家的照顾…",
      "所以也请哥哥和我们一起上台…",
      "不、不过，最近好像开始习惯了…",
      "为、为为、为什么要一直对我的脚…",
      "各位嘉宾，最后一起来跳起司之舞吧！",
      "我们做了那么多的练习，不会有问题的。",
      "是啊……♪假如能再一起同台表演就好了。",
      "啊……没事，没什么。我会努力帮助哥哥的。",
      "如果可以的话，请再陪我进行特训吧，哥哥…"
    ],
    "click": [
      "欢…欢迎",
      "呜呜，那个…",
      "这样又会吓到我啦…",
      "我脸红不是因为发烧…",
      "突然碰人家吓我一跳，别这样…",
      "那个那个，这个时候该怎么办呢…",
      "嗯那个，这边是在卖食物的对吧……？",
      "那、那个……我们，正在这里体验就读……"
    ],
    "warn": [
      "感觉很好吃。",
      "请吃午餐吧♪",
      "嗯～好好吃喔！",
      "茶也请趁热喝…",
      "做点心，很好玩唷…",
      "有好多美味的食物呢♪",
      "好吃到脸颊都要掉下来了～！",
      "……！哇啊……这汤好好喝呀……♪",
      "之前我烤的饼干还有剩，请哥哥吃…",
      "我来烤些饼干的话大家会愿意吃吗…",
      "我烤来当点心吃的饼干应该还剩一点。",
      "啊呜，我要开动了……啊，好好吃……♪"
    ]
  },
  "u102201": {
    "bill": [
      "好可爱…",
      "太厉害了…",
      "幸福的回忆…",
      "这个玩偶好可爱喔…",
      "你看你看，很厉害吧！",
      "哇～好可爱的小女孩…",
      "你们的婚姻不顺利吗……？",
      "太好了，那家伙要辅助我啊。",
      "这次鼓起勇气参加真是太好了。",
      "要是看到不错的商品立刻买下来！",
      "觉得很开心，或是觉得你很值得依靠…",
      "能看到有人因此感到开心，感觉也不差。"
    ],
    "approval": [
      "不会吧。",
      "真、真的吗？",
      "真的是真的吗！",
      "这个委托是骗人的！",
      "你、你突然做什么呀！",
      "我不是想对他说谢谢吗…",
      "你突然跟我搭话，让我吓了…",
      "我怎么可能说得出口啊～～～！",
      "天啊，店员满脸笑容地盯著我看！",
      "就算两个人也不知道能不能打倒牠…",
      "怎、怎么办，竟然不听使唤地说起来了！"
    ],
    "failure": [
      "不行吗！",
      "再失败了！",
      "真是拿他没办法。",
      "不，我可不行哦！",
      "下次我绝不会输了！",
      "你说抱歉让我害怕了？",
      "我像个女生一样不行吗！",
      "真是没办法……那就出发吧！",
      "没办法，只好穿这样参加了。",
      "咦？是这样吗！？对不起，我睡著了……",
      "对、对不起……！真对不起，佑树……！"
    ],
    "idle": [
      "我一直…",
      "你也辛苦了。",
      "不要熬夜早点睡吧",
      "佑树，你也一样！",
      "拉菲都这么努力了！",
      "话说，这也太多了吧？",
      "要是你有兴趣，一起去…",
      "总、总之今天我先回去了！",
      "既然决定休息了……欸、咻。",
      "还是要再陪我一起特训才好…",
      "总之，得先做好心理准备才行。",
      "最近听说有一间新开的游戏设施。",
      "或许可以约他一起玩合作模式──…",
      "可以不要这样一直盯著别人的脸看吗？",
      "我、我说我准备以天使的身份到街上去…",
      "你这个人，总是会若无其事地说出这种话耶。",
      "唔，我今天本来打算买完就回家的……你呢？",
      "既然都这么决定了，那就约他一起去买东西…"
    ],
    "click": [
      "怎么了！",
      "那、那个……",
      "怎、怎么回事？",
      "发生什么事了！？",
      "不，所以说，那个…",
      "因为那个花会熏眼睛…",
      "什、什么呀，那个眼神！",
      "好，这次就用那个来比赛喔！",
      "你说想和我一起玩的那个游戏。",
      "那、那个像这样说话也不不、不错呢！",
      "刚刚那个，是吓唬玩家用的强制事件吗？",
      "那、那个……幸、幸会。我叫做……依里……"
    ],
    "warn": [
      "一起吃饭？",
      "点、点心？",
      "你想吃甜甜圈吗？",
      "你问我要喝茶还是果汁…",
      "主、主角当然是蛋糕喔！",
      "幽灵吃太多也会变胖啊……",
      "仔细想想，两个人一起吃饭…",
      "话～说回来，你的肚子饿了吗？",
      "能吃得饱饱的也是一种幸福呢。",
      "有热巧克力、巧克力蛋糕，以及…",
      "时间也不早了，我们找个地方吃晚餐吧！"
    ]
  },
  "u102301": {
    "bill": [
      "好可爱！",
      "感觉好幸福♪",
      "画得很不错吧？",
      "欸嘿嘿，可爱吧？",
      "噗吉也很高兴呢！",
      "大家都变回原样了 太好了",
      "今天也画得很开心呢，噗吉！",
      "咦～因为距离近一点比较开心嘛…",
      "太好了，因为我不太会顾虑到别人…",
      "有哥哥和我在一起，真是太好了～嘿嘿♪",
      "最近那些点心卖得很好，我也最喜欢了。"
    ],
    "approval": [
      "真的吗？",
      "咦，真的吗？",
      "谢谢你，哥哥。",
      "今天我也来帮忙！",
      "你骗人……很痛吧。",
      "但是为什么这么突然…",
      "嗯！我的份也麻烦你啰♪",
      "还有很多事情，都非常感谢你。",
      "噗吉要是破掉了，还会帮我缝好♪"
    ],
    "failure": [
      "对不起…",
      "我不能觉得寂寞…",
      "感觉真对不起，哥哥…",
      "可是我，完全无法接受。",
      "一直任性要求你很对不起…",
      "对不起，这该不会是我的错吧？",
      "不甘心的话就自己过来打呀——！",
      "对不起这么晚来打扰，你还醒著吗？",
      "……啊……抱歉。我说得太自以为是了。",
      "伤脑筋，靠我的力气没办法挣脱哥哥啊。"
    ],
    "idle": [
      "怎么样？",
      "练习过呢—",
      "陪我一起来！",
      "噗吉也会工作吗？",
      "我真的打起精神了。",
      "偶尔会让我觉得害怕。",
      "所以就算去玩也没关系。",
      "我们一起去散步吧，哥哥♪",
      "听说也可以和魔物们聊天呢。",
      "要我不要勉强，慢慢来就行了。",
      "欸欸，哥哥，和我们一起去旅行吧♪",
      "虽然天气变暖后，雪人就会融化了…",
      "我有了会陪我聊天玩耍的朋友和家人。",
      "接下来有一个地方，希望你能陪我去。",
      "真想和哥哥一起看更多、更多的风景啊！",
      "要是还有遇到什么麻烦，可以随时跟你商量…"
    ],
    "click": [
      "那个是…",
      "而来找我的？",
      "怎么了，哥哥？",
      "哥哥快去玄关迎接她们！",
      "那么，我叫你佑树哥哥喔。",
      "不行、那个是真的噗吉啦！",
      "好！喂～！那边那个矮冬瓜～！",
      "嗯。那个时候，我也觉得哥哥很帅气。",
      "哥哥，突然跑走了呢？怎、怎么回事呢？",
      "我只要傍晚之后稍微到那个家露个脸就行了…"
    ],
    "warn": [
      "好吃吗？",
      "好好吃的哦",
      "这个很好吃哦♪",
      "我想吃甜甜的蛋糕…",
      "已经是中午吃饭时间了！",
      "巨大的火鸡和香甜的蛋糕…",
      "还有其他很～多种类的蛋糕…",
      "等吃完点心之后会来帮我的忙！",
      "也不会带超过300卢币的点心！",
      "作为回礼，明天我做早餐给你吃喔。",
      "因为噗吉是小熊，所以才不吃蛋糕对吧？"
    ]
  },
  "u102501": {
    "bill": [
      "成功了！",
      "那样就太好了。",
      "我觉得很高兴。",
      "天气真是不错呢…",
      "这让我觉得很开心。",
      "太好了，没有打破盘子…",
      "孩子们一定也会很开心的。",
      "不过太好了，佑树平安无事。",
      "和你一起的话，就感觉更开心了♪",
      "虽然被你夸赞穿泳装好看我很开心…",
      "好厉害啊，男性的体力果然很好呢…",
      "哪里哪里～那么，都已经准备完成了吗？"
    ],
    "approval": [
      "能不能…",
      "谢谢你的安慰。",
      "今天非常谢谢你。",
      "你帮我捡起来了呀。",
      "哼～你意外地不服输呢？",
      "诶嘿嘿，谢谢有没有受伤？",
      "竟然老早就察觉到可疑人物了…",
      "哇哇，呀啊啊……！？救命啊～！",
      "拜托请不要在客人的面前这么说啦～",
      "在这种地方居然会有孩子们的秘密基地。",
      "居然到了年末也一直重复犯同样的错误…"
    ],
    "failure": [
      "真遗憾…",
      "对、对不起。",
      "呜～脚底好痛。",
      "不，不是说不行啦。",
      "对、对不起────！",
      "不小心又搞砸了啦～嗯…",
      "对、对不起让你久等了～！",
      "我这个人，终究还是搞砸了…",
      "呜呜， 我不哭，我不会哭的！",
      "呜呜……一瞬间就失去信心了……",
      "对不起～结果还让佑树一起帮忙收拾…",
      "对、对不起！我的手好像放错地方了……"
    ],
    "idle": [
      "请放心！",
      "请好好休息吧。",
      "佑树！ 别担心！",
      "签上的运势怎么样！",
      "感觉一直坐立难安的。",
      "咦，我平常就是这种感觉？",
      "那需要准备现场人数的盘子…",
      "它们一直被搁置在这个广场…",
      "今后铃莓也会努力服侍主人的♪",
      "你们应该累了吧，请好好休息喔。",
      "如果你不回去的话，她会担心的喔。",
      "话、话说回来，你为什么会来这里？",
      "昨天晚上，确实发生了一起大爆炸呢。",
      "终于进到城镇里了呢～这下总算放心了。",
      "如、如果是关于我的冒失，那请不用担心！",
      "因为我总是冒冒失失的，老是给您添麻烦…",
      "请放心，这次我会慎重点，不会再犯冒失了。"
    ],
    "click": [
      "怎么了？",
      "那个，佑树？",
      "呃……恶灵怎么了？",
      "呵呵，请问你这是害羞了吗？",
      "那、那那那个，我还在工作呢！",
      "所以，请问是要给哪一位的礼物呢？",
      "欢迎回来，主人！开、开玩笑的～欸嘿嘿♪"
    ],
    "warn": [
      "好好吃…",
      "肚子痛吗？",
      "你肚子饿了吗…",
      "啊呜啊呜，好好吃♪",
      "你要不要喝点甜酒？",
      "嘿呀，变得更好吃吧☆",
      "你、你的肚子也饿了呀…",
      "从刚刚你的肚子就一直在叫。",
      "啊，这么说来，我有拿甜酒来喔。",
      "难得蛋糕这么好吃， 会变咸的呢！",
      "如果你肚子饿，不介意的话请吃吧～♪",
      "真是抱歉呀，还得让你们在移动中吃饭。"
    ]
  },
  "u102601": {
    "bill": [
      "太棒了！",
      "太棒了吧。",
      "唔哇，好厉害。",
      "我的确看得很开心。",
      "总觉得好开心啊，欸嘿嘿♪",
      "你愿意的话我是会很高兴啦…",
      "成功了～～！…………呃，欸？",
      "嗯，果然被你夸奖就会很开心呢。",
      "这、这样啊。那真是……太好了？",
      "小栞～帮牠取个名字啦，可爱的名字♪",
      "不过，既然身影被我看见，就是我赢了。"
    ],
    "approval": [
      "真的吗？",
      "谢谢你哦。",
      "哎呀，算了。",
      "怎么这么突然…",
      "很机灵嘛谢谢有新委托吗？",
      "总觉得，枪好像突然变轻了？",
      "哎呀，这个话题就先放一边吧。",
      "那为什么，突然变得这么轻松呢？",
      "你不也好像发著光，突然睡著了吗？",
      "你说居然要在买游戏的队伍里玩游戏吗？"
    ],
    "failure": [
      "好难过。",
      "不行不行！",
      "你问我觉得寂寞吗？",
      "果然是不烤不行的啊。",
      "我大概也没办法回答得很专业。",
      "不行啊～又在屋外就这样睡著了。",
      "事到如今要退货是不行的，对吧？",
      "要不是你在旁边，我早就放弃了啦！",
      "对不起哦佑树，睡昏头不小心咬了你。",
      "现在放弃的话，佑树你的努力也会白费。"
    ],
    "idle": [
      "怎么样？",
      "不，没关系…",
      "你也这么觉得吗？",
      "一直到打倒你为止！",
      "不如你也住进牧场吧？",
      "你在做送信的工作对吧。",
      "我们的工作就到此为止了。",
      "不，我们稍微休息一下吧。",
      "要是一直玩这种游戏的话…",
      "话说，现在不是闲聊的时候！",
      "我会加油的，安静地看著就好。",
      "走吧～但是，要陪我到最后哦？",
      "太过匆忙没有给你准备什么东西…",
      "话说回来，你不认为我是在偷懒呢。",
      "我还很担心你们是不是已经回去了。",
      "话说回来这里到底是塔的哪个位置啊…",
      "我看看，工作内容是要救出遇难者对吧。",
      "游戏♪游戏～♪今天要来玩个通宵啰～！",
      "要逃跑的话，真希望她可以带我一起走……",
      "也就是说，我跟这个家伙一起去庆典玩了吧？"
    ],
    "click": [
      "什么事？",
      "叫我森近…",
      "那个，该怎么说。",
      "我的名字不是铃吗？",
      "你，找我有什么事情？",
      "呃、那个，别在意这个啦！",
      "……刚才那个，果然是……",
      "你那个表情，你完全不相信对吧？",
      "这、这不是传闻中的那个粪GAME吗？",
      "啰嗦～别讲这种话啦。这不是让人更害羞吗。"
    ],
    "warn": [
      "一起吃点心吧？",
      "饮料和食物都准备充足！",
      "总觉得，睡饱了好舒畅…",
      "劳动后的豆沙面包真好吃呢。",
      "我饿了，你有没有什么吃的？",
      "这个蛋糕莫非是 你亲手做的？",
      "啊啊，红豆面包的香味飘出来了♪",
      "比起那个，一起试吃红豆面包吧。",
      "好暖和据说吃完立刻睡觉会变成牛？",
      "咦咦～真麻烦～大家，喝水就行了吧？",
      "毕竞蛋糕店不营业只能用年菜糊弄过去",
      "喂，回去时，找间店买红豆面包来吃吧。"
    ]
  },
  "u102701": {
    "bill": [
      "太棒了…",
      "或许也不错。",
      "我，最喜欢您了…",
      "您说您觉得很开心吗…",
      "呼，总算是顺利捉住了。",
      "嘻嘻。看来相当地顺利呢。",
      "总算是顺利让刨冰店打烊了。",
      "您那开心的笑容实在是太棒了！",
      "身为您的伴侣，我觉得非常开心。",
      "让我疯狂的是您，让我满足的也是您。",
      "要能完成作业，并跟您一起享受暑假……"
    ],
    "approval": [
      "谢谢您。",
      "竟然这么贴心…",
      "怎么会这个样子！",
      "居然让我等在这…",
      "怎么突然就把我背起来…",
      "竟然那样突然抓起我的手…",
      "那只魔物竟然对您这么粗暴…",
      "啊啊，您居然如此替我耗费心神…",
      "居、居然对混浴毫不动摇，好胆量…",
      "接近我命运之人的女人竟然如此之多…",
      "您能否跟我一起，去把猫太郎还给她呢？"
    ],
    "failure": [
      "不行啊。",
      "非常抱歉…",
      "非、非常抱歉！",
      "那还真是遗憾。",
      "您说自己无法动弹…",
      "难道是我感到寂寞吗？",
      "实验失败是常有的事呢。",
      "很遗憾，有毒草混进去了唷。",
      "啊，对不起，我突然停了下来。",
      "我无法否定这些人实在是很碍事…",
      "彻底到让人根本无法靠近这片森林…",
      "如果没办法爬上去，那就接近它就行了。"
    ],
    "idle": [
      "我今天…",
      "心跳如何呢？",
      "没错，答对了。",
      "请您跟我一起去…",
      "是在担心我的安全…",
      "但您很担心我会晒伤…",
      "您要一直入迷地看著喔…",
      "直到目前为止全部都答对了。",
      "难道这是您为今天特地准备的？",
      "这是我们第一次一起完成一件事…",
      "我跟您果然是注定要在一起的……",
      "你们就彻底做好心理准备吧，嘻嘻。",
      "好，辛苦了。今天差不多就这样吧。",
      "话说回来，您现在的身体状况如何呢？",
      "否则，我就把你们拿去跟冰块一起刨了…",
      "今天就先调整一下，重新规划连假的计划──"
    ],
    "click": [
      "把那个…",
      "您来了啊。",
      "我、我怎么了…",
      "又发生什么事了…",
      "您为我拿下来了啊…",
      "刚、刚刚的表情是怎么回事…",
      "那个能力可以引导出我的力量！",
      "那、那么，就容我冒昧请您帮忙了…",
      "我叫惠理子，是担任本次讲座的讲师。",
      "这条路的前方一定——嘻嘻，那个背影…",
      "那、那个，您靠得这么近，究竟是要做什么…"
    ],
    "warn": [
      "好好吃。",
      "嗯～好吃…",
      "那我来切蛋糕哦。",
      "就可以吃这道料理。",
      "连我自己都觉得好吃。",
      "在吃到料理之前就醒了…",
      "您觉得这道山菜锅好吃吗？",
      "在蛋糕上面滴上一滴这个药…",
      "甜中带著微苦，非常好吃吗？",
      "我也为午餐准备了亲手做的便当。",
      "最后，两人在回家路上买了可丽饼来吃。",
      "可是，有什么能回报这么美味的料理……"
    ]
  },
  "u102901": {
    "bill": [
      "太棒了！",
      "哇，好厉害！",
      "我是很开心啦…",
      "刚才成功了对吧？",
      "好、好厉害喔这把剑…",
      "有很多可爱的女孩子呢…",
      "大家到最后都感觉很开心！",
      "大家都被困在幸福的回忆里…",
      "呼──恭喜我们第一天非常成功！",
      "玩得太开心，不小心忘记时间了～！",
      "话说回来，舞台目前好像没事，太好了。",
      "能够让很多人获得幸福，让人看见梦想！"
    ],
    "approval": [
      "真的吗…",
      "我也来帮忙…",
      "你愿意帮我吗？",
      "他能不能早点来啊？",
      "涌起一股感激的心情。",
      "即使你突然那么说我也…",
      "对喔，不脱下铠甲怎么会知道…",
      "不、不要突然说这种话啦，真是的！",
      "危险的切菜手法，会让人不禁想帮忙…",
      "到药效结束为止，请你先摀住耳朵一下…"
    ],
    "failure": [
      "来不及…",
      "那样不行啦！",
      "我不会失败的！",
      "或、或许无法否定吧。",
      "嗯～可是这也没办法啊？",
      "佑树，抱歉让你等这么久。",
      "也不用因为这样觉得寂寞唷！",
      "抱歉，工作稍微拖了一点时间。",
      "……啊！！对、对不起，得救了……",
      "呜呜呜……关于这点我真的非常抱歉……"
    ],
    "idle": [
      "怎么样？",
      "怎、怎么样？",
      "还在练习中啊！",
      "准备好，要跑啰！",
      "这也是工、工作嘛？",
      "那份工作的也顺便办！",
      "接下来要去工作了吗？",
      "好了，你也动作快一点！",
      "我得更加更加地努力才行。",
      "……没错！因为，今天是……",
      "那么，你也更加了解我了吧？",
      "我说啊，佑树你也一起来选吧！",
      "忙到最近几乎都没什么私人时间。",
      "好的，琪爱儿，我们一起加油吧！",
      "再怎么说这计划也太思虑不周了吧……",
      "两个人一起做的话，时间就能缩短一半呢。",
      "但你看我穿泳装，反应却和平时没什么两样？",
      "话说回来，我们第一次见面也是这种情况呢。"
    ],
    "click": [
      "怎么了？",
      "非常地害羞！",
      "怎、怎么了吗！",
      "那、那个，对了！",
      "这是怎么回事──？",
      "你说的告白是指那个吧？",
      "怎、怎么了？有突发状况？",
      "比起那个，在讨论味道如何之前…",
      "请问，这个孩子……她怎么了吗？",
      "到底怎么回事! 她平时都吃得很少的",
      "那么，我们可以从那个人身上问出什么吗？",
      "总觉得自己无论什么事都会不经意地说出口♪"
    ],
    "warn": [
      "减肥啊…",
      "蛋糕，蛋糕～♪",
      "你肚子饿了吧？",
      "当然是做布丁啊？",
      "嗯，是拍摄用的蛋糕。",
      "啊，那边在卖蛋糕呢！",
      "不用了啦，我喝饮料就好。",
      "果然不能太相信减肥的书呢。",
      "呜呜，甜甜咸咸的香味好诱人…",
      "他、他的手紧紧抱住了我的肚子！",
      "那么就让我来试试各种减肥的方法吧！",
      "蛋糕怎么还不快来呢～哇，这是什么光…"
    ]
  },
  "u103001": {
    "bill": [
      "成功了！",
      "太棒了～！",
      "完美的跳跃！",
      "今天真是恭喜了！",
      "和我在一起，你开心吗？",
      "这毫无疑问是完美的忍法！",
      "哦，你刚才是说好可爱吗？",
      "好厉害好厉害，好厉害是也！",
      "感觉可以开发出很不错的忍法！",
      "一定会把大奥点缀得很美好是也！",
      "明天也一定是幸福的一天哦，将军！",
      "你愿意给我机会，我就已经很开心了哦。"
    ],
    "approval": [
      "拜托啦…",
      "打扰了～！",
      "怎么会这样──！",
      "呢！真是感激至极！",
      "没想到会在这种地方…",
      "居然会犯如此基本的错误…",
      "没想到会在日本看到他是也。",
      "呵呵呵，当然，我也会一起帮忙！",
      "没想到将军竟然会这么厉害的忍法！",
      "那是真的吗……？感觉很可疑是也……",
      "忠诚的家臣竟然做出这么不知羞耻的事…"
    ],
    "failure": [
      "糟糕了！",
      "不行是也…",
      "糟糕了是也！",
      "抱、抱歉，将军…",
      "将军，真的非常抱歉。",
      "而我无法原谅你的作为是也！",
      "突然把将军叫出来，真是抱歉。",
      "虽然还没办法走，但能够站著了！",
      "没办法顺利浮起来，总是沉下去…",
      "如果无法呼吸，就不是水遁之术了。",
      "呣呣，将军被洗脑了，无法解除是也！",
      "面对初次挑战的事物，失败是常有的事！"
    ],
    "idle": [
      "怎么样？",
      "这种的如何！",
      "妮侬也要修行！",
      "莫非是忍法修行！",
      "但是很适合当作修行！",
      "怎么样呢，我选的风铃？",
      "就和大家、还有将军一起…",
      "今天就和我一起看电影吧！",
      "也可邀其他朋友一起来是也！",
      "天下太平正是指这种情况呢。",
      "妮诺会一直和将军在一起是也！",
      "话说回来，真是被将军吓了一跳。",
      "他的工作表现相当出色，真可惜。",
      "东国的天气看起来也会有枪林弹雨…",
      "今天将军光临这间店，算你们倒楣…",
      "登登登！如何！将军！我带你走捷径！",
      "我为今天的无礼，致上最诚挚的歉意。",
      "因为泰山修行而变冷的身体暖和了起来…",
      "今天在梦里，跟将军一起玩了好多东西呢！",
      "行走时不让魔物发现，也能当作是忍者修行！"
    ],
    "click": [
      "早上好！",
      "我回来了。",
      "怎、怎么了？",
      "我叫做妮诺是也！",
      "虽然我觉得很害羞…",
      "那个是紧急粮食吧……",
      "妮诺：将军，还有那个方法！",
      "比起那个，今天的行程是什么？",
      "可以再用那个竹筒进行水遁之术…",
      "大家都看到那个逃跑的男子的背影了吧？",
      "Yes！东国的镜子是和镜，很受欢迎的！",
      "棉花糖怎么了是也？刚才街上有棉花糖摊呢！"
    ],
    "warn": [
      "唔，好好吃…",
      "肚子饿不饿？",
      "将军也去吃饭吧！",
      "饿肚子就无法打仗！",
      "南瓜、灯笼、点心摊！",
      "大家一起吃甜甜的蛋糕吧！",
      "为了天下统一要先填饱肚子！",
      "大姐头喜欢吃哪种东国料理呢？",
      "……当然也有又甜又美味的点心♪",
      "不过与其切腹，不如先切蛋糕吧♪",
      "我吃！妮诺：哦～！还满好吃的～！",
      "这个味噌田乐豆腐实在是太好吃了是也！"
    ]
  },
  "u103101": {
    "bill": [
      "太好了…",
      "我很开心。",
      "就是这么幸福。",
      "这本怪谈集真是不错呢…",
      "嘻嘻，上头的图案真可爱…",
      "老板娘她，看起来非常开心呢。",
      "如果父亲也能有这么可爱就好了。",
      "我很开心，可以现在就打开看看吗？",
      "最后一天和我在一起，过得开心吗？",
      "能够像这样安全的逃离，真是太好了。",
      "在这里能够见到各种女孩子感到很幸福？"
    ],
    "approval": [
      "没想到…",
      "可、可以吗！",
      "那请你坐在这里。",
      "谢谢你平时的照顾。",
      "请你们两位到我背后来…",
      "这个人帮忙我一起找你喔。",
      "谢谢你愿意拉著我的手离开…",
      "竟然有这么多的幽灵一起来帮忙…",
      "是又有灵异相关的工作想请你帮忙。",
      "谢谢。其实我也饿了。那我开动了……"
    ],
    "failure": [
      "真抱歉。",
      "会来不及…",
      "抱歉，佑树。",
      "咦，很抱歉迟到了？",
      "这是我没办法做到的事。",
      "一个人回忆往事很寂寞呢。",
      "留恋，是无法用复仇斩断的。",
      "现在让你卷入这个麻烦真是抱歉…",
      "……既然大家这么说那就没办法了。",
      "这种程度的攻击，是无法打倒我们的！",
      "不行。要是这么随便处理，会出问题的。"
    ],
    "idle": [
      "如何呢？",
      "──辛苦了。",
      "还请务必保重──",
      "总算及时完成准备了呢。",
      "这就是修行的成果──咦…",
      "这样一来，总算可以放心了。",
      "今天也有很多幽灵跟著你喔。",
      "人家一直都好想见你唷～☆咦？",
      "保持这个姿势，让身体靠在一起…",
      "啊，对了，普通人是看不见他们的。",
      "我已经不要紧了，一直被这样抱著…",
      "这次的修行是我们两个人要一起达成。",
      "而且出现的魔物数量也比平时多上不少。",
      "我们也想好好地跟大家一起跳舞，这样啊…",
      "如果方便的话，要不要一起来趟修行之旅呢？"
    ],
    "click": [
      "现在吗？",
      "那么，那个…",
      "什么事、都没有…",
      "那、那个……佑树？",
      "呵呵，你好像很高兴呢。",
      "所以，他们才会找我过来。",
      "是的，我又做了那个奇妙的梦。",
      "啊，佑树，你好。我正在等你呢。",
      "原来如此……所以才会找我们来是吗。",
      "这应该是因为那个恶灵会附身到他身上。",
      "不管是什么事情，都有好的一面和坏的一面…"
    ],
    "warn": [
      "哇，好多点心…",
      "布丁了，该怎么办呢？",
      "其实，我有做了便当喔。",
      "今天不给糖果，给你蛋糕哦",
      "为了不吃坏肚子，请注意食物的搭配。",
      "耶～耶～！……咦，怎么全都是布丁～！",
      "对不起，看来现在不是请吃饭作为答谢的时候。"
    ]
  },
  "u103201": {
    "bill": [
      "好可爱…",
      "真是太棒了！",
      "成功了───！",
      "现在的我完美无缺！",
      "真是太棒了！喔～呵呵！",
      "朋友，真是个幸福的人！",
      "伤势不严重，真是太好了。",
      "很有品味，是个不错的房间。",
      "而且，所有人都看起来很开心。",
      "制度再怎么完美，使之运作的是人…",
      "但是，我不想只是满足于出点资金而已。",
      "能让大家打从心底感到快乐的完美派对！"
    ],
    "approval": [
      "谢谢你…",
      "你愿意帮忙呀！",
      "你愿意接受请求吗？",
      "你说是在帮忙找人…",
      "就请你带领我前往山顶吧！",
      "你怎么会跟老婆婆一起行动？",
      "我怎么会做出这么不检点的行为…",
      "谢谢你今天让我见识到了这个新世界。",
      "怎、怎么会！？这样下去会直接坠落的！"
    ],
    "failure": [
      "没办法了…",
      "我又搞砸了。",
      "啊，这可不行。",
      "真、真拿你没办法。",
      "若是那样，就没办法了。",
      "不行，再这样下去，我…",
      "糟糕，得快说下一句台词！",
      "你说你还有课，所以没办法？",
      "凭企业努力也无法解决的不当倾销。",
      "我虽然无法将对你的心意全都告诉你…",
      "如果这样还是不行的话就要使用武力啰！",
      "今天就放弃前往大树，就从这里回去吧…"
    ],
    "idle": [
      "请放心！",
      "无、无论如何…",
      "马上著手准备吧！",
      "不过，我赞成来聊天！",
      "我现在状态非常好哦。",
      "两、两个人一起去逛吗！",
      "什么，饭菜是大家一起煮的…",
      "但是，我今天就先暂停邀请吧。",
      "想再次和你一起欣赏这个景色…",
      "比起这个，先说第一份工作的事！",
      "不管怎么样，都笔直地往前走吧！",
      "一个会想要跟他一起走下去的对象。",
      "只有一瞬间的话我可以靠自己撑住。",
      "话说回来，街头时尚指的到底是什么？",
      "我也太集中于工作，都忘记要喘口气了。",
      "我也不是什么都没想，就这样一直走啊！",
      "……但最近，还有其他理由让我不想输给她。",
      "应该说休息一下或睡个午觉也完全没问题喔！"
    ],
    "click": [
      "怎么了？",
      "那、那个是…",
      "那个是……玩偶吗？",
      "诶，您问我有什么事？",
      "这是那个、不是这样的！",
      "那么，请问找我有什么事呢？",
      "一直盯着我的话，我会害羞的…",
      "……那个，老板，我也要转一次！",
      "那个温柔的他，虽然会跟在我身旁…",
      "而这个故事，就是关于那个起司的美味趣事。"
    ],
    "warn": [
      "明明如此美味…",
      "这个盒子里的蛋糕也…",
      "能零成本做出这种美味…",
      "这就是优花梨在喝的麦酒吗？",
      "这些是连我也不曾吃过的料理。",
      "那么，我们一起去吃饭吧。佑树。",
      "话说回来，这蛋糕做得真漂亮呢。",
      "所、所以，才做出了这个磅蛋糕…",
      "这是我特意准备的料理，趁热吃吧？",
      "走过路过 不要错过尝尝好吃的鲷鱼烧",
      "哇，这里就是传闻中的怀旧点心店对吧！"
    ]
  },
  "u103301": {
    "bill": [
      "好开心啊！",
      "太、太好了。",
      "有备无患就是开心！",
      "这样啊，你很开心啊。",
      "太好了，真是太好了啦…",
      "那样大家也会很开心吧。",
      "什么是欢笑、什么是幸福。",
      "有请老哥陪我来真是太好了。",
      "小哥你也和伊丽莎白一样可爱呀♪",
      "果然能看到别人的笑容真幸福啊。",
      "不过有你愿意陪我，我很开心的啦♪",
      "但、但是兜售也都满顺利的，今天就先…"
    ],
    "approval": [
      "哎呀呀…",
      "老哥，谢啦。",
      "多谢老哥的帮忙。",
      "可以请你帮忙吗？",
      "拜托千万别那么做啦！",
      "这里的栅栏居然坏啦。",
      "我也让老哥来帮忙这件事呢。",
      "哎呀～应变能力果然很重要啊。",
      "讨厌啦，该谢谢人的应该是铃铃啦。",
      "唔唔，你对我这么好，我好感激的啦！",
      "真可惜啊，居然没看到那么厉害的东西…"
    ],
    "failure": [
      "糟糕了！",
      "还挺寂寞的呢。",
      "哎呀～抱歉抱歉！",
      "糟糕，我在做什么！",
      "哎，卖完了也没办法。",
      "事实上我也曾经想放弃。",
      "不行～佑树也还在工作吧。",
      "可别笑到无法呼吸后再后悔喔！",
      "嗯～睡傻了没办法好好装傻。喔？",
      "这简直就是坊间都无法想像的房间！",
      "但是一直都找不到，已经有些放弃了。",
      "预赛输了之后，我就一直在想这件事啦。"
    ],
    "idle": [
      "我很担心。",
      "嘿嘿，威力如何！",
      "你还准备了礼物吗！",
      "你觉得这个肚围如何？",
      "不说了，要赶紧工作啦。",
      "为什么一直靠过来的啦？",
      "非常棒哦！对了要看看我的",
      "但是佑树也不是总是都在吧？",
      "真的已经没事了，不用担心啦。",
      "我有东西想跟礼物一起送过去。",
      "别担心。我一定会保护你们的！",
      "今天就先买给大家的伴手礼就好吧。",
      "对了老哥，可以顺便去那间店看看吗？",
      "铃铃虽然很常偷懒，但她总是很关心我。",
      "明明我比较年长，却总是受到老哥提点的啦。",
      "但你应该也很累了才对，今晚就好好休息吧。"
    ],
    "click": [
      "怎么了！",
      "怎、怎么了？",
      "今天有什么事吗？",
      "就只顾著害怕那个国王。",
      "咦？怎么啦，发生什么事了？",
      "怎么了，表情看起来那么担心。",
      "我当时只觉得，那个国王好可怕。",
      "都不事先讲一声，我都吓到吃手手啦。",
      "我、我得好好地记住刚刚那个感觉才行…",
      "哦、那个，那是指婆婆已经过世了的意思吗？"
    ],
    "warn": [
      "到时间吃饭了！",
      "不知道有没有好好吃饭？",
      "对了，我请你吃蛋糕吧！",
      "之前不是说要请你吃饭吗？",
      "已经准备好蛋糕和料理了。",
      "然后，地瓜点心就要选这个的啦！",
      "你别只顾著吃肉，也要好好吃菜啦。",
      "是不是听到饭团就以为是在叫自己啊♪",
      "没错！我打算待会儿给大家捏饭团呢！",
      "肚子也有点饿了，不如买些什么来吃吧。",
      "你们看，这些可爱的孩子们就会饿肚子。"
    ]
  },
  "u103401": {
    "bill": [
      "好厉害啊！",
      "非常的、幸福。",
      "完成了，完成了。",
      "不可以开心到跳起来！",
      "太好了，好像很热闹呢。",
      "打、打倒了？成功了──！",
      "呵呵，你能喜欢就太好了。",
      "呵呵，大家看起来都很开心。",
      "如果能再来一杯热酒就太棒了！",
      "嗯嗯，很不错啊。其他呢？还有吗？",
      "有种像是幸福从喉咙传遍全身的感觉…",
      "希望这样幸福的时间能够一直持续下去…"
    ],
    "approval": [
      "不会吧！",
      "谢、谢谢…",
      "都有你帮忙了。",
      "呵呵，谢谢你。",
      "一脸惊讶的样子…",
      "只是突然觉得有点热…",
      "你特地帮我送到这边来吗？",
      "没想到是自己利用过的那个…",
      "不喝酒怎么可能受得了啊啊啊！",
      "意外地，也许不全是胡说八道喔？",
      "太感谢了～我想想，是在那座山那边。",
      "这都是你们露营伙伴的功劳，谢谢你们。"
    ],
    "failure": [
      "搞砸了！",
      "真的很对不起！",
      "总之就是不行！",
      "呜――，不行不行。",
      "抱歉，我现在正在忙。",
      "对、对不起，都是我的错…",
      "对、对不起，当我没说吧！",
      "就算想和你出去也没办法……",
      "这么突然的邀约，真对不起他啊…",
      "呜呜，但是在家做是不行的啊――！",
      "毕竟我好歹也熬过了那段痛苦的日子嘛。"
    ],
    "idle": [
      "怎么样？",
      "和我一起…",
      "该不会连你也…",
      "你也注意到了吧？",
      "可是，最近总觉得…",
      "为了合格要加油啰！",
      "总之今天先来我家吧。",
      "再来还有麻烦的工作──",
      "我今天已经不想动了～～！",
      "来吧，你也一起喝个痛快！",
      "但是要保持平常心啊，优花梨！",
      "稍微装模作样一下应该没关系吧…",
      "没事的～啦！我平常都是这样的――",
      "怎么见过你，你是最近才来这里的？",
      "下次再来探望，我会和大家一起来的。",
      "我们都是被工作折腾，才会流落到这里啊。",
      "等讲座开始后，我们也要请各位一起穿上唷。",
      "反正她那天要跟男友约会，也不会和我见面…"
    ],
    "click": [
      "那个啊…",
      "那、那个啊！",
      "难道是害羞了？",
      "到底发生了什么事…",
      "我也好久不见到你了。",
      "呵呵，你刚刚脸红了呢♪",
      "要是到家了，要把我叫醒喔…",
      "那个，也顺便为之前的事向你道歉。",
      "我不是在说那个啊，真是的！咕噜、咕噜……"
    ],
    "warn": [
      "好吃吗？",
      "吃、吃饭吧！",
      "呼～我吃饱了！",
      "大家也都肚子饿了吧？",
      "我、我才不是想喝麦酒…",
      "毕竟，我今天也不打算喝酒。",
      "这就是做出美味料理的诀窍。",
      "话说，不只饮料，还有点心吗！",
      "适合在营地喝酒的时候当下酒菜！",
      "你只是在比喻料理有这么好吃对吧？",
      "极致美味的摊贩料理和麦酒在等著我！",
      "喝点酒也是当然的嘛～这可是祭典喔～！"
    ]
  },
  "u103701": {
    "bill": [
      "太棒了！",
      "果然好可爱…",
      "就让人有点开心呢♪",
      "只能以厉害来形容了。",
      "顺利引导大家去避难了…",
      "太好了，我一直都好想见你。",
      "哎呀，能有个好前辈真是太好了！",
      "RPG跟棒球游戏感觉也很有趣啊！",
      "那对新婚夫妻也平安无事真是太好了。",
      "以第一场修练而言算是做得不错，对吧？"
    ],
    "approval": [
      "谢谢你…",
      "嗯，谢谢你。",
      "真是令人吃惊啊…",
      "刚才真是谢谢你了。",
      "这样的话那就拜托你啰♪",
      "这真是意外之喜呢，佑树。",
      "居然会跟男生抱在一起睡著…",
      "虽然很感激，但怎么这么突然？",
      "既然都来了，你也可以来帮忙喔？",
      "哎呀真是的，我都变得怪怪的了啦。",
      "我竟然都没想到，还怀疑你，真抱歉。",
      "没想到居然有Shiny★智的同人志…"
    ],
    "failure": [
      "抱歉了♪",
      "抱歉抱歉。",
      "真不甘心呢。",
      "头脑无法思考──",
      "不行，我得故作镇定。",
      "你的眼神怎么那么难过。",
      "不小心拖得太久，真抱歉。",
      "无法阻挡她后续的疯狂行径。",
      "也就没办法购买保养用的道具。",
      "是因为要和我分开所以很寂寞吗？",
      "抱歉，可以让我好好确认你的长相吗？",
      "真拿你没办法～那么我就护送你回家吧♪"
    ],
    "idle": [
      "一直──",
      "我会努力的！",
      "然后要准备午餐！",
      "你能陪我练一会吗？",
      "加油! 还有一点点!",
      "不对，我一直都在找你。",
      "虽然不知道未来会怎么样…",
      "还顾虑著我，不想让我担心。",
      "所以我实在不知道该如何是好。",
      "能够跟佑树一起聊天啊，我啊…",
      "不过话说回来，这真的很吃力呢…",
      "如果是那样的话，我也能一起去吗？",
      "所以今天能跟你见面真的是很开心！",
      "明天开始，我会一个人进行武者修行。",
      "那么，今后你也要和我一～直在一起哦…",
      "今天让我等的部分，可要好好地补偿我唷。",
      "那家事就交给我，你去补眠一下没关系唷。",
      "所以我也必须更努力，快点成为独当一面的…"
    ],
    "click": [
      "怎么了？",
      "啊，来得正好！",
      "怎么了吗，佑树？",
      "具、具体而言，那个…",
      "不！那个！那是、呃……！",
      "这股力量，就是那个意思吧。",
      "而且，还是来自那个人的邀约。",
      "脸红的话肯定是因为这个原因吧。",
      "所以现在看到他会觉得很害羞就是了。",
      "佑树，我记得你好像还满会玩游戏的嘛。",
      "所以很担心，想说你是不是发生了什么事呢。"
    ],
    "warn": [
      "唔~好好吃♪",
      "嗯，很好吃唷。",
      "哇，看起来很好吃！",
      "确实看起来很好吃。",
      "我准备了南瓜蛋糕哦！",
      "那我来为你烤个蛋糕吧？",
      "吃些甜点，下午继续努力吧！",
      "那可以先点个饮料跟吃的吗？",
      "这种甜点，我还是第一次吃到…",
      "两个人依偎在这里喝南瓜汤吧…",
      "计划让你啊～地喂我吃蛋糕 要你喂哦",
      "可丽饼？要一边执行任务一边吃吗……？"
    ]
  },
  "u103801": {
    "bill": [
      "好可爱…",
      "好、好厉害！",
      "那时候好开心…",
      "呵呵，我好高兴。",
      "我就觉得很幸福了。",
      "和小喵特玩真开心啊~",
      "太好了，大家都没事……",
      "希望你能开开心心地收下♪",
      "我很高兴你也喜欢这本小说…",
      "我可能会开心过头，而发起烧来。",
      "毕竟是本厉害的书，会忍不住想看吧。",
      "能顺利出院真是太好了。都是托你的福。"
    ],
    "approval": [
      "谢谢您。",
      "我来帮忙搬。",
      "请你陪在我身边哦…",
      "拜托你，我什么都肯做。",
      "你已经帮我提买来的书了。",
      "居然把重要的人打飞到这种地方…",
      "很担心身体若突然不舒服该怎么办…",
      "好的，……谢谢你们的加油打气……！",
      "没问题的，你意外地强韧，肯定办得到。"
    ],
    "failure": [
      "对不起……",
      "呵呵，抱歉。",
      "但是无法完全控制…",
      "其实，我并不想放弃。",
      "对不起，我的身体不太好。",
      "很抱歉，给你添麻烦了吧。",
      "啊，对不起。我把你吵醒了吗？",
      "我好像也无法夺走你生命的温度。",
      "我要坦然面对自己早已放弃的梦想。"
    ],
    "idle": [
      "准备了哦。",
      "我准备好了。",
      "所以今天不要紧。",
      "必须准备书的回礼。",
      "这是铃之前告诉我的。",
      "要不要跟我一起休息？",
      "你也想一起看这本书吗？",
      "所以我偶尔也想报答大家。",
      "我没事的今天一定要…要赶到",
      "诶嘿嘿，今天我起得很早哦♪",
      "往这边，慢慢来，一步一步走。",
      "可我毕竟是姐姐，当然会担心啊…",
      "所以我也不会认输，会努力下去的。",
      "那么，马上来确认今天的预定行程吧。",
      "想待在他们身边，我想跟大家在一起。",
      "我不能总是依赖别人自己的事情要自己…",
      "为了让我睡得安稳，她会一直轻抚我的背…",
      "总感觉我总是从你那里获得什么，真是惭愧。"
    ],
    "click": [
      "怎么了？",
      "那个，那个？",
      "姐姐和那个人…",
      "那个，这个给你。",
      "我那个时候试图拉弓…",
      "喵特？那里有什么在吗？",
      "那个是做成姊姊模样的风筝！",
      "那、那个，魔法很危险所以……",
      "早安，游骑兵·栞精神饱满地出勤了。",
      "你如果有看到我的话，请你要叫我一声喔。",
      "但是真的没什么事的话，就会开始想睡觉呢。"
    ],
    "warn": [
      "好吃吗？",
      "有好好喝水。",
      "确实很好吃呢。",
      "请让我请你吃晚餐吧。",
      "这个蛋糕看着很好吃呢。",
      "我看看啊，早餐前吃这个药…",
      "哇啊……这茶好好喝喔……！",
      "你的章鱼烧，好像也很好吃呢。",
      "替你擦眼眶、喂你吃饭、给你抱抱…",
      "虽然我应该多吃点，好好补充营养呢。",
      "啊──……呵呵，感觉有点心跳加速呢。"
    ]
  },
  "u104001": {
    "bill": [
      "好可爱…",
      "很、很可爱…",
      "真的是太好了…",
      "是个很幸福的梦。",
      "夜深了，天气不错呢！",
      "难得事情进展得很顺利！",
      "话说回来，我真的很高兴。",
      "是吗，好朋友号也觉得很开心呀！",
      "是你的话让我太开心，我才会一时失言…",
      "虽然我本身觉得那样也是过得蛮开心的。"
    ],
    "approval": [
      "谢谢你…",
      "谢、谢谢……",
      "请、请救救我…",
      "请你什么都不要说…",
      "……是的！非常感谢你！",
      "欸嘿嘿，我是真的很感谢你…",
      "没没没没想到居然毫发无伤！？",
      "像我这种边缘人居然要上街交朋友…",
      "啊，是这样呀～！意外地不怎么怕热呢。"
    ],
    "failure": [
      "搞砸了…",
      "我彻底输了…",
      "虽然有点遗憾。",
      "果然，完全不行…",
      "抱歉呢，难得的机会…",
      "对不起，原来是佑树啊…",
      "不对，错过肯定不会再有了。",
      "我又一个人莽莽撞撞，搞砸了…",
      "对不起，我没说过开心的祝福语…",
      "抱歉，我又说了这么厚脸皮的话了…",
      "我以前曾经想要自己玩，但却失败了…",
      "我听完觉得有道理，所以也放弃玩偶了。"
    ],
    "idle": [
      "怎么样？",
      "如、如何啊？",
      "所、所以今天…",
      "我也想一起战斗。",
      "大家请多加保重～！",
      "但是，这点大可放心！",
      "我不讨厌默默推进工作。",
      "请让我做完修理的工作吧！",
      "今、今天我的交友运很好！",
      "今天我也会在BB团加油的！",
      "为了适应打工，要先练习笑容！",
      "不过，我还是会绷紧神经工作！",
      "是最近这几年来做得最好的一次…",
      "而且，我们现在正在玩具工厂工作。",
      "这就是我一直很向往的现充之力吧！",
      "工工工作人员跟我说，要我展现一下！",
      "我的工作是检查零件是否有受损或缺陷。",
      "啊，不过，工作内容我已经记得差不多了。",
      "咦？咦？休息！？战斗到一半还有这种的！？"
    ],
    "click": [
      "好久不见",
      "那、那个……",
      "的后裔，那个…",
      "发、发生什么事了？",
      "欢欢欢…欢迎 来我家",
      "咦咦，怎么了那么突然？",
      "你、你、你、你好、你好…",
      "那个，佑树，请把耳朵靠过来。",
      "吃平常的那个呀？怎么young？",
      "我是～你们～未来的～朋友～我叫碧～！",
      "啊啊，真想在这份打工结束前实现那个梦想…"
    ],
    "warn": [
      "好好吃…",
      "多么漂亮的蛋糕！",
      "我的肚子好像饿了。",
      "练习二，吃午餐练习…",
      "因为大家说好要去吃饭…",
      "和大家一起吃饭太不要脸了。",
      "这、这么美味的面包呀……！？",
      "啊，那个炸鸡块看起来很好吃呢。",
      "挑战和打工伙伴一起吃午餐也失败…",
      "接下来每天都能像这样快乐地吃午餐…",
      "虽、虽然被份量吓了一跳，但非常好吃！"
    ]
  },
  "u104201": {
    "bill": [
      "完成了！",
      "我很幸福。",
      "呵呵，好可爱。",
      "你真的很厉害呢。",
      "虽然高兴的抱怨啦。",
      "两人看起来都好开心…",
      "能顺利找到真是太好了。",
      "呵呵，我有努力真是太好了…",
      "她受到称赞看起来很开心呢。",
      "希望能透过我的歌让听众开心。",
      "虽说是假想的约会，但我过得很开心呢。"
    ],
    "approval": [
      "真的吗？",
      "呵呵，谢谢。",
      "真的很谢谢你！",
      "请你仔细欣赏吧。",
      "今天真是谢谢你了。",
      "我不晓得能不能成功。",
      "佑树，你怎么会在这里？",
      "问我要不要帮忙涂防晒霜…",
      "非常感谢你，就请你多费心了。",
      "这么重要的事情我竟然都没有发现…",
      "我竟然还以为，你们是真的来度蜜月的…"
    ],
    "failure": [
      "没办法…",
      "不、不行了！",
      "啊，不、不行！",
      "就没办法孕育精灵…",
      "但是，不努力可不行。",
      "我可不能在这时候放弃呢。",
      "不、不行！不可以说，绝对！",
      "也无法向你传达我真正的心情…",
      "对不起，我立刻去准备咖啡过来。",
      "不不不不不不行，我绝对办不到！",
      "对、对不起，果然还是容我婉拒吧！",
      "真抱歉，我以为只有我自己一个人――…"
    ],
    "idle": [
      "怎么样？",
      "再陪我一会儿…",
      "那个、怎么样呢？",
      "你也做了相同的梦？",
      "两个一起拉佑树的脸…",
      "今天就请你多多指教啰。",
      "原来你也有同样感受啊。",
      "现、现在不用看没关系的！",
      "那我们就努力钓起大鱼吧！",
      "嗯，这是国王陛下告诉我的。",
      "今天这个只是普通的歌曲而已。",
      "我们一定是彼此都太过努力了。",
      "像平常一样让我们听听你的感想吧。",
      "总觉得现在的我或许跟平时不一样…",
      "无论是努力举办演唱会，还是刚才的牵手…",
      "其实，我正跟公会的伙伴一起从事偶像活动。",
      "唔唔，就算我在那心跳加速也不能怎么样啊…"
    ],
    "click": [
      "现在吗？",
      "怎么了呢？",
      "我正在等你。",
      "请问，怎么了吗？",
      "那个，我要重新拜托你。",
      "那个，谢谢你带来的饮料。",
      "那个可是我作为回礼而唱的…",
      "呵呵，真是什么事都瞒不过你呢。",
      "咦？突然是怎么了呢？是在叫我们吗？",
      "抱歉……我说得那么大声，还吓到你……"
    ],
    "warn": [
      "肚子饿了。",
      "嗯～好甜好好吃！",
      "不如去吃个点心吧…",
      "很、很好吃，对吧…",
      "的确是有带著布丁没错……",
      "呵呵，看这一副睡得香甜的睡脸。",
      "一边喝茶一边聊聊喜欢的音乐吧？",
      "看起来很好吃，但它是可以吃的吗？",
      "呼、虽然有点摇晃，蛋糕都没事吧？",
      "从兰德索尔订购的蛋糕，已经送达了～",
      "我知道了。那么我就送上布丁当谢礼……",
      "蛋糕店老板，能让我们帮您运送蛋糕吗？"
    ]
  },
  "u104301": {
    "bill": [
      "好可爱…",
      "味道不错哦！",
      "这样啊，太好了…",
      "跟你在一起很开心…",
      "呃，我干嘛这么开心啊。",
      "哇，这东西做得真不错啊！",
      "拓宽工作的范围也不错呢♪",
      "和你在一起，我很开心你呢？",
      "好像没有生命危险呢，太好了。",
      "虽然对我来说，有点太过可爱了…",
      "闻起来很香，漂亮又可爱的感觉吗？",
      "绝不会有这种事，所以请安心吧，公主。"
    ],
    "approval": [
      "没想到…",
      "谢谢你救了我。",
      "谢谢你啦，佑树。",
      "你帮我拿一下书包！",
      "万事拜托啦，试吃员。",
      "不过真的，很谢谢你啦。",
      "我搞不好必须感谢你才行呢。",
      "麻烦你给我们最高等级的强化！",
      "想不到居然能穿著这种洋装跳舞…",
      "好危险，怎么突然来这一阵强风啊？",
      "我的学生们竟然是那样子看待我的啊……"
    ],
    "failure": [
      "抱歉呢。",
      "还是不行啦！",
      "我这样子不行啊…",
      "听起来真是惨到不行。",
      "……嗯，来晚了真抱歉。",
      "抱歉啦。我们有些急事……",
      "糟糕的是，袭击那辆马车的…",
      "但是，我没办法回应他们的期待。",
      "糟糕，明明第五堂课有数学小考的！",
      "太严不行，太宠也不行…教官真难当呢",
      "我无法理解……这些家伙是在想什么……"
    ],
    "idle": [
      "怎么样？",
      "好！下次见！",
      "算了，是没关系。",
      "今天要在街上巡逻。",
      "要不要休息一下呢？",
      "下次我帮你挑一件吧♪",
      "游累了稍微休息一会儿…",
      "你知道你今天要做的事吗？",
      "我今天的工作是巡逻海滩喔。",
      "我准备烤饼干，你也要吃吗？",
      "平常得到不少你的照顾，所以…",
      "从明天起，巡逻再一起加油吧！",
      "两个人一起训练，肯定会更开心。",
      "那么最重要的训练计划内容是什么？",
      "对了，佑树，等等来我们这边一下吧。",
      "话说我连考试范围都不知道，完蛋啦～！",
      "没有要训练的话，我就结束这场直播了喔！"
    ],
    "click": [
      "你那个…",
      "先别管那个。",
      "突然间怎么了。",
      "喂～！佑树在吗～？",
      "应该不会觉得害羞吧。",
      "话说回来，这是怎么回事？",
      "我就先从自我介绍开始吧。",
      "怎么了，可不要呆站在那里哦？",
      "你说了那种话，都不会觉得害羞？",
      "就因为我那个时候没有将他绳之以法…",
      "你说要是给其他客人吃也会大受欢迎吗？"
    ],
    "warn": [
      "好吃吗？",
      "这超好吃的！",
      "快吃吧，是饼干。",
      "吃完蛋糕之后，那个…",
      "你就只会为了吃饭跑过来…",
      "然后途中吃我准备好的午餐。",
      "哦 说是要请你们吃饭作为答谢",
      "尝到甜头后，又想跑过来白吃吗？",
      "不过今天，我早起做了便当带来。",
      "你可以用那些钱去买好吃的东西哦。",
      "那么，首先是料理呢！闻起来真香啊。",
      "哦，准备很齐全嘛。那么蛋糕就交给我！"
    ]
  },
  "u104401": {
    "bill": [
      "不错喔。",
      "很好，非常完美！",
      "很不错的着眼点！",
      "大家应该会开心的。",
      "嗯嗯，爬得很顺利呢。",
      "欸……很厉害的事……？",
      "他也有这么可爱的一面啊。",
      "当作一般读物来看确实不错。",
      "喂，你干嘛一脸满足地呆站著？",
      "实在是个令人高兴的消息不是吗！",
      "这家伙也顶著一张幸福的脸睡著了。",
      "像那种，妾身和你看起来那么幸福的…"
    ],
    "approval": [
      "打扰啰。",
      "令人有点惊讶。",
      "拜托你了，佑树啊。",
      "居然显露出这种丑态…",
      "你就心怀感激地收下吧！",
      "但现在突然暴增到千位数…",
      "不如说妾身可是很感谢你呢。",
      "不过话说回来，怎么会这样啊。",
      "好了，心、心怀感激地收下吧！",
      "总觉得有种脚步突然不稳的感觉…",
      "妾身没想到他会连续做出三个动作啊！",
      "那么妾身也不是不能帮忙寻找那只贝斯。"
    ],
    "failure": [
      "还不行！",
      "这个不行啊。",
      "妾身已经不行了…",
      "在实行之前可不能放弃！",
      "区区魔物是无法理解的吧…",
      "不、不甘心，但是非常美味…",
      "但这种暂时性的变身是不行的。",
      "但若是为了佑树，那就没办法了。",
      "那家伙就无法再回到一般人的生活。",
      "如果没办法获得内心唯一想要的东西…",
      "在那之后，妾身都无法变回真正的姿态…"
    ],
    "idle": [
      "怎么样？",
      "但尽管放心。",
      "妾身很努力了呢！",
      "如妾身计划的一样♪",
      "算了，不等也没关系！",
      "你也做了同样的梦吗？",
      "你、你也赶紧加快脚步！",
      "妾身要慰劳你平时的辛劳。",
      "你也是有些地方挺可靠的嘛。",
      "对这种东西是需要心理准备的…",
      "那句话，只能留待下次再说了…",
      "这正是妾身一直引颈期盼的场面…",
      "这是因为你的努力，才能看得到哦。",
      "毕竟那家伙一直在扰乱妾身的步调。",
      "聚齐这么多条件，就算是你也懂了吧！",
      "汝可要一直待在妾身身边，全年无休哦♪",
      "今天妾身不断听到多少夸奖都觉得不够。",
      "要是平时，分明稍微想一下就能明白了吧。",
      "虽然你平时呆呆的，不过依旧是吾之眷属。",
      "你说你来找妾身，结果就不小心一起睡著了！"
    ],
    "click": [
      "那个是…",
      "哦，怎么了？",
      "这是怎么回事。",
      "再、再说，那个…",
      "在那个书架附近吗？",
      "所以，到底是怎么回事？",
      "那个时候，你不是也在吗！",
      "怎、怎么了，你的身体在发光…",
      "怎、怎么了，为什么拉妾身的手…",
      "嗯……那个不是街上就有在卖了吗？",
      "什么嘛，什么都没有啊。嗯？怎么了吗？",
      "怎么了，不张开嘴巴的话可是没办法喝汤喔？"
    ],
    "warn": [
      "真美味…",
      "嗯，真美味♪",
      "而且十分美味！",
      "布、布丁？为什么？",
      "我可没带什么布丁！",
      "工作后就要填饱肚子！",
      "这种汤就交给你来喝吧！",
      "伊莉亚也想在这种店里吃饭～！",
      "带妾身去这个城里最好吃的餐厅！",
      "来，让妾身亲自 切开蛋糕，分给汝吧。"
    ]
  },
  "u104501": {
    "bill": [
      "很开心…",
      "那样也不错！",
      "你太厉害了…",
      "太好了～～～！",
      "太好了，没有人。",
      "大家好像很幸福呢♪",
      "快乐的祭典～～～～～！",
      "嗯……不过，还是────不够满足。",
      "太……太好了……这样子，就得救了……"
    ],
    "approval": [
      "谢谢你…",
      "怎么可能嘛！",
      "你怎么会在这里！",
      "怎、怎么会这样～！",
      "突然就要玩得这么狂野…",
      "竟然有这么厉害的日子……",
      "居然要把这么棒的书烧掉！",
      "是魔物！街上突然出现魔物了～！",
      "空、空花不记得有做什么值得感谢的事。"
    ],
    "failure": [
      "不行呀。",
      "不行的啦…",
      "居然已经无法…",
      "哎呀！对、对不起……",
      "但是这不拔出来不行吧。",
      "空花，虽然已经半放弃了…",
      "啊啊，有种越来越糟糕的感觉…",
      "啊啊，对对对不起！拜托你了！",
      "你一定是在妄想糟糕到不得了的事对吧？",
      "真的很对不起！请你不要讨厌空花……！"
    ],
    "idle": [
      "再次一起…",
      "总是很温柔呢。",
      "只要把话说清楚…",
      "那空花会努力试试看…",
      "空花还没做好心理准备…",
      "今天是个很重要的日子啊…",
      "今天要去讨伐稀有魔物吗？",
      "今天忍了一整天，一直想要这个！",
      "就算达到极限了也一直做一直做…",
      "今天你要对空花做怎样过分的事呢？",
      "跟空花一起去寻找拿下戒指的方法吗？",
      "只是在寻找一起讨伐魔物的伙伴而已？",
      "这、这就说明你想拉开它，让空花旋转…",
      "空花今天就要羽化成夜之蝴蝶展翅飞翔了…",
      "穿着这件衣服跳舞，感觉能跳得比平时更美…"
    ],
    "click": [
      "早上好。",
      "来得正好…",
      "这就是那个吧…",
      "那、那个，惩罚……",
      "这这、这是怎么回事？",
      "请问可以请人帮助空花吃吗？",
      "虽然有点害羞，但空花努力了。",
      "虽说是为了宣传，还是让人很害羞…",
      "我忘不了那个触感，所以才再次造访…"
    ],
    "warn": [
      "蛋糕和蜡烛！",
      "只是来喝个茶吗？",
      "唔呼呼酒足饭饱人就会犯困呢！",
      "你看，蛋糕和蜡烛 是这样用的哦！",
      "空花吃起来一点也不美味呀～～～！",
      "可、可是，空花已经吃得很饱了……",
      "然后把脱去了和服的空花就那样美味地…"
    ]
  },
  "u104601": {
    "bill": [
      "太棒了！",
      "做得好喵。",
      "完成了喵～♪",
      "幸好顺利逃脱了喵。",
      "可爱到让人招架不住喵！",
      "不过，我并不满足于此喵。",
      "白色之类的，做得可爱点喵♪",
      "海里有好多好吃的，真开心喵！",
      "这座岛也太棒了喵──────！",
      "不错，我知道了原来还有这种方法…",
      "当然，也会完美还原鲷鱼烧的美味～！",
      "完成了喵！即兴魔物鲷鱼烧，请享用喵！"
    ],
    "approval": [
      "骗人喵！",
      "多谢惠顾喵！",
      "所以拜托你喵！",
      "谢谢你的安慰喵。",
      "你怎么会来这里喵？",
      "居然藉著梦境给我线索…",
      "就是你帮我看守的那天喵。",
      "谢谢你今天帮我找小猫喵！",
      "……也就是没有想要骗人吗喵？",
      "那就请你把这份红豆馅送去22号店喵♪",
      "用这个猫币，我想请你把我送到宫殿喵！"
    ],
    "failure": [
      "抱歉喵…",
      "又失败了喵！",
      "一旦放弃的话…",
      "呜～彻底输了喵。",
      "死脑筋可是不行的喵。",
      "老是在重要的地方失败…",
      "这下子肯定无法合格了喵！",
      "在意这种小事可是不行的喵！",
      "我可能已经无法再和你说话了…",
      "所以佑树的失败就是我的失败喵。",
      "如果是咸味的话不知道行不行得通！"
    ],
    "idle": [
      "对了喵！",
      "我很担心喵！",
      "但是没关系喵！",
      "那、那这个如何喵？",
      "好啦，继续练习喵！",
      "好──我要加油喵～！",
      "你担心自己打不开金库？",
      "不，不用道歉没关系喵…",
      "但就这样下去也没关系吧…",
      "先这样，佑树也要加油喵！",
      "一份重大的工作定下来了喵！",
      "瞧～，我今天也带饲料来了喵。",
      "既然决定了，就赶快来准备喵！",
      "猫咪员工在这家店里也要工作喵。",
      "搞不好你也有可能会变成逃犯的喵。",
      "机会难得，也要和猫咪们一起庆祝喵！",
      "这个红豆馅和皮的黄金比例哪里不对了喵！",
      "接下来要做开店准备喵你也会来帮忙吗喵？",
      "我们两个，一起抓出犯人找回排球网吧喵～！",
      "有的拿来保存用、观赏用、日常用、推广用…"
    ],
    "click": [
      "你好喵…",
      "你怎么了喵？",
      "嗯，怎么了喵？",
      "你果然没吓到啊喵。",
      "佑树，我给你的那个手环…",
      "欢迎光临喵……呃，你是……",
      "剩下的就只有那个大叔而已喵！",
      "……你怎么了喵？至少道个谢吧喵。",
      "假设喵，那个义贼出现在你眼前的话…",
      "我还想说又是因为我，害佑树出了什么事…",
      "离活动开始还有一点时间，是有什么事情喵？"
    ],
    "warn": [
      "好吃喵！",
      "所以正在减肥…",
      "反正肯定很难吃…",
      "这个，超级好吃喵～♪",
      "希、希望别吃坏肚子了…",
      "变好吃～吧～好萌好萌喵…",
      "吃点鲷鱼烧来填饱肚子喵！",
      "不要吃太多免得吃坏肚子喔喵。",
      "嗯，是目前的成品中最好吃的喵。",
      "招牌是只在本店才吃得到的甜点喵！",
      "呼……好好吃喵……肚子吃得好饱喵！"
    ]
  },
  "u104701": {
    "bill": [
      "恭喜你。",
      "好、好可爱…",
      "太好了太好了。",
      "休假真是不错呢。",
      "不过这样也不错。",
      "我，也相当满足了。",
      "但我觉有点开心就是了。",
      "今天，能来这里真是太好了。",
      "你看起来很有精神，真是太好了。",
      "但能为你送上祝福我就很开心了。",
      "是你们。太好了，你们都平安无事。",
      "我希望能让今天也变成他们的美好回忆。"
    ],
    "approval": [
      "多谢款待",
      "请你忘了吧。",
      "那么，请你离开吧。",
      "我知道这个要求很突然。",
      "谢谢为我这样的人做这些。",
      "这样的话能不能看一下那边？",
      "这份恩情，来好好报答一下吧！",
      "希望你别突然把脸靠过来，少年。",
      "这是场很棒的比赛。谢谢你，半鱼人。"
    ],
    "failure": [
      "没办法…",
      "真是抱歉。",
      "不对，真抱歉。",
      "抱歉让你们担心了",
      "那、那可不行啊少年！",
      "抱歉。明明有我在现场……",
      "这种事情实在无法告诉团员。",
      "若真是如此的话，实在非常抱歉。",
      "然而，我们也无法随心所欲的行动。",
      "让你无偿的工作，我也感到十分抱歉呢。",
      "看来我是没办法前往约定的地点会合了。"
    ],
    "idle": [
      "如何啊！",
      "今天的菜单是…",
      "担心我而来的吗？",
      "大家都在为我加油…",
      "是为了配合我的工作？",
      "与你见面聊天非常开心。",
      "我也想，为那孩子加油。",
      "话说回来，正好你们都在。",
      "这、这么说来的确是今天呢。",
      "这就是小智要求我的休息形式…",
      "话说回来，拉菲真的是天使吗？",
      "不过，在这里遇见你也挺稀奇的。",
      "干脆像是工作时那样开口问他如何？",
      "但最近开始有了可以亲近聊天的对象了。",
      "不论过程如何，我用我的方式努力的话…",
      "该说我总是很粗鲁吗，因为我很粗枝大叶…",
      "！啊啊，不……可以不要一直盯著我看吗……",
      "铠甲会染上味道这也是我平常很头疼的一点…"
    ],
    "click": [
      "怎么了？",
      "！您怎么了吗？",
      "那个光圈和翅膀…",
      "找我有事吗，少年。",
      "那个勇气值得尊敬。",
      "那还真是让人害羞啊…",
      "这次是小智她们叫我放假。",
      "怎么了，还有什么话想说吗？",
      "那个景色就有如夏日度假村一样。",
      "伪装成我，对其他团员做了什么事？",
      "要是有烦恼的话，随时都可以找我商量。"
    ],
    "warn": [
      "邀请我吃饭？",
      "你要去买蛋糕和礼物？",
      "虽然我不太能吃甜食。",
      "蛋糕还有蜡烛都准备了啊。",
      "这个蛋糕 是你亲手做的吗？",
      "换装后，与少年去游玩吃饭。",
      "接著，在你推荐的店吃午餐吧。",
      "希望你不要老是盯着我吃东西。",
      "这时间要吃饭或许稍嫌有些早啊。",
      "这的确是值得预约等候一年的美味。",
      "不脱下头盔吃东西嗯，渐渐掌握诀窍了…",
      "这道肉类料理堪称一绝，一下子就吃光了。"
    ]
  },
  "u104801": {
    "bill": [
      "太棒了！",
      "嗯，完美！",
      "我会很开心…",
      "随你高兴吧。",
      "太棒了太棒了！",
      "挺不错的折价券嘛。",
      "好吃吗？ 呵呵，太好了。",
      "果然做家庭代工真是太棒了！",
      "你不觉得这就是完美的旅程吗？",
      "生产效率也提升上来了，状况很不错！",
      "能够拥有亲手制作的体验，好像很开心。"
    ],
    "approval": [
      "谢谢你！",
      "佑树可以吗？",
      "呵呵呵，谢谢。",
      "帮大忙了，谢谢。",
      "我怎么会喜欢佑树…",
      "竟然那么大胆地抱住他…",
      "谢谢你让我注意到了这件事！",
      "哎呀，各位。已经要出发了吗？",
      "那么，可以请你把货搬到仓库吗？",
      "而且店家的深处居然有这样的工作区。",
      "呵呵，今天真～是个没有效率的一天啊♪"
    ],
    "failure": [
      "不行呢…",
      "啊、抱歉！",
      "我没打算放弃啊。",
      "但总觉得无法舍弃。",
      "可是，真的很对不起。",
      "我也真是的，这样不行啊。",
      "嗯──，只有胜利是不行的。",
      "虽然很辛苦，但不努力不行呢。",
      "也是啊，对不起，让你担心了。",
      "战友不行，却可以是商业伙伴啊？",
      "驳回。现在才追加这些会来不及的。",
      "……不过，马车的确没办法通过，对吧？"
    ],
    "idle": [
      "怎么样？",
      "一直以来呢…",
      "今天天气真好呢。",
      "不过，这样就对了。",
      "感觉不像平常的我吗？",
      "我下次会好好答谢你的。",
      "呼，总算是可以休息了！",
      "对了，你下次休假时有空吗？",
      "对了，你要不要当我的徒弟？",
      "跟工厂长联络机械故障的问题！",
      "我们是最近才开始在这里打工。",
      "明明保持健康也是工作的一部分。",
      "我保持著平时的态度在和佑树相处！",
      "今天也请各位带著这股气魄来工作吧！",
      "我要上了，飞溅潜击！！──如何！？",
      "以及，他那要和我一起奋战的强烈意志…",
      "好了，过程不重要。今天起就请多指教啦。",
      "嗯～我的话，请告诉我现在时薪最高的打工！",
      "所以我一直以来都尽量同时进行复数的工作。"
    ],
    "click": [
      "那个啊。",
      "各位，早安！",
      "呃，那个～～！",
      "好像有点害羞啊。",
      "早安，我正等著你喔。",
      "小碧，发生什么事了！？",
      "那个天才应该也不需要担心吧。",
      "也会有什么事都推给她去做的人出现…",
      "哎呀，工作人员，怎么了？麻烦事……？",
      "那个，等等，不要用那种同情的眼神看我啊！",
      "制造出那个舔舔娃娃的就是这座玩具工厂喔。"
    ],
    "warn": [
      "很好吃耶！",
      "非常好吃喔～！",
      "你正好要去吃饭吗？",
      "就喝了麦子气泡酒呢……",
      "你不是有约我去吃饭吗？",
      "还准备了这么漂亮的蛋糕……",
      "我可以和你一起去吃午餐吗？",
      "来吃一些平常不会吃的料理好了。",
      "我们能试吃给住客的餐点料理吗？",
      "屁股相扑靠的不是力量，也不是体重。",
      "为了庆祝这个日子，我试着做了蛋糕。",
      "好吃的东西没有卖出去可是一大损失呢。"
    ]
  },
  "u104901": {
    "bill": [
      "成功了！",
      "最喜欢你了！",
      "就非常幸福了。",
      "暑假顺利结束了呢！",
      "见到你，我好开心喔！",
      "我最喜欢你了，佑树弟弟。",
      "你眨眼睛的样子真可爱～☆…",
      "该怎么说呢，感觉很幸福吧。",
      "魔法少女姐姐的主题曲完成了♪",
      "因为弟弟的幸福就是姐姐的幸福嘛。",
      "我好高兴喔～佑树真是温柔的好孩子！",
      "那样的话，我觉得会是很幸福的状态喔…"
    ],
    "approval": [
      "感激不尽",
      "谢谢惠顾～♪",
      "咦，真、真的吗！",
      "居然让姐姐这么担心…",
      "今天谢谢你啦，摩拉♪",
      "姐姐也帮忙提一点东西吧？",
      "你怎么突然抱住我了，佑树？",
      "哎呀，吃得太急了，噎到了吗？",
      "居然在这种地方遇见，还真是巧呢！",
      "竟然会和自己为敌，感觉很不可思议。",
      "居然对姐姐说这种话，实在是太温柔了…"
    ],
    "failure": [
      "抱歉喔。",
      "抱、抱歉。",
      "实在没办法！",
      "糟糕，我睡著了…",
      "无法忘怀的暑假喔！",
      "对不起，放你一个人…",
      "抱歉，好像要开始上课了。",
      "我现在还完全无法想像就是了。",
      "没办法成为超出姐姐框架的存在。",
      "但是但是，她们完全无法沟通……！",
      "不过，这应该是没办法和好的事情吧！",
      "不管遭到什么样的阻挠，我都不会放弃。"
    ],
    "idle": [
      "怎么样？",
      "感觉怎么样…",
      "姐姐会加油的！",
      "这个情况，难道…",
      "所以没关系哦。对吧？",
      "接著一起去挑衣服吧？",
      "佑树的情况确实是如此。",
      "那么，姐姐也一起熬夜吧☆",
      "把空气桌子靠在一起，嘿咻…",
      "而且，他还跟很多人见面说话。",
      "那份工作姐姐已经替你完成啰。",
      "真是的～不可以妨碍佑树的工作喔♪",
      "不，不然我现在就把他们收拾掉如何？",
      "然后一定要和弟弟一起住进海边小屋！",
      "我在回程路上，就一直快按捺不住了呢。",
      "让姐姐目不转睛地看看佑树工作的模样吧♪",
      "在线下呢？两人不会一起到什么地方去玩吗？",
      "要不要姐姐陪著你，还可以给你一些建议喔？"
    ],
    "click": [
      "怎么了？",
      "我回来了～♪",
      "弟弟你叫我吗？",
      "嗯？是什么事情？",
      "喂，大海在等你哦。",
      "还以为发生了什么事…",
      "会发生什么事，谁也说不准。",
      "毕竟那个人的金钱观念很松散啊。",
      "咦咦！？那个魔物从嘴里吐出了液体！",
      "可是现在我也只能乖乖听那个人的指示了。"
    ],
    "warn": [
      "好吃吗？",
      "嗯～好好吃呢♪",
      "好像很好吃呢～！",
      "上次的可丽饼十分美味",
      "差不多该到点心时间了。",
      "接下来要不要去吃可丽饼？",
      "料理还有很多，多吃一点喔～",
      "你也可以尽管吃姐姐的面包喔！",
      "以前你一紧张就会肚子痛没事吧?",
      "嚼嚼嚼嚼……嗯～～～～！超好吃！",
      "大家为了做出美味的巧克力都很努力。",
      "姐姐现在呢，正在帮佑树弟弟做便当喔。"
    ]
  },
  "u105001": {
    "bill": [
      "可爱吧？",
      "好可爱～！",
      "好、好可爱♪",
      "好厉害好厉害！",
      "气氛营造得很完美喔。",
      "你可要好好满足我哦♪",
      "如果拍摄工作进行得顺利…",
      "能够完美地发挥成熟女性的魅力…",
      "虽然大家都说成熟女性最喜欢吃沙拉…",
      "有那家伙带领的话，一定会很顺利的啦。"
    ],
    "approval": [
      "真的吗？",
      "真、真的吗？",
      "要感谢我哦！",
      "咦？是真的吗！？",
      "突、突然干嘛啦！",
      "帮我冲，帮我冲啦！",
      "我居然在户外睡著了…",
      "谢谢惠顾♪250卢币。",
      "没想到这边的商品很齐全呢！",
      "今天就邀请你参加我的派对吧！",
      "什么！？为、为什么突然这么说！",
      "明天的活动不会因为下雨就突然中止吧？"
    ],
    "failure": [
      "不行吗？",
      "真没办法啊♪",
      "……真是没办法。",
      "这感觉有点寂寞呢。",
      "感觉没办法往里面走呢。",
      "我知道你见不到朋友很难过！",
      "人太多了，根本无法前进嘛！",
      "都是因为你，害我无法专心了啦！",
      "你、你不在以后，感觉会有点寂寞…",
      "虽然有点不甘心，但也只能承认了。",
      "虽然是没办法的事……可、可是～～～",
      "不过，我没办法把这种事坦诚地说出口。"
    ],
    "idle": [
      "怎么样？",
      "一起分著吃？",
      "你也一起入镜吗？",
      "你说我比平时成熟？",
      "你那什么担心的眼神？",
      "说说而已，我知道的。",
      "总之，我们要一起外出！",
      "不论如何都要拿到才行！",
      "啾二，你也是这样想的吧？",
      "我们走吧。来，你也快跟上！",
      "你也要好好当我的护花使者喔？",
      "那还不如跟你待在一起比较好！",
      "话说回来，我、我又没有担心你！",
      "所以今天，你就是要扮演我的男友！",
      "你不准因为我以外的事情联络她喔！",
      "喔～你也懂得一点时尚的基础知识啊！",
      "就算充分练习过了，还是很难平常心啊！",
      "不过，如果你实在担心，也可以跟着我哦？",
      "唉～如果找成熟的淑女商量，就会明白吗？",
      "我、我要像个淑女一样，在池边优雅地休息。"
    ],
    "click": [
      "什么事？",
      "欢迎光临～！",
      "就是那个麻糬？",
      "你想延续那个梦…",
      "那个说是公会资格什么的…",
      "啊，我可是不是那个意思喔！",
      "那个笑容很令人火大耶，别笑了！",
      "那个房间，我在想是不是有什么东西在！",
      "话又说回来，那个热水小偷到底是怎么回事？"
    ],
    "warn": [
      "好好吃♪",
      "看起来好好吃！",
      "真的拿到点心了！",
      "这蛋糕还挺不错的嘛！",
      "老实说我是很想要点心…",
      "装饰了蛋糕、花和水果…",
      "……这个香味好像面包店喔♪",
      "欸欸，用这个来做起司蛋糕如何？",
      "这里不就是那间点心店的前面吗？",
      "如果不认真工作，就不给你吃点心。",
      "以宣告春天到来的美丽花朵为名的点心…",
      "成熟的淑女才不会喝这种孩子气的饮料！"
    ]
  },
  "u105101": {
    "bill": [
      "感觉也不错。",
      "好，完成了♪",
      "你觉得开心就好。",
      "好让人安心的香气。",
      "真的很美好的一场梦。",
      "偶尔帮帮别人也挺不错的。",
      "光是这份心意就让我很开心了。",
      "对于你会不会感到高兴缺乏自信…",
      "兔子之类的我一直都觉得很可爱呢。",
      "消除疲劳的魔法看来是开发成功了呢。",
      "看来大家都顺利集合了呢。那边还好吗？"
    ],
    "approval": [
      "谢谢你…",
      "怎么会这样呢？",
      "哎呀，是佑树呀。",
      "谢谢你，这样就够了。",
      "哎呀，想要被我惩罚吗？",
      "这部分可以请你代劳吗？",
      "哎呀，你就是接下任务的人？",
      "哎呀，你以为走远点就可以了？",
      "心跳会突然加速要不要确认一下？",
      "我偶尔想像这样向你表达感谢之情。",
      "拜托谁来为我知情同意地说明一下吧！",
      "竟然还装蒜。我们还是强硬地带走他吧？"
    ],
    "failure": [
      "不行唷。",
      "啊啊，抱歉！",
      "哎呀，抱歉，有电话。",
      "这种从痛苦中萌生的…",
      "已经发生的事情无法改变了。",
      "可是，一直放任牠不管也不行…",
      "要是出什么意外不就糟糕了吗。",
      "糟糕，我的调配好像有点出错了。",
      "只要你还愿意支持我，我就不会放弃。",
      "做得很好，可璃亚！……啊，糟糕了。",
      "这样一来药就无法制造也没办法量产了。",
      "没办法了，你要负起责任好好护送我哦。"
    ],
    "idle": [
      "怎么样？",
      "呼，辛苦了。",
      "今天辛苦你了。",
      "要保重喔，是吧。",
      "你也有礼物要给我？",
      "偶尔晒晒早晨的太阳…",
      "没事没事，专心工作吧。",
      "和你在一起很不可思议…",
      "不开玩笑了，我先说明吧。",
      "难道说，你愿意陪我做实验？",
      "所以我一直在等待好的时机。",
      "我今天的步调真是乱成一团啊。",
      "所以，要让他一直保持健康才行♪",
      "嗯，不过准备好再说也比较好呢。",
      "真想说，我不加班，休息日也不看诊！",
      "我偶尔会提出一些不合理的要求对吧？",
      "在这种状态下采药也只是事倍功半而已。",
      "比起担心体力消耗，好奇心占了上风吧。",
      "不过考虑到往后的情况，这么做不太好吧。",
      "先露出敌意的可是你们。……给我准备好了！"
    ],
    "click": [
      "怎么了？",
      "这是怎么了？",
      "哎呀，怎么了？",
      "我说，别管那个了。",
      "你说那个树荫下的菇类？",
      "呵呵，还是不要告诉你好了。",
      "别害羞，专心感受那份感觉就好。",
      "对了，那边那个装著垃圾的袋子是？",
      "你们两位，欢迎回来。有什么线索了吗？",
      "现在我们只是一直被那个院长利用而已。"
    ],
    "warn": [
      "给，请喝屠苏酒。",
      "嗯，我们去吃饭吧。",
      "这种药每餐饭后吃一次。",
      "呵呵，你肚子特别饿吧。",
      "诶，这蛋糕是你亲手做的？",
      "你的肚子，摸起来还挺舒服呢…",
      "只要稍微加点咸味，吃起来相当美味喔。",
      "想请我吃饭的话，等你再长大一点吧，好吗♪",
      "不论喝多少麦酒，感觉还是一点都开心不起来…",
      "你说料理也很好吃，能听到各种话题很有意思…",
      "搞不好牠的主人平时都是喂牠吃人类吃的点心。",
      "……呼。工作告了一段落后喝的麦酒，真令人难以自拔。"
    ]
  },
  "u105201": {
    "bill": [
      "好高兴…",
      "很～～可爱唷♪",
      "虽然我很开心……",
      "嗯嗯，感觉不错呢～♪",
      "太好了～暂时放心了。",
      "虽然很高兴你有那份心意。",
      "感觉做了一场很美好的梦…",
      "实在太好了～人家放心了哦。",
      "她来救我让我高兴得冲昏头了…",
      "就算是粗活，也不能忘记保持可爱呢。",
      "要是你愿意收下它的话，我会很高兴的。"
    ],
    "approval": [
      "……真的吗？",
      "哎呀，你真会说话呢♪",
      "这点小事，我来帮忙就好。",
      "没想到我居然能做到这种事！",
      "大家，谢谢你们，我真的很感激！",
      "真没想到我会以这种方式成为公主。",
      "谢谢你。人家至少也做了个幸福的梦。"
    ],
    "failure": [
      "真对不起！",
      "对、对不起。",
      "没、没办法了！",
      "对对对、对不起！",
      "果然只能放弃了吗…",
      "既然只会让你担心…",
      "对不起 这布偶装脱不下来了",
      "呀！对、对不起，让您受惊了……",
      "不能因为长成这样就从一开始放弃！",
      "反正，这家伙大概也没办法活那么久。",
      "啊，不行不行，这趟可不是来玩耍的。",
      "人类的样貌使不出力气，没办法工作啊！"
    ],
    "idle": [
      "怎么样？",
      "只是说说啦。",
      "你也一起吃吧？",
      "你要再陪我一起去？",
      "不是约好一起吃苹果吗…",
      "我必须要努力上课才行！",
      "听到你这么说我就放心了♪",
      "下次也会努力画出可爱的画♪",
      "今后也不晓得能够再练习几次…",
      "话说回来，你看得出我的脸色吗？",
      "接下来……你不一起去没关系吗？",
      "果然工作的时候还是自然一点吧。",
      "就这样大家一起办一场苹果派对吧♪",
      "体力和运动能力都跟平常没什么差别。",
      "而且，在舞会上跳舞一直是我的梦想。",
      "对了，毕竟机会难得，就去镇上看看吧！",
      "就当作是为了这个目的，好好努力工作吧。",
      "努力工作，还有活下去都很累人♪啊哈哈。",
      "和你在一起的话，总觉得任何事我都能做到♪",
      "放在仓库里的食材，全部都用上了也没关系。"
    ],
    "click": [
      "怎么了？",
      "那、那个……",
      "怎么了吗……？",
      "小铃！欢迎回来！",
      "那、那个，就是啊…",
      "小铃真是个害羞鬼呢。",
      "得好好感谢那个人才行呢。",
      "咦？前方跑过来的那个是……",
      "发生什么事了？全身都变黏糊糊了……",
      "哎呀！你们两个别让人家害羞啦～～！！",
      "有问题就尽管找我吧，有困难就要互相帮助♪"
    ],
    "warn": [
      "吃蛋糕吧♪",
      "总之就先去吃饭吧？",
      "肚子饿了，使不上力…",
      "你可以喂我吃蛋糕吗？",
      "要通过伐木来减减肥！",
      "讨厌，我有点心跳加速了！",
      "谢谢你送我这么漂亮的蛋糕！",
      "做出好吃的点心，得要特训一下呢。",
      "但是，肚子饿了也是无可奈何的事！",
      "交给我吧！喝啊啊啊啊！",
      "难不成，刚刚我们吃的可丽饼也是……？"
    ]
  },
  "u105301": {
    "bill": [
      "太好了…",
      "笑得那么开心…",
      "是不是太可爱了？",
      "偶尔这样也不错吧。",
      "诶，你说 只要我开心就好？",
      "她似乎很满足呢，真是太好了。",
      "但是，在咖啡厅里穿是最完美的！",
      "嗯，这样就好。对方一定会很开心。",
      "那五颜六色的可爱造型也很加分对吧？",
      "比起我的名誉，友情更能助我赢得胜利！"
    ],
    "approval": [
      "怎么会？",
      "你怎么会在这里…",
      "我居然会犯下这种错…",
      "我们居然一起在路上睡著了…",
      "为什么会有那么多人找他帮忙？",
      "怎、怎怎怎、怎么可能有那种事！",
      "没想到我这样的体型也能派上用场…",
      "但是，也不能否认自己缺少了点威严。",
      "但是呢，没想到我们总是会做相同的梦…"
    ],
    "failure": [
      "没办法…",
      "我，不会放弃…",
      "不，不可以放弃！",
      "没办法，我们也过去吧。",
      "但是我没办法坚持到那时。",
      "……！不行，我不能逃……！",
      "不行！前面有分身在阻挡……！",
      "对不起，下次开始我会更感激地享用的。",
      "状况确实非常糟糕，简直是走投无路了。"
    ],
    "idle": [
      "如何呢？",
      "是很好的训练！",
      "所以结果怎么样了！",
      "今天要在这里训练喔。",
      "哼哼，我的实力如何呀？",
      "因为我平常就有在锻炼啊！",
      "那、那么，我也一起去吧！",
      "只要继续修行，我还能更加…",
      "别担心，我很快决定完就回来。",
      "那么，我们就打起精神向前进吧！",
      "不过，我们就是这样走到了今天。",
      "我每年都会跟公会的成员一起吃呢。",
      "如果是在街上巡逻，要不要一起──",
      "这是模拟在多人数状况下的战斗训练。",
      "他们常常邀我一起玩，我总是很难拒绝。",
      "摩拉！你也太慢了吧，到底是跑去做什么了？",
      "今天一整天我可是深深体会学习到了这件事。"
    ],
    "click": [
      "怎么了？",
      "把那个给我！",
      "请求？什么事？",
      "那个笑容是怎样…",
      "这肯定会大受欢迎哪。",
      "你是有什么事在烦恼吧？",
      "到底那个恶代官是什么人啊？",
      "关于那个，这张邀请函上写了。",
      "嗯！？怎么了，发生了什么事！？",
      "招财……猫？是那个圆滚滚的猫咪摆设吗？",
      "刚才的惨叫声是怎么回事！？佑树，我们走！"
    ],
    "warn": [
      "很好吃的！",
      "好好吃──！",
      "不能被点心诱惑！",
      "草莓布丁、南瓜布丁…",
      "嗯……这边的也好好吃♪",
      "当然，来买点心也可以喔。",
      "而且因为这里是怀旧点心店。",
      "这人，是和我约好来这里吃饭的。",
      "为了点心，才和小孩一起玩什么的…",
      "虽然这个也很好吃，但我还想吃甜点…",
      "话说回来，里面的奶油点心好像格外多。"
    ]
  },
  "u105401": {
    "bill": [
      "成功了…",
      "都很不错！",
      "──但很幸福。",
      "当、当然开心啊！",
      "其实我还挺开心的！",
      "啊，这个颜色好可爱。",
      "骑士先生，我成功了──！",
      "呼，真是裁缝师最大的幸福！",
      "要是有什么不错的人选就好了…",
      "那件连身裙，是不是很可爱啊？",
      "歌唱和舞蹈都很值得去做，演戏也不错。"
    ],
    "approval": [
      "谢谢你…",
      "怎么会这样。",
      "打工要麻烦你啰！",
      "非常感谢你的到来！",
      "请你别小看骑士先生！",
      "对我来说就是很突然啦！",
      "哦，突然变得很有干劲呢？",
      "不、不如请他帮我拿行李吧…",
      "那么，我可以拜托你一件事吗？",
      "这也要感谢主办人努力地宣传啊…",
      "……骑士先生！？你怎么会在这里！？",
      "也、也没你说的那么好啦……谢谢夸奖。"
    ],
    "failure": [
      "对不起…",
      "这样不行吗？",
      "糟、糟糕了呢…",
      "你这样完全不行！",
      "而且完全无法想像。",
      "对不起，我是在逞强。",
      "打扰到你工作了，对不起。",
      "这样下去──对不起，小望！",
      "但她们有其他行程，这也没办法…",
      "但重新送出报名申请好像会来不及…",
      "太阳马上就要下山了，就放弃回去吧。",
      "果然时尚这件事无法获得他们的理解吗。"
    ],
    "idle": [
      "怎么样？",
      "话说，你那里",
      "就算当也没关系…",
      "不用来也没关系！",
      "一起做了什么来著？",
      "……感觉，怎么样呢？",
      "我的计划不就泡汤了嘛！",
      "我，或许就能更加努力了…",
      "骑士先生你也说几句话啊！",
      "骑士先生偶尔也该好好玩乐。",
      "和骑士先生一起来就没有意义了…",
      "今天就忘记工作，痛快地玩一次吧！",
      "我、我并不是想和骑士先生在一起哦…",
      "记得刚才，我们是一起在挑衣服，然后…",
      "我会非常努力加油的，请各位好好期待吧！",
      "当然是我秘密为骑士先生准备的惊喜晚餐啊！",
      "借个小屋当成简易工作室的话马上就能动工…"
    ],
    "click": [
      "怎么了？",
      "那、那个害虫。",
      "不，但是，那个…",
      "那个，强迫他人了。",
      "骑士先生，来得正好。",
      "鬼魂教父，有什么事吗？",
      "我才不在意那个人的行程呢！",
      "接下来只需要迎接明天的到来…",
      "我要去冲浪了，请你好好加油吧！",
      "我知道啦～所以，才叫了那个人来？"
    ],
    "warn": [
      "这好吃吗？",
      "很好吃哦！",
      "嗯，好好吃♪",
      "不对，我先喝水！",
      "越想就越～觉得一肚子火！",
      "又唱又跳的，肚子就饿起来了。",
      "毕竟俗话说饿肚子就没办法战斗啊。",
      "才、才不是那样呢！真的只是肚子饿了而已！",
      "既然你能开这种玩笑，就代表还不需要吃饭对吧？",
      "我们现在本该一边吃著晚餐，一边愉快地聊著天的…",
      "骑士先生你该不会是觉得没精神的人都是因为没吃饱…",
      "啊啊，好好吃～吃下去的热量，我会用运动来燃烧掉的！"
    ]
  },
  "u105501": {
    "bill": [
      "太好了…",
      "前辈，好棒啊…",
      "袄袄袄、袄厉害…",
      "他们好像聊得很开心…",
      "我太开心了呜呜呜呜呜！",
      "呼啊啊，好厉害、好厉害…",
      "学长也有这么可爱的一面啊…",
      "盯──上次的约会过得很开心呢…",
      "佑树前辈能平安无事真的太好了…",
      "妮诺真厉害呢……我也要加油才行。",
      "嘿嘿，他能喜欢这部电影真是太好了…",
      "就像真的兔子一样，对我来说太可爱了…"
    ],
    "approval": [
      "谢谢泥！",
      "谢、谢谢逆！",
      "谢谢谢、谢谢！",
      "真的非常谢谢你…",
      "咦？拜托我们吗……？",
      "还是请你梯梯我的烦老！",
      "虽、虽然很谢谢你，但是脸！",
      "没、没想到是佑树学长的屁股！",
      "总、总有一天我会好好谢谢你的…",
      "竟然能做出如此精巧的东西，东国的",
      "竟然能像那样不停挖下去，真的好帅…",
      "我真的，对佑树前辈有著道不尽的感谢…"
    ],
    "failure": [
      "没有遗憾…",
      "果然还是不行！",
      "这样下去可不行…",
      "……对、对不起！",
      "大家都会很难过的……",
      "这样可能会来不及啊…",
      "咿呀，对对对对不起～！",
      "脸都变通红了真对不起──！",
      "却在最重要的地方搞砸了～～！",
      "虽、虽然有点抱歉，但有点开心呢…",
      "虽然勉强避开了攻击，但完全无法反击。"
    ],
    "idle": [
      "那么今天…",
      "的人的联络。",
      "加、加油，步未…",
      "再次跟前辈一起…",
      "他一定很担心我吧…",
      "不晓得有没有怎么样…",
      "到底是什么样的工作…",
      "虽然今天发生了许多事…",
      "感觉身体比平时还要轻…",
      "今天非常感谢你愿意陪我…",
      "要不要去和佑树前辈商量呢…",
      "其实我一直想送礼物给前辈…",
      "能和前辈在书中世界一起旅行…",
      "像这个，是我帮大家准备的水壶。",
      "话说，好近、太近了太近了啦～～！",
      "盯──今、今天一定要和佑树前辈道谢…",
      "不过好不容易被雇用了，得好好加油才行。",
      "呵呵，没关系。让我们一步步慢慢学会吧？",
      "我想说有注意到一件事情，所以来告诉你们…"
    ],
    "click": [
      "早上好！",
      "那、那个……",
      "怎、怎么了吗？",
      "没安排什么事喔。",
      "欢、欢迎光临，您…",
      "呜，不过果然还是有点害羞！",
      "我也没打算要接受那个人的委托。",
      "呃～那个，我并没有碰到什么麻烦！",
      "咦！？呃、呃……那个、那个啊啊……！"
    ],
    "warn": [
      "好好吃…",
      "好好吃哦──！",
      "我肚子也好饿喔！",
      "刚刚佑树前辈的肚子…",
      "幸好口袋里有猫狗吃的点心。",
      "这样就能泡好喝的花草茶了！",
      "买下去我这个月就不用吃饭了…",
      "明明只是跟佑树前辈去吃饭而已…",
      "我泡了一杯花茶要不要一起尝尝？",
      "吃太饱了，然后有点呆滞了吧……？",
      "顺道一提，我也会随身携带点心唷。",
      "我果然还是该准备一下餐后的甜点吗……"
    ]
  },
  "u105601": {
    "bill": [
      "太好了…",
      "还挺不错的吧？",
      "太好了。还有呼吸。",
      "或是海边也不错呢。",
      "这是我高兴时的怪癖。",
      "不过这样，也挺不错的呢…",
      "虽然是作梦，我还是很开心。",
      "我记得小时候玩得满开心的呢…",
      "哈哈……嗯，现在就这样也不错吧。",
      "这种时候一起开心享受才是最应景的。",
      "不错啊。也请市场的大家一起享用吧。",
      "我们都这么努力了，要是不顺利怎么行。"
    ],
    "approval": [
      "哎呀呀。",
      "哎呀，别动…",
      "多谢夸奖！喝！！",
      "没想到会突然翻船。",
      "没想到还有这样的鱼…",
      "没想到你还挺有胆识的…",
      "哎呀，钓到好多喔。太棒了。",
      "这还是我第一次感谢那群家伙。",
      "嗯，练习？你突然之间在说什么。",
      "怎么会有冲天炮混在里面啦啊啊啊！",
      "我已经尽量不去想了，拜托你别说出来！",
      "这家伙，居然用他附身的肉体当作盾牌…"
    ],
    "failure": [
      "我无法…",
      "没办法啦。",
      "哎呀，真抱歉。",
      "很抱歉，我拒绝。",
      "不过，真是没办法。",
      "嗯～真拿你没办法啊。",
      "糟糕！我来晚了吗……！",
      "……并、并没有，不行……",
      "你就放弃逃走，束手就擒吧！",
      "抱歉啊这么吵闹，我们来打扰了。",
      "怕牠们会打商品的主意，没办法养。",
      "是死胡同吗……这次真的是没办法了。"
    ],
    "idle": [
      "怎么样？",
      "只是说说而已。",
      "努力地，去想了？",
      "我就告诉你实话吧…",
      "咦……小哥你也要一起？",
      "那么我们也一起来捕鱼吧！",
      "我对这方面不了解下次迎迎",
      "想和我一直在一起的想法吗…",
      "好了，我们到对面一起去吃吧。",
      "希望将来能和那孩子一起喝一杯。",
      "但，就只有担心他是千真万确的。",
      "不、不对不对……这是什么情况！？",
      "那你接下来要不要跟我一起去神殿？",
      "作为今天的回礼，我会好好帮你按摩的。",
      "你把那间餐厅的位置也告诉我吧――嗯…",
      "我的剑可不是用来表演的，不过今天破例。",
      "好，准备好了吗？踏进去之后就没得回头啰。"
    ],
    "click": [
      "怎么回事…",
      "找我有什么事？",
      "不然的话，那个…",
      "你们又做了什么事了。",
      "那个花心星是什么东西？",
      "那个，我、我有点怕啦──",
      "……看来那个家伙就是首领吧。",
      "如果你遇到困难，欢迎随时来找我。",
      "那是什么，那个像印章的东西是什么。",
      "那、那个啊，并没有什么奇怪的意思。",
      "那个？啊，好像有在举办什么活动啊。哦～",
      "除了帮助他人以外，真是别叫我跟人战斗啊…"
    ],
    "warn": [
      "然后去吃饭吧。",
      "我保证绝对好吃。",
      "这是我的一点心意。",
      "年糕配什么都好吃。",
      "饿到肚子都在叫了呢…",
      "你也喝看看鱼骨汤吧。",
      "先填饱肚子才好干活呀诶…",
      "玩得狠了就容易肚子饿呢嗯…",
      "过年就要吃荞麦面和年糕汤。",
      "怎么，你的肚子饿得发慌了吗？",
      "正好，鱼也钓到了不如准备吃午餐吧。",
      "啊啊，真的很好吃呢。非常值得等待啊。"
    ]
  },
  "u105701": {
    "bill": [
      "太好了…",
      "我好开心。",
      "没这么顺利吗…",
      "我看起来很开心…",
      "就像魔法一样，好可爱！",
      "我呢，现在非常开心哦。",
      "有人陪着原来会如此安心啊…",
      "你能吃得开心，真是太好了。",
      "刚才的时机掌握得非常完美喔！",
      "虽然至今已经有了很多美好的回忆…",
      "咦？给、给我戴会不会太可爱了点……",
      "嘿嘿，你约我实在太开心，就提早来了。"
    ],
    "approval": [
      "拜托你！",
      "谢、谢谢。",
      "打扰～了……",
      "谢谢你愿意对我说。",
      "今天真的很谢谢你…",
      "你在担心我啊，谢谢你。",
      "不介意的话，我乐意帮忙！",
      "真的很谢谢你，加入了骑空团！",
      "呀！竟然用硬币趁机偷袭……！？",
      "我是记得你突然发出光芒之前的事啦。",
      "算我拜托你，快退后！你真的会死的喔！"
    ],
    "failure": [
      "抱歉啊。",
      "非常抱歉……",
      "寂寞的时候…",
      "再不快点就来不及啦！",
      "咦……魔物在痛苦挣扎？",
      "放弃这种事──我做不到！",
      "我放弃这次的这架飞空艇…",
      "完全没办法躲开魔物的攻击…",
      "对不起，我们不是故意的……",
      "在挑战前就说这种话是不行的呢。",
      "就只有这一点，怎样都没办法放弃…"
    ],
    "idle": [
      "怎么样？",
      "能告诉我吗？",
      "下次做做看吧♪",
      "要来了！准备好！",
      "我得马上告诉大家！",
      "话说回来他们真过分呢。",
      "明天我们俩一起加油吧！",
      "我们两个一起努力挖掘吧！",
      "因为我还等着和你一起冒险！",
      "不管是怎么样的风暴都能战胜…",
      "所以旅程中的工作意识也很强烈。",
      "给你看看我至今为止的修行成果！",
      "就快要到城镇了，稍微休息一下吧。",
      "诶嘿嘿，今天一天你可都要陪着我啊！",
      "到了空之世界后，也继续一起加油吧！",
      "我思念我国家的朋友时，也都是这么做的。",
      "早知道就应该找人一起来打区域Boss了。",
      "其实啊，我希望你能多告诉我这个城镇的事…"
    ],
    "click": [
      "那个呢。",
      "我不是说那个！",
      "爷爷──你在吗～！",
      "呃，请问你是……？",
      "……那个、我说……？",
      "初次见面……等等，咦？",
      "请问这个货物该放在哪里呢？",
      "那个啊，到城镇入口附近就行了！",
      "你好─！听说有工作想要委托我们……",
      "那个时候我趁势邀请你，还以为会被拒绝呢。",
      "被人这么郑重其事的庆祝，总觉得有些害羞…"
    ],
    "warn": [
      "好吃吗？",
      "我肚子饿了咦？",
      "我肚子都饿扁了…",
      "难不成你肚子很饿…",
      "我去泡红茶，一起喝吧！",
      "这蛋糕看起来非常好吃呢。",
      "想了很多事情后，肚子就饿了！",
      "我看看，这是巧克力香蕉口味吗？",
      "听说累的时候很推荐吃个鲷鱼烧喔。",
      "果然这种食物，就是刚出炉的最好吃呢！",
      "所以才会绕路去公园，在那里吃可丽饼。"
    ]
  },
  "u106101": {
    "bill": [
      "太好了…",
      "听起来不错呢。",
      "哦哦，感觉不错！",
      "偶尔这样也不错嘛啊…",
      "能这么顺利就好了啊。",
      "和你一起求签很开心喔！",
      "啊，太好了，你还记得我啊？",
      "但是，你还是我最喜欢的搭档。",
      "好啊不错呀，就算不温柔也没差！",
      "！？好厉害！多么强大的一击……！",
      "但若现在看来，那些，全都很美好呢。",
      "所以，能够再次见到你，我真的很开心♪"
    ],
    "approval": [
      "谢谢呀！",
      "嗯，拜托了！",
      "这还真突然啊。",
      "算了，谢谢你的祝福！",
      "嗯！谢啦！好，出发吧！",
      "难不成，你是要帮我庆祝吗！",
      "我说，佑树，能帮我一个忙吗？",
      "救、救命啊！我要被杀掉了──！",
      "呃，这种事根本不重要，快救救我！",
      "哎呀，我竟然发起牢骚，真是逊毙了。",
      "真是的，竟然随意就封印住别人的能力…"
    ],
    "failure": [
      "不行不行！",
      "啊～不行不行！",
      "他一定会不甘心的♪",
      "抱歉，稍微等一下行吗？",
      "我可是没办法输给你的…",
      "不过，这种做法是不行的！",
      "但本人不在这，也无法确认。",
      "喂喂，完全无法沟通啊……？",
      "喂！你在说什么啊，这种事当然不行！",
      "伙伴不在身旁的难受与寂寞，我非常懂…",
      "因为回忆无法消除，这件事才难以解决…"
    ],
    "idle": [
      "怎么样？",
      "今天我请客！",
      "你最近还好吗？",
      "给我打起精神来！",
      "就只是睡在一起嘛…",
      "联系她的方法是吧…",
      "所以，你也要加油啊！",
      "就和我一起拯救世界吧！",
      "呼，今天是在这种地方吗…",
      "……思考和密涅瓦联系的方法？",
      "呃，佑树也不要一直盯著看啦！",
      "你也把以前的事情全都忘了啊。",
      "一直来一直来，真是群烦人的家伙。",
      "如此坚信著，并且尽最大的努力吧。",
      "希望尾狗刀有一天也能和大家一起过年…",
      "万一出状况的话就立刻逃离，先做好准备！",
      "好想和你还有尾狗刀一起，到处走走看看呢！",
      "因为感觉真的就像以前和尾狗刀聊天时那样。"
    ],
    "click": [
      "怎么了？",
      "我的名字叫做…",
      "蛤？怎、怎么回事？",
      "这、这是怎么回事──！",
      "发生什么事了吗！",
      "比起那个，大海真不得了啊！",
      "是你说要帮忙找我才跟过来的…",
      "尾狗刀～在吗～！我带伴手礼来啰！",
      "现在的你好说话多了，还真帮了大忙。",
      "他是个对什么事都怕麻烦，令人火大的家伙。"
    ],
    "warn": [
      "肚子好饿！",
      "去买蛋糕吧！",
      "我要吃饭，吃饭！",
      "去吃一些好吃的吧！",
      "诶，这个蛋糕是你做的吗？",
      "所以说，赶紧来吃早餐吧。",
      "毕竟，这里的鱼超级好吃！",
      "但在那之前，先要填饱肚子！",
      "过年有太多好吃的了都挑花眼了！",
      "肚子也填饱了，接下来去玩点什么吧！"
    ]
  },
  "u106301": {
    "bill": [
      "成功了！",
      "好、好厉害…",
      "虽然很开心…",
      "有点幸福的梦…",
      "……成功了吗！？",
      "太……太好了～！",
      "嗯，绝对会很开心！",
      "好开心只要和你在一起…",
      "没再追来了吧……？……太好了。",
      "能和佑树一起来这里，我超高兴的！",
      "呵呵，虽然只是做梦，不过很开心呢。",
      "无论是风还是水还是绿意，都最喜欢了。"
    ],
    "approval": [
      "不会吧！",
      "耶嘿嘿，谢谢。",
      "今天谢谢你啰。",
      "真、真的可以吗！",
      "这样、真的可以吗…",
      "谢谢你，我很高兴。",
      "所以，所以拜托你了！",
      "能请你带我去兰德索尔吗！",
      "方便的话，能请你帮我导览吗…",
      "但如果是佑树的请求，我会努力的！"
    ],
    "failure": [
      "对不起！",
      "啊，对不起。",
      "那里不行摸！",
      "不、不行啦！",
      "唔，不行不行。",
      "啊，嗯，抱歉喔？",
      "不，我可不能放弃呢。",
      "凭我是没办法成功的吗…",
      "我无法完全相信我会射中。",
      "不，抱歉，光用说的很难懂吧…",
      "去参加森林守卫的测验，挑战失败…"
    ],
    "idle": [
      "但是今天…",
      "我在工作中哦！",
      "总觉得我一直在…",
      "最近我一直很开心！",
      "剩下的部分也加油吧！",
      "我今天要买成熟的衣服…",
      "在今天一天内，我可是…",
      "这是不是说明我长大了呢？",
      "我不能一直垂头丧气，对吧。",
      "多亏了佑树，我打起精神了！",
      "真抱歉，今天让你一直陪著我。",
      "明明我一直很想见到萝莎丽亚的…",
      "最近我在弓术练习上有点偷懒了…",
      "在等待下次见面时，总觉得很漫长…",
      "下次见面的时候，再次一起去那里吧…",
      "等等再去委托人那边报告完就结束了呢！",
      "因为我从以前就一直听说测验非常困难。",
      "但是，来到这里之后好像稍微打起精神了！",
      "的确，如果佑树会使用弓箭我也比较放心呢！"
    ],
    "click": [
      "早上好！",
      "到底是怎么了？",
      "奇怪，怎么回事？",
      "刚刚什么事都没发生！",
      "怎么回事呢，你刚才说的…",
      "那、那个啊，这，呃…",
      "不、不是这样的，那、那个──！",
      "佑树，那个，这位是我打工时的前辈……",
      "已经要上场了吗！？那、那个……欢迎回家～"
    ],
    "warn": [
      "蛋、蛋糕！",
      "哇，好好吃！",
      "变得好吃吧～♪",
      "享用蛋糕和水果吧！",
      "也会做很多的点心…",
      "我去摘好吃的水果！",
      "为、为什么我在喂佑树吃松饼呢！"
    ]
  },
  "u106401": {
    "bill": [
      "我好高兴…",
      "哇，好厉害…",
      "不过，这也不错。",
      "那样就太好了……",
      "这样啊，太好了……",
      "成功了！咦、咦咦……？",
      "要是你也这么想，我会更开心。",
      "能够照自己的意思溜冰很快乐喔。",
      "太好了！看来你们两位都平安无事……",
      "能和大家再一起来参拜，我觉得好开心…"
    ],
    "approval": [
      "谢谢你…",
      "不会吧……",
      "谢谢你，佑树。",
      "呵呵，应该不会吧。",
      "帮帮忙～帮帮忙～♪",
      "大家，再次谢谢你们。",
      "突然变得非常在意这一点…",
      "婆婆也要小心！非常谢谢您！",
      "佑树……！？你怎么会在这里！？",
      "没想到，你居然会像这样选择了我…",
      "所以，信封能不能先放在我们这里呢？",
      "谢……谢谢……但大家不必勉强自己喔。"
    ],
    "failure": [
      "不行吗？",
      "糟糕了 又来",
      "不可以放弃……",
      "啊唔，不行不行…",
      "果然这样下去不行呢。",
      "不过，我果然无法接受。",
      "一直以为无法再回来这里了。",
      "啊，糟糕！速度太快，回避不了！",
      "糟糕。你等一下，我现在就叫人……",
      "居然在这种时候！？不行，立足点……！",
      "是我无论如何都无法放弃才引发的事件…"
    ],
    "idle": [
      "怎么样？",
      "准备好了吗？",
      "任性地要你陪我…",
      "所以，我要加油！",
      "我问你，你觉得如何？",
      "好的。大家一起，走吧！",
      "我从刚才就一直在跑步…",
      "不过，现在我稍微放心了。",
      "有件事，我一直有点在意。",
      "在梦里，我和重要的人在一起。",
      "我一直试著尽量不去想哥哥的事。",
      "你也一样，偶尔一起来读读书如何？",
      "好像也会平白叫人担心，还是算了吧。",
      "如果这个状态，和我复活前一样的话。",
      "不用担心，你也会马上就学会怎么溜的。",
      "不……不要……！大家，大家也一起……！"
    ],
    "click": [
      "怎么了？",
      "那个，佑树。",
      "那个魔法是……",
      "那、那个人是……！",
      "即便如此，那个时候…",
      "虽然他叫我别放在心上…",
      "那个，这件事的话，很抱歉。",
      "那个，我只是在想点事情而已。",
      "怎么回事，总觉得有股诡异的气息…",
      "那、那个，我不是在Cosplay…",
      "那个……通讯魔法有办法做到这件事吗？"
    ],
    "warn": [
      "好吃吗？",
      "好好吃～♪",
      "好好吃喔～♪",
      "嗯！很好吃喔♪",
      "又、又要吃东西…",
      "听说你负责做蛋糕。",
      "啊呣♪呣咕♪这个也好好吃♪",
      "不，是在吃到下毒的料理时…",
      "啊呣♪啊呣♪嗯～好好吃～♪",
      "到时候，你也可以烤蛋糕给我吗？",
      "蛋糕里没有加魔物和昆虫之类的吧？"
    ]
  },
  "u106501": {
    "bill": [
      "不错呢！",
      "我赢了──！",
      "感觉安心下来了。",
      "嗯，好像有点高兴？",
      "很高兴有你这个死党。",
      "感觉你是想让我变可爱？",
      "你找到的店似乎很不错嘛。",
      "你这样 可真是让我高兴啊！",
      "难道说学长，你觉得我是可爱类型的？",
      "之后要是再被缠上，逃来这边好像不错…",
      "那家伙，脚程还真快呢……干得不错嘛！"
    ],
    "approval": [
      "拜托啰！",
      "这怎么可能！",
      "帮我带路吧！",
      "周遭突然变亮…",
      "谢谢你啦，大哥。",
      "那还真是谢谢夸奖了。",
      "晚点再拜托老大赔偿吧。",
      "欸，让我来帮忙吧，你的打工。",
      "太专心聊天，没想到已经这么晚了。",
      "光是你有心想帮忙，就让我很开心了。",
      "我们有事情要办，麻烦你打开时光隧道。"
    ],
    "failure": [
      "真抱歉。",
      "刚才很抱歉。",
      "瞒著你真抱歉。",
      "抱歉，你说得对。",
      "抱歉抱歉，等一下啦…",
      "糟糕，有点兴奋起来了…",
      "啊，她可能会气到不行吧。",
      "不行了，一去想像就更想吃了…",
      "那样做才没办法面对自己的行为…",
      "发挥力量太痛快了，我没办法停手…",
      "但这令人无法忘记，充满怀念的空气。",
      "可恶，没办法正常呼吸，而且还站不稳…"
    ],
    "idle": [
      "怎么样？",
      "工作就是工作。",
      "大哥他在担心我？",
      "好了，你也来试试。",
      "哈哈，没关系没关系。",
      "喂，和我玩吧别担心啊。",
      "说说而已，开玩笑的啦。",
      "今天就请多指教啰。靠你啰。",
      "难得有机会，你来练剑如何？",
      "啊～记得好像是说工作忙碌吧。",
      "欸，这整个到底是什么情况啊？",
      "那么今天就和死党尽情地休息吧！",
      "……别客气。好了，快进屋休息吧。",
      "和你在一起，感觉时间过得特别快。",
      "这次不要只是看著，上前一起战斗吧。",
      "虽然拿到了报酬，但感觉比平常更累呀…",
      "咦～。不过啊，老大。他能在海上工作吗？",
      "直到现在都还是随意地挥拳，总是让人受伤。",
      "我会不客气地依赖你的，你可要做好准备啊！",
      "这个时候就要来做打架的练习，也就是练武！"
    ],
    "click": [
      "什么事？",
      "先不管那个了。",
      "我到底是怎么了！",
      "那个，你现在有空吗？",
      "不，我并不是想说那个…",
      "真稀奇啊。发生什么事了吗？",
      "但我也跟那个新手骑士差不多。",
      "不，那个……两位都好久不见了。",
      "……你们是怎么啦？发生什么事了吗？",
      "那个解放的力量，耗能到底是有夸张啊。"
    ],
    "warn": [
      "真美味！",
      "很好吃对吧？",
      "回到镇上吃饭吧。",
      "感觉肚子好像饿了！",
      "我正好肚子饿了呢！",
      "这里的可丽饼，很好吃喔？",
      "填饱肚子之后和我去玩吧！",
      "要不要去吃个肉包转换心情啊？",
      "果然思考完后，一定要吃甜食啦！",
      "我再去睡一下，直到肚子饿为止吧。",
      "如果有打赢再吃的话，应该会更好吃吧。",
      "最近看着他，不知为何觉得好像很好吃…"
    ]
  },
  "u106601": {
    "bill": [
      "太好了…",
      "太好了──！",
      "好厉害的力量啊…",
      "两个姿势都很可爱？",
      "我成功了，必杀、技…",
      "看我高兴，你也很开心？",
      "变成玩偶后也还是这么可爱…",
      "那的确也是不错的方法，可是…",
      "你就尽管摇著尾巴高兴吧，小哥！",
      "顺利逃出来后，就要来确认宝物啰。",
      "太棒了……我，终于成为神啦────！"
    ],
    "approval": [
      "真的吗？",
      "怎么会这样…",
      "突然那么大声…",
      "我突然没有力气了…",
      "在、在这种地方竟然！",
      "没想到竟然会这么鲁莽！",
      "要说我不害怕，那是骗人的…",
      "谢谢你至今为止对我的照顾…",
      "不过礼物我就心怀感激地收下了…",
      "哎呀，现在可不是说这种话的时候！",
      "拜托了，我已经把所有钱都投进去了…",
      "好了，小哥也别呆站在那里，快来帮忙！"
    ],
    "failure": [
      "不行吗？",
      "啊，糟糕！",
      "真拿你没办法…",
      "不甘心到了极点！",
      "我搞砸了啊啊啊啊～！",
      "我是绝对不会放弃的…",
      "不过算了，这也没办法。",
      "真对不起，给你们添麻烦了…",
      "仅仅是一、两次的失败算什么！",
      "既然小哥这样拜托那就没办法了！",
      "就这样，小哥你可别冒失搞砸了喔！",
      "要是地盘被心怀不轨的人盯上就糟糕了。"
    ],
    "idle": [
      "今天是…",
      "是又怎么样？",
      "我也陪你一起吧。",
      "小哥你也想读看看？",
      "真是天衣无缝的计划！",
      "有件好事要告诉你哦。",
      "我们一起去听演唱会吧！",
      "我的工作是守护这个地方。",
      "总之，先观察店里的情况。",
      "话说，小哥你吃的是什么啊？",
      "为什么路过的人也一起加入了！",
      "干脆，让小哥陷入危险怎么样？",
      "所以增加点人一起去，也不坏嘛。",
      "好，我们这次就照著这个计划走吧！",
      "从不会被发现的地方开始，慢慢来…",
      "小哥你也是吧，其实你心里也是觉得我──",
      "那就迅速地一枝枝折断，完成这份工作吧。",
      "总而言之，我今天已经不想和任何人说话了。",
      "嗯嗯，你按得挺好的。下次交易就交给你啦。"
    ],
    "click": [
      "那个是…",
      "那、那个……",
      "那个肌肉混蛋…",
      "欢、欢迎光临―……",
      "要说出去啊！那个笨蛋！",
      "况且那个女生也在等他啊…",
      "咿！？这这这、这是怎么回事！？",
      "要想办法做掉那个上了年纪的老大…",
      "我身边就只有那个总是嘻嘻笑的阿姨啊！",
      "你好好地把我工作的样子牢记在脑海中吧！",
      "发、发生了什么事……状况简直乱七八糟……"
    ],
    "warn": [
      "好好吃！",
      "真是美味…",
      "要来请你吃饭！",
      "一定超级好吃的啊！",
      "而且这个蛋糕的大小！",
      "我的尾巴一点都不好吃哦？",
      "怀、怀旧点心店的老太婆！",
      "我肚子饿了，去吃点东西吧。",
      "就算夸奖我，我也只会给你点心啦！",
      "身为一个老大，不吃饭就无法战斗！",
      "可以获得喜欢的怀旧点心当作报酬喔！",
      "那我特别地送你一次请我吃饭的权利吧！"
    ]
  },
  "u106701": {
    "bill": [
      "好可爱♪",
      "但很开心呢。",
      "超级可爱的唷～♪",
      "这挺让人开心的呢♪",
      "你光是看着就满足了吗？",
      "很高兴你也能乐在其中～♪",
      "呵呵，不错的反应呢～不过……",
      "哈啰～♪你们两位似乎过得不错呢～",
      "而且，这种工作说不定也满开心的♪",
      "我也觉得和你一起画漫画很开心喔☆…",
      "如果你觉得适合我，那我会很高兴的♪",
      "──她肯定是在想这种可爱的事情吧～♪"
    ],
    "approval": [
      "可以吗？",
      "等一下我想请你…",
      "你干嘛这么惊讶呢？",
      "居然在这里见到你～♪",
      "我拜托她们其他工作了喔？",
      "请帮我把这件衣服包起来～！",
      "哎呀。公主陛下真是仁慈呀──",
      "还真出人意外，我竟然会觉得苦恼。",
      "……！真的吗～？不会太有气势吗～？",
      "今天想请你帮这边这些图全部涂上底色。"
    ],
    "failure": [
      "真遗憾～！",
      "抱歉稍等一下喔。",
      "啊哈哈，抱歉抱歉。",
      "但那却是我无法插手的事。",
      "啊～真是的～脑袋无法顺利运转。",
      "所以很抱歉，我想我不方便帮忙。",
      "……很遗憾，似乎没有这个时间喔～？",
      "或者说刚复活不久，无法太过勉强自己。",
      "真糟糕～这种话明明别说出来比较好的。",
      "抱歉呢，一不小心就说了像威胁般的话。"
    ],
    "idle": [
      "放心吧♪",
      "觉得如何？",
      "你也累了吧？",
      "呀齁──辛苦了～",
      "对了，你想怎么回去？",
      "所以我为此做了准备。",
      "现在是短暂的休息时间。",
      "这样啊，日常也很重要是吗。",
      "我得先做好能做的准备才行呢…",
      "告诉我你想要多少☆明年、后年…",
      "这种情况，也是我所期待的状态喔♪",
      "啊，现在不是吵吵闹闹聊天的时候。",
      "她无论做什么，看起来总是乐在其中。",
      "跟我们三人不一样，她准备的特别角色…",
      "要是碰到不懂的地方尽管发问没关系喔？",
      "对了对了，为了保险起见，我先告诉你们…",
      "脚的影子跟地板颜色是不是混合在一起了？",
      "希望下次有机会可以好好地向你赔罪和道谢☆"
    ],
    "click": [
      "怎么了？",
      "好久不见～♪",
      "呵呵♪吓到了吗～？",
      "我还没自我介绍吧？",
      "啊，看来你起来了呢，早安♪",
      "我呀，经常会去参加那个活动♪",
      "嗯……好了，就选那个吧？嘿咻！",
      "差点忘了～得先确认那个祭坛才行呢。"
    ],
    "warn": [
      "好吃吗？",
      "穿着和服的时候，吃饭要适量…",
      "这个嘛～……嚼嚼……吃饱很重要呢～",
      "来，请用～这是杯能够生津止渴的饮料。",
      "呵呵，好厉害喔～♪肚子都不会撑破吗～？",
      "去便利商店买个便当后，回去继续骇客好了☆",
      "我昨天所喝的饮品，具有远超过我耐受力的力量。"
    ]
  },
  "u106801": {
    "bill": [
      "哦，不错嘛！",
      "挺开心的是吗…",
      "也挺不错的呢……",
      "很有精神，真不错。",
      "传送魔法，运作顺利。",
      "没错，我有个不错的打工…",
      "不过自学就能做出来很厉害啊…",
      "顺利的话，或许能为塔本身除错。",
      "看你似乎没放松戒备，我就安心了。",
      "呼，有在夏威夷学过真是太好了～！",
      "我开心到现在就想马上办场派对了呢。",
      "话又说回来，你平安无事真的是太好了。"
    ],
    "approval": [
      "谢谢你！",
      "哎呀，少年！",
      "谢谢你为我担心。",
      "谢啦，少年，换手啰！",
      "哎呀，聪明得太吓人了。",
      "我有点事情想拜托你啦。",
      "少年，谢谢你奉陪到最后！",
      "少年，你能帮我拿一下食材吗？",
      "但，在那之前，想请你们配合一下。",
      "我我──我想进来──！打扰了──！",
      "少年居然在这种时间来，还是第一次吧？"
    ],
    "failure": [
      "抱歉呢。",
      "好不甘心！",
      "果然不行吗？",
      "已经无法回头…",
      "就像是个害怕寂寞",
      "人的可能性无法预测呢。",
      "或是无法度过流水的问题？",
      "当然没事啦，让你担心了呢。",
      "使得她绝对无法超越自己的极限。",
      "遇到无法理解的东西就要彻底理解！",
      "如果这个不行的话，你要怎么抱怨都行！",
      "事情就是这样，少年，抱歉让你担心了。"
    ],
    "idle": [
      "怎么样？",
      "感觉如何？",
      "……大家一起？",
      "不用那么担心啦。",
      "对了，效果如何啊？",
      "她现在也并非巅峰状态。",
      "等等也会有报告送过来。",
      "这样一来作战计划有两个。",
      "分析完毕下次合成一下吧♪",
      "对了，可丽饼的味道如何呢？",
      "我不会废话太多的啦，放心吧。",
      "话说这孩子，还是小学生没错吧？",
      "少年打从一开始就不曾担心过呢。",
      "好，少年，一起咬紧牙关撑过去吧！",
      "正因为是你，我才能放心托付给你的。",
      "想要从旁阻挠使计划崩溃，也非不可能。",
      "你真的很温柔呢，从那时候起就一直是…",
      "毕竟，目前还不晓得万一消失会变成如何。",
      "为什么啊～！？一起做好多游戏放进去嘛～！"
    ],
    "click": [
      "怎么了？",
      "嗨，好久不见～",
      "我就是在找那个！",
      "啊，不是，那个啊。",
      "是的。就是那个难不成。",
      "占据空间中心的那个球体…",
      "……少年他没有那个意愿吧？",
      "……发生了什么事吗？跟我说说吧。",
      "就像那个少年一样，让他人展露笑容。",
      "在那个世界发生的任何事情都不是你的责任。"
    ],
    "warn": [
      "吃得下可丽饼吗？",
      "应该做得很好吃哦。",
      "啊，你肚子饿了啊？",
      "我问你，你要不要吃可丽饼啊？",
      "我做了可丽饼当员工餐，要吃吗？",
      "告诉我还有什么其他好吃的魔物！",
      "本店推出的新口味是魔物可丽饼～！",
      "待会就有好吃的可丽饼等你享用啰♪",
      "是以可丽饼皮包覆的奶油口味可乐饼！",
      "让您久等了。这是抹茶红豆奶油口味！",
      "每吃一顿饭都能感受到饮食的重要性呢♪"
    ]
  },
  "u106901": {
    "bill": [
      "不错呢。",
      "我赢了…",
      "赢了喔。",
      "我可爱的你",
      "做得不错，你。",
      "那么，高兴吧。",
      "你为什么会感到满足呢？",
      "时机点我认为还挺不错的。",
      "总是将美好的理想挂在嘴边。",
      "我刚才的确是觉得那么做也不错呢？",
      "如此可爱的诺维姆，如此可怜的诺维姆。",
      "堂堂的弑神英雄，会满足于这样的结果？"
    ],
    "approval": [
      "哎呀呀？",
      "哎呀，是吗？",
      "竟然能瞒过我。",
      "竟然敢对著我说这种话。",
      "尽是些臭小鬼的屁话。……哎呀？",
      "居然能让我满意，你还挺了不起的…",
      "竟然擅自把这个世界破坏成这副德性。"
    ],
    "failure": [
      "真遗憾。",
      "还是难过?",
      "无法理解呢。",
      "我无法原谅…",
      "很遗憾，是全部。",
      "然而很遗憾，克莉丝…",
      "我们是无法相互理解的。",
      "那边的世界无法拯救我。",
      "还是说你任何一方都不想放弃？",
      "…………你还是，不肯放弃呢。",
      "话说还真遗憾，世界竟然还没毁灭。"
    ],
    "idle": [
      "没关系。",
      "啊，对了。",
      "说说看吧。",
      "──哦，对了。",
      "我就告诉你们一件事…",
      "我对你已经是好话说尽…",
      "就连你也问我天气怎么样？",
      "可你也只能使用那种手段。",
      "然而，就算是那样又如何？",
      "你只会一直逃避问题，真无趣。",
      "但她无论处境如何依旧很嚣张呢…",
      "不论如何，现在密涅瓦下落不明…",
      "到头来，你也是个只能独善其身的人。",
      "准备往城里过来的大型魔像被破坏了…",
      "你也一起笑什么？你这人真奇怪。",
      "这里的人是不是把我当做天气预报员了？"
    ],
    "click": [
      "怎么了？",
      "怎么回事！",
      "没错，我的名字。",
      "之前的事？什么事？",
      "那个，便是这么一回事唷。",
      "我将会成为那个世界的神。",
      "那个女的，她把我幽禁起来，鄙视我…",
      "之前的开发列表中有这种怪物存在吗？",
      "欢迎来到我的兰德索尔城尤丝蒂亚娜公主"
    ],
    "warn": [
      "一起来吃饭吧。",
      "结出了何等美味的果实啊",
      "很好吃的哦 是我们自己收割去壳的",
      "意外中的意外，看来是相当的美味呢。",
      "甜的辣的都无所谓只要不是咸饭团就行",
      "是让我可以美味地享用的，最高级的粮食唷。",
      "是让我可以美味地享用的，最高级的饲料唷。",
      "也是呢……我肚子也饿了。总而言之，先来用餐吧。"
    ]
  },
  "u107101": {
    "bill": [
      "太棒了。",
      "我很高兴喔。",
      "更新的内容还不错。",
      "别一副开心的表情。",
      "你就开开心心地收下吧！",
      "我觉得这个想法也不错呢。",
      "能够唤醒本能，品位不错嘛♪",
      "别看我这样，我的家世还不错。",
      "看到别人高兴的表情也不赖啊…",
      "我这个人，到底要怎样才能满足呢。",
      "果然被称赞是独一无二的感觉真好啊！",
      "若全员都能顺利会合，便即刻乘船出发…"
    ],
    "approval": [
      "打扰了。",
      "心怀感激吧。",
      "哎呀！这下糟了☆",
      "你就尽管感谢我吧。",
      "竟然能躲过我的攻击。",
      "我怎么可能轻易地被击倒。",
      "干嘛露出一副很意外的表情。",
      "说不定尝试看看会意外地开心？",
      "谢谢你陪我度过愉快的时间，佑树…",
      "我本来是打算让小子帮忙才联络你的…",
      "被看扁了呢。竟然还想对我们手下留情。",
      "居然能改变天气，就算是魔法也不可能。"
    ],
    "failure": [
      "抱歉啊小子。",
      "现在已经来不及了。",
      "真是糟糕的时间点呢。",
      "虽然很麻烦，但没办法。",
      "总感觉，出乎意料地寂寞。",
      "还是说要放弃，在这里投降吗？",
      "我寂寞起来，会变得有些肉麻。",
      "就这样不小心手滑也是没办法的。",
      "逝去的时间无法停止，也无法回溯。",
      "很遗憾，我没有兴趣去感受那种东西。",
      "也就是说，我的能力无法通用于自身吗。"
    ],
    "idle": [
      "怎么样？",
      "用不著担心。",
      "这样的话如何？",
      "我们又见面了呢。",
      "小子你也很懂嘛！",
      "有必要说明一下呢。",
      "下次再来玩吧，佑树♪",
      "我说小子你也太悠哉了吧。",
      "在你眼中，我看起来如何？",
      "决定了，下次我要竞选议员。",
      "算好时机就一起上吧，隔壁的！",
      "这次的战术，下次不会再管用了！",
      "现在要担心倦怠，似乎有点太早了。",
      "似乎只有一起跨越难关后才能看到呢。",
      "既然丧失记忆了，那我说比试你也不懂吧？",
      "不过话说回来还真是的，你刚刚帮了倒忙啊。"
    ],
    "click": [
      "你叫我？",
      "嗨～好久不见…",
      "小子也醒来了啊。",
      "那个不知道是什么呢。",
      "就算让那个大叔发下这种誓…",
      "怎么了 怎么了 闷闷不乐的?",
      "没错，那个就是我成立的组织呢。",
      "这次又是怎么了？铃铛的声音……？",
      "不过，对那个晶来说，也是马耳东风吧。",
      "那个发达的肌肉，力气比看起来还要更强呢。"
    ],
    "warn": [
      "便当OK。",
      "有那么好吃吗？",
      "布丁这个想法很好。",
      "亲手制作的蛋糕也不错。",
      "这不是小子你的点心吗？",
      "先洗澡、先吃饭、还是先──！",
      "──对了，另外，我还做了便当。",
      "放心吧！我保证味道一定很好吃。",
      "如果你不介意，就带这便当出门吧。",
      "是啊。好吃到我都不禁想拔剑了呢！"
    ]
  },
  "u109201": {
    "bill": [
      "太棒了！",
      "呼，太好了…",
      "哇，这个好可爱！",
      "就能够顺利进行吗？",
      "这样的表情也很可爱呢♪",
      "可我就是有这么开心哦！",
      "感觉好幸福啊——我说啊！",
      "这边世界的技术真的好厉害！",
      "这份快乐是魔法也实现不了的！",
      "呼～果然还是待在陆地让人安心。",
      "我也觉得，和大家一起学习比较开心…",
      "如果拿给你看的话，你应该会很高兴吧…"
    ],
    "approval": [
      "谢谢你！",
      "欸嘿嘿，谢谢。",
      "佑树，谢谢你…",
      "那就拜托你了。",
      "我也非常感谢你！",
      "嗯。大家，谢谢你们！",
      "谢谢你一直陪在我身边。",
      "你要去练习魔法了吗？",
      "能打扰一下吗，我有件事想问你。"
    ],
    "failure": [
      "真遗憾…",
      "呜呜，对不起…",
      "虽然很不甘心…",
      "嗯。不行吗……？",
      "但只能放弃了对吧。",
      "今天真的很对不起！",
      "不行不行，不能愁眉苦脸！",
      "抱歉，我又一个人自说自话了…",
      "没办法啊，我实在是太高兴了嘛！",
      "嗯～不行。只能隐约察觉一点气息……",
      "的确……我们刚刚根本无法配合战斗……"
    ],
    "idle": [
      "最近也…",
      "我会加油的！",
      "下午也要加油哦！",
      "可以陪我到最后吗？",
      "今天要做些什么呢…",
      "你也试着学一学魔法吧？",
      "今天是不是应该就这样收手啊…",
      "我看看～今天要接下哪个委托呢？",
      "我想和你一起去不同的地方看看。",
      "对了，我现在就去跟大家炫耀一番！",
      "我刚刚和你一起看了兰德索尔的朝阳。",
      "总是跑去找她聊天，一起度过两人时光。",
      "嗯！而且我们现在是一起组队的工作伙伴唷！"
    ],
    "click": [
      "早上好。",
      "还真是有点吓到我呢！",
      "那个我应该就有办法了！",
      "没～事，什么事也没有♪",
      "该不会，是想要吓我一跳？",
      "我们也向那个人学习，去打工吧！",
      "咦！？那个，欸？这里是……！？",
      "看着你的笑容，我就觉得非常安心…"
    ],
    "warn": [
      "肚子饿了呢…",
      "待会一起喝茶吧？",
      "你有好好吃午饭吗？",
      "美丽的景色和好吃的菜肴！",
      "好想喝茶呀～不如一起吧？",
      "远足的时候，还做了奇怪的点心…",
      "我要做超～多丰盛又美味的鱼料理！",
      "嗯，谢谢你！吃得好饱啊。",
      "咦。刚才肚子叫的声音……该不会是你？",
      "那么，就尽全力来欣赏这个蛋糕， 然后认真地吃掉吧！"
    ]
  },
  "u109301": {
    "bill": [
      "太棒了！",
      "好厉害…",
      "露的帽子可爱吗？",
      "朋友好多露很高兴♪",
      "你真的好厉害！",
      "做很多开心的事情吧！",
      "欸嘿嘿，这种感觉真不错。",
      "朋友变多了，露好开心啊！",
      "太、太好了！！大获全胜！！！！",
      "成、成功了！露很努力了！！",
      "才没有那种事，每天都过得超级快乐的！",
      "饭菜真好吃这里真是个好地方露好幸福！"
    ],
    "approval": [
      "真的吗！",
      "哎呀呀～…",
      "谢谢你的协助！",
      "怎么会到这种地方…",
      "怎么会有这种东西…",
      "谢谢阿姨为我们带路！",
      "请你帮助露，拜托你！",
      "求你了，能不能想点办法！",
      "咿咿咿咿！快救救露────！",
      "要是不帮忙，露很可能就再也回不去了！"
    ],
    "failure": [
      "不行了…",
      "没办法…",
      "果然不行吗。",
      "不、不行～！",
      "对不起～～～～！",
      "这下子只好放弃了…",
      "对啊，那可就糟糕了。",
      "糟糕，总觉得好像会上瘾。",
      "真是的，真拿你没办法耶！",
      "哼哼，外行人就是这样，真叫人没办法。",
      "那些痛苦的回忆，露一点都不想再经历了！",
      "呜呜呜，痛痛痛……露没事，但是要送给大家的礼物！？"
    ],
    "idle": [
      "一起学习！",
      "尽管放心～！",
      "算了没关系！",
      "今天是露的生…",
      "诶嘿嘿……因为今天",
      "偷偷地告诉露吧……！",
      "希望你能多陪露一起玩♪",
      "话说回来，大家在哪里呢？",
      "你今天会陪露大玩特玩对吧！",
      "因为今天 是你宠爱露的日子！",
      "阿姨，你可以告诉露回去的路吗～！",
      "马上就跟平常一样走散了，怎么办…",
      "所以，你也要和露一起 吃蛋糕哦！",
      "事到如今，你得跟露一起想办法解决！",
      "状态好的时候能打出一万次以上直拳哦！",
      "哦哦！是昨天指路的大姊姊！你也好～！",
      "你不用担心，尽管放心跟著露一路走就行了！",
      "我会一直向你撒娇的， 请做好心理准备哦！"
    ],
    "click": [
      "这个和那个然后…",
      "另一边那个也想要！",
      "嗯？什么事？",
      "请问！露要做什么呢？",
      "果然果然，是那个吗！",
      "露就在等你这句话呢！",
      "那个，稍微听一下好吗。",
      "那个只是普通的坑洞而已…",
      "是我们之前没打倒的那个巨灵！？",
      "是的，就是那个。岩石的缝隙……",
      "请问，只要找到核心，事情就结束了吗？"
    ],
    "warn": [
      "肚子饿了…",
      "咯～吃得好饱～♪",
      "唔哇～有一大堆点心！",
      "那边那个好像也很好吃！",
      "回去之后开点心派对吧～！",
      "但是，肚子果然还是会饿呢。",
      "这里就是佑树喜欢的点心店吗？",
      "即使没有点心，内心却充满喜悦呢。",
      "露想要的明明就只有吃不完的零食！",
      "唔嗯？这个是……看起来很好吃的糖果！",
      "哼哼哼，你可别小看露喜欢点心的程度！"
    ]
  },
  "u109401": {
    "bill": [
      "哇，好棒…",
      "佑树，真厉害。",
      "感到快乐的东西。",
      "这样就能安心了……？",
      "这样的表情也很可爱呢♪",
      "呵呵……你看起来很开心。",
      "连在一旁的我都变得开心了……",
      "没、没有你们想像中那么厉害喔？",
      "呵呵太、太可爱了我拿着不合适吧…",
      "如果也给你看看的话你会高兴吗，呵呵",
      "这些快乐的时光全都是你让我体会到的。",
      "如果拿给你看的话，你应该会很高兴吧…"
    ],
    "approval": [
      "真的吗？",
      "非常谢谢你。",
      "我怎么会寂寞！",
      "没想到你竟然会记得…",
      "没想到居然又被转移了…",
      "拜托，请助我一臂之力…",
      "抱歉，突然这样拜托你。",
      "你要去练习魔法了吗？",
      "……突然跑过来，吓到她了啦。",
      "因为实在没想到你会记得这件事。",
      "突然眼前事物都绽放出耀眼的光芒似地。"
    ],
    "failure": [
      "对不起。",
      "真是糟糕…",
      "这样不行呢。",
      "对、对不起。",
      "对不起，谢谢你。",
      "……抱歉。但是……",
      "一切都被我搞砸了。",
      "我没办法做到像你那样。",
      "被你丢下，让我感到有点寂寞。",
      "呀！？我就说尾巴是真的不行啦～！",
      "明明应该是我去帮忙的，对不起了。",
      "呀啊啊！？不、不行，尾巴不能摸啦！？"
    ],
    "idle": [
      "最近也…",
      "我们一起去吧？",
      "陪我一起弹奏钢琴。",
      "大家总是在担心我。",
      "呼……两位都辛苦了。",
      "我们也能跟你一起去吗？",
      "所以，也带我一起走吧！",
      "从刚才一直在看魔导书…",
      "直到在学院遇见你之前，一直…",
      "要做些什么好呢♪",
      "你总是陪伴在独自一人的我身边…",
      "我想和你一起去不同的地方看看。",
      "一、一起？可是我对唱歌有点……",
      "你也是受人所托才留在这里的对吧？",
      "佑树，你可以的话，要不要一起来呢？",
      "作为谢礼，我想跟她们说说这里的所见。",
      "今天早上，我出去散步了哦！",
      "但是如果是和你一起，应该能想到什么办法…"
    ],
    "click": [
      "早上好。",
      "那个，佑树。",
      "发生了什么事？",
      "……？怎么了吗？",
      "……！那个人……！",
      "那、那个……能打扰一下吗？",
      "我们也向那个人学习，去打工吧！",
      "……咦！？那个，该不会……！！",
      "看着你的笑容，我就觉得非常安心…",
      "刚才你跟我说，叫我暂时不能进到育幼院里。"
    ],
    "warn": [
      "这蛋糕……",
      "好、好美味！",
      "肚子饿了呢…",
      "……的确很好吃。",
      "那个，非常好吃喔。",
      "肚、肚子饿是刚才的事啦！",
      "现在只是来帮小朋友们拿点心而已…",
      "和食材原貌截然不同，看起来非常美味呢……",
      "…………从没看过的料理。这个真的可以吃吗……",
      "总觉得让人心平气和虽然学院食堂的午餐很好吃…"
    ]
  },
  "u109701": {
    "bill": [
      "好厉害啊。",
      "你果然很厉害。",
      "总觉得有些开心。",
      "在海边嬉戏的你，好可爱……",
      "虽然很高兴能受到这样的夸奖…",
      "那样子你也会很高兴的吧！",
      "能收到你们的邀请，我就很高兴了。",
      "是的。你没有受伤，真是太好了。",
      "真的在这里呢……！能找到真是太好了！",
      "似乎是呢。不过，人没事真的太好了……",
      "请让雷姆一起守护海边的安心与安全吧。"
    ],
    "approval": [
      "谢谢您！",
      "请你教教雷姆。",
      "突然跑起来很危险的。",
      "居、居然会这么开心…",
      "您早前说的事情是真的吗？",
      "突然这样跑起来会跌倒的！",
      "所以，谢谢你今天邀雷姆来。",
      "好的。谢谢你！……啊，但是……",
      "冲上去的人竟然停在半空中？",
      "如果还有时间的话，雷姆会再来帮忙的。"
    ],
    "failure": [
      "搞砸了。",
      "这可不行！",
      "这可不行呢。",
      "明明还不想放弃…",
      "不先让身体休息不行啊。",
      "只是，还是会感到抱歉…",
      "那都是雷姆无法想像的事情。",
      "女孩子无法破坏这棵倒下的树木？",
      "那个，那样应该就没办法巡逻了吧？",
      "居然会失去记忆，雷姆实在无法想像。",
      "只要一度成为魔女教徒的人就无法……",
      "啊，很抱歉这么突然……不小心就慌了。"
    ],
    "idle": [
      "如何呢…",
      "你觉得如何呢？",
      "送货的工作，是吗？",
      "──不需要担心雷姆！",
      "话说回来，吓了我一跳。",
      "互相帮助，一起谈论未来…",
      "下海前的准备运动做足了吗？",
      "工作的部分就请交给雷姆吧。",
      "请你放心，继续尽情玩乐吧。",
      "姐姐抛下女仆的工作，正在休息？",
      "那么，准备开始。预～备……跑！",
      "请把照顾起居的工作交给雷姆吧。",
      "雷姆也想练习今天学会的夏日美食啊。",
      "下次雷姆会冷静地用你教的方式做做看。",
      "总之，我们就先去那边的店里休息一下吧。",
      "他们偶尔会偷偷跑进来，在这里面玩的样子。",
      "但是这个城镇的各位平时总是对我照顾有加。"
    ],
    "click": [
      "怎么了吗？",
      "怎么了，姊姊？",
      "请问，负责人在吗？",
      "……那个，老实说，感觉很兴奋。",
      "那个，请稍微冷静一点。你是……？",
      "请问，那个工作雷姆也可以一起去吗？",
      "巨大的……魔兽……！那个姿态是！？",
      "是的，好久不见。两位今天是有什么事吗？"
    ],
    "warn": [
      "真美味！",
      "请喝水。",
      "雷姆来做一个蛋糕庆祝吧。",
      "如果饿著肚子，感觉会越来越不安。",
      "即使是热带夜睡觉时也请注意别让肚子受凉哦",
      "不过幸好，城镇里的人们都很喜欢魔物点心。",
      "疲劳的身体，最需要用美味的食物来补充营养啊。",
      "要是吃点暖呼呼的食物，说不定大家也会平静下来。",
      "作为替代……啊，这个是……雷姆做的魔物点心……？",
      "首先，可以看到在那里的海之家，有许多美味的料理。",
      "请好好加油！雷姆如果有机会，也会去你们那里买点心的。"
    ]
  },
  "u109801": {
    "bill": [
      "看来进行得很顺利呢。",
      "──那就是让主人开心。",
      "──有在放呢。有赶上真是太好了。",
      "真可爱啊当然了没拉姆可爱是香炉吗？",
      "要是她再坦率一点，就更显得可爱了。",
      "只拿了微薄的报酬就满足了，这样吗。",
      "……真是随她高兴想说什么就说什么了呢。",
      "拥有可爱妹妹的姊姊，是世界上最幸运的人。"
    ],
    "approval": [
      "有拉姆帮忙。",
      "哎呀，这不是你吗。",
      "只是，请你们别误会了。",
      "居然特地，又再一次……",
      "这种事怎么可能会说啊。",
      "居然全都喜欢，真是下流。",
      "没想到你居然是答案。",
      "刚才说只差一步，其实是骗人的。"
    ],
    "failure": [
      "根本无法参考。",
      "你们想成为失败者吗？",
      "是无法只靠些微的努力来解决的。",
      "无法忽视那些放著不管就好的事。",
      "因为有太多拉姆无法理解的行为了。",
      "对于无法理解的事想再多也没有用不是吗。",
      "而且，还都是无法对放不下心的人置之不理的善人。",
      "也就是说，因为无法置之不理，所以熟人也跟著增加。",
      "对这个世界的事情，现在还没办法说是已经很清楚的了解。"
    ],
    "idle": [
      "告诉我。",
      "大家一起……",
      "这是在用餐休息吗。",
      "请放心交给拉姆吧。",
      "拉姆可是有在工作的哦。",
      "你平常都是这样生活的吗？",
      "你再多珍惜自己一点如何？",
      "为了能让拉姆睡觉你快点去睡吧",
      "然后在一旁监督就是拉姆的工作。",
      "多努力吧。拉姆会帮你们加油的。",
      "难得的休息时间都要白白浪费了呢。",
      "从森林里不断有人一直走出来……！？",
      "一直东张西望的会被逮捕喔。",
      "不过，那两个人明明一直都很要好的啊。",
      "虽然你刚刚一直在说我们很相像。",
      "难道说丧失记忆是这么稀松平常的事情吗……"
    ],
    "click": [
      "好像有人在叫我们呢。",
      "……嗯，吵吵闹闹的是怎么了？",
      "先放长线让那个男人逍遥一阵子。",
      "看来有必要修正一下对那个男人的评价。",
      "有时候偏向小孩子的口味会比较受欢迎──",
      "要是再有机会，之后若有那个心情就陪你吧。",
      "听说有传说的番薯。我们一起去挖出那个吧。",
      "嗯，这次肯定是真的。那个光辉绝对就是传说的番薯。",
      "――不，没什么事。话说回来，对方的动向让人很在意呢。"
    ],
    "warn": [
      "便当吗？",
      "很好吃吧。",
      "茶都变难喝了。",
      "用看的就知道。在吃东西。",
      "从早上到现在都要中午了，到底是想吃几餐啊…"
    ]
  },
  "u109901": {
    "bill": [
      "太好了。",
      "好、好可爱！",
      "我觉得开心的事？",
      "你在真是太好了。",
      "真的非～常地高兴。",
      "不过，幸好这个地方很棒。",
      "太好了！滑溜溜的……嗯，好吃！",
      "如果能让大家开心那是最好的了…",
      "嗯，如果你愿意的话我也会很高兴。",
      "而且，还有像你这么可爱的弟弟呢。",
      "胜利～！好，今天的广播体操到此结束。"
    ],
    "approval": [
      "真的吗？",
      "呵呵，谢谢你！",
      "拜托你了！",
      "谢谢你的帮忙，佑树。",
      "之后就暂时麻烦你了。",
      "真的很多事情都要谢谢你。",
      "欸，你怎么会变得这么狼狈？",
      "不是，我只是非～常吃惊而已。",
      "居然在这种地方碰到，真是非～常巧呢。"
    ],
    "failure": [
      "不行不行！",
      "真的很抱歉！",
      "啊，对不起！",
      "不会放弃──！",
      "非～常糟糕呢……！",
      "对不起，把你给卷进来了。",
      "而且还有发烧，她应该很难过…",
      "抱歉，我有点听不懂你在说什么。",
      "糟糕……！我们都还吃不到一半呢。",
      "……抱歉，我有点听不懂你们在讲什么。"
    ],
    "idle": [
      "要一起吗？",
      "做料理怎么样！",
      "不，不只是今天。",
      "差不多该去睡觉了。",
      "必须为了王选而努力！",
      "话说你刚刚在做什么呢？",
      "现在我最担心的反而是你。",
      "啊，我、我才没有担心你哦？",
      "啊……昨天你也是这么说的。",
      "虽然有点担心会不会对他无效…",
      "要怎么样你才会变回来呢……",
      "下次还能一起来这个花田看看吗？",
      "但是，多亏有大家在，我们才能放心。",
      "你真的是个非～常了不起又努力的人呢！",
      "外面好像很凉快去夜里的散步怎么样呢？",
      "我会顺其自然地让她说出来的，不用担心。",
      "你应该也很清楚自己处在不利的情况下吧。",
      "呵呵，我知道。我也最喜欢你了。"
    ],
    "click": [
      "你吓到我了。",
      "你怎么了吗？",
      "早安。今天要做什么？",
      "啊，那个该不会是凛果？",
      "咦……那个是，高空烟火吗？",
      "那个，所以，现在是什么状况？",
      "呀嗯……啊……嗯，早安。",
      "那个、大家，谢谢你们聚集过来！",
      "哇，吓我一跳……你竟然能跳这么高。",
      "早安。我们现在在画牵牛花。",
      "其实我也正好在写那个叫做阅读心得的东西。"
    ],
    "warn": [
      "这个真美味！",
      "巨大的鸟……啊啊！便当不见了！"
    ]
  },
  "u110801": {
    "bill": [
      "太好了。",
      "嗯～完美。",
      "嗯……不错嘛。",
      "OK，不错嘛。",
      "啊啊，太好了。",
      "这是什么可爱吗哼。",
      "我对这个没什么美好回忆。",
      "除魔之人吗……嗯～不错嘛。",
      "这样啊，原来是这样，太好了。",
      "早点离开学校，找份不错的工作好了…",
      "佑树，是家里发生了什么不开心的事吗。"
    ],
    "approval": [
      "不会吧…",
      "不过，谢谢你。",
      "不，不用道谢啦。",
      "咦……应该不会吧？",
      "哎呀，我终于想起来了。",
      "竟然毫不犹豫的迅速回答。",
      "真的假的，你还会做这种事吗。",
      "啊？这个大叔是怎样？突然这么大声。",
      "主啊，说话的语调没想到还蛮口语的嘛。"
    ],
    "failure": [
      "不行啊。",
      "哎呀，抱歉。",
      "什么。不行吗。",
      "唉――没办法。",
      "哎呀真是太遗憾了。",
      "哼——……没办法啦。",
      "啊――那件事……很抱歉。",
      "这简直糟了个糕糟到不行啊。",
      "首先，搞错别人的名字就很失礼了。",
      "真是的，果然还是不行，我要去换掉了。"
    ],
    "idle": [
      "辛苦了～",
      "这个怎么样。",
      "怎么一直站著。",
      "琪爱儿，辛苦了～",
      "今天毕竟穿着体操服。",
      "喔喔对了，后夜祭是吧。",
      "啊啊，担心我的安全吗？",
      "如果只是稍微一起闹的话…",
      "哎，下次再一起陪弟弟吧。",
      "话说，平时的我们是什么啦。",
      "基本上你一直就是这种感觉吧。",
      "今天不是打工，而是要找打工。",
      "好啦，佑树你也快起来～然后呢？",
      "应该不会是记得今天是什么日子吧…",
      "两个人一起做不是各方面都不太好吗。",
      "我今天有很多事情，必须赶紧回家处理。",
      "感觉注意力已经涣散了，应该先休息一下。",
      "那不就只有一直在迷路的人&店员双人组嘛。",
      "好像不是很忙的样子，今天还是先早退好了…"
    ],
    "click": [
      "什么事。",
      "什、什么事。",
      "那个纯真的眼神。",
      "那个就叫做随便好吗",
      "这个蛋糕是怎么回事。",
      "我也，那个，不是不开心。",
      "会感冒喔――唉，是怎么了…",
      "嗯，不嫌弃的话，再随时找我。",
      "等、等一下等一下，这是怎么回事。",
      "毕竟，说到屠龙者的话不就是那个吗。",
      "做生意的部分就算了，毒舌是怎么回事？",
      "啊？怎么了怎么了，望望突然朝这边过来了。"
    ],
    "warn": [
      "超爆炸好吃！",
      "你还没吃午餐吗。",
      "顺带一提保证好吃。",
      "笑死了，那个不怎么好吃的。",
      "听说这种叶子，非常的美味。",
      "你有什么喜欢放进便当里的菜吗碍事。",
      "我为弟弟们做的蛋糕，还有剩呢，你要吃吗？",
      "没办法，随便弄点无酒精饮料让他喝完回家好了…",
      "无论煮或炒都很好吃，家庭主妇也会突然为之疯狂。",
      "既然这样，我们就马上过去吧。我现在肚子饿得不得了。"
    ]
  },
  "u110901": {
    "bill": [
      "好厉害啊…",
      "太好了，YA～！",
      "好，这样子比较可爱。",
      "我现在想到的是可爱的饮料…",
      "在兰德索尔长得可爱是罪过吗？",
      "可爱的后辈将可爱的笑容送给你！",
      "这个可爱的孩子配上可爱的千爱瑠！",
      "现在，应该是千爱瑠最高兴的时候。",
      "我想大概是因为那就是最开心的事吧。",
      "晚上好切噜☆来，一直通宵寻找快乐吧！"
    ],
    "approval": [
      "谢谢你…",
      "竟然秒答！",
      "感谢收看，切噜。",
      "可是你竟然立刻回答…",
      "竟然有人很感兴趣～！",
      "谢谢切噜！掰掰，下次见～！",
      "住手住手，不要找路过的人帮忙！",
      "竟然在什么都没有的地方跌倒了！",
      "真的是拜托不要突然讲这种奇怪的话。",
      "咦，不会吧，学长，这样还想不起来吗？"
    ],
    "failure": [
      "不行啦。",
      "抱歉啦！",
      "呀～对不起……",
      "不行啦，走开走开！",
      "啊，那个没办法改喔。",
      "对对对、对不起～！！",
      "说什么不行，别那么天真！",
      "还没有做，怎么可以放弃！",
      "不行不行，我不能打扰你啦！",
      "佑树学长，你就是这点不行啦？",
      "我太得意忘形了真对不起～～～～～～！"
    ],
    "idle": [
      "怎么样？",
      "准备好了吗？",
      "工作请加油唷～！",
      "对了，我想起来了！",
      "哇啊～！大家抱一起！",
      "开始来参观工作吧～。",
      "只是稍微参观工作而已。",
      "希望她能直接告诉我啊！",
      "嗯，总之，辛苦了孩子。",
      "今天的天气真的非常好呢～！",
      "前辈在特蕾祭上也挺努力的。",
      "学长只要和平时一样工作就行。",
      "怎么样，前辈，重新迷上我了吗？",
      "这个蹦蹦跳跳的工作就交给你了哦。",
      "今天的我，得到了一段悠闲的时间。",
      "就是这么一回事，来，请继续工作吧？",
      "所以说，今天要不要跟琪爱儿去哪逛逛？",
      "唔、唔唔唔……这个没得商量的小坏蛋……",
      "在工作在工作，你每次都说同一句还真不腻…"
    ],
    "click": [
      "那个是…",
      "早早早、早安！",
      "这是怎么回事啊？",
      "反正，就是那个吧。",
      "成长完全会发生什么事？",
      "那个，可以问你一个问题吗？",
      "各位，初次见面＆好久不见闪亮亮～！",
      "那个人有些缺乏身为变态的自知之明呢。",
      "那个会被拆穿，还有更明显的原因就是了。",
      "欸！那个人好像在碎碎念什么可怕的事耶！？"
    ],
    "warn": [
      "可丽饼真好吃。",
      "这么大的蛋糕…",
      "前辈请我吃东西嘛！",
      "切噜☆哇，好棒的蛋糕！",
      "会一起玩耍、吃饭的异性…",
      "好像很难吃！好像很强！换一只！",
      "琪爱儿肚子饿了，请帮我买面包回来～",
      "简单来说，其实就是单纯的吃吃喝喝吵吵闹闹！",
      "啊——什么嘛，里面就是普通的可爱小点心呀。",
      "会吗？琪爱儿我很喜欢像这样跟大家一起吃饭呢～！",
      "这么说起来我们好朋友社的成员难得一起吃午餐耶？"
    ]
  },
  "u111001": {
    "bill": [
      "好开心。",
      "火焰真不错啊…",
      "不过，这样也不错。",
      "学习是最棒的快乐。",
      "这种一点也不可爱的文笔…",
      "嗯，假想训练完美地做好了。",
      "那可真是太好了，优妮笑嘻嘻。",
      "做学问的快乐更胜于金钱或名声。",
      "讲白一点────我觉得很开心。",
      "要去还是不去，就随你高兴来做决定。",
      "我对这个没什么美好回忆，好，忘掉吧。"
    ],
    "approval": [
      "打扰了。",
      "我很感谢你。",
      "不会吧，等一下！",
      "还真是突然啊，喂…",
      "哎呀哎呀，真困扰啊。",
      "不，可是，嗯，不会吧…",
      "啊……喂，竟然擅自……！",
      "哎呀？话说琪爱儿到哪去了。",
      "多谢Thank you，鞠躬…",
      "谢谢你给了我这次从未有过的体验…",
      "这边现在很紧急，我要求你灵活地处理。",
      "嗯，谢谢你过来，感谢你不辞辛劳至此。"
    ],
    "failure": [
      "没办法。",
      "那也没办法。",
      "那也没办法了。",
      "因为它无法变通。",
      "我实在是无法释怀。",
      "叔叔，刚刚真对不起啊。",
      "不，很抱歉，那是没办法的。",
      "唔唔唔，没办法，只能露一点喔…",
      "这么性感的优妮还真是对不起你呢。",
      "嗨，同志。抱歉啊，让你特地跑一趟。",
      "没办法了，我就去琪爱儿那边帮忙吧。"
    ],
    "idle": [
      "加油啊！",
      "嗯，放心吧。",
      "嗯，那碧怎么样呢？",
      "下次把被子也带过来吧",
      "放心吧，这是客套话。",
      "我今天就先坦然接受吧…",
      "同志，你也是这么想的吧。",
      "今天也可以，但又不是今天…",
      "她是这么说的……这又如何？",
      "这样啊，你加油，Fight。",
      "说明会应该是在这间教室没错吧？",
      "正是如此，现在还不到担心的时刻。",
      "来吧，佑树学弟，我们一起来练习吧。",
      "所以我想，姑且有向你报告的义务呢。",
      "优妮学姐的初次招待，你觉得怎么样呢？",
      "只是希望你偶尔能像这样陪我闲聊就行了。",
      "沙沙沙沙沙沙……嗯，就是这种感觉。如何？"
    ],
    "click": [
      "怎么了？",
      "呃呃、那个…",
      "这究竟是怎么回事…",
      "别说了，我会害羞的。",
      "喂同志，这是怎么回事？",
      "我一直在问自己那个问题。",
      "她叫我们拿出商业点子是吧。",
      "你好像醒了呢，做了个美梦了吗？",
      "这种经典的欢迎笑话，你别当真啦。",
      "怎、怎么回事，这股心痒难耐的冲动…",
      "完全不是那种，整体来说不是那个意思。",
      "会被这种东西吓到的，只有小孩子和笨蛋吧。"
    ],
    "warn": [
      "来，这是我最爱吃的营养品。",
      "也没有家人或朋友请我吃蛋糕。",
      "慈乐之音……？那是什么，好吃吗？",
      "也没有会为我准备蛋糕的家人朋友呢。",
      "这不是那个超级美味的综合水果蛋糕吗！",
      "啊啊，我平时都只靠吃营养药锭来维生喔。",
      "至于我给它的评价是，可以当成点心来吃。",
      "这不是那个好吃到升天的综合莓果蛋糕吗！",
      "前些日子招待你吃的滋养强壮的营养食品，你很喜欢啊。",
      "在难吃的彼端会窥见神秘的境地，那真令人心旷神怡呀。"
    ]
  },
  "u111401": {
    "bill": [
      "太好了！",
      "好开心呢。",
      "好厉害好厉害！",
      "呵呵，好高兴啊！",
      "好开心呢，大姐姐！",
      "太好了！那首先是……",
      "太厉害了呢，大哥哥！",
      "但是，这次可能做得不错！",
      "和你聊天露娜感到很高兴！",
      "但是，和大哥哥出门很开心呢！",
      "蔬菜很漂亮呢―露娜，喜欢番茄的颜色！"
    ],
    "approval": [
      "……可以吗？",
      "谢谢你的礼物！",
      "但是，真的吗？",
      "大哥哥，谢谢你。",
      "大哥哥，今天谢谢你。",
      "虽然只是在旁边帮忙而已…",
      "你帮我戴上这条项链好吗？",
      "露娜的请求，可以听一下吗？",
      "真的吗！？那么，做什么好呢！"
    ],
    "failure": [
      "所以很寂寞…",
      "露娜，好寂寞…",
      "露娜，寂寞的时候…",
      "露娜已经不会寂寞了唷。",
      "但是，只会做饭是不行的。",
      "露娜想要朋友，讨厌寂寞。",
      "真是的，大哥哥这样不行。",
      "但是，起床后就会感到寂寞。",
      "露娜，为什么会觉得很寂寞呢？",
      "露娜，也就再也不会寂寞了呢。",
      "要怪罪谁的错的话，让人很悲伤呢。"
    ],
    "idle": [
      "怎么样？",
      "一起出门。",
      "一起说话的事…",
      "下次约晚上吧。",
      "露娜，会更努力哦！",
      "而且今天还有三明治…",
      "听我说，今天就到这吧。",
      "今天是什么样的三明治呢。",
      "露娜，想和老婆婆一起玩。",
      "只要是跟大哥哥在一起的话！",
      "比起以前，现在都是一直这样…",
      "下次，我想和大哥哥一起出门。",
      "要一直一直，当永远的朋友呀。",
      "露娜会一直在这里，我没事的。",
      "露娜，会一直乖乖地当好孩子…",
      "就算死掉也会跟露娜永远在一起。",
      "即使很无聊，也一直都没关系的。",
      "今天虽然跟大哥哥约好要约会的说…",
      "……大哥哥。那边有楼梯哦。一起走吧。",
      "跟大哥哥一起玩过之后，开始觉得无聊了呢。"
    ],
    "click": [
      "那个呀。",
      "露娜，那个…",
      "因为有大哥哥在吗？",
      "露娜，刚刚怎么了？",
      "露娜在这里等你唷！",
      "露娜呢，也喜欢那个。",
      "……！………………什么事？",
      "那个，鱼的部分呢，我是努力烤的唷。",
      "……那个，露娜想说的并不只有谢谢……",
      "哈―，好开心呢―那个那个，我们接下来是…"
    ],
    "warn": [
      "很好吃呢。",
      "有好吃吗？",
      "有说很好吃…",
      "呵呵。好吃吧。",
      "快看！好吃吧！",
      "一定也很好吃呢。",
      "还有三明治也很好吃！",
      "露娜肚子饿了去哪里呢？",
      "大哥哥，你肚子饿了吗？",
      "一起出门，一起微笑，也一起吃饭…",
      "我一想到三明治的事，肚子就饿了呢。",
      "所以我一定会，做出很好吃的东西唷―…"
    ]
  },
  "u112401": {
    "bill": [
      "太好了。",
      "哇♪好厉害！",
      "太好了，命中了！",
      "哇啊，我好高兴♪",
      "太、太好了……！",
      "呼……太好了……",
      "总、总觉得好像很厉害……！",
      "太好了，变回原样了呢♪",
      "是的……！我真的、真的很开心！",
      "诶嘿嘿～软绵绵毛茸茸好可爱啊?",
      "虽然和大家一起生活很开心。",
      "这样就能让你高兴的话，我也很开心喔！"
    ],
    "approval": [
      "谢谢你！",
      "太感谢了！",
      "哇啊，谢谢你！",
      "感谢招待──♪",
      "谁、谁可以帮帮我！",
      "不过，怎么这么突然？",
      "大家，非常谢谢你们――！",
      "如果有什么困难我可以帮忙哦！",
      "我还不太熟悉椿丘这一带，就麻烦你啰♪"
    ],
    "failure": [
      "不、不行！",
      "对、对不起。",
      "对、对不起──！",
      "对不起，不小心撞到…",
      "从这里没办法上去的样子…",
      "哇哇！我踩到你的脚了！对不起！",
      "是呀！我们还只是稍微失败了一次而已嘛！",
      "对、对不起！我已经心有所属了，所以不能接受您的邀约！"
    ],
    "idle": [
      "辛苦了♪",
      "我今后也会加油的！",
      "哼歌的时候，偶尔…",
      "她们两个会担心的！",
      "你连礼物都准备了吗？",
      "今天一天也要加油哦！",
      "接下来我要练习舞蹈！",
      "这是你为了今天准备的吧！",
      "是的话我已经准备好了喔！",
      "话说回来，你是要努力什么呢？",
      "话说回来，你是要努力做什么呢？",
      "听得见……大家替我们加油的声音！",
      "休息一会儿之后再继续努力训练吧！",
      "但我还是想要为了大家的笑容努力。",
      "为了不输给大家我要努力！",
      "以出色的偶像为目标，我要努力训练！",
      "话说回来……我有件事很在意。",
      "感觉有个人一直支持着我们陪在我们身边…",
      "为了让你能够努力，我就努力帮你加油吧！",
      "请看好了，我会成为能为了他人而努力的人！"
    ],
    "click": [
      "怎么了？",
      "早上好！",
      "那个人脚程好快…",
      "那个人，是强盗——！",
      "那个……那些人是谁……？",
      "朝那个方向直直前进就能到了。",
      "咦，冒险者毕业！？发生了什么事吗？",
      "万一传进了你的耳里，可是很害羞的。",
      "那、那个，请不要下跪！我会很困扰的～！",
      "啊！那个……我好像做了一个很奇怪的梦……"
    ],
    "warn": [
      "好好吃午餐然后下午继续加油吧?",
      "我有点想喝热饮了呢上完课之后肚子都饿了…",
      "得到救赎？咦，是怎么回事？是指我的料理很好吃吗……？"
    ]
  },
  "u112501": {
    "bill": [
      "总觉得很高兴呢。",
      "总觉得很开心呢…",
      "但我还是很开心的哦。",
      "嗯，感觉挺不错的呢。",
      "嗯……真是不错的曲子。",
      "但是我，其实很高兴喔。",
      "而且小孩子们也都很开心。",
      "活动能顺利结束真是太好了…",
      "你这种认真的地方，我觉得很不错。",
      "不过，看起来是很开心……的样子吧。",
      "先不说外观如何……但味道……嗯。还挺不错的嘛。",
      "公主骑士之力——是叫这个名字吧？你的强化，真厉害呢。"
    ],
    "approval": [
      "谢谢你。",
      "感谢招待。",
      "哇，谢谢…",
      "对哦，是今天啊。",
      "那就拜托你们了。",
      "真的吗，希望如此吧…",
      "这样啊，你要帮我庆祝吗…",
      "谢谢你今天帮了我各式各样的忙。",
      "对了，可以请你配合我的说法吗？",
      "竟然躲了这么多人……！？危险！！",
      "好的，收您500卢币。谢谢惠顾！",
      "嗯嗯，谢谢大家这么有精神的回答～！"
    ],
    "failure": [
      "或许没办法好好传达给你…",
      "只有我的话，或许就没办法发现盗贼了。",
      "我居然会做出那种事情，真是完全无法想像呢。",
      "咦？连你也这样！？不行啦，这太勉强了……！",
      "……嗯。若就这样结束，我们会没办法向前迈进。",
      "我不太擅长交际， 可能没办法很好地表达出来…",
      "要放弃吗？放弃当偶像。我们要这样就结束了吗？"
    ],
    "idle": [
      "嗯，辛苦了。",
      "我今天休假。",
      "今天吃什么好呢…",
      "是因为练习太累了吗？",
      "对喔，好像是今天呢。",
      "咦？这什么建议啊……",
      "这是你告诉我的呢。",
      "你特意为我准备了礼物啊。",
      "这是你特地准备的礼物吧？",
      "没关系的，看前面看前面！",
      "我看你也没打算对他置之不理呢。",
      "但既然决定要做，我就会努力的。",
      "旅行的休息地，原来是这种感觉啊。",
      "我是打算在练习前先去跑步暖个身。",
      "今天的事情要保密喔。",
      "吃了甜食后，就能够打起精神来呢。",
      "只是在练习发声而已我的姿势很好看？",
      "我也没有在兰德索尔的花店工作过啊。",
      "她们说现在要给你庆祝，我们一起去吧。",
      "没关系，我才刚开始活动而已，请别在意。"
    ],
    "click": [
      "怎么了吗？",
      "我在等你呢。",
      "去问问看他怎么了吧。",
      "嗯！那个……该不会是！",
      "啊啊，你是在意那个人啊。",
      "一大早难道有什么事情吗？",
      "和大家一起开怀大笑的那个表情…",
      "所以突然叫我出来，有什么事呢？",
      "看你好像很烦恼的样子，请问怎么了吗？",
      "就算是这样，跑来找我也太莫名其妙了吧……"
    ],
    "warn": [
      "那么，来和小桩一起做好吃的神奇料理吧！",
      "但一旦有了目标就不一样了呢肚子有点饿了…",
      "小桩厨房，闪亮灵光☆用幸福的笑脸让料理变好吃～♪"
    ]
  },
  "u112601": {
    "bill": [
      "好可爱！",
      "呼──！有赶上实在太好了！",
      "太好了呢，大家──！",
      "同样的道理，到了第十次搞不好就会成功了。"
    ],
    "approval": [
      "哇，谢谢♪",
      "真的吗！？",
      "谢谢你啦！",
      "好吗，拜托了！",
      "拜托你们啰～☆",
      "再说，如果你来帮忙…",
      "哎呀～被你摆了一道！",
      "佑树，也很谢谢你唷！",
      "皮喵，怎么突然这么兴奋啊？",
      "啊哈哈……那位婆婆，竟然是评审啊。",
      "哎呀哎呀，这样也挺有趣的嘛。",
      "……真的是太谢谢大家了。我会加油的！"
    ],
    "failure": [
      "呜，糟糕！",
      "不，这可不行！",
      "啊啊啊啊啊～搞砸了！",
      "啊哈哈，抱歉抱歉！开个小玩笑♪",
      "不会放弃唷！我不会放弃当偶像的！",
      "啊，是这样啊！对不起呀可萝可萝！",
      "我们呀，上次的演出完全搞砸了对吧？",
      "嗯。而且也不是一定没办法再回到这边来了嘛！",
      "这个月已经很吃紧了没办法再有意外的花费了啦！",
      "因为难为情才不想开口的，事到如今也没办法了。",
      "不过，即便一开始不行，第二次搞不好就会更熟练了对吧？"
    ],
    "idle": [
      "你在休息吗？",
      "今天其实是！",
      "我要加油——！",
      "但我还是要加油！",
      "那么我就告诉你吧！",
      "话说不觉得有点亮吗？",
      "那么就让我来告诉你吧！",
      "对了，也问问你吧！",
      "不，没关系！",
      "那自主练习只好等下次…",
      "感觉又打起精神了——！",
      "代表你也知道那件事吧～？",
      "没有主菜，只准备青菜和汤吗？",
      "那么，就跟我们一起前往缪思——",
      "无论如何一定要和观众们一起同乐！",
      "所以才会一个人偷偷在森林里练习。",
      "不对啦，你根本连礼物都准备好了！",
      "好的，鼓掌☆啊，你还为我准备了礼物！",
      "好～！既然这么难得，那我们就一起去看吧！"
    ],
    "click": [
      "怎么了？",
      "吓我一跳——…",
      "三二一、你好！",
      "你找小未央有什么事吗？",
      "那个是……好大的球根！？",
      "你好像很精神嘛～你问我？",
      "你要是有困难，尽管找我商量！",
      "就有那个俗话说的，初学者的角度？",
      "……咦？怎么了吗？突然停下脚步。"
    ],
    "warn": [
      "哇，好好吃！",
      "晚餐吃什么好呢？",
      "乘著势头就把肉送出去了，晚餐要怎么办！",
      "肚子饿了～我说我说我们一起吃午饭吧～呼啊…",
      "我说，我要是坚持说这道魔物菜是布丁会有人吃吗早啊！"
    ]
  },
  "u118001": {
    "bill": [
      "太好了…",
      "真的是太好了！",
      "太过可爱了，不考虑。",
      "这演奏真是太完美了！",
      "那是多么美好的回忆…",
      "啊啊，多么完美的计划！",
      "所以顺利拿回了这个宝物库♪",
      "还是干脆送现金应该也不错。",
      "我真是想出了一个完美好计划！",
      "自己开心沉迷于玩乐中根本不合理！",
      "很好，真是太棒了，事情原来是这样…",
      "不管怎样，你能答应陪我去真是太好了。"
    ],
    "approval": [
      "哎呀呀…",
      "只是没想到…",
      "我也会帮忙的。",
      "居然想跟我抢功劳…",
      "能不能用来赚钱呢。",
      "我的克蕾琪塔之塔竟然！",
      "是，非常感谢陛下的夸奖！",
      "拜托了，请放我出去吧～～～！",
      "我竟然能够在这个时期这么悠哉。",
      "哎唷哎唷哎呀呀。您好啊，豪绅议长。",
      "原来如此，原来是这样，竟然敢这么做…"
    ],
    "failure": [
      "真没办法。",
      "真是遗憾啊！",
      "让人无法安心。",
      "不行，不能这样！",
      "不，那样可不行。",
      "光是哭丧著脸也没用。",
      "看来，已经快要没办法…",
      "不过，再这样下去是不行的。",
      "要是秘书一号被挖走也没办法…",
      "药效只剩最后十秒。来不及了——",
      "很遗憾，为他寻找双亲就到此为止。",
      "终于让我见到您了，我此生已了无遗憾…"
    ],
    "idle": [
      "怎么样？",
      "话说，少年！",
      "不过，请您放心！",
      "燃烧生命在工作…",
      "算了算了，没关系。",
      "还有没做完的工作呢！",
      "干脆租下这里来工作吧？",
      "那些我早就已经准备好了啊。",
      "你们也在为了陛下竭尽努力。",
      "一点都不像是在低潮期的状态！",
      "或者他是在无自觉的状态下做的？",
      "快趁现在！连我一起攻击吧……！",
      "要给那些贵族的礼物也准备好了…",
      "那么那么，今天起请您多多指教了。",
      "我这话说得还有三分理对吧，议长？",
      "但目前似乎还没有什么有用的报告呢。",
      "无论如何，都不改变这孩子很危险的事。",
      "作为陛下的骑士，希望你今后也更加努力。",
      "我只是想把接下的工作负责到最后一刻罢了。"
    ],
    "click": [
      "这是怎么了？",
      "啊，你好啊──",
      "有什么事就快说好吗。",
      "听说你是那个单纯的陛下的骑士？",
      "那、那个，要、要是方便的话就好…",
      "正式活动明明就还没开始，是怎么回事啊！",
      "那人就是我曾经想暗杀的那个老好人公主…",
      "结果那个混蛋议长还硬塞不可能的任务给我…"
    ],
    "warn": [
      "这个蛋糕…",
      "我、我吃饱了。",
      "为了填满陛下的肚子！",
      "但是但是，这个蛋糕！",
      "一个人吃饭又怎么样了？",
      "就到那边的酒吧请你喝一杯…",
      "和前面那道甜点一样非常好吃。",
      "为了报答她那番悠哉的话和饭团！",
      "不过魔物料理真是意外地美味呢。",
      "要把食物吃到干干净净，没有残渣！",
      "小时候饿肚子的感觉是那么的理所当然…",
      "上周末我跟秘书一号没有一起去喝酒呢。"
    ]
  },
  "u118101": {
    "bill": [
      "很安心…",
      "真厉害啊…",
      "好、好厉害…",
      "都让我好开心…",
      "应该也会很不错♪",
      "我觉得非常地开心…",
      "有帅气的，还有可爱的…",
      "太好了……看来沟通成功了……",
      "咦、咦……？它们，很开心……？",
      "必须要让大家觉得开心，才可以对吧…",
      "要是会觉得这样很开心的人只有我的话…"
    ],
    "approval": [
      "谢谢你…",
      "谢谢你──",
      "需要帮忙吗？",
      "那么，就请你…",
      "突然变得，想睡了…",
      "你怎么会在这里……？",
      "……啊……谢谢你……！",
      "我、怎么会躺在、吊床上…",
      "谢谢你……多亏、有你的帮忙……",
      "竟然要穿成这样，站在佑树的面前…",
      "突然，有奇怪的声音，究竟是为什么呢…"
    ],
    "failure": [
      "不行吗？",
      "没办法了。",
      "真的是很抱歉…",
      "则是无法忍受。",
      "在我不小心搞砸…",
      "等等，啊，对不起…",
      "不、不行，不能给你看…",
      "总觉得我，一直在失败呢…",
      "啊，唔……！对、对不起……！",
      "呀呜！？不、不行！痛……豪痛……！"
    ],
    "idle": [
      "没关系…",
      "练习游泳…",
      "修行，才行…",
      "所以才要准备…",
      "大家都在一起……",
      "果然一直在等我，对吧…",
      "告诉我你喜欢的歌好吗？",
      "这种情况，还是第一次碰到…",
      "这次一定不会倒下，我会努力的…",
      "……嗯。而且……佑树也、一起……",
      "我不太会说话，但我很喜欢和你聊天…",
      "因为他很温柔，所以总是对我面带笑容…",
      "为什么我、就只有主塔会一直不小心弄坏呢…"
    ],
    "click": [
      "那个人…",
      "那、那个啊…",
      "呃、那个……？",
      "怎、怎么回事……？",
      "我什么事，都做不好…",
      "那个形体最庞大的幽灵…",
      "那、那是……那个。那种、事……",
      "这个……那个，我、我，该怎么办才好……？"
    ],
    "warn": [
      "做得很好吃…",
      "肚子饿了吗？",
      "吃、吃饭……是吗？",
      "把最好吃的一块给你。",
      "冰冰的饮料，好好喝…",
      "我肚子也没有那么饿…",
      "那就赶快来切蛋糕哦？",
      "我做蛋糕失败了，所以只能给你唱首歌了…",
      "原来海之家，是可以吃到这么多料理的地方啊…",
      "Dry麦酒……？我没有喝过呢。会是什么味道呀……？"
    ]
  },
  "u118201": {
    "bill": [
      "太好了…",
      "哇～★太好了呢♪",
      "结束愉快的约会后…",
      "满足我的这份想法吗？",
      "呵呵♪第一回合是我赢了★",
      "这个嘛，因为我超级可爱★…",
      "才想说事情一切顺利，成功！",
      "新鲜生鱼片之类的，很不错吧★啊。",
      "嗯，我想，事情应该不会那么顺利的。",
      "你的心意我很高兴，但是可不能贪心喔。",
      "勉强表现得很快乐，也让人看不下去吧？"
    ],
    "approval": [
      "谢谢你。",
      "我很震惊。",
      "那怎么可能──",
      "但这时突然刮起暴风雪！",
      "……啊哈。您怎么突然说起这个～？",
      "是的★意外地也不能轻忽异性的观点呢？"
    ],
    "failure": [
      "对不起。",
      "就这样输了。",
      "我却觉得不行…",
      "我实在无法忍受…",
      "★这也是没办法的呢。",
      "不过，不行的其实是我。",
      "对不起，我这样恣意妄为。",
      "……真是的。拿他没办法……",
      "啊哈★抱歉，有点老套了呢──",
      "嗯～因为前阵子的游戏我输了嘛。",
      "这个比喻，现在没人听得懂吧★抱歉喔？",
      "即使如此，她还是无法实现自身的愿望。"
    ],
    "idle": [
      "而准备的礼物。",
      "我也该来准备了。",
      "咦咦……大家一起？",
      "好的，我会再联系您的♪",
      "嗯～准备好了吗？那么──",
      "各位冒险者们，请加油喔～★",
      "无论如何都想跟我吃顿饭对吧。",
      "依偎在一起，温暖彼此冰冷的身体。",
      "而有相应的补救措施也没关系～对吧。",
      "所以，我再继续插手的话，似乎就不太对了。"
    ],
    "click": [
      "早安啊♪",
      "没事，早安～♪",
      "你好──早安──★",
      "呵呵，那个时候很愉快呢。",
      "…………那个，两位是怎么了？",
      "哎呀哎呀～我们来得正好呢～♪",
      "我说骑士先生啊★早上好★哎呀呀？",
      "嗯──那个奶奶行李很多，好像很困扰呢──",
      "怎么了吗？莉莉。怎么一直盯著这边看……★"
    ],
    "warn": [
      "呵呵，很好吃呢♪",
      "感觉我的肚子也饿起来了。",
      "不过这也没办法呢，肚子就是会饿的嘛。",
      "饭吃什么好呢—啊，海鲜拉面好像很好吃★",
      "是啊～或许再也没有能像这样和大家一起吃饭的机会了。",
      "毕竟好像也不能再到处玩耍了，所以我想就边吃些甜点…"
    ]
  },
  "u118501": {
    "bill": [
      "完成了。",
      "呼，完成了。",
      "让人非常安心…",
      "我觉得这样不错♪",
      "辛苦啦任务完成了呢",
      "好棒的虹色蚕丝任务完成",
      "呵呵，挖角早就完成了对吧？",
      "这样啊……那我就暂时安心了。",
      "那真是太好了我这就帮你登记…",
      "能帮上你们的忙，我就非常幸福了。",
      "让我们同心协力，完美的解决困境吧。"
    ],
    "approval": [
      "谢谢您。",
      "这样可以吗？",
      "你能够帮忙吗？",
      "那么就拜托你了。",
      "您要帮我拿东西吗？",
      "想请你们先见一个人。",
      "嗯……那么就万事拜托喽。",
      "佑树，谢谢你完成这项委托！",
      "能请你和我一起追上那些人吗？",
      "这件事真是承蒙各公会的各位照顾了…",
      "话又说回来，没想到调查居然这么顺利…"
    ],
    "failure": [
      "不行吗？",
      "对不起。",
      "啊，非常抱歉。",
      "不行，请等一下。",
      "我不一起行动是不行的！",
      "对不起，我好像也睡著了。",
      "没有我在，就无法抵达这里？",
      "对不起，让您陪我到这么晚。",
      "如果是这样的话，那就没办法了…",
      "对不起，我们前往其他陌生的地方吧。",
      "抱歉现在可供借出的公会房源比较紧张…",
      "您说的没错，非常抱歉，给您添麻烦……"
    ],
    "idle": [
      "怎么样？",
      "所以要一起…",
      "精彩的报告书喔…",
      "偶尔也让我回礼吧♪",
      "接下来也请继续努力吧！",
      "而我们想确认实际情况。",
      "不就成了有计划的行动吗？",
      "时间正好，我们稍作休息吧？",
      "其实，有点事想和你商量一下。",
      "向公会管理协会提交报告书之前…",
      "要有优质的休息才会有优质的工作♪",
      "您能够陪我到最后真是帮了我大忙。",
      "方便的话我们一起制定休息日计划吧？",
      "今天我有个很重要的任务想委托各位。",
      "要是赌场不在这里，还得再联络他们呢。",
      "我还很担心要是被说不适合我该怎么办呢…",
      "我想想，从刚刚视察的情况大致计算一下…",
      "明明应该要无计划前来，我竟然准备好泳装…",
      "这肯定是多亏有您愿意陪我进行冒险者实习。"
    ],
    "click": [
      "您怎么了？",
      "不是，那个…",
      "您怎么了吗？",
      "咦 这是怎么了?",
      "这份文件提交给那个部门…",
      "那个男人的名字是霍拉弗基。",
      "我认定那个时间怪鸟不在鸟巢。",
      "遇到困难就来找我吧，能帮上冒险者…",
      "各位，你们在吗！？我有事想商量……！",
      "那个，不好意思～。请问可以打扰一下吗？"
    ],
    "warn": [
      "肚子饿了…",
      "饭还是要好好吃啊。",
      "我会请两位吃饭的。",
      "为此得先填饱肚子才行。",
      "喝了能量饮就能工作一整天喔？",
      "大家，茶泡好了喔～来，请喝。",
      "──据说是相当罕见的珍馐美味。",
      "好好吃的样子对了 说起零食有件事…",
      "呵呵，收到这样的蛋糕，我不更努力可不行了呢。"
    ]
  },
  "u118601": {
    "bill": [
      "啊？怎样，开心吗？",
      "平凡却快乐的每一天，是吧。",
      "可爱是可爱，但对我来说太大了。",
      "应该不具备为此而开心的功能才对。",
      "既然能感觉到幸福，就更不用说了。",
      "在别人的胸怀里睡觉，感觉也不错嘛。",
      "透过与人接触的体温感受到幸福的能力…",
      "好耶，太好了！这肯定是因为我平时的品行良好！",
      "以前的阿斯特朗也不错，甚至坦白说我还有点怀念呢。",
      "有这些家伙陪伴，也一直在恶作剧，每天都过得很快乐。"
    ],
    "approval": [
      "哎呀呀。",
      "你帮我强化吧♪",
      "还不快感谢我！",
      "怎么会这么热啊！",
      "谢谢你带我来这里。",
      "怎么可能不再恶作剧嘛♪",
      "刚才我怎么会被抓到啊？",
      "呀啊！？突然跑出人来啦！",
      "……真的吗？那我就尝一口……",
      "呜呀！？不要不要～！？佑树，救命～！"
    ],
    "failure": [
      "抱歉啦。",
      "唉，不行。",
      "真是太～遗憾啦♪",
      "怎么一脸无法想像的表情。",
      "这么无聊的恶作剧无法满足我。",
      "抱歉啊，没付房租就一直这么白住。",
      "呜呜……对、对不……对不起啦～！",
      "这样连想来个恶作剧都没办法做啊。",
      "──真～遗憾♪你们给我太多时间了♪",
      "没办法了，为了缓解这凝滞的气氛，只好来逗人发笑──"
    ],
    "idle": [
      "怎么样啊？",
      "一直不过来耶…",
      "你们好好加油吧。",
      "你也是这么想的吧？",
      "要来努力打扫～啰！",
      "毕竟你一直在外冒险嘛。",
      "话说回来，还真是难得呢。",
      "最近我常会出现各种小毛病。",
      "什么啊，让人不知如何是好。",
      "你说担心会被我恶作剧是吧。",
      "而且她也完全没主动联络我呀。",
      "这种福利，平常才不随便给呢！",
      "整天恶作剧的日常可是很赞的喔。",
      "那么，再来就戴上mimi如何？",
      "在这种大热天还要工作真是辛苦呢。",
      "好啦，那我要更具体地进行说明了唷。",
      "……可以说说是怎样的处罚让我参考吗？",
      "不管喜欢哪种，今天都不能绕去别的地方♪",
      "其他详细的事，就等佑树回来了再说明吧。"
    ],
    "click": [
      "有什么事？",
      "怎么回事？",
      "什么事都没有。",
      "比起那个，如何？",
      "到底发生什么事了？",
      "她发生了什么事了吗…",
      "你说那个花朵发饰很可爱？",
      "现在不是顾虑那个的时候吧？",
      "该不会是忘记我了吧，那个家伙。"
    ],
    "warn": [
      "一起吃饭…",
      "啊──唔！真的耶，好好吃……！",
      "我也开始习惯吃魔物料理了…真是被同化了…",
      "被拜托了一些事情呢。"
    ]
  },
  "u122301": {
    "bill": [
      "好可爱♪",
      "呀～真开心！",
      "班比很满足！",
      "你觉得开心吗？",
      "那是开心的意思吗？",
      "斑比也觉得很开心哦♪",
      "贝斯看到会很开心吧──♪",
      "好厉害喔～！星星闪闪发光的！",
      "有兄弟姐妹的话感觉会很开心呢！",
      "在班比满足之前，你都要听班比的话！",
      "班比也赞成！毕竟大家在一起也很开心！"
    ],
    "approval": [
      "谢谢你♪",
      "谢谢你们。",
      "怎么会…………",
      "什么都可以吗？",
      "大姐姐好像不太惊讶耶？",
      "要打扫的话，斑比也来帮忙♪",
      "魅惑？班比只是拜托牠们而已唷？",
      "哇，谢谢──！仆从也一起吃吧♪",
      "竟然向幽灵问这种问题，你真奇怪…",
      "仆从有帮忙吗？那班比也吃吃看吧！",
      "奇怪？没想到你会这么轻易就放他走呢。"
    ],
    "failure": [
      "对不起。",
      "真没办法啊…",
      "所以，抱歉唷！",
      "抱歉啊，大家。",
      "你该不会是来不及逃走吧…",
      "没办法了，班比挺身而出吧！",
      "班比不在身边，会不会寂寞到哭呢？",
      "嘿嘿，很帅吧～♪不过，擅自跑出来可不行喔～？",
      "哼──那么，你刚才欺负人，不向佑树说对不起吗？",
      "有哪里会痛吗？没有受伤吧？抱歉，让贝斯孤零零的！",
      "仆从真是的──！把班比我们丢下自己走掉可不行哦！"
    ],
    "idle": [
      "放心吧！",
      "三人一起去！",
      "不过，没关系！",
      "眷属你也快过来吧♪",
      "斑比状态超级好哦！",
      "和仆从一起待在学校…",
      "班比马上就会完成工作！",
      "咦？有事情要告诉班比？",
      "那就下次见啰，仆从～♪",
      "唉。今天先打扫完就回去吧。",
      "所以班比，也决定要一直珍惜你！",
      "独处一下吗？班比想努力回想看看。",
      "但是觉得没有和仆从见面时那么好玩。",
      "不然班比来做吧，班比要帮仆从工作！",
      "所以今天能一起散步，班比真的很开心！",
      "在学校时，你一直对班比非常亲切对吧。",
      "是仆从告诉班比的，说朋友在开可丽饼店。",
      "所以班比来把那里整理干净，变成别墅如何？",
      "从今天起你就是班比的伙伴了！请多指教唷♪"
    ],
    "click": [
      "怎么回事──！",
      "仆从，你怎么了？",
      "仆从，怎么了──？",
      "而且那个人，和班比有点像嘛。",
      "咦？什么～？这块魔牌怎么了吗？",
      "刚才班比也不小心说了你好像很美味…",
      "欢迎光临～！请问决定好要点什么了吗？",
      "可是她好啰嗦，老是要班比做这个做那个的！",
      "这是怎么回事～！？班比的家到处都是垃圾！"
    ],
    "warn": [
      "嗯～好好吃啊♪",
      "那孩子，肚子会不会饿了呢？",
      "却觉得仆从的血似乎很美味呢。",
      "没错没错，班比看起来比较美味吧？",
      "就连现在，也似乎比之前更美味了。",
      "虽然斑比不会做蛋糕，但会为你做美味的汤♪",
      "仆从，好期待喔！你喜欢什么汤～？班比煮给你喝！",
      "啊！不过，虽然普通，但很好吃喔！对吧，仆从──？",
      "啊，马上就有人要点餐了。来了～！呐～呐～你想吃什么？"
    ]
  },
  "u123301": {
    "bill": [
      "真可爱呢。",
      "我也很开心。",
      "感觉不错哦～…",
      "那只玩偶好可爱♪",
      "哦，不错的策略嘛♪",
      "不错哦～我也很喜欢♪",
      "我的史莱姆很不错吧？",
      "好啦～嗯哼，感觉不错嘛。",
      "没错──没错──很开心对吧～",
      "有哦？姐姐可厉害了。真的很厉害",
      "小骑士赢了的话就去游泳池～好强！",
      "因为戴了，才知道原来戴眼镜也很不错♪"
    ],
    "approval": [
      "哎呀呀？",
      "不会吧～！",
      "小骑士，谢谢你啊。",
      "真的假的啊～怎么办…",
      "多亏有你帮忙～嗯呵呵…",
      "好耶～♪多亏有大家帮忙～",
      "小骑士～谢谢你♡那，我走啰～",
      "哦，小骑士，你又想帮忙小凤了？",
      "身体开始再生了～谢谢你～小骑士♪",
      "大叔也意外地很努力啊～有好好在做呢。",
      "啊，那边的你～来帮忙搬小卡里莎吧～？"
    ],
    "failure": [
      "嗯，不行♡",
      "不行吗～？",
      "对不起～小骑士。",
      "抱歉喔～小骑士？",
      "让人无法移开目光～对了！",
      "嗯～不如说，也没办法呀～？",
      "我有点太死脑筋了呢～不行不行。",
      "要选哪个好呢～糟糕，好难抉择～♪",
      "不行不行～小卡里莎不～能回去♪抱♡",
      "所以失败了，现在就变成这～种感觉…",
      "毕竟我自己，也无法控制感情和性癖？",
      "小骑士，一起进入梦乡吧～嗯呵，糟糕！"
    ],
    "idle": [
      "啊，对了。",
      "我最近有想过呢。",
      "要不要和我一起玩？",
      "我，要打起精神想办法…",
      "这是我准备的练习道具～",
      "没有啦～话说小骑士你看。",
      "今天是和当时反过来的嘛～？",
      "好、多、事、情都愿意陪我。",
      "好，接下来咱们俩和它一起拍。",
      "可以很有效率地练习换气对吧？",
      "好～耶♪那大家就一起分享吧～♪",
      "咦～真没劲～话说，我有点想睡……",
      "不是主动出手～而是出史莱姆如何？",
      "她有点浑身带刺，但她一直是那样啦。",
      "没问题～那么，之后一起湿湿黏黏吧～",
      "但要如何去面对，全都看我自己呢～♪",
      "一直叽叽叫不觉得就像小卡里莎一样吗？",
      "虽然姊姊她早说过，要我多训练一点体力…",
      "不必在意～反正那孩子一直都是那副德性。",
      "呼～累了～小骑士也休息一下吧～来，坐吧♪"
    ],
    "click": [
      "我回来了～",
      "那个～小骑士？",
      "怎么了～骑士亲♪",
      "我不是那个意思啦。",
      "你好像说等下要去打工？",
      "呵呵～并不是～初次见面喔～♪",
      "小骑士，谢啰～你好可靠喔～！",
      "阿啰～哈～♪小骑士，你在吗～？",
      "好久不见呀～大家都过得还好吗～？",
      "这些狗狗怎么啦～找我有什么事吗～？",
      "我要在那个世界和小骑士一起大玩特玩啰～♪"
    ],
    "warn": [
      "好好吃♪",
      "我好像听到你的肚子在叫了～？",
      "有很多好吃的甜食~还有好多正太♪",
      "那样会溶化啦～！好嘛，吃吃看？很好吃的。",
      "你不要失望啦～小卡里莎想吃甜食～？要买松饼吗～？",
      "嗯～？小饭团，你怎么很慌张的样子？难道小凤泡昏了？"
    ]
  },
  "u125601": {
    "bill": [
      "却好高兴喔…",
      "好、好厉害…",
      "你的眼光真不错！",
      "幸运鼠好可爱喔…",
      "鼓起勇气真是太好了…",
      "今天也是开心的一天呢！",
      "像那么厉害的人，怎么说…",
      "做得好！趁现在！！",
      "我是从东国来将幸福传递给大家的喔♪",
      "大家也露出了笑脸，好像有点太顺利了…",
      "命运乐园的角色们都很可爱，又很耀眼…"
    ],
    "approval": [
      "谢、谢谢…",
      "拜托你吧？",
      "哈哈！谢谢帮忙了！",
      "请、请你多多指教了…",
      "哎呀，店门口有贴公告…",
      "请、请你不要随便乱说啦…",
      "接下来也请你多多指教了喔！",
      "我会心存感激地参考一下的！",
      "被要求握手，我怎么可能拒绝呢？",
      "果然还是可以请你再介绍给人家吗…",
      "那么，就就就就、就多谢你的款待了…",
      "希、希望你能跟人家一起去买，可以吗…"
    ],
    "failure": [
      "忧郁到不行…",
      "对不起喔，小冬…",
      "不，应该没办法吧…",
      "小、小冬，对不起啊！",
      "人家，果然完全不行啊…",
      "对、对不起，人家现在只能说这些…",
      "人家这种人没办法胜任巫女的工作…",
      "对、对对对、对不起对不起对不起！",
      "但是人家没办法那么轻易下定决心啊…",
      "伤脑筋了呢，这样不就没办法打工了吗！"
    ],
    "idle": [
      "说明吧？",
      "我也需要休息！",
      "今天也会很忙吧…",
      "哈哈！加油啊加油啊！",
      "要不要跟我们一起流汗啊？",
      "你下次要选更优秀的孩子──",
      "好啦，今天也努力洗盘子吧！",
      "请跟人家一起，守护这间店…",
      "对了，用这火来烤奶酪怎么样？",
      "你事先就调查了今天的活动吧。",
      "我可以说说我一直很在意的事吗？",
      "没能做出任何成果的情况下回东国…",
      "跟、跟陌生人一起搭马车也很尴尬…",
      "好～！为了我们的明天，加油吧！──",
      "今天也一起努力，去开心地卖鼠耳吧！",
      "要开始新的工作，稳固生活基础才行…",
      "充、充满阳光般的压力感觉比平常还强…",
      "明明还没开始工作，人家已经想回去了…",
      "是、是的……这真是……令、令人放心呢……"
    ],
    "click": [
      "那、那个…",
      "那、那那个…",
      "嗨，早上好！",
      "好、好害羞啊…",
      "刚、刚刚、那个梦是…",
      "没、没有那个的话人家…",
      "对了，把那个人也叫上吧！",
      "是那个人拿走老鼠耳朵吗……？",
      "你在对初次见面的国中生说什么啊…",
      "不、不对，对人家来说是很沉重，那个～",
      "怎么了，小冬……那边的柜子有什么吗……？"
    ],
    "warn": [
      "所以说，人家没有钱吃饭…",
      "你、你是说你要请人家、吃饭吗…",
      "我带来了美味的奶酪，我们一人一半吧！",
      "那么，由人家来邀请她吃饭之类的，应该也没问题…",
      "让你请吃饭这件事，神明保佑到让人非常诚惶诚恐啊…"
    ]
  },
  "u125801": {
    "bill": [
      "太好了…",
      "安心下来了…",
      "算是开心吗？",
      "多么地让人安心…",
      "我觉得非常开心，可是…",
      "听到您这么说我就安心了。",
      "是的，刚刚的手感不错……！",
      "……真的是太好了呢。大家……",
      "但未料事情会发展得如此顺利…",
      "鲜艳又可爱，令人不禁看得入迷了。",
      "是的，多亏了大家的保护，我非常开心",
      "我很高兴 到了之后请下来 因为很危险"
    ],
    "approval": [
      "谢谢您。",
      "请帮帮我…",
      "……谢谢各位。",
      "坐在您旁边打扰了。",
      "实不相瞒，我非常地惊讶。",
      "没想到会有这么华丽的蛋糕呢。",
      "……真、真的吗？那是怎么样的……",
      "唔唔……！这个丝怎么会这么硬……！",
      "没想到一流的刀剑，价格竟然如此昂贵…"
    ],
    "failure": [
      "非常抱歉。",
      "我感到万分遗憾…",
      "深深陷入痛苦之中。",
      "我们差点就要输了……",
      "我的身体完全无法出力…",
      "很抱歉带来困扰，还请稍等一下…",
      "这、这样会没办法战斗！该怎么办……"
    ],
    "idle": [
      "如何呢…",
      "但还请您放心。",
      "今天绝对要做到。",
      "我现在，还在修行…",
      "资讯混杂在一起……！",
      "我也已经做好万全准备了。",
      "是要练习挥舞武器，对吗？",
      "我们一起回去原本的世界吧。",
      "请务必！让我们跟您一起去！",
      "……是、是的，勉强撑住了……",
      "各位，你们辛苦了。我们回来了。",
      "我抱持这个想法，不断地修行著。",
      "我不觉得穿成这样能够帮助修行…",
      "是的！就在这边展现修行的成果……！",
      "不介意的话，方便让我们一起加入吗？",
      "从以前开始，我就一直觉得很不可思议。",
      "您的公会成员们一定也很担心您的安危。",
      "那也是多亏了有两位一同烦恼、一同努力。",
      "……是的。我们……总是一起战斗。璃亚……",
      "但也因此，她好像也一直隐藏著自己的想法。"
    ],
    "click": [
      "那、那个…",
      "璃亚不在吗！",
      "哎呀，这是怎么了…",
      "或许帮手就会是那个人吗？",
      "请问有什么事能让我们帮忙的吗！",
      "那、那是──那个…………是的……",
      "不，绝非是这么一回事……！那个……",
      "璃亚……那个……度假才刚开始，请别灰心。"
    ],
    "warn": [
      "非、非常美味…",
      "我第一次看到这种蛋糕…",
      "这个蛋糕对我来说有点太大了…",
      "我在想那些餐点究竟有多么美味呢。",
      "浓厚的酱汁中能尝到蔬菜与肉的鲜甜…",
      "可、可是……要是让牠饿肚子，牠会很可怜的喔？"
    ]
  },
  "u126001": {
    "bill": [
      "好厉害……！",
      "哥哥很厉害呢。",
      "啊，这个不错呢♪",
      "是吗？那就太好了♪",
      "呵呵♪买东西也很快乐呢♪",
      "非常可爱──开、开玩笑的。",
      "为什么只是玩水就这么地高兴呢。",
      "或是可爱的生活杂货店好像也很棒…",
      "太好了♪呵呵，那要不要来握个手呢？",
      "吉欧‧格黑纳能平安无事还真厉害……",
      "明明如此，我却觉得很高兴能一起旅行。"
    ],
    "approval": [
      "说谢谢…",
      "居然向我道谢。",
      "我、我怎么会…",
      "不过，真的可以吗？",
      "真的吗？真期待……♪",
      "有时候会发现她突然就不见了。",
      "只是请教他人也是出色的贡献……？",
      "居然为了别人，就想也不想地挺身而出。"
    ],
    "failure": [
      "不行吗……？",
      "真的很对不起。",
      "……恢复魔法不行。",
      "已经无法阻止自己了。",
      "就连我自己都无法信任。",
      "可是，只是这样是不行的。",
      "无法说出口的……情感……？",
      "我在现实的生活，根本无法相比…",
      "这件事说出口，就真的、无法挽回了。",
      "非常抱歉，对各位使用了粗暴的方式。",
      "对一个成年男人这样说很失礼吧，抱歉。"
    ],
    "idle": [
      "我一直…",
      "一起做咖哩。",
      "我们一起去找吧！",
      "随、随便说说的…",
      "我好担心，好担心。",
      "……普蕾西亚，怎么样？",
      "连我自己也一直都搞不懂。",
      "哥哥你们也辛苦了♪呃，咦？",
      "只是稍微说个话，没关系的。",
      "就差一点了，普蕾西亚♪加油！",
      "呵呵，听你这么说我就放心了。",
      "虽然我总是认为根本不需要什么理由…",
      "这样啊……真可惜。难得又见面的说……",
      "这样啊……那我会再努力生气一下看看♪",
      "不过，之后我和哥哥一起努力接待客人。",
      "我们先躲在岩石后面稍微观察一下情况吧。",
      "这也是修行……我、我明白了。我会加油的！"
    ],
    "click": [
      "那、那个…",
      "请问是……？",
      "呜呜，好害羞…",
      "……！这……那个……",
      "我想说的，不是那个意思…",
      "……那个。那么，我选战──",
      "那、那个……还要继续吗……？"
    ],
    "warn": [
      "咦？小饭团跟著过去了。",
      "而且还有小饭团和小乐在。",
      "──！普蕾西亚的肚子……！",
      "吃饱后我们再一起去洗澡吧…",
      "哇……！这顿晚餐看起来好美味喔♪",
      "来吧，吃饭啰～希望这个合你胃口……",
      "呃……泡完澡后喝了麦酒……然后呢？",
      "是呀♪而且还多了小饭团跟小乐这两个伙伴。"
    ]
  },
  "u126101": {
    "bill": [
      "快乐的事。",
      "嗯。开心。",
      "咻──开心。",
      "嗯。好快乐、呢。",
      "她还活著。太好了。",
      "勇气。真厉害。顽强。",
      "晚餐，好厉害。流口水……",
      "在哪？吃了吗？",
      "骰子滚滚。一，二，三……赢了。",
      "很开心……不是那样的喔，普蕾西亚酱。"
    ],
    "approval": [
      "要帮忙。",
      "谢谢。夏天。",
      "知道了。谢谢。",
      "……会打扰吗？",
      "嗯。拜托、你了。",
      "谢谢。哥……哥。",
      "……噗……谢谢，招待。",
      "有些、时候……真的吗……？",
      "我们才是。谢谢你们、相信我们。谢谢。"
    ],
    "failure": [
      "没办法。",
      "好寂寞……！",
      "……不行吗？",
      "所以，很寂寞。",
      "过度保护，不行。",
      "一直、一直很寂寞。",
      "……嗯。我很，抱歉。",
      "……输掉了。好遗憾……",
      "你醒了。潜入调查，失败。",
      "嗯呜……好难受……好痛苦……",
      "我知道，寂寞。因为，之前，是一样的。"
    ],
    "idle": [
      "辛苦了。",
      "一起吃吧？",
      "嗯。会加油。",
      "嗯。要加油。",
      "加油。",
      "我一直，在想。",
      "嗯。要做。修行。",
      "还、练习了，魔法。",
      "呵呵。一起吃、喔。",
      "别担心。不可怕，喔。",
      "武者修行──的意思。",
      "嗯。不勉强自己。加油。",
      "一直，一直，都是、这么想。",
      "……！……好。一起。特训。",
      "吞口水。……下次、我试试看。",
      "嗯。对了。哥，要不要来我家、住？",
      "………………为什么。愿意、陪我，一起来？"
    ],
    "click": [
      "害羞了。",
      "吓我一跳。",
      "怎么了，哥？",
      "宴会。欢迎。",
      "……怎么了吗？",
      "我叫普蕾西亚。",
      "？有谁、叫我吗？",
      "是那里的，那个吗？",
      "普蕾西亚。……我的名字。",
      "这副、模样，吓到……他们了……",
      "哥。早安。之前，救了、我，谢谢。",
      "不对。不是说那个。是我们，要变强。我们。"
    ],
    "warn": [
      "好吃吗？",
      "感觉好好吃。",
      "肚子咕咕叫。",
      "肚子也是。空了。",
      "肚子……好饿……",
      "……看起来好好吃。",
      "嗯。吃到，十分饱。",
      "类似肚子饿？之类的？",
      "♪好好吃。哥，啊～嗯。",
      "软绵绵的……好像很好吃……",
      "肉包。好吃。我是。普蕾西亚。",
      "那里，好大颗的可丽露。看起来好好吃。"
    ]
  },
  "u126401": {
    "bill": [
      "太好了……",
      "讨伐成功了♪",
      "嘿嘿，太好了呢♪",
      "说到可爱就是猫咪了！",
      "太好了，看来你没事呢。",
      "哇～大家都好开心地跳著舞♪",
      "这种感觉说不定就是安心呢！",
      "是的话我们说不定实验成功了呢！",
      "能顺利获得许可真是太好了呢──♪",
      "虽然没有实感，但是我觉得非常开心！",
      "而且──一起做开心的事情，会更开心！"
    ],
    "approval": [
      "非常感谢！",
      "非常感谢！好～！",
      "确实，是很突然啦。",
      "嘿嘿，我也要说谢谢呢。",
      "咦咦！可以吗？哇～谢谢！",
      "那么骑士先生，请你抱住我♪",
      "就拜托骑士先生帮我填充午饭了♪",
      "当然不只是因为你会帮我充电喔！",
      "如果需要帮忙的话，就放心交给我吧！",
      "哇！？魔物们突然变得超有活力的！？"
    ],
    "failure": [
      "对不起！",
      "我搞砸了吗？",
      "我有难过成功吗？",
      "让内心感到痛苦的事。",
      "没办法，完全听不到了。",
      "那时的事我真的感到很抱歉。",
      "哇！？没能完全闪开，真抱歉！",
      "那就不行呢！波波爷爷，很抱歉！",
      "然后这前面没办法再往下走了呢？",
      "啊哈哈♪我误会了！小凤，对不起！",
      "对不起～！我本来正打算去跟你说的～！",
      "难道是波波爷爷的实验又失败了吗──？"
    ],
    "idle": [
      "如何呢？",
      "啊，对了！",
      "要加油哦，小凤！",
      "今天也是一大群过来。",
      "我也要去和大家一起跳舞！",
      "就为我准备了巨型克萝茜骨骼…",
      "就为我准备了巨型克萝茜躯体…",
      "虽然我用力抱著你，不过请放心！",
      "啊！沃尔加诺♪守卫工作辛苦了～！",
      "今后也请一直和我在一起，骑士先生！",
      "今天也拿出百分之百的干劲来加油吧！",
      "跟平常的能量耗尽相比，总觉得哪里怪怪的？",
      "所以，骑士先生，我想在你这里工作！"
    ],
    "click": [
      "早上好！",
      "在那个方向…",
      "各位？怎么了吗？",
      "嘿嘿，我回来了！",
      "你好啊，骑士先生♪",
      "就往那个方向前进看看吧！",
      "波波爷爷！太好了，你来了啊！",
      "那个──公会？是什么东西啊？",
      "那个愿望，我现在也完全没有改变。",
      "视线感应器明明没有异常，究竟是怎么回事？"
    ],
    "warn": [
      "是点心鱼群哦。",
      "收集到了相当多的点心呢。",
      "我不太喝水所以都不知道！",
      "所以骑士先生，给我点心～♪",
      "门和墙壁都不是用点心做的吧？",
      "咦──饭团会变得像仓鼠一样呢！",
      "悲伤的感觉就像一个大蛋糕一样呢。",
      "收集点心，到了最后的冲刺阶段了！",
      "你捏的饭团也很美味喔",
      "刚才吃下的食物被完整地包装起来了！",
      "这就是这个世界的食物吗，感觉很好吃！"
    ]
  },
  "u126501": {
    "bill": [
      "完成了！",
      "哇，好可爱♪",
      "做了很美好的梦。",
      "这份巧思真不错呢。",
      "呵呵，那真是太好了呢。",
      "很神奇地让人觉得安心。",
      "对于你的心意我感到很高兴…",
      "那真是太好了。这样我就放心了。",
      "能与你体验同样的感动，吾很高兴。",
      "多亏有你，我度过了一段很开心的时光。",
      "各位所做的这一切，令我感到非常高兴。"
    ],
    "approval": [
      "啊哈哈，怎么可能。",
      "居然让我有这种感受…",
      "居然这么轻易就散掉了。",
      "非常感谢你响应我的召唤。",
      "骑士，能请你为我们带路吗？",
      "怎么会……！？也太过残忍……",
      "你接下来能不能也继续守护她呢。",
      "当然，我也很感谢你的用心…",
      "呵呵，感谢你愿意听我这么任性的请求♪"
    ],
    "failure": [
      "这可不行。",
      "真的很对不起。",
      "各位来宾，非常抱歉。",
      "虽然很遗憾，不过恐怕是…",
      "这是多么悲伤、又惨痛的事啊。",
      "记忆很模糊，没办法清晰地回忆起来…",
      "做出试探你们般的举动，实在非常抱歉。"
    ],
    "idle": [
      "一起到那边…",
      "两位，辛苦了。",
      "我们就一起享用吧。",
      "咦！？后来怎么样了？",
      "总是会有人陪在我身边。",
      "大家一起寻找传说食材吧。",
      "我总是忍不住想到这些事。",
      "那我们今天就结束在这里吧？",
      "请、请等一下，请让我做说明…",
      "我也是，总是一不小心就用太多了…",
      "不，不是的。我们今天是来送礼物的哦。",
      "我完全不知道，要如何有效率地寻找东西。",
      "仔细一看，有不少人成双成对走在一起呢。",
      "每当要做出决断时，内心总是会感到迷惘…",
      "所以，那个……骑士你，最近过得如何……？"
    ],
    "click": [
      "那、那个…",
      "而且那个样子是！？",
      "究竟会发生什么事呢…",
      "骑士？你怎么了吗……？",
      "答案……就是……那个啊……！",
      "呼、呼……那个……接下来是……",
      "为了看清谁才是适合那个职责的人。",
      "……怎么了？战斗的时候，竟然分心……",
      "嗯……怎么了吗？我的脸上有什么东西吗？",
      "怎、怎么了吗？我的脸上有什么东西吗……？"
    ],
    "warn": [
      "好好吃…",
      "点心，我记得是…",
      "哎呀，是蛋糕……？",
      "这次的菜单，是炸点心。",
      "要是她不想吃我做的点心…",
      "在这美味面前，我形同赤裸…",
      "呵呵，每个看起来都好好吃♪",
      "而且不久前，国内的布丁也短缺过。",
      "拿来当伴手礼的点心放哪里比较好呢？",
      "有这么好吃吗？我也来品尝一小口吧……",
      "从吾之都城将布丁搜刮殆尽的可恶恶灵…"
    ]
  },
  "u127701": {
    "bill": [
      "太好了。",
      "真厉害…",
      "先不论厉不厉害。",
      "但是我过得很开心。",
      "我并没有感到高兴！",
      "为了能变得更厉害。",
      "才能顺利抵达这里的。",
      "骑士先生果然很厉害啊…",
      "能够远端操纵的船还真厉害呢。",
      "她会不会知道些厉害的招式呢？"
    ],
    "approval": [
      "谢谢你。",
      "怎么可能做出这种事！",
      "这种地方居然会有树根。",
      "骑士先生，今天很谢谢你！",
      "这都是托骑士先生帮忙的福喔！",
      "我必须回报你帮忙我这件事才行…",
      "等会儿会感谢你们的！两位也要加油哦♪"
    ],
    "failure": [
      "不行不行！",
      "没办法去啦…",
      "……对不起。",
      "但是，真的很抱歉。",
      "我才没有觉得遗憾！",
      "我都一直觉得很不甘心。",
      "我的力量没办法治疗重伤…",
      "什么都做不到这点，让我很不甘心…",
      "怎、怎么这样……果然，我没办法……",
      "像现在一样派不上用场，让我更痛苦啊。",
      "你们突然跑回来，我们根本来不及准备餐点。"
    ],
    "idle": [
      "对、对了！",
      "联络上啊？",
      "因为我们一直在一起！",
      "外面今天天气也非常好哦。",
      "为什么大家都不认真工作呢…",
      "今天天气也很好，真是太好了。",
      "他总是发明一些更神秘的东西…",
      "要是你看见她了，请立刻告诉我！",
      "而且照顾大家也是我们的工作啊。",
      "打扫王座之厅也是女仆工作的一环。",
      "干嘛从刚刚就一直假装不在意的样子！",
      "才不会！而且我又没有一直绕来绕去！",
      "不对，现在不是能一直讲话的时候呢。",
      "我这就去拿给你，你乖乖在床上休息哦。",
      "明明一开始就认真工作绝对会比较好啊。",
      "而且我很擅长这种要观察细节又踏实的工作！"
    ],
    "click": [
      "叫我老姊啊！",
      "不对，不能吓到！",
      "那个，骑士先生。",
      "那副模样是怎么回事…",
      "波波爷爷？请问怎么了吗？",
      "那个，请给我这个发夹──",
      "难道，那个时候也是──！？",
      "也不知道以后会发生什么事啊。",
      "厨房的话在那边……有什么事吗？",
      "那个人也是龙人族，然后她很强对吧？",
      "那边那个大洞的旁边，树枝上有很多果实！",
      "那个那个……！倒、倒不如说正好相反……！"
    ],
    "warn": [
      "好好吃喔…",
      "这个非常好吃！",
      "仓鼠饭团……？",
      "城堡里的大家给我们做了点心呢。",
      "这居然是看起来这么美味的料理…",
      "大家一起吃饭，就是这么特别的事吧。",
      "温暖……？这个布丁，我有好好冷却了呢……",
      "啊──！城墙的海绵蛋糕，变得乱七八糟……！",
      "好香的味道♪……不是，你说的好地方是指吃饭的地方吗？"
    ]
  },
  "u127801": {
    "bill": [
      "就那么开心吗？",
      "也没那么厉害啦。",
      "……祝你们旅途顺利。",
      "哦……这机器还不错嘛。",
      "这个御手洗团子相当不错呢。",
      "所以必须让它顺利完成才行。",
      "骑士先生，那个东西完成了喔。",
      "……这提议不错呢，我会考虑的。",
      "但是他留下来的话老姊会很高兴吧。",
      "哦──虽然不太懂，但真是太好了呢。",
      "呵呵，成功了。比想像中还有成就感呢。",
      "虽然温泉也不错──但我还是有点好奇呢。"
    ],
    "approval": [
      "请你蹲下。",
      "啊？意外什么？",
      "好啦好啦，请你冷静。",
      "骑士先生也意外地好搞定…",
      "咦？真的启动了？骗人的吧？",
      "我只是按他说的帮忙就是了。",
      "那么，骑士先生也能帮忙搬吗？",
      "怎么可能，我没有破坏它的打算。",
      "骑士先生被拜托通常就会说好吧。",
      "也多亏了这样，连我都被派来帮忙…",
      "哎呀，兰德索尔已经完全修复好了呢。"
    ],
    "failure": [
      "……对不起。",
      "没什么……抱歉。",
      "就算无法阻止姊姊…",
      "人类是没办法持续全速奔跑的啊。",
      "顺带一提，从正面打击是不行的。",
      "不亲手揍露莎一顿，我实在不甘心。",
      "回去之前不把工作好好完成可不行。",
      "要持续行动的话，缺少从容是不行的。",
      "稳住高层的话，姊姊就也应该无法讲话了。"
    ],
    "idle": [
      "加油，老姊。",
      "我说明过了吧？",
      "为什么会聚集在一起。",
      "姐姐总是喜欢大惊小怪。",
      "这也在女仆的工作范围内。",
      "明明只是担心我、体谅我…",
      "和许多人见面，见识到许多东西…",
      "和我这个可爱女仆一起外出如何？",
      "那，话说回来，骑士先生在做什么？",
      "话说，其实我最初就已经决定好了。",
      "辛苦了。我就相信你一定会生还喔。",
      "话说，总觉得这很像在立Flag呢。",
      "没有任何状况呢。只有几个定期报告。",
      "是的。虽然至今我们已经报告多次了……",
      "如果一直以全速奔跑，身体是会崩坏的。",
      "啊，对了，不然我也让你心情雀跃起来吧。",
      "那之后必须更努力的时候，又该如何是好？"
    ],
    "click": [
      "怎么了吗？",
      "那个超星系…",
      "波波爷～你在吗～？",
      "到底发生了什么事呢。",
      "关于那点，那个笨蛋老姊…",
      "觉得什么事都必须傻傻地努力才行。",
      "那个秘密兵器并不是做完就结束了吧？",
      "哎呀，到了呢。咦？骑士先生？怎么了吗？",
      "这只能猜测是城堡的地基发生了什么事……",
      "所以，可以把那个数据的取得交给我来做吗？",
      "毕竟我也帮忙制作了那个，了解大致的机制…"
    ],
    "warn": [
      "点心还没好喔，骑士。",
      "甜甜咸咸的酱汁恰到好处…",
      "哈～吃饱了吃饱了。已经塞不下了～",
      "这就是骑士先生常买来当点心的布丁…",
      "比方说，城堡和房子偏偏要用点心来建造。",
      "我还不能吃东西，但想和大家一起围著餐桌。"
    ]
  },
  "u129001": {
    "bill": [
      "太好了…",
      "真的很开心。",
      "总觉得，好可爱…",
      "总之，这下目的完成了。",
      "骑士先生……太好了……",
      "快乐小猪真是不容小觑呢。",
      "今天来这里，真是太好了。",
      "你那么高兴，我感到很开心…",
      "照这个样子，看来能顺利达成目的…",
      "都是因为幸福感而雀跃不已的错吧。",
      "更何况，我听了也不会感到开心有趣。",
      "一定能够梦见，不同于以往的开心梦境。"
    ],
    "approval": [
      "拜托你。",
      "我很感谢。",
      "但是怎么会。",
      "居然还会关心我。",
      "……因为是夏天啊。",
      "居然会在梦境中睡著。",
      "怎么会……为什么……？",
      "谢谢。那么……我试试看喔。",
      "如果在这途中，发生了什么意外…",
      "没想到我竟然会中这种单纯的圈套…",
      "没想到你竟然一路闯进我的睡梦里来。",
      "骑士先生很努力地在帮忙，这我知道喔。"
    ],
    "failure": [
      "糟糕了。",
      "这样下去不行。",
      "再也，无法复原了。",
      "已经再也，不会痛苦了。",
      "这是一件非常痛苦的事。",
      "我已经，不想再更加痛苦了。",
      "我也无法，再知晓你的喜悦了。",
      "我们也无法擅自决定她们的未来。",
      "还有需要张大嘴巴才能吃的也不行。",
      "我已经无法、再承受更多次的轮回了。",
      "虽然一切都结束了，无法改变任何事…",
      "如果是在塔中，就能够让程式无法干涉。"
    ],
    "idle": [
      "你放心。",
      "没关系的…",
      "不，没关系。",
      "说点什么如何？",
      "加油喔，骑士先生。",
      "这样就能说明现况了。",
      "你觉得，怎么样…………？",
      "但如果这就是她所谓的加油…",
      "一直把自己的想法强加于我。",
      "偶尔，也能稍微听见你的声音。",
      "虽然已经怎么样都无法改变了。",
      "不过我之前一直，都跟她在一起…",
      "我，一直都渴望著──这样的情景。",
      "关于我一直看著的，骑士先生的事情…",
      "两人一起，创造新世界，为了打造理想乡…",
      "虽然有稍微在意的事，但是已经没关系了。",
      "是在重现跟骑士先生一起，造访过塔的某人？",
      "跟骑士先生一起玩耍，只属于两个人的夏天。"
    ],
    "click": [
      "你好吗？",
      "……怎么了？",
      "你来找我了呀。",
      "早安，骑士先生。",
      "看来都道别完了吧。",
      "……嗯。早安。骑士先生。",
      "那个…………虽然，话是没错。",
      "就到那个树荫下，等待骑士先生吧。",
      "我的、事……？那个……哇──！？",
      "有时候，那个向导小妖精，会让骑士先生",
      "怎、怎么回事，突然感觉痒痒的──哈啾。"
    ],
    "warn": [
      "难不成，是肚子饿了……？在这种情况下……？",
      "好吃…？这种感觉，就是这个？不知为何…能接受",
      "不需要。我只要有魔力，就不会感觉到饥饿或口渴。",
      "如果是我的话，能够将极致美味的料理，提供给骑士先生。"
    ]
  },
  "u129601": {
    "bill": [
      "够了──随你高兴吧。",
      "视察──多亏有你才能顺利进行。",
      "太好了──是吗。嗯──或许，是吧。",
      "你是真的觉得──跟我在一起很开心吗？"
    ],
    "approval": [
      "谢谢你。",
      "──谢谢、你…",
      "…………真的吗？",
      "您──是认真的吗？",
      "──那请你快一点。唉……",
      "你突然向我搭话，是你不好。",
      "──所以说，请你也提高警觉。",
      "但如果，可以拜托你──我想就拜托吧。",
      "你实在是帮大忙了。"
    ],
    "failure": [
      "无法理解这个人。",
      "我才该说──对不起。",
      "──真的非常抱歉。皇女。",
      "我只是无法默默袖手旁观。",
      "…………──抱歉失礼了。",
      "不行，这个──更没有办法。",
      "那些人，应该也已经放弃回去了…",
      "遗憾──？皇女，不是买下了梦想吗？",
      "我就无法得知──这个城镇的事情了。"
    ],
    "idle": [
      "──详细说说看吧。",
      "就一直在勉强自己吧。",
      "手一直动个不停──…",
      "虽然──忍耐也没关系…",
      "只要不是一起行动的话。",
      "你也差不多──该睡了吧。",
      "什……可是……今天是──",
      "我当时觉得，这样也没关系。",
      "那种东西，其实无所谓──话说…",
      "──行动。要一起行动，也可以。",
      "……那么──下次，再一起玩吧。",
      "是个好情报──我会向皇女报告的。",
      "一点，都不好，但是──我一直认为…",
      "话说，我们──本来，就是陌生人吧。",
      "无论如何──这已经是──死了，对吧。",
      "关于那点请不必担心 请各位移动到庭院",
      "这边……？是什么，再多说明一些──啊。",
      "毕竟处在这种世界。再多的准备都不嫌多──"
    ],
    "click": [
      "唔，那个……",
      "──我没有害羞。",
      "…………什么事……？",
      "那个──那么，我们回去吧。",
      "那个，蓝色的也是──食物吗？",
      "比起那个──必须应对敌人才行呢。",
      "……我知道了。那个────璃亚。",
      "…………──那个。是很重要的人吗？",
      "……──那个，我开动了──…………♪",
      "──早安。今天──不是预定要继续休假吗？",
      "全身都有种闷闷的不悦感──这是怎么回事？"
    ],
    "warn": [
      "…………并不难吃。",
      "…………这个也──很好吃。",
      "──没有。只要能够补充营养，吃什么都可以。"
    ]
  },
  "u129701": {
    "bill": [
      "反而该高兴才是。",
      "这股气势真不错。",
      "是否能顺利活用，端看恁们自身。",
      "来，默涅呀？让奴家看看汝可爱脸蛋。",
      "但凡可爱孩子之意志，与奴家同在──",
      "实乃令人爱不释手，欲轻掐一番之可爱。",
      "现下，欲高兴仍为时尚早。那些村民们如何了？",
      "莫内依旧戒备心十足，不过…那样的一面也很可爱呢",
      "那么，恁们带回来的魔物的料理，看来也快要完成了。",
      "且先为那可爱的孩童们，备上一道撩拨童心之佳肴吧。"
    ],
    "approval": [
      "万分感谢。",
      "哎呀，且慢。",
      "实在感激不尽。",
      "哎呀，说起汝等。",
      "非常感谢诸位谅解。",
      "──哎呀，真让人怀念。",
      "能否劳烦恁，助咱们一臂之力？",
      "怎么会呢──不，奴家才要致歉。",
      "哎呀呀，奴家之随从所言何事呢？嗯……",
      "不仅是此次导览，亦非常感谢恁的关心。"
    ],
    "failure": [
      "实在抱歉。",
      "不，万分抱歉。",
      "呵呵呵，真是抱歉。",
      "对各位真是万分抱歉。",
      "因此奴家也无法传授经验…",
      "将无法跨越即将到来的难关。",
      "恁似乎有无法置身事外之理由。",
      "万分抱歉，奴家说得太拐弯抹角了。",
      "默涅──也罢。来不及了。没办法──",
      "没办法。只得演上一出拙劣的戏了呢。"
    ],
    "idle": [
      "若是平常…",
      "无论如何。",
      "汝意下如何？",
      "辛苦了。默涅。",
      "恁已经可以放心了。",
      "默涅呀，汝说说吧？",
      "好好努力吧，蛇之么女。",
      "感谢诸位支持，辛苦了。",
      "此次报告奴家已仔细读过。",
      "──米亚呀。准备是否就绪？",
      "不妨以此为用餐兼修行之道。",
      "由于判断仓促，事前毫无准备。",
      "因此奴家才准备了合适的项圈。",
      "近日来，一直被稍嫌繁忙的公务缠身。",
      "待恁定下心意，无论何时都请告诉奴家…",
      "请将恁口中所说的准备继续藏在恁们心中。",
      "嗯，实乃极佳之香气。米亚呀？感觉如何。",
      "骑士殿将如何应对，还请让奴家拭目以待。",
      "平时于吉欧‧格黑纳，便持续探究彼些魔物。"
    ],
    "click": [
      "那个默涅…",
      "初次见面。",
      "这是怎么了呢？",
      "请问有什么事呢？",
      "奴家会欢迎恁们的。",
      "但是，比起那个──呵呵。",
      "看。汝之主人来迎接汝了。",
      "还请原谅奴家未能迎接的无礼。",
      "今日初次见面，往后万事还请多相助。",
      "奴家是皇女涅妃‧涅罗，诚挚欢迎两位到来。"
    ],
    "warn": [
      "美味非常。",
      "不论何者皆美味非凡。",
      "嗯～嗯，很美味很美味。",
      "然而表象美味并非其真髓所在。",
      "此乃恁倾注真心，为奴家捏制之饭团…",
      "现下时机正巧，该魔物，亦是美味非凡。",
      "然而若能使出相应技术，奴家保证，定会升华为天上美味。"
    ]
  },
  "u130001": {
    "bill": [
      "被说过可爱…",
      "不错，整个都来劲了呢。",
      "很好很好很好～好棒好棒好棒～",
      "爆冷门中奖就这么让你开心吗。",
      "当然，也不是所有事都这么顺利。",
      "他们说过等车子完成就会开始行动。",
      "难不成，你是被欺负会感到高兴的类型？",
      "本来想说偶尔讨好一下上面的人也不错…"
    ],
    "approval": [
      "怎么可能说得出口。",
      "给我心怀感激地收下！",
      "──哈，怎么可能呢？",
      "──我怎么可能会看书。",
      "小子你，意外的很难缠呢。",
      "云朵的形状，意外的很有趣喔。",
      "其实是我想帮你才出手帮忙的…",
      "……哈。那怎么可能，别小看我们。",
      "真没想到竟然能在这种地方看到它。",
      "作为补偿你就跟著我一天，帮我把风吧！",
      "小妹就算了，二妹居然会这样吵著说想要。",
      "哎呀呀，场面冷掉了……我来稍微加温一下吧？"
    ],
    "failure": [
      "……不行吗。",
      "抱歉，给你添麻烦了。",
      "那什么东西，我无法理解呢。",
      "但每个都是，不超过三天就放弃了。",
      "正因为是自己选的，失败了也能接受。",
      "没办法预测接下来会变成什么形状不是吗？",
      "而且如果带著这东西，我就没办法甩开追兵了。",
      "唉呀，这可不行啊。我还有个不是红发的妹妹呢。",
      "如果重要关头车子不见，他们应该就没办法作战了。",
      "哈！所谓的决胜负，害怕的那一方就输了啊！──看招！！"
    ],
    "idle": [
      "话说，嗯？",
      "你跟我一起。",
      "小子也一起来！",
      "……那又怎么样？",
      "小子也要保重喔。",
      "也就是一无所有的状态…",
      "俗话说事不过三，对吧♪",
      "要不要干脆一起抢过来呢。",
      "今天要办的事，就是关于她的。",
      "别担心，我喝葡萄酒，小子喝果汁。",
      "那么就得一直陪我玩到我满意为止喔♪",
      "难道连你也要对我用钱的方式指指点点的？",
      "……啧！所有人全部一起开溜了是吧……！",
      "我今天就用你的战利品来弹奏一曲给你听吧！",
      "对才刚见面的小子，说了这么多无聊的废话。"
    ],
    "click": [
      "比起那个──",
      "初次见面啊。",
      "二妹那个笨蛋…",
      "怎么了，一脸惊讶…",
      "我并没有那个意思──",
      "那时候小子你好像是没有兴趣。",
      "怎么了小子，表情看起来很畅快呢。",
      "那是怎么了。怎么会有客人跑进赛道内。",
      "依她那个体型，应该会很引人注目的吧…",
      "──那个狡猾的小偷，正在往这个方向逃呢。",
      "嗯？怎么了？"
    ],
    "warn": [
      "我想想，喝个酒睡个午觉…",
      "有啊。真是厉害，都是些好喝的酒呢。",
      "喜欢喝的酒，想做的事想抓的猎物，都是。"
    ]
  },
  "u130101": {
    "bill": [
      "我好开心！",
      "我很开心。",
      "好棒的情境…",
      "啊～真开心。",
      "虽然这情境不错…",
      "好像变得开心起来了。",
      "作为有著超厉害姊姊的妹妹！"
    ],
    "approval": [
      "谢谢你…",
      "意、意外地…",
      "竟然像那样…",
      "呵呵，谢谢你。",
      "谢、谢谢你的称赞！",
      "欠骑士先生的、恩情…",
      "哎呀，我我、我在说些什么…",
      "不要啊啊啊～！？救命～～！！",
      "讨、讨厌啦，请别惊讶成那样。",
      "这里是梦境世界，所以不会有人来帮忙…"
    ],
    "failure": [
      "唔、不行！",
      "搞、搞砸了…",
      "很、很抱歉……",
      "不、不行不行！",
      "唔、啊啊，对不起。",
      "毕竟，这也没办法嘛…",
      "好痛！吞口水也不行吗！？",
      "……唔！我是故意……失败的。",
      "糟、糟糕！得赶快去救她才行！",
      "这、这个嘛……对、对不起──！",
      "可是，我则是一个人就无法活下去…"
    ],
    "idle": [
      "也没关系吧？",
      "我一直都好害怕…",
      "总是自己随便乱来…",
      "不行不行，打起精神来。",
      "一家人又能生活在一起…",
      "可不能一直沮丧下去呢。",
      "而且，我今天、终于懂了。",
      "或是准备了梦境情景的某人…",
      "可以再继续和我一起庆祝吗？",
      "就算一直在一起，也没关系吧…",
      "而、而且骑士先生工作的样子…",
      "之前一起吃咖哩的时候也是这样。",
      "小庞克你们，请再加油一下喔……",
      "但是最近，也许因为盗贼家业的影响…",
      "为了姊姊她们回来的那天，我要加油才行…",
      "真是的～不知道会怎么样害我超级紧张的。",
      "咦？这附近天气很好，我想说要来晒衣服……"
    ],
    "click": [
      "那、那个…",
      "可是，那个…",
      "那个、骑士先生。",
      "究竟发生什么事了？",
      "啊，那个袋子是……！",
      "请问，我们，在往哪里走呢…",
      "那个淘汰赛，就是在这里举行对吧。",
      "呀～！？那个人从车上跳下去了！？",
      "待在这里的期间，发生了很多让人害羞的事。"
    ],
    "warn": [
      "吃晚餐？",
      "好好吃…",
      "哇，好好吃。",
      "一直走下来，肚子就…",
      "请你留下来吃晚餐吧。",
      "咦？因、因为很好吃……",
      "我煮了很多，请你要吃饱喔。",
      "咖哩，一个人吃也不好吃啊。",
      "但其实只是我想请骑士先生吃饭…",
      "噫欸欸欸～！！我不是点心啦～！？",
      "真想一直看著骑士先生开心地吃东西…"
    ]
  },
  "u130201": {
    "bill": [
      "很厉害吧～♪",
      "你是梦到多美好的梦了～？",
      "这是不可能的～♡我的机器是完美的♡…",
      "你干嘛慌啦～～ｗｗ啊，难道是在开心～？",
      "唉～太好了～我还在想说万一你死了该怎么…",
      "啊，难不成是因为我骑在你身上，觉得很开心？",
      "去找能搭配新衣服的可爱项链～♡哥哥当然会买给我吧。",
      "唔哇……超～恶心！我又不是为了让你开心才欺负你的。"
    ],
    "approval": [
      "哎呀，已经没了。",
      "骗人，还有魔物吗！",
      "呃…………真的假的？",
      "呜哇～我震惊了～ｗｗ",
      "居然把我说的话都听进去了？",
      "你居然最先想到这三人组啊。",
      "咦～～！？怎么会这样～～～！",
      "那～换下个实验啰♡干嘛惊讶？",
      "为什么突然就要我做新型车辆的设计啊～？",
      "噗噗ｗ杂碎哥哥，很厉害嘛♡居然能让倭姊动摇♡",
      "还又点了一杯～！？啊～居然直接丢掉！？真过分～！",
      "咿嘻嘻♡捕捉完毕～♡抓到杂碎哥哥了～♡是说真的假的？"
    ],
    "failure": [
      "啊，糟糕！",
      "无法集中精神～！",
      "糟糕，天啊天啊…",
      "呜～好苦喔～好饿喔～",
      "没办法，要不要帮帮你呢——",
      "不甘心的话就回点什么吧～？",
      "那只杂毛鳄鱼真让人无法置信～！",
      "啊—都不行啦！真是的，不可以这样！",
      "可以对杂碎哥哥做痛痛或糟糕的这样那样…",
      "好痛喔！呜呜～不要用镰刀戳人家的屁股啦～",
      "里面还放了我的照片，半夜寂寞时可以看喔～你会嚎叫吗？",
      "唔耶！！？反、反对暴力～！哥哥救救我～！对不起啦～！"
    ],
    "idle": [
      "进度如何～？",
      "各就各位～准备～♪",
      "而且还一直不醒来！",
      "呀哈哈哈哈♡如何啊？",
      "讨厌。不要一直戳人家啦～",
      "话说，哥哥明明是我抓到的～",
      "快点快点，笨菜姊，加油♡加油♡",
      "加油♡加油♡别输给什么魔物喔～♡",
      "讨厌～叔叔，你也太没脑袋了吧～♡",
      "啊，笨菜姊，我下次想吃蛋包饭～♡",
      "我有确实准备好专属杂碎哥哥的工作喔♡",
      "不用担心～♡我才不会被那种蜥蜴干掉呢～！",
      "话说～送人家颈链，你知道是什么意思吗～？",
      "像是讨伐委托的事，一起约会时的事之类的～！",
      "话说，仗著自己是客人～就想让人家叫你主人～？",
      "你有点用力过猛啰～一直在抖耶ｗ嗯，我知道你很拼命啦。"
    ],
    "click": [
      "哼，就算没有那个杂碎哥哥…",
      "因为倭姊叫我要全力去做啊～",
      "咦，哥哥，你真打算接那个委托？",
      "不过以看门狗来说，你好像有点弱弱的～♡",
      "杂碎哥哥当时投影的那个，真的让人有够火大～！",
      "那个阴沉又土气的眼镜，召集了一群同伴就得意起来了。",
      "愣在那边是怎么了～难不成～是以为我真的会跟你亲亲？"
    ],
    "warn": [
      "好吃吗？",
      "我也来喝个饮料～吧♡",
      "是说，你衣服喝的饮料好像比脸还多。",
      "是因为杂碎哥哥请客，才会觉得好吃？",
      "一边吃甜点最棒了～♡欸欸，哥哥也想吃吗？",
      "啊～真是的～！我一辈子都不让牠们吃饭了～！！",
      "嗯呵呵♡这边的也超棒的～♡稍微酸甜点也不错呢。",
      "好滋润干渴的喉咙～♡倭姊喝葡萄酒时也是这种感觉吗～？"
    ]
  },
  "u130901": {
    "bill": [
      "好、好厉害！",
      "有玩得开心吗！",
      "太厉害了，我好尊敬各位！",
      "嘿嘿，厉害什么的可不敢当！",
      "快乐的时光一转眼就过去了呢…",
      "啊，我，为什么会觉得很安心啊！",
      "再过一会，至今的这段快乐时光也要…",
      "内向害羞的情侣也能安心享受的摩天轮。",
      "哇啊！你们想了各种点子呢！太棒了！这些全部都采用！"
    ],
    "approval": [
      "可以吗？",
      "是真的吗！？",
      "怎么会，我没事的！",
      "能、能能能请你帮忙吗！",
      "怎、怎么会！那样不就……！",
      "无论如何都想回报她的恩情！",
      "痛痛痛～这种地方居然也有瓦砾…",
      "我根本没想到还有这种使用方法。",
      "多亏大家的帮忙，把魔物都赶走了…",
      "所以说如果，要是这些恩情全部还清了。"
    ],
    "failure": [
      "对不起…",
      "我输了～！",
      "搞搞搞搞砸了！",
      "对、对不起～！",
      "不、不行不行！",
      "不好意思让各位这么担心！",
      "对、对对对不起，都是我不好！",
      "咖啡杯的事情真～的是非常对不起……",
      "呜……！！说的也是呢！我不会哭的！！"
    ],
    "idle": [
      "怎么样！",
      "就从今天！",
      "大家辛苦了！",
      "可以和我一起去饭店吗…",
      "但是但是，我要努力才行。",
      "所以就有了建造饭店的计划…",
      "话说，完全睡不著啊～～～！",
      "今天一天下来你觉得怎么样呢…",
      "我们大家一起想了很多办法呢。",
      "我的心都一直一直扑通扑通地跳。",
      "明明还得为晚上的游行做准备啊～！",
      "我的心脏却不知道为什么一直怦怦跳…",
      "总是抬头仰望的天空，就展现在我眼前…",
      "今天一天也辛苦了♪我来按摩，请趴下吧♪",
      "这样子看著相同的景象也有聊天的话题呢♪",
      "明明总是看著，却好像初次见到的景色一样…"
    ],
    "click": [
      "那、那个…",
      "明明觉得很害羞…",
      "我又做错什么事了吗…",
      "好、好的，是什么事呢！？",
      "哈哇哇，抱歉吓到你们了！",
      "对了，请问你喜欢游行吗！？",
      "怎么了？有什么不对劲的地方吗……",
      "不光是那个人，还有很多人也回去了！",
      "？──好、好的！不管是什么事都请告诉我！"
    ],
    "warn": [
      "肚子饿不饿？",
      "布丁跟冰淇淋跟泡芙…",
      "谢谢你请我吃便当～！！",
      "是搭乘游乐设施，还是吃饭的时候。",
      "是的！使用的水晶糖也是特制的，很甜很好吃喔♪"
    ]
  },
  "u132001": {
    "bill": [
      "我非常满足了。",
      "我很高兴你能理解。",
      "看来暂且是成功了呢。",
      "──好啦，这样就完成了。",
      "难得有人会说跟我在一起很开心。",
      "你称呼我为朋友，真的让我很高兴。",
      "──因为感觉你可以充分满足我的好奇心。",
      "如果能让你觉得不可思议，那就能说是成功了吧。"
    ],
    "approval": [
      "可以吗？",
      "真的很谢谢你。",
      "谢谢你救了我。",
      "居然就这样开始了。",
      "啊，我当然会帮忙喔。",
      "那么，就请你多指教啰。",
      "如你所料，我有事要麻烦你。",
      "我想请你当这次茶会的见证人。",
      "因为说了要帮忙你的人是我啊。",
      "我也可以帮忙你接下来要做的事情。",
      "竟然敢抢夺魔女的食物，真令人吃惊。",
      "竟然能被魔女直接施舍，你还真是幸运。"
    ],
    "failure": [
      "──抱歉。",
      "不确实做不行？",
      "那样让我很寂寞啊。",
      "抱歉，可以拉我一把吗？",
      "抱歉，我可能是听错了。",
      "虽然很遗憾，我没办法帮上…",
      "因此也没办法好好泡杯茶请你。",
      "看来没办法用单纯的方法解决呢。",
      "你会觉得不可思议也是没办法的事。",
      "这就是导致植物无法生长的原因吗？",
      "纵然拥有预测未来的力量，你还是输了。",
      "很抱歉……我感觉完全没有办法背起来……"
    ],
    "idle": [
      "就算是你也该…",
      "至少平时是如此。",
      "我想要一直看著你。",
      "想不到会要连续工作到那地步…",
      "看来我似乎不必担心什么怀疑了。",
      "就由我来为你准备崭新的未来吧。",
      "啊，我们可没有悠哉聊天的余裕。",
      "这个情况，可以说是野兽的本能吗。",
      "可以自由使用店里有的材料没关系吧？",
      "当然我是看准你工作结束了才跟你打招呼的。",
      "对了，大概就像你曾经说过的朋友那种感觉。",
      "先把要给你的谢礼往后延，你觉得这样如何？",
      "这全都要归咎于你准备好的可能性数量不足。",
      "那么，你可以告诉我你到这个地方来的目的吗？",
      "但是在被我的空间覆盖著的情况之下，就有办法了。",
      "只要你渴望，我甚至都做好公布世界的秘密的准备了呢？"
    ],
    "click": [
      "不在吗？",
      "我在等你呀。",
      "不，没什么事啦。",
      "你知道了我的名字。",
      "重新自我介绍一次吧。",
      "你真的想知道那个吗？",
      "我的名字是艾姬多娜。",
      "──欢迎来到魔女的茶会。",
      "你似乎不怎么忌讳那个单字呢。",
      "好冷淡喔。至少听我自我介绍一下嘛。",
      "哎呀，又因为自我介绍让人家提防戒备了──"
    ],
    "warn": [
      "连我的茶点也擅自吃掉…",
      "居然犹豫要不要喝掉少女亲手做的料理，这很伤人呢。"
    ]
  },
  "u132301": {
    "bill": [
      "太棒了。",
      "好，完成了！",
      "我开心不起来！！",
      "呵呵，啊～被看到太好了！",
      "总觉得做了一场很幸福的梦…",
      "既漂亮又可爱且甜美的公主。",
      "意思是我自然的模样也很可爱吗！",
      "记忆力真好，好棒♪……这不是重点！",
      "不过，我确实是有和望同等级的可爱啦。",
      "人、人真好……好棒！那我也来帮忙～♪"
    ],
    "approval": [
      "怎么会是啦！",
      "怎、怎么可能嘛。",
      "拜托了，不要阻止我！",
      "……为什么突然这么说？",
      "他居然要我用亲吻证明…",
      "怎怎怎怎怎怎么会～～～！",
      "拜托了……要成功啊……！",
      "来吧，成功吧……！拜托了！",
      "啊、啊啊、啊……谢谢你……达──",
      "佑树，再帮我争取10秒的时间就好！"
    ],
    "failure": [
      "抱歉了佑树…",
      "对不起，祖母…",
      "啊，对、对不起！",
      "真、真拿你没办法……",
      "我可不会原谅──哈呜呜！",
      "不、不行啊，不可以沮丧…",
      "有很多让人不甘心的优点。",
      "居然无法公开，到底要做什么…",
      "说得对，我是绝对不会放弃的。",
      "我不会因为碰到一点挫折就放弃…"
    ],
    "idle": [
      "对了莉莉。",
      "对、对了！",
      "不管怎么样。",
      "我随便说说的～！",
      "我说苑，没关系吗？",
      "对了，你现在有空吗？",
      "才、才不是因为担心她…",
      "那么今天就好好休息吧。",
      "你一直都是我的医药箱…",
      "……祖母。嗯，我会加油。",
      "好了，关键的性能部分如何呢…",
      "今天看起来比平常还要性感啊。",
      "我可以告诉你们，但要保密喔。",
      "话说你为什么要一直压在我身上啊！",
      "由于魔力的关系，周边总是暖烘烘的。",
      "先不说这个，也要让她休息一下才行。",
      "知、知道了！快点，你也一起……"
    ],
    "click": [
      "那、那个…",
      "这个是那个…",
      "佑树来找我了！",
      "哎呀，欢迎回来。",
      "佑树，我等你很久了喔♪",
      "那个人的人气到底是怎样…",
      "咦！我……我在！怎么了吗？",
      "那个啊，我刚才在看的，是这个。",
      "怎么回事……停不、停不、下来……",
      "现在不是害羞的时候，反正也没人在看…",
      "我也为了达令做了很多料理等你回家呢。",
      "等、等一下等一下等一下，这是怎么回事！"
    ],
    "warn": [
      "看起来好好吃！",
      "但是吃到八分饱就要回来了喔。",
      "达令，今天特别允许你可以吃其他女孩子亲手做的料理。"
    ]
  },
  "u132401": {
    "bill": [
      "太好了！",
      "但是又最喜欢…",
      "骗人的，最喜欢了。",
      "耶～！彩羽也很开心～！",
      "这让彩羽觉得有点开心！",
      "太好了～刨冰很好吃呢♪",
      "真不愧是姑丈，很棒的吐槽！",
      "不过这是姑丈抓给彩羽的，好开心！",
      "好……好厉害……！！是偶像……！",
      "好──小荷姆倒下！是彩羽赢了喔！",
      "哇──好厉害！彩羽也想要炼成生物～！"
    ],
    "approval": [
      "谢谢你喔！",
      "也谢谢姑丈！",
      "哎呀哎呀，你说了像小苑会说的话呢～♪",
      "姑丈也来帮忙的话，难缠的洞穴也能轻易解决的♪",
      "……诶？大叔，你要选择彩羽吗……？真的吗……？",
      "哎呀呀……木屐上的系带断了呢。还好有你撑住了奴家。"
    ],
    "failure": [
      "真遗憾呢。",
      "啊，糟糕！",
      "呜──好不甘心！",
      "呜呜～头开始痛起来了…",
      "姑丈……没有注意到真对不起……",
      "……小苑……刚刚很对不起……彩羽──",
      "哇～对不起──！不要对我丢炸弹啦～！",
      "……抱歉抱歉。本人一旦拔剑，人格就会大变。",
      "……是吗。是我听错，以为有人在说便便了啊。失礼了。"
    ],
    "idle": [
      "啊，对了！",
      "姑丈也一起吃吧！",
      "姑丈你也是！喝啊啊！！",
      "说我们会永远在一起喔。",
      "这个掉在工作室的后门…",
      "好～我们现在来练习对打吧！",
      "姑丈也一起来！快点，这边这边！",
      "欸欸，姑丈也来看彩羽的练习吧。",
      "所以即使视力受到封印也没关系！",
      "咦，不用离那么远也没关系的说。",
      "那么担心小苑的话，姑丈就先回去啦。",
      "彩羽啊，会做很多练习，然后绝对会！",
      "当上偶像以后，我就一直瞒著这件事。",
      "那边的大哥哥！来跟彩羽我们一起玩吧！",
      "啊，但是彩羽很擅长游泳，所以放心吧！",
      "彩羽有跟露易练习过，所以交给彩羽吧！",
      "彩羽也想试试看──！大家一起试试看吧！",
      "对了，露易！可以用炼金术做出土俵吗！？",
      "是露易的工作室那边发出的声音！去看看吧！"
    ],
    "click": [
      "就是那个！！！",
      "彩羽知道那个！",
      "露易，早安──！",
      "嗯？小苑，怎么了吗？",
      "就是说啊，吓到彩羽了！",
      "讨厌，彩羽会害羞啦～♪",
      "比起那个那件衣服是什么～？",
      "那个啊～是因为彩羽非常喜欢剑术！",
      "花魁……？那个那个，花魁是什么～？",
      "嘿嘿，小望啊，变得更加更加受欢迎了。",
      "小、小苑。就是，那个……彩羽回来了。"
    ],
    "warn": [
      "喔～是便当！",
      "呜哦～好好吃～！",
      "好好吃饭、好好睡觉。",
      "嗯～又甜又冰很好吃！",
      "一起来吃小苑烤的蛋糕吧！",
      "耶～！！大家一起吃饭──！",
      "在吃饱后，彩羽应该很快就会想睡～！",
      "在海边吃的话，感觉好像比平常更好吃！"
    ]
  },
  "u132501": {
    "bill": [
      "表情还真幸福。",
      "露易，完成了吗──？",
      "小遥她真的很厉害呢。",
      "还真是可怕的幸福空间……",
      "您好……！恭喜您结婚……！",
      "你知道的，那孩子最喜欢剑术了。",
      "这样的地方也注意到了，很不错嘛。",
      "工作会这么顺利，都是你的功劳呢。",
      "商店跟公会也很顺利，每天都很充实。"
    ],
    "approval": [
      "拜托了。",
      "居、居然…",
      "那就麻烦你了。",
      "真的很感谢她。",
      "居然说到这种程度呢。",
      "竟然搬出这么刁钻的理论。"
    ],
    "failure": [
      "真是抱歉…",
      "没办法了。",
      "但还是没办法。",
      "这样下去真的不行。",
      "我已经，放弃了，这样。",
      "抱歉啊，你明明是在散步…",
      "唯有这个梦想我无法放弃…",
      "可是啊，只有这些是不行的。",
      "糟糕，已经超过约好的时间了。",
      "不，失败了吧……也不算失败吗？"
    ],
    "idle": [
      "啊，对了。",
      "话说不太妙啊…",
      "对了，你的名字是？",
      "我一直梦想著那一天。",
      "就说跟那个没关系啦。",
      "休息时喝的咖啡太神了…",
      "我知道了，全都告诉你。",
      "是因为，跟这个人待在一起。",
      "既然你很闲，要不要陪我一下？",
      "可是，能让我先回家准备一下吗？",
      "要是能保持这样就不会那么辛苦了。",
      "平常的亲子吵架，所以应该没问题。",
      "嗯，既然也没客人了，就休息一下吧。",
      "这、这个嘛这件事就之后再慢慢说明吧。",
      "啊～你想嘛，要全部说明不是很麻烦吗？",
      "如果说才能×努力后是梦想的成功率的话。",
      "……啊，是我大意了。算了，就告诉你吧──",
      "啊──最近的年轻男生好像也会讲究保养嘛。"
    ],
    "click": [
      "怎么回事？",
      "就是那个！！！",
      "真是的，吓我一跳。",
      "……嗯？露易，怎么了？",
      "但在故乡找不出那个方法。",
      "唉……真受不了那个健康宝宝。",
      "有什么事的话喊我一声不就好了。",
      "你好不容易准备的，我就陪你去吧。",
      "要一直陪著那个体力怪物是会死人的。",
      "啊～那个啊～在进工房之后左边的木箱。",
      "话说为什么我会被初次见面的高中生鼓励啊。"
    ],
    "warn": [
      "一个人吃饭很寂寞啊。",
      "饮料跟我喝一样的可以吧？",
      "已经一辈子不想吃甜食了。",
      "她每次只要肚子饿了就会回来了。",
      "背著我最近因为害怕而不敢站上体重计测量的身体…"
    ]
  },
  "u133001": {
    "bill": [
      "太好了。",
      "那真是太好了。",
      "那位公主真的很厉害…",
      "总而言之，是我赢了呢。",
      "太过高兴而不小心摆出了胜利姿势，失礼了。",
      "因为你顺利合格了，让我来给你这个作为奖励。",
      "即使算不上顺利，但步骤和处理方式本身没有错。",
      "即使死去了，也请安心，我会一直陪在您身边的。",
      "就是说啊。鬼火以外的火焰，真是不错。……呵呵呵……"
    ],
    "approval": [
      "不会吧？",
      "怎么可能呢。",
      "哎呀，真是没教养。",
      "感谢你。舔刀一世氏。",
      "那我们要求你把人交出来。",
      "承蒙赞美，真是荣幸之至。",
      "麻烦你们带骑士氏到菫那边去。",
      "感谢你陪我到这么远的地方来。",
      "有点意外，还以为是更死板的类型。",
      "为了好好招待你，我才请他们帮忙的。",
      "这是我至今为止见过你最惊讶的表情呢。",
      "谢谢你们的体谅。"
    ],
    "failure": [
      "完全不行呢。",
      "不行喔，菫。",
      "……没办法了。",
      "已经没有遗憾了。",
      "没被吓到也是没办法的事。",
      "站得太前面了！来不及──！",
      "这样我就能毫无遗憾地成佛了。",
      "结果你看，僵尸们的表情有多么难过。",
      "因为我很不甘心了所以稍微嘴硬了一下。",
      "……呼。非常抱歉，小的来晚了……公主。",
      "……很遗憾的。在我们来这里的途中，也发生了很多事……"
    ],
    "idle": [
      "我偶尔，会感觉到。",
      "请做好心理准备哦。",
      "我们来准备别的食材吧。",
      "还有，偶尔会喷洒墨汁。",
      "骑士氏～你那边的水温如何～",
      "……呼。暂停，先休息一下。",
      "这么说起来，我好像没有说明呢。",
      "最近这座村庄有没有陌生人来过。",
      "正是因为如此，才要一起烤肉的。",
      "没错。就算死掉了，也不能不休息。",
      "如果提前知道那当然会有所准备呢。",
      "你应该也有流汗吧，泡个温泉如何？",
      "问题在于，要用哪个秘术、怎么样复活。",
      "不过话说回来这里的温泉，有好多种类呢。",
      "肯定是在平时，就以会被魔物破坏为前提…",
      "我不建议变成像我家老爷子一样的无头骑士。",
      "既然都到这地步了，你想吐槽什么都没关系。",
      "为了减慢腐败的速度，请保持寒冷好好休息。",
      "那当然。……毕竟我们家公主，最近很拼命。"
    ],
    "click": [
      "什么事都没有。",
      "怎么了骑士氏。",
      "难道说是那个吗。",
      "你怎么了吗骑士氏。",
      "不，什么事都没有。",
      "是想装成害羞男孩吗？",
      "怎么了，在那边发呆。",
      "吓到你的脸变得这么红。",
      "刚才那个果然还是不算数。",
      "菫，怎么了？脸色不太好喔。",
      "老爷子。先把那个人带去谈话室吧。",
      "考虑到芙蕾雅和那个铠甲男在暗中行事…"
    ],
    "warn": [
      "很好，看来今晚能睡得很香甜。",
      "别说增进情谊了，会变成只是看小格蕾一个人吃东西呢。"
    ]
  },
  "u133101": {
    "bill": [
      "太好了…",
      "真是太好了。",
      "觉得很幸福。",
      "我真的很高兴。",
      "但这是美好的想像…",
      "因为太开心，就不禁说了谎…",
      "呵呵，就连名字都如此可爱呢。",
      "骑士先生的目的，顺利达成了吗…",
      "如果是受到欢迎的话，那就太好了。",
      "炖菜姑且是完成了。可是……唉……",
      "热血系不死生物……呵呵，还不错呢。"
    ],
    "approval": [
      "谢谢您。",
      "哎、哎呀？",
      "太令我吃惊了…",
      "会提出这种请求…",
      "非常感谢您的关心。",
      "还请你务必借给我们力量。",
      "──各位，今天真的非常感谢。",
      "竟然还将骑、骑士先生当成对象…",
      "怎么会……连涅妃‧涅罗皇女都……",
      "就算我想要帮忙，反而会妨碍到他吧…",
      "那么骑士先生，我就心怀感谢地享用了。"
    ],
    "failure": [
      "对不起。",
      "糟、糟糕…",
      "真的非常抱歉。",
      "啊，非常抱歉。",
      "很抱歉，骑士先生。",
      "骑士先生，真是抱歉。",
      "虽然无法记得全部的内容…",
      "对于给您添麻烦，感到非常抱歉…",
      "再次劳烦各位前来，实在非常抱歉…",
      "虽然很抱歉，但是可以请您帮忙我吗…",
      "就连死后，我也没办法和骑士先生相系…",
      "似乎是熟练程度他人无法比肩的魔法师。"
    ],
    "idle": [
      "话说回来。",
      "让人很担心呢。",
      "您是说……今天吗？",
      "从过去直到最近为止…",
      "当然，有骑士先生一起…",
      "我那可靠的随从建议我的。",
      "我们也可以跟您一起吃吗？",
      "我想要为了实现这点而努力。",
      "我还没说明今天晚宴的事吧。",
      "当然，它没有毒性，还请放心。",
      "但我不能再让骑士先生担心了。",
      "换句话说，那就是公主的伴侣…",
      "呵呵，粥的话，就不用担心长肉了。",
      "那也是吉欧‧尼布尔黑尔那边的情况。",
      "虽说我当然也清楚牧场的工作很辛苦…",
      "在工作上交换身体……这样做没关系吗？",
      "只要跟他在一起，我总是会不禁放松下来。",
      "不仅要准备行李，还必须整合家臣们的意见…"
    ],
    "click": [
      "那个时候。",
      "怎么了吗？",
      "就像是那个…",
      "──不是那个。",
      "要是吓到牠的话…",
      "……！那个，莫非是……",
      "没、没有，什么事都没有…",
      "骑士先生……？那个……我……",
      "……那个。吉欧‧尼布尔黑尔这边……",
      "就、就先这么办吧……那个……我的头在……"
    ],
    "warn": [
      "非常地，美味…",
      "它的名字叫作布丁…",
      "这可不是……布丁呢……",
      "难得觉得肚子有点饿了。",
      "我想要吃到肚子撑的程度。",
      "明明很朴实，却非常地好吃…",
      "这种软绵绵的肚子只是小事…",
      "但是，我能吃得出这份美味。",
      "而且，甜点很好吃这点是真的。",
      "肚子上的肉竟然变得可以捏起来了…",
      "可是，万一被骑士先生看到这个肚子的话…",
      "每次咀嚼，米饭中的汤汁和鱼的鲜味都会随之溢出…"
    ]
  },
  "u133601": {
    "bill": [
      "好开心！",
      "感觉不错喔。",
      "应该算是不错吧…",
      "呼～真是开心～！",
      "你应该要更开心一点！",
      "所以这次也是我赢了！",
      "刚刚本来还觉得不开心…",
      "我比较喜欢帅气一点的吧。",
      "不过，这次好像是有点开心。",
      "能、能到处逛逛，我很快乐。",
      "两人再去一次，到时一定会更开心吧。"
    ],
    "approval": [
      "谢谢了。",
      "谢、谢谢…",
      "我也来帮忙吧。",
      "骗人，骗人的吧！",
      "帮帮我啊，姊姊…",
      "你还没想到任何方法？",
      "麻烦你照这样继续吧。",
      "居然丢下主人离家出走！",
      "我的姊姊们是某天突然消失的。",
      "哼哼♪顺便也载你一程了。感谢我吧！",
      "作为惩罚──再继续帮我一段时间吧！",
      "拜托他的话，也可以画出我的脸来是吗？"
    ],
    "failure": [
      "对不起。",
      "不、不行…",
      "真是没办法。",
      "抱歉，我好像做不太到。",
      "逊到不行，真是没出息…",
      "滑溜溜的，没办法顺利前进…",
      "她们很强，应该也不是打输了…",
      "拿你没办法，就让你送我回家吧。",
      "真拿你没办法，那就两个人一起想吧！",
      "因、因为就那样收手的话会很不甘心啊！",
      "不是，有好讨厌的声音……呜，头、好痛……"
    ],
    "idle": [
      "啊，对了。",
      "没关系吗？",
      "呵呵，如何？",
      "话、话说回来！",
      "多亏你告诉我！",
      "则是颜色会混在一起…",
      "有很多工作在等著你呢！",
      "我已经很努力在说明了吧！",
      "害我还那么担心，真是的…",
      "今天我要回去了，下次再──",
      "不过，这样就能随时待在一起了！",
      "哼！就算你不想知道我也要告诉你。",
      "唔～走掉了。今天也没有什么收获。",
      "下次见面的时候，我就已经是冠军了。",
      "今天我就先撤退，无论几次我都会来的！",
      "说是这么说，我也是最近才来到日本的。",
      "了解！全～都一起，变得硬邦邦吧──！",
      "话说，我是不是一直从你那边收到甜食啊？",
      "至少现在稍微开心一点也没关系吧，姊姊。",
      "以后我会更努力，成为一个配得上你的主人。"
    ],
    "click": [
      "那、那个…",
      "抱歉吓到大家了。",
      "那个人是在做什么啊？",
      "那边那个人，是不是──",
      "做、做什么？还有什么事──",
      "反正涅妃‧涅罗也叫我待在这边嘛。",
      "那个能和许多蛇接触的地方很棒耶！",
      "如果对手是那个涅妃‧涅罗，说不定…",
      "啊哈♪梅杜希亚娜也在对你说好久不见呢！",
      "啊！那个……三位，那个……我有个请求……"
    ],
    "warn": [
      "不，这个怎么想都很难吃──",
      "嗯～兰德索尔的料理真的好好吃呢。",
      "兰德索尔的料理每个都好好吃，我超喜欢！",
      "要好好感谢我喔。毕竟我本来只是来拿点心而已的……"
    ]
  },
  "u134001": {
    "bill": [
      "太好了…",
      "好厉害！",
      "好棒喔…",
      "好安心。",
      "当然开心啊！",
      "我真的很开心♪",
      "呼～玩得真开心～♪",
      "啊，这个玩偶好可爱！",
      "不过，我玩得很开心。",
      "咦，等等，她超可爱的～！",
      "幸好我一直深信，他一定会成功的…",
      "不管怎样，可以跟你联系上真是太好了。"
    ],
    "approval": [
      "不会吧…",
      "我怎么会…",
      "打扰了～！",
      "那还真是谢谢你…",
      "……怎么会……！",
      "没营业──应该不会吧…",
      "哎呀，这地方气氛真好。",
      "嗯。谢谢你────宙叔叔。",
      "好像满有趣的，就拜托你啰♪",
      "竟然把那两人完全压制住了……！",
      "你…………是啊，毕竟她是拜托我们呢。"
    ],
    "failure": [
      "对不起…",
      "打输了吗…",
      "真拿你没办法…",
      "抱歉，我跌倒了。",
      "抱歉让你久等了。",
      "我没办法达成使命了…",
      "……！？啊，抱歉……",
      "可是她已经──啊啊，不行。",
      "这种别扭的说话方式不行吧。",
      "是没办法随意绕路的刻意设计。",
      "啊，抱歉，我这样有点强人所难吧？",
      "啊啊，没人的话就没办法买啊，真可惜。"
    ],
    "idle": [
      "你也是…",
      "不过话说回来…",
      "快告诉我该怎么办…",
      "被他发现没关系吗？",
      "情况是不是怪怪的啊？",
      "今天让你陪我还真抱歉。",
      "赶快动起来准备出门吧！",
      "佑树的建议真是太正确了。",
      "辛苦了。我们一起回去吧。",
      "两者之间应该不会没关系吧？",
      "我们今天要去打倒Boss吧？",
      "然后我一醒来，情况就是这样了！",
      "话说回来，真亏你能连上通讯呢。",
      "你又总是被当成目标，真是场灾难呢。",
      "对了，我们今天稍微绕点路再回家吧！",
      "有的去工作、有的去上学，有的去玩乐。",
      "还有你会一直偷瞄的肤色较多的那种书！",
      "以及你总是会跟钱包商量好久的游戏卖场！",
      "趁现在看个清楚吧，这样就算忘了也没关系。"
    ],
    "click": [
      "欢迎回来～",
      "店员不在吗？",
      "什么事……？",
      "这是怎么回事。",
      "欢迎来到阿斯特朗♪",
      "没什么事，真的没什么。",
      "不会吧，我到底怎么了…",
      "那么，首先就来自我介绍吧。",
      "你以为我会像这样欢迎你吗！",
      "这是怎么回事，资料竟然不存在！",
      "到底发生了什么事，我竟然会变成这副模样…"
    ],
    "warn": [
      "哇，有好多点心。",
      "有在卖车站便当吗？",
      "搭电车的时候果然要买车站便当吧？",
      "难得有这副身体，我可能会想吃吃看怀旧点心…"
    ]
  },
  "u134901": {
    "bill": [
      "太好了…",
      "为什么这么不顺利呢！",
      "哇──太棒了──嗯咿！",
      "呼……顺利解决！对吧！",
      "但现在可不能惹他不开心…",
      "这完美腿部线条与珍珠般的肌肤！",
      "阿猫阿马笼络作战，进展得真不顺利…",
      "那群傻呼呼的蛇，尽管趁现在开心玩耍吧。"
    ],
    "approval": [
      "不会吧？",
      "算我求你了…",
      "怎、怎么突然…",
      "不不，怎么可能。",
      "拜托，请你教教我吧！",
      "请教事情时该有的态度？",
      "我一个没站稳竟然跌倒了！",
      "阿猫阿马，可以帮我看看吗？",
      "哼！那么也请你们不要妨碍我！",
      "咕唔，你要我向庶民低头请教事情！",
      "总、总觉得刚才腰附近突然一阵酥麻…"
    ],
    "failure": [
      "不行了…",
      "已经不行…",
      "哼，没办法呢。",
      "但也没办法了。",
      "虽然很难受没错…",
      "……无论如何都不行吗？",
      "但这也是没办法的事嘛～♪",
      "上次的事，真的十分抱歉…",
      "这样的屈辱，我绝对无法接受！",
      "甚至多到没办法一一进行管理呢。",
      "要我放弃这个力量果然是不可能的！"
    ],
    "idle": [
      "如何啊？",
      "休息一下吧。",
      "话说这些家伙…",
      "阿猫阿马也一起来吧。",
      "再怎么样也太快了吧…",
      "单纯是我想和你一起外出。",
      "不过，放心吧，阿猫阿马。",
      "因为从守夜开始就一直没睡…",
      "你、你也太没礼貌了吧阿猫阿马！",
      "不过接下来可不会和平时一样了。",
      "阿猫阿马，你也赶紧追上去如何？",
      "你今天依然是个滥好人耶，阿猫阿马。",
      "根本用不著我们出场嘛～对了阿猫阿马…",
      "明明就算袒护我，你也得不到任何好处…",
      "机会难得，我可以大发慈悲地告诉你喔。"
    ],
    "click": [
      "那个时候…",
      "这是因为，那个…",
      "你好像也还算是、嗯…",
      "连我都被自己吓到了呢～♪",
      "虽、虽然有那么一～点点害羞啦…",
      "嗯？那个丑胸针，不是送给他的吗？",
      "受不了，这么随便就直呼我的名字…",
      "你、你该不会又用那个胸针打小报告吧！",
      "尽是动些歪脑筋，用阴险的手段找我麻烦！",
      "因为是我解除封印的，所以又要叫我负责！"
    ],
    "warn": [
      "太美味了～！",
      "啊，是蛋糕～♪",
      "比起这个好想尝尝美味的水果啊～♪",
      "紧张缓解了之后，觉得肚子有点饿了呢。",
      "嗯，虽然现在我高贵的肚子还是满～满怒火。",
      "还有那个把掉在地上的面包捡起来吃得津津有味的橘发女！"
    ]
  },
  "u135501": {
    "bill": [
      "好厉害呢！",
      "真厉害啊～！",
      "我的一击很厉害吧？",
      "啊哈哈，好开心呢。",
      "这种感觉，就是安心吗？",
      "……做个快乐的梦吧，两位。",
      "不过，大家都没事真是太好了。",
      "因为太可爱，大姐姐我都心动了！",
      "好了，笑一个吧。日和！要幸福喔！",
      "因为这样，虽然总算是勉强打赢了…"
    ],
    "approval": [
      "可以拜托你吗？",
      "能请你闭上眼睛吗？",
      "谢谢你，骑士先生！",
      "谢谢，感觉很安心呢。",
      "被我突然冒出来吓到了？",
      "在回去前，要拜托骑士先生…",
      "居然能做出这种梦幻的杯子！",
      "谢谢你带我来到有趣的地方！",
      "……是、这样吗。谢谢你……骑士君。",
      "总之，就是这样！麻烦你啰，骑士先生♪"
    ],
    "failure": [
      "对不起。",
      "失败了！",
      "对不起唷～♪",
      "抱歉哦日和。",
      "这次不行啊～！！",
      "无法原谅呢，真的…",
      "抱歉啊，吵醒你了～！",
      "抱歉啊，给你添麻烦了…",
      "啊哈哈，抱歉抱歉，让你们久等了！",
      "没能为你介绍这个世界真是抱歉呢～！",
      "总觉得，现在开心到跟刚刚无法相比♪",
      "所以，我没办法放著一脸悲伤的人不管。"
    ],
    "idle": [
      "下次见！",
      "对了对了。",
      "啊，对了对了！",
      "下次一定要成功！",
      "一直停在原地不前进。",
      "话、话说回来，日和！",
      "放心吧，不会害你的啦。",
      "下次也请大家为我加油～！",
      "大家一起的话马上就能做完的！",
      "不过，最近重置的间隔有点奇怪。",
      "一直觉得自己必须保持开朗才行。",
      "好──辛苦了～啊哈哈，有吓到吗？",
      "这样子的我，一直以来只有他看过。",
      "就是那时候，一起纳入了武器的资讯吧。",
      "多亏如此，我感觉可以再多努力一下了呢。",
      "只要多努力，能够使用的力量应该也会增加！"
    ],
    "click": [
      "那个啊…",
      "我叫埃拉。",
      "早安，骑士先生。",
      "道别前得大家一起抱一下。",
      "住手！别再让我看见那个样子！",
      "上面说随时欢迎参加陶艺体验！",
      "我吃我吃！还有，可以叫我埃拉就好啰♪",
      "那个时候始终都没能明白阻止重置的方法。"
    ],
    "warn": [
      "要喝水吗？",
      "我好像有点心跳加速了…",
      "你想了解好吃的料理吧？",
      "麦酒喝太多了。喝点水吧。",
      "运货的动物们也能喝水喔。",
      "毕竟麦酒在这个世界也是成人的饮料，啊哈哈。",
      "这里就让大姊姊们请一顿、热热闹闹吃一餐吧。",
      "最好别跟我拚酒吧～？要是喝挂了我可不管唷～♪",
      "说好听点，我就是在寻找好喝麦酒的流浪旅途中。",
      "我会好好地等到骑士先生能喝酒的时候，你就放心吧？"
    ]
  },
  "u135601": {
    "bill": [
      "嗯，不错喝。",
      "嗯，顺利传送成功了啊。",
      "温泉吗……这主意不错呢。",
      "……这样啊。那就太好了。",
      "一开始就不可能那么顺利吧。",
      "……是啊。而且……完成了呢。",
      "这个世界的AI被做得近乎完美。",
      "大家，很高兴看到你们充满干劲。",
      "愿意跟我一起建立更美好的世界…",
      "这样比较像是小孩子，非常可爱不是吗？",
      "我试图多少去填补这些没被满足的东西。",
      "……就算做那种保证也不会让人开心吧。"
    ],
    "approval": [
      "谢谢你。",
      "日和就拜托你了。",
      "谢谢你邀请我，佑树。",
      "我怎么可能什么也不做。",
      "没想到，世界整个都要被…",
      "不管我说多少次感谢都不够。",
      "怎么会这么的没出息呢，我──",
      "什么……她竟然17岁了……？",
      "谢谢你们，感谢你们愿意理解，…",
      "嗯，完全没有。倒不如说，谢谢你陪我。"
    ],
    "failure": [
      "不，抱歉。",
      "抱、抱歉。",
      "呵呵，抱歉。",
      "无法依赖他人的孤独。",
      "光是努力不行。得要有结果。",
      "对不起……看来我的力道有误。",
      "即使如此，过去仍然无法抵抗重置。",
      "没办法。不过，会有那样的偶然吗。",
      "即使试图抵抗，也只是不断地失败。",
      "连无法挽回的悲剧，也能变成没发生过。"
    ],
    "idle": [
      "下次见！",
      "异常情况……？",
      "希望你们告诉我。",
      "……是啊。天气很好。",
      "但是我一直都想这么做。",
      "你也能用于每天的修行上。",
      "……好。今天就练到这里吧。",
      "我会再重新审视一次训练内容。",
      "好，合流吧。明天的事也得先商量。",
      "你就是担心我，才会带我到这里吧。",
      "请注意别著凉。到再会之时，请保重。",
      "……好，今天就到这里吧。多谢指教。",
      "…………不要为了聊天而熬夜。快睡。",
      "说起来，我也没有自信能好好告诉他们。",
      "……啊，嗯……你、你们加油………………",
      "从基础世界回来后，我也一直继续反复尝试。"
    ],
    "click": [
      "我，那个…",
      "这个嘛，那个…",
      "…………怎么了吗？",
      "自己是否有那个、资格…",
      "那个其实不是梦，是真实发生的。",
      "不，刚刚那个，不是双关语，只是不由自主…",
      "好久不见。"
    ],
    "warn": [
      "在人前吃东西的经验。",
      "我从没在人多的场合露过真面目。需要一点心理准备。"
    ]
  },
  "u135801": {
    "bill": [
      "感觉好像不错。",
      "嘿嘿，好可爱啊…",
      "侬，也觉得很高兴。",
      "开心的事情，发生吗？",
      "光是这样侬就满足了…",
      "只是在身旁，就觉得安心…",
      "心、心脏跳得很快，但是很开心…",
      "太、太好了……！侬家获胜了……",
      "靠著你获救这种事，侬一点也不高兴！"
    ],
    "approval": [
      "谢谢你…",
      "所以拜托大家。",
      "毕竟事出突然…",
      "突然让侬小鹿乱撞…",
      "谢、谢谢、谢谢介绍。",
      "那、那就请你多多指教…",
      "来、来人啊，救命──！",
      "突然被搭话，侬就吓到了…",
      "就拜托你带路了──呃，呀啊啊！",
      "只要看著骑士的脸，就会突然心跳加速…"
    ],
    "failure": [
      "不、不行…",
      "呜呜，不行…",
      "啊啊，糟糕…",
      "这样，不行吗？",
      "抱、抱歉呢，骑士…",
      "对、对、对不起──",
      "这、这样的话，侬就无法…",
      "明、明明最喜欢的人这么痛苦…",
      "侬觉得很抱歉，也很讨厌这样子…",
      "母亲为此感到痛苦，于是陷入沉睡…",
      "抱、抱歉，明明骑士可能会觉得讨厌…"
    ],
    "idle": [
      "辛苦了…",
      "要是能告诉你…",
      "一起演奏看看…",
      "努力一下看看好了…",
      "还是只有嘴上说说…",
      "侬，会好好地一起…",
      "一、一起，洗洗洗洗澡！",
      "明明一直想改变自己的…",
      "配著侬的伴奏，大家一起…",
      "绝对不能演变成这种情况…",
      "大家一起，到处边走边找…",
      "刚、刚才的说明，你明白吗…",
      "对、对了，用侬的力量，来固定雪…",
      "一、一群人聚集在一起读书这种事…",
      "侬、侬还是第一次和男生一起表演…",
      "小、小公主……很、很努力了呢……",
      "还能跟骑士一起，去到更多的地方是吗…",
      "侬至今，都一直待在吉欧‧尼布尔黑尔。",
      "侬一开始还不是很清楚，但一直看著就觉得…"
    ],
    "click": [
      "但那个…",
      "那、那是，那个…",
      "所、所以，那个…",
      "那、那个啊，骑士…",
      "侬会害羞到死翘翘的…",
      "啊……！那、那个……！",
      "这、这样，也太害羞了吧…",
      "这、这是，发生什么事了──",
      "但、但是感觉好像并不坏，那个…",
      "在发光……？怎、怎么回事，发生什么事了？"
    ],
    "warn": [
      "好、好好吃，骑士…",
      "总、总之这不是布丁…",
      "像是刨冰很好吃之类…",
      "冰冰凉凉的，好吃刨冰…",
      "小公主她们，好像还没吃饭呢。",
      "虽然很好吃，也有很多热腾腾的食物…",
      "这说不定，是侬目前为止吃过最好吃的食物…",
      "她的确有很乱来的地方，但那只是因为喜欢布丁而已。",
      "不、不会。彼、彼此彼此……话说回来，布丁是什么……？"
    ]
  },
  "u135901": {
    "bill": [
      "叫声很可爱就是了。",
      "听你这么一说，这高处的视野还真不错啊。"
    ],
    "approval": [
      "拜托了。",
      "感激不尽。",
      "真是帮大忙了。",
      "请你再帮我一次吧…",
      "骑士公，感激不尽。",
      "有很多事情要谢谢你。",
      "拜托就这样一起倒下吧。",
      "虽然不知道能不能再次醒来。",
      "……脑筋转得真快。帮大忙了。",
      "……啧，突然冒出来卿卿我我……",
      "先不提这能不能当作上路前的美好回忆…"
    ],
    "failure": [
      "抱抱也不行。",
      "如果选错人就完了。",
      "我察觉到自己的寂寞。",
      "但这还真是个糟糕的计划啊。",
      "没、没事…………唔，抱歉。",
      "真抱歉啊，刚才的介绍似乎不太对。",
      "不过，我无法放著她不管，这也是事实。",
      "抱歉了，黎萨。让异世界的公主他们逃跑了。",
      "自从妹妹死了之后，我似乎就放弃了自己的生命。",
      "虽然刚才试过了，但是我也没办法强行把身体抢回来。"
    ],
    "idle": [
      "不用担心。",
      "对了，还有。",
      "……嗯。不用担心……",
      "你不懂的话也没关系。",
      "我都已经准备好消失了。",
      "……喔。那么感觉如何？",
      "但是──你也挑一下对象。",
      "而不是平时所用的咒灾之箭。",
      "也放弃得太快了。打起精神来。",
      "交给我们。尽管放心吧，老婆婆。",
      "应该是打算让她处于假死状态吧。",
      "虽然前提是我原本处于假死状态。",
      "有句话说蠢蛋不死一次是治不好的。",
      "话说回来，你今天到底是在搞什么鬼啊？",
      "……话说得太多了呢。差不多要打了吗？",
      "看在你陪我走到这里的分上，才跟你说。",
      "我曾经觉得如何死去才是人的价值所在。",
      "虽然非常少见，但偶尔也会有鲜花漂流过来。",
      "因为一直以来，我都是怀著那样的想法而活。"
    ],
    "click": [
      "怎么了吗。",
      "那个叫芙蕾雅的人也是。",
      "喔，骑士公。好久不见了。",
      "重要的是靠那双脚去做什么事。",
      "你说你刚才有撞到那个观光客？",
      "……怎么了。我可是很认真的啊。",
      "怎么了？是想用声音把冰块弄破吗？",
      "喔，死党公。突然叫我出来是怎么了吗？",
      "我可不是狗，别有事没事就叫我的名字──",
      "啧。那个蠢货。居然把其他魔物也带了过来。",
      "谢啦。今晚就把花拿给那个幽灵小鬼好了──"
    ],
    "warn": [
      "对了，布丁。",
      "我拿的布丁是骑士公的…",
      "虽然那家伙应该只是想吃布丁而已吧。",
      "都准备好布丁了，却连身体也被抢走…",
      "一天只要吃一两个饭团肚子就很饱了。",
      "如果是骑士公，可以分辨出是不是布丁。",
      "你说你好像加入了一个边走边吃美食的组织？",
      "说到底，用吉欧‧尼布尔黑尔的食材做得出布丁吗？",
      "可别跟伯爵说啊。我不想让他知道布丁是怎么来的──",
      "因为冰融化的关系，好像可以马上把布丁拿出来。骑士公！"
    ]
  },
  "u136001": {
    "bill": [
      "太好了…",
      "好、好厉害…",
      "啊啊，太好了…",
      "太棒了，真的…",
      "我，究竟要找到什么才会满足呢…",
      "…………嗯。我也很开心……小拿……",
      "感觉好像把我当成您的所有物一样，太棒了。"
    ],
    "approval": [
      "拜托您了…",
      "怎么会这样…",
      "所以拜托您…",
      "骑士先生……谢谢您。",
      "感谢您今天约我出来。",
      "太感谢您了，骑士先生。",
      "各位……竟然如此为我……",
      "有些事，想请骑士先生听我说，可以吗？",
      "谢、谢谢您。这是…………好、好甜……"
    ],
    "failure": [
      "我失败了…",
      "非常、抱歉…",
      "……不行吗？",
      "真是非常抱歉。",
      "很抱歉引起了骚动。",
      "是吗……真的是非常遗憾……",
      "啊啊……小拿……对不起……我……",
      "非常抱歉。是我没注意周围，才会撞到您……",
      "即便因此，导致我无法入睡，也并非众人的错…",
      "前世的事情，我果然没办法那么轻易地切得一干二净。",
      "不行！要是作出那种事，可能连小拿都会落入地狱的。",
      "啊，不行……！人潮又涌过来了……骑士先生，请来这边。"
    ],
    "idle": [
      "请告诉我…",
      "最近，又…",
      "您觉得如何呢？",
      "这、这样没关系吗？",
      "我一直都感到很害怕。",
      "我该如何活下去才好呢…",
      "请、请加油，骑士先生。",
      "对了，再次躲到这里面…",
      "今天也，请让我来拿行李吧。",
      "要是能被容许，我想跟大家在一起。",
      "这巨大的身体，偶尔也能派上用场呢。",
      "如果可以的话，真希望一直待在这里…",
      "如果骑士先生感到不舒服的话，请告诉我。",
      "一直以来都只给您添麻烦，还没能好好道谢。",
      "只要是跟骑士先生在一起，到哪里我都愿意。",
      "跟骑士先生、霞小姐和小拿他们一起，身在这里。",
      "会的，小拿。还有……也可以邀请骑士先生一起吗？",
      "回想起来，骑士先生从第一次见面开始就对我很温柔。",
      "那么，要如何完成这项委托呢？我也会在一旁学习的……！"
    ],
    "click": [
      "我回来了…",
      "有人，在吗…",
      "那么、那个…",
      "请住手！我叫各位住手！",
      "咦？我、我……吗？怎么了……？",
      "那、那个……初次见面。我叫阿剌克涅。",
      "不，小拿，我觉得不用担心那个。不如说──",
      "那、那个，我……叫做阿剌克涅。……应该。"
    ],
    "warn": [
      "真是太好吃了，骑士先生…",
      "谢、谢谢您…………非常、好吃……",
      "疲劳与饥饿感，让我再也走不动了…"
    ]
  },
  "u136101": {
    "bill": [
      "啊～真开心♪",
      "大家好厉害…",
      "哈～总算赢了…",
      "如果是那样就太好了。",
      "不知道客人们有没有很开心呢？",
      "总算是打倒了魔物，太好了太好了♪",
      "总觉得我好像和很厉害的人一起战斗了…",
      "大家能过来听我的演唱会，我真的很开心…",
      "不过啊，现场来了好多好多人哦，我真的好开心！",
      "太好了♪再唱一次，再多吸引牠让牠老实下来吧！",
      "佐贺这座城市也很厉害哦，完全不输给兰德索尔！",
      "太好了，牠来这边了！跟我想的一样，哇哇哇哇哇……！"
    ],
    "approval": [
      "谢谢你！",
      "拜托你们！",
      "谢谢你们两位！",
      "啊哈哈，谢谢大家！",
      "谢谢你们为我加油！",
      "哦～居然会有这种巧合！",
      "好的！谢谢你们两位！呼……",
      "回忆中的地方，竟然变成那样…",
      "哎呀～其实一开始是我先攻击魔物。",
      "谢谢你们！这样的话，要上了──！",
      "你居然说出这种话──！"
    ],
    "failure": [
      "不行不行，不能一直抱怨！",
      "不过，我是绝对不会放弃的！",
      "…………………………呜啊，搞砸了。",
      "要是什么也不做，放弃的话，就只是输了！",
      "就算只能赌了，不试一下又怎么知道行不行！"
    ],
    "idle": [
      "我也要一起战斗！",
      "今天果然不在啊。",
      "不过别担心，老奶奶。",
      "让我能够再一次重新努力！",
      "骑士先生，难道说你也睡著了吗？",
      "演唱会的举办日……就是今天！！！",
      "在兰德索尔的偶像活动，我会努力的！",
      "所以直到演唱会开始前，我都要来练习。",
      "偶像的个人活动也要努力啰──喔──！",
      "话说回来，我睡著时梦到的梦也很奇怪呢。",
      "今天，会请骑士先生过来，是想要跟你道谢。",
      "我要努力进行个人活动，在王都取得成功的结果！",
      "不只有一两次，而是好几次努力到最后都毫无意义。",
      "我就像变成了公主一样！衣服也是平常不会穿的类型呢♪",
      "今天成功打倒了委托的魔物，也赶跑坏人，帮助了别人！",
      "稍微有了一点自信，作为一个冒险者，下个委托也要加油！"
    ],
    "click": [
      "我叫做樱。",
      "到底是什么，刚才那个…",
      "难道就是那个魔物把我打飞的！",
      "是、是的……怎么了……吞口水。",
      "能够让那个魔物老实下来的方法！",
      "总、总之，我们合力打倒那个魔物吧！",
      "早安，骑士先生！听说你有事找我，是什么事？",
      "那个，那是、因为～我、我的脉搏比一般人要弱！",
      "但是，我已经决定要跟著那个奇怪的人一起打拚了。",
      "你是……！前阵子，在森林里遇到的……那个……你们好。"
    ],
    "warn": [
      "即使如此也不放弃，是为了美味的肉…",
      "哇啊～♪看起来真好吃♪怎么会有这个便当？"
    ]
  },
  "u136201": {
    "bill": [
      "好开心♪",
      "嘿嘿～真的好开心～♪",
      "好厉害，闪闪发光的…",
      "好耶！太好了呢，小阿！",
      "啊、这个圣代超级可爱～！",
      "哇，太棒了～♪甜点、甜点～！",
      "拿娜是个柔弱又可爱的小兔子。",
      "啊哈哈，这样不错耶♪抱紧～！",
      "嚼嚼，咬咬♪嗯～甜甜圈太棒了～♪",
      "好厉害好厉害～！拿娜在空中飞耶～♪",
      "是这样吗？这样啊……诶嘿，真开心呀♪"
    ],
    "approval": [
      "谢、谢谢…",
      "怎么会～！？",
      "拿娜也要拜托你们！",
      "得去叫人来帮忙才行！",
      "小、小骑士，快来帮我～！",
      "哇～！小骑士，谢谢你～♪♪",
      "又大又强，而且竟然还会飞…",
      "小骑士，真的吗！？谢谢你～！",
      "啊哈哈哈！转啊转啊～♪哎呀呀……",
      "小教练，谢谢你陪拿娜做了那么多特训！",
      "咦，真的吗！？拿娜想要拿娜想要──！"
    ],
    "failure": [
      "不行不行～！",
      "呜～好痛苦…",
      "已经不行了啦…",
      "好像，有点寂寞耶…",
      "呜呜、好痛痛痛痛…",
      "对、对不起，小凤！",
      "没办法好好地、捡起来…",
      "哔咿咿！对、对不起──！",
      "怎么能在这种地方放弃呢～！",
      "…………对……对不起，小霞……",
      "拿娜，讨厌疼痛也讨厌难受的事情嘛。",
      "小霞，要回兰德索尔了吗？好寂寞喔……"
    ],
    "idle": [
      "贴在一起！",
      "呃～平常是…",
      "炸弹准备，OK。",
      "休、休息一下吧…",
      "右手跟右脚一起出去…",
      "再加油一下下，拿娜…",
      "为什么要一直追拿娜啊！",
      "这样她就能打起精神了！",
      "明明最近，很少梦到了说…",
      "那拿娜就连耳朵一起伸长！",
      "没事的、没关系、没关系！",
      "那，接下来一起去派对玩吧！",
      "知、知道了啦！拿娜会加油的！",
      "拿娜我们一起去泡了温泉喔～♪",
      "一起订下目标，一直陪拿娜特训…",
      "攀登训练，要是当时有好好做就好了…",
      "啊，只剩一个了，等大家过来后再一起分吧。"
    ],
    "click": [
      "怎么回事呢？",
      "那个……那个。",
      "那个，是在哪里买的呢？",
      "小凤……？怎么了吗～？",
      "嗯……啊！接下来想坐那个！",
      "宝石是糖果……？咦咦？怎么回事？",
      "跟操纵拿娜我们的，那个蜘蛛魔物…",
      "一看到那个丝线，双、双脚就发软了…",
      "啊，涅罗早安呀♪一起吃早餐吧──♪",
      "咦？小骑士看著奇怪的方向，怎么了吗？",
      "啊，小骑士！欢迎回来，厕所上得真快呢。",
      "咦！？那个人身上的蜘蛛网，逐渐消失了！？"
    ],
    "warn": [
      "来，喝水！",
      "好想、喝水喔…",
      "还是她肚子又饿了呢。",
      "要、要吃甜甜圈对吧！",
      "一个人吃饭也不好吃啊。",
      "拿娜要跟小阿一起吃甜甜圈…",
      "有很～多看起来很好吃的肉喔？",
      "只有一个甜甜圈，不够吃对不对？",
      "肚子好饿，甜甜圈、甜甜圈在哪啊…",
      "啊哈哈，吃那么多拿娜会变胖的啦。",
      "……说不定，比甜甜圈，还要好吃……",
      "把小骑士给拿娜的甜甜圈吃掉好啦～…"
    ]
  },
  "u136901": {
    "bill": [
      "真～厉害！简直就像素冰造的水族馆呢。"
    ],
    "approval": [
      "呜啾……！？谢谢，得救了……！",
      "啊，难道素骑士先生吗！？请救救偶～！",
      "而且，复苏的方法竟然素亲亲。惊讶程度又加倍了呢。"
    ],
    "failure": [
      "灰常抱歉！"
    ],
    "idle": [
      "话、话说回来。",
      "呜啾……？你、你们好……粗次见面？",
      "素的！偶有话要告诉大家！偶知道解开诅咒的方法了！"
    ],
    "click": [
      "那、那个。其实……公主姐接她缩要去巨鲸城……",
      "请、请都指教……那个，公主姐接，这些人是……？"
    ],
    "warn": [

    ]
  },
  "u139201": {
    "bill": [

    ],
    "approval": [

    ],
    "failure": [

    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "u139401": {
    "bill": [

    ],
    "approval": [

    ],
    "failure": [

    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "u180701": {
    "bill": [
      "好可爱！",
      "我好幸福…",
      "我非常幸福…",
      "哇，好可爱！",
      "呵呵，好可爱♪",
      "呵呵，我好开心。",
      "今天会是美好的一天呢。",
      "希望你能开开心心地收下♪",
      "很好闻、很让人安心的香气♪",
      "从早上开始就感觉身体状况不错…",
      "要是有你在一起的话就让人安心了。",
      "哇，这孩子就像怪兽一样好可爱呢♪"
    ],
    "approval": [
      "诶嘿嘿，我怎么可能会忘记！",
      "哎呀，可是会犯困呢~那就…",
      "能不能把这个味道也应用在应援上呢？",
      "能不能像绘本故事里的一样开口说话呢？",
      "能不能把小喵特带来这里，和大家一起玩呢。",
      "下次放什么样的风筝呢？让大家都吃惊的风筝好呢～"
    ],
    "failure": [
      "诶，不行？",
      "不行不行！",
      "啊～对不起，没什么啦！"
    ],
    "idle": [
      "加油加油♪",
      "稍微休息一下…",
      "要一起午睡吗？",
      "我准备了礼物…",
      "今天我心情很好♪",
      "你要不要一起去？",
      "为了不让姐姐担心…",
      "因为我总是在睡觉吗？",
      "我会一直陪着你的哦♪",
      "知道今天是什么日子吗？",
      "要不要和我一起睡午觉？",
      "一直忙到这么晚呢真勤奋！",
      "加油加油☆我会拼命应援的哦！",
      "我说，你要不要也一起睡睡看？",
      "我的加油声有没有好好传达到呢…",
      "差不多该睡了。今天会做什么梦呢～",
      "和栞栞在一起，时间总是会过得非常快呢！",
      "只要和你在一起，感觉什么都能做到☆嘿！",
      "只要你继续努力，我也会一直为你加油的！",
      "有没有哪里写着让大家打起精神来的方法呀…"
    ],
    "click": [
      "早上好！",
      "怎么了？",
      "唔～怎么了？",
      "哇，吓我一跳！",
      "什么事什么事？",
      "怎么了，姐姐？",
      "诶嘿嘿，好害羞啊…",
      "哦，有事找我商量？",
      "我觉得姐姐和那个人很像…",
      "要是有什么事，就尽管来拜托我吧！",
      "因为栞栞的身体状况不错☆怎么了？",
      "不过，万一有什么事，我要保护她才行！"
    ],
    "warn": [
      "和栞栞一起去吃点好吃的吧！",
      "我只是喝饮料的时候呛到了。",
      "机会难得，邀请姐姐去外面吃午餐也挺好的。"
    ]
  },
  "u180901": {
    "bill": [
      "好开心♪",
      "真不错啊。",
      "大海真棒啊！",
      "真让人安心。",
      "真的很幸福呢。",
      "我当然也很开心！",
      "有你在就会很开心…",
      "喂，你现在幸福吗？",
      "沉浸在其中会很开心的哦♪",
      "很有品味，是个不错的房间。",
      "我太开心了，忍不住就笑了。",
      "收集贝壳做成首饰，感觉也不错呢。"
    ],
    "approval": [
      "是吗，谢谢你♪",
      "下次也拜托你了！",
      "谢谢你帮我整队♪",
      "你能来帮我挑选吗？",
      "哎呀，真巧呀你也来看看吧？",
      "能不能带回救济院用来做沙池呢？",
      "当然我也有参与心怀感激地收下吧！",
      "如果遇到什么困难，我一定会帮忙的。",
      "我没问题的，就是救济院，也有大家帮我。",
      "你往后想过怎样的一年？有想做的事，我也来帮忙",
      "我打算举办一个茶话会当然了，也会邀请你的敬请期待！"
    ],
    "failure": [
      "啊，这可不行。",
      "真没办法，我就陪你一会儿吧。"
    ],
    "idle": [
      "准备好了。",
      "今天的午饭…",
      "我现在状态非常好哦。",
      "想和大家一起去放松！",
      "偶尔也慢慢看看书吧…",
      "机会难得你也来看看吧！",
      "是很有夏天气息的香味呢…",
      "为了孩子们要准备好救生圈…",
      "今天必须要完成的任务是什么？",
      "你愿意就这样一直待在这里吗？",
      "想和孩子们一起在沙滩上堆城堡♪",
      "偶尔像这样悠闲地聊聊天也很不错呢。",
      "接下来，我们要不要一起去挑选礼物？",
      "这才是健康的生活吧要一起整理房间吗？",
      "和你在一起工作就会比平时开心好多倍呀♪"
    ],
    "click": [
      "怎么了？",
      "被那样一直盯着看，果然还是会害羞的啦…",
      "早起三分利，为了迎接美好的一天，该起床了。"
    ],
    "warn": [
      "嗯，很好吃！",
      "快看，这个蛋糕！",
      "在海边吃炒面面包…",
      "要不要去喝一些热饮？",
      "待会儿赶快去吃饭吧！",
      "能零成本做出这种美味…",
      "不管是吃的还是喝的都很美味呢！",
      "好想吃炒面面包啊~和那家伙一起吃…",
      "游完泳之后感觉饭菜都比平时美味好几倍！"
    ]
  },
  "u181001": {
    "bill": [
      "成功了！！"
    ],
    "approval": [

    ],
    "failure": [

    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "nishizumi-maho": {
    "bill": [

    ],
    "approval": [

    ],
    "failure": [

    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "u140901": {
    "bill": [
      "重新启动完成了。结束这场游戏，拿下奖品吧。",
      "实现愿望、让对方高兴，然后再次得到指示这件事——"
    ],
    "approval": [
      "居然不管用…",
      "怎么会这样呢？",
      "两位，你们怎么会在这里……",
      "两位能来，让我非常安心。谢谢你们。"
    ],
    "failure": [

    ],
    "idle": [
      "这个也让我一起收下吧。",
      "那么，接下来的工作是…",
      "今天一天，大家也辛苦了。",
      "计划中的工作到这里就全部结束了。",
      "今天的加班，要做的事情也好多呢。",
      "写好了今天的日报，日志也妥善保存了。",
      "不，镜面球没关系的，我们就普通地聊天吧",
      "她协助我处理与表世界管理有关的支援工作。",
      "应对复杂的异常情况，也挺让人燃起斗志的呢…",
      "这是在再再构建后的世界里偶尔会发生的野生传送门对吧。"
    ],
    "click": [
      "这是怎么回事呢？",
      "发生什么事了吗？",
      "咦？手机上好像映出了什么。明明连不上网路，怎么回事？"
    ],
    "warn": [
      "累了。让我休息五分钟。"
    ]
  },
  "u141101": {
    "bill": [
      "赢得胜利这件事啊，真的超级开心！"
    ],
    "approval": [
      "没想到，居然会变成这样……",
      "魔法竟然连这种事都能做到啊！谢谢你，那我就收下了。"
    ],
    "failure": [
      "又输了！好不甘心啊……！"
    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "u141001": {
    "bill": [

    ],
    "approval": [

    ],
    "failure": [

    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "u141201": {
    "bill": [

    ],
    "approval": [
      "非常感谢。呵呵。"
    ],
    "failure": [

    ],
    "idle": [

    ],
    "click": [

    ],
    "warn": [

    ]
  },
  "u140401": {
    "bill": [
      "太好了。",
      "不错吧？",
      "这样不也挺不错吗？",
      "好啊，不错嘛！",
      "比如说你们最喜欢的忠诚心…",
      "可以喔，我会让你更加满足的…",
      "那家伙不错啊，真想抓来当我的奴隶。",
      "既不去让国家变强，只满足于那小小的蜂群…",
      "真是的，正值发育期也太可爱了吧～♡ OK，暴食！",
      "……呵呵。能够吃这么多好吃的东西，真是太好了呢。库。"
    ],
    "approval": [
      "真的很谢谢你。",
      "哎呀，是这样吗？",
      "──好嘛，拜托你了。",
      "帮我跟那家伙说一声。",
      "真的吗？我并不这么觉得呢……",
      "突然就攻击过来，也太没品了吧！",
      "什么和平的会议，看来都是在骗人的呢。",
      "我超级认真的♡所以要帮我加油喔──♪"
    ],
    "failure": [
      "谈判失败了呢～真遗憾。",
      "剩下那20％就很遗憾了！",
      "但是，那股无法言喻的冲动",
      "没有力量，就无法治理国家。",
      "竟然会中这种明显到不行的陷阱！",
      "以谁也无法违抗的，最强的支配──！",
      "糟糕，太恶心了，差点把蜂蜜吐出来。",
      "唉呀，对不起。因为我稍微提早来了。",
      "……真是对不起啊，因为被熟人妨碍了。",
      "那种人的想法，你们一定没办法理解吧。"
    ],
    "idle": [
      "没关系的。",
      "连同臣民一起…",
      "话说回来。",
      "不工作的奴隶不配存活。",
      "好到让人有点担心的程度…",
      "姑且，让我补充说明一点。",
      "如何，我的钉枪效果很好吧♪",
      "我从刚才开始，就一直很在意…",
      "现在这个情况最好的突破口是…",
      "那就该让奴隶们去准备一下了。",
      "这个想法，一直在我的脑海之中。",
      "下次战斗时，要在我能看到的地方喔？",
      "事情就是这样，现在，来召唤今天的来宾！",
      "决定谁才是最适合这个国家的领导人，如何？"
    ],
    "click": [
      "把那个给我吧！",
      "就跟那个一样。",
      "其他还有，那个…",
      "那个发色变成紫色的孩子。",
      "啊啊，那个巨大蜘蛛女啊。",
      "比起那个，暴食好像有什么想说的。"
    ],
    "warn": [
      "肚子咕噜咕噜叫的你！",
      "打扰别人吃饭也太没礼貌了吧！！",
      "直到你吃饱为止，好好享用吧～！",
      "你因为这个只会讲漂亮话的公主，最近都吃不饱对吧？"
    ]
  }
};

// 角色习惯怎么喊玩家：值的第一项用于替换「佑树」时补上的称呼，其余项用于替换句子里已有的叫法。
var TALK_NAME_FORMS = {
  u100401: ['哥哥'], // 未奏希
  u100601: ['哥哥'], // 茜里
  u101101: ['哥哥'], // 璃乃
  u102001: ['哥哥'], // 美美
  u102101: ['哥哥'], // 胡桃
  u102301: ['哥哥'], // 绫音
  u111401: ['哥哥'], // 露娜（台词用「大哥哥」）
  u132401: ['哥哥'], // 彩羽（台词用「大哥哥」）
  u104901: ['弟弟'], // 静流
  u105501: ['前辈', '学长'], // 步美（台词两种都有，默认前辈）
  u110901: ['前辈', '学长'], // 千爱瑠（默认前辈，句子里叫学长时保留学长）
  u111001: ['学弟'] // 优妮
};

// 台词里明确称呼玩家的叫法。只替换这些；「那个人」会换成「名字＋你」。
var TALK_NAME_ALIASES = {
  default: ['骑士君', '骑士先生'],
  pecko: ['那个人'],
  kyouka: ['那个人'],
  u100401: ['那个人'],
  u102001: ['那个人'],
  u105401: ['那个人'],
  u110901: ['那个人'],
  kokkoro: ['主人']
};

      /* ---- plugin shell ---- */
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
  var QUOTA_KEY = 'ameth.companion.quota.v1';    // 单会话饭量提醒记录：{ date, ids: [] }
  var SESSION_BUDGET_KEY = 'ameth.companion.sessionBudget.v1'; // 单会话饭量本地兜底，旧宿主也能先保存
  var DAILY_WARN_KEY = 'ameth.companion.dailyWarn.v1';         // 今日总饭量提醒：{ date }
  var BALANCE_WARN_KEY = 'ameth.companion.balanceWarn.v1';     // 白饭不足提醒：{ date, low }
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
  var WB_CREDITS_KEY = 'ameth.workbuddy.credits.v1'; // WorkBuddy 各账号最近一次积分与每日用量，用来按余额差累计今日/近7日/近30日
  var WB_CREDITS_ENDPOINT = '/plugins/dsh-connect-workbuddy/account-credits';
  var WB_CREDITS_POLL_MS = 5 * 60 * 1000;
  var WB_DAILY_WARN_KEY = 'ameth.companion.wbDailyWarn.v1';   // WorkBuddy 今日总饭量提醒：{ date }
  var WB_BALANCE_WARN_KEY = 'ameth.companion.wbBalanceWarn.v1'; // WorkBuddy 白饭不足提醒：{ date, low }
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
    { kind: 'warn', warn: 'wbBalance' },
    { kind: 'warn', warn: 'wbToday' },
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
  var LEDGER_DEFAULTS = { budget: 10, warn: 5, sessionBudget: 0, wbBudget: 500, wbWarn: 300 };

  // 小人：100% 时人物取景高 340 CSS 像素
  // 100% = 人物「物理像素」高 340（屏幕上数出来的那种），换算成 CSS 要除以设备像素比
  var CHIBI_BASE_PHYS = 240;   // 100% 时画出来的物理高度就是 240（绘制按设定值，读数的实测会少 2~4% 的 alpha 边）
  var CHIBI_RATIO = 168 / 196;   // 素材宽高比，画布按它长
  // 幕布高度 = 人物高度 × 该系数。原先 1.5，气球飞行时人往上升会顶到画布上沿被切，
  // 抬到 2.0：人物占下半截，上面留一整条给飞行/跳起来的动作
  var CHIBI_HEAD = 2.0;
  var CHIBI_WIDTH = 4;        // 幕布宽度 = 小人宽度 × 4：左侧 1 格、人物 1 格、右侧 2 格
  var CHIBI_ANCHOR_X = 1.5;   // 人物中心在幕布里的横向位置（小人宽度倍数）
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

  // WorkBuddy 只提供「账号当前积分」，没有逐请求/逐模型账单；这里按同一账号相邻两次
  // 读数的下降量累计成今日消耗。插件没装时路由 404，下面的 fetch 返回 null，界面不显示。
  function wbDayKey(ms) {
    var d = new Date(ms || Date.now());
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }
  function wbRounded(n) {
    var v = Number(n);
    return isFinite(v) ? Math.round(v * 100) / 100 : 0;
  }
  function wbDayKeyAgo(daysAgo) {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (daysAgo || 0));
    return wbDayKey(d.getTime());
  }
  function wbSumDays(days, span) {
    var from = wbDayKeyAgo(span - 1);
    var today = wbDayKey();
    var total = 0;
    Object.keys(days).forEach(function (k) {
      if (k >= from && k <= today) total += Number(days[k]) || 0;
    });
    return wbRounded(total);
  }
  function wbCreditsText(n) {
    var v = wbRounded(n);
    var s = v.toFixed(2).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
  }
  function wbFetchRegion(region) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(WB_CREDITS_ENDPOINT + '?region=' + region, {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json().then(function (data) {
        return data && Array.isArray(data.accounts) ? data.accounts : null;
      }, function () { return null; });
    }, function () { return null; });
  }
  function wbRows(list, region) {
    if (!Array.isArray(list)) return [];
    var rows = [];
    list.forEach(function (a) {
      if (!a || typeof a.credits !== 'number' || !isFinite(a.credits)) return;
      var id = a.id == null ? a.accountName : a.id;
      rows.push({
        key: region + ':' + String(id == null ? '' : id),
        name: a.accountName || '',
        credits: wbRounded(a.credits),
        selected: !!a.selected
      });
    });
    return rows;
  }
  function wbApplyRows(rows) {
    var today = wbDayKey();
    var prev = readJSON(WB_CREDITS_KEY);
    if (!prev || typeof prev !== 'object' || Array.isArray(prev)) prev = {};
    var sameDay = prev.date === today;
    var days = {};
    if (prev.days && typeof prev.days === 'object' && !Array.isArray(prev.days)) {
      Object.keys(prev.days).forEach(function (k) {
        var v = Number(prev.days[k]);
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && isFinite(v) && v > 0) days[k] = wbRounded(v);
      });
    }
    var cutoff = wbDayKeyAgo(29);
    Object.keys(days).forEach(function (k) { if (k < cutoff) delete days[k]; });
    var used = sameDay ? wbRounded(prev.used) : 0;
    // 跨天时只把当前读数当新基线，不把昨晚到现在的下降算进今天。
    var last = sameDay && prev.last && typeof prev.last === 'object' ? prev.last : {};
    // 某个账号这次没读到积分时保留它的旧基线，别把中间那段的消耗丢掉。
    var nextLast = {};
    Object.keys(last).forEach(function (k) { nextLast[k] = last[k]; });
    var total = 0;
    rows.forEach(function (row) {
      var was = last[row.key];
      if (typeof was === 'number' && isFinite(was) && was > row.credits) used += was - row.credits;
      nextLast[row.key] = row.credits;
      total += row.credits;
    });
    used = wbRounded(used);
    total = wbRounded(total);
    days[today] = used;
    writeJSON(WB_CREDITS_KEY, { date: today, used: used, days: days, last: nextLast });
    return {
      used: used,
      week: wbSumDays(days, 7),
      month: wbSumDays(days, 30),
      days: days,
      total: total,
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
    return wbFetchRegion('cn').then(function (cn) {
      if (cn === null) return null;
      var cnRows = wbRows(cn, 'cn');
      if (cnRows.length) return cnRows;
      return wbFetchRegion('global').then(function (global) {
        if (global === null) return null;
        return wbRows(global, 'global');
      });
    }).then(function (rows) {
      if (rows === null) return null;
      if (!rows.length) return null; // 没有可读账号时保留上一次的 last，别把累计基线清空
      return wbApplyRows(rows);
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
    return out;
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

    var modeState = React.useState(function () { return !external && readJSON(MODE_KEY) === 'still' ? 'still' : DEFAULT_MODE; });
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

    // 鼠标进入人物范围时，在人物左侧浮出「切换形态」按钮。
    // 先只在立绘模式挂；小人模式的另一颗按钮等这边确认手感后再加。
    var switchHoverState = React.useState(false);
    var switchHover = switchHoverState[0];
    var setSwitchHover = switchHoverState[1];
    var switchBtnHoverRef = React.useRef(false);
    var switchHideTimerRef = React.useRef(0);
    // 外部窗口第三颗按钮跟着 DSH 主窗走：正常显示且在最前面时是设置，最小化/隐藏/被其他窗口盖住时是「打开DSH」。
    var dshStateTag = React.useState('unknown');
    var dshState = dshStateTag[0];
    var setDshState = dshStateTag[1];
    React.useEffect(function () {
      if (!external || typeof window === 'undefined') return undefined;
      var api = window.amethExternal;
      if (!api) return undefined;
      var off = null;
      try {
        if (typeof api.onDshState === 'function') {
          off = api.onDshState(function (next) { if (next) setDshState(String(next)); });
        }
      } catch (e) {}
      try {
        if (typeof api.getDshState === 'function') {
          api.getDshState().then(function (next) { if (next) setDshState(String(next)); }).catch(function () {});
        }
      } catch (e) {}
      return function () {
        if (typeof off === 'function') { try { off(); } catch (e) {} }
      };
    }, [external]);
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
    var ASPECT = mode === 'still' ? (stillAspect || 1.394) : CHIBI_RATIO;
    var CHAR_H = Math.round(((mode === 'still' ? STILL_BASE_PHYS : CHIBI_BASE_PHYS) / DPR) * scale);
    var CHAR_W = Math.round(CHAR_H * ASPECT);
    // 小人：幕布 4 倍宽（左 1 格、人物 1 格、右 2 格）、1.5 倍高，脚贴幕布底；立绘：幕布就是人物外包框
    var HEIGHT = mode === 'still' ? CHAR_H : Math.round(CHAR_H * CHIBI_HEAD);
    var WIDTH = mode === 'still' ? CHAR_W : Math.round(CHAR_W * CHIBI_WIDTH);
    var ANCHOR_Y = mode === 'still' ? 1 : 1 - CHAR_H / (2 * HEIGHT);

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
          x: homeX - (mode === 'still' ? WIDTH / 2 : CHAR_W * CHIBI_ANCHOR_X),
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
      return { x: posRef.current.x + (mode === 'still' ? WIDTH / 2 : CHAR_W * CHIBI_ANCHOR_X), y: posRef.current.y + HEIGHT };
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
            footBottom: isFinite(content.footBottom) ? content.footBottom / HEIGHT : null
          });
        }
      } catch (e) {}
    }, [external, content, WIDTH, HEIGHT]);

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
    // 先按本形态查，查不到再拿另一形态的 id 兜底。
    var bubbleAccent = bubbleAccentFor(mode === 'still' ? stillId : unitId) ||
      bubbleAccentFor(stillId) || bubbleAccentFor(unitId);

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
    // 当前角色对应哪本台词册：角色组 id 就是 ameth / kokkoro / kyaru。
    function talkCharacterId() {
      var group = mode === 'still' ? stillGroupOf[stillId] : unitGroupOf[unitId];
      return group && group.id ? group.id : '';
    }
    // 从当前角色分册里随机取一句；没有分册返回空串。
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
    function rollbackWarm(prevStill, prevMode) {
      setWarmNote('');
      setBusy(false);
      if (prevStill !== undefined) { setStillId(prevStill); writeJSON(STILL_KEY, prevStill); }
      if (prevMode) { setMode(prevMode); writeJSON(MODE_KEY, prevMode); }
      anchorRef.current = null;
      if (busyAnchorRef) busyAnchorRef.current = null;
      failHint('立绘素材下载失败或超时，请再试一次');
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
    var wbWarnTimerRef = React.useRef(0);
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
    function showWarnBubble(kind, title, limit) {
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
      setBubbleWarn({ kind: kind || 'today', title: title || '当前会话', limit: Number(limit) || 0, line: currentTalkLine('warn') });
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
        else if (step.warn === 'wbBalance') showWarnBubble('wbBalance', 'WorkBuddy', TALK_DEMO_VALUE);
        else if (step.warn === 'wbToday') showWarnBubble('wbToday', 'WorkBuddy', TALK_DEMO_VALUE);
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
      if (!v || v.date !== date || !Array.isArray(v.ids)) v = { date: date, ids: [] };
      if (v.ids.indexOf(sessionId) < 0) v.ids.push(sessionId);
      if (v.ids.length > 50) v.ids = v.ids.slice(v.ids.length - 50);
      writeJSON(QUOTA_KEY, v);
    }
    function dailyWarnShown(date) {
      var v = readJSON(DAILY_WARN_KEY);
      return !!(v && v.date === date);
    }
    function markDailyWarn(date) {
      writeJSON(DAILY_WARN_KEY, { date: date });
    }
    function balanceWarnShown(date) {
      var v = readJSON(BALANCE_WARN_KEY);
      return !!(v && v.date === date && v.low);
    }
    function markBalanceWarn(date) {
      writeJSON(BALANCE_WARN_KEY, { date: date, low: true });
    }
    function wbDailyWarnShown(date) {
      var v = readJSON(WB_DAILY_WARN_KEY);
      return !!(v && v.date === date);
    }
    function markWbDailyWarn(date) {
      writeJSON(WB_DAILY_WARN_KEY, { date: date });
    }
    function wbBalanceWarnShown(date) {
      var v = readJSON(WB_BALANCE_WARN_KEY);
      return !!(v && v.date === date && v.low);
    }
    function markWbBalanceWarn(date) {
      writeJSON(WB_BALANCE_WARN_KEY, { date: date, low: true });
    }
    // 单会话饭量先记在本机；本机没有记录时再用后端返回值。
    function localSessionBudget() {
      var v = readJSON(SESSION_BUDGET_KEY);
      if (v == null || v === '') return null;
      var n = Number(v);
      return isFinite(n) && n >= 0 ? n : null;
    }
    function shownSessionBudget(st) {
      var local = localSessionBudget();
      if (local != null) return local;
      return Number(st && st.sessionBudget) || 0;
    }
    function ledgerSnapshot() {
      var st = settingsRef.current || {};
      return {
        budget: st.budget == null ? LEDGER_DEFAULTS.budget : (Number(st.budget) || 0),
        warn: st.warn == null ? LEDGER_DEFAULTS.warn : (Number(st.warn) || 0),
        sessionBudget: shownSessionBudget(st),
        wbBudget: st.wbBudget == null ? LEDGER_DEFAULTS.wbBudget : (Number(st.wbBudget) || 0),
        wbWarn: st.wbWarn == null ? LEDGER_DEFAULTS.wbWarn : (Number(st.wbWarn) || 0)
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
    // 三项阈值都只有在大于 0 时才提醒；填 0 等于关掉那一项。
    function maybeWarnings(turn) {
      if (!turn || !turn.sessionId) return;
      var date = turn.today && turn.today.date;
      if (!date) return;
      var settings = settingsRef.current || {};
      var dailyLimit = Number(settings.budget);
      var sessionLimit = localSessionBudget();
      if (sessionLimit == null) {
        sessionLimit = Number(turn.sessionBudget);
        if (!isFinite(sessionLimit)) sessionLimit = Number(settings.sessionBudget);
      }
      var spentToday = Number(turn.today && turn.today.amount);
      var spentSession = Number(turn.sessionToday);
      var b = balRef.current;
      var balance = (b && b.ok && b.balance != null) ? Number(b.balance) : NaN;
      var warnLimit = Number(settings.warn);
      var pick = null;
      if (warnLimit > 0 && isFinite(balance) && balance < warnLimit && !balanceWarnShown(date)) {
        pick = { kind: 'balance', title: '', limit: warnLimit };
      } else if (sessionLimit > 0 && isFinite(spentSession) && spentSession > sessionLimit && !quotaShown(date, turn.sessionId)) {
        pick = { kind: 'session', title: turn.title || turn.sessionId || '当前会话', limit: sessionLimit };
      } else if (dailyLimit > 0 && isFinite(spentToday) && spentToday > dailyLimit && !dailyWarnShown(date)) {
        pick = { kind: 'today', title: '', limit: dailyLimit };
      }
      if (!pick) { maybeWorkBuddyWarnings(); return; }
      if (warnTimerRef.current) { clearTimeout(warnTimerRef.current); warnTimerRef.current = 0; }
      warnTimerRef.current = setTimeout(function () {
        warnTimerRef.current = 0;
        if (bubbleKindRef.current) return;
        if (pick.kind === 'balance') markBalanceWarn(date);
        else if (pick.kind === 'session') markQuotaShown(date, turn.sessionId);
        else markDailyWarn(date);
        showWarnBubble(pick.kind, pick.title, pick.limit);
      }, TURN_BUBBLE_MS + 250);
    }
    // WorkBuddy 积分没有逐请求账单，只能按账号余额差估算；两项阈值独立于官方 API 的钱。
    function maybeWorkBuddyWarnings() {
      var wb = wbCreditsRef.current;
      if (!wb) return;
      var settings = settingsRef.current;
      if (!settings || settings.budget == null) return; // 设置还没到，别用默认值抢先报
      var date = wbDayKey();
      var dailyLimit = settings.wbBudget == null ? LEDGER_DEFAULTS.wbBudget : Number(settings.wbBudget);
      var warnLimit = settings.wbWarn == null ? LEDGER_DEFAULTS.wbWarn : Number(settings.wbWarn);
      if (!isFinite(dailyLimit)) dailyLimit = LEDGER_DEFAULTS.wbBudget;
      if (!isFinite(warnLimit)) warnLimit = LEDGER_DEFAULTS.wbWarn;
      var total = Number(wb.total);
      var used = Number(wb.used);
      var pick = null;
      if (warnLimit > 0 && isFinite(total) && total < warnLimit && !wbBalanceWarnShown(date)) {
        pick = { kind: 'wbBalance', limit: warnLimit };
      } else if (dailyLimit > 0 && isFinite(used) && used > dailyLimit && !wbDailyWarnShown(date)) {
        pick = { kind: 'wbToday', limit: dailyLimit };
      }
      if (!pick) return;
      if (wbWarnTimerRef.current) { clearTimeout(wbWarnTimerRef.current); wbWarnTimerRef.current = 0; }
      wbWarnTimerRef.current = setTimeout(function () {
        wbWarnTimerRef.current = 0;
        if (bubbleKindRef.current) return;
        if (pick.kind === 'wbBalance') markWbBalanceWarn(date);
        else markWbDailyWarn(date);
        showWarnBubble(pick.kind, 'WorkBuddy', pick.limit);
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
        if (wbWarnTimerRef.current) clearTimeout(wbWarnTimerRef.current);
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
      maybeWorkBuddyWarnings();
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
        var restore = name === 'sessionBudget' ? shownSessionBudget(cur) : (cur[name] == null ? 0 : cur[name]);
        if (input) input.value = String(restore);
        setLedgerSave({ saving: false, note: '请输入不小于 0 的数字' });
        return;
      }
      if (ledgerSaveTimerRef.current) { clearTimeout(ledgerSaveTimerRef.current); ledgerSaveTimerRef.current = 0; }
      var patch = {};
      patch[name] = n;
      // 旧宿主不认识 sessionBudget，先写本机，重启后也不会丢。
      if (name === 'sessionBudget') writeJSON(SESSION_BUDGET_KEY, n);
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
          input.value = String(name === 'sessionBudget' ? shownSessionBudget(next) : (next[name] == null ? n : next[name]));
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
      ['budget', 'warn', 'sessionBudget', 'wbBudget', 'wbWarn'].forEach(function (key) {
        if (patch && patch[key] != null) {
          var n = Number(patch[key]);
          if (isFinite(n) && n >= 0) clean[key] = n;
        }
      });
      if (!Object.keys(clean).length) return Promise.resolve(ledgerSnapshot());
      if (clean.sessionBudget != null) writeJSON(SESSION_BUDGET_KEY, clean.sessionBudget);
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
      var B_MODE = d && d.mode ? d.mode : mode;
      var B_STILL = d && d.still ? d.still : (stillOverride || stillId);
      var B_UNIT = (unitOverride && unitOverride.id) || unitId;
      var list1 = list0 || unitsState[0] || [];
      var canvas = canvasRef.current;
      if (!canvas) return;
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
        return scene.setStill(B_STILL).then(function () {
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
    }, [scale, mode, stillAspect]);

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
        maybeWorkBuddyWarnings();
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
          showBubbleBill({ amount: l.amount, tokens: l.tokens, title: l.title || l.sessionId || '当前会话' }, TURN_BUBBLE_MS);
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
        maybeWorkBuddyWarnings();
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
      anchorRef.current = captureAnchor();
      setUnitId(u.id);
      writeJSON(UNIT_KEY, u.id);
      // 不等重渲染：闭包里的 unitId 还是旧角色，必须把新角色显式交给 boot
      busyAnchorRef.current = anchorRef.current;
      busyBodyHRef.current = bodyHeightFor(mode);
      boot(unitsState[0], null, u);
      // 独立角色菜单里选人时保持菜单；点到菜单外才收起。
      if (!pickerOpen) closeMenu();
    }

    function chooseStill(id) {
      if (busy || !id) return;
      // 换立绘 = 整场重启加载，锚点保持「底边中点」不动
      var prevStill = stillId;
      anchorRef.current = captureAnchor();
      setStillId(id);
      writeJSON(STILL_KEY, id);
      // 先把三件套下载好，旧画面一直留着；下载完才清场进 boot。
      // 不等重渲染：闭包里的 stillId 还是旧立绘，必须把新 id 显式交给 boot
      busyAnchorRef.current = anchorRef.current;
      busyBodyHRef.current = bodyHeightFor('still');
      setBusy(true);
      setErr(null);
      setWarmNote('首次下载立绘素材，请稍候…');
      warmStillAssets(id).catch(function () { return false; }).then(function (ok) {
        setWarmNote('');
        if (!ok) { rollbackWarm(prevStill); return; }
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
        var aspS = stillAspect > 0.2 ? stillAspect : 1.394;
        boot(unitsState[0], {
          mode: 'still',
          still: id,
          charH: stHS,
          w: Math.round(stHS * aspS),
          h: stHS,
          anchor: 1
        });
      });
      if (!pickerOpen) closeMenu();
    }

    function toggleMode(next) {
      if (busy || next === mode) return;
      // 形态切换 = 整场重启加载；「底边中点」锚点交给 boot 重放。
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
          boot(unitsState[0], {
            mode: 'still',
            still: tgtStill,
            charH: stH,
            w: Math.round(stH * (stillAspect > 0.2 ? stillAspect : 1.394)),
            h: stH,
            anchor: 1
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
        boot(unitsState[0], {
          mode: 'chibi',
          charH: cbH,
          w: Math.round(cbH * (CHIBI_RATIO) * CHIBI_WIDTH),
          h: Math.round(cbH * CHIBI_HEAD),
          anchor: 1 - cbH / (2 * Math.round(cbH * CHIBI_HEAD))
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

    // 外部模式的设置位：把 DSH 主窗口从后台/最小化拉回来。
    // 按钮已暂时收起（改由设置按钮负责唤回），函数留着以备恢复。
    function openDshFromButton(e) {
      if (e && e.stopPropagation) e.stopPropagation();
      switchBtnHoverRef.current = false;
      setSwitchHover(false);
      setTip(null);
      if (window.amethExternal && typeof window.amethExternal.openDsh === 'function') {
        try { window.amethExternal.openDsh(); } catch (err) {}
      }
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
    }, [mode, unitId, stillId, scale, busy, err, units, names, bindCharacter]);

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
      // 左侧四个大按钮比右侧（两个大按钮 + 两个小按钮）更高。
      var railH = switchModeSize * 4 + switchGap * 3;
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
          'data-ameth-open-dsh': opts.openDsh ? '1' : undefined,
          'data-ameth-random-unit': opts.randomUnit ? '1' : undefined,
          'data-ameth-action': opts.action ? '1' : undefined,
          'data-ameth-size-step': opts.step == null ? undefined : String(opts.step),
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
          src: assetURLs(opts.icon)[0],
          alt: '',
          draggable: false,
          'data-ameth-icon-try': '0',
          onError: function (e) {
            var img = e.currentTarget;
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
          railIconButton({
            key: 'mode-switch',
            mode: true,
            modeSwitch: true,
            icon: external ? 'ui/common/p014_45x48.png' : 'ui/mode-toggle.png',
            iconScale: external ? 0.8075 : 1,
            title: external ? '关闭外部模式' : (switchStillMode ? '切换到小人' : '切换到立绘'),
            disabled: busy,
            onClick: external ? exitExternalMode : switchModeFromButton
          }),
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
        )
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
    function ledgerRangeCard(id, label, total) {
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
        h('div', { style: { fontSize: '12px', lineHeight: '17px', fontWeight: active ? 600 : 400, fontVariantNumeric: 'tabular-nums' } }, '¥' + money(total)));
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
            otherTokens: 0
          });
          if (ev.title) slot.title = ev.title;
          slot.amount += Number(ev.amount) || 0;
          slot.tokens += Number(ev.tokens) || 0;
          slot.officialTokens += Number(ev.officialTokens) || 0;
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

        if (ledgerPage === 'settings') {
          ledgerRows.push(h('div', {
            key: 'ledger-settings',
            'data-ameth-ledger-settings': '1',
            style: { display: 'flex', flexDirection: 'column', gap: '7px', padding: '8px 4px 2px' }
          },
            ledgerNumberField('budget', '每日总饭量提醒', st.budget),
            ledgerNumberField('warn', '白饭不足提醒', st.warn),
            ledgerNumberField('sessionBudget', '每日单会话饭量', sessionBudgetValue),
            ledgerNumberField('wbBudget', 'WorkBuddy 每日总饭量提醒', wbBudgetValue, '积分'),
            ledgerNumberField('wbWarn', 'WorkBuddy 白饭不足提醒', wbWarnValue, '积分')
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
            ledgerRangeCard('today', '今日', t.amount),
            ledgerRangeCard('week', '近7天', wk.amount),
            ledgerRangeCard('month', '近30天', mo.amount)));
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

          if (ledgerGroup === 'model' && wbCredits) {
            var wbRangeUsed = ledgerRange === 'week' ? wbCredits.week : (ledgerRange === 'month' ? wbCredits.month : wbCredits.used);
            ledgerRows.push(h('div', {
              key: 'ledger-wb-credits',
              'data-ameth-wb-credits': '1',
              title: 'WorkBuddy 只提供账号当前积分，没有逐请求或逐模型账单；这里按账号余额下降累计，跟随上方今日/近7日/近30日范围，含同账号在其它客户端的用量，只记录看板运行期间的变化',
              style: { padding: '0 3px 8px' }
            },
              h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
                h('span', { style: { flex: '1 1 auto', minWidth: 0, fontSize: '10px', opacity: 0.75 } }, 'WorkBuddy 使用量'),
                h('span', { style: { flex: '0 0 auto', fontSize: '11px', fontVariantNumeric: 'tabular-nums', color: THEME_ACCENT } }, wbCreditsText(wbRangeUsed))),
              h('div', { style: { marginTop: '1px', textAlign: 'right', fontSize: '9px', lineHeight: '14px', opacity: 0.55 } },
                '余额 ' + wbCreditsText(wbCredits.total) + ' 积分 · ' + wbCredits.accounts + ' 个账号')));
          }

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
              var onlyTokens = !(Number(row.amount) > 0);
              ledgerRows.push(h('div', {
                key: 'model-' + mid,
                'data-ameth-ledger-model': mid,
                style: { padding: '4px 3px', borderTop: '1px solid ' + menuAccentMix(14, 'transparent') }
              },
                h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
                  h('span', { title: row.model || mid, style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '11px' } }, row.model || mid),
                  h('span', { style: { flex: '0 0 auto', fontSize: onlyTokens ? '9px' : '10px', opacity: onlyTokens ? 0.55 : 1, fontVariantNumeric: 'tabular-nums' } }, onlyTokens ? '仅 token' : '¥' + money(row.amount))),
                h('div', { style: { marginTop: '1px', textAlign: 'right', fontSize: '9px', opacity: 0.55, fontVariantNumeric: 'tabular-nums' } }, mTokens(row.tokens))));
            });
          } else {
            sessionRows.forEach(function (row) {
              var sid = row.sessionId || '';
              var onlyTokens = !(Number(row.amount) > 0);
              ledgerRows.push(h('div', {
                key: 'session-' + sid,
                'data-ameth-ledger-session': sid,
                style: { padding: '4px 3px', borderTop: '1px solid ' + menuAccentMix(14, 'transparent') }
              },
                h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
                  h('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '11px' } }, row.title || sid),
                  h('span', { style: { flex: '0 0 auto', fontSize: onlyTokens ? '9px' : '10px', opacity: onlyTokens ? 0.55 : 1, fontVariantNumeric: 'tabular-nums' } }, onlyTokens ? '仅 token' : '¥' + money(row.amount))),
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
    var lastLine = last ? ('上一轮 ¥' + money(last.amount) + ' · ' + mTokens(last.tokens)) : '上一轮 —';
    var todayLine = (usage && usage.today) ? ('今日 ¥' + money(usage.today.amount)) : '今日 —';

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
          h('div', { key: 'bill-amount', style: { fontSize: chibiBubbleFont(22), fontWeight: 800, color: THEME_ACCENT, lineHeight: 1.0, whiteSpace: 'nowrap' } }, '¥' + money(bubbleBill.amount)),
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
          bubbleWarn.kind === 'wbBalance' ? h('div', {
            key: 'warn-wb-balance',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-wb-balance-title', style: { fontSize: chibiBubbleFont(9), fontWeight: 700, color: THEME_ACCENT, opacity: 0.85, lineHeight: 1.2, whiteSpace: 'nowrap' } }, 'WorkBuddy 总饭量'),
            h('div', { key: 'warn-wb-balance-label', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '不足 ' + wbCreditsText(bubbleWarn.limit) + ' 积分'),
            bubbleWarn.line ? h('div', { key: 'warn-wb-balance-pig', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          ) : bubbleWarn.kind === 'wbToday' ? h('div', {
            key: 'warn-wb-today',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-wb-today-title', style: { fontSize: chibiBubbleFont(9), fontWeight: 700, color: THEME_ACCENT, opacity: 0.85, lineHeight: 1.2, whiteSpace: 'nowrap' } }, 'WorkBuddy 今日饭量'),
            h('div', { key: 'warn-wb-today-label', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '超过 ' + wbCreditsText(bubbleWarn.limit) + ' 积分'),
            bubbleWarn.line ? h('div', { key: 'warn-wb-today-pig', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          ) : bubbleWarn.kind === 'session' ? h('div', {
            key: 'warn-session',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-session-title', style: { fontSize: chibiBubbleFont(13), fontWeight: 700, color: THEME_ACCENT, maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleWarn.title),
            h('div', { key: 'warn-session-label', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '饭量超过 ¥' + money(bubbleWarn.limit) + ' 啦'),
            bubbleWarn.line ? h('div', { key: 'warn-session-pig', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          ) : bubbleWarn.kind === 'balance' ? h('div', {
            key: 'warn-balance',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-balance-title', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '白饭已不足 ¥' + money(bubbleWarn.limit)),
            bubbleWarn.line ? h('div', { key: 'warn-balance-label', style: { fontSize: chibiBubbleFont(11), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
          ) : h('div', {
            key: 'warn-today',
            style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: chibiBubblePx(1.5), width: '100%', minWidth: 0 }
          },
            h('div', { key: 'warn-today-label', style: { fontSize: chibiBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '今天饭量超过 ¥' + money(bubbleWarn.limit) + ' 啦'),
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
          h('span', { key: 'bill-amount', style: { fontSize: stillBubbleFont(18), fontWeight: 800, color: THEME_ACCENT, lineHeight: 1.05 } }, '¥' + money(bubbleBill.amount))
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
        bubbleWarn.kind === 'wbBalance' ? h('div', {
          key: 'warn-wb-balance',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-wb-balance-title', style: { fontSize: stillBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, whiteSpace: 'nowrap' } }, 'WorkBuddy 总饭量'),
          h('div', { key: 'warn-wb-balance-label', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '不足 ' + wbCreditsText(bubbleWarn.limit) + ' 积分'),
          bubbleWarn.line ? h('div', { key: 'warn-wb-balance-pig', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        ) : bubbleWarn.kind === 'wbToday' ? h('div', {
          key: 'warn-wb-today',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-wb-today-title', style: { fontSize: stillBubbleFont(16), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, whiteSpace: 'nowrap' } }, 'WorkBuddy 今日饭量'),
          h('div', { key: 'warn-wb-today-label', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2 } }, '超过 ' + wbCreditsText(bubbleWarn.limit) + ' 积分'),
          bubbleWarn.line ? h('div', { key: 'warn-wb-today-pig', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        ) : bubbleWarn.kind === 'session' ? h('div', {
          key: 'warn-session',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-session-line', style: { display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: stillBubblePx(5), width: '100%', minWidth: 0 } },
            h('span', { key: 'warn-session-title', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, maxWidth: stillBubblePx(65), minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 } }, bubbleWarn.title),
            h('span', { key: 'warn-session-label', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, flexShrink: 0, whiteSpace: 'nowrap' } }, '饭量超过 ¥' + money(bubbleWarn.limit) + ' 啦')
          ),
          bubbleWarn.line ? h('div', { key: 'warn-session-pig', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        ) : bubbleWarn.kind === 'balance' ? h('div', {
          key: 'warn-balance',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-balance-title', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, whiteSpace: 'nowrap' } }, '白饭已不足 ¥' + money(bubbleWarn.limit)),
          bubbleWarn.line ? h('div', { key: 'warn-balance-label', style: { fontSize: stillBubbleFont(15), fontWeight: 500, color: BUBBLE_ACCENT, lineHeight: 1.2, maxWidth: '100%', textAlign: 'center', whiteSpace: 'normal', wordBreak: 'break-word' } }, bubbleWarn.line) : null
        ) : h('div', {
          key: 'warn-today',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: stillBubblePx(3), width: '100%' }
        },
          h('div', { key: 'warn-today-label', style: { fontSize: stillBubbleFont(18), fontWeight: 700, color: THEME_ACCENT, lineHeight: 1.2, whiteSpace: 'nowrap' } }, '今天饭量超过 ¥' + money(bubbleWarn.limit) + ' 啦'),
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
      : (bubbleWarn && (bubbleWarn.kind === 'balance' || bubbleWarn.kind === 'wbBalance') ? 'balance'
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
        boot(unitsState[0], {
          mode: 'still',
          still: stillId,
          charH: stH2,
          w: Math.round(stH2 * (stillAspect > 0.3 && stillAspect < 3 ? stillAspect : STILL_ASPECT)),
          h: stH2,
          anchor: 1
        });
        return;
      }
      var ch2 = Math.round((CHIBI_BASE_PHYS / dprL) * t.scale);
      busyBodyHRef.current = ch2;
      boot(unitsState[0], {
        charH: ch2,
        w: Math.round(ch2 * (CHIBI_RATIO) * CHIBI_WIDTH),
        h: Math.round(ch2 * CHIBI_HEAD),
        anchor: 1 - ch2 / (2 * Math.round(ch2 * CHIBI_HEAD))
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
      var bx = aB ? aB.x : (cB ? posRef.current.x + (cB.left + cB.right) / 2 : posRef.current.x + (mode === 'still' ? WIDTH / 2 : CHAR_W * CHIBI_ANCHOR_X));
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

    // 外部窗口关闭/崩溃后，把它的状态搬回 DSH 页，再重新挂载看板。
    React.useEffect(function () {
      if (!external) return undefined;
      var stopped = false;
      var timer = 0;
      function check() {
        fetchJSON('/ameth-external/status').then(function (status) {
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
          timer = setTimeout(check, 1200);
        }).catch(function () {
          if (!stopped) timer = setTimeout(check, 1500);
        });
      }
      // 刚打开时 helper 还在启动，给它一点时间，别把 starting 当 crashed。
      timer = setTimeout(check, 2500);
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

      return amethPlugin(React, spine, boardPaletteFor)
    }
    /* PCR_BOARD_END */
    const BOARD_SLOT = 'shell.overlay'
    const BOARD_PLUGIN_ID = 'pcr.character.board'
    const BOARD_ORDER = 60

    const AMETH_LEDGER_PORTS = [51423, 51424, 51425, 51426, 51427, 51428, 51429]
    const AMETH_SESSION_BUDGET_KEY = 'ameth.companion.sessionBudget.v1'
    const AMETH_LEDGER_DEFAULTS = { budget: 10, warn: 5, sessionBudget: 0, wbBudget: 500, wbWarn: 300 }

    // 看板关闭时只保留记账：不加载 spine、字体和素材，只连宿主已经开着的记账端口。
    function amethLedgerURLs(path) {
      // 桌面壳的 dsh-app:// 同源没有记账路由；先走宿主回环端口，http(s) 同源只做最后兜底。
      const urls = []
      for (const port of AMETH_LEDGER_PORTS) urls.push('http://127.0.0.1:' + port + path)
      try {
        if (typeof window !== 'undefined' && window.location && /^https?:$/.test(window.location.protocol)) {
          const originURL = window.location.origin + path
          if (urls.indexOf(originURL) < 0) urls.push(originURL)
        }
      } catch (err) {}
      return urls
    }

    function amethLedgerFetch(path, init) {
      const urls = amethLedgerURLs(path)
      const options = Object.assign({ cache: 'no-store' }, init || {})
      const attempt = (index) => {
        if (index >= urls.length) return Promise.reject(new Error('记账服务没有响应'))
        return fetch(urls[index], options)
          .then((res) => {
            if (!res || !res.ok) throw new Error('HTTP ' + ((res && res.status) || 0))
            return res.json()
          })
          .catch(() => attempt(index + 1))
      }
      return attempt(0)
    }

    function amethLedgerNumber(value, fallback) {
      if (value == null || value === '') return fallback
      const number = Number(value)
      return isFinite(number) ? number : fallback
    }

    function LedgerBridge() {
      const settingsState = React.useState({})
      const settings = settingsState[0]
      const setSettings = settingsState[1]
      const usageState = React.useState(null)
      const usage = usageState[0]
      const setUsage = usageState[1]
      const settingsRef = React.useRef(settings)
      const usageRef = React.useRef(usage)
      React.useEffect(() => { settingsRef.current = settings }, [settings])
      React.useEffect(() => { usageRef.current = usage }, [usage])

      const ledgerSnapshot = () => {
        const current = settingsRef.current || {}
        let localSessionBudget = null
        try {
          const raw = window.localStorage.getItem(AMETH_SESSION_BUDGET_KEY)
          if (raw != null && raw !== '') {
            const number = Number(raw)
            if (isFinite(number)) localSessionBudget = number
          }
        } catch (err) {}
        return {
          budget: amethLedgerNumber(current.budget, AMETH_LEDGER_DEFAULTS.budget),
          warn: amethLedgerNumber(current.warn, AMETH_LEDGER_DEFAULTS.warn),
          sessionBudget: localSessionBudget != null
            ? localSessionBudget
            : amethLedgerNumber(current.sessionBudget, AMETH_LEDGER_DEFAULTS.sessionBudget),
          wbBudget: amethLedgerNumber(current.wbBudget, AMETH_LEDGER_DEFAULTS.wbBudget),
          wbWarn: amethLedgerNumber(current.wbWarn, AMETH_LEDGER_DEFAULTS.wbWarn),
        }
      }

      const usageSnapshot = () => {
        const raw = usageRef.current
        if (!raw) {
          return { ok: false, hasSessions: false, hasModels: false, today: null, week: null, month: null, sessions: {}, models: {}, daily: [] }
        }
        const pack = (value) => ({
          date: value && value.date,
          amount: amethLedgerNumber(value && value.amount, 0),
          tokens: amethLedgerNumber(value && value.tokens, 0),
          officialTokens: amethLedgerNumber(value && value.officialTokens, 0),
          otherTokens: amethLedgerNumber(value && value.otherTokens, 0),
        })
        return {
          ok: raw.ok !== false,
          hasSessions: !!raw.sessions,
          hasModels: !!raw.models,
          today: pack(raw.today),
          week: pack(raw.week),
          month: pack(raw.month),
          sessions: raw.sessions || {},
          models: raw.models || {},
          daily: Array.isArray(raw.daily) ? raw.daily : (Array.isArray(raw.days) ? raw.days : []),
        }
      }

      const pull = React.useCallback(() => {
        amethLedgerFetch('/ameth-usage')
          .then((next) => {
            if (!next || typeof next !== 'object') return
            usageRef.current = next
            setUsage(next)
            if (next.settings && typeof next.settings === 'object') {
              settingsRef.current = next.settings
              setSettings(next.settings)
            }
          })
          .catch(() => {})
        amethLedgerFetch('/ameth-settings')
          .then((next) => {
            if (!next || !next.settings || typeof next.settings !== 'object') return
            settingsRef.current = next.settings
            setSettings(next.settings)
          })
          .catch(() => {})
      }, [])

      React.useEffect(() => {
        pull()
        const timer = window.setInterval(pull, 15000)
        return () => window.clearInterval(timer)
      }, [pull])

      React.useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const api = {
          version: 1,
          ledgerOnly: true,
          getState: () => ({
            ready: true,
            busy: false,
            error: null,
            mode: '',
            unitId: '',
            unitName: '',
            size: 'normal',
            scale: 1,
            stillId: '',
            randomMode: '',
            ledger: ledgerSnapshot(),
            usage: usageSnapshot(),
            units: [],
          }),
          saveLedger: (patch) => {
            const clean = {}
            if (patch && typeof patch === 'object') {
              for (const key of ['budget', 'warn', 'sessionBudget', 'wbBudget', 'wbWarn']) {
                if (patch[key] == null) continue
                const number = Number(patch[key])
                if (isFinite(number) && number >= 0) clean[key] = number
              }
            }
            if (clean.sessionBudget != null) {
              try { window.localStorage.setItem(AMETH_SESSION_BUDGET_KEY, String(clean.sessionBudget)) } catch (err) {}
            }
            const merged = Object.assign({}, settingsRef.current || {}, clean)
            settingsRef.current = merged
            setSettings(merged)
            return amethLedgerFetch('/ameth-settings', {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
              body: JSON.stringify(clean),
            }).then((next) => {
              if (next && next.settings && typeof next.settings === 'object') {
                settingsRef.current = next.settings
                setSettings(next.settings)
              }
              return ledgerSnapshot()
            })
          },
        }
        window.__amethCompanion = api
        try {
          window.dispatchEvent(new window.CustomEvent('ameth-companion:state', { detail: api.getState() }))
        } catch (err) {}
        return () => {
          if (window.__amethCompanion === api) {
            try { delete window.__amethCompanion } catch (err) { window.__amethCompanion = null }
          }
        }
      }, [settings, usage])

      // 看板关掉时角色栏整个不在了，记账不能跟着消失：这里自立一个右侧小签，
      // 点开是同一份 /ameth-usage 的统计/设置，不加载 spine、不碰素材。
      const openState = React.useState(false)
      const open = openState[0]
      const setOpen = openState[1]
      const pageState = React.useState('stats')
      const page = pageState[0]
      const setPage = pageState[1]
      const rangeState = React.useState('today')
      const range = rangeState[0]
      const setRange = rangeState[1]
      const groupState = React.useState('session')
      const group = groupState[0]
      const setGroup = groupState[1]

      const snap = usageSnapshot()
      const ledger = ledgerSnapshot()
      const amountText = (value) => '¥' + (Number(value) || 0).toFixed(2)
      const tokenText = (value) => {
        const millions = (Number(value) || 0) / 1000000
        return (isFinite(millions) ? millions.toFixed(3) : '0.000') + 'M'
      }

      const saveField = (name, input) => {
        const number = Number(input && input.value)
        if (!input || !isFinite(number) || number < 0) return
        if (name === 'sessionBudget') {
          try { window.localStorage.setItem(AMETH_SESSION_BUDGET_KEY, String(number)) } catch (err) {}
        }
        amethLedgerFetch('/ameth-settings', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ [name]: number }),
        }).then((next) => {
          if (next && next.settings && typeof next.settings === 'object') setSettings(next.settings)
        }).catch(() => {})
      }

      const field = (name, label, value, unit) => h('label', {
        key: 'ledger-field-' + name,
        ['data-ameth-ledger-standalone-' + name]: '1',
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 8, padding: '6px 8px', borderRadius: 8,
          background: 'rgba(124,75,216,.07)', fontSize: 11,
        },
      },
        h('span', { style: { opacity: 0.82 } }, label),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 3 } },
          unit ? null : h('span', { style: { fontSize: 10, opacity: 0.7 } }, '¥'),
          h('input', {
            type: 'number',
            min: 0,
            step: 1,
            inputMode: 'decimal',
            defaultValue: String(value == null ? 0 : value),
            style: {
              width: 64, borderRadius: 6, padding: '2px 4px', fontSize: 11,
              border: '1px solid rgba(124,75,216,.25)', background: 'rgba(255,255,255,.6)',
              color: 'inherit', fontFamily: 'inherit',
            },
            onBlur: (event) => saveField(name, event.currentTarget),
            onKeyDown: (event) => {
              if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
            },
          }),
          unit ? h('span', { style: { fontSize: 10, opacity: 0.7 } }, unit) : null,
        ),
      )

      const tabButton = (id, label, active, onClick, extra) => h('button', {
        key: 'ledger-tab-' + id,
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        onClick,
        style: {
          flex: '1 1 0',
          appearance: 'none',
          fontFamily: 'inherit',
          cursor: 'pointer',
          border: '1px solid ' + (active ? 'rgba(124,75,216,.34)' : 'transparent'),
          background: active ? 'rgba(124,75,216,.13)' : 'transparent',
          color: active ? '#4b2b86' : 'rgba(47,37,56,.62)',
          borderRadius: 7,
          fontSize: 11,
          lineHeight: '15px',
          fontWeight: active ? 600 : 500,
          padding: extra && extra.compact ? '3px 2px' : '4px 0',
        },
      }, label)

      let body = null
      if (!snap.ok) {
        body = h('div', { style: { fontSize: 10, opacity: 0.6, padding: '8px 4px' } }, '记账还没取到')
      } else if (page === 'settings') {
        body = h('div', {
          key: 'ledger-settings',
          style: { display: 'flex', flexDirection: 'column', gap: 7, padding: '8px 0 2px' },
        },
          field('budget', '每日总饭量提醒', ledger.budget),
          field('warn', '白饭不足提醒', ledger.warn),
          field('sessionBudget', '每日单会话饭量', ledger.sessionBudget),
          field('wbBudget', 'WorkBuddy 每日总饭量提醒', ledger.wbBudget, '积分'),
          field('wbWarn', 'WorkBuddy 白饭不足提醒', ledger.wbWarn, '积分'),
          h('div', { style: { fontSize: 10, opacity: 0.55, padding: '2px 2px 0' } }, '填 0 不提醒'),
        )
      } else {
        const packs = { today: snap.today, week: snap.week, month: snap.month }
        const current = packs[range] || {}
        const list = group === 'model'
          ? ((snap.models && snap.models[range]) || [])
          : ((snap.sessions && snap.sessions[range]) || [])
        const rows = []
        if (!list.length) {
          let emptyText
          if (group === 'model') {
            emptyText = !snap.hasModels
              ? '模型统计要重启宿主，从新对话开始累计'
              : (Number(current.amount) > 0 ? '旧记录没有模型明细，新的对话才会分组' : '这段时间还没有模型')
          } else {
            emptyText = !snap.hasSessions
              ? '会话统计要重启宿主，从新对话开始累计'
              : (Number(current.amount) > 0 ? '旧记录没有会话号，新的对话才会分组' : '这段时间还没有会话')
          }
          rows.push(h('div', { key: 'empty', style: { fontSize: 10, opacity: 0.55, padding: '4px 3px' } }, emptyText))
        }
        list.forEach((row, index) => {
          const key = group === 'model'
            ? (row.model || row.key || 'row-' + index)
            : (row.sessionId || 'row-' + index)
          const title = group === 'model' ? (row.model || key) : (row.title || key)
          const onlyTokens = !(Number(row.amount) > 0)
          rows.push(h('div', {
            key: 'ledger-row-' + key,
            style: { padding: '4px 3px', borderTop: '1px solid rgba(124,75,216,.12)' },
          },
            h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6 } },
              h('span', {
                title,
                style: {
                  flex: '1 1 auto', minWidth: 0, fontSize: 11,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                },
              }, title),
              h('span', {
                style: {
                  flex: '0 0 auto', fontVariantNumeric: 'tabular-nums',
                  fontSize: onlyTokens ? 9 : 10, opacity: onlyTokens ? 0.55 : 1,
                },
              }, onlyTokens ? '仅 token' : amountText(row.amount))),
            h('div', {
              style: {
                marginTop: 1, textAlign: 'right', fontSize: 9,
                opacity: 0.55, fontVariantNumeric: 'tabular-nums',
              },
            }, tokenText(row.tokens))))
        })
        body = [
          h('div', {
            key: 'ledger-ranges',
            role: 'tablist',
            'aria-label': '记账统计范围',
            style: { display: 'flex', gap: 6, padding: '4px 0 8px' },
          },
            ['today', 'week', 'month'].map((id) => {
              const label = id === 'week' ? '近7天' : (id === 'month' ? '近30天' : '今日')
              const item = packs[id] || {}
              const active = range === id
              return h('button', {
                key: 'ledger-range-' + id,
                type: 'button',
                role: 'tab',
                'aria-selected': active ? 'true' : 'false',
                'data-ameth-ledger-range': id,
                onClick: () => setRange(id),
                style: {
                  flex: '1 1 0', appearance: 'none', fontFamily: 'inherit', cursor: 'pointer',
                  textAlign: 'center',
                  border: '1px solid ' + (active ? 'rgba(124,75,216,.34)' : 'transparent'),
                  background: active ? 'rgba(124,75,216,.14)' : 'rgba(124,75,216,.06)',
                  color: active ? '#4b2b86' : 'rgba(47,37,56,.62)',
                  borderRadius: 8, padding: '6px 2px',
                },
              },
                h('div', { style: { fontSize: 10, lineHeight: '14px', opacity: active ? 0.9 : 0.65 } }, label),
                h('div', {
                  style: {
                    fontSize: 12, lineHeight: '17px', fontVariantNumeric: 'tabular-nums',
                    fontWeight: active ? 600 : 400,
                  },
                }, amountText(item.amount)))
            })),
          h('div', {
            key: 'ledger-groups',
            role: 'tablist',
            'aria-label': '记账分组方式',
            style: { display: 'flex', gap: 4, padding: '0 0 7px' },
          },
            tabButton('session', '按会话', group === 'session', () => setGroup('session'), { compact: true }),
            tabButton('model', '按模型', group === 'model', () => setGroup('model'), { compact: true })),
          h('div', { key: 'ledger-official', style: { fontSize: 9, lineHeight: '14px', opacity: 0.5, padding: '0 2px 6px' } }, '金额只算大肥鱼官方 API'),
        ].concat(rows)
      }

      const panelStyle = {
        position: 'fixed',
        right: 8,
        top: '12%',
        zIndex: 60,
        width: 248,
        maxHeight: '70vh',
        display: 'flex',
        flexDirection: 'column',
        padding: 8,
        borderRadius: 12,
        background: 'rgba(255,255,255,.95)',
        color: '#2f2538',
        border: '1px solid rgba(124,75,216,.22)',
        boxShadow: '0 10px 28px rgba(30,18,50,.22)',
        fontSize: 11,
        fontFamily: 'inherit',
      }

      if (!open) {
        return h('button', {
          type: 'button',
          title: '记账',
          'data-ameth-ledger-standalone': '1',
          'aria-label': '记账',
          onClick: () => setOpen(true),
          style: {
            position: 'fixed', right: 0, top: '42%', zIndex: 60,
            padding: '12px 6px',
            border: '1px solid rgba(124,75,216,.35)', borderRight: 'none',
            borderRadius: '10px 0 0 10px',
            background: 'rgba(255,255,255,.94)', color: '#4b2b86',
            fontSize: 11, letterSpacing: 2, lineHeight: 1.2,
            writingMode: 'vertical-rl',
            cursor: 'pointer', fontFamily: 'inherit',
            boxShadow: '-2px 0 8px rgba(30,18,50,.12)',
          },
        }, '记账')
      }

      return h('div', { 'data-ameth-ledger-standalone-open': '1', style: panelStyle },
        h('div', {
          key: 'head',
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 4px 6px' },
        },
          h('span', { style: { fontSize: 12, fontWeight: 600 } }, '记账'),
          h('span', {
            style: { cursor: 'pointer', opacity: 0.7, padding: '0 4px' },
            onClick: () => setOpen(false),
          }, '×')),
        h('div', {
          key: 'tabs',
          role: 'tablist',
          'aria-label': '记账页面',
          style: { display: 'flex', gap: 4, padding: '0 4px 7px', borderBottom: '1px solid rgba(124,75,216,.15)' },
        },
          tabButton('stats', '通关结算', page === 'stats', () => setPage('stats')),
          tabButton('settings', '设置', page === 'settings', () => setPage('settings'))),
        h('div', {
          key: 'body',
          'data-ameth-scroll': '1',
          style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '0 4px 4px' },
        }, body))
    }

    // 看板关闭时连插件工厂都不调用：spine 运行时、字体 CSS、keyframes、
    // 素材请求和看板内部服务都推迟到第一次打开看板。
    function makeBoardGate(ctx) {
      let plugin = null
      let mounted = false
      function getPlugin() {
        if (!plugin) plugin = createBoardPlugin(React)
        return plugin
      }
      return function BoardGate() {
        const enabledState = React.useState(boardEnabledNow)
        const enabled = enabledState[0]
        const setEnabled = enabledState[1]
        const readyState = React.useState(false)
        const ready = readyState[0]
        const setReady = readyState[1]

        React.useEffect(() => {
          if (typeof window === 'undefined') return undefined
          function onToggle(event) {
            if (!event || !event.detail || typeof event.detail.enabled !== 'boolean') return
            setEnabled(event.detail.enabled)
          }
          window.addEventListener('pcr-board:enabled', onToggle)
          return function () {
            window.removeEventListener('pcr-board:enabled', onToggle)
          }
        }, [])

        React.useEffect(() => {
          let stopped = false
          restoreBoardEnabled().then((next) => {
            if (stopped || typeof next !== 'boolean') return
            setEnabled(next)
          })
          return () => { stopped = true }
        }, [])

        React.useEffect(() => {
          if (!enabled) {
            setReady(false)
            return
          }
          try {
            const next = getPlugin()
            if (!mounted) {
              next.mount(ctx)
              mounted = true
            }
            setReady(true)
          } catch (error) {
            console.warn('[pcr-character] board overlay failed', error)
          }
        }, [enabled])

        if (!enabled) return h(LedgerBridge)
        if (!ready) return null
        return h(getPlugin().Root)
      }
    }

    // ── PCR☆：当前会话的角色与用量 ─────────────────────────────
    const PCR_SESSION_USAGE_KEY = 'pcr-character-session-usage-v1'

    function localDateKey(date) {
      const value = date instanceof Date ? date : new Date()
      const month = String(value.getMonth() + 1).padStart(2, '0')
      const day = String(value.getDate()).padStart(2, '0')
      return value.getFullYear() + '-' + month + '-' + day
    }

    function readSessionUsage() {
      try {
        const raw = window.localStorage.getItem(PCR_SESSION_USAGE_KEY)
        if (!raw) return {}
        const data = JSON.parse(raw)
        return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
      } catch (err) {
        return {}
      }
    }

    function writeSessionUsage(store) {
      try {
        window.localStorage.setItem(PCR_SESSION_USAGE_KEY, JSON.stringify(store))
      } catch (err) {
        // localStorage 被禁用时，本次页面仍可显示服务端刚取到的数据。
      }
    }

    function usageNumber(value) {
      const number = Number(value)
      return isFinite(number) ? number : 0
    }

    function rememberSessionUsage(sessionId, data) {
      const store = readSessionUsage()
      const previous = store[sessionId] && typeof store[sessionId] === 'object' ? store[sessionId] : {}
      const next = Object.assign({}, previous)
      const todayKey = data && data.today && typeof data.today.date === 'string'
        ? data.today.date
        : localDateKey(new Date())
      const todayRows = data && data.sessions && Array.isArray(data.sessions.today) ? data.sessions.today : []
      let todayFound = false
      for (const row of todayRows) {
        if (!row || row.sessionId !== sessionId) continue
        next[todayKey] = { amount: usageNumber(row.amount), tokens: usageNumber(row.tokens) }
        todayFound = true
        break
      }
      const days = data && Array.isArray(data.days) ? data.days : []
      for (const day of days) {
        if (!day || typeof day.date !== 'string') continue
        if (day.date === todayKey && todayFound) continue
        const events = Array.isArray(day.events) ? day.events : []
        let amount = 0
        let tokens = 0
        let found = false
        for (const event of events) {
          if (!event || event.sessionId !== sessionId) continue
          amount += usageNumber(event.amount)
          tokens += usageNumber(event.tokens)
          found = true
        }
        if (found) next[day.date] = { amount: amount, tokens: tokens }
      }
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - 60)
      const cutoffKey = localDateKey(cutoff)
      for (const key of Object.keys(next)) {
        if (key.charAt(0) === '_') continue
        if (key < cutoffKey) delete next[key]
      }
      // 本会话累计用量：按每天快照的增量往上加，不随 30 天窗口或 60 天裁剪回退。
      const seen = next.__seen && typeof next.__seen === 'object' ? next.__seen : {}
      let totalAmount = usageNumber(next.__totalAmount)
      let totalTokens = usageNumber(next.__totalTokens)
      for (const key of Object.keys(next)) {
        if (key.charAt(0) === '_') continue
        const value = next[key]
        if (!value || typeof value !== 'object') continue
        const prev = seen[key] && typeof seen[key] === 'object' ? seen[key] : {}
        const amount = usageNumber(value.amount)
        const tokens = usageNumber(value.tokens)
        const prevAmount = usageNumber(prev.amount)
        const prevTokens = usageNumber(prev.tokens)
        if (amount > prevAmount) totalAmount += amount - prevAmount
        if (tokens > prevTokens) totalTokens += tokens - prevTokens
        seen[key] = { amount: amount, tokens: tokens }
      }
      for (const key of Object.keys(seen)) {
        if (key < cutoffKey) delete seen[key]
      }
      next.__seen = seen
      next.__totalAmount = totalAmount
      next.__totalTokens = totalTokens
      store[sessionId] = next
      writeSessionUsage(store)
      return next
    }

    function sessionUsageRows(entry) {
      const rows = []
      const current = new Date()
      const record = entry && typeof entry === 'object' ? entry : {}
      for (let i = 0; i < 30; i++) {
        const day = new Date(current.getFullYear(), current.getMonth(), current.getDate() - i)
        const key = localDateKey(day)
        const value = record[key]
        rows.push({
          date: key,
          amount: value ? usageNumber(value.amount) : null,
          tokens: value ? usageNumber(value.tokens) : null,
        })
      }
      let lastRecorded = -1
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].amount != null || rows[i].tokens != null) lastRecorded = i
      }
      return lastRecorded < 0 ? [] : rows.slice(0, lastRecorded + 1)
    }

    function formatUsageMoney(value) {
      if (value == null) return '—'
      let text = Number(value).toFixed(2).replace(/0+$/, '')
      if (text.charAt(text.length - 1) === '.') text = text.slice(0, -1)
      return '¥' + (text || '0')
    }

    function formatUsageTokens(value) {
      if (value == null) return '—'
      const millions = Number(value) / 1000000
      return (isFinite(millions) ? millions.toFixed(3) : '0.000') + 'M'
    }

    function SessionPanel(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const [globalAsYuuki, setGlobalAsYuuki] = React.useState(false)
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [usage, setUsage] = React.useState(function () {
        return sessionId ? (readSessionUsage()[sessionId] || {}) : {}
      })
      const [usageNote, setUsageNote] = React.useState('')

      const load = React.useCallback(function () {
        if (!sessionId) return Promise.resolve()
        return callJson(API + '/status?session=' + encodeURIComponent(sessionId))
          .then(function (data) {
            setStatus(data)
            setGlobalAsYuuki(!!(data && data.asYuuki))
            setError('')
          })
          .catch(function (err) {
            setError(String((err && err.message) || err))
          })
      }, [sessionId])

      React.useEffect(function () {
        void load()
      }, [load])

      React.useEffect(function () {
        setUsage(sessionId ? (readSessionUsage()[sessionId] || {}) : {})
      }, [sessionId])

      React.useEffect(function () {
        let alive = true
        const refresh = function () {
          return amethLedgerFetch('/ameth-usage')
            .then(function (data) {
              if (!alive) return
              if (data && data.ok === false) throw new Error('usage unavailable')
              const next = sessionId ? rememberSessionUsage(sessionId, data) : {}
              if (!alive) return
              setUsage(next)
              setUsageNote('')
            })
            .catch(function () {
              if (!alive) return
              setUsageNote(T('用量服务暂不可用，先显示本机已记录的部分。', 'Usage service is unavailable; showing locally recorded days.'))
            })
        }
        void refresh()
        const timer = setInterval(refresh, 60000)
        return function () {
          alive = false
          clearInterval(timer)
        }
      }, [sessionId])

      const saveSession = React.useCallback(function (characterId, asYuuki) {
        if (!sessionId || busy) return Promise.resolve()
        setBusy(true)
        const body = { sessionId: sessionId }
        if (characterId !== undefined) body.characterId = characterId
        if (asYuuki !== undefined) body.asYuuki = asYuuki
        return callJson(API + '/session-save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }).then(function (data) {
          setStatus(data)
          setError('')
        }).catch(function (err) {
          setError(String((err && err.message) || err))
        }).then(function () {
          setBusy(false)
        })
      }, [sessionId, busy])

      const pageStyle = Object.assign({}, S.wrap, {
        maxWidth: 820,
        margin: '0 auto',
        padding: '18px 20px 36px',
        width: '100%',
        boxSizing: 'border-box',
      })
      const searchStyle = Object.assign({}, S.search, {
        flex: '0 0 auto',
        width: '100%',
        maxWidth: '100%',
      })

      if (!sessionId) {
        return h('div', { style: pageStyle, 'data-ameth-pcr-page': '1' },
          h('div', { style: S.card },
            h('div', { style: S.title }, 'PCR☆'),
            h('div', { style: S.themeNote }, T('当前页面没有会话 ID，无法读取本会话的角色。', 'No session id is available for this view.'))))
      }

      const characters = status && Array.isArray(status.characters) ? status.characters : []
      const normalizedQuery = query.trim().toLowerCase()
      const matches = normalizedQuery
        ? characters.filter(function (item) {
            return [item.id, item.name, item.nameEn, item.nameJp].some(function (value) {
              return String(value || '').toLowerCase().indexOf(normalizedQuery) >= 0
            })
          })
        : characters
      const globalId = status && status.character ? status.character : 'ameth'
      const overrideId = status && status.sessionOverride ? status.sessionOverride : null
      const activeId = overrideId || globalId
      const nameOf = function (id) {
        const item = characters.find(function (entry) { return entry.id === id })
        return item ? (item.name || item.id) : id
      }
      const toggleSession = function () {
        if (!status || busy) return
        void saveSession(overrideId ? null : (status.sessionCharacter || globalId))
      }
      const chooseCharacter = function (id) {
        if (busy || !overrideId) return
        void saveSession(id)
      }
      const sessionYuukiOverride = status && typeof status.sessionAsYuuki === 'boolean' ? status.sessionAsYuuki : null
      const sessionYuuki = status ? !!status.sessionAsYuukiValue : !!globalAsYuuki
      const toggleSessionYuuki = function () {
        if (!status || busy) return
        void saveSession(undefined, sessionYuukiOverride === null ? !sessionYuuki : null)
      }

      const header = h('div', { style: S.head },
        h('h2', { style: S.title }, 'PCR☆'),
        h('div', { style: S.themeNote }, T(
          '当前会话的单独角色与主人公份设定，以及该会话的近30天Token消耗',
          'Separate character and protagonist settings for this chat, plus its last-30-day Token usage.')))

      const characterCard = h('div', { style: S.card, 'data-ameth-session-character': '1' },
        h('div', { style: S.row },
          h('div', { style: S.label }, T('当前会话角色', 'Chat character')),
          h('span', { style: S.stat }, busy ? T('保存中…', 'Saving…') : '')),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, cursor: busy ? 'default' : 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: !!overrideId,
            disabled: !status || busy,
            onChange: toggleSession,
            'data-ameth-session-enable': '1',
          }),
          h('span', { style: S.label }, T('这个会话使用独立角色', 'Use a separate character in this chat')),
          h('span', { style: S.badge(!!overrideId) }, overrideId ? nameOf(overrideId) : T('跟随全局', 'Global'))),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, cursor: busy ? 'default' : 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: sessionYuuki,
            disabled: !status || busy,
            onChange: toggleSessionYuuki,
            'data-ameth-session-yuuki': '1',
          }),
          h('span', { style: S.label }, T('这个会话把对话对象当作主人公佑树', 'Treat the user as Yuuki in this chat')),
          h('span', { style: S.badge(sessionYuukiOverride !== null) }, sessionYuukiOverride === null
            ? T('跟随全局', 'Global')
            : (sessionYuuki ? T('本会话开启', 'Chat on') : T('本会话关闭', 'Chat off')))),
        !sessionYuuki && globalAsYuuki
          ? h('div', { style: S.themeNote, 'data-ameth-session-yuuki-hint': '1' },
              T('本会话已关闭，下面的聊天不会把对话对象当成佑树。', 'Off for this chat; conversations here will not treat the user as Yuuki.'))
          : null,
        h('input', {
          style: searchStyle,
          value: query,
          onChange: function (event) { setQuery(event.target.value) },
          placeholder: T('搜索角色名 / 英文名 / ID', 'Search by name or id'),
          'data-ameth-session-search': '1',
        }),
        h('div', { style: S.stat },
          T('匹配 ', 'Matches ') + matches.length + ' / ' + characters.length),
        h('div', {
          style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 320, overflowY: 'auto', paddingRight: 4 },
          'data-ameth-session-list': '1',
        }, matches.length
          ? matches.map(function (item) {
              const isActive = item.id === activeId
              const rowStyle = Object.assign({}, S.suggestItem(isActive), {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                border: '1px solid ' + (isActive ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-border-l1)'),
                borderRadius: 8,
                padding: '7px 9px',
                whiteSpace: 'normal',
                lineHeight: 1.35,
                opacity: busy || !overrideId ? 0.55 : 1,
              })
              return h('button', {
                key: item.id,
                type: 'button',
                style: rowStyle,
                disabled: busy || !overrideId,
                onClick: function () { chooseCharacter(item.id) },
                'data-ameth-session-pick': item.id,
              },
                h('span', { style: { fontWeight: 600, flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.name || item.id),
                h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, [item.nameJp, item.nameEn].filter(Boolean).join(' / ')),
                h('span', { style: { marginLeft: 'auto', flex: '0 0 auto' } }, isActive
                  ? h('span', { style: S.badge(true) }, overrideId ? T('本会话', 'This chat') : T('全局', 'Global'))
                  : (item.id === globalId ? h('span', { style: S.badge(false) }, T('全局', 'Global')) : null)))
            })
          : h('div', { style: S.themeNote }, T('没有匹配的角色。', 'No matching characters.'))))

      const usageRows = sessionUsageRows(usage)
      const usageTotalAmount = usageNumber(usage && usage.__totalAmount)
      const usageTotalTokens = usageNumber(usage && usage.__totalTokens)
      const usageCard = h('div', { style: S.card, 'data-ameth-session-usage': '1' },
        h('div', { style: S.row },
          h('div', { style: S.label }, T('近 30 天每日用量', 'Last 30 days')),
          h('span', { style: S.stat }, T('当前会话', 'This chat'))),
        h('div', { style: Object.assign({}, S.themeNote, { marginBottom: 8 }), 'data-ameth-session-usage-total': '1' },
          T('本会话总使用量', 'Total usage for this chat') + '：' + formatUsageMoney(usageTotalAmount) + ' · ' + formatUsageTokens(usageTotalTokens)),
        h('div', {
          style: {
            display: 'grid',
            gridTemplateColumns: 'minmax(92px, 1.1fr) minmax(72px, .8fr) minmax(96px, 1fr)',
            gap: '4px 12px',
            maxHeight: 360,
            overflowY: 'auto',
            fontVariantNumeric: 'tabular-nums',
          },
          'data-ameth-session-usage-table': '1',
        },
          h('div', { style: S.themeNote }, T('日期', 'Date')),
          h('div', { style: Object.assign({}, S.themeNote, { textAlign: 'right' }) }, T('金额', 'Amount')),
          h('div', { style: Object.assign({}, S.themeNote, { textAlign: 'right' }) }, T('Token', 'Tokens')),
          usageRows.length
            ? usageRows.map(function (row) {
                const empty = row.amount == null && row.tokens == null
                return h(React.Fragment, { key: row.date },
                  h('div', { style: { color: empty ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-primary)' } }, row.date),
                  h('div', { style: { textAlign: 'right', color: empty ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-primary)' } }, formatUsageMoney(row.amount)),
                  h('div', { style: { textAlign: 'right', color: empty ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-primary)' } }, formatUsageTokens(row.tokens)))
              })
            : h('div', { style: Object.assign({}, S.themeNote, { gridColumn: '1 / -1' }) }, T('还没有记录。', 'No usage yet.'))),
        usageNote ? h('div', { style: S.themeNote }, usageNote) : null)

      if (error) {
        return h('div', { style: pageStyle, 'data-ameth-pcr-page': '1' },
          header,
          h('div', { style: Object.assign({}, S.card, { borderColor: 'var(--dsw-alias-state-error-primary, #d33)' }) },
            h('div', { style: S.themeNote }, error)))
      }

      if (!status) {
        return h('div', { style: pageStyle, 'data-ameth-pcr-page': '1' },
          header,
          h('div', { style: S.card }, h('div', { style: S.themeNote }, T('读取中…', 'Loading…'))))
      }

      return h('div', { style: pageStyle, 'data-ameth-pcr-page': '1' }, header, characterCard, usageCard)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        archiveHostCtx = ctx
        // 页面/插件启动时就把看板总开关同步到服务端，避免换 origin 后
        // 只剩 localStorage，服务端永远没有存档。
        void restoreBoardEnabled()
        // 角色随机要先落盘，再同步主题，避免主题按上一个角色上色。
        void ensureRandomOnLoad().then(function () {
          return Theme.syncFromServer()
        })
        try {
          installQuickActions(ctx, require)
        } catch (error) {
          console.warn('[pcr-character] quick actions overlay failed', error)
        }
        try {
          const BoardGate = makeBoardGate(ctx)
          ctx.slots.inject(BOARD_SLOT, () =>
            ctx.slots.register(
              { name: BOARD_SLOT, id: BOARD_PLUGIN_ID, order: BOARD_ORDER },
              BoardGate,
            ),
          )
        } catch (error) {
          console.warn('[pcr-character] board overlay failed', error)
        }
        try {
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: 'pcr-character',
                order: 96,
                label: T('Hello~PCR~', 'Hello~PCR~'),
              },
              Panel,
            ),
          )
        } catch (error) {
          console.warn('[pcr-character] settings section failed', error)
        }
        try {
          ctx.slots.inject('conversation.view', () =>
            ctx.slots.register(
              {
                name: 'conversation.view',
                id: 'pcr-character-pcr',
                order: 40,
                label: () => 'PCR☆',
              },
              SessionPanel,
            ),
          )
        } catch (error) {
          console.warn('[pcr-character] session view failed', error)
        }
      },
    }
  },
})