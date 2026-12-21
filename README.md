# Hello~PCR~

「Hello~PCR~」给 DSH 加上公主连结Re!Dive的对话角色、界面主题、会记账的看板娘，涵盖大部分游戏内可获取角色~欢迎各位骑士君前来冒险~

插件的角色设定尽量还原各角色的特点与记忆，若骑士君仍觉得细节不够也不用担心，插件文件夹里附有完整的（？）剧情文本档案库和全角色图鉴，可自行构建角色设定；界面背景主要为角色图鉴，剧情CG暂时未加入，后续或许可能大概应该说不定（？）会更新；看板娘可选小人或立绘，包含大部分角色和形态（小人可选择DSH外放置），且提供简单的记账功能与提醒功能。

本插件为同人作品，其制作仅由兴趣爱好驱动；本插件所使用素材皆来自网络，版权归官方所有；本插件不支持任何非法行为，并愿意支持配合打击关于本插件的非法行为。

## 界面预览

聊天区整块换成当前角色的图鉴背景，左下角是看板小人：

![与爱梅斯对话时的主题背景与看板小人](docs/images/chat-theme-ameth.jpg)

![与阿格莱雅夜谈时的主题背景与看板小人](docs/images/chat-theme-aglaia.jpg)

## 许可与素材

**代码**以 MIT 许可发布，见 [LICENSE](LICENSE)。`board/assets/spine/` 的立绘与骨骼、`lore/` 的剧情文本与 CG、开屏视频等素材版权归 Cygames, Inc. 及原权利人所有，仅作非商业同人展示，**不包含在 MIT 许可内**，也不随代码许可授予再分发权，详见 [NOTICE](NOTICE)。若权利人提出异议，会立即移除相关素材。

## 功能细节

- **角色设定**：可开关角色设定，支持把对话对象当作佑树并修改称呼；当前开放 111 名角色，皆可选择标准/高阶/完全体三种设定，适合从 省上下文 到 厨力高 的各路骑士君。角色设定支持单独会话设置。
- **主题设定**：可换全图鉴角色的主题色、设置背景图鉴或随机轮换、调整遮罩浓度、背景模糊与面板不透明度。
- **看板设定**：通过 window.__amethCompanion 控制界面上的看板娘，可让角色设定跟随看板当前角色；看板称呼用户名开启后，台词里原本称呼玩家的地方会按角色习惯换成名字，角色自述句保持原样；看板娘提供建议记账功能，记录会话token使用量——对于大肥鱼API会记录金额，对于workbuddy接口会记录积分。
- **看板提醒**：会话完成、申请授权、会话报错，以及需要你从选项里挑一个的时候，看板娘都会冒气泡提醒；设置页的「预览看板对话」可以先把这几类气泡挨个看一遍。
- **素材下载**：看板设定里有「完整立绘包（557 MB）」和「外部模式包（下载 155 MB / 解压后 320 MB ）」两个下载安装按钮：立绘包下载解压到 `<DSH_HOME>/pcr-character/stills/`，外部模式包解压到 `<DSH_HOME>/pcr-character/electron/`，装完重启 DSH 生效。

## 装了什么

| 文件 | 作用 |
| --- | --- |
| `index.js` | 宿主半：注册系统提示词段落 `pcr-character`，提供 `/pcr-character/status`、`/pcr-character/save`、`/pcr-character/session-save`、`/pcr-character/gallery`、`/pcr-character/cast`、`/pcr-character/splash`，并挂载收纳子模块 |
| `client.js` | 设置页半：`设置 → Hello~PCR~`，分「角色设定」「主题设定」「看板设定」「其它小功能」四页；角色页管角色设定、对话对象、当前角色、每次加载随机换角色与三档人格，主题页管全图鉴角色的色板、每次加载随机换主题角色、背景图鉴、遮罩、模糊与面板不透明度，看板页通过 `window.__amethCompanion` 管 ameth-companion 桌宠的形态、大小、角色、显隐、加载随机，以及记账的五项饭量（官方三项 + WorkBuddy 两项）、会话统计和近30天每日表；会话顶部另注册 `PCR☆` 页，管当前会话的独立角色与近30天每日用量；其它小功能页管刷新与最终交付的收纳（沿用旧 dsh-Sort 收纳面板）；顶部还注册刷新快捷按钮，默认隐藏，可在其它小功能页开启 |
| `lib/sort/index.js` | 最终交付的收纳：`present` 交付文件后复制到目标目录，路由 `/deliverables-archive/*`；记录与配置存在 `<DSH_HOME>/pcr-character/archive`。 |
| `defaults/` | 各角色的默认人格正文；首次初始化与「恢复默认」从这里取 |
| `lore/` | 角色档案、图鉴卡面、全图鉴索引 `assets/character-index.json`，以及开屏动画的 `assets/splash.mp4` 与 `assets/splash-poster.jpg` |
| `cordis.patch.yml` | 让 DSH 启动时插入这个插件 |
| `locale/zh.json` / `locale/en.json` | 插件名与说明 |

## 原理

`index.js` 里做的是这一件事：

```js
systemPrompt.section({
  name: 'pcr-character',
  order: 640,
  text: (context) => composePrompt(state.config, promptSessionKey(context)),   // 合成：会话角色 → 开关 → 人格 → 对象段 → 档案开卷/告别
})
```

因为 `text` 是每次装配提示词时才调用的函数，所以设置页改完状态后立刻能生效。


## 外部模式

设置 → 看板设定 → 「开启看板角色」同一行的「外部模式（测试版，使用前先下载）」可以把桌宠拎出 DSH：外部窗口显示当前角色（小人或立绘），拖动小人就是拖动整个原生窗口，可以放到桌面任意位置；窗口空白处点击穿透，人物和按钮可交互。开启后 DSH 内看板会隐藏，DSH 最小化不会关掉它，DSH 退出时它跟着退出。

退出外部模式：鼠标移到角色上，点关闭按钮（p014 图标，悬停提示「关闭外部模式」）；也可以回到 DSH 的看板设定取消这个复选框。外部模式开关、缩放和窗口位置会写进 `<DSH_HOME>/pcr-character/external-state.json`；下次启动 DSH 时，回环端口一就绪就自动把外部小人放回上次的位置。关闭外部模式会把它记成关闭，之后启动不会再自动开。

看板总开关另外存在 `<DSH_HOME>/pcr-character/board-state.json`，换 DSH 端口或换浏览器 origin 也不会丢；本地 localStorage 只作为快速缓存。

外部模式打开时，左侧第三个按钮恒为「设置」：点它先保证 DSH 主窗在前——窗口已隐藏时会重新拉起 DSH，靠单实例锁让主窗自己显示并聚焦——再打开看板设置。所以不管 DSH 是在前台、最小化，还是只剩后台，都能一键回去。

外部窗口依赖一份独立的 Electron 运行时，放在 `<DSH_HOME>/pcr-character/electron/`。没有这份运行时，开启「外部模式」会提示「外部模式启动失败」。安装方法是看板设定里的「素材下载 → 外部模式包」按钮（从 GitHub Release 下载 EXTERNAL.zip 并解压到该目录），也可以手动下载 `electron-v44.7.0-win32-x64.zip` 解压到该目录。

改动外部模式的代码后，同样需要完整重启一次 DSH 才会加载新的 `client.js` 和宿主代码。

## 开发校验

```bash
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

改了 `board/src/` 或 `board/external/` 之后，先重嵌一次浏览器产物：

```bash
node board/embed.cjs   # 把 board/src 打进 client.js
```

测试会在临时 `DSH_HOME` 下跑，不会碰真实的 `~/.dsh/pcr-character/`；覆盖三档人格读取、主题归一化与夹取、全图鉴索引与色板、开屏路由、配置归一化和「人格正文里不该出现的版本注释」。

## 安装

解压到任意目录（下称 `<插件目录>`）。这个包声明了 `dsh.bundle`，用 `dsh plugin` 加进 profile 即可：它会链接目录、写进 `dsh.profile.bundles`，并自动应用 `cordis.patch.yml`。

```bash
dsh plugin --profile desktop add <插件目录>
```

`--profile` 换成你自己的 profile 名（默认常见的是 `desktop`）。装完**完整重启一次 DSH**（客户端插件要重建包）。

想先确认这一层进去了，可以不启动：

```bash
dsh --profile desktop --dump-config   # 输出里应出现 # == dsh-hello-pcr
```

## 打包

```bash
node scripts/pack.mjs            # 精简版：只铺 dist/pcr-character/
node scripts/pack.mjs --zip      # 另外压一份 dist/pcr-character-<version>.zip
node scripts/pack.mjs --offline  # 全量离线版：只留立绘懒加载
```

精简版按白名单复制：代码、`defaults/`、`locale/`、`board/src`、`board/vendor`、`board/external`、`board/assets/spine` 下的 `manifest.json`、`names.json`、`classMap.json`、`ui/`、`fonts/`、`still/stills.json`，以及 `lore` 的说明与档案。懒加载素材——`board/assets/spine` 的 `unit/`、`common/`、`still/` 实体文件，还有 `lore/assets` 的图鉴卡面、开屏视频和 GUILD 档案——都不进包。

精简版缺的那些靠 `board/assets/spine/files-index.json` 补：脚本扫一遍本地懒加载目录，把「源站上有这些文件」记成索引，打包时还会核对 `manifest.json` 点到的每个文件确实在索引里，缺一个就退出。服务器判断素材可用时先看本地、再查索引，真正要文件时按需从源站拉一份下来。开发目录不生成索引，行为跟原来一致。

`--offline` 版除 `still/` 立绘外全部实体落盘：`unit/` 小人骨架、`common/` 公共骨骼、`lore` 的 GUILD 档案正文、图鉴卡面（主题背景）与开屏视频都在包里，装上就能用；只有立绘仍按需下载。解包约 300 MB，压缩后约 190 MB。

解压到哪都行，之后按上面「安装」把解压出来的目录加进 profile 即可；精简版第一次用到某个角色时，骨架文件会从源站现拉一份（约 0.2–1 秒），之后就是本地文件。

## 临时关掉 / 卸载

- 只想安静一会儿：设置页取消勾选即可，随时可再打开
- 彻底卸载：`dsh plugin --profile desktop remove dsh-hello-pcr`，然后完整重启一次 DSH
