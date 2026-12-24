/**
 * TeX mathematics in plain characters: `\frac{a}{b}` is "a/b", `x^2` is "x²". Meant to be read, not to be exact;
 * whatever is not understood stays as it was written.
 */

const pairs = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .trim()
      .split(/\s+/)
      .map((pair) => pair.split(':') as [string, string]),
  );

const SYMBOLS = pairs(`
  alpha:α beta:β gamma:γ delta:δ epsilon:ε varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ
  mu:μ nu:ν xi:ξ pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:φ varphi:φ chi:χ psi:ψ omega:ω
  Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω
  times:× cdot:· div:÷ pm:± mp:∓ ast:∗ star:⋆ circ:∘ bullet:• oplus:⊕ otimes:⊗ cap:∩ cup:∪ wedge:∧ vee:∨ land:∧
  lor:∨ neg:¬ lnot:¬ setminus:∖
  leq:≤ le:≤ geq:≥ ge:≥ neq:≠ ne:≠ approx:≈ equiv:≡ sim:∼ simeq:≃ cong:≅ propto:∝ ll:≪ gg:≫ in:∈ notin:∉ ni:∋
  subset:⊂ subseteq:⊆ supset:⊃ supseteq:⊇ perp:⊥ parallel:∥ mid:|
  to:→ rightarrow:→ leftarrow:← leftrightarrow:↔ Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ implies:⇒ iff:⇔
  mapsto:↦ uparrow:↑ downarrow:↓ longrightarrow:⟶
  sum:∑ prod:∏ int:∫ iint:∬ oint:∮ partial:∂ nabla:∇ infty:∞ forall:∀ exists:∃ emptyset:∅ varnothing:∅ angle:∠
  triangle:△ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ aleph:ℵ prime:′ degree:° dagger:† top:⊤ bot:⊥
  ldots:… dots:… cdots:⋯ vdots:⋮ ddots:⋱ langle:⟨ rangle:⟩ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lbrace:{ rbrace:}
  vert:| Vert:‖ backslash:\\
`);

/** Set with a space on either side. */
const RELATIONS = new Set([...'×÷±∓≤≥≠≈≡∼≃≅∝≪≫∈∉∋⊂⊆⊃⊇⊥→←↔⇒⇐⇔↦⟶∩∪∧∨⊕⊗']);

const FUNCTIONS = new Set(
  'sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp lim max min sup inf det dim ker gcd deg arg Pr mod bmod'.split(
    ' ',
  ),
);

const ACCENTS: Record<string, string> = {
  hat: '\u0302',
  widehat: '\u0302',
  bar: '\u0304',
  overline: '\u0304',
  tilde: '\u0303',
  vec: '\u20d7',
  dot: '\u0307',
  ddot: '\u0308',
};

const BLACKBOARD: Record<string, string> = pairs('R:ℝ N:ℕ Z:ℤ Q:ℚ C:ℂ P:ℙ H:ℍ E:𝔼');

const between = (from: string, to: string): Record<string, string> => {
  const targets = [...to];
  return Object.fromEntries([...from].map((c, i) => [c, targets[i]!]));
};
const RAISED = between('0123456789+-=()ni′', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ′');
const LOWERED = between('0123456789+-=()aeioruvxjkmnpt', '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑᵢₒᵣᵤᵥₓⱼₖₘₙₚₜ');

/** Takes no argument and shows nothing. */
const SILENT = new Set(
  'left right big Big bigg Bigg bigl bigr Bigl Bigr displaystyle textstyle scriptstyle limits nolimits nonumber'.split(
    ' ',
  ),
);
/** Shows its argument as it is. */
const PLAIN = new Set(
  'text textrm textit textbf mathrm mathbf mathit mathsf mathcal mathfrak mathscr boldsymbol operatorname underbrace overbrace boxed underline'.split(
    ' ',
  ),
);

class Reader {
  #at = 0;
  readonly #tex: string;

  constructor(tex: string) {
    this.#tex = tex;
  }

  /** Reads up to the end, or to the brace that closes the current group. */
  sequence(closer?: string): string {
    let out = '';
    while (this.#at < this.#tex.length) {
      const c = this.#tex[this.#at]!;
      if (c === closer) {
        this.#at++;
        break;
      }
      if (c === '^' || c === '_') {
        this.#at++;
        out = out.trimEnd() + this.#script(this.#argument(), c);
      } else out += this.#atom();
    }
    return out;
  }

  #script(text: string, mark: '^' | '_'): string {
    const table = mark === '^' ? RAISED : LOWERED;
    const plain = text.trim();
    if (plain === '∘' && mark === '^') return '°';
    const units = [...plain];
    if (units.length === 0) return mark;
    if (units.every((c) => table[c])) return units.map((c) => table[c]).join('');
    return mark + (units.length > 1 ? `(${plain})` : plain);
  }

  #argument(): string {
    while (this.#tex[this.#at] === ' ') this.#at++;
    return this.#at < this.#tex.length ? this.#atom() : '';
  }

  #atom(): string {
    const c = this.#tex[this.#at++]!;
    if (c === '{') return this.sequence('}');
    if (c === '&') return ' ';
    if (c === '~') return ' ';
    if (c === "'") return '′';
    if (c !== '\\') return c;
    const name = /^[A-Za-z]+\*?/.exec(this.#tex.slice(this.#at))?.[0];
    if (!name) {
      const sign = this.#tex[this.#at++] ?? '\\';
      if (sign === '\\') return '; ';
      if (sign === '!') return '';
      return /[,;:> ]/.test(sign) ? ' ' : sign;
    }
    this.#at += name.length;
    return this.#command(name);
  }

  #command(name: string): string {
    if (name in SYMBOLS) {
      const symbol = SYMBOLS[name]!;
      return RELATIONS.has(symbol) ? ` ${symbol} ` : symbol;
    }
    if (FUNCTIONS.has(name)) return ` ${name} `;
    if (name in ACCENTS) {
      const base = this.#argument();
      return [...base].length === 1 ? base + ACCENTS[name] : base;
    }
    if (SILENT.has(name)) {
      if (this.#tex[this.#at] === '.' && /^(left|right)$/.test(name)) this.#at++;
      return '';
    }
    if (PLAIN.has(name)) return this.#argument();
    switch (name) {
      case 'frac':
      case 'dfrac':
      case 'tfrac':
        return `${group(this.#argument())}/${group(this.#argument())}`;
      case 'binom':
        return `C(${this.#argument()}, ${this.#argument()})`;
      case 'sqrt': {
        const degree = this.#tex[this.#at] === '[' ? (this.#at++, this.sequence(']')) : '';
        const sign = degree === '3' ? '∛' : degree && degree !== '2' ? `${degree}√` : '√';
        const root = this.#argument().trim();
        return sign + (/^(?:\p{L}\p{M}?|[\d.]+)$/u.test(root) ? root : `(${root})`);
      }
      case 'mathbb': {
        const letter = this.#argument();
        return BLACKBOARD[letter] ?? letter;
      }
      case 'begin':
      case 'end':
        this.#argument();
        return ' ';
      case 'quad':
      case 'qquad':
        return ' ';
      default:
        return `\\${name} `;
    }
  }
}

/** In brackets, unless it is a single number or letter with its marks, a differential, or a root. */
function group(text: string): string {
  const plain = text.trim();
  return /^(?:[\d.]+|[d∂]?\p{L}[\p{M}′⁰-ₜ²³¹]*|∞)$/u.test(plain) ? plain : `(${plain})`;
}

export function texToText(tex: string): string {
  return new Reader(tex)
    .sequence()
    .replace(/\s+/g, ' ')
    .replace(/([([]) | ([)\],;])/g, '$1$2')
    .trim();
}
