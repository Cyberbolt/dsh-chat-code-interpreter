# dsh-chat-code-interpreter

为 **DeepSeek Harness 聊天模式** 提供的沙箱化 Python 解释器，基于
[Pydantic Monty](https://github.com/pydantic/monty)。它只给聊天 Agent 一个工具
`run_python`，不提供文件、Shell 或网络能力。

本 bundle 覆盖官方 `chat` Agent 预设，并在其中多挂载一个插件。其他预设、工作区与
宿主工具都不受影响。

## 模型得到什么

`run_python` 在 Monty worker 中执行一段代码，返回最后一个表达式的值以及捕获的
`print` 输出。

| 能力     | 行为                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 状态     | 变量、函数与 import 在同一个会话内跨调用保留。第 5 个会话需要解释器时，最久未用的空闲解释器会休眠到 Harness 缓存，并在下次调用时恢复。`reset: true` 会开启新会话。 |
| 文件     | 每次调用在 `/work`（也是工作目录）挂载一个私有草稿目录；它由 `save_as` 保存的模块在每次调用前重建，代码直接写入的文件只在本次调用内有效。                          |
| 执行上限 | 每次调用 30 秒。超时让本次调用失败，但会话和变量保留。                                                                                                             |
| 内存     | 每会话 256 MB；沙箱 sleep 累计 5 秒。                                                                                                                              |
| 隔离     | 无网络、无宿主文件、无环境变量、无 Shell、无第三方包、无 FFI。                                                                                                     |
| 失败     | Python 异常是带 traceback 的工具结果，turn 继续；只有解释器基础设施故障才让工具调用失败。                                                                          |
| 值       | 按 Python 风格输出：tuple 保留 `(...)`，set 用 `{...}`，大整数不加引号。                                                                                           |

Monty 实现的是 **CPython 3.15 的子集**：支持的构造与 3.15 一致，不支持的构造抛
`NotImplementedError`，缺失模块抛 `ModuleNotFoundError`，少数内建函数有静默差异。
工具描述要求模型改写构造而不是重试，并指向
<https://pydantic.dev/docs/monty/limitations/> 获取最新清单。聊天模式没有 skill
工具，契约全部放在描述里，因此 v1 不额外挂载 SKILL。

### 草稿

`save_as` 把一次调用的源码变成后续调用可用的模块：

1. `run_python(code="VALUE = 41", save_as="lib")` 记录源码。
2. 下一次调用可以 `import lib` 并读取 `lib.VALUE`。

草稿**从会话日志派生**，不依赖隐藏目录：插件折叠已提交的 `tool/call` 事件。因此：

- fork 会继承所复制历史的草稿，之后两条分支各自独立演进；
- 重启后 resume 会从日志重建草稿；
- compaction 与 tool-result pruner 不会改动 `tool/call`，草稿始终精确；
- 不写 workspace；唯一的隐藏状态是下文所述的休眠快照。

模块在每个 Monty 会话中只 import 一次。保存新版本后，使用 `reset: true` 或
`exec(open('/work/<name>.py').read())`；`reset` 会清空变量，草稿仍在。重复保存同名
模块会更新后续调用使用的草稿，并在结果中说明；本会话中已经执行过的 import 仍保留
旧版本。

### 休眠

每个聊天会话占一个解释器。由于可能同时开多个聊天，最多只保留 4 个热解释器：第 5
个会话需要解释器时，最久未用的空闲解释器会被序列化成不透明的 Monty dump，写到
`$DSH_HOME/cache/dsh-chat-code-interpreter/snapshots/` 下并关闭其 worker。该会话
下一次调用会先恢复 dump 再执行，因此变量、import 与函数定义都会回来；结果里
`restored` 为 `true`，模型也会看到一行提示。

- dump 是绑定版本的不透明字节。损坏、过期、超过 64 MiB、由更早的 Harness 进程写入、
  或被 Monty 拒绝（例如升级之后）的 dump 会被删除，该次调用改为全新解释器：
  `fresh: true`，变量丢失，草稿仍然生效。
- 快照单会话上限 64 MiB，缓存目录总量上限 256 MiB（淘汰最旧）；超过七天以及写入
  中断留下的临时文件会在插件激活时清扫。
- 休眠只在进程内有效：Harness 重启、插件重载和 fork 都不会继承变量。需要跨这些
  场景保留的内容请用 `save_as` 保存。

## 安装

插件需要自己的 `node_modules`（Monty 平台包），所以先安装依赖：

```sh
pnpm install
pnpm check
```

然后把本目录作为 bundle 添加：

- **Plugins** → **Add plugin** → 本目录的绝对路径，或
- `plugin_manager` 工具的 `install_bundle`，target 为本目录。

之后请**新建一个 Chat 会话**：已存在的会话会保留它开始时使用的预设版本。通常无需
重启 DeepSeek Harness。

要求：DeepSeek Harness `0.3.0-rc.1`（Desktop 或 Web 应用 bundle），Node.js
22.18+（自带的 Electron 运行时满足）。Monty 提供 macOS、Linux、Windows 的
x64/arm64 worker。

## 升级须知

官方 Chat 预设在 [`cordis.patch.yml`](./cordis.patch.yml) 中被整块重述，因为
Loader 对目标行是替换整个 `config`、不是深合并。DeepSeek Harness 更新 Chat 预设时，
请同步修改这个文件。

`pnpm check:preset` 会把本文件与当前安装比对，漂移即失败；未设置
`DSH_INSTALL_DIR` 时（例如 CI）自动跳过。

如果从 Web UI 编辑过 Chat 预设，那条 profile 级覆盖的优先级更高，工具会从聊天模式
消失；请把解释器行合并进 profile patch，或删除该覆盖。

`@pydantic/monty` 精确锁定版本，因为工具契约暴露了它的资源上限与错误类别。升级时
请重新运行 `pnpm check`。

## 开发

```sh
pnpm install
pnpm check          # build、typecheck、lint、format、测试、包与预设检查
pnpm test:unit      # 纯逻辑
pnpm test:integration   # 真实 Monty worker 池
```

当 bundle 以本目录链接安装时，修改代码后执行 `pnpm build`，再让 Agent 调用
`dsh_reload`（或在 **Plugins** 中重新启用该 bundle）即可加载宿主侧改动；预设改动
会在新建 Chat 会话时生效。

源码结构：

| 路径                    | 职责                                                       |
| ----------------------- | ---------------------------------------------------------- |
| `src/tool.ts`           | `run_python` 定义、参数校验、agent 清理                    |
| `src/runtime.ts`        | 单次调用：折叠草稿、生成暂存目录、执行、组装结果           |
| `src/sandbox.ts`        | Monty 池、每会话 REPL、LRU、取消、崩溃                     |
| `src/snapshots.ts`      | 休眠快照：格式、配额、校验与清扫                           |
| `src/drafts.ts`         | 确定性的 `tool/call` 折叠与草稿上限                        |
| `src/session-drafts.ts` | 每会话增量折叠游标                                         |
| `src/staging.ts`        | 每次调用的暂存目录与清理                                   |
| `src/normalize.ts`      | 把 Monty 值（`Map`、`Set`、`BigInt`、bytes、实例）转成文本 |
| `src/errors.ts`         | Python 失败与解释器基础设施失败的区分                      |
| `scripts/check-*.mjs`   | 包静态检查与预设一致性检查                                 |

编译后的产物只 import `@pydantic/monty` 与 `@deepseek-ai/dsh-home-paths`；所有
DeepSeek Harness 引用都是 type-only，避免已发布安装因重复模块实例破坏
`instanceof` 判断。

## 安全模型

Monty 是语言级沙箱，没有环境权限。插件只暴露每次调用生成的 overlay 目录，不提供
宿主函数、模块或网络。overlay 在 feed 结束时丢弃沙箱写入，因此只有 `save_as`
（模型给模块名、插件生成路径）会留下痕迹——在会话日志里，而不是磁盘上。

休眠是会话日志之外唯一写出的解释器状态：Harness 缓存下的不透明 Monty dump，绝不写
workspace。快照文件位于 `0700` 目录中、权限 `0600`，带格式版本、长度、SHA-256 校验与
写入进程标识；会话释放或插件卸载时删除，进程被强杀留下的文件会被判定不可用并在七天后
清扫。校验只能证明完整性，不证明真实性：缓存目录属于插件同一用户。

暂存目录位于 `$DSH_HOME/cache/dsh-chat-code-interpreter/`，每次调用后删除；进程崩溃
留下的陈旧目录会在插件激活时清扫。

## 限制与已知行为

- 每个聊天会话一个解释器；最多保留 4 个热解释器。超出时最久未用的**空闲**解释器休眠，
  其变量在下次调用时恢复。因为只有空闲解释器能休眠，多个会话同时调用时最多可能有 6 个
  解释器存活（worker 池上限）；4 限制的是热会话数量，不是并发调用数。
- 休眠是尽力而为：状态超过 64 MiB、dump 失败或超时、文件超过七天、写入进程或 Monty
  版本不同，都会丢弃该快照并丢失该会话变量；下次调用会报告 `fresh: true`，草稿不受影响。
- 插件 HMR 重载也会重置解释器变量，但不影响草稿。
- 每会话最多 32 个草稿模块、1 MB 草稿源码；单次代码上限 128 KB。
- 输出与值超限时截断并显式标记。
- 自定义模块名若与标准库模块同名会被标准库遮蔽；请使用非标准库名称。

## 卸载

从 **Plugins** 移除 bundle 即可。Chat 预设回到官方定义；插件没有新增任何会话事件，
唯一残留是 Harness 缓存下的暂存目录与过期休眠快照（下次激活自动清扫，也可随时删除）。

## 许可证

MIT。见 [`LICENSE`](./LICENSE) 与 [`THIRD_PARTY_NOTICES.zh.md`](./THIRD_PARTY_NOTICES.zh.md)。
