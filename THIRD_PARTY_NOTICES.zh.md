# 第三方声明

本包不内嵌第三方源码。它依赖下列包，这些包由包管理器单独安装并自带许可证。

## 运行时依赖

| 包                                                                                         | 版本        | 许可证                              | 说明                                                                                                        |
| ------------------------------------------------------------------------------------------ | ----------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [`@pydantic/monty`](https://www.npmjs.com/package/@pydantic/monty)                         | 1.7.0       | MIT AND Python-2.0.1 AND Apache-2.0 | 沙箱化 Python 解释器。`monty` worker 可执行文件与 native 绑定通过其自身的 optionalDependencies 平台包安装。 |
| [`@deepseek-ai/dsh-home-paths`](https://www.npmjs.com/package/@deepseek-ai/dsh-home-paths) | ^0.3.0-rc.1 | MIT                                 | 解析 DeepSeek Harness home 路径，用于暂存缓存目录。                                                         |

本包不重新分发 DeepSeek Harness 本体，也不将其作为依赖：插件只引用其公开类型，
运行时由宿主提供已加载的 Harness 包。

## 开发依赖

TypeScript、Vitest、ESLint、Prettier、`yaml` 以及编译期类型包仅用于开发，不会进入
用户的 profile。
