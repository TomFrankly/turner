import { describe, expect, it } from 'vitest';
import { readFrontMatter } from '../src/index.ts';

describe('readFrontMatter', () => {
  it('reads what the shelf wants to know', () => {
    const markdown = `---
title: On Keeping a Pond
author: Maud Tarrant
date: 2025-06-21
category: Essays
icon: 🪷
cover: images/pond.webp
---

A pond.`;
    expect(readFrontMatter(markdown)).toMatchObject({
      title: 'On Keeping a Pond',
      author: 'Maud Tarrant',
      date: '2025-06-21',
      category: 'Essays',
      cover: { url: 'images/pond.webp' },
    });
  });

  it('finds nothing where there is none', () => {
    expect(readFrontMatter('A pond.\n\ntitle: not this').title).toBeUndefined();
  });
});
