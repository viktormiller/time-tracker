import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SourceFilterToggle } from '../SourceFilterToggle';

test('five pills toggle their source without a menu', async () => {
  const onChange = vi.fn();
  const { rerender } = render(<SourceFilterToggle value={[]} onChange={onChange} />);

  for (const name of ['Toggl', 'Tempo', 'Clockify', 'Manual', 'VTT Desktop']) {
    const pill = screen.getByRole('button', { name });
    expect(pill).toBeVisible();
    expect(pill).toHaveAttribute('aria-pressed', 'true');
  }
  expect(screen.queryByRole('button', { name: /Quellen/ })).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'VTT Desktop' }));
  expect(onChange).toHaveBeenCalledWith(['DESKTOP']);

  rerender(<SourceFilterToggle value={['DESKTOP']} onChange={onChange} />);
  expect(screen.getByRole('button', { name: 'VTT Desktop' })).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'VTT Desktop' }));
  expect(onChange).toHaveBeenLastCalledWith([]);
});
