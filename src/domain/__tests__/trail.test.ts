import { describe, it, expect } from 'vitest';
import { formatDistance } from '../trail';

describe('formatDistance', () => {
  it('switches to km past a kilometre', () => {
    expect(formatDistance(340)).toBe('340 m');
    expect(formatDistance(1500)).toBe('1.5 km');
  });
});
