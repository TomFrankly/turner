import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import {
  type Color,
  Group,
  type InstancedMesh,
  type MeshStandardMaterial,
  Quaternion,
  type Ray,
  type Vector3,
  type WebGLRenderer,
} from 'three';
import {
  Binder,
  type BinderParts,
  CARRY,
  type Flap,
  type Hold,
  holdAt,
  isThick,
  PAGE,
  pileFrame,
} from './binder.ts';
import type { Entry } from './contents-list.ts';
import { ContentsPage } from './contents-page.ts';
import { PLACES } from './leaning.ts';
import { LARGEST } from './notes.ts';
import { Pile } from './pile.ts';
import { copyPose, during, pose, type Spot, spotPose } from './spots.ts';

export interface LaidFolderOptions extends BinderParts {
  paper: MeshStandardMaterial;
  color: Color;
  /** See `Binder`. */
  tab: InstancedMesh;
  traits: readonly [number, number, number];
  heading: { title: string; label: string };
  /** One for each notebook, in the order of the list. */
  entries: readonly Entry[];
  sizes: readonly BookSize[];
  /** Numbers of the notebooks on top of the pile, if they have been shuffled before. */
  first: readonly number[];
  list: 'beside' | 'below';
  /** Of the list, in pixels a cm. */
  resolution: number;
}

/** Share of the way on which notebooks go over from their places in the drawer to the pile. */
const GATHER = [0.02, 0.4] as const;

const home = pose();
const spare = pose();
const back = new Quaternion();
const spot: Spot = { x: 0, y: 0, z: 0, roll: 0, lean: 0 };

/** A folder that is taken to the table and opened there: a list on one side and a pile of notebooks on the other. */
export class LaidFolder extends Group {
  readonly pile: Pile;
  /** The plane of the pile. */
  readonly frame = pose();
  /** Which way it makes room for another on its way, -1 to 1. */
  side = 0;
  page: ContentsPage;
  private readonly binder: Binder;
  private hold: Hold | undefined;
  private later: Hold | undefined;
  private between: { flaps: readonly [Flap, Flap]; table: Vector3 } | undefined;
  private list: 'beside' | 'below';
  private at = 0;

  constructor(private readonly options: LaidFolderOptions) {
    super();
    const { list, color, tab, traits, sizes, first } = options;
    this.list = list;
    this.pile = new Pile(
      sizes.map(({ thickness }) => thickness),
      first,
    );
    this.binder = new Binder(options, color, tab, traits);
    this.page = this.write();
    this.add(this.binder);
  }

  /** 0 in the drawer, 1 open on the table. */
  get share(): number {
    return this.at;
  }

  set share(to: number) {
    this.at = Math.min(1, Math.max(0, to));
  }

  get isOpen(): boolean {
    return this.at === 1;
  }

  /** Lays the list beside the pile or below it. */
  arrange(list: 'beside' | 'below'): void {
    if (list === this.list) return;
    this.list = list;
    const { material } = this.page;
    this.page.dispose();
    this.page = this.write();
    this.page.material.envMap = material.envMap;
    this.page.material.envMapIntensity = material.envMapIntensity;
  }

  /** @param limit share of the way that it may go for now @returns whether it moves */
  go(open: boolean, dt: number, limit = 1): boolean {
    const goal = open ? 1 : 0;
    if (this.at === goal) return false;
    const to = this.at + ((open ? 1 : -1) * dt) / CARRY;
    this.share = open ? Math.max(this.at, Math.min(to, limit)) : to;
    return true;
  }

  /** @param flaps where back and front would be in the drawer now @param table where the open folder's middle is */
  place(flaps: readonly [Flap, Flap], table: Vector3): void {
    this.between = { flaps, table };
    this.hold = holdAt(this.at, flaps, table, this.list, this.pile.height, this.side, this.hold);
    this.binder.hold(this.hold, this.list);
    pileFrame(this.hold, this.list, this.frame);
  }

  /** Where the pile will be some seconds from now. */
  ahead(seconds: number, opening: boolean, out: Vector3): Vector3 {
    if (!this.between) return out.copy(this.frame.position);
    const t = Math.min(1, Math.max(0, this.at + ((opening ? 1 : -1) * seconds) / CARRY));
    const { flaps, table } = this.between;
    this.later = holdAt(t, flaps, table, this.list, this.pile.height, this.side, this.later);
    return out.copy(pileFrame(this.later, this.list, spare).position);
  }

  /** Whether a notebook can be seen. */
  shows(k: number): boolean {
    if (!this.pile.shows(k)) return false;
    return isThick(this.at) || this.pile.ranks.indexOf(k) < PLACES;
  }

  /** The place in the drawer that a notebook has, if it has one. */
  placeOf(k: number): number {
    return this.pile.ranks.indexOf(k);
  }

  /** A point just above the pile, where a caption may stand. */
  headOf(out: Vector3): Vector3 {
    const { position, quaternion } = this.frame;
    const { height, thickness } = LARGEST;
    return out
      .set(0, height / 2 + 0.6, this.pile.height + thickness)
      .applyQuaternion(quaternion)
      .add(position);
  }

  /** @param inDrawer where it would be in the drawer now */
  poseOf(k: number, inDrawer: Pose, height: number, out: Pose): Pose {
    const { frame, pile, hold } = this;
    pile.spot(k, spot);
    // It is flat in the drawer, and gets as thick as it is on the way.
    spot.z *= Math.max(0.12, hold!.swell);
    spotPose(spot, frame, height, out);
    const gathered = during(this.at, GATHER);
    if (gathered === 1) return out;
    copyPose(inDrawer, home);
    // Goes along with the folder.
    const { flap } = this;
    back.copy(flap.quaternion).invert();
    home.position.sub(flap.position).applyQuaternion(back);
    home.quaternion.premultiply(back);
    out.position
      .sub(hold!.back.position)
      .applyQuaternion(back.copy(hold!.back.quaternion).invert());
    out.quaternion.premultiply(back);
    out.position.lerpVectors(home.position, out.position, gathered);
    out.quaternion.copy(home.quaternion.slerp(out.quaternion, gathered));
    out.position.applyQuaternion(hold!.back.quaternion).add(hold!.back.position);
    out.quaternion.premultiply(hold!.back.quaternion);
    return out;
  }

  /** The back of the folder in its drawer. */
  readonly flap = pose();

  /** What a ray in world space meets of the list: see `ContentsPage.pick`. */
  pick(ray: Ray): { entry: number | null; distance: number } | undefined {
    return this.isOpen ? this.page.pick(ray) : undefined;
  }

  /** Writes what has come into view. */
  update(dt: number, renderer: WebGLRenderer): boolean {
    return this.page.update(dt, renderer);
  }

  dispose(): void {
    this.page.dispose();
    this.binder.dispose();
    this.removeFromParent();
  }

  private write(): ContentsPage {
    const { heading, entries, paper, resolution } = this.options;
    const page = new ContentsPage(PAGE[this.list], heading, entries, paper, resolution);
    this.binder.page.add(page);
    return page;
  }
}
