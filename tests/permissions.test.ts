import { describe, expect, it } from 'vitest';
import { canCreateVisit } from '@/lib/permissions';

describe('role permissions', () => {
  it('lets only reps create field visits', () => {
    expect(canCreateVisit('admin')).toBe(false);
    expect(canCreateVisit('sales_manager')).toBe(false);
    expect(canCreateVisit('sales_rep')).toBe(true);
  });
});
