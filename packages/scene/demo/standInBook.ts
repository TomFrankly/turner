import {
  BoxGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
} from 'three';

const PAGE = { width: 14, height: 21 };

const TEXT =
  'The afternoon had gone by without a sound but the turning of pages. Beyond the tall window the ' +
  'limes stirred and were still, and the light they let through crept from the inkstand to the edge ' +
  'of the open book, where it seemed to settle, as if it too had found its place and meant to read on. ';

/** A closed cloth-bound box and an open spread of two gently curved sheets, for trying out the room. */
export function createStandInBook(): { group: Group; setOpen(open: boolean): void } {
  const cloth = new MeshStandardMaterial({ color: '#33473f', roughness: 0.85 });
  const edges = new MeshStandardMaterial({ color: '#e6dcc3', roughness: 0.9 });

  const closed = new Group();
  const board = new BoxGeometry(PAGE.width + 0.3, 0.25, PAGE.height + 0.6);
  for (const y of [0.125, 2.875]) {
    const cover = new Mesh(board, cloth);
    cover.position.set(PAGE.width / 2 + 0.15, y, 0);
    closed.add(cover);
  }
  const front = new Mesh(new PlaneGeometry(PAGE.width, PAGE.height + 0.3), coverMaterial());
  front.rotation.x = -Math.PI / 2;
  front.position.set(PAGE.width / 2 + 0.2, 3.005, 0);
  const spine = new Mesh(new BoxGeometry(0.25, 3, PAGE.height + 0.6), cloth);
  spine.position.set(-0.1, 1.5, 0);
  const block = new Mesh(new BoxGeometry(PAGE.width, 2.5, PAGE.height), edges);
  block.position.set(PAGE.width / 2, 1.5, 0);
  closed.add(front, spine, block);

  const open = new Group();
  for (const side of [-1, 1]) {
    const cover = new Mesh(board, cloth);
    cover.position.set(side * (PAGE.width / 2 + 0.4), 0.125, 0);
    const sheet = new PlaneGeometry(PAGE.width, PAGE.height, 48, 1);
    sheet.rotateX(-Math.PI / 2);
    const position = sheet.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const u = position.getX(i) / PAGE.width + 0.5;
      const fromSpine = side > 0 ? u : 1 - u;
      const height = 0.35 + 1.75 * (1 - Math.exp(-fromSpine * 9)) - 0.35 * fromSpine ** 2;
      position.setXYZ(i, side * fromSpine * PAGE.width * 0.985, height, position.getZ(i));
    }
    sheet.computeVertexNormals();
    const paper = new MeshStandardMaterial({ map: pageTexture(side), roughness: 0.93, side: 2 });
    const pages = new Mesh(new BoxGeometry(PAGE.width - 4, 1.3, PAGE.height), edges);
    pages.position.set(side * (PAGE.width / 2 + 1.7), 0.9, 0);
    open.add(cover, new Mesh(sheet, paper), pages);
  }

  const group = new Group();
  group.add(closed, open);
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.castShadow = object.receiveShadow = true;
  });
  const setOpen = (isOpen: boolean): void => {
    open.visible = isOpen;
    closed.visible = !isOpen;
  };
  setOpen(false);
  return { group, setOpen };
}

function createCanvas(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d')!;
}

function toTexture(context: CanvasRenderingContext2D): CanvasTexture {
  const texture = new CanvasTexture(context.canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function pageTexture(side: number): CanvasTexture {
  const context = createCanvas(1400, 2100);
  context.fillStyle = '#f4ecd8';
  context.fillRect(0, 0, 1400, 2100);
  context.fillStyle = '#1c1815';
  context.textAlign = 'center';
  context.font = '38px Georgia, "DejaVu Serif", serif';
  context.fillText(side < 0 ? 'O C T A V O' : 'T H E   S T U D Y', 700, 150);
  context.textAlign = 'left';
  context.font = '46px Georgia, "DejaVu Serif", serif';
  const words = TEXT.repeat(8).split(' ');
  let line = '';
  let y = 260;
  for (const word of words) {
    if (context.measureText(line + word).width > 1080) {
      context.fillText(line, 160, y);
      line = '';
      y += 62;
      if (y > 1900) break;
    }
    line += `${word} `;
  }
  context.textAlign = 'center';
  context.fillText(side < 0 ? '12' : '13', 700, 2010);
  return toTexture(context);
}

function coverMaterial(): MeshStandardMaterial {
  const context = createCanvas(700, 1065);
  context.fillStyle = '#33473f';
  context.fillRect(0, 0, 700, 1065);
  context.strokeStyle = context.fillStyle = '#c9a961';
  context.lineWidth = 5;
  context.strokeRect(45, 45, 610, 975);
  context.textAlign = 'center';
  context.font = '92px Georgia, "DejaVu Serif", serif';
  context.fillText('The Study', 350, 380);
  context.font = '40px Georgia, "DejaVu Serif", serif';
  context.fillText('A STAND-IN', 350, 900);
  return new MeshStandardMaterial({ map: toTexture(context), roughness: 0.7 });
}
