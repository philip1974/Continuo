// Diff 语言(codemirror-diff-language)自有的高亮 tag。单独成文件:主题(code-editor-theme)要给它们配色,而语言本身按需懒加载。
// 新增 / 删除行直接用标准 tag(t.inserted / t.deleted),这里只放标准 tag 配色不贴 VSCode 的两类。
// 对应 VSCode extensions/diff/syntaxes/diff.tmLanguage.json 的 scope。
import { Tag, tags as t } from '@lezer/highlight';

export const diffTags = {
  /** `diff --git` / `diff -u …` / `--- a/x` / `+++ b/x` 文件头(meta.diff.header.*;VSCode 主题蓝色系)。 */
  header: Tag.define(t.meta),
  /** context diff 的 `!` 改动行(markup.changed;VSCode 主题与文件头同为蓝色系)。 */
  changed: Tag.define(t.changed),
} as const;
