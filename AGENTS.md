你回复我的默认语言是简体中文。

代码注释、文档应该默认用英文写，同时保留一份中文版的文档。

## 开发

- 先 `pnpm install`，再 `pnpm check`：构建、类型检查、lint、格式检查、单元与集成
  测试、包检查、Chat 预设比对。
- `pnpm check:preset` 会把 `cordis.patch.yml` 与当前运行的 DSH Chat 预设比对；
  未设置 `DSH_INSTALL_DIR` 时跳过；`pnpm sync:preset` 从已安装的 Harness 重新生成该文件。
- 本 bundle 通过覆盖 `preset-chat` 只作用于聊天模式。DSH 更新 Chat 预设时，请同步
  修改 `cordis.patch.yml`（推荐 `pnpm sync:preset`）。
- 聊天里的卡片是手写的浏览器半 `client/client.js`（无打包器，只 `require('react')`）：
  它注册 keyed 的 `tool.call.toolview` 槽位（键为 `run_python`），不得 import 任何
  `@deepseek-ai/*` 客户端包；`tests/unit/client` 用 React 桩直接执行发布文件，`check-package`
  校验清单、槽位键与打包内容。`cordis.patch.yml` 里 `chat-code-interpreter-ui` 这条
  profile 级行只为让 Web 端发现同包的 `dsh.client`（`installTool: false` 关闭宿主半），
  删掉它卡片就会消失。
- 插件支持 DSH 0.3.0-rc.1 及更新版本：`engines.dsh` 不设上限，Host 形状镜像在
  `src/dsh/`，由 `tests/compat` 对照真实 DSH 包验证；策略与适配步骤见
  `docs/COMPATIBILITY.md`。`src/` 内禁止 import `@deepseek-ai/*`（ESLint 强制）。
- `.github/workflows/dsh-upstream.yml` 每周检查 npm 上最新的 DSH：预设漂移开 PR，镜像
  不匹配开 issue。
- `tests/integration` 使用真实的 `@pydantic/monty` worker 池，依赖 `pnpm install`
  安装的平台包。

## 发布

- 版本号在 PR 里手改 `package.json`。合并到 `main` 后 `publish.yml` 会跑
  `pnpm check:publish`，只在 npm 上还没有该版本时发布，然后打 `v<version>` tag、发
  GitHub Release。
- 没改版本的合并同样会跑，只是不发 npm；重跑 run 可以补齐漏掉的 tag/Release。
- `0.0.0-*` 是占位版本，会被拒绝发布。
- `pnpm check:tarball` 在本地检查 `npm pack` 真正会带上的文件。
- 商店卡片图标是 `assets/icon-180.png`（180×180、透明背景，由 `icon.svg` 渲染后
  裁掉留白；属于仓库元数据，不进 npm 包）。awesome-dsh-plugin 只接受 GitHub 图床
  上的位图，条目里用 `icon:` 指向 `main` 上的该文件，否则市场回退到作者头像。
- 发布走 npm trusted publisher（绑定本仓库与 `publish.yml`），仓库里没有 token；不要改
  这个文件名。
