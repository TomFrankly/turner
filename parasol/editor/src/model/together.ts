/**
 * Many small changes as one step: a mark or an attribute on every block of a long selection, ids for
 * a thousand pasted blocks. Each of ProseMirror's steps makes the page's list of blocks again and
 * checks all of it, and the transaction keeps each page in between, so a step for every block costs
 * the page's length squared, in time and in memory, and as much again to undo. `Together` goes
 * through the page once, whatever the number of changes in it.
 *
 * The changes in it are ProseMirror's own steps, each for the page before any of them, and only ones
 * that move nothing (marks and attributes: their step maps are empty). So the page they make, how
 * positions map and what undo gives back are the same as when they run one after another; a mark's
 * runs on a page of just the blocks it's about.
 */
import { Fragment, type Mark, type MarkType, type Node, type Schema } from 'prosemirror-model';
import { AttrStep, Step, StepMap, StepResult, Transform, type Mappable } from 'prosemirror-transform';
import { childIndexAt, startsOf } from './blocks';

/** Fewer steps than this are taken as they are. */
export const FEW = 16;

/** The steps in a step that holds others (this one, and ProseMirror's own for the marks an undo gives back), or the step itself. */
export function changesIn(step: Step): readonly Step[] {
	const { steps } = step as { steps?: readonly Step[] };
	return Array.isArray(steps) ? steps.flatMap(changesIn) : [step];
}

/** The place an attribute's or a mark's step names, or null for one that names none (the document's own attributes). */
export function placeOf(step: Step): { from: number; to: number } | null {
	const s = step as { from?: number; to?: number; pos?: number };
	if (typeof s.from === 'number' && typeof s.to === 'number') return { from: s.from, to: s.to };
	return typeof s.pos === 'number' ? { from: s.pos, to: s.pos + 1 } : null;
}

/** A run of a node's children, and the steps about it, in order. */
type Run = { first: number; last: number; steps: Step[] };

/** The steps by the children they're about, in order: those whose children overlap are one run. `at`: where the node's content starts on the page. */
function runsOf(node: Node, at: number, steps: readonly Step[]): Run[] {
	const about = steps.map((step) => {
		const { from, to } = placeOf(step)!;
		const first = childIndexAt(node, from - at);
		return { step, first, last: Math.max(first, childIndexAt(node, to - at - 1)) };
	});
	const out: Run[] = [];
	for (const { first, last } of [...about].sort((a, b) => a.first - b.first)) {
		const run = out[out.length - 1];
		if (run && first <= run.last) run.last = Math.max(run.last, last);
		else out.push({ first, last, steps: [] });
	}
	const byChild = new Map(out.flatMap((run) => Array.from({ length: run.last - run.first + 1 }, (_, i) => [run.first + i, run] as const)));
	for (const { step, first } of about) byChild.get(first)!.steps.push(step);
	return out;
}

const valid = (node: Node): boolean => node.type.validContent(node.content);

/** The steps on a page of just these blocks, which start at `start` on the real one; `undo` gets what takes each back. */
function takeEach(page: Node, blocks: readonly Node[], start: number, steps: readonly Step[], undo?: Step[]): Node | null {
	const there = StepMap.offset(-start);
	const back = StepMap.offset(start);
	let part = page.copy(Fragment.fromArray([...blocks]));
	let any = false;
	for (const step of steps) {
		const here = step.map(there);
		// A place an undo comes back to can be gone by then: that change is left out, as it is on its own.
		const next = here?.apply(part).doc;
		if (!next) continue;
		if (undo) for (const one of [...changesIn(here.invert(part))].reverse()) undo.push(one.map(back)!);
		part = next;
		any = true;
	}
	return any ? part : null;
}

/**
 * Runs the steps on `node`, whose content starts at `at` on the page `page`: its list of children is
 * made once, and so is the list of each one that has a change inside (a quote's lines, a table's
 * cells). `undo` gets what takes each change back. Null when no step could be taken.
 */
function take(page: Node, node: Node, at: number, steps: readonly Step[], undo?: Step[]): Node | null {
	const starts = startsOf(node);
	let children = [...node.children];
	/** As ProseMirror checks it for each attribute set. */
	let sound: boolean | null = null;
	let any = false;
	for (const { first, last, steps: about } of runsOf(node, at, steps)) {
		if (last >= node.childCount) break;
		const start = at + starts[first];
		let child = children[first];
		const end = start + child.nodeSize;
		const own: AttrStep[] = [];
		const inside: Step[] = [];
		for (const step of first === last ? about : []) {
			const { from, to } = placeOf(step)!;
			if (step instanceof AttrStep && step.pos === start) own.push(step);
			else if (from > start && to < end) inside.push(step);
		}
		if (own.length + inside.length < about.length) {
			// Something over more than one child, or about the child in another way.
			const next = node === page ? takeEach(page, children.slice(first, last + 1), start, about, undo) : takeEach(page, [node.copy(Fragment.fromArray(children))], at - 1, about, undo)?.firstChild;
			if (!next) continue;
			if (node === page) for (let i = first; i <= last; i++) children[i] = next.child(i - first);
			else children = [...next.children];
			any = true;
			continue;
		}
		if (own.length && (sound ??= valid(node)) && valid(child)) {
			for (const { attr, value } of own) {
				undo?.push(new AttrStep(start, attr, child.attrs[attr]));
				child = child.type.create({ ...child.attrs, [attr]: value }, child.content, child.marks);
			}
			any = true;
		}
		const next = !inside.length ? null : child.inlineContent ? takeEach(page, [child], start, inside, undo)?.firstChild : take(page, child, start + 1, inside, undo);
		if (next) any = true;
		children[first] = next ?? child;
	}
	return any ? node.type.create(node.attrs, children, node.marks) : null;
}

/** The steps in it, each for the page before any of them. Make one with `stepTogether`. */
export class Together extends Step {
	constructor(readonly steps: readonly Step[]) {
		super();
	}

	apply(doc: Node): StepResult {
		const next = take(doc, doc, 0, this.steps);
		return next ? StepResult.ok(next) : StepResult.fail('No change in this step has a place on the page');
	}

	invert(doc: Node): Step {
		const back: Step[] = [];
		take(doc, doc, 0, this.steps, back);
		return new Together(back.reverse());
	}

	map(mapping: Mappable): Step | null {
		const steps = this.steps.map((step) => step.map(mapping)).filter((step) => step !== null);
		return steps.length ? new Together(steps) : null;
	}

	toJSON(): unknown {
		return { stepType: 'together', steps: this.steps.map((step) => step.toJSON()) };
	}

	static fromJSON(schema: Schema, json: { steps: unknown[] }): Together {
		return new Together(json.steps.map((step) => Step.fromJSON(schema, step)));
	}
}

try {
	Step.jsonID('together', Together);
} catch {
	// A second copy of the editor on the page: the first one's reads its steps.
}

/**
 * Adds steps that move nothing (marks, attributes), each for `tr.doc` as it is now: one by one, or as
 * one when they're about many blocks (a single step over all of them is undone by one for each).
 */
export function stepTogether<T extends Transform>(tr: T, steps: readonly Step[]): T {
	const many = steps.length > FEW || steps.some((step) => {
		const { from, to } = placeOf(step)!;
		return childIndexAt(tr.doc, to) - childIndexAt(tr.doc, from) > FEW;
	});
	if (many) tr.step(new Together(steps));
	else for (const step of steps) tr.step(step);
	return tr;
}

/** `tr.setNodeAttribute` for many blocks. */
export const setAttributes = <T extends Transform>(tr: T, name: string, values: readonly { pos: number; value: unknown }[]): T =>
	stepTogether(tr, values.map(({ pos, value }) => new AttrStep(pos, name, value)));

/** Collects ProseMirror's steps for a mark: it works them all out before it takes the first. */
class Listed extends Transform {
	readonly list: Step[] = [];
	step(step: Step): this {
		this.list.push(step);
		return this;
	}
}

/** `tr.addMark`, for a selection as long as the page. */
export const addMark = <T extends Transform>(tr: T, from: number, to: number, mark: Mark): T => stepTogether(tr, new Listed(tr.doc).addMark(from, to, mark).list);

/** `tr.removeMark`, for a selection as long as the page. */
export const removeMark = <T extends Transform>(tr: T, from: number, to: number, mark?: Mark | MarkType | null): T => stepTogether(tr, new Listed(tr.doc).removeMark(from, to, mark).list);
