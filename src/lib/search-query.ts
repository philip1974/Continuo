// 搜索框 query 长度上限(Quick Open / Command Palette 等模糊搜索入口共用)。
//
// 边界(E279):query 不限长时,畸形粘贴超长字符串一次性进 fuzzyFilter —— 对最多数千候选做
// 小写化 + 模糊匹配 = O(results × queryLen) CPU + 大字符串分配,单次 paste 即可卡死 renderer。
// setQuery 处截断到合理上限(真实搜索 query 远短于此);各搜索入口复用同一常量,消漂移。

export const MAX_SEARCH_QUERY_LEN = 1024;

/**
 * 截断 query 到 MAX_SEARCH_QUERY_LEN 个 UTF-16 码元(超长 paste 防 O(results×queryLen) 放大)。
 * 不切开代理对:截断点前一个码元是高位代理时一并去掉(同 Chromium 对 maxLength 截断插入文本的处理),结果可能少于上限。
 * 受控输入框另设原生 `maxLength={MAX_SEARCH_QUERY_LEN}`:到上限后浏览器拒绝插入、超长粘贴由浏览器截断,值不会超限,
 * 这里不会改写 DOM 值(否则 React 回写 value 把光标甩到末尾、中间插字时末尾字符被吃)。
 */
export function clampSearchQuery(q: string): string {
  if (q.length <= MAX_SEARCH_QUERY_LEN) return q;
  const end = isHighSurrogate(q.charCodeAt(MAX_SEARCH_QUERY_LEN - 1)) ? MAX_SEARCH_QUERY_LEN - 1 : MAX_SEARCH_QUERY_LEN;
  return q.slice(0, end);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * 过滤用的规范化 query:截断上限 + 去首尾空白 + NFC。各过滤入口(命令面板 / Quick Open / 设置搜索 / 快捷键设置 / 市场)
 * 共用 —— 此前只有一部分 trim,输入 " foo" 时命令面板照常命中、Quick Open(子序列匹配要求路径真有空格)几乎搜不到。
 * 终端搜索要字面匹配,不用它。
 */
export function normalizeSearchQuery(q: string): string {
  // NFC:粘贴来的 NFD 文本(如从 Finder 复制的文件名)与 NFC 的候选(Quick Open 扫描时已归一、命令标题本就是 NFC)对齐。
  return clampSearchQuery(q).trim().normalize('NFC');
}

/**
 * 正则语法错误信息(合法为 null):查找框正则模式下提示「正则表达式无效」并把这条信息放进 title / 可访问描述
 * (VSCode 查找框弹出 `new RegExp` 的错误信息)。flags 照各查找引擎实际编译用的(如 CodeMirror 带 `u`)。
 */
export function regexSyntaxError(source: string, flags = ''): string | null {
  try {
    new RegExp(source, flags);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
