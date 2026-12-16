import { test, expect } from 'vitest';
import { matchValueFor } from '../services/import-mapping.service';

test.each([
  ['TEMPO', 'ABC-27 - Name', 'ABC'],
  ['TEMPO', 'ABC-27', 'ABC'],
  ['TEMPO', 'Issue #123', null],
  ['TEMPO', '', null],
  ['TEMPO', 'abc-27 - x', null],
  ['TOGGL', ' Website ', 'Website'],
  ['TOGGL', 'No Project', null],
  ['CLOCKIFY', 'Relaunch', 'Relaunch'],
  ['MANUAL', 'X', null],
])('matchValueFor(%s, %s) = %s', (source, text, expected) => {
  expect(matchValueFor(source, text)).toBe(expected);
});

test('matchValueFor handles null text', () => {
  expect(matchValueFor('TOGGL', null)).toBeNull();
  expect(matchValueFor('TEMPO', null)).toBeNull();
});
