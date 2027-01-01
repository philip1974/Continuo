// @vitest-environment jsdom
// BDD: command-palette / 查询里的 emoji 只命中真含该 emoji 的命令:输入「😀」(D83D DE00)时,标题只有「😁」(D83D DE01)与「🈀」(D83C DE00)
// 的命令不应出现 —— 子序列按 UTF-16 码元匹配,用前一个 emoji 的高位代理 + 后一个 emoji 的低位代理拼出了用户没输入过的字符
// (行内还把 😁 与 🈀 都高亮)。VSCode 命令面板 WORD_FILTER(matchesContiguousSubString / matchesWords)不会跨码点拼凑,不显示该命令。(边界审计第 385 轮)
import { describe, it, expect } from 'vitest';
import { buildDisplayCommands, searchDisplayCommands } from '../../plugins/command-palette/CommandPalette';
import { fuzzyScore } from '../../plugins/command-palette/fuzzy';
import type { CommandSpec } from '../../plugins/registries/CommandRegistry';

const tk = (_key: string | undefined, fallback: string): string => fallback;

describe('命令面板:emoji 查询不跨码点拼凑命中', () => {
  it('「😀」不命中标题只含「😁🈀」的命令,真含「😀」的仍命中', () => {
    const commands: CommandSpec[] = [
      { id: 'demo.insertGrin', title: 'Insert 😁🈀', fn: () => undefined },
      { id: 'demo.insertSmile', title: 'Insert 😀', fn: () => undefined },
    ];
    const display = buildDisplayCommands(commands, tk, 'mac');
    const ids = searchDisplayCommands(display, '😀').matches.map((d) => d.cmd.id);
    expect(ids).toEqual(['demo.insertSmile']);
  });

  it('打分同口径:fuzzyScore("😀", "😁🈀") 不命中', () => {
    expect(fuzzyScore('😀', '😁🈀')).toBeNull();
  });
});
