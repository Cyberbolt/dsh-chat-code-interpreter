<p align="center"><img src="https://raw.githubusercontent.com/Cyberbolt/dsh-chat-code-interpreter/main/icon.svg" width="96" height="96" alt="Chat mode code interpreter icon"></p>

# dsh-chat-code-interpreter

**English** · [简体中文](https://github.com/Cyberbolt/dsh-chat-code-interpreter/blob/main/README.zh.md)

[![npm](https://img.shields.io/npm/v/dsh-chat-code-interpreter?logo=npm&label=npm)](https://www.npmjs.com/package/dsh-chat-code-interpreter)
[![downloads](https://img.shields.io/npm/dt/dsh-chat-code-interpreter?logo=npm&label=downloads)](https://www.npmjs.com/package/dsh-chat-code-interpreter)
[![license](https://img.shields.io/badge/license-MIT-2ea44f)](https://github.com/Cyberbolt/dsh-chat-code-interpreter/blob/main/LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.1%2B-4f7df3)](https://github.com/Cyberbolt/dsh-chat-code-interpreter#install)
[![stars](https://img.shields.io/github/stars/Cyberbolt/dsh-chat-code-interpreter?style=flat&logo=github&label=stars)](https://github.com/Cyberbolt/dsh-chat-code-interpreter)

A Python sandbox built for **DeepSeek Harness Chat mode** that lets Chat call Python for exact
arithmetic, date math, statistics, format conversion, algorithm checks and more.

- **One tool, `run_python`.** Under 1 ms of startup latency (built on
  [Pydantic Monty](https://github.com/pydantic/monty); a typical sandbox service takes about
  1500 ms), it returns the last expression's value and captured `print` output.
- **State that lasts.** Variables, functions and imports persist across calls in one Chat
  session.
- **Nothing else changes.** Only the Chat agent preset gains the tool; other presets, your
  workspace and host tools are untouched.
- **Safe by default.** No network, no host files, no shell, no environment variables, no
  third-party packages.

![Python code running inside a sandbox boundary and returning the last expression's value](docs/preview.svg)

## See it work

```text
You:  "What's the sum of 1..100?"
Chat: run_python(code="total = sum(range(1, 101))\ntotal")   → 5050
You:  "Now double it"
Chat: run_python(code="total * 2")                            → 10100
```

The second call still sees `total`, because the interpreter keeps its state for the whole
conversation. (`\n` is just a line break inside the `code` snippet.)

## Install

1. Open **Plugins → Add plugin** and install `dsh-chat-code-interpreter`.
2. Start a new Chat session, pick **Chat mode**, and it is ready to use.

Requires DeepSeek Harness `0.3.0-rc.1` **or newer** (Desktop or Web app bundle) and Node.js
22.18+ (the bundled Electron runtime satisfies this). Monty ships workers for macOS, Linux and
Windows on x64/arm64. Newer Harness releases are admitted on purpose; see
[Harness compatibility](docs/COMPATIBILITY.md) for the policy and the verification.

## Safe by design

- A language-level sandbox: no network, no host files, no shell, no environment variables,
  no third-party packages, no FFI.
- Python exceptions come back as tool results with a traceback; the conversation continues.
- `save_as` keeps a snippet as a reusable module in the session log — nothing is written to
  your workspace.

## Good to know

- Monty implements a **subset of CPython 3.15**; unsupported constructs raise
  `NotImplementedError` and the assistant is told to rewrite them.
- Each call is limited to 30 seconds; a timeout keeps the session and its variables.
- Variables do not survive a Harness restart, a plugin reload or a fork; use `save_as` for
  anything that must.

## Learn more

Technical details, limits and development: [English](docs/TECHNICAL.md) ·
[简体中文](docs/TECHNICAL.zh.md)

Harness compatibility: [English](docs/COMPATIBILITY.md) ·
[简体中文](docs/COMPATIBILITY.zh.md)

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
