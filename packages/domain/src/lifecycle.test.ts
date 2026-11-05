import { describe, expect, it } from 'vitest';
import { canCreateProject, canMutateProject } from './lifecycle.js';

describe('lifecycle invariants', () => {
  it('requires confirmed acceptance of an issued proposal', () => {
    expect(canCreateProject('proposal', 'issued', true)).toBe(true);
    expect(canCreateProject('proposal', 'draft', true)).toBe(false);
    expect(canCreateProject('proposal', 'issued', false)).toBe(false);
    expect(canCreateProject('signed', 'issued', true)).toBe(false);
  });
  it('makes completed, closed, and cancelled records read-only', () => {
    expect(canMutateProject('active')).toBe(true);
    expect(canMutateProject('on-hold')).toBe(true);
    expect(canMutateProject('complete')).toBe(false);
    expect(canMutateProject('closed')).toBe(false);
    expect(canMutateProject('cancelled')).toBe(false);
  });
});
