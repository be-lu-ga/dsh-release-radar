# Changelog

## 0.3.0 — 2026-12-09

新增「悬停看更新内容」：点开面板后，鼠标停在待更新插件行上会浮出一句话摘要，移开即隐藏。

**问题**：面板只告诉「谁落后了、落后到哪个版本」，不说**这次更新改了什么**。装不装全凭版本号猜——尤其大版本号跳变时，不知道是安全修复还是界面微调。

**改动**：

- `lib/index.js`
  - 新增导出纯函数 `normalizeRepo(value)`：把 packument / manifest 里五花八门的
    GitHub 仓库写法（`git+https://…git`、`github:o/r`、带 `#commit`、SSH、子路径）统一成
    `owner/repo`，非 GitHub 返回空串。
  - 新增导出纯函数 `releaseSummary(body)`：从 release 正文里按语言分节取「第一句有内容的话」——
    链接还原成文字、`**加粗**`/`` `代码` `` 去标记、行尾 `#123 · #456` 引用串剥掉、
    `npm:` / `Update from` / 纯链接这类样板行跳过，超 160 字截断加 `…`。
    返回 `{ en, zh, text }`：语言标题（`### English` / `### 简体中文` / `## 中文说明`）定分节，
    标题前的行落 `text` 兜底。
  - sweep 时把 `listVersions` 应答的 registry URL 记到更新条目上，摘要拉 packument 走同一镜像，
    不悄悄换源。
  - 新增摘要获取：registry 更新 → packument 读目标版本的 `repository` → GitHub Releases 按
    tag（`v` 前缀容错）精确匹配版本；git 更新 → compare API 取两 pin 之间最新一条提交主题。
    6 秒超时；**成功结果随缓存落盘**（按目标版本/commit 失效），失败不缓存、下次开面板重试。
  - 路由新增 `action: 'summaries'`：并行补齐缺失摘要后返回整份 state；state 新增
    `summaries`（name → `{ key, en, zh, text, at }`）与 `summariesAt`（本轮抓取完成时间）。
    sweep 会清掉目标已不在列表里的旧摘要。
- `lib/client.js`
  - 面板打开（或面板开着时待更新数量变化）就 POST 一次 `summaries`；行 `mouseenter` 记下
    锚点盒子，`mouseleave` 清掉，列表滚动也会收起浮层。
  - 浮层 `.dsh-un-tip`：`position: fixed`（逃出面板 `overflow` 裁剪）、`pointer-events: none`
    （不挡鼠标）、右对齐锚点右缘、贴在行上方（面板在右下角），`role="tooltip"`。
  - 文案选择：zh 环境先取 `zh` 再退 `text`、`en`；en 环境相反。「正在获取更新说明…」只显示到
    请求落定为止（宿主 `summariesAt` 或本地请求完结），之后没有摘要就显示「暂无更新说明」，
    永远不会停在加载文案上。
- 测试：`host-test.mjs` 新增 `normalizeRepo`（10 例）与 `releaseSummary`（8 例，正文形状抄自
  dsh-mnemon / dsh-web / dshmarket 的真实 release）；`selftest.mjs` 新增 `hover summary tooltip`
  一段 11 条断言（悬停处理、定位、双语选择、loading/none 边界、过期 key、面板关闭）。

**测试**：`node selftest.mjs` 与 `node host-test.mjs` 全绿；另用真实 npm + GitHub 跑通端到端
（dsh-mnemon 0.5.63 抓到双语首行，dshmarket 无可用说明时优雅回退）。

## 0.2.0 — 2026-11-23

新增「全部更新」，角标改为常驻。

**问题**：落后三个、五个插件时，只能逐行点。而且角标「没有待更新就整体不渲染」，
重启后刚扫完那一刻，面板消失了——用户报告的是「重启后角标不见了」，
现象上和插件没加载一模一样。

**根因**：

1. 宿主侧没有批量入口。`pluginManager.updateBundle()` 只接受单个 `name@version`，
   官方没有 `updateAll`，所以一键更新只能自己循环，而循环必须自己处理
   「中途重扫会重写待更新列表，遍历活数组会跳项」和「一个失败不该中断整批」。
2. 安装五个包要几十秒到几分钟，远超一个 HTTP 请求该活的时长。同步应答必然超时，
   而客户端超时会把**实际成功**读成失败——正好是 0.1.1 修的那类假报错的反面。
3. 角标的可见性判据是「当前有没有待更新」，而这是**派生状态**，会自己变成 0；
   于是「已经全部更新好」和「插件没跑起来」渲染成了同一个东西：什么都没有。

**改动**：

- `lib/index.js`
  - 新增导出纯函数 `bulkQueue(updates)`：只留 `actionable` 的行，并 **复制**每一行。
    复制是必要的——批量中途 `sweep()` 会整体替换 `state.updates`，边遍历边被替换会跳项；
    复制同时把每行的目标版本冻结，中途刷新也不会改掉还没开始装的目标。
  - 新增 `applyAll()`：串行装、逐条累计 `done / ok / failed`，进度写进 `state.bulk`
    （`{ total, done, ok, failed, running, current, startedAt, finishedAt, results }`），
    单条失败继续下一个，`finally` 里补一次 `sweep()`。
  - `applyUpdate()` 增加 `{ resweep = true }`：批量里每个包都重扫一次会多出 N 次
    registry 往返，所以批量只在结束时扫一次。
  - 路由新增 `action: 'updateAll'`：**立即应答** `{ ok, started: true, total, state }`，
    批量在后台跑；已有批量在跑时返回 409；空队列返回 `{ started: false, skipped: true }`。
- `lib/client.js`
  - 底部新增主按钮「全部更新（N）」；「重新检查」降级为次要按钮 `.dsh-un-ghost`。
  - `@all` 作为批量运行的哨兵值（真实插件名不会撞），批量期间轮询继续跑，
    间隔压到 2.5 秒，面板显示「正在更新 X（3/5）」，正在装的那一行标 `aria-busy`。
  - 批量结局改成**事件**而不是返回值：新增 `bulkVerdict(t, bulk, mark)` 按
    `finishedAt` 判定「这一批真的跑完了」，同一报告只出一次结论，
    避免轮询把同一批报两遍，也避免按钮按下前的旧报告被当成本批结果。
  - 角标判据从「有没有待更新」改成「有没有收到过宿主状态」（`known`）：
    首报之前仍然隐身（避免控件抖动），首报之后常驻——全部最新时显示绿色 ✓ 已是最新，
    绝不渲染 `0`。
  - 新增 8 条字典 key（`action.updateAll`、`note.bulkWorking`、`note.bulkStart`、
    `note.bulkDone`、`note.bulkNone`、`note.bulkPart`、`note.bulkMore`、`note.bulkLost`、
    `note.needRestart`、`badge.current`），中英齐平。
  - 旧宿主没有批量端点时提示「重启 DSH 后这个按钮才能用」，而不是静默失败。
- `selftest.mjs`：stub React 升级（setter 记录调用、`flush()`、`useRef` 跨 render 保留），
  新增 `update-all affordance / progress / result` 与 `up to date, collapsed` 四段断言。
- `host-test.mjs`：新增 6 条 `bulkQueue` 断言（含「复制行」与「空输入」）。

**测试**：`node selftest.mjs` 与 `node host-test.mjs` 全绿；`node --check` 两份源码通过。

## 0.1.1 — 2026-11-22

修好「更新失败但看不出为什么」。

**问题**：面板只显示一句 `Update failed:  update failed`，既不说哪个插件、也不说原因。

**根因**：两层信息丢失叠加。

1. `pluginManager.updateBundle()` 在拒绝更新时**不抛异常**，而是正常返回
   `result.error = { code, diagnostic? }` —— 它永远是**对象**，从不是字符串。
   旧代码用 `typeof detail === 'string'` 判断，恒为 false，于是每次失败都落到
   兜底串 `'update failed'`，真实的 `code` 与 `diagnostic` 被整个丢掉。
2. 失败时路由返回 **HTTP 500**，前端 `post()` 见到 `!response.ok` 就先抛错，
   导致 `applyOne` 里那个能显示「插件名 + 原因」的分支成了死代码，实际走的
   catch 分支不带插件名。

**改动**：

- `lib/index.js` 新增 `describeFailure(result)`，按
  `diagnostic` → `incompatible` → `packageResult.output` 尾部 → `failedAt` → `code`
  的顺序提取可读原因，并为 15 个错误码补了直白说明（含没有 `diagnostic` 的
  `not-bundle`、`stop-profile`、`bundle-in-use` 等）。
- `applyUpdate()` 失败时额外回传 `code / stage / failedAt / from / to / logPath / restore`。
- 更新路由恒返回 **HTTP 200**：拒绝是正常结果，请求本身处理成功；只有真实异常才失败。
- `lib/client.js` 失败横幅改为 `更新失败：插件名 — 真实原因 [错误码]`，
  catch 分支也补上插件名。

**测试**：`host-test.mjs` 新增 8 条 `describeFailure` 断言；`selftest.mjs` 新增
3 条横幅断言（错误色调、含插件名、含原因）。

## 0.1.0 — 2026-11-21

首个公开版本。每 24 小时扫描已安装的第三方插件，有新版就在右下角浮出角标；
registry 按 semver 比较，GitHub 按 lockfile 里 pin 的 commit 与远端 HEAD 比较。
Git 来源标为需手动处理，因为 DSH 要求目标版本严格高于已装版本。
