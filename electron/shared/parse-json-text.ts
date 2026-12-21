/**
 * 解析从磁盘读到的 JSON 文本：先去掉开头的 UTF-8 BOM(Windows 记事本等编辑器保存时会加;Node `require` 读 JSON、VSCode 读
 * settings.json 同样先去 BOM)。否则 JSON.parse 抛错，手改过的设置 / 快捷键文件被当成损坏移走并以空记录覆盖。
 */
export function parseJsonText(text: string): unknown {
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}
