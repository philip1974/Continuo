// popout 子窗文档的稳定 React key:按文档对象分配,不随在 getPopoutDocuments() 列表中的位置变化。按列表下标作 key 时,
// 收回前面的子窗会让后面子窗的 portal 内容重挂(重新播报、丢焦点)。

const keys = new WeakMap<Document, string>();
let next = 0;

export function popoutDocumentKey(doc: Document): string {
  let key = keys.get(doc);
  if (key === undefined) {
    next += 1;
    key = `popout-${String(next)}`;
    keys.set(doc, key);
  }
  return key;
}
