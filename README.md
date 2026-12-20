# Bot Team

> 把 DeepSeek Harness 变成一间「Bot 公司」：每个 Bot 都是真实的 Agent，有独立会话、模型、人格和全套工具。你可以像用 IM 一样单聊、拉群、`@` 派活、评审、讨论、建任务。

`版本 1.3.0` · [许可](#license) · `DSH 0.2.1-rc.x` · `npm dsh-bot-team`


*当前客户端的真实 React 浏览器截图，使用隔离的模拟 API 数据。*

## 这是什么

Bot Team 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的侧栏插件。常见的「多 Agent」是在一次对话里临时开几个子 Agent，聊完即散；Bot Team 把 Bot 做成长期存在的同事：

- 每个 Bot 有名字、头像、独立的 provider / model / reasoning effort / maxTokens，以及独立 Session 记忆；
- 人格与工作规范写在 `BOT.md`，改完下一轮生效；
- 单聊是它的工位，群聊是会议室，任务工具管理工单，评审和讨论组织协作流程；
- 所有 Bot 统一为全能力 Bot：读写文件、搜索、联网、执行命令、Skill；不提供只读版或按角色裁剪工具的版本（`workspace-write` 沙箱，范围受群/单聊工作目录限制）；
- 每个 Bot 都有持久会话，点「查看会话」可在完整历史页面查看所有轮次与执行记录。

## 功能

### 对话

| 能力 | 说明 |
|---|---|
| 单聊 | 每个 Bot 自动拥有一个单聊窗口，不需要 `@`，记忆与群聊相互独立 |
| 群聊 | 群 / 话题、成员管理、`@` 派活、多 `@` 并行回复；未 `@` 的消息仅记录在时间线，后续 `@` 时带入未读上下文 |
| 流式 | 实时流式输出、停止、失败重试、断线补齐 |
| 消息 | 引用回复（群聊回复 Bot 时自动 `@` 原作者）、右键菜单、同作者消息合并、时间分隔、新消息分隔线、回到底部 |
| 输入 | 左下角 **+** 只列出 **文件** 和 **文件夹**。上传的文件存入 DSH 附件库，Bot 拿到只读路径 |
| 指令 | 群聊输入 `@` 选择成员，单独发送 `/new` 开始新会话。Bot 按需调用技能，也可键入 `/` 指定技能 |
| 项目 | **+ → 文件夹** 引入本地项目，单聊和群聊均可用；Bot 在原目录检索、修改和运行任务，输入框支持更换或移除项目 |
| 导出 | 群聊从右上角 **更多 → 导出** 选择 Markdown、HTML 或 PDF（文本可选中、A4 分页、页脚页码）。单聊可直接导出 Markdown |

### 组织与界面

- **首次使用引导**：欢迎页以 **创建 Bot** 为主入口、**创建群聊** 为次入口；**快速上手** 提供三步引导，创建成功后直接进入新 Bot 单聊或新群；
- 欢迎页及侧栏 **开始使用** 仅在没有 Bot 且没有群聊时显示；存在任一即隐藏，已有数据时不能返回欢迎页；删除全部 Bot 和群聊后恢复；欢迎页不显示右侧 Bot 库；
- 单聊、群聊、未分组和自定义分组都能展开 / 收起，群与分组支持拖动排序；
- 左侧栏从 232px 收起成 68px 图标栏，底部 **Bot 管理 / 设置** 上下排列；欢迎页随可用宽度调整卡片布局，窄屏通过导航按钮展开侧栏；
- 深浅色跟随 DSH（light / dark / system），使用 `--bt-*` token，切换即时生效；
- 账号头像、群头像（随机配色 / 10 个 SVG 插画 / 上传）、Bot 头像（按名字生成机器人面具）；
- **设置 → 关于** 提供异步版本检测、兼容更新入口与更新说明；插件启动后自动检查 npm，发现兼容更新时在 **设置** 入口显示小圆点。检测失败不影响聊天；
- **设置 → 数据存储** 集中显示数据、人格文件、单聊和群聊默认工作目录。
- **中文 / English 界面**跟随 DSH 的 **设置 → General → Language** 即时切换；宿主生成的讨论/评审/审批事件消息也会随语言切换，Bot 消息、群名、Bot 名等用户内容保持不变。

### 协作

以下讨论与辩论扩展已纳入 **1.3.0 源码版本**。加载本地目录中的新代码，需要在插件管理中 **disable → enable** 重新加载 Host，再刷新现有页面。完整流程与接口见[讨论与辩论](<https://github.com/shper/dsh-bot-team/blob/main/docs/%E8%AE%A8%E8%AE%BA%E4%B8%8E%E8%BE%A9%E8%AE%BA.md>)。

- **评审**：让另一个 Bot 评审一条消息，返回「通过 / 需修改」结论徽标，可一键「让作者修改」；
- **多成员讨论**：结构化讨论至少 2 人，界面提供快速 2 轮、标准 3 轮、深入 5 轮及自定义 2–20 轮，按观点、质询、收敛推进，穿插小结并可选最终总结；经典讨论支持 1–20 轮，旧工具调用默认 2 轮；
- **1v1 辩论**：正反方各 1 人，可另选独立裁判；双方开篇、交替先手的交叉问答、总结陈词，再由裁判裁决。无裁判不生成胜负；
- **过程控制**：查看阶段与发言者，暂停、继续、重试失败步骤、提前收束、停止，或补充材料与同群历史消息引用；
- **群任务**。用模型工具或 HTTP action 创建任务，设置描述、验收标准、指派、评审者、优先级与依赖。群聊右栏可以切换任务，点击消息里的任务按钮也能查看详情。
  - 点击时间线里的提问、交付、退回或复查决定可定位原消息。退回指向当时的交付版本。源消息可读取时，时间相同的条目按群消息顺序展示；手动验收或退回排在所依据的交付之后。原文删除或不可访问后无法定位。
  - 任务记录和实时执行分开显示。断线后可点「核对执行记录」，同一轮排队在重连后仍待核实。核对只读，不能触发补跑。
  - 展开「任务约定」，对照验收标准或任务描述填写仅适用于本次任务的例外。默认不发送。「拒绝修改」丢弃本地草稿，「确认保存」后，当前群、对话和工作区内该任务下次派发、修改或评审时，执行者或评审者所用的模型服务会收到例外全文。旧版私用记录和原约定变化后的例外需重新确认。请勿填写敏感信息。
  - 例外单独保存在插件任务元数据中，删除任务时清除。插件切换例外版本或执行其他任务时会更换成员的原生会话，避免沿用含例外的输入历史。「撤销例外」清空已保存的文本并停止后续派发时附加例外，无法撤回已经提交的执行、原生会话记录或 Bot 已输出的内容。
  - `task.inspect` 单独返回 `agreement`。`task.agreement` 传 `groupId`、`taskId`、`expectedConversationId`、`scope: "task"`、最新的 `version` 和 `operation`。`confirm` 需要 1 至 2000 字符的 `text`，`revoke` 清空已保存文本。版本过期时重新核对再操作。
  - 进行中的任务可选择接手者。确认旧执行停止后才会启动接手者。若启动失败，可在保留上次进度和最近交付的情况下重试交接。
  - 展开最近交付，选择或填写原文片段并逐条添加批注，点「一起发给执行者」发起一次修改。复查时可看最近两版变化，逐条确认解决，展开已解决项可重新打开。批注保留创建时的片段。
  - HTTP action `task.inspect`、`task.source`、`task.annotate`、`task.resolve`、`task.handoff` 使用 `groupId`、`taskId` 和 `expectedConversationId`。定位传 `messageId`，批注传 `deliveryId` 和 `notes` 数组（每条含 `text`、可选 `excerpt`），解决或重开传 `noteId` 和布尔值 `resolved`，交接传 `assigneeMembershipId` 和当前 `attemptId`。
  - 搜索插件可通过 Host `ctx.get('botTeamTaskSearch').list()` 读取当前对话任务，含 `id`、`groupId`、`groupTitle`、`cwd`、`title`、`status`、`updatedAt`（毫秒）及描述独立行 `分支：…` 或 `branch: …` 提供的 `branch`。Client 同名服务的 `open({groupId, taskId})` 将任务交给已打开或即将挂载的群页面，缺少任一 ID 时返回 `false`。
- **审批**：Bot 需要越界或升权时，聊天区域显示待处理审批卡片，可直接在 Bot Team 中允许一次或拒绝。

### 模型工具

当前工作区在普通会话里提供 10 个群聊工具；Bot 成员禁用写入编排工具以防递归，仍可读取群与任务列表：

```
bot_team_list          bot_team_create_group        bot_team_send         bot_team_review
bot_team_discuss       bot_team_debate              bot_team_discussion_control
bot_team_task_create   bot_team_task_list           bot_team_task_update
```

## 安装

前置：DeepSeek Harness `0.2.1-rc.x`（桌面版或 CLI profile 均可）。

### 桌面版

1. 左侧栏 **插件 / Plugins** → **添加插件**；
2. 填 `dsh-bot-team@1.3.0`（也可以填本地目录绝对路径或 Git 地址）；
3. 安装完成后启用；如果之前启用过，对该 bundle **disable → enable**（或完整重启 DSH）；
4. 刷新页面，左侧栏出现 **Bot Team** 图标。

### CLI

```sh
dsh plugin --profile <profile> add dsh-bot-team@1.3.0
```

安装后同样要重新加载 Host 模块（disable→enable 或重启）。

> `1.3.2` 是当前源码版本；npm 上的公开发行版需按 [发布指南](https://github.com/shper/dsh-bot-team/blob/main/docs/%E5%8F%91%E5%B8%83%E6%8C%87%E5%8D%97.md) 执行 `npm publish`。在发布前安装本机源码，请用本地目录路径。

### 从源码

```sh
git clone https://github.com/shper/dsh-bot-team.git
cd dsh-bot-team
npm install
```

在插件页把 `/path/to/dsh-bot-team` 作为本地目录添加；或让 Agent 执行 `plugin_manager` 的 `install_bundle`，`target` 填这个绝对路径。改完代码需要 disable→enable 或重启，才会加载新的 Host 模块。

> 仓库根目录就是插件目录。从源码安装时先运行 `npm install`，安装 PDF 字体子集化所需的 `fontkit` 依赖。

### 兼容性

`engines.dsh` 为 `^0.2.1-rc.3`，安装在运行中的 DSH 版本上校验（含预发布版本）。DSH 升级到 0.3 后需要先跑一遍回归、再放宽范围并发新版本；用户被拦时可用 exact-version exemption，但会有风险提示。

## 快速开始

打开 **Bot Team**，没有 Bot 且没有群聊时会看到「开始使用」欢迎页。主按钮 **创建 Bot** 是推荐的第一步，也可以从次入口 **创建群聊** 开始；欢迎页右上角 **快速上手** 可查看以下三步：

1. **先认识一位 Bot**：点 **创建 Bot**，起名、选模型、填写 `BOT.md` 人格（可插入 9 套现成人格模板）。创建成功后自动打开它的单聊，直接发消息即可，无需 `@`。
2. **为共同的目标，建一个群**：点侧栏「群聊」右侧 **+**，保存后进入新群，再用右侧「+ 添加」邀请 Bot；同一 Bot 可以参与多个群。
3. **用 @ 邀请它们参与**：在群输入框里用 `@Bot名` 派活，多个 `@` 会并行回复并实时流式显示；随后可以发起评审或多轮讨论。

创建 Bot 或群聊后进入相应会话，欢迎页与侧栏 **开始使用** 隐藏，已有数据时不能返回欢迎页；删除全部 Bot 和群聊后恢复。取消创建会留在欢迎页。首页不显示右侧 Bot 库，全局 Bot 管理可从侧栏底部打开。欢迎页与引导支持中文 / English、light / dark 主题，并随可用宽度调整布局，窄屏可通过导航按钮访问侧栏。

任务可通过 `bot_team_task_create` / `bot_team_task_list` / `bot_team_task_update` 或 HTTP action 管理；群聊侧栏已移除任务面板。

<details>
<summary>浅色欢迎页（当前实现）</summary>


同样来自当前客户端的真实 React 浏览器渲染，API 使用隔离的模拟数据。

</details>

## 它是怎么工作的

| 层 | 做法 |
|---|---|
| Bot | `ctx.agents.create/resume` 创建真实 Agent 与持久 Session；`meta.origin='subagent'` 让它不出现在侧栏 |
| 群消息 | 群消息转成 `UserMessage` 走 `agent.followup()`；`session/event` 与 `agent/assistant-stream` 驱动消息与流式 |
| 人格 | `ctx.systemPrompt.section/context`（agent 作用域）注入 `BOT.md` 与群上下文 |
| 工具 | `ctx.agentPresets.mount` 挂载「全能力」preset；`ctx.tools.restrict` 防止 Bot 递归调用 Team 工具 |
| 数据 | storage domain 内部标识 `bot_team`，实际目录 `storages/dsh-bot-team`（群 / 单聊 / 分组 / Bot / 成员 / 消息 / 讨论 / 任务），不写会话日志 |
| 页面 | 单文件 `client.js` 通过 `window.__ModuleLoader__.load` 注册到 `main` 与 `sidebar.panellist` 槽位 |
| 通道 | `/api/bot-team.*`（bootstrap / messages / events(SSE) / action / file / health），全部在登录态栅栏内 |

> 升级 DSH 后按 [升级检查清单](https://github.com/shper/dsh-bot-team/blob/main/docs/%E5%8D%87%E7%BA%A7%E6%A3%80%E6%9F%A5%E6%B8%85%E5%8D%95.md) 逐项验证。

## 配置

`cordis.patch.yml` 的 `config` 可在 profile 的 patch 层覆盖：

| 字段 | 默认 | 说明 |
|---|---|---|
| `dataDir` | `$DSH_HOME/dsh-bot-team` | 插件数据根目录（人格与工作目录） |
| `botsDir` | `<dataDir>/bots` | `BOT.md` 存放目录 |
| `maxParallelTurns` | 3 | 群级并行回复上限 |
| `maxContextMessages` | 40 | 单轮注入的历史消息上限 |
| `enableModelTools` | true | 是否向普通会话暴露 `bot_team_*` 工具 |
| `dailyTokenBudget` | 5000000 | 每群每日 token 上限 |
| `botSandbox` | true | Bot session 是否显式设为 `workspace-write` |
| `botApprovalPolicy` | ask | `ask`：越界时在群里出现审批卡片；`never`：无头模式直接拒绝 |

Bot 回复不再按小时限制轮数，旧配置中的小时轮数上限会被忽略。每群每日 token 预算仍由 `dailyTokenBudget` 控制，按 Host 本地时间零点重置；并行上限、单 Bot 串行及讨论轮数等调度规则保持不变。

完整字段、HTTP action 与工具参数见 [插件配置与接口](https://github.com/shper/dsh-bot-team/blob/main/docs/%E9%85%8D%E7%BD%AE%E4%B8%8E%E6%8E%A5%E5%8F%A3.md)。

## 数据与隐私

创建群时可向 `group.create` 传入 `advisorWorkspaceId`，指定已有的顾问根工作区。每个实例可启用一个顾问群。智能体团队将其置顶，首次默认展开群聊、收起单聊。窄屏上点进聊天或打开原会话时，侧栏随页面切换收起。工作区侧栏隐藏该目录及其已注册子目录，原会话、归档和定时任务绑定保持不变。

顾问群与普通群使用相同的工具、工作区和审批规则。默认使用独立目录，可在输入框的「+」菜单中选择「文件夹」引入项目，也可在群设置中指定工作目录。更换项目不影响顾问历史。顾问群以成员名称为专业身份，不自动加载单聊人格。工具可访问沙箱允许的资料，群内回复对所有成员可见，请留意分享范围。

实例所有者可在「历史会话」中按标题或顾问筛选、查看 IM 咨询和定时成果。归档内容只读，未归档会话可直接打开。要分享时请自行选择文字并发送，定时任务仍在任务中心管理。

| 路径 | 内容 |
|---|---|
| `$DSH_HOME/storages/dsh-bot-team/` | 群、单聊、分组、Bot、成员、消息、任务、讨论 |
| `$DSH_HOME/dsh-bot-team/bots/<botId>/BOT.md` | 人格与工作规范 |
| `$DSH_HOME/dsh-bot-team/groups/<groupId>/` | 群聊工作目录 |
| `$DSH_HOME/dsh-bot-team/direct/<botId>/` | 单聊工作目录 |

- 启动时自动把旧的 `storages/bot_team/` 实体目录迁到 `storages/dsh-bot-team/`，旧路径保留为兼容目录链接；已有记录和后续写入均位于新目录。使用自定义 JSON 存储根目录时，在该根目录下做同样迁移。
- 插件不向任何第三方服务上传数据；Bot 的模型请求走你在 DSH 里配置的 provider。
- Bot 默认拥有 `workspace-write` 的文件与命令能力，范围受工作目录限制。把它们指向敏感目录之前，请先确认这是你想要的。

## 仓库结构

```
host/              服务、存储、Agent 与协作逻辑
locale/            中英文本
test/              回归测试与测试辅助
docs/              使用、接口、发布与升级文档
  assets/          文档使用的截图
index.js           Host 入口
client.js          Web 客户端
cordis.patch.yml   插件与 Bot 工具预设
package.json       包元数据、依赖与验证命令
README.md          项目入口与开发说明
CHANGELOG.md       各版本修改记录
LICENSE            上游 MIT 许可证
LICENSE-MITNC      本分支自有改动的许可证
```

仓库根目录同时是 npm 包根目录；开发、测试与打包命令均在这里运行。安装已有源码时直接选择包含 `package.json` 的仓库目录。

## 开发

宿主侧是普通 ESM，不 import 任何 `@deepseek-ai/*` 包；客户端是单文件 `client.js`，React 来自平台模块表。PDF 导出用 `fontkit` 读取并子集化系统 CJK 字体（唯一运行时依赖）；其余测试不依赖第三方包、不调用真实模型、不访问个人数据。

在仓库根目录运行：

```sh
npm install          # 安装唯一运行时依赖 fontkit（PDF 字体子集）
npm run check        # node --check：index.js / client.js / host/*.js
npm test             # 隔离回归测试；部分 PDF 用例按系统字体条件运行或跳过
npm pack --dry-run   # 查看真正会被发布的文件
```

发布前自检，以及 npm / Git / 插件市场索引三条发布路线见 [https://github.com/shper/dsh-bot-team/blob/main/docs/%E5%8F%91%E5%B8%83%E6%8C%87%E5%8D%97.md](docs/发布指南.md)。

## 已知限制

- 分组只有一层；展开 / 收起是浏览器本地偏好，不跨设备同步；
- 同一群只允许一个未结束的讨论或辩论；`paused` 仍占用该位置，阻止新流程、`/new` 和切换项目。停止后若原生执行尚忙，会保留 `stopping`，需要等待并重新检查；
- 讨论视角、正反方和裁判是临时提示，仍复用成员的原会话；不保证角色或立场之间的记忆隔离；
- 任务队列是 Engine 内存态，重启后排队标记丢失（任务仍为进行中）；
- Markdown 渲染较轻量：无语法高亮，图片未支持；
- PDF 使用系统 CJK 字体（macOS 优先 Hiragino Sans GB / Arial Unicode（宋体等无嵌入许可的字体自动跳过）；Windows/Linux 用常见中文字体）；没有 CJK 字体时导出返回 501，可用 `pdfFontPath` 指定字体文件；PDF 为轻量排版（无图片/头像、链接不可点击、emoji 可能缺字），正文文本可选中与搜索；
- 语言只覆盖界面与宿主事件消息；Bot 的回复、群名/Bot 名、人格模板正文、部分宿主错误仍按原语言显示；
- Bot 的操作边界由群/单聊工作目录、`botSandbox` 与审批策略共同约束。

新建会话前会检查当前与历史会话的活动。支持通过宿主的子代理服务检查运行归属，也兼容旧版 Agent 注册表。存在运行中的后代或无法确认归属时，切换会暂停。

## 文档

- [版本变更记录](CHANGELOG.md)
- [完整功能、HTTP 通道与配置](https://github.com/shper/dsh-bot-team/blob/main/docs/%E9%85%8D%E7%BD%AE%E4%B8%8E%E6%8E%A5%E5%8F%A3.md)
- [使用指南](https://github.com/shper/dsh-bot-team/blob/main/docs/%E4%BD%BF%E7%94%A8%E6%8C%87%E5%8D%97.md)
- [讨论与辩论：流程、工具、API 与恢复边界](<https://github.com/shper/dsh-bot-team/blob/main/docs/%E8%AE%A8%E8%AE%BA%E4%B8%8E%E8%BE%A9%E8%AE%BA.md>)（1.3.0 源码版本）
- [顾问身份、结果投影与文件交付](docs/advisor-identity.md)
- [发布指南](https://github.com/shper/dsh-bot-team/blob/main/docs/%E5%8F%91%E5%B8%83%E6%8C%87%E5%8D%97.md)
- [升级检查清单](https://github.com/shper/dsh-bot-team/blob/main/docs/%E5%8D%87%E7%BA%A7%E6%A3%80%E6%9F%A5%E6%B8%85%E5%8D%95.md)
- [消息执行过程](https://github.com/shper/dsh-bot-team/blob/main/docs/%E6%B6%88%E6%81%AF%E6%89%A7%E8%A1%8C%E8%BF%87%E7%A8%8B.md)
- [后台会话与完整日志](https://github.com/shper/dsh-bot-team/blob/main/docs/%E5%8E%9F%E7%94%9F%E4%BC%9A%E8%AF%9D%E4%B8%8E%E5%AE%8C%E6%95%B4%E6%97%A5%E5%BF%97.md)
- [新建会话：数据模型与接口](https://github.com/shper/dsh-bot-team/blob/main/docs/%E6%96%B0%E5%BB%BA%E4%BC%9A%E8%AF%9D.md)

当前源码版本为 `1.3.2`；各版本修改见 [CHANGELOG](CHANGELOG.md)，详细提交与历史验收记录可通过 Git 历史查阅。临时预览、调研副本和一次性工具不纳入维护目录。

## License

[shper](https://github.com/shper) 的上游项目沿用 [MIT 许可证](LICENSE)。DeeliN221 持有版权的原创改动采用 [MITNC-1.0](LICENSE-MITNC)。

## English

**Bot Team** is a DeepSeek Harness plugin for long-lived agent colleagues. Every bot is a real DSH agent with its own persistent session, model, `BOT.md` persona and full toolset (files, search, web, commands inside a `workspace-write` sandbox). Each bot gets a direct chat; groups support `@mention` dispatch, parallel streaming replies, peer review and multi-round discussions. Task tools and HTTP APIs support priorities, dependencies, review/acceptance and a dispatch queue; the group sidebar task panel and its creation entry have been removed. Data lives in the `bot_team` storage domain and `$DSH_HOME/dsh-bot-team/`; group conversations never pollute session logs.

Source version **1.3.0** adds structured discussions, 1v1 debates with an optional independent judge, and pause/resume/retry/finish/stop/context controls. Existing discuss tool calls still default to classic two-round discussions. Reload the local plugin Host with disable → enable, then refresh the page; see the [discussion and debate guide](<https://github.com/shper/dsh-bot-team/blob/main/docs/%E8%AE%A8%E8%AE%BA%E4%B8%8E%E8%BE%A9%E8%AE%BA.md>).

Version **1.2.1** fixes execution history loading and live token totals. **Open full session** now opens a separate read-only history page with an explicit return button; returning preserves the original execution entry, chat draft and scroll position. Member and sidebar session entries use the same history reader, including saved sessions from earlier replies. The hourly reply limit has been removed; daily token budgets remain in effect.

```sh
# Desktop: Plugins → Add plugin → dsh-bot-team@1.3.0, then reload
dsh plugin --profile <profile> add dsh-bot-team@1.3.0
```

`1.3.0` is the current source version; these npm installation examples apply once that version is published. Use a local directory to install the source before publication.

Requires DSH `0.2.1-rc.x`. The UI follows DSH's zh/en language setting, and group timelines export to Markdown, HTML, or a paginated PDF with selectable text. The upstream plugin by shper remains under [MIT](LICENSE). [MITNC-1.0](LICENSE-MITNC) applies only to original contributions whose copyright belongs to DeeliN221.
