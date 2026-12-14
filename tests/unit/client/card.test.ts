/**
 * Offline smoke test for the shipped browser half.
 *
 * The card is a hand-written ModuleLoader artifact, so this test evaluates the
 * exact file the Web client serves with a minimal React stub and a fake Client
 * context, then renders every call stage. It catches bundle-level syntax,
 * registration and rendering crashes without a browser; it is not a substitute
 * for looking at the real page.
 *
 * Fixture result text is produced by the shipped renderer, so the card's output
 * parser cannot drift from the model-facing format without failing here.
 * @module dsh-chat-code-interpreter/tests/client-bundle
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { RUN_PYTHON } from '../../../src/core/limits.js';
import type { RunPythonOutput } from '../../../src/core/contracts.js';
import { renderRunOutput } from '../../../src/tool/render.js';

interface TestElement {
  readonly type: unknown;
  readonly props: Readonly<Record<string, unknown>>;
}

type TestNode = TestElement | string | number | null | undefined | TestNode[];

/** Client plugin shape the module loader accepts from the factory. */
interface ClientPlugin {
  readonly inject: readonly string[];
  apply(ctx: unknown): void;
}

interface ClientRegistration {
  readonly id: string;
  readonly factory: (require: (id: string) => unknown) => ClientPlugin;
}

/** Element factory that keeps children under `props.children`, as React does. */
const ReactStub = {
  createElement(
    type: unknown,
    props: Readonly<Record<string, unknown>> | null,
    ...children: TestNode[]
  ): TestElement {
    const merged: Record<string, unknown> = { ...(props ?? {}) };
    if (children.length === 0) merged['children'] = merged['children'] ?? [];
    else if (children.length === 1) merged['children'] = children[0];
    else merged['children'] = children;
    return { type, props: merged };
  },
  useState<T>(initial: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void] {
    const value = typeof initial === 'function' ? (initial as () => T)() : initial;
    return [value, () => {}];
  },
  useCallback<T>(callback: T): T {
    return callback;
  },
};

function isElement(value: TestNode): value is TestElement {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'type' in value;
}

/** Every element in a rendered tree, depth first. */
function elements(node: TestNode, out: TestElement[] = []): TestElement[] {
  if (node === null || node === undefined) return out;
  if (Array.isArray(node)) {
    for (const child of node) elements(child, out);
    return out;
  }
  if (!isElement(node)) return out;
  out.push(node);
  elements(node.props['children'] as TestNode, out);
  return out;
}

/** Concatenated text of a rendered tree. */
function textOf(node: TestNode): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.props['children'] as TestNode);
}

/** Class names present in a rendered tree. */
function classNames(node: TestNode): string[] {
  return elements(node)
    .map((element) => element.props['className'])
    .filter((value): value is string => typeof value === 'string');
}

let captured: ClientRegistration | undefined;

/**
 * Evaluate `client/client.js` the way the page does and return its plugin.
 * @returns the registered client plugin.
 */
async function loadPlugin(): Promise<ClientPlugin> {
  captured = undefined;
  (globalThis as { window?: unknown }).window = {
    __ModuleLoader__: {
      load: (registration: ClientRegistration) => {
        captured = registration;
      },
    },
  };
  const source = fileURLToPath(new URL('../../../client/client.js', import.meta.url));
  await import(`${pathToFileURL(source).href}?smoke=${Date.now()}`);
  const registration = captured as ClientRegistration | undefined;
  if (registration === undefined) throw new Error('client bundle did not register a module');
  expect(registration.id).toBe('dsh-chat-code-interpreter');
  return registration.factory((id: string) => {
    if (id === 'react') return ReactStub;
    throw new Error(`unexpected client require: ${id}`);
  });
}

interface FakeContext {
  readonly ctx: unknown;
  readonly register: ReturnType<typeof vi.fn>;
  readonly dictionaries: Array<{ namespace: string; entry: Record<string, unknown> }>;
}

/** Minimal Client context: slots, locale, effects, and logger. */
function fakeContext(): FakeContext {
  const register = vi.fn();
  const dictionaries: Array<{ namespace: string; entry: Record<string, unknown> }> = [];
  const locale = {
    register: (namespace: string, entry: Record<string, unknown>) => {
      dictionaries.push({ namespace, entry });
      return () => {};
    },
    bind: () => (key: string) => `t:${key}`,
    getLocale: () => ({ id: 'en' }),
  };
  const slots = {
    inject: (_owner: string, contribution: () => unknown) => contribution(),
    register,
  };
  const ctx: Record<string, unknown> = {
    get: (name: string) => {
      if (name === 'slots') return slots;
      if (name === 'locale') return locale;
      return undefined;
    },
    inject: (deps: readonly string[], callback: (localized: unknown) => void) => {
      if (deps.includes('locale')) callback(ctx);
    },
    effect: (body: () => unknown) => {
      body();
      return () => {};
    },
    logger: { warn: vi.fn() },
  };
  return { ctx, register, dictionaries };
}

/**
 * Run the registered component once with owner props.
 * @param plugin - loaded client plugin.
 * @param props - slot owner props for the fixture stage.
 * @returns the rendered tree.
 */
function renderCard(plugin: ClientPlugin, props: Record<string, unknown>): TestElement {
  const { ctx, register } = fakeContext();
  plugin.apply(ctx);
  const call = register.mock.calls[0];
  if (call === undefined) throw new Error('the card did not register a toolview');
  const component = call[1] as (input: Record<string, unknown>) => TestElement;
  return component(props);
}

/** Partial-argument view over settled values, mirroring the Host reader shape. */
function argsView(values: Readonly<Record<string, unknown>>) {
  return {
    text: (key: string) => (typeof values[key] === 'string' ? (values[key] as string) : undefined),
    value: (key: string) => values[key],
  };
}

interface StageOptions {
  readonly code: string;
  readonly saveAs?: string;
  readonly reset?: boolean;
}

/** A preparing call whose source is still streaming. */
function preparingBlock(options: StageOptions): Record<string, unknown> {
  return {
    phase: 'preparing',
    callId: 'call-1',
    name: RUN_PYTHON,
    turn: 1,
    step: 1,
    time: 1000,
    args: argsView({ code: options.code.slice(0, Math.ceil(options.code.length / 2)) }),
    subCalls: [],
  };
}

/** A dispatched call with complete arguments and no result. */
function startedBlock(options: StageOptions): Record<string, unknown> {
  const args: Record<string, unknown> = { code: options.code };
  if (options.saveAs !== undefined) args['save_as'] = options.saveAs;
  if (options.reset === true) args['reset'] = true;
  return {
    phase: 'start',
    callId: 'call-1',
    name: RUN_PYTHON,
    turn: 1,
    step: 1,
    time: 1000,
    args: argsView(args),
    argsRaw: JSON.stringify(args),
    subCalls: [],
  };
}

/**
 * A settled call carrying the exact text the shipped renderer produces.
 * @param options - source arguments.
 * @param output - canonical tool result.
 * @param overrides - settled-node overrides such as `isError`.
 * @returns the result node.
 */
function resultBlock(
  options: StageOptions,
  output: Partial<RunPythonOutput>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const args: Record<string, unknown> = { code: options.code };
  if (options.saveAs !== undefined) args['save_as'] = options.saveAs;
  if (options.reset === true) args['reset'] = true;
  const value: RunPythonOutput = {
    ok: true,
    stdout: '',
    stderr: '',
    value: '',
    traceback: '',
    error_type: '',
    hint: '',
    drafts: [],
    saved: '',
    reset: false,
    fresh: false,
    restored: false,
    ...output,
  };
  return {
    kind: 'tool-result',
    seq: 6,
    time: 1800,
    callId: 'call-1',
    name: RUN_PYTHON,
    args: argsView(args),
    call: { name: RUN_PYTHON, argsRaw: JSON.stringify(args) },
    callTime: 1000,
    content: renderRunOutput(value),
    isError: false,
    subCalls: [],
    ...overrides,
  };
}

/** Owner props for one stage, with a controllable disclosure. */
function propsFor(block: Record<string, unknown>, expanded = false): Record<string, unknown> {
  return {
    callId: 'call-1',
    toolName: RUN_PYTHON,
    phase: block['phase'] === 'preparing' || block['phase'] === 'start' ? block['phase'] : 'result',
    block,
    useDisclosure: () => ({ expanded, toggle: () => {} }),
    t: (key: string) => `t:${key}`,
  };
}

describe('client bundle registration', () => {
  it('claims the run_python toolview and registers both dictionaries', async () => {
    const plugin = await loadPlugin();
    const { ctx, register, dictionaries } = fakeContext();

    plugin.apply(ctx);

    expect(plugin.inject).toEqual(['slots']);
    expect(register).toHaveBeenCalledTimes(1);
    const registration = register.mock.calls[0] as unknown[] | undefined;
    expect(registration?.[0]).toEqual({
      name: 'tool.call.toolview',
      key: RUN_PYTHON,
      locale: 'dsh-chat-code-interpreter',
    });
    expect(dictionaries).toHaveLength(1);
    const entry = dictionaries[0]?.entry ?? {};
    expect((entry['en'] as Record<string, unknown> | undefined)?.['copy']).toBe('Copy');
    expect((entry['zh'] as Record<string, unknown> | undefined)?.['copy']).toBe('复制');
  });

  it('ships no Harness client import and only the baseline React request', async () => {
    const source = await readFile(
      fileURLToPath(new URL('../../../client/client.js', import.meta.url)),
      'utf8',
    );
    expect(source).not.toContain('@deepseek-ai/');
    expect(source).toContain("require('react')");
    expect(source).toContain(`'${RUN_PYTHON}'`);
    expect((source.match(/\brequire\(/gu) ?? []).length).toBe(1);
  });
});

describe('client bundle rendering', () => {
  const SOURCE = [
    '@dataclass',
    'def area(radius: float) -> float:',
    '    """Area of a circle."""  # geometry',
    '    return 3.14159 * radius ** 2',
    '',
    'values = [area(1), area(2)]',
    'print(f"areas: {values}")',
    '',
    'enabled = None',
  ].join('\n');

  it('shows the streaming source while the model is still writing', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(plugin, propsFor(preparingBlock({ code: SOURCE })));

    expect(textOf(tree)).toContain('t:preparing');
    expect(textOf(tree)).toContain('t:title');
    // No disclosure and no body while preparing.
    expect(elements(tree).every((element) => element.props['role'] !== 'button')).toBe(true);
    expect(classNames(tree)).not.toContain('ccip-code');
    expect(classNames(tree)).toContain('ccip-spinner');
    expect(tree.props['data-state']).toBe('preparing');
  });

  it('renders the dispatched source with tokens and a running spinner', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(plugin, propsFor(startedBlock({ code: SOURCE, saveAs: 'lib' }), true));

    expect(tree.props['data-state']).toBe('running');
    const summary = elements(tree).find((element) => element.props['className'] === 'ccip-summary');
    expect(textOf(summary)).toBe('@dataclass');
    const lines = classNames(tree).filter((name) => name === 'ccip-line');
    expect(lines).toHaveLength(SOURCE.split('\n').length);
    const tokens = classNames(tree).filter((name) => name.startsWith('ccip-tok-'));
    expect(new Set(tokens)).toEqual(
      new Set([
        'ccip-tok-decorator',
        'ccip-tok-keyword',
        'ccip-tok-function',
        'ccip-tok-string',
        'ccip-tok-comment',
        'ccip-tok-number',
        'ccip-tok-operator',
        'ccip-tok-punctuation',
        'ccip-tok-constant',
      ]),
    );
    expect(textOf(tree)).toContain('/work/lib.py');
    expect(textOf(tree)).toContain('python');
    expect(textOf(tree)).toContain('t:copy');
    expect(classNames(tree)).not.toContain('ccip-out');
  });

  it('renders a settled success as code, output, value and notes', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock(
          { code: SOURCE, saveAs: 'lib' },
          { stdout: '31\n45\n', value: '[31, 45]', saved: 'lib' },
        ),
        true,
      ),
    );

    expect(tree.props['data-state']).toBe('ok');
    expect(textOf(tree)).toContain('31');
    expect(textOf(tree)).toContain('45');
    expect(textOf(tree)).toContain('[31, 45]');
    expect(textOf(tree)).toContain('t:output');
    expect(textOf(tree)).toContain('/work/lib.py');
    expect(textOf(tree)).toContain('Recorded /work/lib.py');
    expect(textOf(tree)).toContain('800 ms');
    expect(classNames(tree)).toContain('ccip-out');
    expect(classNames(tree)).toContain('ccip-value');
    expect(
      elements(tree).find((element) => element.props['className'] === 'ccip-out')?.props[
        'data-error'
      ],
    ).toBeUndefined();
  });

  it('marks a Python failure as a warning and keeps the traceback visible', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock(
          { code: '1/0' },
          {
            ok: false,
            stdout: 'Step: 1\n',
            traceback: [
              'Traceback (most recent call last):',
              '  File "<python-input-1>", line 1, in <module>',
              '    1/0',
              'ZeroDivisionError: division by zero',
            ].join('\n'),
            error_type: 'ZeroDivisionError',
            hint: 'Check the denominator.',
          },
        ),
        true,
      ),
    );

    expect(tree.props['data-state']).toBe('python-error');
    expect(textOf(tree)).toContain('ZeroDivisionError: division by zero');
    expect(textOf(tree)).toContain('Check the denominator.');
    // The collapsed row names the exception instead of the code line.
    const summary = elements(tree).find((element) => element.props['className'] === 'ccip-summary');
    expect(textOf(summary)).toBe('ZeroDivisionError: division by zero');
    const output = elements(tree).find((element) => element.props['className'] === 'ccip-out');
    expect(output?.props['data-error']).toBeUndefined();
    expect(output?.props['data-python-error']).toBe('');
    // Only the traceback's exception line carries the error color: a stdout
    // line that happens to look like `Step: 1` stays a body line.
    const errorLines = elements(tree).filter(
      (element) => element.props['className'] === 'ccip-error-line',
    );
    expect(errorLines).toHaveLength(1);
    expect(textOf(errorLines[0])).toBe('ZeroDivisionError: division by zero');
    expect(textOf(tree)).toContain('Step: 1');
    expect(classNames(tree)).toContain('ccip-dot');
  });

  it('keeps a blank line inside stderr in the stderr section', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock({ code: 'print(1)' }, { stdout: 'out\n', stderr: 'a\n\nb\n', value: '1' }),
        true,
      ),
    );

    const body = elements(tree).find(
      (element) => element.props['className'] === 'ccip-out-text' && textOf(element) === 'out',
    );
    expect(textOf(body)).toBe('out');
    const stderr = elements(tree).find((element) => element.props['className'] === 'ccip-stderr');
    // Both stderr fragments stay in the stream section, separated by the blank line.
    expect(textOf(stderr)).toBe('t:stderra\n\nb');
    expect(textOf(tree)).toContain('t:stderr');
  });

  it('names an interrupted call in the collapsed row', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock(
          { code: 'while True: pass' },
          {},
          {
            error: { name: 'ToolError', code: 'interrupted' },
            content: [{ type: 'text', text: 'interrupted' }],
          },
        ),
      ),
    );

    expect(tree.props['data-state']).toBe('stopped');
    const summary = elements(tree).find((element) => element.props['className'] === 'ccip-summary');
    expect(textOf(summary)).toBe('t:interrupted');
  });

  it('collapses a tool-level failure to its first output line', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock(
          { code: '1/0' },
          { ok: false },
          {
            isError: true,
            content: [{ type: 'text', text: 'sandbox unavailable\nretry later' }],
          },
        ),
      ),
    );

    expect(tree.props['data-state']).toBe('error');
    expect(textOf(tree)).toContain('sandbox unavailable');
    expect(textOf(tree)).not.toContain('retry later');
  });

  it('renders a recorded pre-0.3 result whose traceback leads the text', async () => {
    const plugin = await loadPlugin();
    const legacyText = [
      'Traceback (most recent call last):',
      '  File "<python-input-1>", line 1, in <module>',
      '    1/0',
      '    ~~~',
      'ZeroDivisionError: division by zero',
      '',
      'Drafts: lib',
    ].join('\n');
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock(
          { code: '1/0' },
          {},
          {
            content: [{ type: 'text', text: legacyText }],
            isError: false,
          },
        ),
        true,
      ),
    );

    expect(tree.props['data-state']).toBe('python-error');
    expect(textOf(tree)).toContain('ZeroDivisionError: division by zero');
    expect(textOf(tree)).toContain('Drafts: lib');
  });

  it('renders stderr and window-truncated results without a code block', async () => {
    const plugin = await loadPlugin();
    const tree = renderCard(
      plugin,
      propsFor(
        resultBlock(
          { code: 'print(1)' },
          { stderr: 'warn\n', value: '1' },
          { call: null, args: argsView({}) },
        ),
        true,
      ),
    );

    expect(textOf(tree)).toContain('t:stderr');
    expect(textOf(tree)).toContain('warn');
    expect(classNames(tree)).not.toContain('ccip-code');
    expect(classNames(tree)).toContain('ccip-out');
  });

  it('offers the Inspect affordance only when the owner supplies it', async () => {
    const plugin = await loadPlugin();
    const block = resultBlock({ code: '1 + 1' }, { value: '2' });
    const without = renderCard(plugin, propsFor(block, true));
    expect(textOf(without)).not.toContain('t:inspect');

    const inspect = vi.fn();
    const withInspect = renderCard(plugin, { ...propsFor(block, true), inspect });
    const button = elements(withInspect).find(
      (element) => element.props['className'] === 'ccip-inspect',
    );
    expect(button).toBeDefined();
    (button?.props['onClick'] as (() => void) | undefined)?.();
    expect(inspect).toHaveBeenCalledTimes(1);
  });
});
