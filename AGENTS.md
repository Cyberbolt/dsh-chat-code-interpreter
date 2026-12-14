你回复我的默认语言是简体中文。

代码注释、文档应该默认用英文写，同时保留一份中文版的文档。

## 开发

- 先 `pnpm install`，再 `pnpm check`：构建、类型检查、lint、格式检查、单元与集成
  测试、包检查、Chat 预设比对。
- `pnpm check:preset` 会把 `cordis.patch.yml` 与当前运行的 DSH Chat 预设比对；
  未设置 `DSH_INSTALL_DIR` 时跳过。
- 本 bundle 通过覆盖 `preset-chat` 只作用于聊天模式。DSH 更新 Chat 预设时，请同步
  修改 `cordis.patch.yml`。
- `tests/integration` 使用真实的 `@pydantic/monty` worker 池，依赖 `pnpm install`
  安装的平台包。

## 发布

- 版本号在 PR 里手改 `package.json`。合并到 `main` 后 `publish.yml` 会跑
  `pnpm check:publish`，只在 npm 上还没有该版本时发布，然后打 `v<version>` tag、发
  GitHub Release。
- 没改版本的合并同样会跑，只是不发 npm；重跑 run 可以补齐漏掉的 tag/Release。
- `0.0.0-*` 是占位版本，会被拒绝发布。
- `pnpm check:tarball` 在本地检查 `npm pack` 真正会带上的文件。
- 发布走 npm trusted publisher（绑定本仓库与 `publish.yml`），仓库里没有 token；不要改
  这个文件名。
