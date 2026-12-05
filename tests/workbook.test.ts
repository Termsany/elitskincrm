import { describe, expect, it } from 'vitest';
import { plainCell } from '@/lib/workbook';

describe('plainCell', () => {
  it('unwraps rich text and formula results, and passes plain values through', () => {
    expect(plainCell('plain')).toBe('plain');
    expect(plainCell(42)).toBe(42);
    expect(plainCell(null)).toBe('');
    expect(plainCell({ richText: [{ text: 'a' }, { text: 'b' }] } as never)).toBe('ab');
    expect(plainCell({ formula: 'A1+A2', result: 7 } as never)).toBe(7);
  });
});
