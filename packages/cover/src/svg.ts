/** Longer files are left alone, as are those with more elements: drawing one is a single, uninterruptible step. */
const MOST_BYTES = 512 * 1024;
const MOST_ELEMENTS = 4000;
/** Longest side when drawn, pixels. */
const LARGEST = 1600;
const NAMESPACE = 'http://www.w3.org/2000/svg';

/** Whether a file is a drawing that `createImageBitmap` cannot read. Servers do not always say so. */
export async function isSvg(blob: Blob): Promise<boolean> {
  if (blob.type.startsWith('image/svg')) return true;
  if (/^(image|audio|video)\//.test(blob.type)) return false;
  return /^\uFEFF?\s*(<\?xml|<!--|<!DOCTYPE svg|<svg[\s>])/i.test(await blob.slice(0, 200).text());
}

/**
 * Draws an SVG file. It goes through an image element, where a browser runs no scripts and loads nothing that the
 * file refers to; it must not be put into the document itself. The element is given a `data:` address because
 * sandboxed pages may forbid `blob:` images. Rejects what is no drawing, too large, or not to be had in a worker.
 */
export async function drawSvg(
  blob: Blob,
  maxSize: number,
  signal?: AbortSignal,
): Promise<ImageBitmap> {
  if (blob.size > MOST_BYTES) throw new RangeError('SVG file is too large');
  const root = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml').documentElement;
  if (root.namespaceURI !== NAMESPACE || root.localName !== 'svg') throw new Error('Not an SVG');
  if (root.getElementsByTagName('*').length > MOST_ELEMENTS)
    throw new RangeError('SVG file is too intricate');

  // Without a size of its own a drawing has none in some browsers, and any will do, since it is made of lines.
  const { width, height } = proportions(root);
  const scale = Math.min(maxSize, LARGEST) / Math.max(width, height);
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${width} ${height}`);
  root.setAttribute('width', String(canvas.width));
  root.setAttribute('height', String(canvas.height));

  const image = new Image();
  const source = new XMLSerializer().serializeToString(root);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  await image.decode();
  await idle();
  signal?.throwIfAborted();
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.transferToImageBitmap();
}

/** Width and height in units of the drawing. */
function proportions(root: Element): { width: number; height: number } {
  const [, , w = 0, h = 0] = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (w > 0 && h > 0) return { width: w, height: h };
  // Units do not matter as long as both are alike, as they are in practice.
  const length = (name: string) => parseFloat(root.getAttribute(name) ?? '');
  const [width, height] = [length('width'), length('height')];
  return width > 0 && height > 0 ? { width, height } : { width: 300, height: 150 };
}

/** A moment when nothing else is to be done, or half a second later. */
const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(() => resolve(), { timeout: 500 });
    else setTimeout(resolve);
  });
