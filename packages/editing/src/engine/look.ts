/** In the colours of the reader around it, if that has set them. Laid on by script, which a policy against inline styles lets pass. */
const LOOK = `
.turner-writing-menu {
  position: fixed;
  z-index: 40;
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  color: var(--paper, #f1e4cc);
  background: color-mix(in srgb, var(--night, #0e0906) 94%, transparent);
  border: 1px solid color-mix(in srgb, var(--gilt, #cfa85a) 35%, transparent);
  border-radius: 0.6rem;
  box-shadow: 0 0.5rem 1.6rem rgb(0 0 0 / 45%);
  font-family: 'Turner Serif', 'EB Garamond', Georgia, serif;
  font-size: 1rem;
  line-height: 1.3;
  -webkit-user-select: none;
  user-select: none;
}
.turner-writing-menu[hidden] { display: none; }
.turner-writing-menu.list { min-width: 13rem; padding: 0.3rem; }
.turner-writing-menu .row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 2rem;
  padding: 0.32rem 0.7rem;
  border-radius: 0.4rem;
  cursor: pointer;
}
.turner-writing-menu .row[aria-selected='true'] {
  color: var(--night, #0e0906);
  background: var(--gilt, #cfa85a);
}
.turner-writing-menu kbd { font: inherit; opacity: 0.65; }
.turner-writing-menu .row.apart { position: relative; margin-top: 0.6rem; }
.turner-writing-menu .row.apart::before {
  content: '';
  position: absolute;
  inset: -0.3rem 0.7rem auto;
  border-top: 1px solid color-mix(in srgb, var(--gilt, #cfa85a) 35%, transparent);
}
.turner-writing-menu .name {
  max-width: 17rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.turner-writing-menu .name img { width: 1.1em; height: 1.1em; object-fit: cover; vertical-align: -0.2em; }
.turner-writing-menu input[type='date'] { width: 11rem; color-scheme: dark; }
.turner-writing-menu.bar { display: flex; align-items: center; padding: 0.15rem 0.3rem; }
.turner-writing-menu.bar[hidden] { display: none; }
.turner-writing-menu form { display: flex; align-items: center; }
.turner-writing-menu button {
  min-width: 2rem;
  padding: 0.35rem 0.5rem;
  color: inherit;
  background: none;
  border: 0;
  border-radius: 0.4rem;
  font: inherit;
  cursor: pointer;
}
.turner-writing-menu button[aria-pressed='true'] {
  color: var(--night, #0e0906);
  background: var(--gilt, #cfa85a);
}
.turner-writing-menu :is(button, a, input):focus-visible {
  outline: 1px solid var(--gilt, #cfa85a);
  outline-offset: -1px;
}
.turner-writing-menu [data-style='bold'] { font-weight: 700; }
.turner-writing-menu [data-style='italic'] { font-style: italic; }
.turner-writing-menu [data-style='underline'] { text-decoration: underline; }
.turner-writing-menu [data-style='strikethrough'] { text-decoration: line-through; }
.turner-writing-menu [data-style='code'] { font-family: ui-monospace, monospace; font-size: 0.85em; }
.turner-writing-menu input {
  width: 15rem;
  min-width: 0;
  padding: 0.35rem 0.6rem;
  color: inherit;
  background: none;
  border: 0;
  font: inherit;
  font-size: max(1rem, 16px);
}
.turner-writing-menu input::placeholder { color: inherit; opacity: 0.55; }
.turner-writing-menu input[aria-invalid='true'] { text-decoration: underline wavy #d9694f; }
.turner-writing-menu a.address {
  max-width: 14rem;
  padding: 0.35rem 0.6rem;
  overflow: hidden;
  color: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.turner-writing-knob {
  position: fixed;
  left: -22px;
  top: 0;
  z-index: 39;
  width: 44px;
  height: 44px;
  touch-action: none;
}
.turner-writing-knob[hidden] { display: none; }
.turner-writing-knob::before {
  content: '';
  position: absolute;
  left: 13px;
  width: 18px;
  height: 18px;
  background: #2f6f9f;
  border-radius: 50% 0 50% 50%;
}
.turner-writing-knob.from::before { left: 4px; }
.turner-writing-knob.to::before { left: 22px; border-radius: 0 50% 50% 50%; }
@media (pointer: coarse) {
  .turner-writing-menu .row { padding-block: 0.6rem; }
  .turner-writing-menu button { min-width: 2.6rem; min-height: 2.6rem; }
}
`;

let look: CSSStyleSheet | undefined;

export function dress(menu: HTMLElement): void {
  const root = menu.getRootNode();
  if (!(root instanceof Document || root instanceof ShadowRoot)) return;
  if (!look) {
    look = new CSSStyleSheet();
    look.replaceSync(LOOK);
  }
  if (!root.adoptedStyleSheets.includes(look))
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, look];
}
