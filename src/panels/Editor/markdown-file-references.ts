// 查找文件引用(VSCode markdown.findAllFileReferences → vscode-markdown-languageservice MdReferencesProvider.getReferencesToFileInWorkspace):
// 工作区所有 Markdown 里指向某个文件的链接 / 图片 / 引用定义(含带 `#锚点` 的),按 Markdown 链接的解析规则
//(link-resolve resolveLink:相对当前文档、`/` = 工作区文件夹、percent 解码;省略扩展名的 `note` 也算指向 `note.md`,
// VSCode looksLikePathToResource)比较目标。文档里只写 `#锚点` 指向自己的不算(VSCode 同:隐式自引用)。
// 结果:列在引用选择器里(VSCode 放在「引用」视图;本项目没有该视图,用与「转到定义」多结果同一个列表:预览 + 文件:行,
// 可过滤,Enter / 单击跳到链接处)。没有引用 → 提示。也可查图片等非 Markdown 文件被哪些笔记引用(VSCode 菜单只对
// Markdown 文件显示,底层同样支持任意文件 —— 刻意放宽到图片)。
// BDD: src/__tests__/markdown-file-references/

import { basename, pathEquals } from '@/lib/path-cross';
import { t } from '@/i18n';
import { notify } from '@/notifications/notify';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useDefinitionPickerStore } from '@/plugins/definition-picker/store';
import type { TsLocation } from '../../../electron/shared/ts-language';
import { isImagePreviewPath } from '../../../electron/shared/image-preview';
import { isUntitledPath } from '../../../electron/shared/untitled';
import { resolveLink, tryAppendMarkdownFileExtension, workspaceFolderForDocument } from './link-resolve';
import { isMarkdownPath } from './editor-path-utils';
import type { MarkdownDocumentFacts } from './markdown-workspace-index';

/** 菜单 / 命令对这个文件提供「查找文件引用」:Markdown(VSCode 同)与图片。 */
export function supportsFileReferences(path: string): boolean {
  return !isUntitledPath(path) && (isMarkdownPath(path) || isImagePreviewPath(path));
}

function samePath(a: string, b: string): boolean {
  return pathEquals(a.normalize('NFC'), b.normalize('NFC'));
}

/** 解析后的链接是否指向 target(省略扩展名的补 `.md` 再比)。 */
function pointsTo(resolved: string, target: string): boolean {
  if (samePath(resolved, target)) return true;
  const withMd = tryAppendMarkdownFileExtension(resolved);
  return withMd !== null && samePath(withMd, target);
}

/**
 * 各文档(path → 标题与链接)里指向 target 的链接位置,按文档路径、再按出现顺序。root = 工作区文件夹(`/` 开头链接的基准;null = 没有)。
 */
export function fileReferencesIn(
  target: string,
  documents: ReadonlyMap<string, MarkdownDocumentFacts>,
  root: string | null,
): TsLocation[] {
  const out: TsLocation[] = [];
  for (const [doc, facts] of documents) {
    const folder = workspaceFolderForDocument(doc, root === null ? [] : [root]);
    for (const link of facts.links) {
      if (link.href.startsWith('#') && samePath(doc, target)) continue;
      const r = resolveLink(link.href, doc, folder);
      if (r?.kind !== 'file' || !pointsTo(r.absPath, target)) continue;
      out.push({
        path: doc,
        line: link.line,
        column: link.column,
        endLine: link.line,
        endColumn: link.endColumn,
        preview: link.preview,
      });
    }
  }
  // 按文档路径、再按位置(VSCode 引用视图按文件分组排序);同一文档内保持出现顺序
  return out.sort((a, b) => (a.path === b.path ? 0 : a.path < b.path ? -1 : 1));
}

/**
 * 「查找文件引用」:扫描工作区 Markdown(工作区索引,按需读取并缓存),结果列进引用选择器(扫描期间选择器显示「正在查找」;
 * 关掉选择器即放弃这次结果)。没有打开文件夹 → 提示。
 */
export async function findFileReferences(target: string): Promise<void> {
  const root = useWorkspaceStore.getState().root;
  const name = basename(target);
  if (root === null) {
    notify.info(t('markdown.file_references.no_workspace'));
    return;
  }
  const picker = useDefinitionPickerStore.getState();
  const ticket = picker.showPending({ kind: 'references', name });
  try {
    const { markdownWorkspaceIndex } = await import('./markdown-workspace-index');
    const index = markdownWorkspaceIndex();
    const docs = await index.markdownFiles(root);
    const facts = await index.factsOf(
      root,
      docs.map((f) => f.absPath),
    );
    const locations = fileReferencesIn(target, facts, root);
    if (!useDefinitionPickerStore.getState().fulfill(ticket, locations)) return;
    if (locations.length === 0) notify.info(t('markdown.file_references.none', { name }));
  } catch (err) {
    useDefinitionPickerStore.getState().fulfill(ticket, []);
    console.warn('[markdown] find file references failed', err);
    notify.error(t('markdown.file_references.failed', { name }));
  }
}
