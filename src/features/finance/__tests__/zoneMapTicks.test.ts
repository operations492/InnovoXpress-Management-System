import { describe, expect, it } from 'vitest';
import {
  allTicked,
  codesInPreview,
  conflictCodes,
  mapCodesOf,
  removalPrompt,
  savedCodesRemoved,
  setAllTicked,
  ticksForEdit,
  ticksForStored,
} from '../zoneMapTicks';

const sorted = (s: Set<string>) => [...s].sort();

describe('ticksForStored', () => {
  it('ticks the saved codes the shape still covers, including a partly covered one', () => {
    const ticks = ticksForStored({
      previewCodes: ['M5V', 'M5J', 'M5H'], // M5H is only clipped
      savedMapCodes: ['M5V', 'M5H', 'M4C'], // M4C is no longer under the shape
      blocked: [],
    });
    expect(sorted(ticks)).toEqual(['M5H', 'M5V']);
  });

  it('ignores typed codes — only the map codes are the drawing’s', () => {
    const saved = mapCodesOf([
      { code: 'M5V', source: 'MAP' },
      { code: 'M5J', source: 'TYPED' },
    ]);
    const ticks = ticksForStored({ previewCodes: ['M5V', 'M5J'], savedMapCodes: saved, blocked: [] });
    expect(sorted(ticks)).toEqual(['M5V']);
  });

  it('never ticks a code another zone owns', () => {
    const ticks = ticksForStored({
      previewCodes: ['M5V', 'M5J'],
      savedMapCodes: ['M5V', 'M5J'],
      blocked: ['M5J'],
    });
    expect(sorted(ticks)).toEqual(['M5V']);
  });
});

describe('ticksForEdit', () => {
  // Area 1 was on screen with M5V and M5J whole, M5H clipped. The operator ticked
  // the clipped M5H and deliberately unticked the whole M5J.
  const area1 = { shown: ['M5V', 'M5J', 'M5H'], ticked: new Set(['M5V', 'M5H']) };

  it('keeps area 1’s choices when area 2 is added', () => {
    const ticks = ticksForEdit({
      prevShown: area1.shown,
      prevTicked: area1.ticked,
      inside: ['M5V', 'M5J', 'M4C'],
      partial: ['M5H', 'M4E'],
      savedMapCodes: [],
      blocked: [],
    });
    expect(ticks.has('M5H')).toBe(true); // ticked partial stays ticked
    expect(ticks.has('M5J')).toBe(false); // unticked whole stays unticked
    expect(ticks.has('M5V')).toBe(true);
  });

  it('ticks new whole codes and leaves new partial codes unticked', () => {
    const ticks = ticksForEdit({
      prevShown: area1.shown,
      prevTicked: area1.ticked,
      inside: ['M5V', 'M5J', 'M4C'],
      partial: ['M5H', 'M4E'],
      savedMapCodes: [],
      blocked: [],
    });
    expect(sorted(ticks)).toEqual(['M4C', 'M5H', 'M5V']);
  });

  it('drops codes the shape no longer covers', () => {
    const ticks = ticksForEdit({
      prevShown: ['M5V', 'M5H', 'M4C'],
      prevTicked: new Set(['M5V', 'M5H', 'M4C']),
      inside: ['M4C'],
      partial: [],
      savedMapCodes: [],
      blocked: [],
    });
    expect(sorted(ticks)).toEqual(['M4C']);
  });

  it('never ticks a code another zone owns, new or previously ticked', () => {
    const ticks = ticksForEdit({
      prevShown: ['M5V'],
      prevTicked: new Set(['M5V']),
      inside: ['M5V', 'M4C'],
      partial: [],
      savedMapCodes: ['M4C'], // saved, but another zone owns it now
      blocked: ['M5V', 'M4C'],
    });
    expect(sorted(ticks)).toEqual([]);
  });
});

describe('ticksForEdit with codes the zone already has saved', () => {
  it('keeps a saved, partly covered code ticked when drawing before any stored preview', () => {
    const ticks = ticksForEdit({
      prevShown: [], // the stored preview had not arrived yet
      prevTicked: new Set(),
      inside: ['M5V'],
      partial: ['M5H', 'M4E'],
      savedMapCodes: ['M5H'],
      blocked: [],
    });
    expect(sorted(ticks)).toEqual(['M5H', 'M5V']); // M4E is new, clipped and unsaved
  });

  it('lets a code already on screen keep the tick the operator gave it, saved or not', () => {
    const ticks = ticksForEdit({
      prevShown: ['M5H'],
      prevTicked: new Set(), // the operator unticked the saved M5H
      inside: [],
      partial: ['M5H'],
      savedMapCodes: ['M5H'],
      blocked: [],
    });
    expect(sorted(ticks)).toEqual([]);
  });
});

describe('savedCodesRemoved', () => {
  it('lists only the map codes the ticks would drop, sorted', () => {
    const saved = mapCodesOf([
      { code: 'M5V', source: 'MAP' },
      { code: 'M5H', source: 'MAP' },
      { code: 'M4C', source: 'MAP' },
      { code: 'M5J', source: 'TYPED' },
    ]);
    expect(savedCodesRemoved({ savedMapCodes: saved, ticked: new Set(['M5V']) })).toEqual([
      'M4C',
      'M5H',
    ]);
  });

  it('is empty when every saved map code is still ticked', () => {
    expect(savedCodesRemoved({ savedMapCodes: ['M5V'], ticked: new Set(['M5V', 'M4C']) })).toEqual(
      [],
    );
  });
});

describe('preview readers and the prompt', () => {
  const preview = {
    inside: [{ code: 'M5V', coveragePct: 100, part: 1 }],
    partial: [{ code: 'M5H', coveragePct: 40, part: 1 }],
    conflicts: [{ code: 'M5J', zoneId: 'z2', zoneName: 'Downtown' }],
  };

  it('reads codes and conflicts from a preview', () => {
    expect(codesInPreview(preview)).toEqual(['M5V', 'M5H']);
    expect(codesInPreview(null)).toEqual([]);
    expect(conflictCodes(preview)).toEqual(['M5J']);
  });

  it('names at most eight codes and counts the rest', () => {
    expect(removalPrompt(['M5H'])).toBe('This removes 1 saved postcode: M5H. Continue?');
    const ten = Array.from({ length: 10 }, (_, i) => `M${i}A`);
    expect(removalPrompt(ten)).toBe(
      'This removes 10 saved postcodes: M0A, M1A, M2A, M3A, M4A, M5A, M6A, M7A, +2 more. Continue?',
    );
  });
});

describe('setAllTicked — one area’s Tick all / Untick all', () => {
  it('tick all ticks the area’s free codes and never a code another zone owns', () => {
    const next = setAllTicked({
      ticked: new Set<string>(),
      codes: ['M5V', 'M5J', 'M5H'],
      blocked: ['M5J'],
      on: true,
    });
    expect(sorted(next)).toEqual(['M5H', 'M5V']);
  });

  it('tick all leaves codes outside the area as they were', () => {
    const next = setAllTicked({
      ticked: new Set(['M4C']), // another area's tick
      codes: ['M5V', 'M5J'],
      blocked: [],
      on: true,
    });
    expect(sorted(next)).toEqual(['M4C', 'M5J', 'M5V']);
  });

  it('untick all removes only that area’s codes and keeps another area’s ticks', () => {
    const next = setAllTicked({
      ticked: new Set(['M5V', 'M5J', 'M4C', 'M4E']),
      codes: ['M5V', 'M5J'],
      blocked: [],
      on: false,
    });
    expect(sorted(next)).toEqual(['M4C', 'M4E']);
  });

  it('returns a new set and leaves the one it was given alone', () => {
    const before = new Set(['M5V']);
    const next = setAllTicked({ ticked: before, codes: ['M5V'], blocked: [], on: false });
    expect(next).not.toBe(before);
    expect(sorted(before)).toEqual(['M5V']);
  });
});

describe('allTicked', () => {
  it('ignores codes another zone owns', () => {
    expect(
      allTicked({ ticked: new Set(['M5V', 'M5H']), codes: ['M5V', 'M5J', 'M5H'], blocked: ['M5J'] }),
    ).toBe(true);
  });

  it('is false while a free code is unticked', () => {
    expect(allTicked({ ticked: new Set(['M5V']), codes: ['M5V', 'M5H'], blocked: [] })).toBe(false);
  });

  it('is false for an area whose only codes are owned by another zone', () => {
    expect(allTicked({ ticked: new Set<string>(), codes: ['M5J'], blocked: ['M5J'] })).toBe(false);
  });

  it('is false for an area with no codes', () => {
    expect(allTicked({ ticked: new Set(['M5V']), codes: [], blocked: [] })).toBe(false);
  });
});
