import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios, { type AxiosRequestConfig } from 'axios';
import { Projects } from '../Projects';

vi.mock('axios');
const mocked = vi.mocked(axios, true);

const catalog = {
  version: 3,
  clients: [{ id: 'c1', name: 'Acme', archived: false, booked_in: 'VTT' }],
  projects: [
    { id: 'p1', key: 'WEB', name: 'Website', client_id: 'c1', archived: false },
    { id: 'p2', key: 'OLD', name: 'Legacy', client_id: 'c1', archived: true },
  ],
};

function mockGets() {
  mocked.get.mockImplementation(async (url: string) => {
    if (url === '/api/catalog') return { data: catalog };
    if (url === '/api/import-mapping/unmapped')
      return { data: [{ source: 'TOGGL', match_value: 'Intranet', entries: 4, hours: 6.5 }] };
    if (url === '/api/import-mapping/rules') return { data: [] };
    if (url.startsWith('/api/import-mapping/hours')) return { data: [] };
    throw new Error('unexpected GET ' + url);
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockGets();
});

test('archived projects are marked and can be restored', async () => {
  mocked.patch.mockResolvedValue({ data: {} });
  render(<Projects onBack={() => {}} />);
  const row = (await screen.findByText('Legacy')).closest('li') as HTMLElement;
  expect(within(row).getByText('Archiviert')).toBeInTheDocument();
  await userEvent.click(within(row).getByRole('button', { name: 'Wiederherstellen' }));
  expect(mocked.patch).toHaveBeenCalledWith('/api/projects/p2', { archived: false });
  const active = screen.getByText('Website').closest('li') as HTMLElement;
  expect(within(active).getByRole('button', { name: 'Archivieren' })).toBeInTheDocument();
});

test('an invalid key shows the hint', async () => {
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  await userEvent.type(screen.getByLabelText('Kürzel'), '1!');
  await userEvent.type(screen.getByLabelText('Name'), 'Thing');
  await userEvent.click(screen.getByRole('button', { name: 'Projekt hinzufügen' }));
  expect(screen.getByText('2 bis 32 Buchstaben, Ziffern oder Bindestriche, beginnend mit einem Buchstaben')).toHaveClass('text-red-600');
  expect(mocked.post).not.toHaveBeenCalled();
});

test('a duplicate key shows an error next to the form', async () => {
  mocked.post.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { error: 'duplicate', message: 'x' } } });
  mocked.isAxiosError.mockReturnValue(true);
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  await userEvent.type(screen.getByLabelText('Kürzel'), 'web');
  await userEvent.type(screen.getByLabelText('Name'), 'Again');
  await userEvent.click(screen.getByRole('button', { name: 'Projekt hinzufügen' }));
  expect(await screen.findByText('Dieses Kürzel ist bereits vergeben.')).toBeInTheDocument();
});

test('assigning an unmapped name saves a rule', async () => {
  mocked.put.mockResolvedValue({ data: {} });
  render(<Projects onBack={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Import-Zuordnung' }));
  expect(await screen.findByText('Importierte Namen ohne Zuordnung')).toBeInTheDocument();
  await userEvent.selectOptions(await screen.findByLabelText('Kunde für Intranet'), 'c1');
  const select = await screen.findByLabelText('Projekt für Intranet');
  const save = screen.getByRole('button', { name: 'Regel für Intranet speichern' });
  expect(save).toBeEnabled();
  await userEvent.selectOptions(select, 'p1');
  expect(mocked.put).not.toHaveBeenCalled();
  await userEvent.click(save);
  await waitFor(() =>
    expect(mocked.put).toHaveBeenCalledWith('/api/import-mapping/rules', {
      source: 'TOGGL',
      match_value: 'Intranet',
      project_id: 'p1',
    })
  );
});

test('the mapping select offers archived projects after the active ones', async () => {
  render(<Projects onBack={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Import-Zuordnung' }));
  await userEvent.selectOptions(await screen.findByLabelText('Kunde für Intranet'), 'c1');
  const select = await screen.findByLabelText('Projekt für Intranet');
  const labels = within(select).getAllByRole('option').map((o) => o.textContent);
  expect(labels).toEqual(['Ohne Projekt', 'WEB Website', 'OLD Legacy (archiviert)']);
});

test('a duplicate client name shows the server message, not the key text', async () => {
  mocked.post.mockRejectedValue({ response: { status: 409, data: { error: 'duplicate', message: 'Client name already exists' } } });
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  await userEvent.type(screen.getByLabelText('Kundenname'), 'Acme');
  await userEvent.click(screen.getByRole('button', { name: 'Kunde hinzufügen' }));
  expect(await screen.findByText('Client name already exists')).toBeInTheDocument();
  expect(screen.queryByText('Dieses Kürzel ist bereits vergeben.')).not.toBeInTheDocument();
});

test('failed hours request clears the previous range', async () => {
  const base = mocked.get.getMockImplementation()!;
  mocked.get.mockImplementation(async (url: string, cfg?: AxiosRequestConfig) => {
    if (url.startsWith('/api/import-mapping/hours')) {
      if (cfg?.params?.from === '2020-01-01') throw { response: { status: 500, data: { message: 'boom' } } };
      return { data: [{ project_id: 'p1', hours: 12, by_source: {} }] };
    }
    return base(url, cfg);
  });
  render(<Projects onBack={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Import-Zuordnung' }));
  expect(await screen.findByText('12.0 h')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Von'), { target: { value: '2020-01-01' } });
  expect(await screen.findByText('boom')).toBeInTheDocument();
  expect(screen.queryByText('12.0 h')).not.toBeInTheDocument();
});

test('renaming a client saves its new name', async () => {
  mocked.patch.mockResolvedValue({ data: {} });
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  const header = screen.getByTestId('client-header-c1');
  await userEvent.click(within(header).getByRole('button', { name: 'Bearbeiten' }));
  const input = within(header).getByLabelText('Neuer Kundenname');
  expect(input).toHaveValue('Acme');
  await userEvent.clear(input);
  await userEvent.type(input, 'Acme GmbH');
  await userEvent.click(within(header).getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(mocked.patch).toHaveBeenCalledWith('/api/clients/c1', { name: 'Acme GmbH' }));
  // the editor closes after the save and the catalog is loaded again
  await waitFor(() => expect(within(header).queryByLabelText('Neuer Kundenname')).not.toBeInTheDocument());
  expect(mocked.get.mock.calls.filter(([url]) => url === '/api/catalog')).toHaveLength(2);
});

test('changing a project key shows the conflict text on 409', async () => {
  mocked.patch.mockRejectedValue({ response: { status: 409, data: { error: 'duplicate', message: 'A project with this key exists' } } });
  render(<Projects onBack={() => {}} />);
  const row = (await screen.findByText('Website')).closest('li') as HTMLElement;
  await userEvent.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
  expect(within(row).getByLabelText('Neuer Projektname')).toHaveValue('Website');
  expect(within(row).getByLabelText('Neuer Kunde des Projekts')).toHaveValue('c1');
  const key = within(row).getByLabelText('Neues Projektkürzel');
  await userEvent.clear(key);
  await userEvent.type(key, 'old');
  await userEvent.click(within(row).getByRole('button', { name: 'Speichern' }));
  await waitFor(() =>
    expect(mocked.patch).toHaveBeenCalledWith('/api/projects/p1', { key: 'OLD', name: 'Website', client_id: 'c1' })
  );
  expect(await within(row).findByText('Dieses Kürzel ist bereits vergeben.')).toBeInTheDocument();
  // the editor stays open with the typed key
  expect(within(row).getByLabelText('Neues Projektkürzel')).toHaveValue('old');

  // another error shows the server message; Cancel closes the editor
  mocked.patch.mockRejectedValue({ response: { status: 404, data: { error: 'not_found', message: 'Client not found' } } });
  await userEvent.click(within(row).getByRole('button', { name: 'Speichern' }));
  expect(await within(row).findByText('Client not found')).toBeInTheDocument();
  await userEvent.click(within(row).getByRole('button', { name: 'Abbrechen' }));
  expect(within(row).queryByLabelText('Neues Projektkürzel')).not.toBeInTheDocument();
  expect(within(row).getByRole('button', { name: 'Bearbeiten' })).toBeInTheDocument();
});

test('an invalid key in the editor shows the hint and saves nothing', async () => {
  render(<Projects onBack={() => {}} />);
  const row = (await screen.findByText('Website')).closest('li') as HTMLElement;
  await userEvent.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
  const key = within(row).getByLabelText('Neues Projektkürzel');
  await userEvent.clear(key);
  await userEvent.type(key, '1!');
  await userEvent.click(within(row).getByRole('button', { name: 'Speichern' }));
  expect(within(row).getByText('2 bis 32 Buchstaben, Ziffern oder Bindestriche, beginnend mit einem Buchstaben')).toHaveClass('text-red-600');
  expect(mocked.patch).not.toHaveBeenCalled();
});

test('a client shows where it is booked', async () => {
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  const group = within(screen.getByTestId('client-header-c1')).getByRole('group', { name: 'Gebucht in' });
  expect(within(group).getByRole('button', { name: 'VTT' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(group).getByRole('button', { name: 'Tempo' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Keine Buchungsvorschläge in VTT Desktop, gebucht wird in Tempo.')).not.toBeInTheDocument();
});

test('switching a client to Tempo saves booked_in', async () => {
  mocked.patch.mockResolvedValue({ data: {} });
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  const group = within(screen.getByTestId('client-header-c1')).getByRole('group', { name: 'Gebucht in' });
  await userEvent.click(within(group).getByRole('button', { name: 'Tempo' }));
  expect(mocked.patch).toHaveBeenCalledWith('/api/clients/c1', { booked_in: 'TEMPO' });
  await waitFor(() => expect(mocked.get.mock.calls.filter(([url]) => url === '/api/catalog')).toHaveLength(2));
  // the active button does not save again
  mocked.patch.mockClear();
  await userEvent.click(within(group).getByRole('button', { name: 'VTT' }));
  expect(mocked.patch).not.toHaveBeenCalled();
});

test('a Tempo client shows the hint', async () => {
  const base = mocked.get.getMockImplementation()!;
  mocked.get.mockImplementation(async (url: string, cfg?: AxiosRequestConfig) => {
    if (url === '/api/catalog') return { data: { ...catalog, clients: [{ ...catalog.clients[0], booked_in: 'TEMPO' }] } };
    return base(url, cfg);
  });
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  const header = screen.getByTestId('client-header-c1');
  expect(within(header).getByText('Keine Buchungsvorschläge in VTT Desktop, gebucht wird in Tempo.')).toBeInTheDocument();
  const group = within(header).getByRole('group', { name: 'Gebucht in' });
  expect(within(group).getByRole('button', { name: 'Tempo' })).toHaveAttribute('aria-pressed', 'true');
});

test('a failed switch shows the error at the client', async () => {
  mocked.patch.mockRejectedValue({ response: { status: 500, data: { message: 'boom' } } });
  render(<Projects onBack={() => {}} />);
  await screen.findByText('Website');
  const header = screen.getByTestId('client-header-c1');
  await userEvent.click(within(header).getByRole('button', { name: 'Tempo' }));
  expect(await within(header).findByText('boom')).toBeInTheDocument();
  expect(within(header).getByRole('button', { name: 'VTT' })).toHaveAttribute('aria-pressed', 'true');

  mocked.patch.mockRejectedValue({});
  await userEvent.click(within(header).getByRole('button', { name: 'Tempo' }));
  expect(await within(header).findByText('Die Einstellung konnte nicht gespeichert werden.')).toBeInTheDocument();
});

test('a direct client assignment does not invent a project or save before confirmation', async () => {
  mocked.put.mockResolvedValue({ data: {} });
  render(<Projects onBack={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Import-Zuordnung' }));
  const save = await screen.findByLabelText('Regel für Intranet speichern');
  expect(save).toBeDisabled();
  expect(screen.getByLabelText('Projekt für Intranet')).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText('Kunde für Intranet'), 'c1');
  expect(screen.getByLabelText('Projekt für Intranet')).toHaveValue('');
  expect(mocked.put).not.toHaveBeenCalled();
  await userEvent.click(save);
  expect(mocked.put).toHaveBeenCalledWith('/api/import-mapping/rules',
    { source: 'TOGGL', match_value: 'Intranet', client_id: 'c1' });
});

test('editing a rule resets the project on customer change and replaces it in one request', async () => {
  const base = mocked.get.getMockImplementation()!;
  mocked.get.mockImplementation(async (url: string, cfg?: AxiosRequestConfig) => {
    if (url === '/api/catalog') return { data: { ...catalog, clients: [
      ...catalog.clients, { id: 'c2', name: 'Beta', archived: false, booked_in: 'VTT' },
    ] } };
    if (url === '/api/import-mapping/rules') return { data: [
      { id: 'r1', source: 'TEMPO', match_value: 'WORK', project_id: 'p1' },
    ] };
    return base(url, cfg);
  });
  mocked.put.mockResolvedValue({ data: {} });
  render(<Projects onBack={() => {}} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Import-Zuordnung' }));
  await userEvent.click(await screen.findByLabelText('Regel WORK bearbeiten'));
  const project = screen.getByLabelText('Projekt für WORK');
  expect(project).toHaveValue('p1');
  await userEvent.selectOptions(screen.getByLabelText('Kunde für WORK'), 'c2');
  expect(project).toHaveValue('');
  expect(within(project).getAllByRole('option')).toHaveLength(1);
  await userEvent.click(screen.getByLabelText('Regel für WORK speichern'));
  expect(mocked.put).toHaveBeenCalledWith('/api/import-mapping/rules',
    { source: 'TEMPO', match_value: 'WORK', client_id: 'c2' });
  expect(mocked.delete).not.toHaveBeenCalled();
});
