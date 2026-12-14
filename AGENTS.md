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
