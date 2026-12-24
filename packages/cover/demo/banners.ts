/** Invented banner pictures of the shapes and qualities that covers of notes come in. */

type Paint = (ctx: OffscreenCanvasRenderingContext2D, width: number, height: number) => void;

const gradient =
  (colors: string[], angle = 0): Paint =>
  (ctx, width, height) => {
    const fill = ctx.createLinearGradient(0, 0, width * Math.cos(angle), height * Math.sin(angle));
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  };

/** Ridges in the haze, and a low sun to one side. */
const mountains =
  (sky: string[], ridges: string[], sun: string, at: number): Paint =>
  (ctx, width, height) => {
    gradient(sky, Math.PI / 2)(ctx, width, height);
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(width * at, height * 0.42, height * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ridges.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, height);
      const base = height * (0.45 + (0.5 * i) / ridges.length);
      for (let x = 0; x < width + 3; x += 3) {
        const u = x / height;
        const y =
          Math.sin(u * 2.1 + i * 2.3) * 0.08 +
          Math.sin(u * 5.3 + i * 4.1) * 0.035 +
          Math.sin(u * 17 + i) * 0.012 +
          Math.sin(u * 41 + i * 9) * 0.005;
        ctx.lineTo(x, base + y * height);
      }
      ctx.lineTo(width, height);
      ctx.fill();
    });
  };

/** A town by night, with its windows lit. */
const town: Paint = (ctx, width, height) => {
  gradient(['#141a33', '#3c3260', '#c06a5a'], Math.PI / 2)(ctx, width, height);
  let x = 0;
  for (let i = 0; x < width; i++) {
    const w = height * (0.12 + 0.1 * ((i * 7) % 5) * 0.4);
    const h = height * (0.25 + 0.11 * ((i * 5) % 6));
    ctx.fillStyle = ['#10142a', '#191b36', '#0c1022'][i % 3]!;
    ctx.fillRect(x, height - h, w, h);
    ctx.fillStyle = '#f3c76b';
    for (let k = 0; k < 30; k++) {
      if ((k * 13 + i * 7) % 5 > 1) continue;
      ctx.fillRect(
        x + w * (0.15 + 0.2 * (k % 4)),
        height - h + height * 0.03 * (2 + Math.floor(k / 4) * 1.6),
        w * 0.1,
        height * 0.022,
      );
    }
    x += w;
  }
};

/** A few lemons on a cloth, all to the right. */
const fruit: Paint = (ctx, width, height) => {
  gradient(['#7f9aa0', '#a8bdbb'])(ctx, width, height);
  ctx.fillStyle = '#e9e4d8';
  ctx.fillRect(0, height * 0.66, width, height);
  for (const [x, y, r, color] of [
    [0.72, 0.6, 0.2, '#e4b62e'],
    [0.8, 0.68, 0.17, '#efc944'],
    [0.88, 0.58, 0.21, '#d9a51f'],
  ] as const) {
    ctx.fillStyle = '#00000022';
    ctx.beginPath();
    ctx.ellipse(
      width * x,
      height * (y + r * 0.95),
      height * r * 1.2,
      height * 0.05,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    const body = ctx.createRadialGradient(
      width * x - height * 0.06,
      height * (y - 0.08),
      2,
      width * x,
      height * y,
      height * r * 1.3,
    );
    body.addColorStop(0, '#fff2a8');
    body.addColorStop(0.35, color);
    body.addColorStop(1, '#8a6410');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(width * x, height * y, height * r * 1.15, height * r, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#3f6b3c';
  ctx.beginPath();
  ctx.ellipse(width * 0.76, height * 0.42, height * 0.13, height * 0.045, -0.5, 0, Math.PI * 2);
  ctx.fill();
};

/** Coloured paper cut into waves. */
const paperWaves: Paint = (ctx, width, height) => {
  const colors = ['#f2d9c0', '#eeb58f', '#dc7d5e', '#b5514b', '#6f3249', '#38243f'];
  colors.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.shadowColor = '#0006';
    ctx.shadowBlur = height * 0.05;
    ctx.beginPath();
    ctx.moveTo(-20, height * 1.2);
    for (let x = -20; x <= width + 20; x += 4) {
      ctx.lineTo(
        x,
        height * (-0.15 + i * 0.19 + 0.1 * Math.sin((x / height) * (1.1 + i * 0.13) + i * 1.9)),
      );
    }
    ctx.lineTo(width + 20, height * 1.2);
    ctx.fill();
  });
  ctx.shadowBlur = 0;
};

const PICTURES = {
  dusk: gradient(['#2b2d5b', '#a0527a', '#f0a36b'], 0.3),
  mint: gradient(['#d6f0e0', '#8cc9b8']),
  plain: gradient(['#e9dcc9', '#e9dcc9']),
  peach: gradient(['#ffd9b8', '#f79a83', '#e5677b'], 0.8),
  alps: mountains(
    ['#8fb0c9', '#e8d9c5', '#f4c9a0'],
    ['#8f9fb4', '#5f7893', '#3a5570', '#1e3246'],
    '#fff3d6',
    0.78,
  ),
  desert: mountains(
    ['#f2c27e', '#f7e2b8'],
    ['#dd9a63', '#b9623f', '#7e3a30', '#46232a'],
    '#fbf3dc',
    0.2,
  ),
  town,
  fruit,
  paperWaves,
} satisfies Record<string, Paint>;

export type Picture = keyof typeof PICTURES;

/** The picture as a `data:` address, at a given size. */
export async function banner(picture: Picture, width: number, height: number): Promise<string> {
  const canvas = new OffscreenCanvas(width, height);
  PICTURES[picture](canvas.getContext('2d')!, width, height);
  const bytes = new Uint8Array(
    await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })).arrayBuffer(),
  );
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/webp;base64,${btoa(binary)}`;
}
