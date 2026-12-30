/** A rectangle in the window, px. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Room that is left to the edges of the window and to what it stands beside, px. */
const GAP = 8;

/** What of the window an element can be seen in, with a keyboard over it or not. */
export function roomOf(host: HTMLElement): Box {
  const around = host.getBoundingClientRect();
  const view = window.visualViewport;
  const left = Math.max(around.left, view?.offsetLeft ?? 0) + GAP;
  const top = Math.max(around.top, view?.offsetTop ?? 0) + GAP;
  const right = Math.min(around.right, (view?.offsetLeft ?? 0) + (view?.width ?? innerWidth)) - GAP;
  const bottom =
    Math.min(around.bottom, (view?.offsetTop ?? 0) + (view?.height ?? innerHeight)) - GAP;
  return { left, top, width: right - left, height: bottom - top };
}

/** Where to put something of a size: below the anchor, or else above, right or left of it, and always in the room. */
export function beside(
  { width, height }: { width: number; height: number },
  anchor: Box,
  room: Box,
): { left: number; top: number } {
  const right = room.left + room.width;
  const bottom = room.top + room.height;
  const clampX = (x: number) => Math.max(room.left, Math.min(x, right - width));
  const clampY = (y: number) => Math.max(room.top, Math.min(y, bottom - height));
  const below = anchor.top + anchor.height + GAP;
  const above = anchor.top - GAP - height;
  if (below + height <= bottom) return { left: clampX(anchor.left), top: clampY(below) };
  if (above >= room.top) return { left: clampX(anchor.left), top: clampY(above) };
  const after = anchor.left + anchor.width + GAP;
  const fitsAfter = after + width <= right;
  return { left: clampX(fitsAfter ? after : anchor.left - GAP - width), top: clampY(anchor.top) };
}

/** What has the focus in the document, or the shadow, that a node is in. */
export const focusedBeside = (node: Node): Element | null =>
  (node.getRootNode() as Document | ShadowRoot).activeElement;

/**
 * Calls `close` for a press outside of an element, or when the focus goes elsewhere. A press with the main button or a
 * finger does nothing else.
 */
export function closeOutside(popup: HTMLElement, close: () => void, signal: AbortSignal): void {
  const capture = { capture: true, signal };
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.composedPath().includes(popup)) return;
      close();
      if (event.button === 0) swallow(event);
    },
    capture,
  );
  popup.addEventListener(
    'focusout',
    ({ relatedTarget: to }) => {
      if (to instanceof Node && !popup.contains(to)) close();
    },
    { signal },
  );
}

/** Keeps a press, and the click it becomes, from everyone else. */
function swallow(press: PointerEvent): void {
  press.stopImmediatePropagation();
  press.preventDefault();
  const over = new AbortController();
  const options = { capture: true, signal: over.signal };
  for (const rest of ['mousedown', 'pointerup', 'mouseup', 'click'] as const)
    window.addEventListener(
      rest,
      (event) => {
        event.stopImmediatePropagation();
        event.preventDefault();
        if (rest === 'click') over.abort();
      },
      options,
    );
  // Not every press becomes a click.
  for (const end of ['pointerup', 'pointercancel'] as const)
    window.addEventListener(end, () => setTimeout(() => over.abort(), 50), {
      once: true,
      capture: true,
    });
}
