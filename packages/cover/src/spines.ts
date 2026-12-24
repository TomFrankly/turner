import { contrastOf, legible, levelOf, type CoverDesign } from './design.ts';
import { stampEmblem, stampOrnament } from './emblem.ts';
import { drawFigure } from './figures.ts';
import { authorStyle, clipped, inksOn, titleStyle, tone, type Panel } from './fronts.ts';
import { drawPicture } from './picture.ts';
import type { Press, Rect, Style } from './press.ts';
import type { Steps } from './steps.ts';

/** Narrower spines than this carry no lettering. */
export const BARE_SPINE = 0.55;
/** Least size of type on a spine. */
const LEAST = 24;

/** Raised bands divide a leather spine into compartments; positions are fractions of the height. */
export const BANDS = [0.17, 0.33, 0.5, 0.67, 0.83] as const;

/** Faces with fine hairlines are replaced on a spine by sturdier relatives. */
function spineStyle(design: CoverDesign, width: number): Style {
  if (design.face === 'Jacket Display' && width < 260) return { font: 'Jacket Subhead' };
  return titleStyle(design);
}

export function* spineSteps(panel: Panel): Steps {
  const { ctx, design, size, width, height, press } = panel;
  const { palette } = design;
  const pale =
    design.spine === 'framed' && design.front.layout === 'ruled' && levelOf(palette.accent) > 0.5;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, width, height);
  yield;
  if (size.thickness < BARE_SPINE) {
    yield* bare(panel);
    return;
  }
  switch (design.spine) {
    case 'plain':
    case 'booklet':
      plain(panel);
      return;
    case 'ruled':
      doubleRules(panel);
      return;
    case 'framed':
      framed(
        panel,
        pale ? press.with(legible(palette.accent, [palette.second, palette.ink])) : press,
      );
      return;
    case 'label':
      label(panel);
      return;
    case 'banded':
      yield* banded(panel);
      return;
    case 'compartments':
      compartments(panel);
      return;
    case 'picture':
      yield* wrapped(panel);
  }
}

/** Too thin for words: only what runs round from the front. */
function* bare(panel: Panel): Steps {
  const { design, press, width, height } = panel;
  if (design.spine === 'picture') yield* pictureBand(panel);
  else if (design.binding !== 'booklet') {
    for (const y of [0.05, 0.95]) press.rule(0, height * y, width, 6);
  }
}

/** Whether a title is of a few short words, which fit one above the other. */
function readsAcross({ words: { title } }: CoverDesign, width: number): boolean {
  const longest = Math.max(...title.split(/\s+/).map((word) => word.length));
  return width >= 230 && longest <= 11 && title.length <= 34;
}

interface Lettering {
  /** Along the spine, from head to foot. */
  from: number;
  to: number;
  title?: Style;
  /** Share of the width that the title may take. */
  share?: number;
  max?: number;
  /** Set against the head, rather than centred between the ends. */
  high?: boolean;
  name?: Press;
}

/**
 * Title and name on a spine: across it where the words are short enough to be read at a glance, and otherwise
 * running down.
 */
function letter(
  panel: Panel,
  press: Press,
  {
    from,
    to,
    title: style = spineStyle(panel.design, panel.width),
    share = 0.64,
    max = 170,
    high,
    name,
  }: Lettering,
): void {
  const { width, design } = panel;
  const { words } = design;
  const inner = width * (design.spine === 'framed' ? 0.68 : 0.86);
  const x = (width - inner) / 2;
  const who = name ?? press;
  const nameStyle = authorStyle(design);
  if (readsAcross(design, width) && to - from > 420) {
    const set = press.set(
      words.title,
      style,
      { x, y: from, width: inner, height: (to - from) * 0.6 },
      {
        max: Math.min(max, 96),
        min: 36,
        lines: 6,
        whole: true,
      },
    );
    if (set) {
      const rule = set.bottom + 46;
      if (!words.spineName) return;
      press.rule(width / 2 - inner * 0.16, rule, inner * 0.32, 4);
      who.set(
        words.spineName,
        nameStyle,
        { x, y: rule + 44, width: inner, height: Math.min(90, to - rule - 44) },
        {
          max: 52,
          min: LEAST,
          lines: 2,
        },
      );
      return;
    }
  }

  press.downward(width / 2, () => {
    const full = to - from;
    let end = to;
    const nameWidth = Math.min(width * 0.46, 88);
    if (words.spineName && full > 500) {
      const printed = namedAtFoot(
        who,
        words.author,
        words.spineName,
        nameStyle,
        { x: from, y: -nameWidth / 2, width: full * 0.36, height: nameWidth },
        to,
      );
      if (printed) end = printed - 60;
    }
    const lines = width > 210 ? 2 : 1;
    const across = width * (lines > 1 ? Math.max(share, 0.7) : share);
    press.set(
      words.title,
      style,
      { x: from, y: -across / 2, width: end - from, height: across },
      {
        max: Math.min(max, width * 0.62),
        min: LEAST,
        lines: Math.max(lines, across > 3 * LEAST ? 2 : 1),
        align: high || end < to ? 'left' : 'center',
        valign: 'middle',
      },
    );
  });
}

/** Sets a name against the foot, in full if there is room; returns where it begins. */
function namedAtFoot(
  press: Press,
  full: string | undefined,
  short: string,
  style: Style,
  box: Rect,
  foot: number,
): number | undefined {
  const { ctx } = press;
  const place = (text: string, whole: boolean) => {
    let start = foot;
    const at = { ...box, x: foot - box.width };
    const printed = press.set(text, style, at, {
      max: style.capitals ? box.height * 0.62 : box.height * 0.9,
      min: whole ? Math.min(40, box.height * 0.6) : LEAST,
      align: 'right',
      valign: 'middle',
      whole,
    });
    if (!printed) return undefined;
    ctx.save();
    ctx.font = `${printed.size}px "${style.font}", Georgia, serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(style.spacing ?? 0) * printed.size}px`;
    start =
      foot -
      Math.min(box.width, ctx.measureText(style.capitals ? text.toLocaleUpperCase() : text).width);
    ctx.restore();
    return start;
  };
  return (full ? place(full, true) : undefined) ?? place(short, false);
}

/** The device at the foot of a spine; returns the height at which it begins. */
function foot(panel: Panel, press: Press, y = panel.height * 0.955): number {
  const { width, design, pictures } = panel;
  const radius = Math.min(width * 0.32, 62);
  if (radius < 17) return y;
  stampEmblem(press, design.emblem, width / 2, y - radius, radius, pictures.icon);
  return y - 2 * radius - 34;
}

function plain(panel: Panel): void {
  const { press, height, design, width } = panel;
  const { palette } = design;
  const margin = height * 0.05;
  if (design.front.layout === 'lettered') {
    // The block of colour on the front runs round to the spine.
    const block = Math.floor(((design.habit * 5) % 1) * 3);
    if (block === 0) press.with(palette.second).fill({ x: 0, y: 0, width, height: height * 0.115 });
    if (block === 2) {
      const from = height * 0.62;
      press.with(palette.second).fill({ x: 0, y: from, width, height: height - from });
      const on = press.with(legible(palette.second, [palette.accent, palette.ink, palette.ground]));
      const end = foot(panel, on);
      press.downward(width / 2, () => {
        const across = width * 0.66;
        press.set(
          design.words.title,
          spineStyle(design, width),
          { x: margin, y: -across / 2, width: from - 40 - margin, height: across },
          {
            max: Math.min(190, width * 0.7),
            min: LEAST,
            lines: width > 100 ? 2 : 1,
            align: 'left',
            valign: 'middle',
          },
        );
        const line = width * 0.42;
        on.set(
          design.words.spineName,
          authorStyle(design),
          { x: from + 40, y: -line / 2, width: end - from - 40, height: line },
          {
            max: 74,
            min: LEAST,
            valign: 'middle',
          },
        );
      });
      return;
    }
    letter(panel, press, {
      from: block === 0 ? height * 0.115 + 50 : margin,
      to: foot(panel, press),
      max: 190,
      share: 0.72,
      high: true,
    });
    return;
  }
  const accent = press.with(legible(palette.accent, [palette.second, press.color], 3), false);
  const end =
    design.binding === 'booklet' ? height - margin : foot(panel, design.gilt ? press : accent);
  letter(panel, press, { from: margin, to: end, max: 180, share: 0.7, high: true });
}

function doubleRules(panel: Panel): void {
  const { press, height, width } = panel;
  for (const [y, way] of [
    [height * 0.042, 1],
    [height * 0.958, -1],
  ] as const) {
    press.rule(0, y - 4, width, 9);
    press.rule(0, y + way * 20 - 2, width, 4);
  }
  const end = foot(panel, press, height * 0.925);
  press.rule(0, end + 8, width, 4);
  letter(panel, press, { from: height * 0.085, to: end - 26, max: 120 });
}

function framed(panel: Panel, press: Press): void {
  const { height, width } = panel;
  const inset = width * 0.11;
  const box = { x: inset, y: height * 0.045, width: width - 2 * inset, height: height * 0.91 };
  const weight = Math.min(6, width * 0.04);
  press.frame(box, weight);
  const end = foot(panel, press, box.y + box.height - 34);
  press.rule(inset, end + 6, box.width, weight);
  letter(panel, press, { from: box.y + 50, to: end - 34, max: 110, share: 0.52 });
}

function label(panel: Panel): void {
  const { press, design, width, height } = panel;
  const { palette } = design;
  const box = {
    x: width * 0.05,
    y: height * 0.075,
    width: width * 0.9,
    height: height * (readsAcross(design, width) ? 0.36 : 0.62),
  };
  press.ctx.fillStyle = palette.ground;
  press.ctx.fillRect(box.x, box.y, box.width, box.height);
  const accent = press.with(legible(palette.ground, [palette.accent, palette.second, palette.ink]));
  for (const y of [box.y + 13, box.y + box.height - 19]) accent.rule(box.x, y, box.width, 6);
  for (const y of [box.y + 25, box.y + box.height - 28]) accent.rule(box.x, y, box.width, 2.5);
  letter(panel, press.with(palette.ink), {
    from: box.y + 52,
    to: box.y + box.height - 52,
    max: 104,
    share: 0.62,
  });
  const relief = design.gilt
    ? press
    : press.with(tone(palette.accent, levelOf(palette.accent) > 0.35 ? -0.12 : 0.12));
  for (const y of [0.952, 0.965]) relief.rule(0, height * y, width, 5);
  foot(panel, relief, height * 0.93);
}

function* banded(panel: Panel): Steps {
  const { ctx, press, design, width, height, random } = panel;
  const { palette } = design;
  const figure = design.front.layout === 'geometric' ? design.front.figure : 'discs';
  // A piece of the figure at the foot, at about the scale it has on the front.
  const top = height - Math.min(height * 0.26, Math.max(width * 1.5, 200));
  const ground = design.whim < 0.5 ? palette.ground : tone(palette.accent, 0.07);
  const across = Math.max(width, 300);
  yield* clipped(ctx, { x: 0, y: top, width, height: height - top }, function* (w, h) {
    ctx.translate((w - across) / 2, 0);
    yield* drawFigure(figure, ctx, across, h, inksOn(ground, design), random);
  });
  press.with(palette.second).rule(0, top - 12, width, 12);
  letter(panel, press, { from: height * 0.045, to: top - 60, max: 180, share: 0.7, high: true });
}

function compartments(panel: Panel): void {
  const { ctx, press, design, width, height } = panel;
  const { palette, seed } = design;
  for (const band of BANDS) {
    for (const side of [-1, 1]) press.rule(0, (band + side * 0.0155) * height - 2.5, width, 5);
  }
  for (const y of [height * 0.018, height * 0.982 - 8]) press.rule(0, y, width, 8);
  // The title is on a piece of thinner leather in another colour.
  const dyes = ['#5e1f1c', '#20352c', '#231d1a'];
  const piece = dyes.reduce((a, b) =>
    contrastOf(b, palette.accent) > contrastOf(a, palette.accent) + 0.1 ? b : a,
  );
  const wide = width > 200;
  const [from, to] = [(BANDS[0] + 0.018) * height, ((wide ? BANDS[1] : BANDS[3]) - 0.018) * height];
  ctx.fillStyle = piece;
  ctx.fillRect(0, from, width, to - from);
  const caps: Style = { font: 'Jacket Roman', capitals: true, spacing: 0.05 };
  const { title, spineName } = design.words;
  const x = width * 0.06;
  const fitted =
    wide &&
    press.set(
      title,
      caps,
      { x, y: from + 16, width: width - 2 * x, height: to - from - 32 },
      {
        max: 64,
        min: 30,
        lines: 5,
        valign: 'middle',
        whole: true,
      },
    );
  let flowers: number[];
  if (fitted) {
    press.set(
      spineName,
      caps,
      { x, y: (BANDS[1] + 0.03) * height, width: width - 2 * x, height: 0.11 * height },
      {
        max: 48,
        min: 24,
        lines: 2,
        valign: 'middle',
      },
    );
    flowers = [0, 3, 4, 5];
  } else {
    const share = width * 0.62;
    press.downward(width / 2, () => {
      const lower = wide ? (BANDS[1] - 0.018) * height : to;
      const start = from + 24;
      press.set(
        title,
        caps,
        { x: start, y: -share / 2, width: lower - 24 - start, height: share },
        {
          max: 80,
          min: 20,
          lines: wide ? 5 : 2,
          valign: 'middle',
        },
      );
      const name = wide ? BANDS[1] : BANDS[3];
      press.set(
        spineName,
        caps,
        { x: (name + 0.03) * height, y: -share / 2, width: 0.12 * height, height: share },
        {
          max: 52,
          min: 20,
          valign: 'middle',
        },
      );
    });
    flowers = wide ? [0, 3, 4, 5] : [0, 5];
  }
  const edges = [0.02, ...BANDS, 0.98];
  for (const i of flowers) {
    const middle = ((edges[i]! + edges[i + 1]!) / 2) * height;
    stampOrnament(press, seed % 5, width / 2, middle, Math.min(width * 0.32, height * 0.045));
  }
}

function* pictureBand({
  ctx,
  press,
  design,
  pictures,
  size,
  width,
  height,
}: Panel): Steps<{ top: number; bottom: number }> {
  const art = design.art!;
  const [top, bottom] = [art.area.y * height, (art.area.y + art.area.height) * height];
  const share = size.thickness / size.width;
  // What lies just left of the front, which is where the front's picture came round from.
  const crop = { ...art.crop, width: share * art.crop.width };
  const strip = { ...art, crop, strip: art.strip.slice(0, 2) };
  yield* drawPicture(
    ctx,
    strip,
    pictures.art,
    { x: 0, y: top, width, height: bottom - top },
    design,
    -1,
  );
  for (const y of [top - 20, bottom + 13]) press.rule(0, y, width, 7);
  return { top, bottom };
}

function* wrapped(panel: Panel): Steps {
  const { press, height } = panel;
  const { top, bottom } = yield* pictureBand(panel);
  const margin = height * 0.045;
  if (top > height * 0.3)
    letter(panel, press, { from: margin, to: top - 60, max: 150, share: 0.68 });
  else
    letter(panel, press, { from: bottom + 60, to: foot(panel, press) - 10, max: 150, share: 0.68 });
}
