import type { Block, Inline, Section } from '@turner/core';
import { mergeInlines, plainText } from '@turner/prose';
import { titleCase } from './headings.ts';

type Paragraph = Extract<Block, { type: 'paragraph' }>;

/** "LADY BRACKNELL." alone on the first line of a speech. */
const SPEAKER = /^\p{Lu}[\p{Lu}\s.’'&-]*[.:]$/u;

const isSpeech = (block: Block): block is Paragraph =>
  block.type === 'paragraph' &&
  block.inlines.length > 1 &&
  block.inlines[0]!.break === true &&
  SPEAKER.test(block.inlines[0]!.text.trim());

/**
 * Plays are transcribed with the speaker's name in capitals on a line of its own. In print the name is set in small
 * capitals at the head of the speech, and what the actors do in italics.
 */
export function setPlay(sections: Section[]): Section[] {
  const paragraphs = sections.flatMap(({ blocks }) => blocks).filter((b) => b.type === 'paragraph');
  const speeches = paragraphs.filter(isSpeech).length;
  if (speeches < 20 || speeches < paragraphs.length * 0.3) return sections;
  return sections.map((section) => {
    if (!section.blocks.some(isSpeech)) return section;
    let { title, blocks } = section;
    // "SCENE" by itself is no title; it introduces the description of the stage.
    if (title && /^scene\.?$/i.test(title) && blocks[0]?.type === 'paragraph') {
      title = undefined;
      const scene: Inline = { text: 'Scene.', styles: ['smallcaps'] };
      const description = blocks[0].inlines.map((run) => italic({ ...run }));
      blocks = [
        { ...blocks[0], inlines: [scene, { text: ' ' }, ...description] },
        ...blocks.slice(1),
      ];
    }
    const { title: _, ...rest } = section;
    return { ...rest, ...(title && { title }), blocks: blocks.map(setParagraph) };
  });
}

function setParagraph(block: Block): Block {
  if (block.type !== 'paragraph') return block;
  let runs = block.inlines;
  const name: Inline[] = [];
  if (isSpeech(block)) {
    name.push({ text: titleCase(runs[0]!.text.trim()), styles: ['smallcaps'] }, { text: ' ' });
    runs = runs.slice(1);
  }
  return { ...block, inlines: mergeInlines([...name, ...withDirections(runs)]) };
}

/** Italics for "[Goes to the piano.]", with the names in it, printed bold, in small capitals. */
function withDirections(runs: Inline[]): Inline[] {
  const text = plainText(runs);
  if (text.split('[').length !== text.split(']').length) return runs;
  let depth = 0;
  return runs.flatMap((run) => {
    const parts = run.text.split(/(?=\[)|(?<=\])/);
    return parts.map((part, i): Inline => {
      if (part.startsWith('[')) depth++;
      const { break: lineBreak, ...rest } = run;
      const piece: Inline = {
        ...rest,
        text: part,
        ...(lineBreak && i === parts.length - 1 && { break: true }),
      };
      const inside = depth > 0;
      if (part.endsWith(']')) depth--;
      if (!inside) return piece;
      return run.styles?.includes('bold') ? { ...piece, styles: ['smallcaps'] } : italic(piece);
    });
  });
}

const italic = (run: Inline): Inline => ({
  ...run,
  styles: [...(run.styles ?? []).filter((style) => style !== 'italic'), 'italic'],
});
