# Automation TUI 插件 × OpenCode v2.6.3 兼容性与功能差异审计

- 审计对象：`@ookam147/opencode-automation-tui` 3.1.1（提交 `01e428b`）
- 对比基线：OpenCode `v2.5.1`（`d98c6c1`，2026-12-09）→ `v2.6.3`（`af61279`，2026-12-17）
- 判断依据：两个 tag 的发布源码（`git clone --branch v2.5.1 / v2.6.3`），不使用 dev 分支
- 审计方式：只读。没有升级依赖，没有改数据库，也没有动任何真实自动化任务。基线验证 `bun test` 70/70 通过，`tsc --noEmit` 0 错误。

**标注约定**

| 标记 | 含义 |
|---|---|
| 【已确认】 | 有源码或官方 PR 原文支撑，并给出位置 |
| 【推断】 | 由源码逻辑推出，还没在真实宿主上运行验证 |
| 【未验证】 | 依赖用户本地配置或运行环境，需要实测 |

官方源码链接统一写作 `oc@v2.6.3:路径#L行号`，对应 `https://github.com/anomalyco/opencode/blob/v2.6.3/路径#L行号`。插件代码统一写作 `src/native/文件:行号`。

---

## 0. 结论摘要

1. **现有功能可以继续用，没有破坏性变更**【已确认】。插件依赖的 `list / pause / resume / run / delete` 五个接口，在 v2.6.3 中签名、路径、返回结构都没变。TUI 插件 API `packages/plugin/src/tui/*` 在两版之间完全相同（`diff -rq` 无差异）。
2. **插件目前没有编辑功能**【已确认】。`src/native/client.ts:4` 只取了 `list | pause | resume | run | delete`。所以既没有"删除再重建"这种模拟编辑，也没有用到 v2.6.0 新增的官方 `experimental.automation.update`。
3. **v2.6.3 的行为变化让"立即运行"出现了一个新的 P0 风险**【已确认 + 推断】：
   - Code 任务原来固定 30 秒超时，现在去掉了，默认不限时（#69595）。
   - 服务端 `runNow` 会同步等这次运行结束才返回 HTTP 响应。
   - 插件的 `invoke()` 在整个请求期间锁住整个窗口。结果是：对一个不设 timeout 的长时间 Code 任务按 `n`，窗口里所有操作都会一直不可用，**其中包括唯一能释放卡死运行的"删除"**。
4. **官方 `update` 走 HTTP 时有授权边界**【已确认】。服务端在 `Permission.Unattended = []` 下调用 `update`，凡是需要重新审批的修改都会变成拒绝。包括：改 Shell 命令、改 Code 内容、改 Shell/Code 的触发器、改子代理目标、改 MCP Event 的触发器或动作。插件通过 HTTP **能稳定完成**的是：改名称、改过期时间、改 timeout、改 state，以及修改 Prompt 类任务的触发器和内容。
5. **官方 UI 也没有编辑入口**【已确认】。v2.6.3 中，Rust TUI（`cli-rs`）和 Desktop 的自动化界面都只有 列表/暂停/恢复/立即运行/删除，也都不显示 `timeout`。默认 TS TUI（`packages/tui`）没有任何内置自动化界面。所以编辑能力目前只在 Core、HTTP、SDK 和 Agent 工具（`automation.update`）里有，插件补上这一块是有价值的。
6. 说明文字有两处过时【已确认】：
   - 帮助里写着"Code Mode 单次限时 30 秒"。
   - "执行中"被描述为只出现在 Shell/Code 任务上。v2.6.3 中，**任何类型的定时运行**都会把 `running` 设为 true。

---

## 1. 当前插件架构与实现概述

| 层 | 文件 | 职责 |
|---|---|---|
| Server 入口 | `src/native/server.ts:4-7` | 空的 `Plugin.define`，不注册定时器，也不注册工具，调度完全交给宿主 |
| TUI 入口 | `src/native/tui.tsx:17-226` | 注册 `session.composer.top` 插槽、`/automation_status` 和设置两个命令；`Panel` 负责轮询和操作回调 |
| API 适配 | `src/native/client.ts:29-62` | 包装 `context.client.experimental.automation` 的 5 个接口；用宿主已同步的 session 缓存补充会话标题 |
| 数据模型 | `src/native/model.ts:1-139` | 手写的 `Automation` 类型（标注为对应 2.5）、筛选、排序、`canRunNow`、`codeWake` |
| 视图 | `src/native/window.tsx:85-505` | 列表、详情、状态栏、搜索、快捷键（↑↓ / tab / s / / / r / p / n / d / o / c / h） |
| 轮询辅助 | `src/native/snapshot.ts:4-12` | 行没变就复用旧对象，避免 Solid 重新挂载 |
| 设置 | `src/native/settings.ts` | 语言、刷新间隔（5/10/30/60/关）、默认范围/筛选/排序/时间格式 |
| 文案 | `src/native/i18n.ts` | 中英文帮助与标签 |

**数据流**【已确认】
- `Panel.refresh()`（`tui.tsx:117-135`）每次调用都是 `api.list(undefined)`，不带任何过滤，一次拿全机所有可见任务，再在本地按"当前会话/全部会话"过滤（`window.tsx:126-127`）。
- 静默轮询有两条：
  - 按设置间隔轮询（`tui.tsx:138-143`）；
  - 只要列表里有任一行 `running`，就额外每 2 秒轮询一次（`tui.tsx:15, 146-150`）。
- 每个写操作完成后都会再做一次完整的 `refresh()`（`tui.tsx:179-191`）。
- 所有写操作都经过 `window.tsx:148-155` 的 `invoke()`。`busy()`（`window.tsx:132`）为真时，后续任何操作都会被直接忽略。

**依赖**【已确认】（`package.json`）
- devDependencies：`@opencode/client|plugin|theme` 2.5.1，OpenTUI 0.9.4。
- peer：`@opencode/plugin >=2.4.6 <3`，OpenTUI `>=0.9.4`。

运行时 SDK 由宿主注入，也就是 `context.client`，不打包进插件。

---

## 2. OpenCode v2.5.1 → v2.6.3 Automation 变更清单

> v2.6.2 没有发布 tag（`GET /git/refs/tags/v2.6.2` 返回 404）。下表由 Release 说明、PR 原文和两版源码 diff 相互印证得出。

| # | PR | 版本 | 层 | 变更 | 源码依据 |
|---|---|---|---|---|---|
| 1 | [#68471](https://github.com/anomalyco/opencode/pull/68471) | 2.6.0 | Core | 单条运行卡死时只阻塞它自己。原来每个 tick 要等所有运行结束；现在每个运行一个 fiber（`FiberMap runs`），最多 4 个共享槽位（`Semaphore RUN_CONCURRENCY=4`）；领导者心跳改为在整个领导期间持续运行 | `oc@v2.6.3:packages/core/src/automation.ts#L167`、`#L313-L316`、`#L931-L955`（startDue）、`#L1049`、`#L1284` |
| 2 | [#69595](https://github.com/anomalyco/opencode/pull/69595) | 2.6.0 | Schema/Core/DB/SDK | 去掉 Code 固定 30 秒上限（v2.5.1 的 `TIMEOUT_MS = 30_000` 已删除）；新增可选 `timeout`，只对 code/shell 有效，prompt 在创建时就会被拒；DB 新增 `timeout` 列 | `oc@v2.6.3:packages/core/src/automation/code.ts#L20`、`#L238-L260`；`automation.ts#L196-L214`（limited）、`#L640-L655`（shell）；`database/migration/20261210063519_automation_timeout.ts`；`schema/src/automation.ts#L157`、`#L223` |
| 3 | [#68839](https://github.com/anomalyco/opencode/pull/68839) | 2.6.0 | Core | 配置了 `automations: false` 的进程不再抢 `automation:leader` 租约 | `oc@v2.6.3:packages/core/src/automation.ts#L1010-L1031` |
| 4 | [#69833](https://github.com/anomalyco/opencode/pull/69833) | 2.6.0 | Schema/Protocol/Server/SDK/Tool | 新增 `automation.update`（`PATCH /api/experimental/automation/:id`）：保留 id、所属会话、运行次数、state；`expires/timeout` 传 `false` 表示清除；`state` 整体替换，传 `null` 重置；`create` 也新增了初始 `state` | `schema/src/automation.ts#L243-L264`；`protocol/src/groups/automation.ts#L57-L68`；`server/src/handlers/automation.ts#L28-L41`；`core/src/automation.ts#L1588-L1630`；`client/src/promise/generated/client.ts#L1894`、`types.ts#L5528-L5560` |
| 5 | #70050 / #70091 | 2.6.0 | Core | 运行中途被更新时调度保持正确；更新落地时保留本次运行已写入的结果；可以移动 watch 的过期时间 | `core/src/automation.ts#L1104-L1119`（被触发器更新打断的运行记为 `skipped: Interrupted by trigger update`）、`#L1625-L1627` |
| 6 | #70111 | 2.6.0 | Core | 用显式状态机和纯函数重写生命周期（新增 `automation/lifecycle.ts`） | `core/src/automation/lifecycle.ts#L425-L582` |
| 7 | #70144 | 2.6.0 | Core | 自动暂停时向所属会话发送通知 | `core/src/automation.ts#L499-L531` |
| 8 | #71388 | 2.6.0 | Core | 唤醒以 synthetic notice 形式呈现；`deliverySummary` 文本格式没变（插件的 `codeWake` 正则仍然适用） | `core/src/automation.ts#L272-L273` |
| 9 | #71556 | 2.6.0 | Core | 定义没变时跳过重新授权（只改名称、过期时间等不会再触发审批） | `core/src/automation.ts#L1464-L1466`、`#L1549-L1557` |
| 10 | #70829 | 2.6.0 | Desktop | 全宽自动化工作台。**只有列表/暂停/恢复/运行/删除，没有编辑** | `desktop/crates/opencode-kit/src/client/automations.rs#L1-L60` |
| 11 | #72214 | 2.6.3 | TUI(审批) | 审批自动化权限时完整显示命令、脚本、参数 | Release v2.6.3 TUI 段 |
| 12 | — | 2.6.0 | Core | `runNow` 新增同进程互斥：同一任务正在运行（定时或手动）时返回 `InvalidError: The automation is already running` | `core/src/automation.ts#L1418-L1429`、`#L1715`；v2.5.1 中没有（`oc@v2.5.1:.../automation.ts#L1347-L1369`） |
| 13 | — | 2.6.0 | Core | `remove` 会中断该任务卡死的定时运行，释放占用的槽位 | `core/src/automation.ts#L1716-L1722` |
| 14 | — | 2.6.0 | Core | 所有类型的定时运行（包括 prompt）都包在 `running()` 里，因此 `Info.running` 不再只针对 shell/code | `core/src/automation.ts#L901`（v2.5.1 只在 shell/code 内部使用，`oc@v2.5.1:.../automation.ts#L558`、`#L661`） |
| 15 | — | 2.6.0 | Command/Tool | `/automation` 命令说明加入 `update`；Agent 工具新增 `automation.update`；Code 动作被禁止调用 `automation.update` | `core/src/plugin/command/automation.txt`；`core/src/tool/plugin/automation.ts#L108-L120`；`core/src/automation/code.ts#L36-L40` |
| 16 | — | 2.6.0 | 依赖 | 宿主 OpenTUI 从 0.9.13 升到 0.9.18；`@opentui/solid` 删除了 `TextareaProps.onKeyPress`（插件没有使用） | 根 `package.json` catalog；Release v2.6.0 SDK 段 |
| 17 | — | 2.6.x | Rust compat 宿主 | 错误响应现在带上服务端真实的 status 和 body，不再统一变成 500 | `cli-rs/crates/plugin/src/pipe/compat/v2.ts#L1173-L1176` |

**确认没有变化的部分**【已确认】：
- `list` 的查询参数（`sessionID/directory/projectID`）；
- `pause/resume/run/delete` 的路径和返回值；
- `Outcome` 的枚举值；
- 失败重试退避时间（`FAILED_RETRY = 5 min`）；
- 失败计数只累加、**不会**因此自动暂停；
- TUI 插件 Context API（`packages/plugin/src/tui/` 两版无差异）；
- 不存在任何 automation 专用的总线事件（schema、core 都没有定义 `automation.*` 事件，v2.6.3 的 `V2Event` 联合类型里也没有）。

---

## 3. API 兼容性检查结果

### 3.1 插件当前调用的接口

| 插件调用 | 位置 | v2.5.1 | v2.6.3 | 结论 |
|---|---|---|---|---|
| `experimental.automation.list(undefined, {signal})` | `client.ts:40` | ✅ | ✅ 不变 | 兼容 |
| `pause({automationID})` | `client.ts:49` | ✅ | ✅ 不变 | 兼容 |
| `resume({automationID})` | `client.ts:52` | ✅ | ✅ 不变 | 兼容 |
| `run({automationID})` | `client.ts:56` | ✅（同步、最长约 30 秒） | ✅ 签名不变，**语义有变**：code 默认不限时，HTTP 请求可能一直挂着；新增"already running"错误 | **签名兼容，行为有风险（见 5.1）** |
| `delete({automationID})` | `client.ts:59` | ✅ | ✅，并且会释放卡死运行 | 兼容 |
| `context.data.session.get` 等 TUI API | `tui.tsx:25` 等 | ✅ | ✅ 不变 | 兼容 |

### 3.2 类型定义差异

| 字段 | v2.6.3 SDK `AutomationInfo`（`types.ts#L3363-L3383`） | 插件 `model.ts:22-44` | 影响 |
|---|---|---|---|
| `timeout?: AutomationDuration` | 新增 | **没有** | 只是不显示，不影响运行（`toAutomation` 是强制类型断言） |
| `projectID` | 必填 | 可选 | 没有影响 |
| `running` | 任何类型的定时运行都可能为真 | 注释写"prompts only enqueue and never set it"（`model.ts:39`） | 注释过时，逻辑不受影响 |
| `state` | `JsonValue` | `unknown` | 没有影响 |

### 3.3 `experimental.automation.update` 适配情况

- 插件**还没有适配**【已确认】（`client.ts:4` 的 `Pick` 里没有 `update`；本地 `node_modules/@opencode/client` 是 2.5.1，没有这个方法）。
- 适配方法：SDK 已经生成好了 `update(input: ExperimentalAutomationUpdateInput)`（`client.ts#L1894-L1911`）。入参是 `automationID` 加上任意字段：`name / trigger / action / expires(string|false) / timeout(string|false) / state(Json)`。
- 版本兼容：插件用的 `context.client` 是**宿主注入**的。在 v2.5.x 宿主上，`api.update` 是 `undefined`【推断】，可以用 `typeof api.update === "function"` 判断是否支持并隐藏编辑入口，不需要提高 peer 下限。

### 3.4 HTTP `update` 的授权边界（重点）

服务端处理器在 `Permission.Unattended = []` 下调用 `automations.update`，而且不传 `invocation`（`oc@v2.6.3:packages/server/src/handlers/automation.ts#L28-L31`）。`Unattended` 的语义是：任何本来会"询问"（ask）的权限请求，一律直接拒绝（`core/src/permission.ts#L69-L74`、`#L272-L298`）。再结合 `prepare()`（`core/src/automation.ts#L1448-L1569`）：

| 修改内容 | 是否需要重新授权 | 通过 HTTP（插件）的结果 | 依据 |
|---|---|---|---|
| `name` | 否 | ✅ | `sameTrigger/sameAction` 为真 → 沿用旧授权，`#L1464-L1466`、`#L1556` |
| `expires`（设置或 `false`） | 否 | ✅；要是会在首次运行前就过期，返回 400 | `#L1514-L1527`、`#L1618-L1622` |
| `timeout`（设置或 `false`） | 否 | ✅ 只限 code/shell；prompt 会 400；从 code/shell 切到 prompt 时，必须同时传 `timeout:false` | `#L1528-L1546` |
| `state`（替换，`null` 重置） | 否 | ✅ | `lifecycle.ts#L539` |
| Prompt 的 `trigger`（at/every/cron/tz） | 只重新校验 | ✅（间隔下限：prompt 1 分钟） | `#L156`、`#L1511` |
| Prompt 内容、发往会话 `to.session` | 否（但会校验目标会话属于同一项目） | ✅ | `resolveAction #L1375-L1381` |
| 子代理目标 `to.subagent/model` | 是（`subagent` 权限，ask 时拒绝） | ⚠️ 只有配置里明确 allow 才会成功【未验证】 | `#L376-L391` |
| Shell 命令，或 Shell 任务的 trigger | 是（`AutomationShell.authorize` → `permission.assert`） | ❌ 大多数情况返回 403 ForbiddenError；只有配置明确 allow 才成功【未验证】 | `core/src/automation/shell.ts#L16-L58`；`automation.ts#L1389-L1397` |
| Code 内容/args，或 Code 任务的 trigger | 是（`execute` 加上脚本用到的工具都要 assert） | ❌ 同上 | `core/src/automation/code.ts#L95-L134` |
| MCP Event 的 trigger 或 action | 是，而且必须有 `invocation` | ❌ 固定返回 400：`Create or update an event automation from a tool call in a local session` | `#L1478-L1482`；接口说明原文 `protocol/src/groups/automation.ts#L66` |
| MCP Event 的 name/expires/state（code 动作还包括 timeout） | 否 | ✅ | `#L1504-L1506` |

> **实测修正（P1 阶段，隔离的 OpenCode 2.6.3 实例，临时 HOME 和数据目录，不涉及真实数据）**：上表中"❌ 大多数情况返回 403"的判断过于保守。
> - **默认权限**（没有配置 `permission`，也就是你本机的现状）：通过 HTTP 修改 Shell 命令、Shell/Code 的触发器、Code 内容和参数、timeout、State，**全部成功**。
> - 在目录配置里加上 `{"permission":{"shell":"ask","execute":"ask"}}` 后，Code 修改返回 `ForbiddenError: Permission execute needs approval, and nobody is present to give it`，创建 Shell 任务返回 `ForbiddenError: Permission denied: shell`。
> - 结论：授权边界只在权限为 `ask` 时才会触发。插件因此直接开放了命令、脚本、参数的编辑，遇到拒绝时再交给 Agent 处理。MCP Event 的触发器和动作仍然一律只能在会话内修改，这一点不受权限影响。
>
> 结论：插件实现编辑时**不能**承诺"所有字段都能改"。改不了的部分应该给出明确提示，并引导用户回到所属会话，让 Agent 调用 `automation.update` 完成。这和官方接口说明里"Updating an MCP event watch requires the automation_update tool in a local session"的口径一致。

### 3.5 依赖版本

| 包 | 当前 dev | 宿主 v2.6.3 实际使用 | npm latest | 建议 |
|---|---|---|---|---|
| `@opencode/client` | 2.5.1 | 2.6.3 | 2.6.3 | 升到 2.6.3（才有 `update`/`timeout` 类型）；只升 dev |
| `@opencode/plugin` | 2.5.1 | 2.6.3 | 2.6.3 | 升到 2.6.3；peer 保持 `>=2.4.6 <3`，配合功能检测 |
| `@opencode/theme` | 2.5.1 | 2.6.3 | 2.6.3 | 同上 |
| `@opentui/core/solid/keymap` | 0.9.4 | 0.9.18 | 0.9.18 | 建议 dev 升到 0.9.18，和宿主保持一致；peer 下限不用改 |

本轮按约束**没有升级**。

---

## 4. 功能覆盖率对照表

> "官方 2.5.1 / 2.6.3"两列指 Core、HTTP、SDK 的能力；括号里注明官方 UI（Rust TUI / Desktop）有没有暴露。"当前插件"一列指 TS TUI 中这个插件的能力。

| 功能 | 官方 2.5.1 | 官方 2.6.3 | 当前插件 | 差异 | 优先级 |
|---|---|---|---|---|---|
| 列出任务 | ✅（UI ✅） | ✅（UI ✅） | ✅ 全量 list | 官方 TUI 按 `directory` 过滤，插件拉全机 | P2 |
| 按会话/项目/目录过滤 | ✅ 查询参数 | ✅ | 本地按会话过滤；没有项目维度 | 少"当前项目"范围 | P2 |
| 查看单条 `get` | ✅ | ✅ | ✗（不需要） | 可用于操作后只刷新一行 | P2 |
| 暂停 / 恢复 | ✅（UI ✅） | ✅（UI ✅） | ✅ | — | — |
| 立即运行 | ✅ 同步，最长约 30 秒（UI ✅） | ✅ 同步，**code 默认不限时**；同进程互斥（UI ✅，本地记 running） | ✅，但请求期间锁住整个窗口 | **可能长时间锁住窗口** | **P0** |
| 删除 | ✅ | ✅，还能释放卡死运行 | ✅ | 帮助里没有说明"删除可以释放卡死运行" | P1 |
| 创建 | ✅ API / Agent 工具 | ✅，并新增初始 `state`、`timeout` | ✗（插件定位是管理，创建交给 Agent） | 保持现状；可选：引导调用 `/automation` 命令 | P2 |
| **原地改名称** | ✗（只能删了重建） | ✅ API / Agent 工具（UI ✗） | ✗ | 缺失 | P1 |
| 改执行时间 / Cron / 间隔 / 时区（prompt） | ✗ | ✅ | ✗ | 缺失 | P1 |
| 改执行时间等（code/shell） | ✗ | ✅，但 HTTP 下需要重新审批 → 多半 403 | ✗ | 缺失；需要降级提示 | P1 |
| 改 Prompt 内容 / 目标会话 | ✗ | ✅ | ✗ | 缺失 | P1 |
| 改子代理 / 模型 | ✗ | ✅（需要 subagent 授权） | ✗ | 缺失；可能 403 | P2 |
| 改 Code 内容 / args、Shell 命令 | ✗ | ✅ Agent 工具；HTTP 多半 403 | ✗ | 建议只引导到 Agent | P2 |
| 改触发器类型（含 MCP Event） | ✗ | 只能用 Agent 工具（HTTP 固定 400） | ✗ | 插件不实现，只做引导 | P2 |
| 设置 / 清除过期时间 | ✗ | ✅（`false` 清除） | ✗（只显示） | 缺失 | P1 |
| 设置 / 清除 timeout（code/shell） | ✗（固定 30 秒，改不了） | ✅（`false` 清除；prompt 会被拒） | ✗，**也不显示** | 缺失 | P1 |
| 修改 / 重置 JSON State | ✗ | ✅（`null` 重置） | ✗（只显示） | 缺失 | P1 |
| 编辑时保留 ID / 会话 / 次数 / 历史 | — | ✅（`lifecycle.edit` 保留 id、projectID、directory、created、history.runCount、lastX；`failures` 清零） | — | 用官方接口自然满足 | — |
| 编辑运行中 / 暂停中 / 已完成的任务 | — | ✅ 运行中按旧设置跑完；暂停的保持暂停；已完成的在给新 trigger 或 expires 后重新激活 | — | 需要在 UI 文案里说明 | P1 |
| `running` 实时状态 | shell/code | 所有定时运行；按**应答进程**统计 | ✅ 2 秒快速轮询 | 文案过时；任务卡死时会无限快轮询 | P1 |
| timeout 失败显示（`Timed out after …`） | 有（固定 `30000ms`） | `Timed out after <timeout>` | ✅ 通用 lastOutput 显示 | 可以加一个"超时"标签 | P2 |
| 自动暂停原因 | 写入 lastOutput | 写入 lastOutput，并通知所属会话 | ✅ 显示 lastOutput | — | — |
| 失败重试（5 分钟退避） | ✅ | ✅（`retry_at` 不在 Info 里） | 只能通过"失败"标签看出来 | nextDueAt 可能显示为过去时间 | P2 |
| 事件订阅（推送刷新） | 无 automation 事件 | 无 automation 事件 | 轮询 | 可以用间接事件触发刷新（推断） | P2 |
| 插件独有：会话归属范围、搜索、排序、时间格式、中英双语、帮助页、跳到目标会话、`codeWake` 唤醒标记、Rail 布局 | — | 官方 UI 没有 | ✅ | **保留** | — |

---

## 5. 潜在 Bug、冗余逻辑与兼容性风险

### 5.1 【P0】"立即运行"会长时间锁住整个窗口

- **事实**【已确认】
  - v2.6.3 中 `runNow` 在请求自己的 fiber 里执行 `runAction`，等它结束才返回（`core/src/automation.ts#L1685-L1715`）。
  - Code 动作会一直等到脚本跑完（`#L798-L809`）。去掉 30 秒上限后，不设 timeout 就没有时间限制（#69595）。
  - Shell 动作在命令启动后就返回（`#L638-L686`，`Deferred admitted`），所以不受这个问题影响。
- **插件现状**【已确认】
  - `tui.tsx:184-187` 中 `await api.run(row.id)`；
  - `window.tsx:148-155` 的 `invoke` 设置 `pending=true`；
  - `busy()` 为真时，所有写操作都直接 return（`window.tsx:149`），包括 `p / d / r / c`。
- **后果**【推断】：对一个长时间的 Code 任务按 `n` 之后，在它跑完之前，窗口里没法暂停、删除，也没法手动刷新。偏偏 v2.6.3 中**删除**是释放卡死运行的手段（`#L1720-L1721`）。
- **另外未验证**【未验证】：TUI 退出时这个 HTTP 请求会被中断。服务端 handler fiber 被中断后，是否会连带中断这次手动运行，取决于 Effect HttpApi 怎么处理连接断开，需要实测。

### 5.2 【P1】文案和注释过时

| 位置 | 现状 | v2.6.3 事实 |
|---|---|---|
| `src/native/i18n.ts:26` | "单次限时 30 秒" | 默认不限时，可选 `timeout`（#69595） |
| `src/native/i18n.ts:100` | "Each run is capped at 30 seconds" | 同上 |
| `src/native/i18n.ts:21` / `:95` | 执行中 = "Shell 命令或脚本正在运行" | 任何定时运行都会标记（`automation.ts#L901`） |
| `src/native/model.ts:1` | "Mirrors `Automation.Info` from OpenCode 2.5" | 缺 `timeout` |
| `src/native/model.ts:39` | "prompts only enqueue and never set it" | 同上，已不成立 |
| `README.md:7`、`README.zh-CN.md:7` | "已核对 2.5.1" | 需要更新 |

### 5.3 【P1】卡死运行时会无限快速轮询

- `tui.tsx:146-150`：只要有一行 `running`，就每 2 秒调一次全量 `list`。
- v2.6.3 中，一个卡死的 prompt 定时运行（#68471 描述的场景）会让 `running` 一直为真【推断】。窗口开着时就会一直 2 秒轮询一次。
- 每次 `list` 还要对每个不同的 `directory` 读一次配置（`core/src/automation.ts#L1661-L1663`）。
- 建议：超过 N 分钟后退回普通刷新间隔；在详情里提示"长时间执行中，可以删除来释放"。

### 5.4 【P2】`running` 只反映应答进程的状态

- `Info.running` 由处理这个请求的进程内存里的 `inflight` 决定（`core/src/automation.ts#L320-L332`；schema 注释"on the server that answered"，`schema/src/automation.ts#L158-L159`）。
- 多进程共享数据库时，如果插件连接的服务进程不是领导者，执行中的任务会显示为未执行【推断】。
- `canRunNow`（`model.ts:72-74`）因此可能放行，服务端再返回 `already running`（同进程）或者真的并发执行（跨进程）【推断】。
- 只需要在帮助里说明，不需要改代码。

### 5.5 【P2】全量 `list` 带来的性能开销

- 插件不带过滤调用 `list`（`client.ts:40`），服务端会对**全机所有**任务的目录逐个读取配置（`#L1661-L1663`）。按 v2.6.3 #68839 的说明，读配置可能会启动 Location。
- 默认 5 秒轮询下，跨很多项目时开销会被放大【推断】。官方 Rust TUI 只按当前 `directory` 列出（`cli-rs/.../automations/mod.rs#L84-L92`）。
- 建议：新增"当前项目"范围，用 `list({ directory })` 实现；"全部会话"保留为显式选项。

### 5.6 【P2】写操作后多发一次请求

- `pause/resume/run` 都会返回最新的 `Info`（`client.ts:48-57`），但插件丢掉了这个返回值，又做了一次完整的 `refresh()`（`tui.tsx:179-190`）。
- 可以直接用返回值更新这一行，再静默刷新一次，或者合并到下一次轮询里。

### 5.7 【P2】非默认宿主（Rust `opencode-native` compat）的风险

- 这个宿主的 `renderer.root` 是一个桩对象，没有 `on/off` 方法（`cli-rs/crates/plugin/src/pipe/compat/v2.ts#L1363-L1378`）。
- 插件在 `tui.tsx:159`、`:165` 调用了 `context.renderer.root.on/off("layout-changed")`，在这个宿主上可能抛 TypeError【推断，两版相同，不是这次升级引入的】。
- 默认 `opencode` 加载的是 TS TUI（`packages/cli/src/commands/handlers/default.ts`，`import("@opencode/tui")`），所以影响有限。

### 5.8 可以删除或简化的历史代码

| 代码 | 结论 |
|---|---|
| `client.ts:10-13` `toAutomation` 空转换 | 可以保留（它是类型边界）；升级 SDK 后可改为 `type Automation = AutomationInfo & …` 来减少手写类型 |
| `client.ts:16-27` `request()` 中止包装 | **建议保留**：两种宿主的 fetch 都支持中止，但这个包装对传输层没有响应中止的情况做了兜底，没有坏处 |
| `model.ts:2-44` 手写类型 | 升级 SDK 后可以改为从 `@opencode/client` 的 `AutomationInfo` 推导，避免以后再漏掉 `timeout` 这样的新字段 |
| 不存在"删除后重建"的编辑模拟 | 不需要清理 |

---

## 6. 建议新增 / 修改 / 删除的功能

### 新增
1. **编辑入口（`e` 键 + 详情按钮）**：基于 `experimental.automation.update`，用功能检测控制是否显示。分层实现：
   - 第一层（所有类型都能用）：名称、过期时间（设置/清除）、timeout（只限 code/shell，设置/清除）、State（编辑 JSON / 重置为 null）。
   - 第二层（Prompt 类）：触发器（at/every/cron 和 tz）、Prompt 内容。
   - 第三层（需要授权的修改）：不在插件里直接提交，或者提交后遇到 403/400 时，给出解释，并提供"在所属会话中让 Agent 修改"的引导（跳到 `sessionID` 对应的会话，用 `/automation` 命令）。
   - 交互上用宿主自带的 `context.ui.dialog.select / prompt / confirm` 组合实现，不新造表单框架（`plugin/src/tui/context.ts#L352-L408`）。
2. **详情显示 timeout**（`window.tsx` Detail，放在 `ends` 字段后面，`:380` 附近）。超时失败的任务可以在列表里加一个"超时"标签。
3. **"当前项目"范围**（`list({directory})`）。
4. 帮助文案补充：删除可以释放卡死运行；编辑时运行中的任务按旧设置跑完、暂停的保持暂停、已完成的给新 trigger/expires 后会重新激活；`running` 只反映当前服务进程的状态。

### 修改
1. **立即运行不再锁住整个窗口**（P0）：`runNow` 不再经过全局 `pending`，改为按行记录"手动运行中"（参考官方 Rust TUI 的 `state.running` 集合，`cli-rs/.../automations/mod.rs#L159`、`#L197`）。请求在后台等待，完成或失败后用 toast 或行内错误提示。其他行和其他操作照常可用。
2. 更新过时文案（5.2）。
3. 卡死时的快速轮询退避（5.3）。
4. 写操作直接用返回的 `Info` 更新这一行（5.6）。
5. 升级 dev 依赖到 2.6.3 / 0.9.18，在 `model.ts` 补上 `timeout`，并更新 README、CHANGELOG 中"已核对"的版本。

### 删除
- 没有必须删除的功能。不建议移除 `request()` 中止包装。

### 保留（插件独有）
- 会话归属范围、搜索、三种排序、相对/绝对时间、中英文、帮助页、跳到目标会话、`codeWake` 唤醒标记、宽屏 Rail 布局、`session.composer.top` 插槽交互。

---

## 7. 涉及的文件、函数与行号

| 文件 | 函数 / 位置 | 行号 | 涉及事项 |
|---|---|---|---|
| `src/native/client.ts` | `AutomationAPI` 类型 | 4–6 | 增加 `update`（可选）、`get` |
| `src/native/client.ts` | `createAutomationClient` 返回对象 | 36–61 | 新增 `update(id, changes)`、`canUpdate`；`run` 返回值 |
| `src/native/model.ts` | `Automation` 类型 | 1, 22–44 | 增加 `timeout`，修正注释 |
| `src/native/model.ts` | `canRunNow` | 71–74 | 保持；补充多进程说明 |
| `src/native/model.ts` | 新增 `editableFields(row)` | — | 按 3.4 节返回 HTTP 可改的字段 |
| `src/native/tui.tsx` | `RUNNING_REFRESH_MS` / running 轮询 effect | 15, 146–150 | 退避策略 |
| `src/native/tui.tsx` | `refresh` | 117–135 | 支持 `directory` 范围；单行合并 |
| `src/native/tui.tsx` | `pause/resume/runNow/remove` 回调 | 179–191 | runNow 非阻塞；用返回的 Info 更新 |
| `src/native/tui.tsx` | 新增 `edit` 回调 | 约 191 之后 | 对话框流程 + `api.update` + 错误降级 |
| `src/native/tui.tsx` | `renderer.root.on/off` | 159, 165 | 非默认宿主的风险（可选加防御） |
| `src/native/window.tsx` | `AutomationWindowProps` | 15–43 | 新增 `edit?`、`runningManually?` |
| `src/native/window.tsx` | `invoke` / `busy` | 132, 148–155 | runNow 不再经过全局锁 |
| `src/native/window.tsx` | `actions` 快捷键表 | 181–193 | 新增 `e` |
| `src/native/window.tsx` | `hints` | 239–257 | 新增编辑提示 |
| `src/native/window.tsx` | `Detail` | 346–433（tz/ends 在 379–380，按钮在 421–428） | timeout 显示、编辑按钮 |
| `src/native/i18n.ts` | 帮助与标签 | 21, 26, 95, 100（以及新增词条） | 文案 |
| `src/native/settings.ts` | `Scope` / `SCOPES` | 4, 27 | 可选新增 `project` |
| `package.json` | devDependencies | 46–57 | 依赖升级 |
| `README*.md`、`CHANGELOG.md` | 版本说明 | README 第 7 行 | 文档 |
| 测试 | `client.test.ts`、`model.test.ts`、`window.test.tsx`、`tui.test.tsx` | — | 见第 9 节 |

---

## 8. 实施计划（等你确认后再动代码）

### P0：正确性与升级基础（建议一个提交）
1. "立即运行"改为非阻塞、按行记录状态（`window.tsx` invoke 和 runNow、`tui.tsx` runNow）。
2. 修正过时文案和注释（`i18n.ts:21/26/95/100`、`model.ts:1/39`）。
3. dev 依赖升到 `@opencode/*@2.6.3`、`@opentui/*@0.9.18`（只改 devDependencies 和 lock 文件，peer 不变）；`model.ts` 补上 `timeout`；README 改为"已核对 2.6.3"。
- 验收：`bun test`、`tsc --noEmit`、`check:exports` 全部通过；对长时间 Code 任务按 `n` 后，`p/d/r` 仍然有响应。

### P1：用官方 update 实现原地编辑
1. `client.ts` 新增 `update`，并做功能检测。
2. 编辑入口 `e`：先实现第一层（名称、过期时间、timeout、State）和第二层（Prompt 的触发器与内容）。
3. 第三层（Shell/Code/子代理/Event 的结构性修改）：识别 403/400，显示服务端原文加中文解释，并提供"去所属会话交给 Agent 修改"的跳转。
4. 详情显示 timeout；帮助补充编辑语义和"删除可释放卡死运行"。
5. running 快速轮询退避。
- 验收：编辑后 id、runCount、sessionID 不变；`false` 能清除；`null` 能重置 State；prompt 设置 timeout 时显示 400 文案。

### P2：性能与体验
1. "当前项目"范围（`list({directory})`），可以设为默认。
2. 写操作用返回的 Info 局部更新；可选用 `get` 刷新单行。
3. 间接事件触发刷新（例如 `data.on("shell.exited")`、`session.inbox.enqueued` 中 id 以 `msg_aut_` 开头的消息）。**需要先验证事件字段是否足够**【推断】。
4. 列表加"超时"标签；`retry_at` 退避期间的显示优化。
5. Rust compat 宿主防御：`renderer.root.on` 不存在时跳过测量。

---

## 9. 升级后的回归测试方案

### 9.1 自动化测试（仓库内）
| 用例 | 文件 | 要点 |
|---|---|---|
| `update` 入参映射 | `client.test.ts` | `automationID` 映射；`expires:false`、`timeout:false`、`state:null` 原样透传；省略的字段不出现在请求体里 |
| 功能检测 | `client.test.ts` | 宿主 client 没有 `update` 时 `canUpdate=false`，编辑入口隐藏 |
| 可编辑字段判定 | `model.test.ts` | prompt / code / shell / subagent / event 五类分别返回正确的可改字段；prompt 不提供 timeout |
| timeout 显示 | `window.test.tsx` | 有 `timeout` 时显示"超时 10 minutes"，没有时显示"不限" |
| 立即运行非阻塞 | `window.test.tsx` | `runNow` 返回一个不会 resolve 的 Promise 时，`p/d` 仍然触发回调 |
| 卡死轮询退避 | `tui.test.tsx` | 用假时钟模拟 running 持续 N 分钟后，间隔回到设置值 |
| 错误文案 | `tui.test.tsx` | 模拟 `ForbiddenError` / `InvalidRequestError`（Error 实例，`name=_tag`，见 `client.ts#L3563-L3567`），窗口显示服务端 message |
| 现有 70 个用例 | 全部 | 全部通过 |

### 9.2 真实宿主手工验证（OpenCode 2.6.3，本机 `~/.opencode/bin/opencode`）
> 只在一个临时目录里新建**测试专用**会话和任务，不碰已有的真实任务；测完删除。

1. 在临时会话里让 Agent 建 4 个任务：prompt/every 10 min、code（死循环，`timeout: "5 seconds"`）、code（不设 timeout）、shell（`sleep 120`）。
2. 插件里编辑 prompt 任务的名称、cron、tz、expires（设置后清除）：确认 id、runCount 不变，nextDueAt 重新计算。
3. 编辑 code 任务的 timeout（设置、修改、`false` 清除）和 State（编辑、`null` 重置）：确认成功，并且不会弹出审批。
4. 修改 shell 命令：确认插件显示 403 原文和引导，任务保持原样。
5. 对设了 timeout 的 code 任务按 `n`：约 5 秒后 lastOutcome=failed，lastOutput 为 `Timed out after 5 seconds`。
6. 对不设 timeout 的 code 任务按 `n`：窗口其他操作仍然可用；对它按 `d` 删除后，再看 running 是否消失。
7. 同一个任务连按两次 `n`：第二次显示 `The automation is already running`。
8. 暂停状态下编辑 trigger：仍然是暂停；对已完成的任务设置新的 expires 或 trigger：变为 active。
9. 在 2.5.1 宿主上（可选）：编辑入口隐藏，其余功能正常。
10. 长时间 running 时，观察快速轮询是否按设计退避。

---

## 实施记录

### P0（已完成，未提交）
- "立即运行"不再锁住窗口：`src/native/tui.tsx`（Panel 中的 `launching` 状态和 runNow 回调）、`src/native/window.tsx`（`launching` 属性、`isRunning`、`runnable`）。服务端报错时弹出 toast。请求还在进行时，这一行显示"执行中"，期间按 2 秒轮询。
- 文案：`src/native/i18n.ts`（执行中、Code Mode 超时说明、立即运行的后台说明、`runFailedTitle`）、`README*.md`、`CHANGELOG.md`（Unreleased）。
- 模型：`src/native/model.ts` 新增 `timeout`，修正注释。
- 依赖：devDependencies 升到 `@opencode/*@2.6.3`、`@opentui/*@0.9.18`；peer 不变。重新生成 lock 文件时，`bun` 在 `^1.3.14` 范围内升到 1.4.5。
- 验证：`tsc --noEmit` 0 错误；`bun test` 73/73 通过（新增 3 个用例；把 `tui.tsx` 换回旧实现后，新增用例会失败）；`build` 和 `check:exports` 通过。

### P1（已完成）
- 原地编辑：`src/native/edit.ts`（`editAutomation` 对话框流程）、`src/native/client.ts`（`update`/`canUpdate`、`askAgent`/`canAskAgent`）、`src/native/model.ts`（`editableFields`、`needsApproval`、`wantsApproval`）、`src/native/window.tsx`（`e` 键、编辑按钮、超时字段）、`src/native/tui.tsx`（接线）。
  - 可改：名称、触发器与时区、提示词、Shell 命令、脚本与参数、截止时间、超时、State。
  - 权限为 `ask` 时被拒绝的修改，会在确认后通过 `session.command({ name: "automation" })` 交给创建会话的 Agent。
  - 没有 `update` 的宿主（2.6 以前）不显示编辑入口。
- running 快速轮询退避：持续 2 分钟后，刷新间隔从 2 秒放宽到 15 秒。
- 帮助、README、CHANGELOG 已同步。
- 验证：`tsc` 0 错误；`bun test` 96/96 通过；在隔离的 2.6.3 实例上实测 update 的各个字段，`false`/`null` 语义、`ask` 权限下的拒绝和 `wantsApproval` 识别，以及完整的 `editAutomation` 流程（ID、所属会话、runCount 都保留）。

## 附录 A：本次没有验证的事项

- HTTP `update` 改 code/shell/子代理时，在用户实际权限配置下是否成功：取决于配置里有没有 allow（3.4 节）。
- TUI 退出、HTTP 请求中断时，服务端是否会中断正在进行的手动 Code 运行（5.1 节）。
- TS TUI 连接的服务进程是否就是调度领导者，以及多进程下 `running` 是否可见（5.4 节）。
- 用间接事件刷新时，`shell.exited`、`session.inbox.enqueued` 携带的字段是否足以关联到具体任务（P2-3）。
- 插件在 Rust compat 宿主上的实际加载情况（5.7 节）。

## 附录 B：官方参考

- Releases：[v2.6.0](https://github.com/anomalyco/opencode/releases/tag/v2.6.0)。原文："Edit automations in place without losing history or state, and set an optional `timeout` now that the 30-second code cap is gone"；以及"Code automations no longer stop at 30 seconds by default; set an explicit `timeout` (for example `"30 seconds"`) where needed."
- [v2.6.1](https://github.com/anomalyco/opencode/releases/tag/v2.6.1)：没有 Automation 相关条目。
- [v2.6.3](https://github.com/anomalyco/opencode/releases/tag/v2.6.3)："Display the full command, script or prompt text, input arguments, and resources when approving an automation in the permission prompt. (#72214)"
- PR：
  - [#69833](https://github.com/anomalyco/opencode/pull/69833)："`automation.update` now edits an automation in place. It keeps the id, the owning session, the run count and the saved state… `false` removes `expires` or `timeout`… create now takes an initial `state` too."
  - [#69595](https://github.com/anomalyco/opencode/pull/69595)："This PR removes that limit and adds an optional `timeout` to code and shell automations. With no `timeout`, a run has no time limit." 原文表格："prompt — rejected at create"。
  - [#68471](https://github.com/anomalyco/opencode/pull/68471)："With this change a stuck run blocks only its own automation… Ticks start runs without waiting for them. Each run gets its own fiber."
  - [#68839](https://github.com/anomalyco/opencode/pull/68839)："A process whose config has `automations: false` still claimed `automation:leader`… Now the scheduler loop only counts active automations whose directory has automations on for this process."
