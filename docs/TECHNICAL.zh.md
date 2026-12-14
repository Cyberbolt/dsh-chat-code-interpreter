# 技术细节

面向用户的概览在 [README.zh.md](../README.zh.md)；[English technical details](TECHNICAL.md)。
本文档把实现、安全与维护细节从首页移到这里。

## 模型得到什么

`run_python` 在 Monty worker 中执行一段代码，返回最后一个表达式的值以及捕获的 `print`
输出。参数对象接受 `code`（必填）、`save_as`（可选的 Python 模块名）与 `reset`（可选布尔值）。

- **状态** — 变量、函数与 import 在同一个会话内跨调用保留。第 5 个会话需要解释器时，
  最久未用的空闲解释器会休眠到 Harness 缓存，并在下次调用时恢复。`reset: true` 会开启
  新会话。
- **文件** — 每次调用在 `/work`（也是工作目录）挂载一个私有草稿目录；它由 `save_as`
  保存的模块在每次调用前重建，代码直接写入的文件只在本次调用内有效。
- **执行上限** — 每次调用 30 秒。超时让本次调用失败，但会话和变量保留。
- **内存** — 每会话 256 MB；沙箱 sleep 累计 5 秒；递归深度 1000；单次 feed 通过 overlay
  挂载最多写入 1 MB。
- **隔离** — 无网络、无宿主文件、无环境变量、无 Shell、无第三方包、无 FFI。
- **失败** — Python 异常是带 traceback 的工具结果，turn 继续；只有解释器基础设施故障才
  让工具调用失败。
- **值** — 按 Python 风格输出：tuple 保留 `(...)`，set 用 `{...}`，大整数不加引号。

Monty 实现的是 **CPython 3.15 的子集**：支持的构造与 3.15 一致，不支持的构造抛
`NotImplementedError`，缺失模块抛 `ModuleNotFoundError`，少数内建函数有静默差异。工具
描述要求模型改写构造而不是重试，并指向
<https://pydantic.dev/docs/monty/limitations/> 获取最新清单。聊天模式没有 skill 工具，
契约全部放在描述里，因此不额外挂载 SKILL。

## 会话卡片（浏览器半）

Web 与 Desktop 的对话记录不显示通用 JSON 行：`client/client.js` 在 keyed
`tool.call.toolview` 槽位里为 `run_python` 注册了一张卡片。

- **一个包、两条行**：Chat 预设行负责安装工具。另一条 profile 级行
  （`chat-code-interpreter-ui`，`installTool: false`）只为浏览器半存在 —— Web 客户端只从
  **包级 Loader 入口**发现 `dsh.client`，而预设里的行位于独立、不被遍历的预设树中。
  `src/index.ts` 对这条行直接返回，因此 `run_python` 仍然只属于聊天模式；删掉这条行，
  卡片消失，工具本身照常工作。
- **无打包器、不 import Harness 包**：浏览器半是手写的
  `window.__ModuleLoader__.load({ id, factory })` 产物，只从模块表请求 `react`。它不加载
  任何 `@deepseek-ai/*` 客户端包；结构、行高与配色照抄宿主原语与主题令牌。
- **只从日志重建**：卡片读取调用参数（`PartialArguments`，模型还在写代码时就能拿到流式
  源码）与已记录的结果文本。`parseOutput()` 识别 `src/tool/render.ts` 产出的分段格式 ——
  也包括 0.3 之前的旧格式 —— 因此旧会话无需重跑就能得到同样的卡片。
- **自写 Python 高亮**：一个小型线性 tokenizer 给注释、字符串、数字、关键字、常量、
  `def`/`class` 名、装饰器与运算符上色。颜色取自主题的 `--shiki-token-*` 自定义属性
  （亮色在 `:root`、暗色在 body 覆盖），因此与 markdown 代码块一致；所有规则都回退到
  `--dsw-alias-*`，文件里没有写死任何颜色。
- **失败可降级**：`apply` 与渲染模型各自捕获异常：槽位缺失或 Host 形状意外时保留通用行，
  不会把对话记录刷白。
- **验证**：`tests/unit/client/card.test.ts` 用 React 桩和真实 renderer 的输出直接执行发布
  产物，覆盖 preparing、dispatched、成功、工具失败、Python 失败、旧格式与窗口截断；
  线上检查通过 `cordis_inspect` 读取槽位占用者。

## 草稿

`save_as` 把一次调用的源码变成后续调用可用的模块：

1. `run_python(code="VALUE = 41", save_as="lib")` 记录源码。
2. 下一次调用可以 `import lib` 并读取 `lib.VALUE`。

草稿**从会话日志派生**，不依赖隐藏目录：插件折叠已提交的 `tool/call` 事件。因此：

- fork 会继承所复制历史的草稿，之后两条分支各自独立演进；
- 重启后 resume 会从日志重建草稿；
- compaction 与 tool-result pruner 不会改动 `tool/call`，草稿始终精确；
- 不写 workspace；唯一的隐藏状态是下文所述的休眠快照。

模块在每个 Monty 会话中只 import 一次。保存新版本后，使用 `reset: true` 或
`exec(open('/work/<name>.py').read())`；`reset` 会清空变量，草稿仍在。重复保存同名模块
会更新后续调用使用的草稿，并在结果中说明；本会话中已经执行过的 import 仍保留旧版本。

命名与大小限制：每会话最多 32 个草稿模块、1 MB 草稿源码；单次代码上限 128 KB；模块名
必须是纯 Python 标识符（`[A-Za-z_][A-Za-z0-9_]*`）、最多 64 个字符，绝不能是路径。

## 休眠

每个聊天会话占一个解释器。由于可能同时开多个聊天，最多只保留 4 个热解释器：第 5 个
会话需要解释器时，最久未用的空闲解释器会被序列化成不透明的 Monty dump，写到
`$DSH_HOME/cache/dsh-chat-code-interpreter/snapshots/` 下并关闭其 worker。该会话下一次
调用会先恢复 dump 再执行，因此变量、import 与函数定义都会回来；结果里 `restored` 为
`true`，模型也会看到一行提示。

- dump 是绑定版本的不透明字节。损坏、过期、超过 64 MiB、由更早的 Harness 进程写入、
  或被 Monty 拒绝（例如升级之后）的 dump 会被删除，该次调用改为全新解释器：
  `fresh: true`，变量丢失，草稿仍然生效。
- 快照单会话上限 64 MiB，缓存目录总量上限 256 MiB（淘汰最旧）；超过七天以及超过一小时
  的中断临时文件会在插件激活时清扫。取 dump 超过 5 秒即放弃。
- 休眠只在进程内有效：Harness 重启、插件重载和 fork 都不会继承变量。需要跨这些场景
  保留的内容请用 `save_as` 保存。
- 只有空闲解释器能休眠，多个会话同时调用时最多可能有 6 个解释器存活（worker 池上限）；
  4 限制的是热会话数量，不是并发调用数。取 worker 最多等待 20 秒。

## 安全模型

Monty 是语言级沙箱，没有环境权限。插件只暴露每次调用生成的 overlay 目录，不提供宿主
函数、模块或网络。overlay 在 feed 结束时丢弃沙箱写入，因此只有 `save_as`（模型给模块名、
插件生成路径）会留下痕迹 —— 在会话日志里，而不是磁盘上。

休眠是会话日志之外唯一写出的解释器状态：Harness 缓存下的不透明 Monty dump，绝不写
workspace。快照文件位于 `0700` 目录中、权限 `0600`，带格式版本、长度、SHA-256 校验与
写入进程标识；会话释放或插件卸载时删除，进程被强杀留下的文件会被判定不可用并在七天后
清扫。校验只能证明完整性，不证明真实性：缓存目录属于插件同一用户。

暂存目录位于 `$DSH_HOME/cache/dsh-chat-code-interpreter/`，每次调用后删除；进程崩溃留下
的陈旧目录会在插件激活时清扫。

## 限制与已知行为

- 每个聊天会话一个解释器；最多保留 4 个热解释器。超出时最久未用的**空闲**解释器休眠，
  其变量在下次调用时恢复。
- 休眠是尽力而为：状态超过 64 MiB、dump 失败或超时、文件超过七天、写入进程或 Monty
  版本不同，都会丢弃该快照并丢失该会话变量；下次调用会报告 `fresh: true`，草稿不受影响。
- 插件 HMR 重载也会重置解释器变量，但不影响草稿。
- 协议与工具超时：卡死的 worker 60 秒、工具 45 秒、单次 feed 30 秒。
- 输出与值超限时截断并显式标记：stdout 8192、stderr 4096、渲染值 8192、traceback
  8192 字符。
- 自定义模块名若与标准库模块同名会被标准库遮蔽（仅限非 builtin 名称）；请使用非标准库
  名称。

## 升级须知

官方 Chat 预设在 [`cordis.patch.yml`](../cordis.patch.yml) 中被整块重述，因为 Loader 对
目标行是替换整个 `config`、不是深合并。DeepSeek Harness 更新 Chat 预设时，运行
`pnpm sync:preset` 从已安装的 Harness 重新生成该文件。

`pnpm check:preset` 会把本文件与当前安装比对，漂移即失败；`pnpm sync:preset --check`
在文件过期时失败。两者在未设置 `DSH_INSTALL_DIR` 时（例如 CI）自动跳过。

插件支持 Harness `0.3.0-rc.1` 及更新版本，不设上限：用到的 Host 形状镜像在
[`src/dsh/contracts.ts`](../src/dsh/contracts.ts) 与
[`src/dsh/paths.ts`](../src/dsh/paths.ts)，由 `tests/compat` 对照真实包验证。策略、
兼容表与新版本 Harness 的适配步骤见 [COMPATIBILITY.zh.md](COMPATIBILITY.zh.md)。

如果从 Web UI 编辑过 Chat 预设，那条 profile 级覆盖的优先级更高，工具会从聊天模式消失；
请把解释器行合并进 profile patch，或删除该覆盖。

`@pydantic/monty` 精确锁定版本，因为工具契约暴露了它的资源上限与错误类别。升级时请重新
运行 `pnpm check`。

## 开发

```sh
pnpm install
pnpm check          # build、typecheck、lint、format、测试、包与预设检查
pnpm test:unit      # 纯逻辑
pnpm test:integration   # 真实 Monty worker 池
pnpm sync:preset    # 从已安装 Harness 重新生成 cordis.patch.yml
```

当 bundle 以本目录链接安装时，修改代码后执行 `pnpm build`，再让 Agent 调用 `dsh_reload`
（或在 **Plugins** 中重新启用该 bundle）即可加载宿主侧改动；预设改动会在新建 Chat
会话时生效。

源码结构：

- `src/index.ts` — 包入口：插件元数据与 `apply`。
- `src/plugin.ts` — 组装层：构建 runtime、注册工具、回收资源。
- `src/dsh/` — 插件用到的 Host 契约与 `$DSH_HOME` 路径的本地镜像。
- `src/core/` — 共享契约、限额、文本与取消辅助。
- `src/tool/` — `run_python` 定义、参数校验、描述与渲染。
- `src/runtime/` — 单次调用：折叠草稿、暂存、执行、组装；暂存清理。
- `src/drafts/` — 会话日志草稿折叠与每会话游标。
- `src/sandbox/` — Monty 池、休眠快照、加载器与错误分类。
- `scripts/check-*.mjs` — 包静态检查与预设一致性检查。

依赖只向下：`core` 是共享内核；`drafts`、`sandbox` 只能依赖 `core`；`runtime` 依赖
`core` 与 `drafts`；`tool` 依赖 `core` 与 `runtime`；`plugin.ts` 负责装配，`index.ts` 只
依赖 `plugin.ts`。ESLint 会强制这组方向。

编译后的产物只 import `@pydantic/monty`：插件把用到的 Host 形状全部镜像到本地，因此已发布
安装不解析任何 DeepSeek Harness 包，`.d.ts` 也保持自包含。`pnpm check:package` 会强制这
两条规则。

## 发布

`.github/workflows/publish.yml` 在每次 push 到 `main` 时运行，也可以从 `main` 手动 dispatch；
第一步拒绝任何其他 ref，因为这个 job 手里的 token 能写 Release。run 会先安装依赖，再由
`pnpm check:publish` 完成构建、类型检查、lint、单元与集成测试、包形状检查，并断言 `npm pack`
真正会带上的文件列表。

npm 侧走绑定到本仓库与该工作流文件名的 trusted publisher，所以仓库里没有 token。只有当
`package.json` 的版本还不在 registry 上时才发布，并拒绝占位版本用的 `0.0.0-*` 区间；已存在的
版本直接跳过，所以重跑同一次 run 是无害的。

同一个 job 接着给该版本打 tag、发 GitHub Release：tag 与标题是 `v<version>`，notes 由上一次
release 之后合并的 PR 自动生成，带后缀的版本（如 `0.2.0-rc.1`）标成 prerelease。tag 打在本次
run 所在的提交（默认分支末端）上：当目标提交的 `.github/workflows/` 与末端不一致时，Releases
API 会索要 `workflows` scope，而 `GITHUB_TOKEN` 永远拿不到它。这一步是幂等的，并且在 npm 上已有
该版本时也会跑，所以重跑能补上漏掉的 tag 或 Release。

所以一次发布是：改 `package.json` 版本 → 合进 `main` → 盯一眼工作流。本地先跑
`pnpm check:publish`，就能在 CI 之前看到 tarball 断言的结果。

## 卸载

从 **Plugins** 移除 bundle 即可。Chat 预设回到官方定义；插件没有新增任何会话事件，唯一
残留是 Harness 缓存下的暂存目录与过期休眠快照（下次激活自动清扫，也可随时删除）。
