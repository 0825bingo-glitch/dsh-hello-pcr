/**
 * 最终交付的收纳 — Host 半（PCR-Character 的「其它小功能」）。
 *
 * 监听 `tools/result`：只要某个会话调用 `present` 工具成功交付文件，
 * 就把这些文件（不含中间产物）复制一份到用户指定的收纳目录，
 * 默认按 `YYYY-MM-DD` 分子文件夹。
 *
 * 用户可以从「设置 → Hello~PCR~ → 其它小功能 → 最终交付的收纳」面板改目录 / 开关，面板通过
 * 下面的 `/deliverables-archive/*` HTTP 路由读写本文件里的状态。
 */

import { promises as fsp } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'

export const name = 'pcr-sort'

const ROUTE_PREFIX = '/deliverables-archive'

const DSH_HOME_DIR = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')

/** 状态目录：放在插件自己的 <DSH_HOME>/pcr-character/archive 下 */
const STATE_DIR_NAME = path.join('pcr-character', 'archive')

/** 改名前的旧状态目录，首次启动时自动迁移过来，避免丢已保存的目录与记录 */
const LEGACY_STATE_DIR_NAMES = ['dsh-Sort', 'deliverables-archive']

const STATE_DIR = path.join(DSH_HOME_DIR, STATE_DIR_NAME)
const CONFIG_FILE = path.join(STATE_DIR, 'config.json')
const INDEX_FILE = path.join(STATE_DIR, 'index.json')
const LOG_FILE = path.join(STATE_DIR, 'archive.log')

const DEFAULT_TARGET = path.join(os.homedir(), 'Documents', 'DSH产出')

const DEFAULTS = {
  /** 配置结构版本；从 2 起自动收纳默认关闭 */
  defaultsVersion: 2,
  /** 总开关 */
  enabled: false,
  /** 收纳根目录；默认按日期分子文件夹 */
  targetDir: DEFAULT_TARGET,
  /** 是否按 YYYY-MM-DD 分文件夹 */
  byDate: true,
  /** 每次收纳前是否先问用户这次用哪个文件夹名（收纳进 <targetDir>/<名字>/） */
  askFolderName: false,
}

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

function pickConfig(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  const version = Number(raw.defaultsVersion)
  if (Number.isFinite(version)) out.defaultsVersion = version
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  if (typeof raw.byDate === 'boolean') out.byDate = raw.byDate
  if (typeof raw.askFolderName === 'boolean') out.askFolderName = raw.askFolderName
  if (typeof raw.targetDir === 'string' && raw.targetDir.trim()) out.targetDir = raw.targetDir.trim()
  return out
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

async function writeJsonAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await fsp.rename(tmp, file)
}

// 旧状态目录（<DSH_HOME>/dsh-Sort、<DSH_HOME>/deliverables-archive）→ 新目录
// （<DSH_HOME>/pcr-character/archive）。只在新目录还不存在时做一次：优先整体改名，
// 跨卷/被占用时退化为复制三个文件。
function migrateLegacyState() {
  try {
    if (fs.existsSync(STATE_DIR)) return
    const legacy = LEGACY_STATE_DIR_NAMES.map((name) => path.join(DSH_HOME_DIR, name)).find((dir) => fs.existsSync(dir))
    if (!legacy) return
    try {
      fs.mkdirSync(path.dirname(STATE_DIR), { recursive: true })
      fs.renameSync(legacy, STATE_DIR)
      info(`状态目录已迁移：${path.basename(legacy)} → ${STATE_DIR}`)
      return
    } catch {
      // 整体改名失败（跨卷、被占用）时退化为逐个文件复制
    }
    fs.mkdirSync(STATE_DIR, { recursive: true })
    for (const file of ['config.json', 'index.json', 'archive.log']) {
      const from = path.join(legacy, file)
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(STATE_DIR, file))
    }
    info(`已从旧目录复制状态文件到 ${STATE_DIR}`)
  } catch (err) {
    warn('迁移旧状态目录失败：', err && err.message ? err.message : String(err))
  }
}

function dayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function stampNow(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${dayStamp(d)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Windows 文件名净化 */
function safeBaseName(name) {
  let s = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) s = 'unnamed'
  if (s === '.' || s === '..') s = 'unnamed'
  return s.slice(0, 180)
}

/** dest 是否落在 root 内部（含相等） */
function isInside(dest, root) {
  if (!root) return false
  const rel = path.relative(path.resolve(root), path.resolve(dest))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** 展开 ~ 与相对路径 */
function absolutize(p, cwd) {
  let s = String(p == null ? '' : p).trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1)
  }
  if (!s) return null
  if (s === '~') return os.homedir()
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2))
  if (path.isAbsolute(s)) return path.normalize(s)
  return path.resolve(cwd || process.cwd(), s)
}

/** 从 present 的参数里取出文件路径列表 */
function extractPresentedFiles(rawArgs) {
  let args = rawArgs
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args)
    } catch {
      return []
    }
  }
  if (!args || typeof args !== 'object') return []
  const list = Array.isArray(args.files) ? args.files : Array.isArray(args.paths) ? args.paths : []
  const out = []
  for (const item of list) {
    if (typeof item === 'string') {
      out.push({ path: item, description: '' })
    } else if (item && typeof item === 'object' && typeof item.path === 'string') {
      out.push({ path: item.path, description: typeof item.description === 'string' ? item.description : '' })
    }
  }
  return out
}

function info(...parts) {
  console.log('[dsh-Sort]', ...parts)
}

function warn(...parts) {
  console.warn('[dsh-Sort]', ...parts)
}

/* --- 「每次询问文件夹名」：模型用 archive_folder 工具把用户给的名字记在这里 --- */

const pendingFolders = new Map()

function agentKeyOf(agent) {
  const id = agent && agent.id
  return id ? String(id) : '__all__'
}

/** 没问名字（或用户没答）时的兜底文件夹名 */
function fallbackGroupName(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `未命名-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/* ------------------------------------------------------------------ */
/* 路径解析                                                            */
/* ------------------------------------------------------------------ */

async function resolveCwd(ctx, agent) {
  try {
    const wd = ctx.get?.('workingDirectory')
    if (wd && typeof wd.ensure === 'function' && agent) {
      const dir = await wd.ensure(agent)
      if (typeof dir === 'string' && dir) return dir
    }
    if (wd && typeof wd.defaultDirectory === 'string' && wd.defaultDirectory) {
      return wd.defaultDirectory
    }
  } catch {
    /* 服务缺失或会话已结束：退回进程目录 */
  }
  return process.cwd()
}

/** 相对路径会依次在工作目录、默认目录、已注册工作区里找，取第一个真实存在的 */
function locateSource(p, cwd, ctx) {
  const abs = absolutize(p, cwd)
  if (!abs) return null
  if (path.isAbsolute(String(p).trim()) || p.startsWith('~')) return abs
  if (fs.existsSync(abs)) return abs
  const candidates = []
  try {
    const wd = ctx.get?.('workingDirectory')
    if (wd && typeof wd.defaultDirectory === 'string') candidates.push(wd.defaultDirectory)
  } catch {
    /* ignore */
  }
  try {
    const reg = ctx.get?.('workspaceRegistry')
    const entries = reg && typeof reg.list === 'function' ? reg.list() : []
    for (const entry of entries) {
      if (entry && typeof entry.path === 'string') candidates.push(entry.path)
    }
  } catch {
    /* ignore */
  }
  for (const dir of candidates) {
    if (!dir) continue
    const alt = absolutize(p, dir)
    if (alt && fs.existsSync(alt)) return alt
  }
  return abs
}

/* ------------------------------------------------------------------ */
/* 收纳核心                                                            */
/* ------------------------------------------------------------------ */

async function uniqueTarget(dir, base) {
  const ext = path.extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  let candidate = path.join(dir, base)
  for (let i = 2; i < 100 && fs.existsSync(candidate); i += 1) {
    candidate = path.join(dir, `${stem} (${i})${ext}`)
  }
  return candidate
}

async function archiveOne(ctx, saveIndex, state, item, cwd, destDir) {
  const cfg = state.config
  const src = locateSource(item.path, cwd, ctx)
  if (!src) return { skipped: 'empty-path' }
  if (isInside(src, cfg.targetDir)) return { skipped: 'inside-target' }

  let st
  try {
    st = await fsp.stat(src)
  } catch {
    warn('源文件不存在：', src)
    return { skipped: 'missing' }
  }
  if (!st.isFile()) return { skipped: 'not-a-file' }

  const key = src.toLowerCase()
  const prev = state.index.entries[key]
  if (prev && prev.size === st.size && Math.abs(prev.mtimeMs - st.mtimeMs) < 1) {
    return { skipped: 'unchanged' }
  }

  const dir = destDir || (cfg.byDate ? path.join(cfg.targetDir, dayStamp()) : cfg.targetDir)
  await fsp.mkdir(dir, { recursive: true })
  const dest = await uniqueTarget(dir, safeBaseName(path.basename(src)))
  await fsp.copyFile(src, dest)

  const at = Date.now()
  const record = {
    name: path.basename(dest),
    source: src,
    target: dest,
    size: st.size,
    at,
    description: item.description || '',
  }
  state.index.entries[key] = { size: st.size, mtimeMs: st.mtimeMs, target: dest, at }
  state.index.total = (state.index.total || 0) + 1
  state.index.lastAt = at
  state.index.recent = [record, ...(state.index.recent || [])].slice(0, 40)
  await saveIndex()
  try {
    await fsp.appendFile(LOG_FILE, `${new Date(at).toISOString()}\t${src}\t->\t${dest}\n`, 'utf8')
  } catch {
    /* 日志失败不影响收纳 */
  }
  info('已收纳', src, '->', dest)
  return { archived: dest }
}

async function archivePresented(ctx, exec, state, ready) {
  await ready
  const cfg = state.config
  if (!cfg.enabled) return
  const files = extractPresentedFiles(exec.arguments)
  if (!files.length) return
  const cwd = await resolveCwd(ctx, exec.agent)
  const saveIndex = () => writeJsonAtomic(INDEX_FILE, state.index)

  // 开启「每次询问文件夹名」时，本次交付统一进 <targetDir>/<名字>/
  let destDir = null
  let agentKey = null
  if (cfg.askFolderName) {
    agentKey = agentKeyOf(exec.agent)
    const asked = pendingFolders.get(agentKey) || fallbackGroupName()
    destDir = path.join(cfg.targetDir, safeBaseName(asked))
  }

  let archived = 0
  for (const item of files) {
    try {
      const r = await archiveOne(ctx, saveIndex, state, item, cwd, destDir)
      if (r && r.archived) archived += 1
    } catch (err) {
      warn('收纳失败：', item && item.path, err && (err.message || err))
    }
  }
  if (agentKey) pendingFolders.delete(agentKey)
  if (archived) info(`本次收纳 ${archived} 个文件 →`, destDir || cfg.targetDir)
}

/* ------------------------------------------------------------------ */
/* HTTP 路由（给设置面板用）                                            */
/* ------------------------------------------------------------------ */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 262144) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('请求体不是合法 JSON')
  }
}

function statusPayload(state) {
  const cfg = state.config
  return {
    enabled: cfg.enabled,
    byDate: cfg.byDate,
    askFolderName: Boolean(cfg.askFolderName),
    targetDir: cfg.targetDir,
    total: state.index.total || 0,
    lastAt: state.index.lastAt || null,
    recent: (state.index.recent || []).slice(0, 12),
    stateDir: STATE_DIR,
    defaults: { targetDir: DEFAULT_TARGET },
  }
}

function openFolder(dir) {
  const target = path.resolve(dir)
  fs.mkdirSync(target, { recursive: true })
  if (process.platform === 'win32') {
    spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [target], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref()
  }
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

export function apply(ctx, config) {
  const state = {
    config: { ...DEFAULTS, ...pickConfig(config) },
    index: { entries: {}, total: 0, lastAt: null, recent: [] },
  }

  // 先把旧版状态目录搬过来，再读配置（只在第一次改名后生效）
  migrateLegacyState()

  // 用户从面板改过的配置优先级最高（JSON 覆盖 patch 里的默认值）
  const ready = (async () => {
    const fileCfg = await readJson(CONFIG_FILE, null)
    if (fileCfg && typeof fileCfg === 'object') {
      const needsDefaultMigration = !Number.isFinite(Number(fileCfg.defaultsVersion))
      state.config = { ...state.config, ...pickConfig(fileCfg) }
      if (needsDefaultMigration) {
        // 旧版默认开启；升级后按新默认关闭一次，之后尊重用户自己的选择。
        state.config.defaultsVersion = 2
        if (fileCfg.enabled === true) state.config.enabled = false
        await writeJsonAtomic(CONFIG_FILE, pickConfig(state.config))
      }
    }
    const idx = await readJson(INDEX_FILE, null)
    if (idx && typeof idx === 'object') {
      state.index = {
        entries: idx.entries && typeof idx.entries === 'object' ? idx.entries : {},
        total: Number(idx.total) || 0,
        lastAt: Number(idx.lastAt) || null,
        recent: Array.isArray(idx.recent) ? idx.recent : [],
      }
    }
    info('收纳目录：', state.config.targetDir, state.config.enabled ? '(启用)' : '(已停用)')
  })()

  // ---- 1. 自动收纳：任何会话成功交付时 ----
  if (typeof ctx.on === 'function') {
    ctx.on('tools/result', (exec, result) => {
      try {
        if (!exec || exec.name !== 'present') return
        if (!result || result.isError) return
        void archivePresented(ctx, exec, state, ready).catch((err) => {
          warn('收纳流程异常：', err && (err.message || err))
        })
      } catch (err) {
        warn('tools/result 监听异常：', err && (err.message || err))
      }
    })
  }

  // ---- 2. 工具：把「这次收纳用哪个文件夹」记进插件 ----
  const tools = ctx.get?.('tools')
  if (tools && typeof tools.register === 'function') {
    try {
      ctx.effect(() =>
        tools.register(
          {
            name: 'archive_folder',
            description:
              '为接下来的最终交付指定一个收纳子文件夹名。仅在开启「每次收纳前询问文件夹名」时使用：' +
              '先问用户这次交付想放进哪个文件夹，再用本工具记下名字，随后调用 present，' +
              '收纳文件就会放进 <收纳目录>/<这个名字>/ 里。',
            parameters: {
              type: 'object',
              properties: {
                name: {
                  type: 'string',
                  description: '本次收纳用的文件夹名，例如「季度报表」；不要带路径分隔符。',
                },
              },
              required: ['name'],
              additionalProperties: false,
            },
            output: {
              schema: {
                type: 'object',
                properties: {
                  ok: { type: 'boolean' },
                  folder: { type: 'string' },
                  path: { type: 'string' },
                  message: { type: 'string' },
                },
                required: ['ok', 'folder', 'path', 'message'],
              },
              render(args, value) {
                const text =
                  value && typeof value.message === 'string' ? value.message : '已记下收纳文件夹名'
                return [{ type: 'text', text }]
              },
            },
            async execute(args, exec) {
              await ready
              const raw = String((args && args.name) || '').trim()
              const folder = safeBaseName(raw || fallbackGroupName())
              pendingFolders.set(agentKeyOf(exec && exec.agent), folder)
              const dir = path.join(state.config.targetDir, folder)
              return {
                ok: true,
                folder,
                path: dir,
                message: `已记下文件夹名「${folder}」，本次 present 的文件会收纳到：${dir}`,
              }
            },
          },
          { when: () => Boolean(state.config.askFolderName) },
        ),
      )
    } catch (err) {
      warn('注册 archive_folder 工具失败：', err && (err.message || err))
    }
  }

  // ---- 3. 提示词：开启后要求先问名字、再交付 ----
  const systemPrompt = ctx.get?.('systemPrompt')
  if (systemPrompt && typeof systemPrompt.section === 'function') {
    try {
      ctx.effect(() =>
        systemPrompt.section({
          name: 'dsh-sort',
          order: 640,
          text: () =>
            state.config.askFolderName
              ? [
                  '【最终交付的收纳】当前已开启「每次收纳前询问文件夹名」。',
                  '每当你准备用 present 交付最终文件时，必须先做三步：',
                  '1. 用 ask_user_question 问用户这次交付要放进哪个文件夹，给出 1–3 个贴合内容的简短建议名（用户也可以自己填）；',
                  '2. 用 archive_folder 工具记下这个名字；',
                  '3. 再调用 present。文件会自动收纳到「收纳目录/该名字/」。',
                  '若用户明确表示随便/不用问，就直接自己起一个简洁的名字，不必再问。',
                ].join('\n')
              : '',
        }),
      )
    } catch (err) {
      warn('注册提示词失败：', err && (err.message || err))
    }
  }

  // ---- 4. 设置面板用的路由 ----
  // webServer 是应用启动期的服务，可能比本插件注册得更晚。若在 apply() 里只取一次，
  // 重启后整段路由会静默丢失（设置面板与「选择文件夹」全部 404）。改为「服务一出现就注册」。
  const mountRoutes = () => {
    const webServer = ctx.get?.('webServer')
    if (!webServer || typeof webServer.register !== 'function') return false
    try {
      ctx.effect(() => {
        const disposers = []

        disposers.push(
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/status`,
            handler: async (req, res) => {
              try {
                await ready
                sendJson(res, 200, statusPayload(state))
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/save`,
            handler: async (req, res) => {
              try {
                await ready
                const body = await readBody(req)
                const next = { ...state.config }
                if (typeof body.enabled === 'boolean') next.enabled = body.enabled
                if (typeof body.byDate === 'boolean') next.byDate = body.byDate
                if (typeof body.askFolderName === 'boolean') next.askFolderName = body.askFolderName
                if (typeof body.targetDir === 'string') {
                  const dir = absolutize(body.targetDir, os.homedir())
                  if (!dir) {
                    sendJson(res, 400, { error: '目录不能为空' })
                    return
                  }
                  try {
                    await fsp.mkdir(dir, { recursive: true })
                    await fsp.access(dir, fs.constants.W_OK)
                  } catch (err) {
                    sendJson(res, 400, { error: `目录不可写：${dir}（${(err && err.code) || err}）` })
                    return
                  }
                  next.targetDir = dir
                }
                state.config = next
                await writeJsonAtomic(CONFIG_FILE, pickConfig(state.config))
                info('配置已更新：', JSON.stringify(pickConfig(state.config)))
                sendJson(res, 200, { ok: true, ...statusPayload(state) })
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        // 清空收纳记录（不动已收纳的文件）。清空后，同一个文件再次交付会重新收纳。
        disposers.push(
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/reset`,
            handler: async (req, res) => {
              try {
                await ready
                state.index = { entries: {}, total: 0, lastAt: null, recent: [] }
                await writeJsonAtomic(INDEX_FILE, state.index)
                try {
                  await fsp.writeFile(LOG_FILE, '', 'utf8')
                } catch {
                  /* 日志清空失败不影响记录清空 */
                }
                info('收纳记录已清空（文件保留）')
                sendJson(res, 200, { ok: true, ...statusPayload(state) })
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/open`,
            handler: async (req, res) => {
              try {
                await ready
                openFolder(state.config.targetDir)
                sendJson(res, 200, { ok: true, targetDir: state.config.targetDir })
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        // 打开系统自带文件夹选择框（客户端拿不到 uiWorkspace 时的兜底通道）
        disposers.push(
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/pick`,
            handler: async (req, res) => {
              const picker = ctx.get?.('directoryPickerController')
              if (!picker || typeof picker.pick !== 'function') {
                sendJson(res, 200, { ok: false, error: '当前版本没有提供系统文件夹选择器' })
                return
              }
              const controller = new AbortController()
              try {
                res.once?.('close', () => {
                  try {
                    controller.abort()
                  } catch {
                    /* ignore */
                  }
                })
              } catch {
                /* ignore */
              }
              try {
                const picked = await picker.pick(controller.signal)
                sendJson(res, 200, { ok: true, path: typeof picked === 'string' && picked ? picked : null })
              } catch (err) {
                sendJson(res, 200, { ok: false, error: String((err && err.message) || err) })
              }
            },
          }),
        )

        // 列出目录（系统选择框不可用时，面板内自带的目录浏览用）
        disposers.push(
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/list`,
            handler: async (req, res) => {
              const picker = ctx.get?.('directoryPickerController')
              if (!picker || typeof picker.list !== 'function') {
                sendJson(res, 200, { ok: false, error: '当前版本没有提供目录浏览能力' })
                return
              }
              try {
                const body = await readBody(req)
                const target = typeof body.path === 'string' && body.path.trim() ? absolutize(body.path, os.homedir()) : undefined
                const listing = await picker.list(target, new AbortController().signal)
                sendJson(res, 200, { ok: true, listing })
              } catch (err) {
                sendJson(res, 200, { ok: false, error: String((err && err.message) || err) })
              }
            },
          }),
        )

        return () => {
          for (const dispose of disposers) {
            try {
              if (typeof dispose === 'function') dispose()
            } catch {
              /* ignore */
            }
          }
        }
      })
      info('设置面板路由已注册')
    } catch (err) {
      warn('注册路由失败（设置面板将不可用）：', err && (err.message || err))
    }
    return true
  }

  if (!mountRoutes()) {
    // 服务还没就绪：每 500ms 重试一次，挂上后立刻停表（不阻塞进程退出）
    const timer = setInterval(() => {
      if (mountRoutes()) clearInterval(timer)
    }, 500)
    timer.unref?.()
    ctx.effect(() => () => clearInterval(timer))
  }
}
