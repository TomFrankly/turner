import type { CoverImage } from '@turner/cover';
import type { DrawerPlan } from '@turner/library';
import { Sheet } from '@turner/shelf/parts';
import type { InstancedMesh, MeshStandardMaterial, WebGLRenderer } from 'three';
import { type CardLayout, paintCard, papers } from './cards.ts';
import { CARD } from './joinery.ts';
import type { LabelDraft } from './types.ts';

/** Pixels a centimetre: the reader is close to it. */
const RESOLUTION = 44;
/** Half a period of the caret, s. */
const BLINK = 0.53;

/** The card that is being written on. It lies over that of the drawer, which is lettered for a look from further off. */
export class WrittenCard {
  readonly mesh: InstancedMesh;
  private readonly sheet: Sheet;
  private readonly material: MeshStandardMaterial;
  private layout: CardLayout | null = null;
  private draft: LabelDraft | null = null;
  private age = 0;
  private stale = true;

  /** @param paper what cards are made of */
  constructor(paper: MeshStandardMaterial) {
    this.sheet = new Sheet(
      Math.round(CARD.width * RESOLUTION),
      Math.round(CARD.height * RESOLUTION),
      1,
    );
    this.material = paper.clone();
    this.material.onBeforeCompile = paper.onBeforeCompile;
    this.material.customProgramCacheKey = paper.customProgramCacheKey;
    this.material.map = this.sheet.texture;
    this.mesh = papers(CARD, this.sheet, this.material, 1);
    this.mesh.frustumCulled = false;
  }

  get materials(): MeshStandardMaterial[] {
    return [this.material];
  }

  write(draft: LabelDraft): void {
    this.draft = draft;
    // It does not blink while somebody types.
    this.age = 0;
    this.stale = true;
  }

  /** @param hasPlace where there is no icon, there is a place for one @returns true if it looks different */
  update(
    dt: number,
    renderer: WebGLRenderer,
    drawer: Pick<DrawerPlan, 'icon' | 'color' | 'count'> | undefined,
    picture?: CoverImage,
    hasPlace = false,
  ): boolean {
    const { draft } = this;
    if (!draft) return false;
    const before = Math.floor(this.age / BLINK);
    this.age += dt;
    const after = Math.floor(this.age / BLINK);
    if (before === after && !this.stale) return false;
    this.stale = false;
    const color = draft.color ?? drawer?.color;
    const icon = draft.icon ?? drawer?.icon;
    const card = {
      title: draft.text,
      ...(drawer && { count: drawer.count }),
      ...(icon && { icon }),
      ...(color && { color }),
    };
    this.sheet.paint(renderer, 0, (ctx, area) => {
      this.layout = paintCard(ctx, area, card, picture, {
        selection: draft.selection,
        caret: after % 2 === 0,
        hasPlace,
      });
    });
    this.sheet.flush(renderer);
    return true;
  }

  /** The place between letters that is nearest to a point, in cm from the middle of the card. */
  offsetAt(x: number, y: number): number {
    if (!this.layout) return 0;
    return this.layout.offsetAt(
      (x / CARD.width + 0.5) * this.sheet.cellWidth,
      (0.5 - y / CARD.height) * this.sheet.cellHeight,
    );
  }

  dispose(): void {
    this.sheet.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
