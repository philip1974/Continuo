// topic-15 unified-toast-notification: business alert() elimination regex and TypeScript AST guards. BDD 先行,源实现 Op3-Op11 落地后才会通过。

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const SRC = path.join(ROOT, 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === '__tests__') continue;
      out.push(...walk(full));
      continue;
    }
    if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

function stripCommentsAndStrings(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    // 两个分支互斥(普通字符不含反斜杠):否则未配对的引号后跟大量 `\\s` 时指数回溯(整条用例卡死)
    .replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '');
}

/** 浏览器 alert 的名字(`window.alert`、`globalThis['alert']`、`self.alert` 与裸 `alert` 是同一个)。 */
const ALERT = 'alert';

/** 去掉括号 / 非空断言 / 逗号表达式外壳:`(window.alert)(1)`、`window.alert!(1)`、`(0, window.alert)(1)`。 */
function unwrapCallee(node: ts.Expression): ts.Expression {
  for (;;) {
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken) node = node.right;
    else return node;
  }
}

/**
 * 被调用的是不是 alert:裸 `alert(…)`、属性访问 `*.alert(…)`(含 `window` / `globalThis` / `self` 与可选链 `?.`)、元素访问
 * `*['alert'](…)`(字符串 / 无替换模板字面量)。
 */
function isAlertCallee(callee: ts.Expression): boolean {
  const node = unwrapCallee(callee);
  if (ts.isIdentifier(node)) return node.text === ALERT;
  if (ts.isPropertyAccessExpression(node)) return node.name.text === ALERT;
  if (ts.isElementAccessExpression(node)) {
    const arg = unwrapCallee(node.argumentExpression);
    return (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) && arg.text === ALERT;
  }
  return false;
}

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function alertCallsIn(file: string, text: string): Array<{ file: string; pos: number }> {
  const sf = parse(file, text);
  const hits: Array<{ file: string; pos: number }> = [];

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && isAlertCallee(node.expression)) {
      hits.push({ file: path.relative(ROOT, file), pos: node.getStart(sf) });
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return hits;
}

function alertCalls(file: string): Array<{ file: string; pos: number }> {
  return alertCallsIn(file, readFileSync(file, 'utf-8'));
}

describe('unified-toast-notification: alert elimination', () => {
  it('T10 regex scan finds no business alert(...) calls in src outside __tests__', () => {
    const hits: string[] = [];
    for (const file of walk(SRC)) {
      const stripped = stripCommentsAndStrings(readFileSync(file, 'utf-8'));
      if (/(?<!['"\\])\balert\s*\(/.test(stripped)) {
        hits.push(path.relative(ROOT, file));
      }
    }
    expect(hits).toEqual([]);
  });

  // T10 的正则在剥字符串时会误吞代码(第七十七轮审计:往各文件插入 `window.alert(1)` 有漏网),T10b 按语法树判定才是准绳。
  it("T10b TypeScript compiler API finds no alert(...) calls (bare, `*.alert(...)`, `*['alert'](...)`)", () => {
    const hits = walk(SRC).flatMap(alertCalls);
    expect(hits).toEqual([]);
  });

  it('T10c T10b 能认出各种写法,且插到任一文件的任意语句位置都能抓到', () => {
    const PROBES = [
      'alert(1);',
      'window.alert(1);',
      'globalThis.alert(1);',
      'self.alert(1);',
      "window['alert'](1);",
      'globalThis["alert"](1);',
      'self[`alert`](1);',
      'window?.alert?.(1);',
      '(window.alert)(1);',
      '(0, globalThis.alert)(1);',
      'window.alert!(1);',
    ];
    for (const probe of PROBES) expect(alertCallsIn('probe.ts', probe), probe).toHaveLength(1);
    for (const benign of ['const x = info.alert;', "el.setAttribute('role', 'alert');", 'notify.error(alert);', 'window.alerts(1);']) {
      expect(alertCallsIn('probe.ts', benign), benign).toEqual([]);
    }
    const missed: string[] = [];
    walk(SRC).forEach((file, index) => {
      const text = readFileSync(file, 'utf-8');
      const statements = parse(file, text).statements;
      // 文首、文末、中间一条顶层语句之前、第一个函数体内(语句位置,插进去一定是调用)
      const spots = [0, text.length];
      if (statements.length > 0) spots.push(statements[Math.floor(statements.length / 2)]!.getStart());
      const body = firstBlock(parse(file, text));
      if (body) spots.push(body.getStart() + 1);
      for (const at of spots) {
        const probe = PROBES[(index + at) % PROBES.length]!;
        const injected = `${text.slice(0, at)}\n;${probe}\n${text.slice(at)}`;
        if (alertCallsIn(file, injected).length !== 1) missed.push(`${path.relative(ROOT, file)}@${at}: ${probe}`);
      }
    });
    expect(missed).toEqual([]);
  }, 60_000);
});

function firstBlock(node: ts.Node): ts.Block | undefined {
  if (ts.isBlock(node) && node.parent && ts.isFunctionLike(node.parent)) return node;
  return ts.forEachChild(node, firstBlock);
}
