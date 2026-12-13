/*
 * Git 合并冲突标记的识别,规则照 VSCode extensions/merge-conflict/src/mergeConflictParser.ts(scanDocument / containsConflict):
 *  - 快判:全文同时含 `<<<<<<<` 与 `>>>>>>>` 才逐行扫描。
 *  - 逐行(行不含换行符;\r\n / \n / \r 都是换行),空行 / 纯空白行跳过;
 *    行首 `<<<<<<<` 开始一块(块内又见开始标记 → 放弃扫描,之前完整的块仍算);
 *    块内、分隔线之前行首 `|||||||` = diff3 共同祖先(可多个);块内、分隔线之前整行恰为 `=======` = 分隔线;
 *    块内行首 `>>>>>>>` 结束一块,有分隔线才算完整冲突。
 *  - 标记行后可带任意文字(分支名 / 提交说明);不看围栏代码块(VSCode 同样不看)。
 * 单遍、线性。文首 BOM 不算行内容(VSCode 读文件时去掉 BOM)。
 */
const START = '<<<<<<<';
const COMMON_ANCESTORS = '|||||||';
const SPLITTER = '=======';
const END = '>>>>>>>';

/** 一个完整的冲突块,行号从 0 起。 */
export interface MergeConflictBlock {
  /** `<<<<<<<` 行. */
  readonly start: number;
  /** `|||||||` 行(diff3 / zdiff3 样式才有). */
  readonly commonAncestors: readonly number[];
  /** `=======` 行. */
  readonly splitter: number;
  /** `>>>>>>>` 行. */
  readonly end: number;
}

/** 全文的完整冲突块(按出现顺序)。 */
export function scanMergeConflicts(content: string): MergeConflictBlock[] {
  return scan(content, false);
}

/**
 * 单行(不含换行符)形如冲突标记行:行首 `<<<<<<<` / `|||||||` / `>>>>>>>`,或整行恰为 `=======`(同 scan 的逐行规则,不看上下文)。
 * 供只按行判断的场合(如代码编辑器解析前把标记行遮成空白)。
 */
export function isMergeConflictMarkerLine(line: string): boolean {
  return line.startsWith(START) || line.startsWith(END) || line.startsWith(COMMON_ANCESTORS) || line === SPLITTER;
}

/** 全文是否至少有一个完整冲突块(找到第一个就停)。 */
export function hasMergeConflict(content: string): boolean {
  return scan(content, true).length > 0;
}

function scan(content: string, firstOnly: boolean): MergeConflictBlock[] {
  const blocks: MergeConflictBlock[] = [];
  if (!content.includes(START) || !content.includes(END)) return blocks;
  const lines = (content.charCodeAt(0) === 0xfeff ? content.slice(1) : content).split(/\r\n|\n|\r/);
  let current: { start: number; commonAncestors: number[]; splitter: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() === '') continue;
    if (line.startsWith(START)) {
      if (current !== null) break; // 未结束又开始:放弃扫描(同 VSCode)
      current = { start: i, commonAncestors: [], splitter: -1 };
    } else if (current !== null && current.splitter < 0 && line.startsWith(COMMON_ANCESTORS)) {
      current.commonAncestors.push(i);
    } else if (current !== null && current.splitter < 0 && line === SPLITTER) {
      current.splitter = i;
    } else if (current !== null && line.startsWith(END)) {
      if (current.splitter >= 0) {
        blocks.push({ ...current, end: i });
        if (firstOnly) return blocks;
      }
      current = null;
    }
  }
  return blocks;
}
