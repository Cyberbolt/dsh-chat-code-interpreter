# 第三方声明

本包不内嵌第三方源码。它依赖下列包，这些包由包管理器单独安装并自带许可证。

## 运行时依赖

| 包                                                                 | 版本  | 许可证                              | 说明                                                                                                        |
| ------------------------------------------------------------------ | ----- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [`@pydantic/monty`](https://www.npmjs.com/package/@pydantic/monty) | 1.7.0 | MIT AND Python-2.0.1 AND Apache-2.0 | 沙箱化 Python 解释器。`monty` worker 可执行文件与 native 绑定通过其自身的 optionalDependencies 平台包安装。 |

本包不重新分发 DeepSeek Harness 本体，也不将其作为依赖：插件把用到的 Host 公开形状镜像在
`src/dsh/contracts.ts` 与 `src/dsh/paths.ts`，运行时 API 全部由宿主提供。

## 开发依赖

TypeScript、Vitest、ESLint、Prettier、`yaml`、`semver` 以及用于校验镜像契约的
`@deepseek-ai/*` 包仅用于开发，不会进入用户的 profile。
