<p align="center"><img src="https://raw.githubusercontent.com/Cyberbolt/dsh-chat-code-interpreter/main/icon.svg" width="96" height="96" alt="聊天模式代码解释器图标"></p>

# dsh-chat-code-interpreter

[English](https://github.com/Cyberbolt/dsh-chat-code-interpreter/blob/main/README.md) · **简体中文**

[![npm](https://img.shields.io/npm/v/dsh-chat-code-interpreter?logo=npm&label=npm)](https://www.npmjs.com/package/dsh-chat-code-interpreter)
[![downloads](https://img.shields.io/npm/dt/dsh-chat-code-interpreter?logo=npm&label=downloads)](https://www.npmjs.com/package/dsh-chat-code-interpreter)
[![license](https://img.shields.io/badge/license-MIT-2ea44f)](https://github.com/Cyberbolt/dsh-chat-code-interpreter/blob/main/LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.1%2B-4f7df3)](https://github.com/Cyberbolt/dsh-chat-code-interpreter/blob/main/README.zh.md#安装)
[![stars](https://img.shields.io/github/stars/Cyberbolt/dsh-chat-code-interpreter?style=flat&logo=github&label=stars)](https://github.com/Cyberbolt/dsh-chat-code-interpreter)

专为 **DeepSeek Harness 聊天模式** 打造的 Python 沙箱：让聊天模式支持 Python 调用，可以做精确算术运算、
日期计算、统计、格式转换和算法验证等。

- **只有一个工具 `run_python`**，不到 1ms 的启动延迟（基于 [Pydantic Monty](https://github.com/pydantic/monty)，普通沙盒服务大约是 1500ms），返回最后一个表达式的值和捕获的 `print` 输出。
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

1. 打开**插件 → 添加插件**，安装 `dsh-chat-code-interpreter`
2. 新建一个 Chat 会话，选择**聊天模式**后，即可开始使用。

要求：DeepSeek Harness `0.3.0-rc.1` **或更新版本**（Desktop 或 Web 应用 bundle），
Node.js 22.18+（自带的 Electron 运行时满足）。Monty 提供 macOS、Linux、Windows 的
x64/arm64 worker。更新的 Harness 版本是被刻意放行的；策略与验证方式见
[Harness 兼容性](docs/COMPATIBILITY.zh.md)。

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

Harness 兼容性：[English](docs/COMPATIBILITY.md) · [简体中文](docs/COMPATIBILITY.zh.md)

## 许可证

MIT。见 [LICENSE](LICENSE) 与 [THIRD_PARTY_NOTICES.zh.md](THIRD_PARTY_NOTICES.zh.md)。
