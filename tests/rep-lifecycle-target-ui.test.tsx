import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
describe('rep reset preview',()=>{
 it('lists the products he is responsible for and shows the blocker before destructive confirmation',()=>{
  const source=readFileSync('src/app/admin/reps/[id]/RepLifecycle.tsx','utf8');
  expect(source).toContain('productAssignments');for(const field of ['targetYears','targetVersions','forecastLateExceptions'])expect(source).not.toContain(field);
  expect(source).toContain('setBlocker(j.blocker || null)');
  expect(source).toContain('disabled={busy || !!blocker || enteredName !== name');
  expect(source).toContain('{blocker && <p role="alert"');
 });
});
