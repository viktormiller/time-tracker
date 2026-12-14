import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TimezoneSelector } from '../TimezoneSelector';

describe('TimezoneSelector', () => {
  it('displays selected timezone, filters by query, and selects via click or keyboard', () => {
    const onChange = vi.fn();
    render(<TimezoneSelector value="Europe/Berlin" onChange={onChange} />);

    const trigger = screen.getByRole('button', { name: 'Zeitzone auswählen' });
    expect(trigger.textContent).toContain('Europe/Berlin');

    // Open dropdown
    fireEvent.click(trigger);
    const search = screen.getByPlaceholderText('Zeitzone suchen...');
    fireEvent.change(search, { target: { value: 'Tokyo' } });

    const option = screen.getByRole('option', { name: /Asia\/Tokyo/ });
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith('Asia/Tokyo');
    // Dropdown closes after selection
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // Keyboard selection
    fireEvent.click(trigger);
    const search2 = screen.getByPlaceholderText('Zeitzone suchen...');
    fireEvent.change(search2, { target: { value: 'UTC' } });
    fireEvent.keyDown(search2, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('UTC');
  });
});
