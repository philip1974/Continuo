// 树内查找的纯逻辑(tree-find.ts):模糊命中、筛选保留祖先、命中项间移动。见同目录 README。
import { describe, expect, it } from 'vitest';
import { computeTreeFind, nextMatchIndex, visibleTreePositions } from '../../panels/Explorer/tree-find';

const items = [
  { id: '/w/src', name: 'src' },
  { id: '/w/src/lib', name: 'lib' },
  { id: '/w/src/lib/tree-find.ts', name: 'tree-find.ts' },
  { id: '/w/src/main.ts', name: 'main.ts' },
  { id: '/w/README.md', name: 'README.md' },
];

describe('computeTreeFind', () => {
  it('空查询 → null(不查找)', () => {
    expect(computeTreeFind(items, '', false, '/w')).toBeNull();
  });

  it('模糊匹配(字符按序出现、不分大小写),给出名字里命中字符的下标', () => {
    const r = computeTreeFind(items, 'TF', false, '/w')!;
    expect([...r.matches.keys()]).toEqual(['/w/src/lib/tree-find.ts']);
    // t(0) … f(5)
    expect(r.matches.get('/w/src/lib/tree-find.ts')).toEqual([0, 5]);
    expect(r.kept).toBeNull();
  });

  it('不命中的项不在 matches 里', () => {
    const r = computeTreeFind(items, 'zzz', false, '/w')!;
    expect(r.matches.size).toBe(0);
  });

  it('筛选:保留命中项与其各级祖先目录(不含工作区根),其余不保留', () => {
    const r = computeTreeFind(items, 'tree', true, '/w')!;
    expect([...r.kept!].sort()).toEqual(['/w/src', '/w/src/lib', '/w/src/lib/tree-find.ts']);
  });

  it('筛选:目录自身命中也保留(其祖先同样保留)', () => {
    const r = computeTreeFind(items, 'lib', true, '/w')!;
    expect(r.matches.has('/w/src/lib')).toBe(true);
    expect(r.kept!.has('/w/src')).toBe(true);
    expect(r.kept!.has('/w/README.md')).toBe(false);
  });

  it('名字含小写化改变长度的 İ:命中下标按原名(查 İ 也能命中)', () => {
    const named = [{ id: '/w/İdir-zeta.ts', name: 'İdir-zeta.ts' }];
    expect(computeTreeFind(named, 'zeta', false, '/w')!.matches.get('/w/İdir-zeta.ts')).toEqual([5, 6, 7, 8]);
    expect(computeTreeFind(named, 'İd', false, '/w')!.matches.get('/w/İdir-zeta.ts')).toEqual([0, 1]);
  });

  it('NFD 文件名(macOS 上常见的 café / 韩文)按 NFC 匹配;高亮下标落在原名上,覆盖组成该字的全部码元', () => {
    const cafe = 'cafe\u0301.txt'; // é = e + U+0301
    const hangul = '한글.md'.normalize('NFD'); // 한 = ᄒ ᅡ ᆫ
    const named = [
      { id: `/w/${cafe}`, name: cafe },
      { id: `/w/${hangul}`, name: hangul },
    ];
    expect(computeTreeFind(named, 'café', false, '/w')!.matches.get(`/w/${cafe}`)).toEqual([0, 1, 2, 3, 4]);
    expect(computeTreeFind(named, 'é', false, '/w')!.matches.get(`/w/${cafe}`)).toEqual([3, 4]);
    expect(computeTreeFind(named, '한', false, '/w')!.matches.get(`/w/${hangul}`)).toEqual([0, 1, 2]);
    // NFD 写的查询同样命中
    expect(computeTreeFind(named, 'café'.normalize('NFD'), false, '/w')!.matches.has(`/w/${cafe}`)).toBe(true);
  });
});

describe('visibleTreePositions', () => {
  it('按显示中的行重算每行在同父可见兄弟里的序号(0 起)与兄弟数(VSCode visibleChildIndex / visibleChildrenCount)', () => {
    // src/(lib/(x.ts), c1.ts)、b/(y.ts)、README.md —— 筛选后显示的行(DFS 顺序)
    const rows = [
      { id: 'src', level: 0 },
      { id: 'lib', level: 1 },
      { id: 'x.ts', level: 2 },
      { id: 'c1.ts', level: 1 },
      { id: 'b', level: 0 },
      { id: 'y.ts', level: 1 },
      { id: 'README.md', level: 0 },
    ];
    const p = visibleTreePositions(rows);
    expect(rows.map((r) => [r.id, p.get(r.id)])).toEqual([
      ['src', { posInSet: 0, setSize: 3 }],
      ['lib', { posInSet: 0, setSize: 2 }],
      ['x.ts', { posInSet: 0, setSize: 1 }],
      ['c1.ts', { posInSet: 1, setSize: 2 }],
      ['b', { posInSet: 1, setSize: 3 }],
      ['y.ts', { posInSet: 0, setSize: 1 }], // b 的子项与 src 的子项不是同一组
      ['README.md', { posInSet: 2, setSize: 3 }],
    ]);
  });
});

describe('nextMatchIndex', () => {
  const ids = ['a', 'b', null, 'c', 'd'];
  const m = new Map<string, readonly number[]>([
    ['b', [0]],
    ['d', [0]],
  ]);

  it('向下找下一个命中;到头不环绕 → -1', () => {
    expect(nextMatchIndex(ids, m, 0, 1)).toBe(1);
    expect(nextMatchIndex(ids, m, 1, 1)).toBe(4);
    expect(nextMatchIndex(ids, m, 4, 1)).toBe(-1);
  });

  it('向上找;跳过读取失败行(null)', () => {
    expect(nextMatchIndex(ids, m, 4, -1)).toBe(1);
    expect(nextMatchIndex(ids, m, 1, -1)).toBe(-1);
  });

  it('inclusive:起点本身命中即返回;loop:到尾从头接着找', () => {
    expect(nextMatchIndex(ids, m, 1, 1, { inclusive: true })).toBe(1);
    expect(nextMatchIndex(ids, m, 4, 1, { loop: true })).toBe(1);
    expect(nextMatchIndex(ids, m, 3, 1, { inclusive: true, loop: true })).toBe(4);
  });
});
