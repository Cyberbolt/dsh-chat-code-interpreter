# dsh-chat-code-interpreter

[English](README.md) · 简体中文

专为 **DeepSeek Harness 聊天模式** 打造的 Python 沙箱：直接让助手用 Python 做精确算术、
日期计算、统计、格式转换和算法验证，而不给它你的文件、Shell 或网络。

- **只有一个工具 `run_python`**，基于 [Pydantic Monty](https://github.com/pydantic/monty)，
  返回最后一个表达式的值和捕获的 `print` 输出。
- **状态会保留**：变量、函数与 import 在同一个聊天会话内跨调用有效。
- **其他一切不变**：只有 Chat Agent 预设多了这个工具，其他预设、工作区与宿主工具不受影响。
- **默认安全**：无网络、无宿主文件、无 Shell、无环境变量、无第三方包。

![Python 代码在沙箱边界内运行，并返回最后一个表达式的值](docs/preview.svg)

## 看它工作

```text
你：   "1 到 100 的和是多少？"
聊天：run_python(code="total = sum(range(1, 101))\ntotal")   → 5050
你：   "再翻一倍"
聊天：run_python(code="total * 2")                            → 10100
```

第二次调用仍能读到 `total`，因为解释器在整个对话里保留状态。（`code` 里的 `\n` 就是代码
片段中的换行。）

## 安装

1. 在本目录执行 `pnpm install` —— 以本地目录安装时，插件需要自己的 `node_modules` 中的
   Monty 平台包。
2. **Plugins → Add plugin** → 本目录的绝对路径，或用 `plugin_manager` 工具的
   `install_bundle`，target 为本目录。
3. **新建一个 Chat 会话**。已存在的会话会保留开始时使用的预设版本；通常无需重启
   DeepSeek Harness。

要求：DeepSeek Harness `0.3.0-rc.1`（Desktop 或 Web 应用 bundle），Node.js 22.18+
（自带的 Electron 运行时满足）。Monty 提供 macOS、Linux、Windows 的 x64/arm64 worker。

## 安全设计

- 语言级沙箱：无网络、无宿主文件、无 Shell、无环境变量、无第三方包、无 FFI。
- Python 异常会作为带 traceback 的工具结果返回，对话继续进行。
- `save_as` 把代码片段作为可复用模块留在会话日志中 —— 不往工作区写任何东西。

## 使用前须知

- Monty 实现的是 **CPython 3.15 的子集**；不支持的构造会抛 `NotImplementedError`，
  工具描述会要求助手改写而不是重试。
- 每次调用上限 30 秒；超时会保留会话和变量。
- 变量不跨 Harness 重启、插件重载或 fork 保留；需要长期保留的内容请用 `save_as`。

## 了解更多

技术细节、限制与开发：[English](docs/TECHNICAL.md) · [简体中文](docs/TECHNICAL.zh.md)

## 许可证

MIT。见 [LICENSE](LICENSE) 与 [THIRD_PARTY_NOTICES.zh.md](THIRD_PARTY_NOTICES.zh.md)。
