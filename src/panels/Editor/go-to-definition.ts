// 转到定义的结果处理(VSCode DefinitionAction / symbolNavigation 的极简对应;引擎无关,CodeMirror 入口见 codemirror-go-to-definition):
// - 一个结果 → 跳转:先记下当前位置(⌃- 退回),经 openFileInEditor 打开 / 切到目标文件(当前组,同 VSCode 在当前编辑器组打开),
//   光标落在定义名开头;定义在视口内不滚,在外滚到靠上(VSCode NearTopIfOutsideViewport);
// - 多个结果 → 选择器列出(文件 + 行 + 该行预览)让用户选。VSCode 默认 editor.gotoLocation.multipleDefinitions = peek(内联
//   peek 视图),本项目没有 peek,用选择器代替;
// - 没有结果 → VSCode 的「未找到 'x' 的定义」提示(⌘ 单击触发时静默,VSCode 同:muteMessage)。
// 扩展点:⇧F12 引用 / ⌥F12 peek 等「一组位置」的结果同样可交给 showLocations / goToLocation(位置类型 TsLocation 通用)。
// BDD: src/__tests__/editor-go-to-definition/

import { openFileInEditorOrNotify } from '@/plugins/open-file-in-editor-or-notify';
import { notify } from '@/notifications/notify';
import { t } from '@/i18n';
import { useDefinitionPickerStore } from '@/plugins/definition-picker/store';
import type { TsLocation, TsRequestReply } from '../../../electron/shared/ts-language';
import { recordNavigationOrigin } from './navigation-history';
import type { SymbolRevealType } from './reveal-near-top';

/**
 * 跳到一个位置(记导航来处;打开失败提示)。reveal 缺省居中(选择器选中项,与 Markdown 文件引用共用);转到定义的直接跳转传
 * nearTopIfOutside(VSCode goToCommands _openReference:NearTopIfOutsideViewport)。
 */
export async function goToLocation(loc: TsLocation, reveal?: SymbolRevealType): Promise<boolean> {
  recordNavigationOrigin();
  // 失败处理同资源管理器打开(不是 UTF-8 → 编码选择器;二进制 / 过大按界面语言提示)
  const at = { line: loc.line, column: loc.column };
  // 位置过时(列表取位置之后目标文件变短)→ 夹到此刻的文档(同搜索结果 / 终端链接;VSCode 打开时由模型校正),不原地不动
  return openFileInEditorOrNotify([loc.path, at, undefined, reveal === undefined ? { clampToDocument: true } : { reveal, clampToDocument: true }]);
}

/** 多个位置 → 选择器;一个 → 直接跳(定义在视口内不滚,在外滚到靠上)。 */
export function showLocations(locations: readonly TsLocation[]): void {
  if (locations.length === 1) {
    void goToLocation(locations[0]!, 'nearTopIfOutside');
    return;
  }
  if (locations.length > 1) useDefinitionPickerStore.getState().show(locations);
}

/**
 * 处理一次转到定义的应答。word = 请求位置的单词(提示文案用);mute = ⌘ 单击触发(无结果不提示)。
 * 返回是否有可去的定义。
 */
export function handleDefinitionReply(reply: TsRequestReply, word: string | undefined, mute: boolean): boolean {
  if (reply.status === 'cancelled') return false;
  if (reply.status === 'ok' && reply.definitions.length > 0) {
    showLocations(reply.definitions);
    return true;
  }
  if (!mute) notify.info(word === undefined ? t('editor.definition.none') : t('editor.definition.none_for', { name: word }));
  return false;
}
