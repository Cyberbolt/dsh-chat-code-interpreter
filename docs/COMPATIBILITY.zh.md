# DeepSeek Harness 兼容性

本插件支持 **DeepSeek Harness `0.3.0-rc.1` 及更新版本**，包括本插件发布之后才出现的版本。
策略与 `dsh-iphone-mirroring` 相同：声明最低版本、不设上限、在本地镜像 Host 形状，并用漂移
检查把 Harness 的破坏性变化变成一次可审阅的适配，而不是静默失效。

## 支持的版本

- `engines.dsh` 是 `>=0.3.0-rc.1`。DSH 在安装与激活时检查它：下界被强制执行，更新的版本则
  直接放行。这里刻意不设上限 —— 今天写下的范围不可能预知哪些未来版本仍然可用。
- `devDependencies` 把四个 `@deepseek-ai/*` 包钉在最低版本，只用于校验本地镜像；发布产物
  不依赖任何 DSH 包。
- `0.3.0-rc.1` 是最低支持版本，更旧的 Harness 不受支持。
- 当前 npm `next` 标签的 `0.3.0-rc.2` 已针对本构建验证：`0.3.0-rc.1` 与 `0.3.0-rc.2` 的
  升级指引没有改动下表任何表面，Chat 预设也没有变化。

## 插件用到的 Harness 表面

| Harness 表面                                                  | 使用位置                                             | 镜像位置               | 验证方式                                                                    |
| ------------------------------------------------------------- | ---------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------- |
| `ctx.tools.register(tool)` 与 `ToolDefinition` 形状           | `src/plugin.ts`、`src/tool/tool.ts`                  | `src/dsh/contracts.ts` | `tests/compat/contracts.test-d.ts`、`tests/compat/host.test.ts`             |
| 工具参数/输出 JSON Schema                                     | `src/tool/schema.ts`                                 | `src/dsh/contracts.ts` | `tests/compat/host.test.ts`（Host 校验器必须接受）                          |
| `ToolRunContext`（`signal`、`callId`、`agent`）               | `src/tool/tool.ts`                                   | `src/dsh/contracts.ts` | 类型断言                                                                    |
| `Agent.session`、`Agent.ctx.effect`                           | `src/tool/tool.ts`                                   | `src/dsh/contracts.ts` | 类型断言                                                                    |
| 会话日志（`seq`、`readEvents`）与 `tool/call` 负载            | `src/drafts/`                                        | `src/dsh/contracts.ts` | 类型断言、畸形事件测试                                                      |
| 官方 Chat 预设（`preset-chat`）                               | `cordis.patch.yml`                                   | 整块重述的文件         | `pnpm check:preset`、`pnpm sync:preset --check`、每周巡检                   |
| `$DSH_HOME/cache` 路径解析                                    | `src/runtime/staging.ts`、`src/sandbox/snapshots.ts` | `src/dsh/paths.ts`     | `tests/compat/host.test.ts` 与 Host helper 逐项对比                         |
| keyed 的 `tool.call.toolview` 槽位与 `dsh.client` 清单        | `client/client.js`、`package.json`                   | 不镜像（浏览器产物）   | `tests/unit/client/card.test.ts`、`scripts/check-package.mjs`、线上槽位检查 |
| 客户端 locale 服务与主题的 `--shiki-*` / `--dsw-alias-*` 令牌 | `client/client.js`                                   | 不镜像（浏览器产物）   | 卡片测试；所有规则都带令牌回退，改名只影响观感                              |

把这些形状放在本地，也让发布的 `.d.ts` 自包含：它们不再 import 只存在于 Harness 安装里的包。

## 更新版 Harness 上的行为

插件不会因为 Host 变化让聊天模式整体失败：

- **激活**：`ctx.tools.register` 缺失或注册抛错时，插件记录错误，并让 Chat 预设仍可组合，
  只是没有 `run_python`。预设子插件抛错可能让整个预设无法组合，因此降级比崩溃更安全。
- **执行**：Agent 不再暴露会话日志时，调用返回一个点名本插件的工具错误，对话继续进行。
- **草稿持久化**：`save_as` 依赖已提交的 `tool/call` 负载。若未来 Harness 改动该负载，草稿
  不再持久化，但每会话只警告一次，普通调用仍然可用；类型断言会在发布前发现这类变化。
- **缓存路径**：缓存是派生数据，`$DSH_HOME` 规则变化最多让旧的暂存目录或休眠快照留在旧
  位置。
- **会话卡片**：卡片是注册在 keyed `tool.call.toolview` 槽位里的客户端插件。若未来 Harness
  不再把 `run_python` 派发到该槽位或改动 owner props，这次注册就不会被使用，回落到通用行；
  工具本身照常工作。主题令牌改名只会让观感降级（每条规则都有回退），不会让渲染失败。

## 验证

- `pnpm check` 依次完成构建、类型检查、lint、格式、测试、包检查与预设检查。
- `tests/compat/contracts.test-d.ts` 在镜像形状与钉住的最低版本不再匹配时让 `pnpm typecheck`
  失败。
- `tests/compat/host.test.ts` 用 `devDependencies` 里真实的 Host 校验器与路径 helper 运行，
  因此换一个版本安装后同一组检查即可复验。
- `pnpm check:preset` 把 `cordis.patch.yml` 与已安装 Harness 比对；未设置 `DSH_INSTALL_DIR`
  时跳过。
- `pnpm sync:preset --check` 在重述的 Chat 预设过期时失败。
- `.github/workflows/dsh-upstream.yml` 每周运行：检查 npm 上最新的 DSH，对它跑类型检查与
  单元测试、重新生成预设；预设变化时开 PR，镜像不再匹配时开 issue。

## 适配新的 Harness 版本

1. 阅读涉及上述表面的升级指引：已安装 Harness 里的 `docs/upgrade-guide/v<旧版本>/README.md`
   （或 `deepseek-ai/deepseek-harness` 仓库）。从当前最低版本逐版本走到目标版本。
2. 在不提交依赖变更的前提下验证新版本：
   `pnpm add -D --save-exact @deepseek-ai/dsh-tools@<v> @deepseek-ai/dsh-session@<v> @deepseek-ai/dsh-agent@<v> @deepseek-ai/dsh-home-paths@<v>`，
   然后 `pnpm install && pnpm typecheck && pnpm test`，之后恢复最低版本钉住，或让巡检工作流
   跑同一项检查。npm 的 `latest` 标签是占位版本，应比较实际发布版本。
3. 修复 `src/dsh/contracts.ts`（以及 `src/dsh/paths.ts`）和编译器指出的调用点。镜像保持
   「只包含插件实际使用」的最小范围，Host 多出来的字段不需要镜像。
4. Chat 预设变化时运行 `pnpm sync:preset`，再运行 `pnpm check:preset`。
5. 复查浏览器半的契约：槽位目录（`cordis_inspect` 的 client `Slots`）、`dsh.client` 清单
   字段与 `--shiki-*` 调色板；它们变化时同步修改 `client/client.js` 与离线测试。
6. 更新本文档、README 的版本说明，并发布插件。只有在某个新版本成为刻意的新最低要求时，才
   抬高 `engines.dsh` 的下界；否则保持下界不变，继续兼容更旧的 Harness。

## 新增一个 Host 表面

只镜像插件读取或写入的成员，在 `tests/compat` 补上对应的类型/运行时断言，并把该表面写进
上表。不要在 `src/` 里 import Host 包；ESLint 的分层规则会拒绝 `@deepseek-ai/*` import，
保证发布包零 DSH 运行时依赖。
