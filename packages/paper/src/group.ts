import type { PaperSheet } from './sheet.ts';

/**
 * Sheets that may move at the same time, in leaf order. Step the group instead of its members.
 */
export class SheetGroup {
  /** Leaf order: each sheet lies above the next one on the right and below it on the left. */
  readonly sheets: PaperSheet[] = [];

  constructor(sheets: readonly PaperSheet[] = []) {
    this.sheets.push(...sheets);
  }

  get atRest(): boolean {
    return this.sheets.every((sheet) => sheet.atRest);
  }

  insert(sheet: PaperSheet, index = this.sheets.length): void {
    this.sheets.splice(index, 0, sheet);
  }

  remove(sheet: PaperSheet): void {
    const index = this.sheets.indexOf(sheet);
    if (index >= 0) this.sheets.splice(index, 1);
  }

  step(dt: number): void {
    for (const sheet of this.sheets) sheet.step(dt);
  }
}
