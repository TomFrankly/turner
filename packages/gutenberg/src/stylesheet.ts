import { attribute, classesOf, type Element } from './dom.ts';

/** The few presentational facts that carry meaning in transcribed books. */
export interface StyleHints {
  italic?: boolean;
  bold?: boolean;
  smallcaps?: boolean;
  align?: 'left' | 'center' | 'right';
  hidden?: boolean;
  /** Taken out of the flow into the margin, as page numbers are. */
  marginal?: boolean;
}

function readDeclarations(css: string): StyleHints {
  const hints: StyleHints = {};
  for (const declaration of css.split(';')) {
    const [property = '', value = ''] = declaration
      .split(':')
      .map((part) => part.trim().toLowerCase());
    if (property === 'font-style') hints.italic = /italic|oblique/.test(value);
    if (property === 'font-weight') hints.bold = /bold|[6-9]00/.test(value);
    if (property === 'font-variant') hints.smallcaps = value.includes('small-caps');
    if (property === 'display' && value === 'none') hints.hidden = true;
    if (property === 'visibility' && value === 'hidden') hints.hidden = true;
    if (property === 'position' && value === 'absolute') hints.marginal = true;
    if (
      property === 'text-align' &&
      (value === 'left' || value === 'center' || value === 'right')
    ) {
      hints.align = value;
    }
  }
  return hints;
}

/**
 * Reads rules whose selector is a single class or element. Transcribers name classes as they please,
 * so what `.c12` or `.sig` means can only be learned from the book's own stylesheet.
 */
export class Stylesheet {
  private readonly rules = new Map<string, StyleHints>();

  constructor(css: string) {
    const source = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@media[^{]*\{([^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    for (const [, selectors = '', body = ''] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const hints = readDeclarations(body);
      if (Object.keys(hints).length === 0) continue;
      for (const selector of selectors.split(',')) {
        const key = selector.trim();
        if (/^[a-z0-9]*(\.[\w-]+)?$/i.test(key)) {
          this.rules.set(key, { ...this.rules.get(key), ...hints });
        }
      }
    }
  }

  hintsFor(element: Element): StyleHints {
    const tag = element.tagName;
    // Element-wide rules only matter for alignment; `p { font-style: … }` would be the body face.
    // Elsewhere they say what a tag for emphasis looks like in this book.
    const { align, ...style } = this.rules.get(tag) ?? {};
    const hints: StyleHints = {
      ...(align && align !== 'left' && { align }),
      ...(/^(b|strong|i|em|cite)$/.test(tag) && style),
    };
    for (const name of classesOf(element)) {
      Object.assign(hints, this.rules.get(`.${name}`), this.rules.get(`${tag}.${name}`));
    }
    const legacy = attribute(element, 'align').toLowerCase();
    if (legacy === 'center' || legacy === 'right') hints.align = legacy;
    return Object.assign(hints, readDeclarations(attribute(element, 'style')));
  }
}
