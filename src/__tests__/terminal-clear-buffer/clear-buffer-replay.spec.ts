// @vitest-environment jsdom
// BDD: terminal-clear-buffer / 2 回放:历史整段写入,在每个清除点处对 xterm 调 clear() —— 与实时清除逐格一致
//(备用屏幕里清除不影响主缓冲、无结尾换行 / 折行的光标行只留一个显示行)。真实 xterm 对照「实时」与「回放」两个终端。
import { Terminal } from '@xterm/xterm';
import { afterEach, describe, expect, it } from 'vitest';
import type { TerminalHistorySnapshot } from '../../../electron/shared/terminal-channels';
import { replaySegments, replayWithDimensions } from '@/panels/Terminal/history-replay';

const COLS = 40;
const ROWS = 6;
const terms: Terminal[] = [];
afterEach(() => {
  for (const t of terms.splice(0)) t.dispose();
});

function newTerm(): Terminal {
  const t = new Terminal({ cols: COLS, rows: ROWS, scrollback: 1000, allowProposedApi: true });
  terms.push(t);
  return t;
}

const write = (t: Terminal, data: string) => new Promise<void>((resolve) => t.write(data, resolve));

function text(t: Terminal, which: 'active' | 'normal' = 'active'): string {
  const buf = which === 'normal' ? t.buffer.normal : t.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)!.translateToString(true));
  return lines.join('\n').trimEnd();
}

/** 实时:按段写入,段间 ⌘K(term.clear());返回同一输出的回放快照(主进程记的清除点 = 清除时的累计偏移)。 */
async function live(chunks: ReadonlyArray<string | 'CLEAR'>): Promise<{ term: Terminal; snapshot: TerminalHistorySnapshot }> {
  const term = newTerm();
  let data = '';
  const clearOffsets: number[] = [];
  for (const c of chunks) {
    if (c === 'CLEAR') {
      term.clear();
      clearOffsets.push(data.length);
    } else {
      await write(term, c);
      data += c;
    }
  }
  return {
    term,
    snapshot: { data, truncated: false, startOffset: 0, endOffset: data.length, clearOffsets },
  };
}

async function replay(snapshot: TerminalHistorySnapshot): Promise<Terminal> {
  const term = newTerm();
  const segments = replaySegments(snapshot, { cols: term.cols, rows: term.rows });
  expect(segments).not.toBeNull();
  await replayWithDimensions(term, segments!, () => false);
  return term;
}

describe('回放在清除点处 clear(),与实时清除等价', () => {
  it('全屏程序(备用屏幕)里清除:回放后退出程序,主缓冲仍有清除前的 shell 输出', async () => {
    const { term: a, snapshot } = await live([
      '$ echo PRE42MARK\r\nPRE42MARK\r\n$ less f\r\n',
      '\x1b[?1049h\x1b[H\x1b[2JLESS1\r\nLESS2\r\n:',
      'CLEAR',
    ]);
    const b = await replay(snapshot);
    expect(text(b)).toBe(text(a));
    for (const t of [a, b]) await write(t, '\x1b[?1049l$ ');
    expect(text(b)).toContain('PRE42MARK');
    expect(text(b)).not.toContain('LESS1');
    expect(text(b)).toBe(text(a));
  });

  it('无结尾换行的输出(zsh PROMPT_SP 用空格折行)被清除后不随回放复活', async () => {
    const { term: a, snapshot } = await live([
      '$ printf NOEOL\r\nNOEOL42Z' + '\x1b[7m%\x1b[27m' + ' '.repeat(COLS - 1) + '\r \r$ ',
      'CLEAR',
    ]);
    const b = await replay(snapshot);
    expect(text(a)).not.toContain('NOEOL42Z');
    expect(text(b)).toBe(text(a));
  });

  it('折行的长命令行:只保留光标所在的一个显示行', async () => {
    const line = '$ echo HEAD42' + 'x'.repeat(COLS * 2) + 'TAIL';
    const { term: a, snapshot } = await live([line, 'CLEAR', '\r\nAFTER\r\n$ ']);
    const b = await replay(snapshot);
    expect(text(a)).not.toContain('HEAD42');
    expect(text(b)).toBe(text(a));
    expect(text(b)).toContain('AFTER');
  });

  it('多个清除点 + 录制尺寸分段并存:按偏移交织', async () => {
    const snapshot: TerminalHistorySnapshot = {
      data: 'aaa\r\nbbb\r\nccc',
      truncated: false,
      startOffset: 0,
      endOffset: 13,
      clearOffsets: [5, 10],
      dimensions: [
        { offset: 0, cols: 30, rows: 5 },
        { offset: 7, cols: 20, rows: 5 },
      ],
    };
    expect(replaySegments(snapshot, { cols: COLS, rows: ROWS })).toEqual([
      { data: 'aaa\r\n', cols: 30, rows: 5, clearAfter: true },
      { data: 'bb', cols: 30, rows: 5 },
      { data: 'b\r\n', cols: 20, rows: 5, clearAfter: true },
      { data: 'ccc', cols: 20, rows: 5 },
    ]);
  });

  it('只有清除点、尺寸未变:按当前尺寸分段(不 resize);截断快照的 reset 前缀归入第一段', () => {
    const snapshot: TerminalHistorySnapshot = {
      data: '\x1b[0mold\r\nnew',
      truncated: true,
      startOffset: 100,
      endOffset: 108,
      clearOffsets: [105],
      dimensions: [{ offset: 100, cols: COLS, rows: ROWS }],
    };
    expect(replaySegments(snapshot, { cols: COLS, rows: ROWS })).toEqual([
      { data: '\x1b[0mold\r\n', cols: COLS, rows: ROWS, clearAfter: true },
      { data: 'new', cols: COLS, rows: ROWS },
    ]);
  });
});
