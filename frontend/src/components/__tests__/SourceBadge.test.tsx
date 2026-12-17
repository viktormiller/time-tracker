import { render, screen } from '@testing-library/react';
import { SourceBadge } from '../SourceBadge';

test('a DESKTOP badge reads VTT Desktop', () => {
  render(<SourceBadge source="DESKTOP" />);
  const badge = screen.getByText('VTT Desktop');
  expect(badge.className).toContain('bg-cyan-100');
});

test('a TEMPO badge reads TEMPO as before', () => {
  render(<SourceBadge source="TEMPO" />);
  expect(screen.getByText('TEMPO').className).toContain('bg-blue-100');
});

test('marks agent timers', () => {
  const { rerender } = render(<SourceBadge source="DESKTOP" actor="agent" />);
  expect(screen.getByText('VTT Desktop · Agent')).toBeVisible();
  rerender(<SourceBadge source="DESKTOP" />);
  expect(screen.getByText('VTT Desktop')).toBeVisible();
});
