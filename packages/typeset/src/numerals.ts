/** Lower-case roman numerals, for front matter. */
export function roman(value: number): string {
  const table = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ] as const;
  let out = '';
  for (const [n, s] of table) for (; value >= n; value -= n) out += s;
  return out;
}
