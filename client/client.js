// Browser half of dsh-chat-code-interpreter: the conversation card for `run_python`.
//
// This is a hand-written ModuleLoader artifact, not a bundled build: the Web
// client serves `exports["./client"]` and treats the object below as a client
// plugin, exactly like the decoration template does. Two rules from the Harness
// plugin practices shape the file:
//
//   * no Harness client package is ever required (they change without notice);
//     React is the only module-table request, and the card borrows the host's
//     theme tokens, typography and `--shiki-*` syntax palette instead of its
//     components;
//   * the card is registered through the keyed `tool.call.toolview` slot under
//     the wire name, which is the documented extension point for custom tools.
//
// The card renders from the call arguments and the recorded result text only, so
// sessions recorded before this file existed (including the older output layout)
// get the same treatment without re-running anything.
window.__ModuleLoader__.load({
  id: 'dsh-chat-code-interpreter',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Client locale namespace; the Host locale files only carry plugin metadata. */
    const NS = 'dsh-chat-code-interpreter';
    /** Wire name this card claims in the keyed `tool.call.toolview` slot. */
    const TOOL_NAME = 'run_python';
    /** Above this many characters the source renders as plain monospace instead of tokens. */
    const HIGHLIGHT_LIMIT = 32_000;
    /** Characters kept in the collapsed one-line summary. */
    const SUMMARY_LIMIT = 120;

    /** English labels; the slot's locale seat prefers the registered dictionaries. */
    const EN = {
      title: 'Python',
      copy: 'Copy',
      copied: 'Copied',
      output: 'Output',
      stderr: 'Standard error',
      preparing: 'Generating',
      running: 'Running',
      failed: 'Failed',
      pythonError: 'Python error',
      interrupted: 'Interrupted',
      reset: 'New session',
      inspect: 'Inspect',
      empty: '(no code)',
      copyFailed: 'Copy failed',
    };

    /** Simplified Chinese labels. */
    const ZH = {
      title: 'Python',
      copy: '复制',
      copied: '已复制',
      output: '输出',
      stderr: '标准错误',
      preparing: '生成中',
      running: '运行中',
      failed: '失败',
      pythonError: 'Python 异常',
      interrupted: '已中断',
      reset: '新会话',
      inspect: '检查',
      empty: '（无代码）',
      copyFailed: '复制失败',
    };

    /** Python keywords (soft keywords included; they read fine either way). */
    const KEYWORDS = new Set([
      'and',
      'as',
      'assert',
      'async',
      'await',
      'break',
      'case',
      'class',
      'continue',
      'def',
      'del',
      'elif',
      'else',
      'except',
      'finally',
      'for',
      'from',
      'global',
      'if',
      'import',
      'in',
      'is',
      'lambda',
      'match',
      'nonlocal',
      'not',
      'or',
      'pass',
      'raise',
      'return',
      'try',
      'type',
      'while',
      'with',
      'yield',
    ]);

    /** Built-in singletons, colored as constants. */
    const CONSTANTS = new Set(['True', 'False', 'None', 'NotImplemented', 'Ellipsis', '__debug__']);

    /** Common built-in callables, colored like functions so calls read as calls. */
    const BUILTINS = new Set([
      'abs',
      'all',
      'any',
      'bin',
      'bool',
      'bytearray',
      'bytes',
      'callable',
      'chr',
      'complex',
      'dict',
      'dir',
      'divmod',
      'enumerate',
      'eval',
      'exec',
      'filter',
      'float',
      'format',
      'frozenset',
      'getattr',
      'hasattr',
      'hash',
      'hex',
      'id',
      'input',
      'int',
      'isinstance',
      'iter',
      'len',
      'list',
      'map',
      'max',
      'min',
      'next',
      'object',
      'oct',
      'open',
      'ord',
      'pow',
      'print',
      'range',
      'repr',
      'reversed',
      'round',
      'set',
      'setattr',
      'sorted',
      'str',
      'sum',
      'super',
      'tuple',
      'type',
      'vars',
      'zip',
    ]);

    /** Multi-character operators, longest first so the scan is a prefix match. */
    const OPERATORS = [
      '**=',
      '//=',
      '>>=',
      '<<=',
      '...',
      '!=',
      '==',
      '<=',
      '>=',
      '->',
      ':=',
      '+=',
      '-=',
      '*=',
      '/=',
      '%=',
      '&=',
      '|=',
      '^=',
      '@=',
      '**',
      '//',
      '>>',
      '<<',
    ];

    /** Single-character operators outside the punctuation set. */
    const OPERATOR_CHARS = '+-*/%@&|^~<>=';

    /** Brackets and separators. */
    const PUNCTUATION_CHARS = '()[]{},:.;';

    /** String prefixes accepted before a quote (raw/bytes/f-string families). */
    const STRING_PREFIX = 'rRbBuUfF';

    const IDENTIFIER = /[\p{L}_][\p{L}\p{N}_]*/uy;
    const NUMBER =
      /(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?[jJ]?)/y;
    const DECORATOR = /^[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*/u;

    /** Result-envelope markers produced by src/tool/render.ts (and its older layout). */
    const NOTE_PATTERNS = [
      /^\(Session and variables were kept\.\)$/u,
      /^\(A fresh interpreter session was started; earlier variables are gone\.\)$/u,
      /^\(The interpreter was restored from hibernation; earlier variables are back\.\)$/u,
      /^\(no output\)$/u,
    ];
    const DRAFTS_PATTERN = /^Drafts: (.+)$/u;
    const SAVED_PATTERN = /^(?:Recorded|Updated) (\/work\/[^\s;]+\.py)/u;
    const TRACEBACK_MARK = 'Traceback (most recent call last):';
    const STDERR_MARK = '[stderr]\n';
    const VALUE_MARK = '=> ';
    /** A traceback's exception summary line, the only line that carries the failure headline. */
    const EXCEPTION_LINE = /^[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Interrupt|Exit|Warning)?: /u;

    /**
     * Read the source text of one string argument from the stage's argument view,
     * falling back to the recorded JSON text.
     * @param block - preparing, started, or settled call block.
     * @param key - argument name.
     * @returns the text, or an empty string when absent.
     */
    function readTextArg(block, key) {
      const args = block !== null && typeof block === 'object' ? block.args : undefined;
      if (args !== null && typeof args === 'object' && typeof args.text === 'function') {
        try {
          const value = args.text(key);
          if (typeof value === 'string' && value !== '') return value;
        } catch {
          // A partial JSON view may not answer yet; the raw text below is the fallback.
        }
      }
      const parsed = parseRawArgs(rawArgsOf(block));
      if (parsed !== null) {
        const value = parsed[key];
        if (typeof value === 'string' && value !== '') return value;
      }
      return '';
    }

    /**
     * Read one argument value (booleans included) from the argument view.
     * @param block - call block of any stage.
     * @param key - argument name.
     * @returns the value, or undefined when absent or still streaming.
     */
    function readValueArg(block, key) {
      const args = block !== null && typeof block === 'object' ? block.args : undefined;
      if (args !== null && typeof args === 'object' && typeof args.value === 'function') {
        try {
          const value = args.value(key);
          if (value !== undefined) return value;
        } catch {
          // Sealed views never throw here; a Host change just falls through.
        }
      }
      const parsed = parseRawArgs(rawArgsOf(block));
      return parsed === null ? undefined : parsed[key];
    }

    /**
     * The raw argument JSON of a block, at whichever stage records it.
     * @param block - call block.
     * @returns the JSON text, or undefined.
     */
    function rawArgsOf(block) {
      if (block === null || typeof block !== 'object') return undefined;
      if (typeof block.argsRaw === 'string') return block.argsRaw;
      const call = block.call;
      if (call !== null && typeof call === 'object' && typeof call.argsRaw === 'string') {
        return call.argsRaw;
      }
      return undefined;
    }

    /**
     * Parse argument JSON without throwing.
     * @param raw - argument JSON text.
     * @returns the parsed object, or null while streaming or malformed.
     */
    function parseRawArgs(raw) {
      if (typeof raw !== 'string' || raw === '') return null;
      try {
        const parsed = JSON.parse(raw);
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
          ? parsed
          : null;
      } catch {
        return null;
      }
    }

    /**
     * Flatten a settled result's content blocks to display text, mirroring the
     * Host chat model: text verbatim, everything else as pretty JSON.
     * @param block - settled result node.
     * @returns the flattened text (may be empty).
     */
    function resultTextOf(block) {
      const content = block !== null && typeof block === 'object' ? block.content : undefined;
      const parts = [];
      if (Array.isArray(content)) {
        for (const item of content) {
          if (
            item !== null &&
            typeof item === 'object' &&
            item.type === 'text' &&
            typeof item.text === 'string'
          ) {
            parts.push(item.text);
            continue;
          }
          try {
            parts.push(JSON.stringify(item, null, 2));
          } catch {
            parts.push(String(item));
          }
        }
      }
      if (
        parts.length === 0 &&
        block !== null &&
        typeof block === 'object' &&
        block.error !== undefined
      ) {
        const name = typeof block.error.name === 'string' ? block.error.name : 'Error';
        const code = typeof block.error.code === 'string' ? block.error.code : 'UNKNOWN';
        parts.push(name + ': ' + code);
      }
      let text = '';
      for (const part of parts) {
        if (text !== '' && !text.endsWith('\n')) text += '\n';
        text += part;
      }
      return text;
    }

    /**
     * Split a recorded result text into the sections this card shows.
     *
     * The renderer joins sections with a blank line and leads the trailing
     * expression with `=> `; older plugin versions emitted the traceback first
     * and skipped the session notes, so every rule here is deliberately tolerant.
     * @param text - flattened result text.
     * @returns body, value, stderr, notes, the Python-failure flag, and its exception line.
     */
    function parseOutput(text) {
      const parsed = {
        body: '',
        value: null,
        stderr: null,
        notes: [],
        drafts: [],
        saved: null,
        pythonError: false,
        errorLine: null,
      };
      if (typeof text !== 'string' || text === '') return parsed;
      const parts = text
        .split(/\n{2,}/u)
        .map((part) => part.replace(/\s+$/u, ''))
        .filter((part) => part !== '');
      const isNote = (part) =>
        NOTE_PATTERNS.some((pattern) => pattern.test(part)) ||
        DRAFTS_PATTERN.test(part) ||
        SAVED_PATTERN.test(part);
      // The value is the last non-note part and starts with `=> `; the renderer
      // places the session notes after it, so a later note never hides it.
      let valueIndex = -1;
      for (let index = parts.length - 1; index >= 0; index -= 1) {
        const part = parts[index];
        if (isNote(part)) continue;
        if (part.startsWith(VALUE_MARK)) valueIndex = index;
        break;
      }
      const bodies = [];
      // A blank line inside stderr splits it into several parts; keep appending
      // to the same stream until a value, a session note, or the traceback starts.
      let stderrSection = false;
      const appendStderr = (stream) => {
        parsed.stderr = parsed.stderr === null ? stream : parsed.stderr + '\n\n' + stream;
      };
      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (index === valueIndex) {
          parsed.value = part.slice(VALUE_MARK.length);
          stderrSection = false;
          continue;
        }
        if (NOTE_PATTERNS.some((pattern) => pattern.test(part))) {
          parsed.notes.push(part);
          stderrSection = false;
          continue;
        }
        const drafts = DRAFTS_PATTERN.exec(part);
        if (drafts !== null) {
          parsed.drafts = drafts[1]
            .split(',')
            .map((name) => name.trim())
            .filter((name) => name !== '');
          parsed.notes.push(part);
          stderrSection = false;
          continue;
        }
        const saved = SAVED_PATTERN.exec(part);
        if (saved !== null) {
          parsed.saved = saved[1];
          parsed.notes.push(part);
          stderrSection = false;
          continue;
        }
        if (part.startsWith(STDERR_MARK)) {
          stderrSection = true;
          appendStderr(part.slice(STDERR_MARK.length));
          continue;
        }
        if (stderrSection && part.indexOf(TRACEBACK_MARK) === -1) {
          appendStderr(part);
          continue;
        }
        stderrSection = false;
        bodies.push(part);
      }
      parsed.body = bodies.join('\n\n');
      parsed.pythonError =
        text.indexOf(TRACEBACK_MARK) !== -1 ||
        parsed.notes.some((note) => note.startsWith('(Session and variables were kept.'));
      parsed.errorLine = parsed.pythonError ? findErrorLine(text) : null;
      return parsed;
    }

    /**
     * Locate the exception line of a Python traceback.
     *
     * The current renderer puts the exception summary before the traceback
     * marker and the older layout put it at the end of the traceback section, so
     * both neighbours are checked. Scanning stops at a section boundary, so a
     * stdout line such as `Step: 1` is never mistaken for the exception.
     * @param text - flattened result text.
     * @returns the exception line, or null when no traceback is present.
     */
    function findErrorLine(text) {
      const lines = text.split('\n');
      const marker = lines.findIndex((line) => {
        const trimmed = line.trim();
        return trimmed === 'Traceback' || trimmed.indexOf('Traceback (') === 0;
      });
      if (marker === -1) return null;
      // Current layout: the summary is the last non-empty line before the marker.
      let before = marker - 1;
      while (before >= 0 && lines[before].trim() === '') before -= 1;
      if (before >= 0 && EXCEPTION_LINE.test(lines[before])) return lines[before].trim();
      // Older layout: the traceback section ends at the next blank line.
      let end = marker + 1;
      while (end < lines.length && lines[end].trim() !== '') end += 1;
      for (let index = end - 1; index > marker; index -= 1) {
        if (EXCEPTION_LINE.test(lines[index])) return lines[index].trim();
      }
      return null;
    }

    /**
     * Read one string as a Python string token.
     * @param code - source text.
     * @param start - index of the first prefix character or quote.
     * @returns the exclusive end index, or null when no string starts there.
     */
    function readString(code, start) {
      let index = start;
      let prefixLength = 0;
      while (prefixLength < 2 && index < code.length && STRING_PREFIX.indexOf(code[index]) !== -1) {
        index += 1;
        prefixLength += 1;
      }
      const quote = code[index];
      if (quote !== '"' && quote !== "'") return null;
      if (prefixLength > 0 && start > 0) {
        const before = code[start - 1];
        if (before !== undefined && /[\p{L}\p{N}_]/u.test(before)) return null;
      }
      const triple = code[index + 1] === quote && code[index + 2] === quote;
      const delimiter = triple ? quote + quote + quote : quote;
      let cursor = index + delimiter.length;
      while (cursor < code.length) {
        if (code[cursor] === '\\') {
          cursor += 2;
          continue;
        }
        if (code.startsWith(delimiter, cursor)) return { end: cursor + delimiter.length };
        if (!triple && code[cursor] === '\n') return { end: cursor };
        cursor += 1;
      }
      return { end: code.length };
    }

    /**
     * Tokenize Python source into per-line runs for the code block.
     * @param code - Python source.
     * @returns one array of `{ text, cls }` runs per source line.
     */
    function tokenizePython(code) {
      const tokens = [];
      let plain = '';
      let index = 0;
      let lineStart = true;
      let pendingName = false;
      const flushPlain = () => {
        if (plain === '') return;
        tokens.push({ text: plain, cls: null });
        plain = '';
      };
      const push = (text, cls) => {
        if (text !== '') tokens.push({ text, cls });
      };
      while (index < code.length) {
        const ch = code[index];
        if (ch === '\n') {
          flushPlain();
          push('\n', null);
          index += 1;
          lineStart = true;
          pendingName = false;
          continue;
        }
        if (
          ch === ' ' ||
          ch === '\t' ||
          ch === '\r' ||
          ch === '\f' ||
          ch === '\v' ||
          ch === '\u00a0'
        ) {
          plain += ch;
          index += 1;
          continue;
        }
        const expectingName = pendingName;
        pendingName = false;
        if (ch === '"' || ch === "'" || STRING_PREFIX.indexOf(ch) !== -1) {
          const string = readString(code, index);
          if (string !== null) {
            flushPlain();
            push(code.slice(index, string.end), 'ccip-tok-string');
            index = string.end;
            lineStart = false;
            continue;
          }
        }
        if (ch === '#') {
          flushPlain();
          const newline = code.indexOf('\n', index);
          const end = newline === -1 ? code.length : newline;
          push(code.slice(index, end), 'ccip-tok-comment');
          index = end;
          lineStart = false;
          continue;
        }
        if (ch === '@' && lineStart) {
          const decorator = DECORATOR.exec(code.slice(index + 1));
          if (decorator !== null) {
            flushPlain();
            push('@' + decorator[0], 'ccip-tok-decorator');
            index += 1 + decorator[0].length;
            lineStart = false;
            continue;
          }
        }
        if (
          (ch >= '0' && ch <= '9') ||
          (ch === '.' && code[index + 1] >= '0' && code[index + 1] <= '9')
        ) {
          NUMBER.lastIndex = index;
          const number = NUMBER.exec(code);
          if (number !== null && number[0] !== '') {
            flushPlain();
            push(number[0], 'ccip-tok-number');
            index = NUMBER.lastIndex;
            lineStart = false;
            continue;
          }
        }
        IDENTIFIER.lastIndex = index;
        const identifier = IDENTIFIER.exec(code);
        if (identifier !== null) {
          flushPlain();
          const name = identifier[0];
          let cls = null;
          if (expectingName) {
            cls = 'ccip-tok-function';
          } else if (KEYWORDS.has(name)) {
            cls = 'ccip-tok-keyword';
            if (name === 'def' || name === 'class') pendingName = true;
          } else if (CONSTANTS.has(name)) {
            cls = 'ccip-tok-constant';
          } else if (BUILTINS.has(name)) {
            cls = 'ccip-tok-function';
          }
          push(name, cls);
          index = IDENTIFIER.lastIndex;
          lineStart = false;
          continue;
        }
        let operator = null;
        for (const candidate of OPERATORS) {
          if (code.startsWith(candidate, index)) {
            operator = candidate;
            break;
          }
        }
        if (operator !== null) {
          flushPlain();
          push(operator, 'ccip-tok-operator');
          index += operator.length;
          lineStart = false;
          continue;
        }
        if (PUNCTUATION_CHARS.indexOf(ch) !== -1) {
          flushPlain();
          push(ch, 'ccip-tok-punctuation');
          index += 1;
          lineStart = false;
          continue;
        }
        if (OPERATOR_CHARS.indexOf(ch) !== -1) {
          flushPlain();
          push(ch, 'ccip-tok-operator');
          index += 1;
          lineStart = false;
          continue;
        }
        plain += ch;
        index += 1;
      }
      flushPlain();
      const lines = [[]];
      for (const token of tokens) {
        const pieces = token.text.split('\n');
        for (let piece = 0; piece < pieces.length; piece += 1) {
          if (piece > 0) lines.push([]);
          if (pieces[piece] !== '')
            lines[lines.length - 1].push({ text: pieces[piece], cls: token.cls });
        }
      }
      while (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
      return lines;
    }

    /**
     * Drop one trailing newline so the card never renders an empty last line.
     * @param code - raw source text.
     * @returns the display text.
     */
    function displayCode(code) {
      if (typeof code !== 'string') return '';
      const normalized = code.replace(/\r\n/gu, '\n');
      return normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
    }

    /**
     * First non-empty line of some text.
     * @param text - multi-line text.
     * @returns the trimmed line, or an empty string.
     */
    function firstContentLine(text) {
      if (typeof text !== 'string') return '';
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (trimmed !== '') return trimmed;
      }
      return '';
    }

    /**
     * Collapse a multi-line snippet into one row of text.
     * @param text - source text.
     * @returns whitespace-collapsed text.
     */
    function collapse(text) {
      return text.replace(/\s+/gu, ' ').trim();
    }

    /**
     * Truncate text to a character budget.
     * @param text - input text.
     * @param limit - maximum characters.
     * @returns the text, possibly ellipsized.
     */
    function truncate(text, limit) {
      if (text.length <= limit) return text;
      return text.slice(0, limit - 1) + '\u2026';
    }

    /**
     * Wall time of a settled call when both ends are in the loaded window.
     * @param block - settled result node.
     * @returns milliseconds, or null.
     */
    function durationOf(block) {
      if (block === null || typeof block !== 'object') return null;
      const end = typeof block.time === 'number' ? block.time : null;
      const start = typeof block.callTime === 'number' ? block.callTime : null;
      if (end === null || start === null || end < start) return null;
      return end - start;
    }

    /**
     * Format a duration for the row's trailing label.
     * @param milliseconds - elapsed wall time.
     * @returns a short label.
     */
    function formatDuration(milliseconds) {
      if (milliseconds < 1000) return Math.max(1, Math.round(milliseconds)) + ' ms';
      return (milliseconds / 1000).toFixed(1) + ' s';
    }

    /**
     * Resolve the translator supplied by the slot's locale seat.
     * @param t - slot translator, when the global locale service provided one.
     * @returns a translator that always answers.
     */
    function translate(t) {
      if (typeof t === 'function') return t;
      return (key) => {
        if (EN[key] !== undefined) return EN[key];
        if (ZH[key] !== undefined) return ZH[key];
        return key;
      };
    }

    /**
     * Screen-reader text for the states a color-only cue cannot carry.
     * @param state - row state.
     * @param t - translator.
     * @returns the state label, or null for a successful call.
     */
    function stateText(state, t) {
      if (state === 'preparing') return t('preparing');
      if (state === 'running') return t('running');
      if (state === 'error') return t('failed');
      if (state === 'python-error') return t('pythonError');
      if (state === 'stopped') return t('interrupted');
      return null;
    }

    /**
     * Build the render model from the stage props, falling back gracefully.
     * @param props - slot owner props.
     * @param t - translator.
     * @returns everything the view draws.
     */
    function buildView(props, t) {
      const phase = props !== null && typeof props === 'object' ? props.phase : undefined;
      const block = props !== null && typeof props === 'object' ? props.block : undefined;
      const code = displayCode(readTextArg(block, 'code'));
      const saveAs = readTextArg(block, 'save_as');
      const reset = readValueArg(block, 'reset') === true;
      const done = phase === 'result';
      const failed = done && block !== null && typeof block === 'object' && block.isError === true;
      const interrupted =
        done &&
        block !== null &&
        typeof block === 'object' &&
        block.error !== null &&
        typeof block.error === 'object' &&
        block.error.code === 'interrupted';
      const text = done ? resultTextOf(block) : '';
      const output = parseOutput(text);
      const pythonError = done && !failed && output.pythonError;
      const state =
        phase === 'preparing'
          ? 'preparing'
          : phase === 'start'
            ? 'running'
            : interrupted
              ? 'stopped'
              : failed
                ? 'error'
                : pythonError
                  ? 'python-error'
                  : 'ok';
      const duration = done ? durationOf(block) : null;
      const exceptionSummary = pythonError
        ? output.errorLine !== null
          ? output.errorLine
          : firstContentLine(output.body) !== ''
            ? firstContentLine(output.body)
            : t('pythonError')
        : '';
      const summary =
        state === 'error'
          ? truncate(collapse(firstContentLine(text)), SUMMARY_LIMIT)
          : state === 'stopped'
            ? t('interrupted')
            : pythonError
              ? truncate(collapse(exceptionSummary), SUMMARY_LIMIT)
              : phase === 'preparing' && code === ''
                ? t('preparing')
                : summarize(code, saveAs, t);
      const hasOutput =
        output.body !== '' ||
        output.value !== null ||
        output.stderr !== null ||
        output.notes.length > 0;
      const hasCode = code !== '';
      const highlight = hasCode && code.length <= HIGHLIGHT_LIMIT;
      return {
        state,
        code,
        codeLines: highlight ? tokenizePython(code) : null,
        saveAs,
        reset,
        summary,
        duration,
        expandable: (phase === 'start' || done) && (hasCode || hasOutput),
        hasCode,
        hasOutput,
        body: output.body,
        value: output.value,
        stderr: output.stderr,
        notes: output.notes,
        errorLine: output.errorLine,
        failed,
        pythonError,
        running: state === 'preparing' || state === 'running',
        statusText: stateText(state, t),
      };
    }

    /**
     * One-line summary of a call: the code's first line, else the saved module.
     * @param code - display source.
     * @param saveAs - saved module name, when recorded.
     * @param t - translator.
     * @returns the summary text.
     */
    function summarize(code, saveAs, t) {
      const line = firstContentLine(code);
      if (line !== '') return truncate(collapse(line), SUMMARY_LIMIT);
      if (typeof saveAs === 'string' && saveAs !== '') return '/work/' + saveAs + '.py';
      return t('empty');
    }

    /** Minimal model used when a Host shape change makes the full build throw. */
    const FALLBACK_VIEW = {
      state: 'ok',
      code: '',
      codeLines: null,
      saveAs: '',
      reset: false,
      summary: TOOL_NAME,
      duration: null,
      expandable: false,
      hasCode: false,
      hasOutput: false,
      body: '',
      value: null,
      stderr: null,
      notes: [],
      errorLine: null,
      failed: false,
      pythonError: false,
      running: false,
      statusText: null,
    };

    /**
     * Build the model without ever throwing into the slot renderer.
     * @param props - slot owner props.
     * @param t - translator.
     * @returns the model.
     */
    function safeView(props, t) {
      try {
        return buildView(props, t);
      } catch (error) {
        try {
          console.warn('[dsh-chat-code-interpreter] card model failed', error);
        } catch {
          // A missing console must not break the row.
        }
        return FALLBACK_VIEW;
      }
    }

    /**
     * The icon of a code surface, drawn locally (Harness icons are not importable).
     * @returns the SVG element.
     */
    function codeGlyph() {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          'aria-hidden': true,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('path', { d: 'M5.4 4.6 2.2 8l3.2 3.4' }),
        h('path', { d: 'M10.6 4.6 13.8 8l-3.2 3.4' }),
        h('path', { d: 'M9.2 2.6 6.8 13.4' }),
      );
    }

    /**
     * Disclosure chevron.
     * @param open - whether the body is expanded.
     * @returns the SVG element.
     */
    function chevronGlyph(open) {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          'aria-hidden': true,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('path', { d: open ? 'M4.2 9.6 8 5.8l3.8 3.8' : 'M4.2 6.4 8 10.2l3.8-3.8' }),
      );
    }

    /**
     * Render tokenized lines with their gutter.
     * @param lines - per-line runs.
     * @returns one line span per source line.
     */
    function lineNodes(lines) {
      return lines.map((line, lineIndex) =>
        h(
          'span',
          { key: lineIndex, className: 'ccip-line' },
          line.map((run, runIndex) =>
            run.cls === null
              ? h('span', { key: runIndex }, run.text)
              : h('span', { key: runIndex, className: run.cls }, run.text),
          ),
        ),
      );
    }

    /**
     * Render one inline value (the trailing expression's repr) with the same tokens.
     * @param text - value text.
     * @returns spans for the value.
     */
    function inlineNodes(text) {
      const lines = tokenizePython(text);
      const nodes = [];
      lines.forEach((line, lineIndex) => {
        if (lineIndex > 0) nodes.push(h('span', { key: 'nl' + lineIndex }, '\n'));
        line.forEach((run, runIndex) => {
          const key = lineIndex + ':' + runIndex;
          nodes.push(
            run.cls === null
              ? h('span', { key }, run.text)
              : h('span', { key, className: run.cls }, run.text),
          );
        });
      });
      return nodes;
    }

    /**
     * Render a traceback body with its exception headline emphasized and the
     * surrounding frames muted, so a Python failure reads as a failure without
     * painting the whole card red.
     * @param body - traceback body text.
     * @param errorLine - the exception line located by the parser, or null.
     * @returns text nodes with the exception line wrapped.
     */
    function bodyNodes(body, errorLine) {
      const nodes = [];
      let marked = false;
      body.split('\n').forEach((line, index) => {
        if (index > 0) nodes.push('\n');
        const isErrorLine = !marked && errorLine !== null && line.trim() === errorLine;
        if (isErrorLine) marked = true;
        nodes.push(
          isErrorLine ? h('span', { key: index, className: 'ccip-error-line' }, line) : line,
        );
      });
      return nodes;
    }

    /**
     * The output card of a settled call.
     * @param view - render model.
     * @param t - translator.
     * @returns the output surface.
     */
    function outputCard(view, t) {
      const children = [h('div', { key: 'head', className: 'ccip-out-head' }, t('output'))];
      if (view.body !== '') {
        children.push(
          h(
            'pre',
            { key: 'body', className: 'ccip-out-text' },
            view.pythonError && !view.failed ? bodyNodes(view.body, view.errorLine) : view.body,
          ),
        );
      }
      if (view.value !== null) {
        children.push(
          h(
            'div',
            { key: 'value', className: 'ccip-value' },
            h('span', { className: 'ccip-arrow', 'aria-hidden': true }, '=>'),
            h('code', null, inlineNodes(view.value)),
          ),
        );
      }
      if (view.stderr !== null) {
        children.push(
          h(
            'div',
            { key: 'stderr', className: 'ccip-stderr' },
            h('span', { className: 'ccip-stderr-label' }, t('stderr')),
            h('pre', { className: 'ccip-out-text' }, view.stderr),
          ),
        );
      }
      if (view.notes.length > 0) {
        children.push(
          h(
            'div',
            { key: 'notes', className: 'ccip-notes' },
            view.notes.map((note, index) => h('div', { key: index, className: 'ccip-note' }, note)),
          ),
        );
      }
      return h(
        'div',
        {
          key: 'output',
          className: 'ccip-out',
          'data-error': view.failed ? '' : undefined,
          'data-python-error': view.pythonError && !view.failed ? '' : undefined,
        },
        children,
      );
    }

    /**
     * Disclosure state supplied by the owner, with a local fallback.
     * @param props - slot owner props.
     * @returns expanded flag and a toggle.
     */
    function useCardDisclosure(props) {
      const hostHook =
        props !== null && typeof props === 'object' && typeof props.useDisclosure === 'function'
          ? props.useDisclosure
          : useLocalDisclosure;
      const disclosure = hostHook();
      const expanded =
        disclosure !== null && typeof disclosure === 'object' && disclosure.expanded === true;
      const toggle =
        disclosure !== null &&
        typeof disclosure === 'object' &&
        typeof disclosure.toggle === 'function'
          ? disclosure.toggle
          : () => {};
      return { expanded, toggle };
    }

    /**
     * Local disclosure state for compositions that do not supply the owner hook.
     * @returns expanded flag and a toggle.
     */
    function useLocalDisclosure() {
      const [expanded, setExpanded] = React.useState(false);
      const toggle = React.useCallback(() => setExpanded((value) => !value), []);
      return { expanded, toggle };
    }

    /**
     * One `run_python` call as a transcript card.
     * @param props - slot owner props (stage, block, disclosure hook, inspect, locale seat).
     * @returns the card element.
     */
    function PythonCard(props) {
      const disclosure = useCardDisclosure(props);
      const [copyStatus, setCopyStatus] = React.useState('idle');
      const t = translate(props !== null && typeof props === 'object' ? props.t : undefined);
      const view = safeView(props, t);
      const open = disclosure.expanded && view.expandable;
      const toggle = () => disclosure.toggle();
      const onKeyDown = (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggle();
      };
      const settleCopy = (status) => {
        setCopyStatus(status);
        setTimeout(() => setCopyStatus('idle'), 1400);
      };
      const onCopy = () => {
        const clipboard =
          typeof navigator === 'object' && navigator !== null ? navigator.clipboard : undefined;
        if (
          clipboard === undefined ||
          clipboard === null ||
          typeof clipboard.writeText !== 'function'
        ) {
          settleCopy('failed');
          return;
        }
        const pending = clipboard.writeText(view.code);
        if (pending === undefined || pending === null || typeof pending.then !== 'function') {
          settleCopy('failed');
          return;
        }
        pending.then(() => settleCopy('copied')).catch(() => settleCopy('failed'));
      };
      const rowProps = { className: 'ccip-row', 'data-state': view.state };
      if (view.expandable) {
        rowProps.role = 'button';
        rowProps.tabIndex = 0;
        rowProps['aria-expanded'] = open;
        rowProps['data-open'] = open ? '' : undefined;
        rowProps.onClick = toggle;
        rowProps.onKeyDown = onKeyDown;
      }
      const badges = [];
      if (view.saveAs !== '') {
        badges.push(
          h('span', { key: 'save', className: 'ccip-badge' }, '/work/' + view.saveAs + '.py'),
        );
      }
      if (view.reset) badges.push(h('span', { key: 'reset', className: 'ccip-badge' }, t('reset')));
      const tail = [];
      if (view.running) {
        tail.push(h('span', { key: 'busy', className: 'ccip-spinner', 'aria-hidden': true }));
      } else if (view.state !== 'ok') {
        tail.push(
          h('span', {
            key: 'dot',
            className: 'ccip-dot',
            'data-state': view.state,
            'aria-hidden': true,
          }),
        );
      }
      if (view.duration !== null)
        tail.push(h('span', { key: 'time' }, formatDuration(view.duration)));
      const body =
        open && (view.hasCode || view.hasOutput || typeof props.inspect === 'function')
          ? h(
              'div',
              { className: 'ccip-body' },
              view.hasCode
                ? h(
                    'div',
                    { key: 'code', className: 'ccip-code' },
                    h(
                      'div',
                      { className: 'ccip-code-head' },
                      h('span', { className: 'ccip-lang' }, 'python'),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'ccip-copy',
                          'data-status': copyStatus,
                          'aria-live': 'polite',
                          onClick: (event) => {
                            event.stopPropagation();
                            onCopy();
                          },
                        },
                        copyStatus === 'copied'
                          ? t('copied')
                          : copyStatus === 'failed'
                            ? t('copyFailed')
                            : t('copy'),
                      ),
                    ),
                    view.codeLines === null
                      ? h('pre', { className: 'ccip-plain' }, view.code)
                      : h(
                          'pre',
                          { className: 'ccip-pre' },
                          h('code', null, lineNodes(view.codeLines)),
                        ),
                  )
                : null,
              view.hasOutput ? outputCard(view, t) : null,
              props !== null && typeof props === 'object' && typeof props.inspect === 'function'
                ? h(
                    'button',
                    {
                      key: 'inspect',
                      type: 'button',
                      className: 'ccip-inspect',
                      onClick: () => props.inspect(),
                    },
                    t('inspect'),
                  )
                : null,
            )
          : null;
      return h(
        'div',
        { className: 'ccip-card', 'data-tool': TOOL_NAME, 'data-state': view.state },
        h('style', null, CSS),
        view.statusText === null ? null : h('span', { className: 'ccip-sr' }, view.statusText),
        h(
          'div',
          { className: 'ccip-head' },
          h(
            'div',
            rowProps,
            h(
              'span',
              { className: 'ccip-lead' },
              open ? null : h('span', { className: 'ccip-idle' }, codeGlyph()),
              h('span', { className: 'ccip-chevron' }, chevronGlyph(open)),
            ),
            h('span', { className: 'ccip-title' }, t('title')),
            h('span', { className: 'ccip-sep', 'aria-hidden': true }),
            h('span', { className: 'ccip-summary' }, view.summary),
            badges,
            tail.length === 0 ? null : h('span', { className: 'ccip-tail' }, tail),
          ),
        ),
        body,
      );
    }

    const CSS = [
      '.ccip-card{display:flex;flex-direction:column;width:100%;min-width:0}',
      '.ccip-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      '.ccip-head{display:flex;align-items:center;min-width:0}',
      '.ccip-row{flex:1 1 auto;min-width:0;overflow:hidden;display:flex;align-items:center;height:calc(24px + var(--dsh-content-font-delta,0px));color:var(--dsw-alias-label-tertiary);transition:color 100ms ease}',
      '.ccip-row[role="button"]{cursor:pointer}',
      '@media (hover:hover){.ccip-row[role="button"]:hover{color:var(--dsw-alias-label-secondary)}}',
      '.ccip-row:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px;border-radius:var(--dsw-radius-sm,4px)}',
      '.ccip-lead{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;width:calc(16px + var(--dsh-content-font-delta,0px));height:calc(16px + var(--dsh-content-font-delta,0px));margin-right:6px;color:inherit}',
      '.ccip-lead svg{width:calc(14px + var(--dsh-content-font-delta,0px));height:calc(14px + var(--dsh-content-font-delta,0px))}',
      '.ccip-idle{display:inline-flex;opacity:1;transition:opacity 100ms ease}',
      '.ccip-chevron{position:absolute;inset:0;margin:auto;opacity:0;transition:opacity 100ms ease}',
      '@media (hover:hover){.ccip-row:hover .ccip-idle{opacity:0}.ccip-row:hover .ccip-chevron{opacity:1}}',
      '.ccip-row[data-open] .ccip-idle{opacity:0}',
      '.ccip-row[data-open] .ccip-chevron{opacity:1}',
      '.ccip-title{flex:none;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px));color:inherit}',
      '.ccip-sep{flex:none;width:2px;height:2px;margin:0 8px;border-radius:1px;background:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}',
      '.ccip-summary{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px))}',
      '.ccip-row[data-state="error"] .ccip-summary{color:var(--dsw-alias-state-error-primary)}',
      '.ccip-row[data-state="python-error"] .ccip-summary{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-state-error-primary))}',
      '.ccip-row[data-state="stopped"] .ccip-summary{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary))}',
      '.ccip-badge{flex:none;margin-left:8px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary);font:11px/18px var(--ds-font-family-code,ui-monospace,monospace);white-space:nowrap}',
      '.ccip-tail{flex:none;display:inline-flex;align-items:center;gap:6px;margin-left:8px;font:11px/18px var(--ds-font-family-code,ui-monospace,monospace);color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '.ccip-spinner{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-top-color:var(--dsw-alias-label-secondary);animation:ccip-spin .9s linear infinite}',
      '.ccip-dot{width:8px;height:8px;border-radius:50%}',
      '.ccip-dot[data-state="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.ccip-dot[data-state="stopped"],.ccip-dot[data-state="python-error"]{background:var(--dsw-alias-state-warn-primary,var(--dsw-alias-state-idle-primary))}',
      '@keyframes ccip-spin{to{transform:rotate(360deg)}}',
      '.ccip-body{display:flex;flex-direction:column;gap:6px;margin:4px 0 4px 4px;min-width:0}',
      '.ccip-code{background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1));border-radius:var(--dsw-radius-lg,10px);overflow:hidden;min-width:0}',
      '.ccip-code-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 14px 6px 16px;background:var(--dsw-alias-markdown-code-block-banner,var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1)));color:var(--dsw-alias-label-secondary)}',
      '.ccip-lang{font:11px/18px var(--ds-font-family-code,ui-monospace,monospace);color:var(--dsw-alias-label-tertiary)}',
      '.ccip-copy{margin:0;padding:0;border:0;background:none;color:inherit;font:11px/18px var(--dsw-font-family,sans-serif);cursor:pointer}',
      '.ccip-copy:hover{color:var(--dsw-alias-label-primary)}',
      '.ccip-copy[data-status="failed"]{color:var(--dsw-alias-state-error-primary)}',
      '.ccip-copy:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px;border-radius:var(--dsw-radius-sm,4px)}',
      '.ccip-pre{--ccip-gutter:3ch;margin:0;padding:10px 16px 14px;max-height:280px;overflow:auto;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary);font:var(--dsw-font-markdown-code-block,12px/1.6 var(--ds-font-family-code,ui-monospace,monospace));tab-size:4}',
      '.ccip-pre code{display:block;counter-reset:ccip-line}',
      '.ccip-line{position:relative;display:block;min-height:1lh;padding-left:calc(var(--ccip-gutter) + 12px);counter-increment:ccip-line;white-space:pre-wrap}',
      '.ccip-line::before{position:absolute;inset-inline-start:0;width:var(--ccip-gutter);text-align:end;color:var(--dsw-alias-label-tertiary);content:counter(ccip-line);user-select:none;font-size:.9em}',
      '.ccip-plain{margin:0;padding:10px 16px 14px;max-height:280px;overflow:auto;white-space:pre;color:var(--dsw-alias-label-primary);font:var(--dsw-font-markdown-code-block,12px/1.6 var(--ds-font-family-code,ui-monospace,monospace))}',
      '.ccip-out{display:flex;flex-direction:column;gap:8px;padding:10px 16px 12px;max-height:260px;overflow:auto;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1));font:var(--dsw-font-markdown-code-block-small,var(--dsw-font-markdown-code-block,12px/1.6 var(--ds-font-family-code,ui-monospace,monospace)));color:var(--dsw-alias-label-secondary)}',
      '.ccip-out-head{font:11px/16px var(--dsw-font-family,sans-serif);color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}',
      '.ccip-out-text{margin:0;white-space:pre-wrap;word-break:break-word;font:inherit;color:inherit}',
      '.ccip-out[data-error] .ccip-out-text{color:var(--dsw-alias-state-error-primary)}',
      '.ccip-out[data-python-error] .ccip-out-text{color:var(--dsw-alias-label-secondary)}',
      '.ccip-error-line{color:var(--dsw-alias-state-error-primary)}',
      '.ccip-value{display:flex;align-items:baseline;gap:6px;font:inherit;color:var(--dsw-alias-label-primary)}',
      '.ccip-arrow{flex:none;color:var(--dsw-alias-label-tertiary);user-select:none}',
      '.ccip-value code{font:inherit}',
      '.ccip-stderr{display:flex;flex-direction:column;gap:2px}',
      '.ccip-stderr-label{font:11px/16px var(--dsw-font-family,sans-serif);color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}',
      '.ccip-notes{display:flex;flex-direction:column;gap:2px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l1)}',
      '.ccip-note{font:11px/16px var(--dsw-font-family,sans-serif);color:var(--dsw-alias-label-tertiary);white-space:pre-wrap;word-break:break-word}',
      '.ccip-inspect{align-self:flex-start;margin:0;padding:0;border:0;background:none;color:var(--dsw-alias-label-tertiary);font:11px/16px var(--dsw-font-family,sans-serif);cursor:pointer}',
      '.ccip-inspect:hover{color:var(--dsw-alias-label-secondary)}',
      '.ccip-inspect:focus-visible{outline:1px solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:2px}',
      '.ccip-tok-comment{color:var(--shiki-token-comment,var(--dsw-alias-label-tertiary));font-style:italic}',
      '.ccip-tok-string{color:var(--shiki-token-string,var(--dsw-alias-state-success-primary))}',
      '.ccip-tok-number{color:var(--shiki-token-constant,var(--dsw-alias-brand-primary))}',
      '.ccip-tok-constant{color:var(--shiki-token-constant,var(--dsw-alias-brand-primary))}',
      '.ccip-tok-keyword{color:var(--shiki-token-keyword,var(--dsw-alias-state-error-primary))}',
      '.ccip-tok-function{color:var(--shiki-token-function,var(--dsw-alias-brand-primary))}',
      '.ccip-tok-decorator{color:var(--shiki-token-parameter,var(--dsw-alias-state-warn-primary))}',
      '.ccip-tok-operator{color:var(--shiki-token-punctuation,var(--dsw-alias-label-secondary))}',
      '.ccip-tok-punctuation{color:var(--shiki-token-punctuation,var(--dsw-alias-label-secondary))}',
      '@media (prefers-reduced-motion:reduce){.ccip-row,.ccip-idle,.ccip-chevron{transition:none}.ccip-spinner{animation:none}}',
    ].join('');

    return {
      name: 'dsh-chat-code-interpreter-card',
      inject: ['slots'],
      /**
       * Register the locales the card needs and claim the tool's transcript row.
       * @param ctx - client root context.
       */
      apply(ctx) {
        try {
          ctx.inject(['locale'], (localized) => {
            const locale = localized.get('locale');
            if (locale === undefined || locale === null || typeof locale.register !== 'function')
              return;
            localized.effect(
              () => locale.register(NS, { zh: ZH, en: EN }),
              'chat-code-interpreter:card-dictionaries',
            );
          });
        } catch (error) {
          // A locale API change only costs translated labels; the card still mounts.
          console.warn('[dsh-chat-code-interpreter] locale registration failed', error);
        }
        try {
          const slots = ctx.get('slots');
          if (slots === undefined || slots === null || typeof slots.inject !== 'function') {
            console.warn(
              '[dsh-chat-code-interpreter] slots service unavailable; the run_python card is not mounted',
            );
            return;
          }
          slots.inject('tool.call.toolview', () =>
            slots.register({ name: 'tool.call.toolview', key: TOOL_NAME, locale: NS }, PythonCard),
          );
        } catch (error) {
          console.warn('[dsh-chat-code-interpreter] card registration failed', error);
        }
      },
    };
  },
});
