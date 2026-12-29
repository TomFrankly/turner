import type { DrawerPlan } from '@turner/library';
import type { CabinetPlan } from './layout.ts';

interface Seat {
  /** Numbered down one cabinet after the other. */
  place: number;
  title: string;
}

/**
 * Keeps drawers where they are when others come or go, or get another name: a new one takes the place of a blank one.
 * Only cabinets of another height are filled anew, in the order of the filing.
 */
export class Seats {
  /** New ids of the drawers that the last filing gave other ids. */
  readonly heirs = new Map<string, string>();
  private seats = new Map<string, Seat>();
  private rows = 0;

  /**
   * @param plan with as many places as are needed
   * @param favourite number of the blank drawer that the next new one is to take
   * @returns the drawers in the order in which they stand
   */
  assign(drawers: readonly DrawerPlan[], plan: CabinetPlan, favourite: number): DrawerPlan[] {
    const count = plan.cabinets * plan.rows;
    const before = this.rows === plan.rows ? this.seats : new Map<string, Seat>();
    const seats = new Map<string, Seat>();
    const used = new Set<number>();
    const seat = ({ id, title }: DrawerPlan, place: number) => {
      seats.set(id, { place, title });
      used.add(place);
    };
    const ids = new Set(drawers.map(({ id }) => id));
    const known = (drawer: DrawerPlan) => (before.get(drawer.id)?.place ?? count) < count;
    for (const drawer of drawers.filter(known)) seat(drawer, before.get(drawer.id)!.place);

    this.heirs.clear();
    const taken = new Set([...before.values()].map(({ place }) => place));
    const blanks = Array.from({ length: count }, (_, i) => i).filter((i) => !taken.has(i));
    const wanted = before.size ? blanks[favourite] : undefined;
    for (const drawer of drawers.filter((each) => !known(each))) {
      // The same drawer under another id, now that its source knows of it.
      const heir = [...before].find(
        ([id, { title, place }]) => !ids.has(id) && title === drawer.title && !used.has(place),
      );
      const places = [
        heir?.[1].place,
        wanted,
        ...blanks,
        ...Array.from({ length: count }, (_, i) => i),
      ];
      if (heir) this.heirs.set(heir[0], drawer.id);
      seat(
        drawer,
        places.find((place) => place !== undefined && place < count && !used.has(place))!,
      );
    }
    this.seats = seats;
    this.rows = plan.rows;
    return [...drawers].sort((a, b) => seats.get(a.id)!.place - seats.get(b.id)!.place);
  }

  /** The plan with its slots in the order of the drawers. */
  arrange(plan: CabinetPlan): CabinetPlan {
    // As planned, drawers and then blanks are numbered as places are.
    const all = [...plan.slots, ...plan.blanks];
    const used = [...this.seats.values()].map(({ place }) => place).sort((a, b) => a - b);
    return {
      ...plan,
      slots: used.map((place) => all[place]!),
      blanks: all.filter((_, i) => !used.includes(i)),
    };
  }
}
