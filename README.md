# dsh-chat-code-interpreter

English · [简体中文](README.zh.md)

A Python sandbox built for **DeepSeek Harness Chat mode**: ask the assistant to compute in
Python — exact arithmetic, dates, statistics, format conversion, algorithm checks — without
giving it your files, your shell or the network.

- **One tool, `run_python`.** Built on [Pydantic Monty](https://github.com/pydantic/monty),
  it returns the last expression's value and captured `print` output.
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

1. Run `pnpm install` in this directory — a local install needs its own `node_modules` for
   the Monty platform package.
2. **Plugins → Add plugin** → the absolute path of this directory, or the `plugin_manager`
   tool with `install_bundle` and this directory as target.
3. Start a **new Chat session**. Existing sessions keep the preset revision they started
   with; a restart of DeepSeek Harness is normally unnecessary.

Requires DeepSeek Harness `0.3.0-rc.1` (Desktop or Web app bundle) and Node.js 22.18+ (the
bundled Electron runtime satisfies this). Monty ships workers for macOS, Linux and Windows on
x64/arm64.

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

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
