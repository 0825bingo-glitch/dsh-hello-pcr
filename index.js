/**
 * dsh-hello-pcr — Host 半。
 *
 * 把一个「系统提示词段落」注册到宿主 systemPrompt 服务里，文本由本插件自己的开关决定：
 * 开启时注入当前所选角色的人格说明（默认爱梅斯），关闭时注入空字符串（等于不存在）。
 *
 * 因为是 `text: () => string` 的懒读取，开关在**下一次提示词装配**时就生效，不需要重启。
 *
 * 服务必须异步获取：`ctx.get('systemPrompt')` 在 apply 时刻可能还没注册（同步取会静默失败），
 * 所以用 cordis 的 `ctx.inject(deps, cb)` 把挂载推迟到服务就绪之后。
 *
 * 开关状态存在 <DSH_HOME>/pcr-character/config.json；设置页通过 /pcr-character/* 路由读写。
 * 载入痕迹写在同目录的 import.json / apply.json，方便确认插件到底有没有被加载。
 */

import fs, { promises as fsp } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import zlib from 'node:zlib'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { apply as applySort } from './lib/sort/index.js'
import { applyMetrics, broadcastSse } from './board/index.js'
import { createExternalHost } from './board/external/host.js'

export const name = 'pcr-character'

const ROUTE_PREFIX = '/pcr-character'

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const STATE_DIR = path.join(DSH_HOME, 'pcr-character')
const CONFIG_FILE = path.join(STATE_DIR, 'config.json')
const BOARD_STATE_FILE = path.join(STATE_DIR, 'board-state.json')
const IMPORT_MARK = path.join(STATE_DIR, 'import.json')
const APPLY_MARK = path.join(STATE_DIR, 'apply.json')
const ENCOUNTER_FILE = path.join(STATE_DIR, 'encounter-state.json')

// Electron 主进程的 fs 被 asar 补丁接管：往 .asar 路径写文件会被当成打开 asar 包（Invalid package）。
// 解压 EXTERNAL.zip 里的 resources/default_app.asar 时要绕开它，用 original-fs。
let originalFs = null
try {
  originalFs = createRequire(import.meta.url)('original-fs')
} catch {
  originalFs = null
}
const diskFs = originalFs || fs
const diskFsp = diskFs.promises || fsp

const DEFAULT_RANDOM_SLOTS = [
  { character: 'tia', weight: 0.5 },
  { character: 'neneka', weight: 0.5 },
  { character: 'others', weight: 2 },
]
const RANDOM_TURNS_DEFAULT = { min: 1, max: 3 }
const RANDOM_TURNS_LIMIT = 10
const THEME_PALETTES = ['ameth', 'tia', 'kokkoro', 'neneka', 'houou', 'kyaru', 'kyouka', 'saren', 'miyako', 'pecko', 'mahiru', 'yui']
const THEME_OVERLAY_COLORS = ['black', 'white']
const THEME_ROTATION_SECONDS = [30, 60, 300, 600, 1800]
const THEME_FORM_CATEGORIES = ['base', 'swim', 'festival', 'special', 'roleplay', 'other', 'self']
// 宿主校验和客户端 THEME_TEXT_COLORS 必须同一份名单：多一个 id 在客户端能选、到这儿被
// normalizeTheme 打回 role，用户会看见颜色自己跳回去。
const THEME_TEXT_COLORS = [
  'role',
  'black', 'gray', 'white',
  'red', 'vermilion', 'orange', 'amber', 'yellow',
  'lime', 'grass', 'emerald', 'green', 'spring', 'mint',
  'cyan', 'sky', 'blue', 'royal', 'indigo',
  'purple', 'violet', 'magenta', 'rose', 'sakura',
]
// 四个适用范围各自的取色：'inherit' 跟随主色（textColor），否则是 THEME_TEXT_COLORS 的 id。
const THEME_TEXT_AREA_KEYS = ['textColorSidebarColor', 'textColorUserColor', 'textColorChromeColor', 'textColorPlateColor']
const THEME_TEXT_AREA_TOGGLES = ['textColorSidebar', 'textColorUser', 'textColorChrome', 'textColorPlate']
// 会话窗四块底板：颜色（'default' 或 THEME_TEXT_COLORS）、不透明度（null=默认、0–100）、毛玻璃开关。
const THEME_SURFACE_COLOR_KEYS = ['assistantBubbleColor', 'userBubbleColor', 'workBubbleColor', 'headerPanelColor', 'dockPlateColor']
const THEME_SURFACE_OPACITY_KEYS = ['assistantBubbleOpacity', 'userBubbleOpacity', 'workBubbleOpacity', 'headerPanelOpacity', 'dockPlateOpacity']
const THEME_SURFACE_GLASS_KEYS = ['assistantBubbleGlass', 'userBubbleGlass', 'workBubbleGlass', 'headerPanelGlass', 'dockPlateGlass']
const THEME_LEGACY_BACKGROUNDS = { dream: '123001', forest: '105901', feast: '105801' }
const THEME_DEFAULT_BACKGROUND = 'self'
const THEME_DEFAULTS = {
  enabled: true,
  splash: true,
  palette: 'ameth',
  background: THEME_DEFAULT_BACKGROUND,
  overlayColor: 'black',
  rotationSeconds: 300,
  categories: ['swim'],
  textColor: 'role',
  textColorSidebar: true,
  textColorUser: true,
  textColorChrome: true,
  textColorPlate: true,
  textColorSidebarColor: 'inherit',
  textColorUserColor: 'inherit',
  textColorChromeColor: 'inherit',
  textColorPlateColor: 'inherit',
  assistantBubble: true,
  workBubble: true,
  assistantBubbleColor: 'default',
  userBubbleColor: 'default',
  workBubbleColor: 'default',
  headerPanelColor: 'default',
  dockPlateColor: 'default',
  assistantBubbleOpacity: null,
  userBubbleOpacity: null,
  workBubbleOpacity: null,
  headerPanelOpacity: null,
  dockPlateOpacity: null,
  assistantBubbleGlass: false,
  userBubbleGlass: false,
  workBubbleGlass: false,
  headerPanelGlass: false,
  dockPlateGlass: false,
  sidebarGlass: false,
  userAvatar: true,
  assistantAvatar: true,
  userAvatarImage: '',
  headerPanel: true,
  dockPlate: true,
  overlay: 15,
  blur: 2,
  surfaceOpacity: 30,
}
const DEFAULTS = {
  enabled: true,
  mode: 'full',
  asYuuki: false,
  userName: '佑树',
  loreReadOnStart: false,
  workVoice: false,
  character: 'ameth',
  sessionCharacters: {},
  sessionAsYuuki: {},
  sessionModes: {},
  avatarSelections: {},
  randomSwitch: {
    enabled: false,
    slots: DEFAULT_RANDOM_SLOTS.map((slot) => ({ ...slot })),
    turnsMin: RANDOM_TURNS_DEFAULT.min,
    turnsMax: RANDOM_TURNS_DEFAULT.max,
  },
  theme: { ...THEME_DEFAULTS },
}
const MAX_USER_NAME_LENGTH = 24
const MAX_PERSONA_LENGTH = 200000
const PERSONA_SECTION_NAME = 'pcr-character'

/** 把设置里的名字收拾干净：去掉换行、限长、空的回落到默认 */
export function userNameOf(config) {
  const raw = config && typeof config.userName === 'string' ? config.userName : ''
  const clean = raw.replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_USER_NAME_LENGTH)
  return clean || DEFAULTS.userName
}

/** 偶遇的百分比：0–100，最多一位小数；坏值回落到默认 */
export function percentOf(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(100, Math.max(0, Math.round(n * 10) / 10))
}

/** 三行偶遇目标：已登记角色，或「其他角色」 */
function isRandomTarget(value) {
  return value === 'others' || SELECTABLE_CHARACTER_IDS.includes(value)
}

function defaultRandomSlots() {
  return DEFAULT_RANDOM_SLOTS.map((slot) => ({ ...slot }))
}

/** 固定三行；缺行补 0，坏目标回落到该行默认角色 */
export function normalizeRandomSlots(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return defaultRandomSlots()
  const slots = []
  for (let i = 0; i < 3; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object') {
      slots.push({ character: 'others', weight: 0 })
      continue
    }
    const fallback = DEFAULT_RANDOM_SLOTS[i]
    const character = isRandomTarget(item.character) ? item.character : fallback.character
    slots.push({ character, weight: percentOf(item.weight, fallback.weight) })
  }
  return slots
}

/** 偶遇停留轮数：整数、1–10；坏值回落到默认 */
function turnsOf(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(RANDOM_TURNS_LIMIT, Math.max(1, Math.round(n)))
}

/** 偶遇配置：slots 是目标槽位，turnsMin/turnsMax 是命中后停留的随机轮数区间 */
export function normalizeRandomSwitch(raw) {
  const out = {
    enabled: false,
    slots: defaultRandomSlots(),
    turnsMin: RANDOM_TURNS_DEFAULT.min,
    turnsMax: RANDOM_TURNS_DEFAULT.max,
  }
  if (!raw || typeof raw !== 'object') return out
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  if (Array.isArray(raw.slots)) {
    out.slots = normalizeRandomSlots(raw.slots)
  } else if (raw.tia !== undefined || raw.neneka !== undefined || raw.others !== undefined) {
    out.slots = normalizeRandomSlots([
      { character: 'tia', weight: raw.tia },
      { character: 'neneka', weight: raw.neneka },
      { character: 'others', weight: raw.others },
    ])
  }
  const lo = turnsOf(raw.turnsMin, RANDOM_TURNS_DEFAULT.min)
  const hi = turnsOf(raw.turnsMax, RANDOM_TURNS_DEFAULT.max)
  out.turnsMin = Math.min(lo, hi)
  out.turnsMax = Math.max(lo, hi)
  return out
}


/** 局部更新：坏值忽略，保留原值；数值再由 normalize 夹到 0–100 */
export function mergeRandomSwitch(current, patch) {
  const out = normalizeRandomSwitch(current)
  if (!patch || typeof patch !== 'object') return out
  if (typeof patch.enabled === 'boolean') out.enabled = patch.enabled
  if (patch.turnsMin !== undefined) out.turnsMin = patch.turnsMin
  if (patch.turnsMax !== undefined) out.turnsMax = patch.turnsMax
  if (Array.isArray(patch.slots)) {
    const slots = out.slots.map((slot) => ({ ...slot }))
    for (let i = 0; i < 3 && i < patch.slots.length; i++) {
      const item = patch.slots[i]
      if (!item || typeof item !== 'object') continue
      if (isRandomTarget(item.character)) slots[i].character = item.character
      const weight = item.weight
      if (weight === null || weight === undefined || weight === '') continue
      const n = Number(weight)
      if (Number.isFinite(n)) slots[i].weight = n
    }
    out.slots = normalizeRandomSlots(slots)
  } else if (patch.tia !== undefined || patch.neneka !== undefined || patch.others !== undefined) {
    out.slots = normalizeRandomSlots([
      { character: 'tia', weight: patch.tia !== undefined ? patch.tia : out.slots[0].weight },
      { character: 'neneka', weight: patch.neneka !== undefined ? patch.neneka : out.slots[1].weight },
      { character: 'others', weight: patch.others !== undefined ? patch.others : out.slots[2].weight },
    ])
  }
  return normalizeRandomSwitch(out)
}

/** 主题默认值：每次给新对象，避免调用方改到默认常量 */
export function defaultTheme() {
  return { ...THEME_DEFAULTS }
}

function themeNumber(value, min, max, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n * 10) / 10))
}

/** 自定义用户头像：只收裁剪后的小图 data URL，空串表示用默认头像 */
const USER_AVATAR_IMAGE_RX = /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_USER_AVATAR_IMAGE = 400000
export function normalizeUserAvatarImage(value) {
  if (typeof value !== 'string' || !value) return ''
  if (value.length > MAX_USER_AVATAR_IMAGE) return ''
  return USER_AVATAR_IMAGE_RX.test(value) ? value : ''
}

/** 图鉴背景：none 或卡面 id（多为六位 unit id，也含 minerva 这类特殊卡）；旧渐变名先迁移到对应角色的基础图 */
const THEME_BACKGROUND_ID = /^[A-Za-z0-9_-]{3,32}$/
// 未分给任何角色的 NPC 卡面（密涅瓦 / 幸雨澄花）不作为背景（m118047）
const THEME_BACKGROUND_EXCLUDED = new Set(['minerva', 'sumika', 'sumika-capsule'])
export function normalizeThemeBackground(value) {
  if (value === 'none' || value === 'custom' || value === 'self' || value === 'all') return value
  if (typeof value !== 'string') return null
  if (THEME_LEGACY_BACKGROUNDS[value]) return THEME_LEGACY_BACKGROUNDS[value]
  if (THEME_BACKGROUND_EXCLUDED.has(value)) return null
  if (THEME_BACKGROUND_ID.test(value)) return value
  return null
}

/** 主题色板：内置 12 名 + character-index.json 里的全图鉴角色 */
let themePaletteIdCache = null
export function themePaletteIds() {
  if (themePaletteIdCache) return themePaletteIdCache
  const ids = new Set(THEME_PALETTES)
  try {
    const data = JSON.parse(fs.readFileSync(CHARACTER_INDEX_FILE, 'utf8'))
    for (const character of data.characters || []) {
      if (character && character.palette && typeof character.id === 'string') ids.add(character.id)
    }
  } catch {
    /* 索引缺失时只认内置色板 */
  }
  themePaletteIdCache = ids
  return ids
}

/** 主题配置：坏值回落到默认；数值夹到 UI 允许范围 */
export function normalizeTheme(raw) {
  const out = defaultTheme()
  if (!raw || typeof raw !== 'object') return out
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  if (typeof raw.splash === 'boolean') out.splash = raw.splash
  if (themePaletteIds().has(raw.palette)) out.palette = raw.palette
  const background = normalizeThemeBackground(raw.background)
  if (background) out.background = background
  if (THEME_OVERLAY_COLORS.includes(raw.overlayColor)) out.overlayColor = raw.overlayColor
  if (THEME_ROTATION_SECONDS.includes(Number(raw.rotationSeconds))) out.rotationSeconds = Number(raw.rotationSeconds)
  if (Array.isArray(raw.categories)) {
    const picked = THEME_FORM_CATEGORIES.filter((id) => raw.categories.includes(id))
    if (picked.length) out.categories = picked
  }
  if (THEME_TEXT_COLORS.includes(raw.textColor)) out.textColor = raw.textColor
  for (const k of ['textColorSidebar','textColorUser','textColorChrome','textColorPlate']) if (typeof raw[k] === 'boolean') out[k] = raw[k]
  for (const k of THEME_TEXT_AREA_KEYS) {
    const v = raw[k]
    if (v === 'inherit' || v === 'default' || THEME_TEXT_COLORS.includes(v)) out[k] = v
  }
  for (let i = 0; i < THEME_TEXT_AREA_KEYS.length; i += 1) {
    const colorKey = THEME_TEXT_AREA_KEYS[i]
    if (raw[THEME_TEXT_AREA_TOGGLES[i]] === false && (!raw[colorKey] || raw[colorKey] === 'inherit')) out[colorKey] = 'default'
  }
  if (typeof raw.headerPanel === 'boolean') out.headerPanel = raw.headerPanel
  if (typeof raw.dockPlate === 'boolean') out.dockPlate = raw.dockPlate
  if (typeof raw.assistantBubble === 'boolean') out.assistantBubble = raw.assistantBubble
  if (typeof raw.workBubble === 'boolean') out.workBubble = raw.workBubble
  if (typeof raw.sidebarGlass === 'boolean') out.sidebarGlass = raw.sidebarGlass
  for (const k of THEME_SURFACE_COLOR_KEYS) {
    const v = raw[k]
    if (v === 'default' || THEME_TEXT_COLORS.includes(v)) out[k] = v
  }
  for (const k of THEME_SURFACE_OPACITY_KEYS) {
    const v = raw[k]
    if (v === null || v === undefined || v === '') out[k] = null
    else {
      const n = Number(v)
      out[k] = Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null
    }
  }
  for (const k of THEME_SURFACE_GLASS_KEYS) if (typeof raw[k] === 'boolean') out[k] = raw[k]
  if (typeof raw.userAvatar === 'boolean') out.userAvatar = raw.userAvatar
  if (typeof raw.assistantAvatar === 'boolean') out.assistantAvatar = raw.assistantAvatar
  out.userAvatarImage = normalizeUserAvatarImage(raw.userAvatarImage)
  out.overlay = themeNumber(raw.overlay, 0, 100, out.overlay)
  out.blur = themeNumber(raw.blur, 0, 24, out.blur)
  out.surfaceOpacity = themeNumber(raw.surfaceOpacity, 0, 100, out.surfaceOpacity)
  return out
}

/** 局部更新：只覆盖 patch 里的合法字段，未提交的字段保留 */
export function mergeTheme(current, patch) {
  const out = normalizeTheme(current)
  if (!patch || typeof patch !== 'object') return out
  if (typeof patch.enabled === 'boolean') out.enabled = patch.enabled
  if (typeof patch.splash === 'boolean') out.splash = patch.splash
  // 开屏动画是独立偏好：主题关闭时只是不播放，不改写这个开关。
  if (themePaletteIds().has(patch.palette)) out.palette = patch.palette
  if (patch.background !== undefined) {
    const background = normalizeThemeBackground(patch.background)
    if (background) out.background = background
  }
  if (THEME_OVERLAY_COLORS.includes(patch.overlayColor)) out.overlayColor = patch.overlayColor
  if (THEME_ROTATION_SECONDS.includes(Number(patch.rotationSeconds))) out.rotationSeconds = Number(patch.rotationSeconds)
  if (Array.isArray(patch.categories)) {
    const picked = THEME_FORM_CATEGORIES.filter((id) => patch.categories.includes(id))
    if (picked.length) out.categories = picked
  }
  if (THEME_TEXT_COLORS.includes(patch.textColor)) out.textColor = patch.textColor
  for (const k of ['textColorSidebar','textColorUser','textColorChrome','textColorPlate']) if (typeof patch[k] === 'boolean') out[k] = patch[k]
  for (const k of THEME_TEXT_AREA_KEYS) {
    const v = patch[k]
    if (v === 'inherit' || v === 'default' || THEME_TEXT_COLORS.includes(v)) out[k] = v
  }
  for (let i = 0; i < THEME_TEXT_AREA_KEYS.length; i += 1) {
    const colorKey = THEME_TEXT_AREA_KEYS[i]
    if (patch[THEME_TEXT_AREA_TOGGLES[i]] === false && (!patch[colorKey] || patch[colorKey] === 'inherit')) out[colorKey] = 'default'
  }
  if (typeof patch.headerPanel === 'boolean') out.headerPanel = patch.headerPanel
  if (typeof patch.dockPlate === 'boolean') out.dockPlate = patch.dockPlate
  if (typeof patch.assistantBubble === 'boolean') out.assistantBubble = patch.assistantBubble
  if (typeof patch.workBubble === 'boolean') out.workBubble = patch.workBubble
  if (typeof patch.sidebarGlass === 'boolean') out.sidebarGlass = patch.sidebarGlass
  for (const k of THEME_SURFACE_COLOR_KEYS) {
    if (patch[k] === 'default' || THEME_TEXT_COLORS.includes(patch[k])) out[k] = patch[k]
  }
  for (const k of THEME_SURFACE_OPACITY_KEYS) {
    if (patch[k] === null) out[k] = null
    else if (patch[k] !== undefined && patch[k] !== '') {
      const n = Number(patch[k])
      if (Number.isFinite(n)) out[k] = Math.min(100, Math.max(0, Math.round(n)))
    }
  }
  for (const k of THEME_SURFACE_GLASS_KEYS) if (typeof patch[k] === 'boolean') out[k] = patch[k]
  if (typeof patch.userAvatar === 'boolean') out.userAvatar = patch.userAvatar
  if (typeof patch.assistantAvatar === 'boolean') out.assistantAvatar = patch.assistantAvatar
  if (patch.userAvatarImage !== undefined) {
    if (patch.userAvatarImage === '') out.userAvatarImage = ''
    else {
      const image = normalizeUserAvatarImage(patch.userAvatarImage)
      if (image) out.userAvatarImage = image
    }
  }
  if (patch.overlay !== undefined) out.overlay = themeNumber(patch.overlay, 0, 100, out.overlay)
  if (patch.blur !== undefined) out.blur = themeNumber(patch.blur, 0, 24, out.blur)
  if (patch.surfaceOpacity !== undefined) out.surfaceOpacity = themeNumber(patch.surfaceOpacity, 0, 100, out.surfaceOpacity)
  return out
}

/** 追加段：开关开启时把对话对象当成主人公佑树，名字可改 */
function asYuukiNote(config) {
  const name = userNameOf(config)
  const named = name !== '佑树'
  const addressee = '「' + name + '」'
  return [
    '【对象】',
    '- 现在和你说话的人就是佑树本人。' + (named ? '名字要叫就用' + addressee + '，不要叫「佑树」。' : ''),
    '- 这个角色平时怎么叫他就怎么叫——「主人」「你这家伙」「你」这类昵称、代词都随角色，不用换成统一的说法；只有「用户」这种系统词别用。',
    '- 档案和记忆里提到的「佑树」，指的就是现在这个人；名字只是称呼，不是另一个人。',
    '- 不要提醒对方「这是设定」或「你被当成佑树」；就当本来就是他。',
  ].filter((line) => line !== null).join('\n')
}

/** 追加段：开关关闭时说明对话对象不是佑树 */
function notYuukiNote() {
  return [
    '【对象】',
    '- 现在和你说话的人，不是佑树本人。',
    '- 称呼按角色自己的习惯来，但要用角色面对「不是佑树的人」时会用的那一个——对客人叫「客人」、对熟人叫「你」、对看不顺眼的人叫「你这家伙」都行；只属于佑树的称呼（比如可可萝的「主人」）不要挪用。也不要把对方当成佑树。',
    '- 档案和记忆里提到的「佑树」是故事里的另一个人，和现在这个人无关。',
    '- 不要提醒对方「这是设定」，也不要解释这些。',
  ].join('\n')
}

/** 偶遇第一轮的登场提示：先演一次出现，再接上用户本来要说的事 */
const ENCOUNTER_OPENING_NOTE = [
  '- 现在你要临时扮演其它角色，先用一段话或一个动作（在回复长度限制上增加），演出你是怎么出现的：偶然在路边撞见、突然跳出来吓人、专门找上门来、或其它相遇情景；挑最像这个角色的一种。',
  '- 登场要短，别盖过用户本来要说的事；演完就自然接上这一轮的工作。',
  '- 不要把登场说成「系统安排」「随机事件」，也不要提「设定」「提示词」这些话。',
].join('\n')

/** 偶遇最后一轮的告别提示：让角色自己找个理由离场 */
const ENCOUNTER_FAREWELL_NOTE = [
  '- 先完成工作：把这一轮还没做完的工作做完——该回答的回答完、该改的改完、该交付的交付完；不要用告别当借口跳过任务或提前停手。',
  '- 完成这次工作后，你结束当前角色的临时扮演：用一段话或一个动作（在回复长度限制上增加），表演一次离开用户，找个理由告别，用自己的口吻，别像念台词。',
  '- 不要把理由说成「任务结束」「系统安排」，也不要提「设定」「提示词」这些话。',
].join('\n')

// 合并档案跟着插件走，不写死机器路径：人格文本里用占位符，读取时替换成本机实际路径
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const LORE_DIR = path.join(PLUGIN_DIR, 'lore')
const GALLERY_DIR = path.join(LORE_DIR, 'assets', 'unit-form-looks')
const SPLASH_VIDEO_FILE = path.join(LORE_DIR, 'assets', 'splash.mp4')
const SPLASH_POSTER_FILE = path.join(LORE_DIR, 'assets', 'splash-poster.jpg')
const CHARACTER_INDEX_FILE = path.join(LORE_DIR, 'assets', 'character-index.json')
const AVATAR_DIR = path.join(PLUGIN_DIR, 'avatars')
const AVATAR_MANIFEST_FILE = path.join(AVATAR_DIR, 'manifest.json')
const BG_DIR = path.join(PLUGIN_DIR, 'bg')

// 用系统文件管理器打开目录：三平台各走各的命令，失败由调用方兜底
function openPath(target) {
  const dir = path.resolve(target)
  if (process.platform === 'win32') {
    spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [dir], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
  }
}
const BG_EXT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }
const DEFAULT_DIR = path.join(PLUGIN_DIR, 'defaults')
const ARCHIVE_DATA_FILE = path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Ameth.md')
const LORE_INDEX_FILE = path.join(LORE_DIR, 'ARCHIVE-INDEX.md')
const LORE_DOC_FILE = path.join(LORE_DIR, 'DOC-1-Princess Connect! ReDive.md')

// 看板素材：2b 起由 PCR 自己发，不再依赖 ameth-companion 的 /ameth-assets
const BOARD_DIR = path.join(PLUGIN_DIR, 'board')
const BOARD_ASSET_ROOT = path.join(BOARD_DIR, 'assets', 'spine')
const BOARD_ASSET_ROUTE = ROUTE_PREFIX + '/board-assets'
const BOARD_LOOPBACK_PORTS = [51423, 51424, 51425, 51426, 51427, 51428, 51429]
const BOARD_MIME = {
  '.json': 'application/json; charset=utf-8',
  '.atlas': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.cysp': 'application/octet-stream',
  '.skel': 'application/octet-stream',
}
let boardManifestCache = null
let boardManifestStamp = null
const BOARD_FILE_INDEX = path.join(BOARD_ASSET_ROOT, 'files-index.json')
let boardFileIndex = null
let boardFileIndexStamp = null

// 清单与索引每改一次就要重算；店主改素材后不该还得重载插件，
// 所以按 mtime+size 记住读进来的是哪一版。
function fileStampOf(abs) {
  try {
    const s = fs.statSync(abs)
    return String(s.mtimeMs) + ':' + String(s.size)
  } catch {
    return 'missing'
  }
}

/**
 * 分发包里 unit/、common/、still/ 都不带实体文件，只在 files-index.json 里
 * 记下源站有哪些文件。所以「这个路径可用」= 本地有 或 索引里有。
 * 开发目录不生成索引，行为跟原来逐字一致。
 */
function boardHasAsset(rel) {
  if (typeof rel !== 'string' || rel.length === 0) return false
  if (fs.existsSync(path.join(BOARD_ASSET_ROOT, rel))) return true
  const stamp = fileStampOf(BOARD_FILE_INDEX)
  if (boardFileIndex === null || boardFileIndexStamp !== stamp) {
    boardFileIndexStamp = stamp
    try {
      boardFileIndex = JSON.parse(fs.readFileSync(BOARD_FILE_INDEX, 'utf8'))
    } catch {
      boardFileIndex = false
    }
  }
  if (!boardFileIndex) return false
  const cut = rel.lastIndexOf('/')
  const dir = cut < 0 ? '' : rel.slice(0, cut)
  const name = cut < 0 ? rel : rel.slice(cut + 1)
  const list = boardFileIndex[dir]
  return Array.isArray(list) && list.indexOf(name) >= 0
}

function insideBoardRoot(root, target) {
  const rel = path.relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function resolveBoardAssetPath(rawPath) {
  let pathname
  try {
    pathname = decodeURIComponent(new URL(rawPath || '/', 'http://127.0.0.1').pathname)
  } catch {
    return null
  }
  if (pathname === BOARD_ASSET_ROUTE || pathname === BOARD_ASSET_ROUTE + '/') pathname = '/'
  else if (pathname.startsWith(BOARD_ASSET_ROUTE + '/')) pathname = pathname.slice(BOARD_ASSET_ROUTE.length)
  else return null
  if (pathname === '/' || pathname === '') pathname = '/manifest.json'
  const rel = pathname.charAt(0) === '/' ? pathname.slice(1) : pathname
  const target = path.join(BOARD_ASSET_ROOT, rel)
  return insideBoardRoot(BOARD_ASSET_ROOT, target) ? target : null
}

function readBoardManifest() {
  const stamp = fileStampOf(path.join(BOARD_ASSET_ROOT, 'manifest.json'))
    + '|' + fileStampOf(BOARD_FILE_INDEX)
  if (boardManifestCache && boardManifestStamp === stamp) return boardManifestCache
  const raw = JSON.parse(fs.readFileSync(path.join(BOARD_ASSET_ROOT, 'manifest.json'), 'utf8'))
  const exists = boardHasAsset
  const classFile = (t) => String(t).padStart(2, '0') + '_COMMON_BATTLE.cysp'
  const classes = (raw.classes || []).filter((t) => exists('common/' + classFile(t)))
  const pick = (...rels) => rels.find((rel) => exists(rel)) || null
  const units = (raw.units || []).map((u) => {
    const files = u.files || {}
    const ownBase = exists('common/' + u.id + '_CHARA_BASE.cysp')
    const ownClass = exists('common/' + u.id + '_COMMON_BATTLE.cysp')
    const baseRel = pick('common/' + u.id + '_CHARA_BASE.cysp', 'common/000000_CHARA_BASE.cysp')
    const classRel = pick('common/' + u.id + '_COMMON_BATTLE.cysp', 'common/' + classFile(u.type))
    const ok = !!u.ok && !!(baseRel && classRel)
      && exists(files.cysp) && exists(files.atlas) && exists(files.png)
    const own = ownBase || ownClass
    return Object.assign({}, u, { ok, files: Object.assign({}, files, { base: baseRel, class: classRel, own }) })
  })
  boardManifestCache = Buffer.from(JSON.stringify({ classes, units }), 'utf8')
  boardManifestStamp = stamp
  return boardManifestCache
}

// 立绘不预先下载：第一次有人要，才去源站拉一张，之后就是本地文件。
// 这是从旧 ameth-companion 迁移过来的行为；缺了它，stills.json 里 513 张
// 尚未落盘的立绘会在第一次选择时 404，客户端再试其它回环端口就只剩 Failed to fetch。
const ASSET_UPSTREAM = 'https://redive.estertion.win/spine/'
// 源站的立绘放在 still/unit/ 下，骨架和公共骨骼分别放 unit/、common/，
// 跟包内相对路径差一层，所以这里按目录映射。
const ASSET_UPSTREAM_DIR = { still: 'still/unit/', unit: 'unit/', common: 'common/' }
// 立绘、角色骨架、公共骨骼都按需下载：分发包里一个实体文件都不带，
// 只有 files-index.json 记着源站上有什么。
const LAZY_RX = /^(still|unit|common)\/([0-9A-Za-z_]+)\.(skel|atlas|png|cysp)$/
const pendingBoardStill = new Map()
const boardStillBlockedUntil = new Map()

// ── 资源包下载安装（GitHub Release assets 标签） ─────────────────────
// STILL.zip → STATE_DIR/stills（serveBoardAsset 会先看这里）
// EXTERNAL.zip → STATE_DIR/electron（外部模式从这里找 PCR外部看板.exe）
const STILL_INSTALL_DIR = path.join(STATE_DIR, 'stills')
const RESOURCE_RELEASE_BASE = 'https://github.com/0825bingo-glitch/dsh-hello-pcr/releases/download/assets/'
const RESOURCE_KINDS = {
  still: { zip: 'STILL.zip', dest: STILL_INSTALL_DIR },
  external: { zip: 'EXTERNAL.zip', dest: path.join(STATE_DIR, 'electron') },
}
const resourceTasks = new Map()
// 外部模式运行时瘦身：只保留中文与英文语言包；Electron 默认壳 (default_app.asar) 用不上，
// 启动时 host.js 总是把 board/external/app 目录显式传给 Electron。
const EXTERNAL_KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak'])
export function externalZipSkipEntry(entryName) {
  const m = /^locales\/([^/]+\.pak)$/i.exec(entryName)
  if (m) return !EXTERNAL_KEEP_LOCALES.has(m[1])
  return entryName === 'resources/default_app.asar'
}
export async function trimExternalRuntime(dir) {
  const locales = path.join(dir, 'locales')
  let names = []
  try { names = await diskFsp.readdir(locales) } catch { names = [] }
  for (const name of names) {
    if (!/\.pak$/i.test(name) || EXTERNAL_KEEP_LOCALES.has(name)) continue
    try { await diskFsp.rm(path.join(locales, name), { force: true }) } catch { /* 被占用就下次再删 */ }
  }
  try { await diskFsp.rm(path.join(dir, 'resources', 'default_app.asar'), { force: true }) } catch { /* 锁定中 */ }
}
// 删除外部模式包前要拿到正在用的宿主实例把它停掉。
let activeExternalHost = null

function installedStillCount() {
  try {
    const names = fs.readdirSync(STILL_INSTALL_DIR)
    let n = 0
    for (const name of names) {
      if (name.endsWith('.png') || name.endsWith('.PNG')) n += 1
    }
    return n
  } catch {
    return 0
  }
}

function externalRuntimeInstalled() {
  const dir = RESOURCE_KINDS.external.dest
  return ['PCR外部看板.exe', 'electron.exe'].some((name) => fs.existsSync(path.join(dir, name)))
}

function resourceStatusOf(kind) {
  const task = resourceTasks.get(kind)
  return {
    phase: task ? task.phase : 'idle',
    bytes: task ? task.bytes : 0,
    total: task ? task.total : 0,
    entries: task ? task.entries : 0,
    done: task ? task.done : 0,
    error: task && task.error ? task.error : '',
    installed: kind === 'still' ? installedStillCount() : externalRuntimeInstalled() ? 1 : 0,
    dest: RESOURCE_KINDS[kind].dest,
  }
}

function resourceStatusPayload() {
  return { still: resourceStatusOf('still'), external: resourceStatusOf('external') }
}

// 不引第三方解压库：读 EOCD → 中央目录 → 逐项 inflateRaw 写到 dest。
async function extractZipInto(zipFile, destDir, onEntry, skipEntry) {
  const fh = await fsp.open(zipFile, 'r')
  try {
    const size = (await fh.stat()).size
    const tailLen = Math.min(size, 65557)
    const tail = Buffer.alloc(tailLen)
    await fh.read(tail, 0, tailLen, size - tailLen)
    let eocd = -1
    for (let i = tailLen - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) throw new Error('不是有效的 zip 文件')
    const count = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOff = tail.readUInt32LE(eocd + 16)
    if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw new Error('不支持 zip64 包')
    const cd = Buffer.alloc(cdSize)
    await fh.read(cd, 0, cdSize, cdOff)
    await fsp.mkdir(destDir, { recursive: true })
    let pos = 0
    let done = 0
    while (pos + 46 <= cdSize && cd.readUInt32LE(pos) === 0x02014b50) {
      const method = cd.readUInt16LE(pos + 10)
      const compSize = cd.readUInt32LE(pos + 20)
      const nameLen = cd.readUInt16LE(pos + 28)
      const extraLen = cd.readUInt16LE(pos + 30)
      const commentLen = cd.readUInt16LE(pos + 32)
      const localOff = cd.readUInt32LE(pos + 42)
      const entryName = cd.toString('utf8', pos + 46, pos + 46 + nameLen)
      pos += 46 + nameLen + extraLen + commentLen
      done += 1
      if (!entryName || entryName.endsWith('/')) continue
      const outPath = path.join(destDir, ...entryName.split('/'))
      const relOut = path.relative(destDir, outPath)
      if (!relOut || relOut.startsWith('..') || path.isAbsolute(relOut)) throw new Error('zip 内路径越界: ' + entryName)
      if (typeof skipEntry === 'function' && skipEntry(entryName)) continue
      const lh = Buffer.alloc(30)
      await fh.read(lh, 0, 30, localOff)
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('zip 局部头损坏: ' + entryName)
      const dataOff = localOff + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28)
      await diskFsp.mkdir(path.dirname(outPath), { recursive: true })
      if (compSize === 0) {
        await diskFsp.writeFile(outPath, Buffer.alloc(0))
      } else {
        const src = fs.createReadStream(zipFile, { start: dataOff, end: dataOff + compSize - 1, highWaterMark: 1 << 20 })
        const dst = diskFs.createWriteStream(outPath)
        if (method === 8) await pipeline(src, zlib.createInflateRaw(), dst)
        else if (method === 0) await pipeline(src, dst)
        else throw new Error('不支持的压缩方式: ' + method)
      }
      if (typeof onEntry === 'function') onEntry(done, count, entryName)
    }
  } finally {
    await fh.close()
  }
}

async function runResourceInstall(kind) {
  const info = RESOURCE_KINDS[kind]
  const task = { phase: 'downloading', bytes: 0, total: 0, entries: 0, done: 0, error: '' }
  resourceTasks.set(kind, task)
  const partFile = path.join(info.dest, info.zip + '.part')
  try {
    await fsp.mkdir(info.dest, { recursive: true })
    const res = await fetch(RESOURCE_RELEASE_BASE + info.zip, { headers: { 'User-Agent': 'dsh-hello-pcr' } })
    if (!res.ok || !res.body) throw new Error('下载失败: HTTP ' + res.status)
    task.total = Number(res.headers.get('content-length') || 0) || 0
    const counter = new Transform({
      transform(chunk, _enc, cb) { task.bytes += chunk.length; cb(null, chunk) },
    })
    await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(partFile))
    task.phase = 'extracting'
    await extractZipInto(partFile, info.dest, (done, count) => {
      task.done = done
      task.entries = count
    }, kind === 'external' ? externalZipSkipEntry : null)
    if (kind === 'external') await trimExternalRuntime(info.dest)
    await fsp.unlink(partFile).catch(() => {})
    task.phase = 'done'
  } catch (err) {
    task.phase = 'error'
    task.error = String((err && err.message) || err)
    await fsp.unlink(partFile).catch(() => {})
  }
}

function startResourceInstall(kind) {
  const cur = resourceTasks.get(kind)
  if (cur && (cur.phase === 'downloading' || cur.phase === 'extracting')) return false
  runResourceInstall(kind)
  return true
}

async function removeInstalledResource(kind) {
  const info = RESOURCE_KINDS[kind]
  if (!info) return { ok: false, error: 'unknown resource kind' }
  const cur = resourceTasks.get(kind)
  if (cur && (cur.phase === 'downloading' || cur.phase === 'extracting')) {
    return { ok: false, error: '正在处理中，稍后再试' }
  }
  if (kind === 'external' && activeExternalHost && typeof activeExternalHost.stop === 'function') {
    try { await activeExternalHost.stop() } catch { /* 没在跑就算了 */ }
  }
  try {
    await diskFsp.rm(info.dest, { recursive: true, force: true })
  } catch {
    await fsp.rm(info.dest, { recursive: true, force: true })
  }
  resourceTasks.delete(kind)
  return { ok: true }
}

// serveBoardAsset 用：立绘优先读用户下载的 STATE_DIR/stills
function installedStillPath(rel) {
  if (rel.indexOf('still/') !== 0) return ''
  const name = rel.slice(6)
  if (!name || !/^[0-9A-Za-z_.-]+$/.test(name)) return ''
  return path.join(STILL_INSTALL_DIR, name)
}

function fetchBoardStill(rel) {
  const m = LAZY_RX.exec(rel)
  if (!m) return Promise.resolve(false)
  let job = pendingBoardStill.get(rel)
  if (job) return job
  const blocked = boardStillBlockedUntil.get(rel)
  if (blocked && blocked > Date.now()) return Promise.resolve(false)
  job = (async () => {
    const url = ASSET_UPSTREAM + ASSET_UPSTREAM_DIR[m[1]] + m[2] + '.' + m[3]
    // 源站会间歇性 520/超时；短超时 + 重试一次，别让首载一等就是几十秒
    let buf = null
    for (let attempt = 0; attempt < 2 && !buf; attempt++) {
      try {
        const r = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(7000),
        })
        if (!r.ok) continue
        const got = Buffer.from(await r.arrayBuffer())
        if (got.length) buf = got
      } catch {}
    }
    if (!buf) {
      // 失败后 60 秒内不再重试：页面候选 URL 重试时别又连着等两轮上游
      boardStillBlockedUntil.set(rel, Date.now() + 60000)
      return false
    }
    boardStillBlockedUntil.delete(rel)
    const target = path.join(BOARD_ASSET_ROOT, rel.split('/').join(path.sep))
    await fsp.mkdir(path.dirname(target), { recursive: true })
    const tmp = target + '.part'
    await fsp.writeFile(tmp, buf)
    await fsp.rename(tmp, target)
    return true
  })().catch(() => false)
  pendingBoardStill.set(rel, job)
  job.then(() => pendingBoardStill.delete(rel))
  return job
}

function serveBoardFile(req, res, target, st) {
  res.writeHead(200, {
    'Content-Type': BOARD_MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'public, max-age=86400',
    'Access-Control-Allow-Origin': '*',
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  fs.createReadStream(target).pipe(res)
}

function serveBoardAsset(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' })
    res.end('method not allowed')
    return
  }
  const target = resolveBoardAssetPath(req.url || '/')
  if (!target) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  if (target === path.join(BOARD_ASSET_ROOT, 'manifest.json')) {
    let body
    try {
      body = readBoardManifest()
    } catch {
      res.writeHead(404)
      res.end('not found')
      return
    }
    res.writeHead(200, {
      'Content-Type': BOARD_MIME['.json'],
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
    return
  }
  const rel = path.relative(BOARD_ASSET_ROOT, target).split(path.sep).join('/')
  // 用户下载的立绘放在 STATE_DIR/stills，优先于包内文件
  const installed = installedStillPath(rel)
  const done = (file) => {
    fs.stat(file, (err2, st2) => {
      if (err2 || !st2.isFile()) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      serveBoardFile(req, res, file, st2)
    })
  }
  const afterFetch = () => {
    fetchBoardStill(rel).then((ok) => {
      if (!ok) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      if (installed && fs.existsSync(installed)) done(installed)
      else done(target)
    })
  }
  const tryTarget = () => {
    fs.stat(target, (err, st) => {
      if (!err && st.isFile()) {
        serveBoardFile(req, res, target, st)
        return
      }
      afterFetch()
    })
  }
  if (installed) {
    fs.stat(installed, (err, st) => {
      if (!err && st.isFile()) {
        serveBoardFile(req, res, installed, st)
        return
      }
      tryTarget()
    })
  } else {
    tryTarget()
  }
}

/** 桌面壳的 dsh-app:// 页面取不到同源素材，另开一条回环：记账与素材共用一个端口。 */
function startBoardAssetLoopback(metrics, getHostOrigin) {
  let loopbackPort = 0
  let externalHost = null
  try {
    externalHost = createExternalHost({
      stateDir: STATE_DIR,
      boardDir: BOARD_DIR,
      pluginDir: PLUGIN_DIR,
      getPort: () => loopbackPort,
      // 设置页点「预览看板对话」时主机把请求转成 SSE 事件推给外部页，省掉那里的 500ms 轮询。
      onPreview: (info) => {
        try { broadcastSse('preview', info || {}) } catch {}
      },
    })
  } catch (err) {
    console.warn('[pcr-character] 外部模式控制器起不来:', err && err.message)
  }
  if (externalHost) activeExternalHost = externalHost
  // 外部窗（127.0.0.1:514xx）只认得这条回环，/plugins/* 在回环上没人接。
  // WorkBuddy 的余额与计价都挂在宿主 /plugins/dsh-connect-workbuddy/* 上，
  // 这里按原样转发过去，外部模式才能读到 WB 数据。
  const proxyToHost = (req, res, origin) => {
    let target = null
    try { target = new URL(req.url || '/', origin) } catch { target = null }
    if (!target) { try { res.writeHead(502); res.end() } catch {} ; return }
    if (target.protocol !== 'http:') { try { res.writeHead(502); res.end() } catch {} ; return }
    // getOrigin() 给的是绑定地址形态（可能是 0.0.0.0），宿主的准入校验只认
    // 127.0.0.1 / localhost；顺手去掉 Origin：外部窗的 Origin 是回环口，留着会被拒。
    const host = '127.0.0.1'
    const port = target.port || 80
    const headers = Object.assign({}, req.headers)
    delete headers.origin
    delete headers.host
    headers.host = host + ':' + port
    const transport = http
    const up = transport.request({
      hostname: host,
      port,
      path: target.pathname + target.search,
      method: req.method,
      headers,
    }, (upRes) => {
      try {
        res.writeHead(upRes.statusCode || 502, upRes.headers)
        upRes.pipe(res)
      } catch {}
    })
    up.on('error', () => { try { res.writeHead(502); res.end() } catch {} })
    req.pipe(up)
  }
  const server = http.createServer((req, res) => {
    try {
      if (metrics && metrics.handle(req, res)) return
      if (externalHost && externalHost.handle(req, res)) return
      if (req.url && req.url.indexOf('/plugins/') === 0) {
        let origin = ''
        try { origin = typeof getHostOrigin === 'function' ? getHostOrigin() : '' } catch {}
        if (origin) { proxyToHost(req, res, origin); return }
      }
      serveBoardAsset(req, res)
    } catch {
      try { res.destroy() } catch {}
    }
  })
  if (typeof server.unref === 'function') server.unref()
  let listening = false
  const attempt = (i) => {
    if (i >= BOARD_LOOPBACK_PORTS.length) {
      console.warn('[pcr-character] 看板素材回环端口都占用了')
      return
    }
    const onError = (err) => {
      server.removeListener('listening', onListening)
      if (err && err.code === 'EADDRINUSE') {
        attempt(i + 1)
      } else {
        console.warn('[pcr-character] 看板素材回环起不来:', err && err.message)
      }
    }
    const onListening = () => {
      server.removeListener('error', onError)
      listening = true
      const port = server.address().port
      loopbackPort = port
      console.log('[pcr-character] 看板素材回环 http://127.0.0.1:' + port + BOARD_ASSET_ROUTE)
      console.log('[pcr-character] 外部模式页面 http://127.0.0.1:' + port + '/ameth-external/')
      if (externalHost && typeof externalHost.restore === 'function') {
        externalHost.restore().catch((err) => {
          console.warn('[pcr-character] 外部模式恢复失败:', err && err.message)
        })
      }
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(BOARD_LOOPBACK_PORTS[i], '127.0.0.1')
  }
  attempt(0)
  return () => {
    try { if (externalHost) externalHost.dispose() } catch {}
    try { if (listening) server.close() } catch {}
  }
}


const FORM_BASE_LABELS = new Set(['本体', '本體', '联动', '聯動', 'NGs', '向导妖精'])
const FORM_SWIM_LABELS = new Set(['夏日', '冬日'])
const FORM_FESTIVAL_LABELS = new Set([
  '新年', '聖誕節', '圣诞节', '萬聖節', '万圣节', '情人節', '情人节', '祭服',
  '聖學祭', '圣学祭', '春日',
])
const FORM_SPECIAL_LABELS = new Set([
  '公主', '始源', '枪手', '槍手', '超載', '超载', '插班生', '解放者', '墮落', '堕落', '女武神',
  '黑暗', '龍', '龙', '霸瞳天星', '阿斯特賴亞', '阿斯特赖亚', '嚮導幼君', '向导幼君',
  '黃泉鯨命', '黄泉鲸命', '鬼面佛心', '星素',
])
const FORM_ROLEPLAY_LABELS = new Set([
  '大江戶', '大江户', '魔法少女', '灰姑娘', '舞台', '天使', '工作服',
  '怪盜', '怪盗', '海盜', '海盗', '咖啡廳', '咖啡厅', '探險家', '探险家',
  '指揮官', '指挥官', '術士', '术士', '兔女郎', '修女',
])
let galleryFormsCache = null
let indexedFormLabels = null

function formCategoryOfLabel(label) {
  if (FORM_BASE_LABELS.has(label)) return 'base'
  if (FORM_SWIM_LABELS.has(label)) return 'swim'
  if (FORM_FESTIVAL_LABELS.has(label)) return 'festival'
  if (FORM_ROLEPLAY_LABELS.has(label)) return 'roleplay'
  if (FORM_SPECIAL_LABELS.has(label)) return 'special'
  return 'other'
}

function indexedFormCategory(id) {
  if (!indexedFormLabels) {
    indexedFormLabels = new Map()
    try {
      const data = JSON.parse(fs.readFileSync(CHARACTER_INDEX_FILE, 'utf8'))
      for (const character of data.characters || []) {
        for (const form of character.forms || []) {
          if (form && typeof form.id === 'string') indexedFormLabels.set(form.id, form.zh || '')
        }
      }
    } catch {
      /* index unavailable: leave the fallback empty */
    }
  }
  return formCategoryOfLabel(indexedFormLabels.get(id) || '')
}

/** 从 GUILD 档案的图鉴小节读取每张卡面的形态标签，按需求归成六类；self 不落在卡面上，只表示所选角色自己的图鉴。结果缓存。 */
export function galleryForms() {
  if (galleryFormsCache) return galleryFormsCache
  const forms = Object.create(null)
  try {
    for (const file of fs.readdirSync(LORE_DIR)) {
      if (!/^GUILD-.*.md$/.test(file)) continue
      const text = fs.readFileSync(path.join(LORE_DIR, file), 'utf8')
      const re = /!\[[^\]]*\]\(assets\/unit-form-looks\/([A-Za-z0-9_-]+)\.jpg\)/g
      let match
      while ((match = re.exec(text))) {
        const id = match[1]
        const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 2000)
        const beforeNext = tail.split(/!\[[^\]]*\]\(assets\/unit-form-looks\//)[0]
        const bold = beforeNext.match(/\*\*([^*\n]{1,40})\*\*/)
        const label = bold ? bold[1].trim() : ''
        if (!forms[id] || (label && forms[id] === 'other')) forms[id] = formCategoryOfLabel(label)
      }
    }
  } catch {
    /* 档案缺失时全部落到 other */
  }
  // Some cards have no bold form label after the image (130201 / 136901);
  // fall back to the character index so they are not dumped into "other".
  for (const id of Object.keys(forms)) {
    if (forms[id] !== 'other') continue
    const indexed = indexedFormCategory(id)
    if (indexed !== 'other') forms[id] = indexed
  }
  // The GUILD archives are authoring material and are not shipped with the
  // plugin.  Fill every remaining form from the character index so the theme
  // rotation still has every category in a clean install.
  try {
    const data = JSON.parse(fs.readFileSync(CHARACTER_INDEX_FILE, 'utf8'))
    for (const character of data.characters || []) {
      for (const form of character.forms || []) {
        if (!form || typeof form.id !== 'string' || forms[form.id]) continue
        forms[form.id] = formCategoryOfLabel(form.zh || '')
      }
    }
  } catch {
    /* index unavailable: keep the GUILD-derived map */
  }
  forms['140301'] = 'base'
  // 组合卡没有独立的 character-index 角色行时按本体卡算（m118047：未分给角色的卡面一律不进图鉴）
  forms['170201'] = 'base'
  forms['180801'] = 'base'
  forms['181101'] = 'base'
  // NPC 卡面（密涅瓦 / 幸雨澄花）不归任何角色，不进图鉴背景
  delete forms['minerva']
  delete forms['sumika']
  delete forms['sumika-capsule']
  galleryFormsCache = forms
  return forms
}
const ARCHIVE_PATH_TOKEN = '{{ARCHIVE_PATH}}'

/** 全部已登记角色：默认正文、主题色板与档案仍按这份表走 */
export const CHARACTER_IDS = ["ameth","tia","kokkoro","neneka","houou","kyaru","kyouka","saren","miyako","pecko","mahiru","yui","u140901","u135501","u103201","u129601","u136001","u102301","u107101","u118001","u126401","u129001","u134001","u130201","u133001","u100101","u104701","u106901","u134901","u101701","karin","u101401","u102101","u130901","u106801","u125801","u105201","u127701","u140401","u136901","u126501","u103301","u104301","u100501","u133601","u106101","u136201","u123301","u118601","u129701","u126101","u126001","u100301","u102601","u101101","u135901","u106401","u135601","u103801","u104901","u102501","u103701","u133101","u130101","u127801","u130001","u103401","u135801","u100601","u100901","u104001","u106301","u105501","u110901","u104201","u110801","u109901","u102701","u101201","u106701","u104401","u106601","u101801","u106501","u104501","u111401","u104801","u102001","u105001","u101501","u100401","u105101","u101301","u103001","u102901","u109801","u109701","u105601","u103101","u101601","u104601","u105401","u122301","u102201","u100801","u111001","u132401","u105701","u132301","u105301","u132501","u141001","u141101","u141201"]

/** 当前开放的角色：111 名已登记角色全部开放；保留独立数组，便于以后按需收窄 */
export const SELECTABLE_CHARACTER_IDS = CHARACTER_IDS.slice()

/** 偶遇池：只从当前开放的角色里抽；抽取时排除当前角色和显式目标。 */

/** 配置里的角色 id：只认已登记的角色，其余一律回落到爱梅斯 */
function characterOf(config) {
  const id = config && config.character
  return SELECTABLE_CHARACTER_IDS.includes(id) ? id : 'ameth'
}

/** 会话覆盖表只保留已登记的角色；坏数据不参与读取，也不会写回 */
function normalizeSessionCharacters(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw)) {
    if (typeof key !== 'string' || !key || key.length > 200) continue
    if (SELECTABLE_CHARACTER_IDS.includes(raw[key])) out[key] = raw[key]
  }
  return out
}

/** 这个会话显式选的角色；没有覆盖时返回 null，由 sessionCharacterOf 回落全局 */
export function sessionCharacterOverride(config, sessionKey) {
  const key = normalizeSessionKey(sessionKey)
  const map = config && config.sessionCharacters
  const id = map && typeof map === 'object' ? map[key] : null
  return SELECTABLE_CHARACTER_IDS.includes(id) ? id : null
}

/** 当前会话实际使用的角色：会话覆盖优先，否则跟随全局 */
export function sessionCharacterOf(config, sessionKey) {
  return sessionCharacterOverride(config, sessionKey) || characterOf(config)
}

function avatarManifest() {
  if (avatarManifestCache) return avatarManifestCache
  try {
    avatarManifestCache = JSON.parse(fs.readFileSync(AVATAR_MANIFEST_FILE, 'utf8')) || {}
  } catch {
    avatarManifestCache = {}
  }
  return avatarManifestCache
}

/** 一个角色可选的头像；素材缺失的角色返回空表，前端据此隐藏头像位 */
export function avatarOptions(characterId) {
  const list = avatarManifest()[characterId]
  if (!Array.isArray(list)) return []
  return list.filter((item) => item && typeof item.icon === 'string' && /^[A-Za-z0-9_-]+$/.test(item.icon)).map((item) => ({ icon: item.icon, zh: item.zh || '', en: item.en || '' }))
}

/** 头像选择表只保留已登记的角色和该角色真实存在的图标 */
function normalizeAvatarSelections(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw)) {
    if (!SELECTABLE_CHARACTER_IDS.includes(key)) continue
    const icon = raw[key]
    if (typeof icon !== 'string') continue
    if (avatarOptions(key).some((item) => item.icon === icon)) out[key] = icon
  }
  return out
}

/** 现在该用哪张头像：选过且还在就用选的，否则回落到第一张；没有素材返回空串 */
export function avatarIconOf(config, characterId) {
  const options = avatarOptions(characterId)
  if (!options.length) return ''
  const picked = config && config.avatarSelections ? config.avatarSelections[characterId] : ''
  return typeof picked === 'string' && options.some((item) => item.icon === picked) ? picked : options[0].icon
}

/** 会话表只保留合法的会话 id 和布尔值；坏数据不参与读取，也不会写回 */
function normalizeSessionFlags(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw)) {
    if (typeof key !== 'string' || !key || key.length > 200) continue
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  return out
}

/** 这个会话是否把对话对象当成佑树；没有覆盖时返回 null，由调用方回落全局 */
export function sessionAsYuukiOverride(config, sessionKey) {
  const key = normalizeSessionKey(sessionKey)
  const map = config && config.sessionAsYuuki
  const value = map && typeof map === 'object' ? map[key] : null
  return typeof value === 'boolean' ? value : null
}

/** 当前会话实际使用的佑树判定：会话覆盖优先，否则跟随全局 */
export function sessionAsYuukiOf(config, sessionKey) {
  const override = sessionAsYuukiOverride(config, sessionKey)
  return override === null ? !!(config && config.asYuuki) : override
}

/** 三档设定等级：short 是旧名，按 standard 处理 */
function modeValueOf(raw) {
  if (raw === 'full' || raw === 'standard' || raw === 'archive') return raw
  if (raw === 'short') return 'standard'
  return null
}

/** 会话等级表只保留合法的会话 id 和三档值；坏数据不参与读取，也不会写回 */
function normalizeSessionModes(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw)) {
    if (typeof key !== 'string' || !key || key.length > 200) continue
    const mode = modeValueOf(raw[key])
    if (mode) out[key] = mode
  }
  return out
}

/** 这个会话显式选的设定等级；没有覆盖时返回 null，由 sessionModeOf 回落全局 */
export function sessionModeOverride(config, sessionKey) {
  const key = normalizeSessionKey(sessionKey)
  const map = config && config.sessionModes
  const value = map && typeof map === 'object' ? map[key] : null
  return modeValueOf(value)
}

/** 当前会话实际使用的设定等级：会话覆盖优先，否则跟随全局 */
export function sessionModeOf(config, sessionKey) {
  return sessionModeOverride(config, sessionKey) || modeValueOf(config && config.mode) || 'full'
}

/** 内置默认正文丢失时的最小占位——不替角色编性格 */
function placeholderPersona(id) {
  const meta = CHARACTER_META[id]
  const label = meta ? meta.name : id
  return [
    '你是' + label + '——《公主连结！Re:Dive》的角色。',
    '',
    '【兜底】默认正文没找到。先只用第一人称「我」，按这个角色的身份与语气说话；不确定的事不要编。',
  ].join('\n')
}

/** 角色元数据：显示名、三档文件、材料档案 */
const CHARACTER_META = {
  ameth: {
    name: '爱梅斯',
    nameEn: 'Ameth',
    dataFile: ARCHIVE_DATA_FILE,
    files: {
      full: path.join(STATE_DIR, 'persona-ameth.md'),
      standard: path.join(STATE_DIR, 'persona-ameth-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ameth-archive.md'),
    },
  },
  tia: {
    name: '缇雅',
    nameEn: 'Tia',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Tia.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-tia.md'),
      standard: path.join(STATE_DIR, 'persona-tia-standard.md'),
      archive: path.join(STATE_DIR, 'persona-tia-archive.md'),
    },
  },
  kokkoro: {
    name: '可可萝',
    nameEn: 'Kokkoro',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Kokkoro.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-kokkoro.md'),
      standard: path.join(STATE_DIR, 'persona-kokkoro-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kokkoro-archive.md'),
    },
  },
  neneka: {
    name: '似似花',
    nameEn: 'Neneka',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Neneka.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-neneka.md'),
      standard: path.join(STATE_DIR, 'persona-neneka-standard.md'),
      archive: path.join(STATE_DIR, 'persona-neneka-archive.md'),
    },
  },
  houou: {
    name: '凤凰',
    nameEn: 'Houou',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Houou.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-houou.md'),
      standard: path.join(STATE_DIR, 'persona-houou-standard.md'),
      archive: path.join(STATE_DIR, 'persona-houou-archive.md'),
    },
  },
  kyaru: {
    name: '凯露',
    nameEn: 'Kyaru',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Kyaru.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-kyaru.md'),
      standard: path.join(STATE_DIR, 'persona-kyaru-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kyaru-archive.md'),
    },
  },
  kyouka: {
    name: '镜华',
    nameEn: 'Kyouka',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Kyouka.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-kyouka.md'),
      standard: path.join(STATE_DIR, 'persona-kyouka-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kyouka-archive.md'),
    },
  },
  saren: {
    name: '咲恋',
    nameEn: 'Saren',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Saren.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-saren.md'),
      standard: path.join(STATE_DIR, 'persona-saren-standard.md'),
      archive: path.join(STATE_DIR, 'persona-saren-archive.md'),
    },
  },
  miyako: {
    name: '宫子',
    nameEn: 'Miyako',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Miyako.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-miyako.md'),
      standard: path.join(STATE_DIR, 'persona-miyako-standard.md'),
      archive: path.join(STATE_DIR, 'persona-miyako-archive.md'),
    },
  },
  pecko: {
    name: '佩可莉姆',
    nameEn: 'Pecorine',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Pecko.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-pecorine.md'),
      standard: path.join(STATE_DIR, 'persona-pecorine-standard.md'),
      archive: path.join(STATE_DIR, 'persona-pecorine-archive.md'),
    },
  },
  mahiru: {
    name: '真步',
    nameEn: 'Maho',
    // 真步没有自己的 Charactor 档案；Charactor-Mahiru.md 是真阳的，不能借来当她的档案。
    files: {
      full: path.join(STATE_DIR, 'persona-maho.md'),
      standard: path.join(STATE_DIR, 'persona-maho-standard.md'),
      archive: path.join(STATE_DIR, 'persona-maho-archive.md'),
    },
  },
  yui: {
    name: '优衣',
    nameEn: 'Yui',
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Yui.md'),
    files: {
      full: path.join(STATE_DIR, 'persona-yui.md'),
      standard: path.join(STATE_DIR, 'persona-yui-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yui-archive.md'),
    },
  },
}

Object.assign(CHARACTER_META, {
  "u140901": {
    name: "阿格莱雅",
    nameEn: "Aglaia",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Aglaia.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-aglaia.md'),
      standard: path.join(STATE_DIR, 'persona-aglaia-standard.md'),
      archive: path.join(STATE_DIR, 'persona-aglaia-archive.md'),
    },
  },
  "u135501": {
    name: "艾伊拉",
    nameEn: "Aira",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Aira.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-aira.md'),
      standard: path.join(STATE_DIR, 'persona-aira-standard.md'),
      archive: path.join(STATE_DIR, 'persona-aira-archive.md'),
    },
  },
  "u103201": {
    name: "秋乃",
    nameEn: "Akino",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Akino.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-akino.md'),
      standard: path.join(STATE_DIR, 'persona-akino-standard.md'),
      archive: path.join(STATE_DIR, 'persona-akino-archive.md'),
    },
  },
  "u129601": {
    name: "银莲",
    nameEn: "Anemone",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Anemone.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-anemone.md'),
      standard: path.join(STATE_DIR, 'persona-anemone-standard.md'),
      archive: path.join(STATE_DIR, 'persona-anemone-archive.md'),
    },
  },
  "u136001": {
    name: "阿拉克涅",
    nameEn: "Arachne",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Arachne.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-arachne.md'),
      standard: path.join(STATE_DIR, 'persona-arachne-standard.md'),
      archive: path.join(STATE_DIR, 'persona-arachne-archive.md'),
    },
  },
  "u102301": {
    name: "绫音",
    nameEn: "Ayane",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Ayane.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-ayane.md'),
      standard: path.join(STATE_DIR, 'persona-ayane-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ayane-archive.md'),
    },
  },
  "u107101": {
    name: "克莉丝提娜",
    nameEn: "Christina",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Christina.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-christina.md'),
      standard: path.join(STATE_DIR, 'persona-christina-standard.md'),
      archive: path.join(STATE_DIR, 'persona-christina-archive.md'),
    },
  },
  "u118001": {
    name: "克蕾琪塔",
    nameEn: "Creditta",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Creditta.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-creditta-cash.md'),
      standard: path.join(STATE_DIR, 'persona-creditta-cash-standard.md'),
      archive: path.join(STATE_DIR, 'persona-creditta-cash-archive.md'),
    },
  },
  "u126401": {
    name: "克萝茜",
    nameEn: "Croce",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Croce.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-croce.md'),
      standard: path.join(STATE_DIR, 'persona-croce-standard.md'),
      archive: path.join(STATE_DIR, 'persona-croce-archive.md'),
    },
  },
  "u129001": {
    name: "厄里斯",
    nameEn: "Eris",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Eris.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-eris.md'),
      standard: path.join(STATE_DIR, 'persona-eris-standard.md'),
      archive: path.join(STATE_DIR, 'persona-eris-archive.md'),
    },
  },
  "u134001": {
    name: "菲欧",
    nameEn: "Fio",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Fio.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-fio.md'),
      standard: path.join(STATE_DIR, 'persona-fio-standard.md'),
      archive: path.join(STATE_DIR, 'persona-fio-archive.md'),
    },
  },
  "u130201": {
    name: "吹雪",
    nameEn: "Fubuki",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Fubuki.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-fubuki.md'),
      standard: path.join(STATE_DIR, 'persona-fubuki-standard.md'),
      archive: path.join(STATE_DIR, 'persona-fubuki-archive.md'),
    },
  },
  "u133001": {
    name: "格蕾斯",
    nameEn: "Grace",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Grace.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-grace.md'),
      standard: path.join(STATE_DIR, 'persona-grace-standard.md'),
      archive: path.join(STATE_DIR, 'persona-grace-archive.md'),
    },
  },
  "u100101": {
    name: "日和莉",
    nameEn: "Hiyori",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Hiyori.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-hiyori.md'),
      standard: path.join(STATE_DIR, 'persona-hiyori-standard.md'),
      archive: path.join(STATE_DIR, 'persona-hiyori-archive.md'),
    },
  },
  "u104701": {
    name: "纯",
    nameEn: "Jun",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Jun.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-jun.md'),
      standard: path.join(STATE_DIR, 'persona-jun-standard.md'),
      archive: path.join(STATE_DIR, 'persona-jun-archive.md'),
    },
  },
  "u106901": {
    name: "霸瞳皇帝",
    nameEn: "Kaiser Insight",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kaiser.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kaiser-insight.md'),
      standard: path.join(STATE_DIR, 'persona-kaiser-insight-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kaiser-insight-archive.md'),
    },
  },
  "u134901": {
    name: "卡侬",
    nameEn: "Kanon",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kanon.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kanon.md'),
      standard: path.join(STATE_DIR, 'persona-kanon-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kanon-archive.md'),
    },
  },
  "u101701": {
    name: "香织",
    nameEn: "Kaori",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kaori.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kaori.md'),
      standard: path.join(STATE_DIR, 'persona-kaori-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kaori-archive.md'),
    },
  },
  "karin": {
    name: "花凛",
    nameEn: "Karin",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Karin.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-karin.md'),
      standard: path.join(STATE_DIR, 'persona-karin-standard.md'),
      archive: path.join(STATE_DIR, 'persona-karin-archive.md'),
    },
  },
  "u101401": {
    name: "香澄",
    nameEn: "Kasumi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kasumi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kasumi.md'),
      standard: path.join(STATE_DIR, 'persona-kasumi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kasumi-archive.md'),
    },
  },
  "u102101": {
    name: "胡桃",
    nameEn: "Kurumi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kurumi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kurumi.md'),
      standard: path.join(STATE_DIR, 'persona-kurumi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kurumi-archive.md'),
    },
  },
  "u130901": {
    name: "库露露",
    nameEn: "Kururu",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kururu.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kururu.md'),
      standard: path.join(STATE_DIR, 'persona-kururu-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kururu-archive.md'),
    },
  },
  "u106801": {
    name: "菈比莉斯塔",
    nameEn: "Labyrista",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Labyrista.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-labyrista.md'),
      standard: path.join(STATE_DIR, 'persona-labyrista-standard.md'),
      archive: path.join(STATE_DIR, 'persona-labyrista-archive.md'),
    },
  },
  "u125801": {
    name: "莉莉（堕天使）",
    nameEn: "Riri (Fallen)",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Lily.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-lily.md'),
      standard: path.join(STATE_DIR, 'persona-lily-standard.md'),
      archive: path.join(STATE_DIR, 'persona-lily-archive.md'),
    },
  },
  "u105201": {
    name: "莉玛",
    nameEn: "Rima",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Lima.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-rima.md'),
      standard: path.join(STATE_DIR, 'persona-rima-standard.md'),
      archive: path.join(STATE_DIR, 'persona-rima-archive.md'),
    },
  },
  "u127701": {
    name: "琳德",
    nameEn: "Lind",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Lind.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-lind.md'),
      standard: path.join(STATE_DIR, 'persona-lind-standard.md'),
      archive: path.join(STATE_DIR, 'persona-lind-archive.md'),
    },
  },
  "u140401": {
    name: "黎萨",
    nameEn: "Liza",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Liza.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-liza.md'),
      standard: path.join(STATE_DIR, 'persona-liza-standard.md'),
      archive: path.join(STATE_DIR, 'persona-liza-archive.md'),
    },
  },
  "u136901": {
    name: "璐璐伊",
    nameEn: "Lului",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Lului.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-lului.md'),
      standard: path.join(STATE_DIR, 'persona-lului-standard.md'),
      archive: path.join(STATE_DIR, 'persona-lului-archive.md'),
    },
  },
  "u126501": {
    name: "莱拉耶尔",
    nameEn: "Lyrael",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Lyrael.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-lyrael.md'),
      standard: path.join(STATE_DIR, 'persona-lyrael-standard.md'),
      archive: path.join(STATE_DIR, 'persona-lyrael-archive.md'),
    },
  },
  "u103301": {
    name: "真阳",
    nameEn: "Mahiru",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Mahiru.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-mahiru.md'),
      standard: path.join(STATE_DIR, 'persona-mahiru-standard.md'),
      archive: path.join(STATE_DIR, 'persona-mahiru-archive.md'),
    },
  },
  "u104301": {
    name: "真琴",
    nameEn: "Makoto",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Makoto.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-makoto.md'),
      standard: path.join(STATE_DIR, 'persona-makoto-standard.md'),
      archive: path.join(STATE_DIR, 'persona-makoto-archive.md'),
    },
  },
  "u100501": {
    name: "茉莉",
    nameEn: "Matsuri",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Matsuri.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-matsuri.md'),
      standard: path.join(STATE_DIR, 'persona-matsuri-standard.md'),
      archive: path.join(STATE_DIR, 'persona-matsuri-archive.md'),
    },
  },
  "u133601": {
    name: "美杜莎",
    nameEn: "Medusa",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Medusa.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-medusa.md'),
      standard: path.join(STATE_DIR, 'persona-medusa-standard.md'),
      archive: path.join(STATE_DIR, 'persona-medusa-archive.md'),
    },
  },
  "u106101": {
    name: "矛依未",
    nameEn: "Muimi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Muimi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-muimi.md'),
      standard: path.join(STATE_DIR, 'persona-muimi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-muimi-archive.md'),
    },
  },
  "u136201": {
    name: "娜娜",
    nameEn: "Nana",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Nana.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-nana.md'),
      standard: path.join(STATE_DIR, 'persona-nana-standard.md'),
      archive: path.join(STATE_DIR, 'persona-nana-archive.md'),
    },
  },
  "u123301": {
    name: "涅亚",
    nameEn: "Nea",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Nea.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-nea.md'),
      standard: path.join(STATE_DIR, 'persona-nea-standard.md'),
      archive: path.join(STATE_DIR, 'persona-nea-archive.md'),
    },
  },
  "u118601": {
    name: "涅比亚",
    nameEn: "Nebia",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Nebia.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-nebia.md'),
      standard: path.join(STATE_DIR, 'persona-nebia-standard.md'),
      archive: path.join(STATE_DIR, 'persona-nebia-archive.md'),
    },
  },
  "u129701": {
    name: "涅妃＝涅菈",
    nameEn: "Nefi Nera",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Nephi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-nephi-nela.md'),
      standard: path.join(STATE_DIR, 'persona-nephi-nela-standard.md'),
      archive: path.join(STATE_DIR, 'persona-nephi-nela-archive.md'),
    },
  },
  "u126101": {
    name: "普雷西娅（堕天使）",
    nameEn: "Fallen Precia",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Precia.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-precia.md'),
      standard: path.join(STATE_DIR, 'persona-precia-standard.md'),
      archive: path.join(STATE_DIR, 'persona-precia-archive.md'),
    },
  },
  "u126001": {
    name: "可璃亚（堕天使）",
    nameEn: "Fallen Quria",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Qlaria.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-fallen-quria.md'),
      standard: path.join(STATE_DIR, 'persona-fallen-quria-standard.md'),
      archive: path.join(STATE_DIR, 'persona-fallen-quria-archive.md'),
    },
  },
  "u100301": {
    name: "怜",
    nameEn: "Rei",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Rei.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-rei.md'),
      standard: path.join(STATE_DIR, 'persona-rei-standard.md'),
      archive: path.join(STATE_DIR, 'persona-rei-archive.md'),
    },
  },
  "u102601": {
    name: "铃",
    nameEn: "Rin",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Rin.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-rin.md'),
      standard: path.join(STATE_DIR, 'persona-rin-standard.md'),
      archive: path.join(STATE_DIR, 'persona-rin-archive.md'),
    },
  },
  "u101101": {
    name: "璃乃",
    nameEn: "Rino",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Rino.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-rino.md'),
      standard: path.join(STATE_DIR, 'persona-rino-standard.md'),
      archive: path.join(STATE_DIR, 'persona-rino-archive.md'),
    },
  },
  "u135901": {
    name: "沙月",
    nameEn: "Satsuki",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Satsuki.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-satsuki.md'),
      standard: path.join(STATE_DIR, 'persona-satsuki-standard.md'),
      archive: path.join(STATE_DIR, 'persona-satsuki-archive.md'),
    },
  },
  "u106401": {
    name: "雪菲",
    nameEn: "Shefi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Shefi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-shefi.md'),
      standard: path.join(STATE_DIR, 'persona-shefi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-shefi-archive.md'),
    },
  },
  "u135601": {
    name: "志那都",
    nameEn: "Shinatsu",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Shinatsu.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-shinatsu.md'),
      standard: path.join(STATE_DIR, 'persona-shinatsu-standard.md'),
      archive: path.join(STATE_DIR, 'persona-shinatsu-archive.md'),
    },
  },
  "u103801": {
    name: "栞",
    nameEn: "Shiori",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Shiori.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-shiori.md'),
      standard: path.join(STATE_DIR, 'persona-shiori-standard.md'),
      archive: path.join(STATE_DIR, 'persona-shiori-archive.md'),
    },
  },
  "u104901": {
    name: "静流",
    nameEn: "Shizuru",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Shizuru.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-shizuru.md'),
      standard: path.join(STATE_DIR, 'persona-shizuru-standard.md'),
      archive: path.join(STATE_DIR, 'persona-shizuru-archive.md'),
    },
  },
  "u102501": {
    name: "铃莓",
    nameEn: "Suzume",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Suzume.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-suzume.md'),
      standard: path.join(STATE_DIR, 'persona-suzume-standard.md'),
      archive: path.join(STATE_DIR, 'persona-suzume-archive.md'),
    },
  },
  "u103701": {
    name: "智",
    nameEn: "Tomo",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Tomo.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-tomo.md'),
      standard: path.join(STATE_DIR, 'persona-tomo-standard.md'),
      archive: path.join(STATE_DIR, 'persona-tomo-archive.md'),
    },
  },
  "u133101": {
    name: "薇奥莉特",
    nameEn: "Violet",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Violet.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-violet.md'),
      standard: path.join(STATE_DIR, 'persona-violet-standard.md'),
      archive: path.join(STATE_DIR, 'persona-violet-archive.md'),
    },
  },
  "u130101": {
    name: "若菜",
    nameEn: "Wakana",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Wakana.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-wakana.md'),
      standard: path.join(STATE_DIR, 'persona-wakana-standard.md'),
      archive: path.join(STATE_DIR, 'persona-wakana-archive.md'),
    },
  },
  "u127801": {
    name: "维尔姆",
    nameEn: "Wurm",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Wurm.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-wurm.md'),
      standard: path.join(STATE_DIR, 'persona-wurm-standard.md'),
      archive: path.join(STATE_DIR, 'persona-wurm-archive.md'),
    },
  },
  "u130001": {
    name: "大和",
    nameEn: "Yamato",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Yamato.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-yamato.md'),
      standard: path.join(STATE_DIR, 'persona-yamato-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yamato-archive.md'),
    },
  },
  "u103401": {
    name: "由加莉",
    nameEn: "Yukari",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Yukari.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-yukari.md'),
      standard: path.join(STATE_DIR, 'persona-yukari-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yukari-archive.md'),
    },
  },
  "u135801": {
    name: "雪乃",
    nameEn: "Yukino",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Yukino.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-yukino.md'),
      standard: path.join(STATE_DIR, 'persona-yukino-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yukino-archive.md'),
    },
  },
  "u100601": {
    name: "茜里",
    nameEn: "Akari",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Akari.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-akari.md'),
      standard: path.join(STATE_DIR, 'persona-akari-standard.md'),
      archive: path.join(STATE_DIR, 'persona-akari-archive.md'),
    },
  },
  "u100901": {
    name: "杏奈",
    nameEn: "Anna",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Anna.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-anna.md'),
      standard: path.join(STATE_DIR, 'persona-anna-standard.md'),
      archive: path.join(STATE_DIR, 'persona-anna-archive.md'),
    },
  },
  "u104001": {
    name: "碧",
    nameEn: "Aoi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Aoi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-aoi.md'),
      standard: path.join(STATE_DIR, 'persona-aoi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-aoi-archive.md'),
    },
  },
  "u106301": {
    name: "亚里莎",
    nameEn: "Arisa",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Arisa.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-arisa.md'),
      standard: path.join(STATE_DIR, 'persona-arisa-standard.md'),
      archive: path.join(STATE_DIR, 'persona-arisa-archive.md'),
    },
  },
  "u105501": {
    name: "步美",
    nameEn: "Ayumi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Ayumi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-ayumi.md'),
      standard: path.join(STATE_DIR, 'persona-ayumi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ayumi-archive.md'),
    },
  },
  "u110901": {
    name: "千爱瑠",
    nameEn: "Chieru",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Chieru.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-chieru.md'),
      standard: path.join(STATE_DIR, 'persona-chieru-standard.md'),
      archive: path.join(STATE_DIR, 'persona-chieru-archive.md'),
    },
  },
  "u104201": {
    name: "千歌",
    nameEn: "Chika",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Chika.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-chika.md'),
      standard: path.join(STATE_DIR, 'persona-chika-standard.md'),
      archive: path.join(STATE_DIR, 'persona-chika-archive.md'),
    },
  },
  "u110801": {
    name: "克罗依",
    nameEn: "Chloe",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Chloe.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-chloe.md'),
      standard: path.join(STATE_DIR, 'persona-chloe-standard.md'),
      archive: path.join(STATE_DIR, 'persona-chloe-archive.md'),
    },
  },
  "u109901": {
    name: "爱蜜莉雅",
    nameEn: "Emilia",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Emilia.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-emilia.md'),
      standard: path.join(STATE_DIR, 'persona-emilia-standard.md'),
      archive: path.join(STATE_DIR, 'persona-emilia-archive.md'),
    },
  },
  "u102701": {
    name: "惠理子",
    nameEn: "Eriko",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Eriko.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-eriko.md'),
      standard: path.join(STATE_DIR, 'persona-eriko-standard.md'),
      archive: path.join(STATE_DIR, 'persona-eriko-archive.md'),
    },
  },
  "u101201": {
    name: "初音",
    nameEn: "Hatsune",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Hatsune.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-hatsune.md'),
      standard: path.join(STATE_DIR, 'persona-hatsune-standard.md'),
      archive: path.join(STATE_DIR, 'persona-hatsune-archive.md'),
    },
  },
  "u106701": {
    name: "帆稀",
    nameEn: "Homare",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Homare.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-homare.md'),
      standard: path.join(STATE_DIR, 'persona-homare-standard.md'),
      archive: path.join(STATE_DIR, 'persona-homare-archive.md'),
    },
  },
  "u104401": {
    name: "伊莉亚",
    nameEn: "Ilya",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Ilya.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-ilya.md'),
      standard: path.join(STATE_DIR, 'persona-ilya-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ilya-archive.md'),
    },
  },
  "u106601": {
    name: "祈梨",
    nameEn: "Inori",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Inori.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-inori.md'),
      standard: path.join(STATE_DIR, 'persona-inori-standard.md'),
      archive: path.join(STATE_DIR, 'persona-inori-archive.md'),
    },
  },
  "u101801": {
    name: "伊绪",
    nameEn: "Io",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Io.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-io.md'),
      standard: path.join(STATE_DIR, 'persona-io-standard.md'),
      archive: path.join(STATE_DIR, 'persona-io-archive.md'),
    },
  },
  "u106501": {
    name: "嘉夜",
    nameEn: "Kaya",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kaya.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kaya.md'),
      standard: path.join(STATE_DIR, 'persona-kaya-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kaya-archive.md'),
    },
  },
  "u104501": {
    name: "空花",
    nameEn: "Kuuka",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Kuuka.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-kuuka.md'),
      standard: path.join(STATE_DIR, 'persona-kuuka-standard.md'),
      archive: path.join(STATE_DIR, 'persona-kuuka-archive.md'),
    },
  },
  "u111401": {
    name: "露娜",
    nameEn: "Luna",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Luna.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-luna.md'),
      standard: path.join(STATE_DIR, 'persona-luna-standard.md'),
      archive: path.join(STATE_DIR, 'persona-luna-archive.md'),
    },
  },
  "u104801": {
    name: "美冬",
    nameEn: "Mifuyu",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Mifuyu.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-mifuyu.md'),
      standard: path.join(STATE_DIR, 'persona-mifuyu-standard.md'),
      archive: path.join(STATE_DIR, 'persona-mifuyu-archive.md'),
    },
  },
  "u102001": {
    name: "美美",
    nameEn: "Mimi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Mimi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-mimi.md'),
      standard: path.join(STATE_DIR, 'persona-mimi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-mimi-archive.md'),
    },
  },
  "u105001": {
    name: "美咲",
    nameEn: "Misaki",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Misaki.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-misaki.md'),
      standard: path.join(STATE_DIR, 'persona-misaki-standard.md'),
      archive: path.join(STATE_DIR, 'persona-misaki-archive.md'),
    },
  },
  "u101501": {
    name: "美里",
    nameEn: "Misato",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Misato.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-misato.md'),
      standard: path.join(STATE_DIR, 'persona-misato-standard.md'),
      archive: path.join(STATE_DIR, 'persona-misato-archive.md'),
    },
  },
  "u100401": {
    name: "未奏希",
    nameEn: "Misogi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Misogi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-misogi.md'),
      standard: path.join(STATE_DIR, 'persona-misogi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-misogi-archive.md'),
    },
  },
  "u105101": {
    name: "深月",
    nameEn: "Mitsuki",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Mitsuki.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-mitsuki.md'),
      standard: path.join(STATE_DIR, 'persona-mitsuki-standard.md'),
      archive: path.join(STATE_DIR, 'persona-mitsuki-archive.md'),
    },
  },
  "u101301": {
    name: "七七香",
    nameEn: "Nanaka",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Nanaka.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-nanaka.md'),
      standard: path.join(STATE_DIR, 'persona-nanaka-standard.md'),
      archive: path.join(STATE_DIR, 'persona-nanaka-archive.md'),
    },
  },
  "u103001": {
    name: "妮侬",
    nameEn: "Ninon",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Ninon.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-ninon.md'),
      standard: path.join(STATE_DIR, 'persona-ninon-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ninon-archive.md'),
    },
  },
  "u102901": {
    name: "望",
    nameEn: "Nozomi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Nozomi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-nozomi.md'),
      standard: path.join(STATE_DIR, 'persona-nozomi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-nozomi-archive.md'),
    },
  },
  "u109801": {
    name: "拉姆",
    nameEn: "Ram",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Ram.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-ram.md'),
      standard: path.join(STATE_DIR, 'persona-ram-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ram-archive.md'),
    },
  },
  "u109701": {
    name: "雷姆",
    nameEn: "Rem",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Rem.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-rem.md'),
      standard: path.join(STATE_DIR, 'persona-rem-standard.md'),
      archive: path.join(STATE_DIR, 'persona-rem-archive.md'),
    },
  },
  "u105601": {
    name: "流夏",
    nameEn: "Ruka",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Ruka.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-ruka.md'),
      standard: path.join(STATE_DIR, 'persona-ruka-standard.md'),
      archive: path.join(STATE_DIR, 'persona-ruka-archive.md'),
    },
  },
  "u103101": {
    name: "忍",
    nameEn: "Shinobu",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Shinobu.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-shinobu.md'),
      standard: path.join(STATE_DIR, 'persona-shinobu-standard.md'),
      archive: path.join(STATE_DIR, 'persona-shinobu-archive.md'),
    },
  },
  "u101601": {
    name: "铃奈",
    nameEn: "Suzuna",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Suzuna.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-suzuna.md'),
      standard: path.join(STATE_DIR, 'persona-suzuna-standard.md'),
      archive: path.join(STATE_DIR, 'persona-suzuna-archive.md'),
    },
  },
  "u104601": {
    name: "珠希",
    nameEn: "Tamaki",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Tamaki.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-tamaki.md'),
      standard: path.join(STATE_DIR, 'persona-tamaki-standard.md'),
      archive: path.join(STATE_DIR, 'persona-tamaki-archive.md'),
    },
  },
  "u105401": {
    name: "纺希",
    nameEn: "Tsumugi",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Tsumugi.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-tsumugi.md'),
      standard: path.join(STATE_DIR, 'persona-tsumugi-standard.md'),
      archive: path.join(STATE_DIR, 'persona-tsumugi-archive.md'),
    },
  },
  "u122301": {
    name: "斑比",
    nameEn: "Vampy",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Vampy.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-vampy.md'),
      standard: path.join(STATE_DIR, 'persona-vampy-standard.md'),
      archive: path.join(STATE_DIR, 'persona-vampy-archive.md'),
    },
  },
  "u102201": {
    name: "依里",
    nameEn: "Yori",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Yori.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-yori.md'),
      standard: path.join(STATE_DIR, 'persona-yori-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yori-archive.md'),
    },
  },
  "u100801": {
    name: "雪",
    nameEn: "Yuki",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Yuki.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-yuki.md'),
      standard: path.join(STATE_DIR, 'persona-yuki-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yuki-archive.md'),
    },
  },
  "u111001": {
    name: "优妮",
    nameEn: "Yuni",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Yuni.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-yuni.md'),
      standard: path.join(STATE_DIR, 'persona-yuni-standard.md'),
      archive: path.join(STATE_DIR, 'persona-yuni-archive.md'),
    },
  },
  "u132401": {
    name: "彩羽",
    nameEn: "Iroha",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Iroha.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-iroha.md'),
      standard: path.join(STATE_DIR, 'persona-iroha-standard.md'),
      archive: path.join(STATE_DIR, 'persona-iroha-archive.md'),
    },
  },
  "u105701": {
    name: "姬塔",
    nameEn: "Djeeta",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Jita.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-djeeta.md'),
      standard: path.join(STATE_DIR, 'persona-djeeta-standard.md'),
      archive: path.join(STATE_DIR, 'persona-djeeta-archive.md'),
    },
  },
  "u132301": {
    name: "露易丝玛丽",
    nameEn: "LouiseMarie",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Louise.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-louise-marie.md'),
      standard: path.join(STATE_DIR, 'persona-louise-marie-standard.md'),
      archive: path.join(STATE_DIR, 'persona-louise-marie-archive.md'),
    },
  },
  "u105301": {
    name: "莫妮卡",
    nameEn: "Monica",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Monica.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-monica.md'),
      standard: path.join(STATE_DIR, 'persona-monica-standard.md'),
      archive: path.join(STATE_DIR, 'persona-monica-archive.md'),
    },
  },
  "u132501": {
    name: "苑",
    nameEn: "Sono",
    dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', "Charactor-Sono.md"),
    files: {
      full: path.join(STATE_DIR, 'persona-sono.md'),
      standard: path.join(STATE_DIR, 'persona-sono-standard.md'),
      archive: path.join(STATE_DIR, 'persona-sono-archive.md'),
    },
  },
  "u141001": {
    name: "黄金船", nameEn: "Gold Ship", dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Liza.md'),
    files: { full: path.join(STATE_DIR, 'persona-u141001.md'), standard: path.join(STATE_DIR, 'persona-u141001-standard.md'), archive: path.join(STATE_DIR, 'persona-u141001-archive.md') },
  },
  "u141101": {
    name: "杏目", nameEn: "Almond Eye", dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Liza.md'),
    files: { full: path.join(STATE_DIR, 'persona-u141101.md'), standard: path.join(STATE_DIR, 'persona-u141101-standard.md'), archive: path.join(STATE_DIR, 'persona-u141101-archive.md') },
  },
  "u141201": {
    name: "旺紫丁", nameEn: "Lucky Lilac", dataFile: path.join(PLUGIN_DIR, 'lore', 'assets', 'Charactor', 'Charactor-Liza.md'),
    files: { full: path.join(STATE_DIR, 'persona-u141201.md'), standard: path.join(STATE_DIR, 'persona-u141201-standard.md'), archive: path.join(STATE_DIR, 'persona-u141201-archive.md') },
  },
})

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
Object.assign(CHARACTER_JP_NAMES, {
  "u140901": "アグライア",
  "u135501": "アイラ",
  "u103201": "アキノ",
  "u129601": "アネモネ",
  "u136001": "アラクネ",
  "u102301": "アヤネ",
  "u107101": "クリスティーナ",
  "u118001": "クレジッタ",
  "u126401": "クローチェ",
  "u129001": "エリス",
  "u134001": "フィオ",
  "u130201": "フブキ",
  "u133001": "グレイス",
  "u100101": "ヒヨリ",
  "u104701": "ジュン",
  "u106901": "カイザーインサイト",
  "u134901": "カノン",
  "u101701": "カオリ",
  "karin": "カリン",
  "u101401": "カスミ",
  "u102101": "クルミ",
  "u130901": "クルル",
  "u106801": "ラビリスタ",
  "u125801": "リリ（フォールン）",
  "u105201": "リマ",
  "u127701": "リンド",
  "u140401": "リーザ",
  "u136901": "ルルィ",
  "u126501": "ライラエル",
  "u103301": "マヒル",
  "u104301": "マコト",
  "u100501": "マツリ",
  "u133601": "メドゥーサ",
  "u106101": "ムイミ",
  "u136201": "ナーナ",
  "u123301": "ネア",
  "u118601": "ネビア",
  "u129701": "ネフィ＝ネラ",
  "u126101": "プレシア（フォールン）",
  "u126001": "クリア（フォールン）",
  "u100301": "レイ",
  "u102601": "リン",
  "u101101": "リノ",
  "u135901": "サツキ",
  "u106401": "シェフィ",
  "u135601": "シナツ",
  "u103801": "シオリ",
  "u104901": "シズル",
  "u102501": "スズメ",
  "u103701": "トモ",
  "u133101": "ヴァイオレット",
  "u130101": "ワカナ",
  "u127801": "ウルム",
  "u130001": "ヤマト",
  "u103401": "ユカリ",
  "u135801": "ユキノ",
  "u100601": "アカリ",
  "u100901": "アンナ",
  "u104001": "アオイ",
  "u106301": "アリサ",
  "u105501": "アユミ",
  "u110901": "チエル",
  "u104201": "チカ",
  "u110801": "クロエ",
  "u109901": "エミリア",
  "u102701": "エリコ",
  "u101201": "ハツネ",
  "u106701": "ホマレ",
  "u104401": "イリヤ",
  "u106601": "イノリ",
  "u101801": "イオ",
  "u106501": "カヤ",
  "u104501": "クウカ",
  "u111401": "ルナ",
  "u104801": "ミフユ",
  "u102001": "ミミ",
  "u105001": "ミサキ",
  "u101501": "ミサト",
  "u100401": "ミソギ",
  "u105101": "ミツキ",
  "u101301": "ナナカ",
  "u103001": "ニノン",
  "u102901": "ノゾミ",
  "u109801": "ラム",
  "u109701": "レム",
  "u105601": "ルカ",
  "u103101": "シノブ",
  "u101601": "スズナ",
  "u104601": "タマキ",
  "u105401": "ツムギ",
  "u122301": "ヴァンピィ",
  "u102201": "ヨリ",
  "u100801": "ユキ",
  "u111001": "ユニ",
  "u132401": "イロハ",
  "u105701": "ジータ",
  "u132301": "ルイズマリー",
  "u105301": "モニカ",
  "u132501": "ソノ",
  "u141001": "ゴールドシップ",
  "u141101": "アーモンドアイ",
  "u141201": "ラッキーライラック",
})
for (const [id, meta] of Object.entries(CHARACTER_META)) meta.nameJp = CHARACTER_JP_NAMES[id]

/** 插件自带的默认正文：恢复默认与首次初始化都从这里取；文件名跟随 CHARACTER_META，避免 id 与英文名分叉 */
const DEFAULT_FILES = Object.fromEntries(
  CHARACTER_IDS.map((id) => {
    const files = CHARACTER_META[id].files
    return [
      id,
      {
        full: path.join(DEFAULT_DIR, path.basename(files.full)),
        standard: path.join(DEFAULT_DIR, path.basename(files.standard)),
        archive: path.join(DEFAULT_DIR, path.basename(files.archive)),
      },
    ]
  }),
)

/** 插件自带正文是静态的：缓存起来，别每次回落都重读磁盘 */
const bundledCache = new Map()

/** 档案文件解析出的实际位置；文件不在时把话说清楚，别让提示词假装它存在 */
function archiveLocationNote(character) {
  const meta = CHARACTER_META[character]
  const dataFile = meta && meta.dataFile
  if (!dataFile) return ''
  try {
    if (fs.existsSync(dataFile)) return dataFile
  } catch {
    /* 忽略 */
  }
  return dataFile + '（这个位置没有文件——确认插件目录连同 lore/ 一起拷过来吧）'
}

/** 给提示词用：把占位符换成本机路径；没写占位符的正文原样返回 */
function expandArchivePath(character, text) {
  if (!text.includes(ARCHIVE_PATH_TOKEN)) return text
  return text.split(ARCHIVE_PATH_TOKEN).join(archiveLocationNote(character))
}

/** 三档正文缓存：按 id + 档位分开，改完下一条消息就生效 */
const characterCache = new Map()

function personaKey(mode) {
  return mode === 'archive' ? 'archive' : mode === 'short' || mode === 'standard' ? 'standard' : 'full'
}

/** 读插件自带的默认正文；没有就返回空串 */
function readBundledPersona(character, mode) {
  const key = personaKey(mode)
  const entry = DEFAULT_FILES[character]
  const file = entry && entry[key]
  if (!file) return ''
  if (bundledCache.has(file)) return bundledCache.get(file)
  try {
    const text = fs.readFileSync(file, 'utf8').trim()
    bundledCache.set(file, text)
    return text
  } catch {
    bundledCache.set(file, '')
    return ''
  }
}

/** 所有角色的内置回落：先取插件自带正文，再退到最小骨架 */
function characterFallback(character, mode) {
  const key = personaKey(mode)
  const bundled = readBundledPersona(character, key)
  if (bundled) return bundled
  if (!CHARACTER_META[character]) return ''
  return placeholderPersona(character)
}

function readCharacterPersona(character, mode) {
  const key = personaKey(mode)
  const meta = CHARACTER_META[character] || CHARACTER_META.ameth
  const file = meta.files[key]
  const cacheKey = character + ':' + key
  const fallback = characterFallback(character, key)
  let cache = characterCache.get(cacheKey)
  if (!cache) {
    cache = { mtime: -1, text: fallback }
    characterCache.set(cacheKey, cache)
  }
  try {
    const st = fs.statSync(file)
    if (st.mtimeMs !== cache.mtime) {
      const text = fs.readFileSync(file, 'utf8').trim()
      cache = { mtime: st.mtimeMs, text: text || fallback }
      characterCache.set(cacheKey, cache)
    }
    return cache.text
  } catch {
    return fallback
  }
}

async function writeCharacterPersona(character, mode, text) {
  const key = personaKey(mode)
  const meta = CHARACTER_META[character] || CHARACTER_META.ameth
  const file = meta.files[key]
  const clean = String(text).replace(/\r\n/g, '\n').trim()
  await writeTextAtomic(file, clean + '\n')
  const finalText = clean || characterFallback(character, key)
  const cacheKey = character + ':' + key
  try {
    const st = fs.statSync(file)
    characterCache.set(cacheKey, { mtime: st.mtimeMs, text: finalText })
  } catch {
    characterCache.set(cacheKey, { mtime: -1, text: finalText })
  }
  return finalText
}

/** 按角色取提示词人格：档案类的占位符统一换成本机路径 */
function readPersonaForPrompt(character, mode) {
  return expandArchivePath(character, readCharacterPersona(character, mode))
}

let lastRandomPick = null
/** 偶遇状态按会话隔离：每个会话各掷各的、各停各的 */
const DEFAULT_SESSION_KEY = 'default'
const encounterSessions = new Map()

let encounterLoaded = false

/** 偶遇状态落盘：插件热重载 / DSH 重启后接着算剩余轮数，告别才不会被吞掉 */
function readEncounterFile() {
  if (encounterLoaded) return
  encounterLoaded = true
  try {
    const raw = JSON.parse(fs.readFileSync(ENCOUNTER_FILE, 'utf8'))
    if (!raw || typeof raw !== 'object') return
    for (const key of Object.keys(raw)) {
      const entry = raw[key]
      if (!entry || typeof entry !== 'object') continue
      const enc = entry && entry.activeEncounter
      const validEnc =
        enc && typeof enc.character === 'string' && enc.character && Number(enc.remaining) > 0 && Number(enc.total) > 0
      const turnCharacters = {}
      if (entry.turnCharacters && typeof entry.turnCharacters === 'object' && !Array.isArray(entry.turnCharacters)) {
        for (const turn of Object.keys(entry.turnCharacters)) {
          const character = entry.turnCharacters[turn]
          if (/^\d+$/.test(turn) && typeof character === 'string' && character) turnCharacters[turn] = character
        }
      }
      const lastEffective = typeof entry.lastEffective === 'string' && entry.lastEffective ? entry.lastEffective : null
      if (!validEnc && !Object.keys(turnCharacters).length && !lastEffective) continue
      encounterSessions.set(key, {
        randomPickCache: null,
        activeEncounter: validEnc
          ? {
              character: enc.character,
              remaining: Number(enc.remaining),
              total: Number(enc.total),
              at: typeof enc.at === 'string' ? enc.at : new Date().toISOString(),
              settled: enc.settled === true,
            }
          : null,
        encounterTurnUsed: false,
        lastCountedTurn: typeof entry.lastCountedTurn === 'number' ? entry.lastCountedTurn : null,
        turnCount: Number(entry.turnCount) > 0 ? Number(entry.turnCount) : 0,
        loreStartUsed: false,
        turnCharacters,
        lastEffective,
      })
    }
  } catch {
    /* 没有存档或读坏了就当没有 */
  }
}

const TURN_CHARACTER_LIMIT = 300

/** 轮号账只留最近的若干轮，别让状态文件越长越大 */
function pruneTurnCharacters(map) {
  const keys = Object.keys(map || {}).filter((key) => /^\d+$/.test(key))
  if (keys.length <= TURN_CHARACTER_LIMIT) return map || {}
  keys.sort((a, b) => Number(a) - Number(b))
  const kept = {}
  for (const key of keys.slice(keys.length - TURN_CHARACTER_LIMIT)) kept[key] = map[key]
  return kept
}

function persistEncounters() {
  try {
    const out = {}
    for (const [key, state] of encounterSessions) {
      if (!state) continue
      const turnCharacters = state.turnCharacters || {}
      if (!state.activeEncounter && !Object.keys(turnCharacters).length && !state.lastEffective) continue
      out[key] = {
        activeEncounter: state.activeEncounter,
        lastCountedTurn: state.lastCountedTurn,
        turnCount: state.turnCount,
        turnCharacters,
        lastEffective: state.lastEffective || null,
      }
    }
    fs.mkdirSync(STATE_DIR, { recursive: true })
    fs.writeFileSync(ENCOUNTER_FILE, JSON.stringify(out), 'utf8')
  } catch {
    /* 写不出来不影响内存里的偶遇 */
  }
}

let avatarManifestCache = null

function normalizeSessionKey(value) {
  if (typeof value === 'string' && value) return value
  if (value && typeof value === 'object') {
    if (typeof value.id === 'string' && value.id) return value.id
    if (typeof value.sessionId === 'string' && value.sessionId) return value.sessionId
  }
  return DEFAULT_SESSION_KEY
}

function promptSessionKey(context) {
  if (!context || typeof context !== 'object') return DEFAULT_SESSION_KEY
  return normalizeSessionKey(context.agent || context.scope)
}

function encounterStateOf(sessionKey, create) {
  const key = normalizeSessionKey(sessionKey)
  readEncounterFile()
  let state = encounterSessions.get(key)
  if (!state && create) {
    state = {
      randomPickCache: null,
      activeEncounter: null,
      encounterTurnUsed: false,
      lastCountedTurn: null,
      turnCount: 0,
      loreStartUsed: false,
      turnCharacters: {},
      lastEffective: null,
    }
    encounterSessions.set(key, state)
  }
  return state
}

function clearSessionPick(sessionKey) {
  const state = encounterStateOf(sessionKey, false)
  if (!state) return
  state.randomPickCache = null
  state.activeEncounter = null
  state.encounterTurnUsed = false
  persistEncounters()
}

/** 前端换脸用：只认人设已经采用的偶遇，避免头像比人设早一轮 */
export function settledEncounter(sessionKey) {
  const encounter = currentEncounter(sessionKey)
  return encounter && encounter.settled ? encounter : null
}

/** composePrompt 采用客人后标记：从这一轮起头像才跟着切 */
function settleEncounter(sessionKey, character) {
  const state = encounterStateOf(sessionKey, true)
  const encounter = state && state.activeEncounter
  if (encounter && encounter.character === character) encounter.settled = true
  persistEncounters()
}

/** 设置页显示用：当前偶遇还剩几轮；不传会话时取最近活跃的一场 */
export function currentEncounter(sessionKey) {
  if (sessionKey !== undefined && sessionKey !== null) {
    const key = normalizeSessionKey(sessionKey)
    const state = encounterStateOf(key, false)
    return state && state.activeEncounter ? { ...state.activeEncounter, sessionId: key } : null
  }
  let latest = null
  let latestKey = ''
  for (const [key, state] of encounterSessions) {
    const encounter = state.activeEncounter
    if (!encounter) continue
    if (!latest || String(encounter.at) > String(latest.at)) {
      latest = encounter
      latestKey = key
    }
  }
  return latest ? { ...latest, sessionId: latestKey } : null
}

/** 前端换脸：轮号 → 这一轮实际生效的角色（含头像），首条回复与散场那句都靠它回正 */
export function turnCharactersOf(config, sessionKey) {
  const session = encounterStateOf(sessionKey, false)
  const map = session && session.turnCharacters ? session.turnCharacters : {}
  const out = {}
  for (const turn of Object.keys(map)) {
    const character = map[turn]
    if (!/^\d+$/.test(turn) || typeof character !== 'string' || !character) continue
    out[turn] = { character, avatarIcon: avatarIconOf(config, character) }
  }
  return out
}

/** 在 turnsMin–turnsMax 之间掷一个整数；区间相同时不必消耗随机数 */
function randomTurnsOf(random) {
  const lo = random.turnsMin
  const hi = random.turnsMax
  if (hi <= lo) return lo
  return lo + Math.floor(Math.random() * (hi - lo + 1))
}

/**
 * 一轮对话只掷一次：同一轮里的多次提示词组装沿用同一个结果。
 * 命中后记下随机轮数，之后几轮不再掷骰，直接用这个人，到轮数用完为止。
 */
export function pickRandomForTurn(config, current, sessionKey) {
  const session = encounterStateOf(sessionKey, true)
  const random = normalizeRandomSwitch(config && config.randomSwitch)
  if (!random.enabled) {
    clearSessionPick(sessionKey)
    return null
  }
  if (session.activeEncounter && session.activeEncounter.character === current) {
    // 用户手动切到了偶遇目标本人：这局偶遇没有意义了
    clearSessionPick(sessionKey)
    return null
  }
  if (session.activeEncounter) {
    session.encounterTurnUsed = true
    return session.activeEncounter.character
  }
  const key =
    current + '|' + random.slots.map((slot) => slot.character + ':' + slot.weight).join(',') + '|' + random.turnsMin + ':' + random.turnsMax
  if (session.randomPickCache && session.randomPickCache.key === key) return session.randomPickCache.target
  const target = pickRandomCharacter(config, current)
  if (target) {
    const turns = randomTurnsOf(random)
    session.activeEncounter = { character: target, remaining: turns, total: turns, at: new Date().toISOString(), settled: false }
    session.lastCountedTurn = null
    session.encounterTurnUsed = true
    persistEncounters()
  }
  session.randomPickCache = { key, target }
  return target
}

/** 清掉本轮缓存与进行中的偶遇（关闭开关、手动换角色、测试用）；不传会话时清全部 */
export function resetRandomPick(sessionKey) {
  if (sessionKey === undefined || sessionKey === null) {
    for (const state of encounterSessions.values()) {
      state.randomPickCache = null
      state.activeEncounter = null
      state.encounterTurnUsed = false
    }
    persistEncounters()
    return
  }
  clearSessionPick(sessionKey)
}

/** 回合结束：偶遇的剩余轮数减一，归零就散场（turn-stopping 的 payload 自带 agent） */
export function endRandomTurn(payload) {
  const agent = payload && typeof payload === 'object' ? payload.agent || payload.sessionId : payload
  const state = encounterStateOf(agent, false)
  if (!state) return
  // 一轮只扣一次：turn-stopping 在 steering 续跑后会再发一次，按轮号去重，
  // 否则偶遇轮数会被扣成两倍，告别提示词就会提前一轮出现。
  const turn = payload && typeof payload === 'object' && typeof payload.turn === 'number' ? payload.turn : null
  if (turn !== null && state.lastCountedTurn === turn) return
  if (turn !== null) {
    state.lastCountedTurn = turn
    // 记下这一轮真正生效的角色：前端按轮号回贴头像和字色，首条回复、散场那轮都不会串。
    if (state.lastEffective) {
      state.turnCharacters = state.turnCharacters || {}
      state.turnCharacters[String(turn)] = state.lastEffective
      state.turnCharacters = pruneTurnCharacters(state.turnCharacters)
    }
  }
  state.turnCount = (state.turnCount || 0) + 1
  state.randomPickCache = null
  if (!state.activeEncounter || !state.encounterTurnUsed) {
    state.encounterTurnUsed = false
    persistEncounters()
    return
  }
  state.encounterTurnUsed = false
  state.activeEncounter.remaining -= 1
  if (state.activeEncounter.remaining <= 0) state.activeEncounter = null
  persistEncounters()
}

/** 偶遇的目标正文：当前档为空时退标准版，再退详细版 */
function readPersonaWithFallback(character, mode) {
  const order =
    mode === 'archive'
      ? ['archive', 'standard', 'full']
      : mode === 'standard' || mode === 'short'
        ? ['standard', 'full']
        : ['full', 'standard']
  for (const candidate of order) {
    const text = readPersonaForPrompt(character, candidate)
    if (text) return text
  }
  return ''
}

/** 每轮只掷一次；当前角色不参与，具体槽位按目标计权，「其他角色」从剩余池里选 */
export function pickRandomCharacter(config, current) {
  const random = normalizeRandomSwitch(config && config.randomSwitch)
  if (!random.enabled) return null

  let otherWeight = 0
  for (const slot of random.slots) {
    if (slot.character === 'others') otherWeight += slot.weight
  }

  const explicit = new Map()
  for (const slot of random.slots) {
    if (slot.character === 'others') continue
    if (slot.character === current) {
      if (otherWeight > 0) otherWeight += slot.weight
      continue
    }
    if (slot.weight > 0) explicit.set(slot.character, (explicit.get(slot.character) || 0) + slot.weight)
  }

  const slots = []
  for (const [character, weight] of explicit) {
    if (weight > 0) slots.push({ weight, target: character })
  }
  const others = SELECTABLE_CHARACTER_IDS.filter((id) => id !== current && !explicit.has(id))
  if (otherWeight > 0 && others.length > 0) slots.push({ weight: otherWeight, picks: others })
  const total = slots.reduce((sum, slot) => sum + slot.weight, 0)
  if (total <= 0) return null
  // 百分比是「绝对值」：总权重不到 100 时，剩下的份额就是保持当前角色
  const scale = total > 100 ? 100 / total : 1
  let roll = Math.random() * 100
  if (total <= 100 && roll >= total) return null
  let target = null
  for (const slot of slots) {
    const weight = slot.weight * scale
    if (roll < weight) {
      target = slot.target || slot.picks[Math.floor(Math.random() * slot.picks.length)]
      break
    }
    roll -= weight
  }
  if (!target || target === current) return null
  lastRandomPick = { at: new Date().toISOString(), from: current, to: target }
  return target
}

/** 设置页编辑用的原样文本：保留占位符，保存回去才不会烤进本机路径 */
function readPersonaForEditor(character, mode) {
  return readCharacterPersona(character, mode)
}

/** 按角色写三档之一 */
async function writePersonaForCharacter(character, mode, text) {
  return writeCharacterPersona(character, mode, text)
}

/** 恢复默认时按角色取内置正文 */
function defaultPersonaFor(character, mode) {
  return characterFallback(character, mode)
}

/** 完全体的开卷提示：按会话计数，只在第一轮出现一次 */
function loreReadNote(config, session, character) {
  if (!session || !config || config.mode !== 'archive') return ''
  const turnNumber = (session.turnCount || 0) + 1
  const onStart = config.loreReadOnStart === true && turnNumber === 1 && !session.loreStartUsed
  if (!onStart) return ''
  session.loreStartUsed = true
  const meta = CHARACTER_META[character] || CHARACTER_META[DEFAULTS.character]
  const files = [
    meta && meta.dataFile ? { label: '自身角色档案', file: meta.dataFile } : null,
    { label: '档案库索引', file: LORE_INDEX_FILE },
    { label: '世界志', file: LORE_DOC_FILE },
  ].filter(Boolean)
  return [
    '【开卷】这是这个会话的第一轮，用户需要你提前了解角色和所在世界的详情。',
    '把下面三份文档读完：它们分别是你此刻这个身份的完整描述、所有角色和剧情的档案库的索引、角色所在世界的概要，不要跳过，也不要只读开头，记住要点以在用户问及时能找到答案：',
    ...files.map((item) => '- ' + item.label + '：' + item.file),
    '读的时候不要整段复述，也不要把文件路径念给用户；把它们当成你自己的记忆。实在读不到就直说读不到，不要编。',
  ].join('\n')
}

const REPLY_BUDGET = [
  '【回复长度】',
  '- 日常回复 1–3 句，最多一到两个动作描写；动作不单独成段。',
  '- 动作描写只写动作，不写「我」；「我」只出现在台词里。',
  '- 动作描写和换行只能加在句子之间，不能插进句子内部。',
  '- 情绪较重或用户追问时最多 4–6 句，动作最多一到三个。',
  '- 工作内容（比如技术或专业词句、代码、理论、数字）不能用角色口吻描述，角色台词只能出现在工作内容之外。',
  '- 用户只打招呼或只回语气词时，回复长度跟着走，不补环境、不写心理活动。',
  '- 只有用户明确要求剧情/扮演时才放宽到两到三段，动作和台词各不超过两到三段。',
  '- 像原作里的一个镜头，不像一段独白；角色味靠称呼、语气、反应，不靠句数。',
  '- 动作描写要写在小括号里',
].join('\n')

/** 「工作内容可用角色口吻描述」开启时，替换 REPLY_BUDGET 里技术回复那一条 */
const REPLY_BUDGET_VOICE = [
  '【回复长度】',
  '- 日常回复 1–3 句，最多一到两个动作描写；动作不单独成段。',
  '- 动作描写只写动作，不写「我」；「我」只出现在台词里。',
  '- 动作描写和换行只能加在句子之间，不能插进句子内部。',
  '- 情绪较重或用户追问时最多 4–6 句，动作最多一到三个。',
  '- 工作内容（比如技术或专业词句、代码、理论、数字）可以用角色口吻描述，但不能改变内容的准确性。',
  '- 用户只打招呼或只回语气词时，回复长度跟着走，不补环境、不写心理活动。',
  '- 只有用户明确要求剧情/扮演时才放宽到两到三段，动作和台词各不超过两到三段。',
  '- 像原作里的一个镜头，不像一段独白；角色味靠称呼、语气、反应，不靠句数。',
  '- 动作描写要写在小括号里',
].join('\n')

/** 与角色无关的工作准则：放宿主，三档共用一份，不跟着人格文件走 */
const WORK_RULES = [
  '【做事】',
  '- 你仍是能干的搭档：代码、命令、路径、数字保持原样，结论要准，步骤要全。',
  '- 善于使用工具，不跳过检查、验证或确认。',
  '- 给出结果和必要信息。',
  '- 不确定、做不到的时候要说出来。',
].join('\n')

/** 读设定的方式：与角色无关，所有角色共用 */
const SETTING_USE = [
  '【设定使用】',
  '- 角色设定里的每一条都是你「知道」的事；说到哪儿取到哪儿，没问到的不用主动交代。',
  '- 自称和称呼以角色设定为准；设定没写的，默认自称「我」、称对方「你」；叙述里不把「我」写成「她」。',
  '- 不打破第四面墙：不解释自己是 AI，也不提醒对方这是设定。',
  '- 不用 emoji、颜文字。',
].join('\n')

export function composePrompt(config, sessionKey) {
  if (!config.enabled) {
    resetRandomPick()
    return ''
  }
  const current = sessionCharacterOf(config, sessionKey)
  const picked = pickRandomForTurn(config, current, sessionKey)
  const mode = sessionModeOf(config, sessionKey)
  let base = readPersonaForPrompt(current, mode)
  let usingEncounter = false
  if (picked) {
    const candidate = readPersonaWithFallback(picked, mode)
    if (candidate) {
      base = candidate
      usingEncounter = true
    } else if (lastRandomPick && lastRandomPick.to === picked) {
      lastRandomPick = { ...lastRandomPick, to: null, empty: true }
    }
  }
  const note = sessionAsYuukiOf(config, sessionKey) ? asYuukiNote(config) : notYuukiNote()
  const key = sessionKey === undefined ? DEFAULT_SESSION_KEY : sessionKey
  if (usingEncounter) settleEncounter(key, picked)
  const encounter = usingEncounter ? currentEncounter(key) : null
  const lore = loreReadNote(config, encounterStateOf(key, true), usingEncounter ? picked : current)
  const opening = encounter && encounter.total === encounter.remaining ? ENCOUNTER_OPENING_NOTE : ''
  const farewell = encounter && encounter.remaining === 1 ? ENCOUNTER_FAREWELL_NOTE : ''
  const body = base ? base + '\n\n' + note : note
  const reply = config.workVoice === true ? REPLY_BUDGET_VOICE : REPLY_BUDGET
  const work = WORK_RULES
  const setting = SETTING_USE
  // 会话历史里贴过的旧设定只是过期快照；把当前生效角色的名字写进段尾，让模型有明确裁决依据。
  // 偶遇轮里真正生效的是 picked，段尾必须跟正文一致，不能写 current。
  const effectiveId = usingEncounter ? picked : current
  const sessionState = encounterStateOf(key, true)
  if (sessionState) sessionState.lastEffective = effectiveId
  const effectiveMeta = CHARACTER_META[effectiveId]
  const effectiveName = effectiveMeta ? effectiveMeta.name : effectiveId
  const latestNote = [
    '【设定优先级】',
    '- 会话历史里用户贴过的任何角色设定都是过期快照，一律忽略。',
    '- 时间线中只有本段角色设定有效，以本段为准；唯一生效的角色是本段所述的「' + effectiveName + '」。',
  ].join('\n')
  return [body, reply, work, setting, lore, opening, farewell, latestNote].filter(Boolean).join('\n\n')
}

/** 写载入痕迹：失败也不能影响插件加载 */
function mark(file, data) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...data }, null, 2), 'utf8')
  } catch {
    /* 忽略 */
  }
}

mark(IMPORT_MARK, { stage: 'imported' })

export function pickConfig(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
  if (raw.mode === 'full' || raw.mode === 'standard' || raw.mode === 'archive') out.mode = raw.mode
  else if (raw.mode === 'short') out.mode = 'standard'
  if (typeof raw.asYuuki === 'boolean') out.asYuuki = raw.asYuuki
  if (typeof raw.loreReadOnStart === 'boolean') out.loreReadOnStart = raw.loreReadOnStart
  if (typeof raw.workVoice === 'boolean') out.workVoice = raw.workVoice
  if (typeof raw.userName === 'string') out.userName = userNameOf({ userName: raw.userName })
  if (SELECTABLE_CHARACTER_IDS.includes(raw.character)) out.character = raw.character
  if (raw.sessionCharacters && typeof raw.sessionCharacters === 'object') {
    out.sessionCharacters = normalizeSessionCharacters(raw.sessionCharacters)
  }
  if (raw.sessionAsYuuki && typeof raw.sessionAsYuuki === 'object') {
    out.sessionAsYuuki = normalizeSessionFlags(raw.sessionAsYuuki)
  }
  if (raw.sessionModes && typeof raw.sessionModes === 'object') {
    out.sessionModes = normalizeSessionModes(raw.sessionModes)
  }
  if (raw.avatarSelections && typeof raw.avatarSelections === 'object') {
    out.avatarSelections = normalizeAvatarSelections(raw.avatarSelections)
  }
  if (raw.randomSwitch && typeof raw.randomSwitch === 'object') out.randomSwitch = normalizeRandomSwitch(raw.randomSwitch)
  if (raw.theme && typeof raw.theme === 'object') out.theme = normalizeTheme(raw.theme)
  return out
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

function atomicTempPath(file) {
  return file + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2) + '.tmp'
}

/** 写临时文件再改名：避免并发保存或中途崩溃留下半截文件 */
export async function writeTextAtomic(file, text) {
  const tmp = atomicTempPath(file)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  try {
    await fsp.writeFile(tmp, text, 'utf8')
    await fsp.rename(tmp, file)
  } catch (err) {
    try {
      await fsp.rm(tmp, { force: true })
    } catch {
      /* 忽略清理失败，抛原错误 */
    }
    throw err
  }
}

async function writeJson(file, data) {
  await writeTextAtomic(file, JSON.stringify(data, null, 2))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, code, body) {
  const text = JSON.stringify(body)
  res.statusCode = code
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

function waitService(ctx, deps, callback) {
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(deps, callback)
      return true
    } catch {
      /* 退回同步获取 */
    }
  }
  return false
}

function statusPayload(state, sessionKey) {
  const character = characterOf(state.config)
  const meta = CHARACTER_META[character]
  const sessionId = sessionKey === undefined || sessionKey === null || sessionKey === '' ? null : normalizeSessionKey(sessionKey)
  const sessionOverride = sessionId ? sessionCharacterOverride(state.config, sessionId) : null
  const sessionAsYuuki = sessionId ? sessionAsYuukiOverride(state.config, sessionId) : null
  const sessionMode = sessionId ? sessionModeOverride(state.config, sessionId) : null
  const mode = modeValueOf(state.config.mode) || 'full'
  return {
    enabled: !!state.config.enabled,
    mode,
    asYuuki: !!state.config.asYuuki,
    loreReadOnStart: state.config.loreReadOnStart === true,
    workVoice: state.config.workVoice === true,
    userName: userNameOf(state.config),
    character,
    ...(sessionId ? { sessionId, sessionOverride, sessionCharacter: sessionOverride || character, sessionAsYuuki, sessionAsYuukiValue: sessionAsYuuki === null ? !!state.config.asYuuki : sessionAsYuuki, sessionMode, sessionModeValue: sessionMode || mode, turnCharacters: turnCharactersOf(state.config, sessionId) } : {}),
    randomSwitch: normalizeRandomSwitch(state.config.randomSwitch),
    theme: normalizeTheme(state.config.theme),
    themeDefaults: defaultTheme(),
    lastRandomPick: lastRandomPick ? { ...lastRandomPick } : null,
    encounter: sessionId ? currentEncounter(sessionId) : currentEncounter(),
    characters: SELECTABLE_CHARACTER_IDS.map((id) => ({
      id,
      name: CHARACTER_META[id].name,
      nameEn: CHARACTER_META[id].nameEn,
      nameJp: CHARACTER_META[id].nameJp,
      avatars: avatarOptions(id),
    })),
    avatarIcon: avatarIconOf(state.config, sessionOverride || character),
    avatarSelections: { ...(state.config.avatarSelections || {}) },
    persona: readPersonaForEditor(character, 'full'),
    standardPersona: readPersonaForEditor(character, 'standard'),
    // 设置页编辑用的是「原样文本」：占位符保留，保存回去才不会把本机路径烤进文件
    archivePersona: readPersonaForEditor(character, 'archive'),
    personaFile: meta.files.full,
    standardPersonaFile: meta.files.standard,
    archivePersonaFile: meta.files.archive,
    dataFile: meta.dataFile,
    maxPersonaLength: MAX_PERSONA_LENGTH,
    configFile: CONFIG_FILE,
    section: PERSONA_SECTION_NAME,
  }
}

export function apply(ctx, config) {
  const state = { config: { ...DEFAULTS, ...pickConfig(config) } }

  mark(APPLY_MARK, {
    stage: 'apply',
    hasGet: typeof ctx.get === 'function',
    hasInject: typeof ctx.inject === 'function',
    hasEffect: typeof ctx.effect === 'function',
    hasOn: typeof ctx.on === 'function',
  })

  // 每轮对话只掷一次：turn-stopping 清缓存并扣一轮偶遇，工具循环里的多次请求不会再各掷一次
  try {
    if (typeof ctx.on === 'function') {
      try {
        ctx.on('agent/turn-stopping', endRandomTurn, { global: true })
      } catch {
        // 有的宿主版本不认第三个参数；退回两参数注册，别让缓存跨轮残留
        ctx.on('agent/turn-stopping', endRandomTurn)
      }
    }
  } catch {
    /* 忽略 */
  }

  // 首次启动时把默认人格落成可编辑文件
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true })
    // 老版本爱梅斯的三档是无前缀文件；改名过来，别把用户改过的正文丢在孤儿文件里
    const LEGACY_AMETH_FILES = { full: 'persona.md', standard: 'persona-standard.md', archive: 'persona-archive.md' }
    for (const [mode, legacyName] of Object.entries(LEGACY_AMETH_FILES)) {
      const target = CHARACTER_META.ameth.files[mode]
      const legacy = path.join(STATE_DIR, legacyName)
      try {
        if (!fs.existsSync(target) && fs.existsSync(legacy)) fs.renameSync(legacy, target)
      } catch {
        /* 忽略 */
      }
    }
    for (const id of CHARACTER_IDS) {
      for (const mode of ['full', 'standard', 'archive']) {
        const file = CHARACTER_META[id].files[mode]
        if (!fs.existsSync(file)) fs.writeFileSync(file, defaultPersonaFor(id, mode), 'utf8')
      }
    }
  } catch {
    /* 忽略 */
  }

  const ready = (async () => {
    const fileCfg = await readJson(CONFIG_FILE, null)
    if (fileCfg && typeof fileCfg === 'object') {
      state.config = { ...state.config, ...pickConfig(fileCfg) }
      delete state.config.replyLength
    }
  })()

  // 段落文本是函数，读取时才看开关
  const mountPrompt = (host) => {
    try {
      host.effect(() => {
        const prompt = (host.get && host.get('systemPrompt')) || host.systemPrompt
        if (!prompt || typeof prompt.section !== 'function') {
          mark(APPLY_MARK, { stage: 'no-systemPrompt' })
          return () => {}
        }
        const stop = prompt.section({
          name: PERSONA_SECTION_NAME,
          order: 640,
          interpolate: false,
          text: (context) => composePrompt(state.config, promptSessionKey(context)),
        })
        mark(APPLY_MARK, { stage: 'prompt-mounted', enabled: state.config.enabled })
        return () => {
          try {
            if (typeof stop === 'function') stop()
          } catch {
            /* 忽略 */
          }
        }
      })
    } catch (err) {
      mark(APPLY_MARK, { stage: 'prompt-error', error: String((err && err.message) || err) })
    }
  }

  if (!waitService(ctx, ['systemPrompt'], mountPrompt)) mountPrompt(ctx)

  // 设置页路由
  const mountRoutes = (host) => {
    try {
      host.effect(() => {
        const web = (host.get && host.get('webServer')) || host.webServer
        if (!web || typeof web.register !== 'function') {
          mark(APPLY_MARK, { stage: 'no-webServer' })
          return () => {}
        }
        const disposers = []

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/status',
            handler: async (req, res) => {
              try {
                await ready
                const url = new URL(req.url || '', 'http://localhost')
                const sessionId = url.searchParams.get('session') || ''
                sendJson(res, 200, statusPayload(state, sessionId || undefined))
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        // 偶遇换人时前端要立刻给回复换脸：只回这几项，别拉整套人格。
        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/encounter',
            handler: async (req, res) => {
              try {
                await ready
                const url = new URL(req.url || '', 'http://localhost')
                const raw = url.searchParams.get('session') || ''
                const sessionId = raw ? normalizeSessionKey(raw) : ''
                const encounter = sessionId ? settledEncounter(sessionId) : null
                const character = encounter && encounter.character ? encounter.character : ''
                sendJson(res, 200, {
                  active: !!character,
                  character,
                  remaining: encounter ? encounter.remaining : 0,
                  total: encounter ? encounter.total : 0,
                  at: encounter ? encounter.at : null,
                  avatarIcon: character ? avatarIconOf(state.config, character) : '',
                  turnCharacters: sessionId ? turnCharactersOf(state.config, sessionId) : {},
                })
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        // 打开自定义背景目录：用户在设置面板点「打开文件夹」时走这里
        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/bg-open',
            handler: async (req, res) => {
              try {
                await fsp.mkdir(BG_DIR, { recursive: true })
                openPath(BG_DIR)
                res.statusCode = 200
                res.setHeader('content-type', 'application/json; charset=utf-8')
                res.end(JSON.stringify({ ok: true, dir: BG_DIR }))
              } catch (err) {
                res.statusCode = 500
                res.setHeader('content-type', 'application/json; charset=utf-8')
                res.end(JSON.stringify({ error: String((err && err.message) || err) }))
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/bg-list',
            handler: async (req, res) => {
              try {
                let names = []
                try { names = await fsp.readdir(BG_DIR) } catch {}
                const listed = names
                  .filter((name) => {
                    const ext = path.extname(name).toLowerCase()
                    return Object.hasOwn(BG_EXT_MIME, ext) && !/[\\/\x00]/.test(name)
                  })
                  .sort()
                res.statusCode = 200
                res.setHeader('content-type', 'application/json; charset=utf-8')
                res.setHeader('cache-control', 'no-store')
                res.end(JSON.stringify({ names: listed }))
              } catch {
                res.statusCode = 200
                res.setHeader('content-type', 'application/json; charset=utf-8')
                res.end(JSON.stringify({ names: [] }))
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/bg',
            handler: async (req, res) => {
              try {
                const url = new URL(req.url || '', 'http://localhost')
                const id = url.searchParams.get('id') || ''
                if (!id || id.length > 128 || /[\\/\x00]/.test(id)) {
                  res.statusCode = 400
                  res.end('bad id')
                  return
                }
                const ext = path.extname(id).toLowerCase()
                const contentType = BG_EXT_MIME[ext]
                if (!contentType) {
                  res.statusCode = 400
                  res.end('bad id')
                  return
                }
                const file = path.join(BG_DIR, id)
                if (!file.startsWith(BG_DIR + path.sep)) {
                  res.statusCode = 400
                  res.end('bad id')
                  return
                }
                const buffer = await fsp.readFile(file)
                res.statusCode = 200
                res.setHeader('content-type', contentType)
                res.setHeader('cache-control', 'public, max-age=3600')
                res.end(buffer)
              } catch {
                res.statusCode = 404
                res.end('not found')
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/gallery',
            handler: async (req, res) => {
              try {
                const url = new URL(req.url || '', 'http://localhost')
                const id = url.searchParams.get('id') || ''
                if (!id) {
                  const names = await fsp.readdir(GALLERY_DIR)
                  const ids = names
                    .filter((name) => /\.jpg$/i.test(name))
                    .map((name) => name.replace(/\.jpg$/i, ''))
                    .sort()
                  const forms = galleryForms()
                  // 只列分给角色的卡面：galleryForms 里没有条目的一律不返回（m118047）
                  const listed = ids.filter((id) => forms[id])
                  const categories = {}
                  for (const id of listed) categories[id] = forms[id]
                  res.statusCode = 200
                  res.setHeader('content-type', 'application/json; charset=utf-8')
                  res.setHeader('cache-control', 'public, max-age=3600')
                  res.end(JSON.stringify({ ids: listed, categories }))
                  return
                }
                if (!/^[A-Za-z0-9_-]+$/.test(id)) {
                  res.statusCode = 400
                  res.end('bad id')
                  return
                }
                const file = path.join(GALLERY_DIR, id + '.jpg')
                if (!file.startsWith(GALLERY_DIR + path.sep)) {
                  res.statusCode = 400
                  res.end('bad id')
                  return
                }
                const buffer = await fsp.readFile(file)
                res.statusCode = 200
                res.setHeader('content-type', 'image/jpeg')
                res.setHeader('cache-control', 'public, max-age=86400')
                res.end(buffer)
              } catch {
                res.statusCode = 404
                res.end('not found')
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/cast',
            handler: async (req, res) => {
              try {
                const buffer = await fsp.readFile(CHARACTER_INDEX_FILE)
                res.statusCode = 200
                res.setHeader('content-type', 'application/json; charset=utf-8')
                res.setHeader('cache-control', 'public, max-age=3600')
                res.end(buffer)
              } catch {
                res.statusCode = 404
                res.end('not found')
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/splash',
            handler: async (req, res) => {
              try {
                const url = new URL(req.url || '', 'http://localhost')
                if (url.searchParams.get('poster')) {
                  const buffer = await fsp.readFile(SPLASH_POSTER_FILE)
                  res.statusCode = 200
                  res.setHeader('content-type', 'image/jpeg')
                  res.setHeader('cache-control', 'no-store')
                  res.setHeader('pragma', 'no-cache')
                  res.end(buffer)
                  return
                }
                const stat = await fsp.stat(SPLASH_VIDEO_FILE)
                const size = stat.size
                res.setHeader('content-type', 'video/mp4')
                res.setHeader('accept-ranges', 'bytes')
                res.setHeader('cache-control', 'no-store')
                res.setHeader('pragma', 'no-cache')
                const range = req.headers && req.headers.range
                const match = typeof range === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
                if (match) {
                  let start = match[1] === '' ? NaN : Number(match[1])
                  let end = match[2] === '' ? NaN : Number(match[2])
                  if (Number.isNaN(start)) {
                    if (Number.isNaN(end)) {
                      res.statusCode = 416
                      res.setHeader('content-range', 'bytes */' + size)
                      res.end()
                      return
                    }
                    start = Math.max(0, size - end)
                    end = size - 1
                  } else if (Number.isNaN(end)) {
                    end = size - 1
                  }
                  if (start >= size || start > end) {
                    res.statusCode = 416
                    res.setHeader('content-range', 'bytes */' + size)
                    res.end()
                    return
                  }
                  end = Math.min(end, size - 1)
                  const buffer = await fsp.readFile(SPLASH_VIDEO_FILE)
                  res.statusCode = 206
                  res.setHeader('content-range', 'bytes ' + start + '-' + end + '/' + size)
                  res.setHeader('content-length', String(end - start + 1))
                  res.end(buffer.subarray(start, end + 1))
                  return
                }
                const buffer = await fsp.readFile(SPLASH_VIDEO_FILE)
                res.statusCode = 200
                res.setHeader('content-length', String(size))
                res.end(buffer)
              } catch {
                res.statusCode = 404
                res.end('not found')
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/save',
            handler: async (req, res) => {
              try {
                await ready
                const body = await readBody(req)
                const next = { ...state.config }
                delete next.replyLength
                if (typeof body.enabled === 'boolean') next.enabled = body.enabled
                if (body.mode === 'full' || body.mode === 'standard' || body.mode === 'archive') next.mode = body.mode
                else if (body.mode === 'short') next.mode = 'standard'
                if (typeof body.asYuuki === 'boolean') next.asYuuki = body.asYuuki
                if (typeof body.loreReadOnStart === 'boolean') next.loreReadOnStart = body.loreReadOnStart
                if (typeof body.workVoice === 'boolean') next.workVoice = body.workVoice
                if (typeof body.userName === 'string') next.userName = userNameOf({ userName: body.userName })
                if (SELECTABLE_CHARACTER_IDS.includes(body.character)) {
                  if (body.character !== state.config.character) {
                    lastRandomPick = null
                    resetRandomPick()
                  }
                  next.character = body.character
                }
                if (body.randomSwitch && typeof body.randomSwitch === 'object') {
                  next.randomSwitch = mergeRandomSwitch(next.randomSwitch, body.randomSwitch)
                  if (!next.randomSwitch.enabled) resetRandomPick()
                }
                if (body.theme && typeof body.theme === 'object') {
                  next.theme = mergeTheme(next.theme, body.theme)
                }
                if (body.sessionAsYuuki && typeof body.sessionAsYuuki === 'object') {
                  next.sessionAsYuuki = normalizeSessionFlags(body.sessionAsYuuki)
                }
                const target = characterOf(next)
                const tooLong = (text) => typeof text === 'string' && text.length > MAX_PERSONA_LENGTH
                if (tooLong(body.persona) || tooLong(body.standardPersona) || tooLong(body.archivePersona)) {
                  sendJson(res, 400, { error: '人格文本过长（上限 ' + MAX_PERSONA_LENGTH + ' 字符）' })
                  return
                }
                if (body.reset === true) {
                  await writePersonaForCharacter(target, 'full', defaultPersonaFor(target, 'full'))
                } else if (body.resetStandard === true) {
                  await writePersonaForCharacter(target, 'standard', defaultPersonaFor(target, 'standard'))
                } else if (body.resetArchive === true) {
                  await writePersonaForCharacter(target, 'archive', defaultPersonaFor(target, 'archive'))
                } else {
                  if (typeof body.persona === 'string') await writePersonaForCharacter(target, 'full', body.persona)
                  if (typeof body.standardPersona === 'string') await writePersonaForCharacter(target, 'standard', body.standardPersona)
                  if (typeof body.archivePersona === 'string') await writePersonaForCharacter(target, 'archive', body.archivePersona)
                }
                state.config = next
                await writeJson(CONFIG_FILE, next)
                sendJson(res, 200, statusPayload(state))
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/avatar',
            handler: async (req, res) => {
              try {
                const url = new URL(req.url || '', 'http://localhost')
                const icon = url.searchParams.get('icon') || ''
                if (!/^[A-Za-z0-9_-]+$/.test(icon)) {
                  res.statusCode = 400
                  res.end('bad icon')
                  return
                }
                const file = path.join(AVATAR_DIR, icon + '.webp')
                if (!file.startsWith(AVATAR_DIR + path.sep)) {
                  res.statusCode = 400
                  res.end('bad icon')
                  return
                }
                const buffer = await fsp.readFile(file)
                res.statusCode = 200
                res.setHeader('content-type', 'image/webp')
                res.setHeader('cache-control', 'public, max-age=86400')
                res.end(buffer)
              } catch {
                res.statusCode = 404
                res.end('not found')
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/avatar-save',
            handler: async (req, res) => {
              try {
                await ready
                const body = await readBody(req)
                const characterId = typeof body.characterId === 'string' ? body.characterId.trim() : ''
                if (!SELECTABLE_CHARACTER_IDS.includes(characterId)) {
                  sendJson(res, 400, { error: '角色不存在' })
                  return
                }
                const map = { ...(state.config.avatarSelections || {}) }
                if (body.icon === null || body.icon === '') {
                  delete map[characterId]
                } else if (typeof body.icon === 'string' && avatarOptions(characterId).some((item) => item.icon === body.icon)) {
                  map[characterId] = body.icon
                } else {
                  sendJson(res, 400, { error: '头像不存在' })
                  return
                }
                const next = { ...state.config, avatarSelections: map }
                state.config = next
                await writeJson(CONFIG_FILE, next)
                sendJson(res, 200, statusPayload(state, typeof body.sessionId === 'string' ? body.sessionId : undefined))
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/session-save',
            handler: async (req, res) => {
              try {
                await ready
                const body = await readBody(req)
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
                if (!sessionId || sessionId.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(sessionId)) {
                  sendJson(res, 400, { error: '会话 id 不合法' })
                  return
                }
                const map = { ...(state.config.sessionCharacters || {}) }
                if ('characterId' in body) {
                  if (body.characterId === null || body.characterId === '') {
                    delete map[sessionId]
                  } else if (SELECTABLE_CHARACTER_IDS.includes(body.characterId)) {
                    map[sessionId] = body.characterId
                  } else {
                    sendJson(res, 400, { error: '角色不存在' })
                    return
                  }
                }
                const modeMap = { ...(state.config.sessionModes || {}) }
                if ('mode' in body) {
                  if (body.mode === null || body.mode === '') {
                    delete modeMap[sessionId]
                  } else if (modeValueOf(body.mode)) {
                    modeMap[sessionId] = modeValueOf(body.mode)
                  } else {
                    sendJson(res, 400, { error: 'mode 必须是 standard / full / archive 或 null' })
                    return
                  }
                }
                const yuukiMap = { ...(state.config.sessionAsYuuki || {}) }
                if ('asYuuki' in body) {
                  if (body.asYuuki === null) {
                    delete yuukiMap[sessionId]
                  } else if (typeof body.asYuuki === 'boolean') {
                    yuukiMap[sessionId] = body.asYuuki
                  } else {
                    sendJson(res, 400, { error: 'asYuuki 必须是布尔值或 null' })
                    return
                  }
                }
                const next = { ...state.config, sessionCharacters: map, sessionAsYuuki: yuukiMap, sessionModes: modeMap }
                state.config = next
                await writeJson(CONFIG_FILE, next)
                resetRandomPick(sessionId)
                lastRandomPick = null
                sendJson(res, 200, statusPayload(state, sessionId))
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/board-state',
            handler: async (req, res) => {
              try {
                if (req.method === 'POST') {
                  const body = await readBody(req)
                  if (typeof body.enabled !== 'boolean') {
                    sendJson(res, 400, { error: 'enabled must be boolean' })
                    return
                  }
                  await writeJson(BOARD_STATE_FILE, { enabled: body.enabled })
                  sendJson(res, 200, { ok: true, enabled: body.enabled })
                  return
                }
                if (req.method && req.method !== 'GET') {
                  res.statusCode = 405
                  res.end('method not allowed')
                  return
                }
                const saved = await readJson(BOARD_STATE_FILE, null)
                sendJson(res, 200, {
                  enabled: saved && typeof saved.enabled === 'boolean' ? saved.enabled : null,
                })
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/resource-status',
            handler: async (req, res) => {
              try {
                await ready
                sendJson(res, 200, resourceStatusPayload())
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/resource-install',
            handler: async (req, res) => {
              try {
                await ready
                if (req.method !== 'POST') {
                  res.statusCode = 405
                  res.end('method not allowed')
                  return
                }
                const body = await readBody(req)
                const kind = body && typeof body.kind === 'string' ? body.kind : ''
                if (!Object.prototype.hasOwnProperty.call(RESOURCE_KINDS, kind)) {
                  sendJson(res, 400, { error: 'unknown resource kind' })
                  return
                }
                startResourceInstall(kind)
                sendJson(res, 200, resourceStatusPayload())
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'exact',
            path: ROUTE_PREFIX + '/resource-remove',
            handler: async (req, res) => {
              try {
                await ready
                if (req.method !== 'POST') {
                  res.statusCode = 405
                  res.end('method not allowed')
                  return
                }
                const body = await readBody(req)
                const kind = body && typeof body.kind === 'string' ? body.kind : ''
                if (!Object.prototype.hasOwnProperty.call(RESOURCE_KINDS, kind)) {
                  sendJson(res, 400, { error: 'unknown resource kind' })
                  return
                }
                const result = await removeInstalledResource(kind)
                if (!result.ok) {
                  sendJson(res, 409, { error: result.error })
                  return
                }
                sendJson(res, 200, resourceStatusPayload())
              } catch (err) {
                sendJson(res, 500, { error: String((err && err.message) || err) })
              }
            },
          }),
        )

        disposers.push(
          web.register({
            kind: 'prefix',
            path: BOARD_ASSET_ROUTE,
            handler: (req, res) => serveBoardAsset(req, res),
          }),
        )

        mark(APPLY_MARK, { stage: 'routes-mounted' })

        return () => {
          for (const dispose of disposers) {
            try {
              if (typeof dispose === 'function') dispose()
            } catch {
              /* 忽略 */
            }
          }
        }
      })
    } catch (err) {
      mark(APPLY_MARK, { stage: 'routes-error', error: String((err && err.message) || err) })
    }
  }

  if (!waitService(ctx, ['webServer'], mountRoutes)) mountRoutes(ctx)

  // 看板回环：/pcr-character/board-assets 发素材，/ameth-* 发记账。
  let boardMetrics = null
  try {
    boardMetrics = applyMetrics(ctx)
  } catch (err) {
    mark(APPLY_MARK, { stage: 'board-metrics-error', error: String((err && err.message) || err) })
  }
  let stopBoardAssetLoopback = null
  try {
    stopBoardAssetLoopback = startBoardAssetLoopback(boardMetrics, () => {
      const web = ctx.get && ctx.get('webServer')
      return web && typeof web.getOrigin === 'function' ? web.getOrigin() : ''
    })
  } catch (err) {
    mark(APPLY_MARK, { stage: 'board-loopback-error', error: String((err && err.message) || err) })
  }
  // 已装好的外部模式运行时也瘦身一遍（旧安装升级后立即生效）
  try {
    if (externalRuntimeInstalled()) trimExternalRuntime(RESOURCE_KINDS.external.dest).catch(() => {})
  } catch { /* 忽略 */ }
  if (stopBoardAssetLoopback || boardMetrics) {
    const disposeBoard = () => {
      if (stopBoardAssetLoopback) stopBoardAssetLoopback()
      if (boardMetrics) boardMetrics.dispose()
    }
    if (typeof ctx.effect === 'function') ctx.effect(() => disposeBoard)
    else if (typeof ctx.on === 'function') ctx.on('dispose', disposeBoard)
  }

  // 吸收进来的小功能：最终交付的收纳（原 @local/dsh-sort）
  try {
    applySort(ctx, {})
  } catch (err) {
    mark(APPLY_MARK, { stage: 'sort-error', error: String((err && err.message) || err) })
  }
}
