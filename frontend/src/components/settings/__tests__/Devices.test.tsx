import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { Devices } from '../Devices';

vi.mock('axios');
const mocked = vi.mocked(axios, true);

const device = { id: 'd1', name: 'MacBook', mac_bound: false, created_at: '2026-11-01T10:00:00Z', last_seen_at: null, token_active: true };

beforeEach(() => {
  vi.resetAllMocks();
  mocked.get.mockResolvedValue({ data: [device] });
});

test('a new device shows its token once', async () => {
  const token = 'vttd_' + 'a'.repeat(43);
  mocked.post.mockResolvedValue({ data: { device, token } });
  render(<Devices />);
  await screen.findByText('MacBook');
  expect(screen.getByText('Noch nicht verbunden')).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Gerätename'), 'Studio');
  await userEvent.click(screen.getByRole('button', { name: 'Gerät hinzufügen' }));
  expect(await screen.findByText('Kopiere diesen Token jetzt. Er wird nur einmal angezeigt.')).toBeInTheDocument();
  expect(screen.getByText(token)).toBeInTheDocument();
  expect(screen.getByText(/Auf dem Mac: vtt connect --url /)).toBeInTheDocument();
  expect(mocked.post).toHaveBeenCalledWith('/api/devices', { name: 'Studio' });
  await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
  expect(screen.queryByText(token)).not.toBeInTheDocument();
  expect(localStorage.setItem).not.toHaveBeenCalled();
});

test('new token asks before replacing', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<Devices />);
  await screen.findByText('MacBook');
  await userEvent.click(screen.getByRole('button', { name: 'Neuer Token' }));
  expect(confirm).toHaveBeenCalledWith('Der Mac mit dem alten Token synchronisiert nicht mehr, bis er den neuen bekommt.');
  expect(mocked.post).not.toHaveBeenCalled();

  confirm.mockReturnValue(true);
  mocked.post.mockResolvedValue({ data: { token: 'vttd_' + 'b'.repeat(43) } });
  await userEvent.click(screen.getByRole('button', { name: 'Neuer Token' }));
  await waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/api/devices/d1/token'));
  expect(await screen.findByText('Kopiere diesen Token jetzt. Er wird nur einmal angezeigt.')).toBeInTheDocument();
});

test('a revoked device shows no active token', async () => {
  mocked.get.mockResolvedValue({ data: [{ ...device, token_active: false }] });
  render(<Devices />);
  expect(await screen.findByText('Kein aktiver Token')).toBeInTheDocument();
});

test('the add form says one device per Mac', async () => {
  render(<Devices />);
  await screen.findByText('MacBook');
  expect(screen.getByText('Ein Gerät pro Mac. Für einen Mac, der schon verbunden war, nutze „Neuer Token“ bei seinem Gerät.')).toBeInTheDocument();
});

test('adding a device while a token is shown asks first', async () => {
  const first = 'vttd_' + 'c'.repeat(43);
  const second = 'vttd_' + 'd'.repeat(43);
  mocked.post.mockResolvedValueOnce({ data: { device, token: first } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<Devices />);
  await screen.findByText('MacBook');
  // no token shown yet: no question
  await userEvent.type(screen.getByLabelText('Gerätename'), 'Studio');
  await userEvent.click(screen.getByRole('button', { name: 'Gerät hinzufügen' }));
  expect(await screen.findByText(first)).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();

  await userEvent.type(screen.getByLabelText('Gerätename'), 'Mini');
  await userEvent.click(screen.getByRole('button', { name: 'Gerät hinzufügen' }));
  expect(confirm).toHaveBeenCalledWith('Der angezeigte Token wird ausgeblendet. Hast du ihn kopiert?');
  expect(mocked.post).toHaveBeenCalledTimes(1);
  expect(screen.getByText(first)).toBeInTheDocument();

  confirm.mockReturnValue(true);
  mocked.post.mockResolvedValueOnce({ data: { device, token: second } });
  await userEvent.click(screen.getByRole('button', { name: 'Gerät hinzufügen' }));
  expect(await screen.findByText(second)).toBeInTheDocument();
  expect(mocked.post).toHaveBeenLastCalledWith('/api/devices', { name: 'Mini' });
  expect(screen.queryByText(first)).not.toBeInTheDocument();
});

test('a new token while a token is shown asks first', async () => {
  const first = 'vttd_' + 'e'.repeat(43);
  const second = 'vttd_' + 'f'.repeat(43);
  mocked.post.mockResolvedValueOnce({ data: { device, token: first } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<Devices />);
  await screen.findByText('MacBook');
  await userEvent.type(screen.getByLabelText('Gerätename'), 'Studio');
  await userEvent.click(screen.getByRole('button', { name: 'Gerät hinzufügen' }));
  expect(await screen.findByText(first)).toBeInTheDocument();

  confirm.mockReturnValueOnce(false);
  await userEvent.click(screen.getByRole('button', { name: 'Neuer Token' }));
  expect(confirm).toHaveBeenLastCalledWith('Der angezeigte Token wird ausgeblendet. Hast du ihn kopiert?');
  expect(mocked.post).toHaveBeenCalledTimes(1);
  expect(screen.getByText(first)).toBeInTheDocument();

  mocked.post.mockResolvedValueOnce({ data: { token: second } });
  await userEvent.click(screen.getByRole('button', { name: 'Neuer Token' }));
  expect(confirm).toHaveBeenCalledWith('Der Mac mit dem alten Token synchronisiert nicht mehr, bis er den neuen bekommt.');
  expect(await screen.findByText(second)).toBeInTheDocument();
  expect(mocked.post).toHaveBeenLastCalledWith('/api/devices/d1/token');
});
