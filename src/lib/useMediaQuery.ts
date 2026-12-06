import { useCallback, useSyncExternalStore } from 'react';

/** Below Tailwind's `md` (768px): phones, where wide tables become cards. */
export const PHONE_QUERY = '(max-width: 767px)';

/**
 * Whether a CSS media query matches, kept live as the window resizes.
 *
 * Used where CSS alone cannot choose (rendering a card list *instead of* a
 * table, rather than hiding one of two copies). Where `matchMedia` does not
 * exist — jsdom in tests, server rendering — it answers false, which is the
 * desktop layout the tests were written against.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const m = window.matchMedia(query);
      m.addEventListener('change', onChange);
      return () => m.removeEventListener('change', onChange);
    },
    [query],
  );
  const read = () =>
    typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches;
  return useSyncExternalStore(subscribe, read, () => false);
}
