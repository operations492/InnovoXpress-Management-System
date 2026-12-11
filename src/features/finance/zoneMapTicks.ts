/**
 * Which postcodes are ticked on the Zone Map. No React, so the rules are tested
 * on their own.
 *
 * Ticks used to be rebuilt from geometry alone — whole FSAs on, clipped ones off
 * — every time a shape was previewed. That forgot what the zone actually had
 * saved: a saved, partly covered FSA came back unticked and the next Save
 * deleted it, and drawing a second area reset every choice made on the first.
 *
 * A map save replaces the zone's `MAP` codes with exactly the ticked list, so
 * these rules decide what a Save writes and what it removes.
 */
import type { ZoneCodeDto, ZoneShapePreviewDto } from '@/lib/api';

type Codes = Iterable<string>;

/** Every code a preview offers, whole or clipped. */
export function codesInPreview(
  p: Pick<ZoneShapePreviewDto, 'inside' | 'partial'> | null | undefined,
): string[] {
  if (!p) return [];
  return [...p.inside, ...p.partial].map((f) => f.code);
}

/** Codes the preview reports as belonging to another zone: shown, never ticked. */
export function conflictCodes(p: Pick<ZoneShapePreviewDto, 'conflicts'> | null | undefined): string[] {
  return (p?.conflicts ?? []).map((c) => c.code);
}

/** The zone's drawn codes — the only ones a map save replaces. Typed codes are left alone. */
export function mapCodesOf(
  codes: ReadonlyArray<Pick<ZoneCodeDto, 'code' | 'source'>> | null | undefined,
): string[] {
  return (codes ?? []).filter((c) => c.source === 'MAP').map((c) => c.code);
}

/**
 * Opening a zone's stored shape: tick what the zone already has saved from the
 * map, whole or clipped, as long as the shape still covers it.
 */
export function ticksForStored({
  previewCodes,
  savedMapCodes,
  blocked,
}: {
  previewCodes: Codes;
  savedMapCodes: Codes;
  blocked: Codes;
}): Set<string> {
  const saved = new Set(savedMapCodes);
  const no = new Set(blocked);
  const out = new Set<string>();
  for (const code of previewCodes) if (saved.has(code) && !no.has(code)) out.add(code);
  return out;
}

/**
 * The shape changed in this sitting: a code that was already on screen keeps the
 * tick the operator left it with; a code new to the screen starts ticked if it
 * is wholly inside or the zone already has it saved from the map. Codes the
 * shape no longer covers drop out.
 *
 * The saved rule matters when nothing was on screen before the edit — drawing
 * before the stored preview arrived, or redrawing a zone whose drawing was
 * forgotten — where a saved, clipped code would otherwise start unticked.
 */
export function ticksForEdit({
  prevShown,
  prevTicked,
  inside,
  partial,
  savedMapCodes,
  blocked,
}: {
  prevShown: Codes;
  prevTicked: ReadonlySet<string>;
  inside: Codes;
  partial: Codes;
  savedMapCodes: Codes;
  blocked: Codes;
}): Set<string> {
  const seen = new Set(prevShown);
  const saved = new Set(savedMapCodes);
  const no = new Set(blocked);
  const out = new Set<string>();
  const decide = (code: string, whole: boolean) => {
    if (no.has(code)) return;
    if (seen.has(code) ? prevTicked.has(code) : whole || saved.has(code)) out.add(code);
  };
  for (const code of inside) decide(code, true);
  for (const code of partial) decide(code, false);
  return out;
}

/**
 * One area's "Tick all" / "Untick all". On ticks every code under the area that
 * another zone does not own; off unticks every code under it. Codes outside
 * `codes` — another area's — keep whatever tick they had.
 */
export function setAllTicked({
  ticked,
  codes,
  blocked,
  on,
}: {
  ticked: ReadonlySet<string>;
  codes: Codes;
  blocked: Codes;
  on: boolean;
}): Set<string> {
  const no = new Set(blocked);
  const next = new Set(ticked);
  for (const code of codes) {
    if (!on) next.delete(code);
    else if (!no.has(code)) next.add(code);
  }
  return next;
}

/**
 * Whether every code under an area that is free to tick is ticked. Codes another
 * zone owns are ignored; an area with nothing free to tick is never "all ticked".
 */
export function allTicked({
  ticked,
  codes,
  blocked,
}: {
  ticked: ReadonlySet<string>;
  codes: Codes;
  blocked: Codes;
}): boolean {
  const no = new Set(blocked);
  const free = [...codes].filter((code) => !no.has(code));
  return free.length > 0 && free.every((code) => ticked.has(code));
}

/** Saved map codes a Save with these ticks would delete, sorted. */
export function savedCodesRemoved({
  savedMapCodes,
  ticked,
}: {
  savedMapCodes: Codes;
  ticked: ReadonlySet<string>;
}): string[] {
  return [...new Set(savedMapCodes)].filter((c) => !ticked.has(c)).sort();
}

/** The question asked before such a Save: at most `max` codes named, the rest counted. */
export function removalPrompt(codes: string[], max = 8): string {
  const named = codes.slice(0, max).join(', ');
  const more = codes.length > max ? `, +${codes.length - max} more` : '';
  const noun = codes.length === 1 ? 'postcode' : 'postcodes';
  return `This removes ${codes.length} saved ${noun}: ${named}${more}. Continue?`;
}
