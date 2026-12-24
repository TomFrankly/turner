/** Width of a line at a font size of 1. */
export type Measure = (line: string) => number;

export interface TitleFit {
  lines: string[];
  size: number;
}

/**
 * Breaks a title so that it can be set as large as the box allows. All lines share one size.
 *
 * @param lineHeight approximate distance between baselines, as a multiple of the size
 */
export function fitTitle(
  title: string,
  measure: Measure,
  box: { width: number; height: number; maxSize: number; maxLines: number },
  lineHeight: number,
): TitleFit {
  let best: TitleFit = { lines: [title], size: 0 };
  for (const lines of candidateBreaks(title, box.maxLines)) {
    const widest = Math.max(...lines.map(measure));
    const size = Math.min(
      box.width / widest,
      box.height / (lines.length * lineHeight),
      box.maxSize,
    );
    // A further line has to earn its place with noticeably larger type.
    if (size > best.size * (lines.length > best.lines.length ? 1.06 : 1)) best = { lines, size };
  }
  return best;
}

/** Every way to break the title, fewest lines first. */
function candidateBreaks(title: string, maxLines: number): string[][] {
  if (title.includes('\n')) return [title.split('\n').map((line) => line.trim())];
  const words = title.trim().split(/\s+/);
  const results: string[][] = [];
  const extend = (from: number, lines: string[], left: number) => {
    if (left === 1) {
      results.push([...lines, words.slice(from).join(' ')]);
      return;
    }
    for (let end = from + 1; end <= words.length - (left - 1); end++) {
      extend(end, [...lines, words.slice(from, end).join(' ')], left - 1);
    }
  };
  for (let count = 1; count <= Math.min(maxLines, words.length); count++) extend(0, [], count);
  return results;
}

/**
 * Baseline distance that brings two lines as close as their shapes allow, so that a descender may
 * sit between the x-height letters below it.
 *
 * @param below for each pixel column, how far the upper line's ink reaches below its baseline
 * @param above for each pixel column, how far the lower line's ink rises above its baseline
 *   (-Infinity in either where a column is empty)
 * @param gap least clearance, in every direction
 */
export function opticalLeading(below: number[], above: number[], gap: number): number {
  const reach = Math.floor(gap);
  let leading = 0;
  for (let i = 0; i < below.length; i++) {
    for (let j = Math.max(0, i - reach); j <= Math.min(above.length - 1, i + reach); j++) {
      const clearance = Math.sqrt(gap * gap - (i - j) * (i - j));
      leading = Math.max(leading, below[i]! + above[j]! + clearance);
    }
  }
  return leading;
}

/**
 * Wraps text into the fewest lines that fit, choosing breaks that keep a ragged edge even and avoid
 * a stranded last word (minimum raggedness, by dynamic programming).
 */
export function wrapEvenly(text: string, measure: Measure, width: number): string[] {
  const words = text.trim().split(/\s+/);
  const n = words.length;
  // cost[i] and lineCount[i] describe the best setting of words[i..].
  const cost = new Array<number>(n + 1).fill(Infinity);
  const lineCount = new Array<number>(n + 1).fill(Infinity);
  const next = new Array<number>(n + 1).fill(n);
  cost[n] = 0;
  lineCount[n] = 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j <= n; j++) {
      const slack = width - measure(words.slice(i, j).join(' '));
      if (slack < 0 && j > i + 1) break;
      const last = j === n;
      // The last line may run short, but not below about a third of the measure.
      const shortfall = last ? Math.max(0, slack / width - 0.65) * 2 : slack / width;
      const total = shortfall ** 2 + cost[j]!;
      const count = 1 + lineCount[j]!;
      if (count < lineCount[i]! || (count === lineCount[i]! && total < cost[i]!)) {
        cost[i] = total;
        lineCount[i] = count;
        next[i] = j;
      }
    }
  }
  const lines: string[] = [];
  for (let i = 0; i < n; i = next[i]!) lines.push(words.slice(i, next[i]!).join(' '));
  return lines;
}
