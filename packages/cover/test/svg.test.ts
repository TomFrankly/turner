import { expect, it } from 'vitest';
import { isSvg } from '../src/svg.ts';

const file = (text: string, type = '') => new Blob([text], { type });

it.each([
  [file('', 'image/svg+xml'), true],
  [file('<svg viewBox="0 0 1 1"/>'), true],
  [file('<?xml version="1.0"?>\n<svg/>', 'text/plain'), true],
  [file('<!-- drawn --><svg/>', 'application/octet-stream'), true],
  [file('<svg/>', 'image/png'), false],
  [file('<!doctype html><svg/>', 'text/html'), false],
  [file('\u0089PNG'), false],
])('tells drawings from other files, %#', async (blob, expected) => {
  expect(await isSvg(blob)).toBe(expected);
});
