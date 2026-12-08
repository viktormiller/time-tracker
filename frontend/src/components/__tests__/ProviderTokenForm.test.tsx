import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { expect, it, vi } from 'vitest';
import { ProviderTokenForm } from '../ProviderTokenForm';

it('submits a masked token for one provider, clears it and refreshes the status', async () => {
  const put = vi.spyOn(axios, 'put').mockResolvedValue({ status: 204 });
  const onSaved = vi.fn();
  const user = userEvent.setup();
  try {
    render(<ProviderTokenForm provider="Tempo" onSaved={onSaved} />);
    const input = screen.getByLabelText('Tempo');
    const submit = screen.getByRole('button', { name: 'Tempo-Token speichern' });
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAccessibleDescription('Für den Tempo-Sync reicht die Berechtigung „Worklogs → View“ aus.');
    expect(submit).toBeDisabled();
    await user.type(input, 'synthetic-token');
    await user.click(submit);
    expect(put).toHaveBeenCalledWith('/api/providers/tempo/token', { token: 'synthetic-token' });
    expect(input).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent('Token geprüft und gespeichert.');
    expect(onSaved).toHaveBeenCalledOnce();
  } finally {
    put.mockRestore();
  }
});
