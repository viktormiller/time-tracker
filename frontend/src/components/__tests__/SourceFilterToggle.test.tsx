import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SourceFilterToggle } from '../SourceFilterToggle';

test('VTT Desktop chip hides and shows DESKTOP', async () => {
  const onChange = vi.fn();
  const { rerender } = render(<SourceFilterToggle value={[]} onChange={onChange} />);

  const chip = screen.getByRole('button', { name: 'VTT Desktop' });
  expect(chip).toHaveAttribute('aria-pressed', 'true');

  await userEvent.click(chip);
  expect(onChange).toHaveBeenCalledWith(['DESKTOP']);

  rerender(<SourceFilterToggle value={['DESKTOP']} onChange={onChange} />);
  expect(screen.getByRole('button', { name: 'VTT Desktop' })).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'VTT Desktop' }));
  expect(onChange).toHaveBeenLastCalledWith([]);
});
