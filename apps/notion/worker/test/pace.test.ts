import { expect, it } from 'vitest';
import { forecast, Pace } from '../scripts/import/pace.ts';

function clock() {
  let time = 1000;
  return {
    now: () => time,
    sleep: async (milliseconds: number) => void (time += milliseconds),
  };
}

it('leaves a third of the webhook calls of any minute and any hour, at three a page', async () => {
  const time = clock();
  const lines: string[] = [];
  const pace = new Pace((line) => lines.push(line), time);
  const start = time.now();
  const at: number[] = [];
  for (let i = 0; i < 300; i++) {
    await pace.page();
    at.push(time.now());
    await time.sleep(i % 7 === 0 ? 900 : 100);
  }
  const most = (span: number) =>
    Math.max(...at.map((from) => at.filter((time) => time >= from && time < from + span).length));
  expect(most(60_000) * 3).toBeLessThanOrEqual(40);
  expect(most(3_600_000) * 3).toBeLessThanOrEqual(400);
  // As it said it would, apart from the time that the work itself takes.
  expect(at.at(-1)! - start - Pace.waits(300)).toBeGreaterThanOrEqual(0);
  expect(at.at(-1)! - start - Pace.waits(300)).toBeLessThan(120_000);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^Waiting for \d+ min, /);
});

it('lets few pages go at once, and says how long many take', async () => {
  const time = clock();
  const pace = new Pace(undefined, time);
  for (let i = 0; i < 13; i++) await pace.page();
  expect(time.now()).toBe(1000);
  expect(forecast(13)).toBeUndefined();
  expect(forecast(14)).toMatch(/^Takes 1 min /);
  expect(forecast(200)).toMatch(/^Takes 1 h 5 min /);
  expect(forecast(134)).toMatch(/^Takes 1 h /);
});

it('counts a page once', async () => {
  const time = clock();
  const pace = new Pace(undefined, time);
  const turn = pace.once();
  for (let i = 0; i < 20; i++) await turn();
  expect(time.now()).toBe(1000);
});
