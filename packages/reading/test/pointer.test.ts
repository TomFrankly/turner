import type { PagePlace } from '@turner/book';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageGestures } from '../src/page-gestures.ts';
import { TextPointer } from '../src/text-pointer.ts';

const at: PagePlace = { page: 2, x: 0.5, y: 0.5 };
const canvas = {
  setPointerCapture() {},
  clientWidth: 1000,
  getBoundingClientRect: () => ({ left: 0, width: 1000 }),
  dispatchEvent: vi.fn(),
};

/** As a browser would send it, with the canvas under the pointer. */
function send(type: string, x: number, y: number, pointerType = 'mouse'): void {
  const event = new Event(type);
  const about = { clientX: x, clientY: y, pointerType, pointerId: 1, isPrimary: true, button: 0 };
  for (const [key, value] of Object.entries({ ...about, buttons: 1, target: canvas }))
    Object.defineProperty(event, key, { value });
  window.dispatchEvent(event);
}

beforeEach(() => {
  canvas.dispatchEvent.mockClear();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('PointerEvent', class extends Event {});
});
afterEach(() => vi.unstubAllGlobals());

describe('a pointer on pages that can be written on', () => {
  const handlers = (under: 'text' | 'link') => ({
    textAt: () => (under === 'text' ? at : null),
    linkAt: () => (under === 'link' ? at : null),
    placeNear: () => ({ place: at, beyond: 0 as const }),
    press: vi.fn(),
    drag: vi.fn(),
    dragOn: vi.fn(),
    release: vi.fn(),
    isStill: () => true,
    take: vi.fn(),
    onKey() {},
  });
  const pointerOn = (under: 'text' | 'link') => {
    const told = handlers(under);
    new TextPointer(canvas as unknown as HTMLElement, told);
    return told;
  };

  it('places the caret at the press, not at the release', () => {
    const told = pointerOn('text');
    send('pointerdown', 10, 10);
    expect(told.press).toHaveBeenCalledOnce();
  });

  it('leaves a click on a link to the link, and selects its words when it is dragged', () => {
    const told = pointerOn('link');
    send('pointerdown', 10, 10);
    send('pointermove', 12, 10);
    send('pointerup', 12, 10);
    expect(told.take).not.toHaveBeenCalled();
    send('pointermove', 60, 10);
    expect(told.press).not.toHaveBeenCalled();

    send('pointerdown', 10, 10);
    send('pointermove', 20, 10);
    expect(told.press).toHaveBeenCalledOnce();
    expect(told.drag).toHaveBeenCalledOnce();
    send('pointerup', 20, 10);
    expect(told.release).toHaveBeenCalledOnce();
  });

  it('leaves the first movement of a finger to the page', () => {
    const told = pointerOn('text');
    send('pointerdown', 10, 10, 'touch');
    send('pointermove', 60, 10, 'touch');
    send('pointerup', 60, 10, 'touch');
    expect(told.press).not.toHaveBeenCalled();
  });
});

describe('a finger near the spine, with both pages in view', () => {
  const near = () => {
    const told = { advance: vi.fn(), tap: vi.fn(() => true) };
    new PageGestures(canvas as unknown as HTMLElement, {
      claims: (_x, _y, touch) => touch,
      takesAll: () => false,
      turnsLeaf: () => false,
      ...told,
    });
    return told;
  };

  it('turns the page by a swipe to the side', () => {
    const { advance } = near();
    send('pointerdown', 480, 300, 'touch');
    send('pointermove', 460, 304, 'touch');
    expect(advance).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('leaves other movements to whoever else wants them', () => {
    const { advance } = near();
    send('pointerdown', 480, 300, 'touch');
    send('pointermove', 482, 320, 'touch');
    expect(advance).not.toHaveBeenCalled();
    expect(canvas.dispatchEvent).toHaveBeenCalledOnce();
  });

  it('writes with a tap', () => {
    const { advance, tap } = near();
    send('pointerdown', 480, 300, 'touch');
    send('pointerup', 480, 300, 'touch');
    expect(tap).toHaveBeenCalledOnce();
    expect(advance).not.toHaveBeenCalled();
  });
});
