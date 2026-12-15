import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Where each question lives in the Create flow.
 *
 * Source guards rather than a render: `CreateFlow` owns the draft, the step
 * counter and the stash in one component, and the web test environment is
 * `node` with no DOM, so there is no way to click Continue here. What these
 * pin is the thing that actually regressed -- which step a block of markup is
 * written inside -- and that is a question the source answers exactly.
 */

const source = readFileSync(fileURLToPath(new URL('./CreateFlow.tsx', import.meta.url)), 'utf8');

/** The body of `{step === n && ( ... )}`, found by brace depth. */
function stepBlock(n: number): string {
  const start = source.indexOf(`{step === ${n} && (`);
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`step ${n} block never closed`);
}

describe('step 1 asks one question, and both answers behave the same', () => {
  const step0 = stepBlock(0);

  it('offers exactly the two top-level cards', () => {
    expect(step0).toContain('data-group="style"');
    expect(step0.match(/<StyleCard/g) ?? []).toHaveLength(2);
  });

  it('does NOT open the drawn sub-styles in place', () => {
    // The asymmetry the user reported: Anime grew the page under the thumb,
    // Realistic did nothing. Whichever card is tapped, this step must look
    // the same afterwards.
    expect(step0).not.toContain('data-group="drawn"');
    expect(step0).not.toContain('Which kind?');
    expect(step0).not.toContain('DRAWN_STYLES');
  });

  it('neither card advances the step -- only Continue does', () => {
    expect(step0).not.toContain('setStep');
    for (const pick of step0.match(/onPick=\{[^}]*\}/g) ?? []) {
      expect(pick).toContain("set('artStyle'");
    }
  });
});

describe('which kind of drawing is asked on Her background', () => {
  const step1 = stepBlock(1);

  it('lives on the ethnicity step', () => {
    expect(step1).toContain('data-group="drawn"');
    expect(step1).toContain('Which kind?');
  });

  it('is shown only to people who chose a drawn style', () => {
    expect(step1).toContain('{isDrawn && (');
  });

  it('comes before her ethnicity, as the broader choice', () => {
    expect(step1.indexOf('data-group="drawn"')).toBeLessThan(step1.indexOf('label="Ethnicity"'));
  });

  it('still asks for her ethnicity in the chosen style', () => {
    expect(step1).toContain('myAiEthnicityTileUrl(id as MyAiEthnicity, artStyle)');
  });
});

describe('the flow is still five steps plus the confirm screen', () => {
  it('did not gain a step by moving the question', () => {
    const titles = source.slice(source.indexOf('const STEP_TITLES = ['));
    expect(titles.slice(0, titles.indexOf('];')).match(/title: '/g) ?? []).toHaveLength(6);
  });
});
