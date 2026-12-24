import type { Block, Book, Inline, ListItem } from '@turner/core';

const t = (text: string, ...styles: NonNullable<Inline['styles']>): Inline =>
  styles.length > 0 ? { text, styles } : { text };
const p = (...inlines: (string | Inline)[]): Block => ({
  type: 'paragraph',
  inlines: inlines.map((i) => (typeof i === 'string' ? { text: i } : i)),
});
const h = (level: 1 | 2 | 3, text: string): Block => ({
  type: 'heading',
  level,
  inlines: [{ text }],
});
const item = (text: string, ...blocks: Block[]): ListItem => ({ blocks: [p(text), ...blocks] });

/** Working notes with every kind of block that such notes contain. All of it is invented. */
export const notes: Book = {
  meta: {
    title: 'Restoring the Tide Clock',
    subtitle: 'Notes from the workshop',
    author: 'The Harbour Trust',
    language: 'en',
  },
  sections: [
    {
      id: 'notes',
      kind: 'chapter',
      title: 'Restoring the Tide Clock',
      blocks: [
        p(
          'The clock on the harbour office has shown the wrong tide since the spring, and by a different ',
          'amount every day. These notes record what we found when we opened the case, what we ordered, ',
          'and what is left to do before the regatta. ',
          t('Nothing here is final', 'italic'),
          '; correct it as you go.',
        ),
        h(1, 'What we know'),
        p(
          'The movement is sound. The lunar train is not: one wheel was replaced long ago with the ',
          'nearest that came to hand, and it has ',
          t('59 teeth where there should be 57', 'highlight'),
          '. The full account is in ',
          { text: 'the surveyor’s report', link: 'https://example.org/tide-clock/report' },
          ', which is ',
          t('long', 'underline'),
          ' ',
          t('and dull', 'strikethrough'),
          ' but worth reading. Three things follow from it:',
        ),
        {
          type: 'list',
          marker: 'bullet',
          items: [
            item('The dial gains about fifty minutes a week.'),
            item(
              'Every repair since has treated the symptom, which is why the pendulum has been shortened twice and the case wedged with a folded chart.',
              {
                type: 'list',
                marker: 'bullet',
                items: [
                  item('The first shortening is dated on the bob.'),
                  item('The second is not, but the chart was printed in 1931.', {
                    type: 'list',
                    marker: 'number',
                    items: [item('Remove the wedge.'), item('Keep the chart.')],
                  }),
                ],
              },
            ),
            item('The dial itself needs only cleaning.'),
          ],
        },
        {
          type: 'image',
          src: 'harbour',
          width: 1200,
          height: 760,
          alt: 'The harbour office at low water',
          caption: [{ text: 'The harbour office at low water, with the clock over the door' }],
        },
        h(2, 'Before the regatta'),
        {
          type: 'list',
          marker: 'todo',
          items: [
            { checked: true, blocks: [p('Measure the arbor and the depth of the old wheel')] },
            { checked: true, blocks: [p('Ask the foundry for a price')] },
            {
              checked: false,
              blocks: [
                p('Agree who climbs the ladder, and who holds it, and write both names down'),
              ],
            },
          ],
        },
        {
          type: 'callout',
          icon: '⚠️',
          blocks: [
            p(
              t('Do not wind the clock', 'bold'),
              ' while the back plate is off. The weights fall four metres and there is a bench under them.',
            ),
          ],
        },
        h(3, 'Costs so far'),
        {
          type: 'table',
          headerRow: true,
          rows: [
            [[t('Part')], [t('From')], [t('Weeks')], [t('Price')]],
            [[t('Lunar wheel, 57 teeth')], [t('Foundry')], [t('6')], [t('£240.00')]],
            [[t('Suspension spring')], [t('Stock')], [t('–')], [t('£4.50')]],
            [
              [t('Glass for the lower door, bevelled')],
              [t('Glazier on the quay')],
              [t('2')],
              [t('£65.00')],
            ],
          ],
          caption: [{ text: 'Prices as quoted in March' }],
        },
        p(
          'The number of teeth follows from the lunar day. With ',
          { text: 'n', equation: 'n' },
          ' teeth driven by a wheel of ',
          { text: '2m', equation: '2m' },
          ', the ratio we want is',
        ),
        { type: 'equation', tex: 'r = \\frac{n}{2m} \\approx 1.0351', text: 'r = n / 2m ≈ 1.0351' },
        p(
          'and ',
          t('ratio()', 'code'),
          ' in the script below tries every pair that fits the plate:',
        ),
        {
          type: 'code',
          language: 'python',
          text: [
            'LUNAR_DAY = 24 * 60 + 50.47   # minutes',
            '',
            'def ratio(n, m):',
            '    return n / (2 * m)',
            '',
            'def candidates(limit=80):',
            '    """Pairs of wheels within a thousandth of the true ratio."""',
            '    want = LUNAR_DAY / (24 * 60)',
            '    for m in range(12, limit // 2):',
            '        n = round(2 * m * want)',
            '        if abs(ratio(n, m) - want) < 1e-3 and n <= limit:',
            '            yield n, m, ratio(n, m)',
            '',
            'for n, m, r in candidates(): print(f"{n:>3} / {2 * m:<3} = {r:.5f}  error {abs(r - 1.03505):.6f}")',
          ].join('\n'),
          caption: [{ text: 'Finding the wheels' }],
        },
        { type: 'divider' },
        p(
          'People who have written to us about it: Мария Соколова, Γιώργος Νικολάου, 山田太郎 and ',
          'Zoë Færøy 🎉. The dial maker’s label reads 潮汐時計製作所, and the arrows ⇄ on the plate ',
          'show which way to turn it ✓.',
        ),
        p(
          'The drawings are at ',
          {
            text: 'https://example.org/harbour/tide-clock/drawings/2024/lunar-train/sheet-07-final-revised.pdf?download=1',
            link: 'https://example.org/harbour/tide-clock/drawings/2024/lunar-train/sheet-07-final-revised.pdf?download=1',
          },
          ' for anyone who wants them.',
        ),
        {
          type: 'quote',
          blocks: [p('It has told the wrong tide so long that people allow for it.')],
        },
        { type: 'attribution', inlines: [t('Harbour master, in conversation')] },
      ],
    },
  ],
};

const words =
  'the wheel was cut again in the autumn and the plate drilled to take it while the tide went on ' +
  'coming in and going out as it had before anybody thought of measuring it at all';

/** Many short pieces of every kind, in an order that puts each at every place on a page. */
export const manyNotes: Book = {
  meta: { title: 'Minutes', author: '', language: 'en' },
  sections: ['One', 'Two', 'Three', 'Four'].map((title, s) => ({
    id: `s${s}`,
    kind: 'chapter',
    title,
    blocks: Array.from({ length: 26 }, (_, i): Block[] => {
      const say = (n: number): string => {
        const at = (i * 7 + s * 3) % 12;
        const text = words
          .repeat(3)
          .split(' ')
          .slice(at, at + n)
          .join(' ');
        return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
      };
      const { blocks } = notes.sections[0]!;
      const special = blocks.filter((b) => b.type !== 'paragraph' && b.type !== 'attribution');
      const pick = special[(i * 5 + s) % special.length]!;
      return [p(say(12 + ((i * 31 + s * 17) % 70))), pick, p(say(20 + ((i * 13) % 40)))];
    }).flat(),
  })),
};
