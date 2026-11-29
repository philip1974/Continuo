// 无标题编辑器(VSCode untitled:⌘N 新建、未落盘的文本):tab 的 filePath / id 用 `untitled:Untitled-N` 这种不是磁盘路径的
// 标识(VSCode 同为 untitled: scheme)。renderer 显示名按界面语言(editor.untitled_name),main 的关窗脏确认按同一标识取编号。
// 未保存的搜索编辑器(VSCode search-editor: scheme)用 `untitled:Search-N`:同样不是磁盘路径,按无标题处理(首次保存走另存为、
// 不自动保存、不进会话快照),只是不占「Untitled-N」的编号。
// BDD: src/__tests__/editor-save-as/、src/__tests__/search-editor/

export const UNTITLED_PREFIX = 'untitled:Untitled-';
export const SEARCH_EDITOR_UNTITLED_PREFIX = 'untitled:Search-';

/** `untitled:Untitled-<n>`(n ≥ 1 的整数)。 */
export function untitledPath(n: number): string {
  return `${UNTITLED_PREFIX}${String(n)}`;
}

/** 是无标题编辑器(含未保存的搜索编辑器)的标识(而不是磁盘路径)。 */
export function isUntitledPath(p: string): boolean {
  return untitledNumberOf(p) !== null || searchEditorUntitledNumberOf(p) !== null;
}

function numberAfter(p: string, prefix: string): number | null {
  if (!p.startsWith(prefix)) return null;
  const rest = p.slice(prefix.length);
  if (!/^[1-9][0-9]{0,8}$/.test(rest)) return null;
  return Number(rest);
}

/** 无标题文本编辑器的编号;不是 `untitled:Untitled-N` → null。 */
export function untitledNumberOf(p: string): number | null {
  return numberAfter(p, UNTITLED_PREFIX);
}

/** `untitled:Search-<n>`(未保存的搜索编辑器)。 */
export function searchEditorUntitledPath(n: number): string {
  return `${SEARCH_EDITOR_UNTITLED_PREFIX}${String(n)}`;
}

/** 未保存的搜索编辑器的编号;不是 `untitled:Search-N` → null。 */
export function searchEditorUntitledNumberOf(p: string): number | null {
  return numberAfter(p, SEARCH_EDITOR_UNTITLED_PREFIX);
}
