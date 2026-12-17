# Dashboard aufräumen: Umsetzungsplan

> **Für ausführende Agenten:** Jede Aufgabe wird einzeln per `codex exec` vergeben und danach von Claude geprüft und committet. Der Ausführende liest zuerst die Spec und den Abschnitt „Globale Vorgaben“, dann nur seine Aufgabe. Schritte haben Checkboxen (`- [ ]`).

**Ziel:** VTT Desktop wird im Dashboard eine Quelle wie Toggl: eine Ansicht, fünf Quellen-Pills, die Tabelle im alten Zuschnitt und Client-Zeiten als normale Zeilen.

**Architektur:** Der Server bleibt unverändert. Das Frontend wandelt jede Messungszeile aus `/api/vtt/measurements` direkt nach dem Laden in einen Eintrag um und führt sie mit den Einträgen aus `/api/stats` zu einer Liste zusammen. Kacheln, Chart, Tabelle und Export arbeiten nur noch mit dieser einen Liste. Alles, was „gebucht“ und „gemessen“ unterscheidet, entfällt.

**Technik:** React 19, TypeScript (strict), Vite, Tailwind, Recharts, date-fns und date-fns-tz, vitest mit Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-17-dashboard-aufraeumen-design.md`

## Globale Vorgaben

- Geändert wird nur unter `frontend/`. Backend, Datenbank, CLI und der Client bleiben unberührt.
- Ausgangspunkt ist der Branch `dashboard-aufraeumen`. Referenz für Pills und Tabelle ist der Stand vor dem Umbau: `git show b7e9068:frontend/src/components/AuthenticatedApp.tsx` und `git show b7e9068:frontend/src/components/SourceFilterToggle.tsx`.
- `.env`-Dateien weder lesen noch ändern. Kein `git stash`, kein Push, kein Deploy.
- Der Ausführende committet nicht. Er meldet am Ende geänderte, neue und gelöschte Dateien sowie die Ausgabe der Prüfbefehle.
- Keine neuen Abhängigkeiten.
- UI-Texte deutsch mit echten Umlauten (ä, ö, ü, ß). Code-Kommentare englisch wie im Bestand. Keine Gedankenstriche (`—`, `–`) in Texten und Kommentaren.
- Im Dashboard kommt nirgends mehr „gebucht“, „gemessen“, „Buchung“ oder „Messung“ als Unterscheidung vor.
- Pro Tabellenzelle eine Textzeile. Keine Unterzeilen, Aufklapper, Banner oder Schloss-Symbole.
- Prüfbefehle, immer im Ordner `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`. Alle drei sind vor Aufgabe 1 fehlerfrei (17 Testdateien, 102 Tests) und müssen es nach jeder Aufgabe sein.

## Prüfschwerpunkte

Fälle, die die Spec nahelegt und die leicht durchrutschen. Jeder ist einer Aufgabe als Test zugeordnet.

1. **Ein Abruf scheitert, der andere nicht.** Fällt `/api/stats` aus, bleiben Client-Einträge sichtbar; fällt der Messungs-Abruf aus, bleiben die übrigen Einträge und der letzte gute Client-Stand sichtbar. (Aufgabe 1 und 2)
2. **Zeitzonenwechsel im Kopfbereich.** Client-Einträge der alten Zeitzone verschwinden sofort und erscheinen erst mit der Antwort für die neue Zeitzone wieder, nie an falschen Tagen. (Aufgabe 2)
3. **Timer über Mitternacht.** Zwei Einträge mit verschiedenen IDs, jeder an seinem Tag; die Tagesauswahl im Chart zeigt nur den Anteil dieses Tages. (Aufgabe 1 und 3)
4. **30-Sekunden-Abruf ohne Änderung.** Eine 304-Antwort darf die Liste nicht neu aufbauen und weder Auswahl noch Sortierung der Tabelle zurücksetzen. (Aufgabe 2 und 3)
5. **`DESKTOP`-Zeilen aus `/api/stats` und Aktionen auf Client-Zeilen.** Solche Zeilen zählen nie doppelt; für IDs mit Präfix `desktop:` gibt es nie Bearbeiten, Löschen oder Mehrfachauswahl. (Aufgabe 1 und 3)

## Dateien im Überblick

| Datei | Rolle nach dem Umbau |
| --- | --- |
| `src/lib/desktop-entries.ts` (neu) | Messung zu Eintrag, Zusammenführen beider Listen |
| `src/lib/measurements.ts` | Nur noch der Typ `Measurement` |
| `src/lib/dashboard-data.ts` | Kennzahlen über eine Liste, ohne Messungs-Sonderweg |
| `src/lib/csv-export.ts` | CSV, dazu `exportSource` für die Spalte „Quelle“ |
| `src/components/ClientSyncHint.tsx` (neu) | Kleiner Sync-Hinweis |
| `src/components/DashboardTable.tsx` | Tabelle im alten Zuschnitt über eine Liste |
| `src/components/SourceFilterToggle.tsx` | Fünf Pills ohne Menü |
| `src/components/DashboardChart.tsx` | Eine Reihe „VTT Desktop“ |
| `src/components/AuthenticatedApp.tsx` | Eine Ansicht, Filterzeile, Verdrahtung |
| Gelöscht | `src/lib/dashboard-table.ts`, `src/components/VttMeasurements.tsx`, `src/components/MeasurementDetails.tsx`, `src/components/__tests__/VttMeasurements.test.tsx`, `src/components/__tests__/VttRefresh.test.tsx` |

Alle Pfade in den Aufgaben sind relativ zu `frontend/`.

---

### Aufgabe 1: Messung zu Eintrag

**Dateien:**
- Neu: `src/lib/desktop-entries.ts`
- Ändern: `src/lib/dashboard-data.ts` (nur das Feld unten)
- Test: `src/lib/__tests__/desktop-entries.test.ts`

**Schnittstellen:**
- Nutzt: `Measurement` aus `src/lib/measurements.ts`, `TimeEntry`, `ParsedTimeEntry`, `parseTimeEntries` aus `src/lib/dashboard-data.ts`, `fromZonedTime` aus `date-fns-tz`.
- Liefert:
  - `TimeEntry` bekommt das optionale Feld `desktopActor?: 'human' | 'agent'`.
  - `measurementEntries(rows: readonly Measurement[], timezone: string): ParsedTimeEntry[]`
  - `combineEntries(ledger: readonly TimeEntry[], rows: readonly Measurement[], timezone: string): ParsedTimeEntry[]`

Feldbelegung je Messungszeile (eine Zeile ist eine Sitzung an einem Kalendertag):

| Feld | Wert |
| --- | --- |
| `id` | `` `desktop:${row.id}:${row.day}` `` |
| `source` | `'DESKTOP'` |
| `project`, `projectKey`, `client` | unverändert aus der Zeile |
| `description` | `[row.ticket, row.title].filter(Boolean).join(' ')` |
| `duration` | `row.ms / 3_600_000` |
| `desktopActor` | `row.actor` |
| `dateMs`, `createdAtMs` | `row.intervals[0]?.start`; ohne Intervall 12:00 Uhr von `row.day` in `timezone` |
| `date`, `createdAt` | ISO-Text von `dateMs` |
| `externalId`, `externalIdNum` | `null`, `NaN` |
| `localDateKey` | `row.day`, direkt gesetzt und nicht aus `date` berechnet |

Zeilen mit `ms <= 0` werden ausgelassen. `combineEntries` verwirft Ledger-Zeilen mit `source === 'DESKTOP'`, parst den Rest mit `parseTimeEntries(…, timezone)` und hängt `measurementEntries` an.

- [ ] **Schritt 1: Tests schreiben, die scheitern**

```ts
const start = Date.parse('2026-12-15T15:00:00Z'); // 16.12. 00:00 in Asia/Seoul
const row: Measurement = { day: '2026-12-16', id: 's1', actor: 'human', client: 'schubwerk',
  project: 'TALENTUS', projectKey: 'WEKA', ticket: 'WEKA-300', title: 'FFD Anpassungen',
  ms: 5_184_000, intervals: [{ start, end: start + 5_184_000 }] };
const iso = '2026-12-15T15:00:00.000Z';
const toggl: TimeEntry = { id: 't1', source: 'TOGGL', project: 'forHim', description: 'Tickets bearbeiten',
  duration: 2, date: iso, createdAt: iso, externalId: null };

test('a measurement row becomes one plain entry', () => {
  expect(measurementEntries([row], 'Asia/Seoul')).toEqual([{
    id: 'desktop:s1:2026-12-16', source: 'DESKTOP', project: 'TALENTUS', projectKey: 'WEKA',
    client: 'schubwerk', description: 'WEKA-300 FFD Anpassungen', duration: 1.44, desktopActor: 'human',
    date: iso, createdAt: iso, externalId: null, dateMs: start, createdAtMs: start,
    externalIdNum: NaN, localDateKey: '2026-12-16' }]);
});
test('the description leaves out empty parts', () => {
  const text = (ticket: string, title: string) => measurementEntries([{ ...row, ticket, title }], 'Asia/Seoul')[0].description;
  expect([text('', 'FFD'), text('WEKA-300', ''), text('', '')]).toEqual(['FFD', 'WEKA-300', '']);
});
test('agent rows keep their actor', () => {
  expect(measurementEntries([{ ...row, actor: 'agent' }], 'Asia/Seoul')[0].desktopActor).toBe('agent');
});
test('a row without intervals sits at noon of its day in the selected zone', () => {
  expect(measurementEntries([{ ...row, intervals: [] }], 'Asia/Seoul')[0])
    .toMatchObject({ date: '2026-12-16T03:00:00.000Z', localDateKey: '2026-12-16' });
});
test('a session across midnight gives one entry per day with its own id', () => {
  const next = { ...row, day: '2026-12-17', ms: 600_000, intervals: [{ start: start + 86_400_000, end: start + 87_000_000 }] };
  expect(measurementEntries([row, next], 'Asia/Seoul').map(e => [e.id, e.localDateKey])).toEqual([
    ['desktop:s1:2026-12-16', '2026-12-16'], ['desktop:s1:2026-12-17', '2026-12-17']]);
});
test('rows without time are left out', () => {
  expect(measurementEntries([{ ...row, ms: 0, intervals: [] }], 'Asia/Seoul')).toEqual([]);
});
test('combineEntries drops DESKTOP ledger rows and keeps everything else', () => {
  const ids = combineEntries([toggl, { ...toggl, id: 'd1', source: 'DESKTOP' }], [row], 'Asia/Seoul').map(e => e.id);
  expect(ids).toEqual(['t1', 'desktop:s1:2026-12-16']);
});
test('client entries survive an empty ledger and the ledger survives an empty feed', () => {
  expect(combineEntries([], [row], 'Asia/Seoul')).toHaveLength(1);
  expect(combineEntries([toggl], [], 'Asia/Seoul').map(e => e.id)).toEqual(['t1']);
});
```

- [ ] **Schritt 2: `npm test -- desktop-entries` ausführen.** Erwartet: scheitert, weil das Modul fehlt.
- [ ] **Schritt 3: `desktopActor` in `TimeEntry` ergänzen und beide Funktionen in `src/lib/desktop-entries.ts` schreiben.**
- [ ] **Schritt 4: `npm test`, `npm run lint`, `npx tsc -b`.** Erwartet: alles fehlerfrei, 8 neue Tests.

---

### Aufgabe 2: Sync-Hinweis und Tests für den Abruf

**Dateien:**
- Neu: `src/components/ClientSyncHint.tsx`
- Test: `src/components/__tests__/ClientSyncHint.test.tsx`, `src/hooks/__tests__/useMeasurementFeed.test.tsx`

**Schnittstellen:**
- Nutzt: `useMeasurementFeed` aus `src/hooks/useMeasurementFeed.ts` (bleibt unverändert). Sein Rückgabewert: `{ feed?: { timezone, rows?, lastSync?, checkedAt?, failed? }, pending: boolean, refresh: () => void }`.
- Liefert: `ClientSyncHint({ sync, timezone }: { sync: ReturnType<typeof useMeasurementFeed>; timezone: string })`

Verhalten der Komponente: ein einzelner `<button type="button">` ohne Rahmen, `text-xs`, graue Nebenfarbe, davor das Symbol `RotateCw` (Größe 14), das bei `sync.pending` mit `motion-safe:animate-spin` dreht. `aria-busy={sync.pending}`. Klick ruft `sync.refresh()`.

| Zustand | Text | Farbe |
| --- | --- | --- |
| `feed.failed` | `Client-Sync fehlgeschlagen` | Amber (`text-amber-700 dark:text-amber-300`) |
| `feed.lastSync` vorhanden | `Client-Sync ` plus Abstand zu jetzt, siehe unten | grau |
| geladen, aber ohne `lastSync` | `Noch kein Client-Sync` | grau |
| noch keine Antwort | `Client-Sync` | grau |

Abstand in ganzen, abgerundeten Minuten `m` zwischen `Date.now()` und `lastSync`: unter 1 `gerade eben`; unter 60 `vor ${m} min`; unter 1440 `vor ${Math.floor(m / 60)} h`; sonst mit `d = Math.floor(m / 1440)` `vor 1 Tag` beziehungsweise `vor ${d} Tagen`. Die Kurzform ist so abgestimmt, deshalb kein `formatDistanceToNow`.

`title`: mit `lastSync` `Letzter Empfang vom Client: 16.12.2026, 10:23:45` (Datum und Uhrzeit in `timezone`, `de-DE`, 24 Stunden), sonst kein `title`. Die Komponente hat keinen eigenen Timer; sie zeichnet neu, wenn der Abruf alle 30 Sekunden antwortet (auch eine 304-Antwort setzt `checkedAt` neu).

- [ ] **Schritt 1: Tests für die Komponente schreiben** (`vi.useFakeTimers()`, Systemzeit `2026-12-16T01:25:45Z`, `lastSync = '2026-12-16T01:23:45.000Z'`, Zeitzone `Asia/Seoul`):
  - `shows the relative time of the last client sync`: Button heißt `Client-Sync vor 2 min`, `title` ist `Letzter Empfang vom Client: 16.12.2026, 10:23:45`.
  - `shortens older syncs`: Systemzeit 20 Sekunden nach `lastSync` ergibt `Client-Sync gerade eben`, 66 Minuten danach `Client-Sync vor 1 h`, 24 Stunden danach `Client-Sync vor 1 Tag`, 49 Stunden danach `Client-Sync vor 2 Tagen`.
  - `says so when the client never synced`: `feed = { timezone, rows: [], checkedAt: new Date() }` ergibt `Noch kein Client-Sync`.
  - `turns into a warning when the poll failed`: `feed.failed = true` ergibt `Client-Sync fehlgeschlagen`.
  - `a click reloads and shows progress`: Klick ruft `refresh` einmal; mit `pending: true` ist `aria-busy="true"`.
- [ ] **Schritt 2: Tests für den Abruf schreiben.** Die vier Tests aus `src/components/__tests__/VttRefresh.test.tsx` werden auf dieses Gerüst übertragen (dieselben Mocks, Zeiten und Antworten, Systemzeit `2026-12-16T02:30:00Z`; die alte Datei bleibt in dieser Aufgabe noch bestehen):

```tsx
function Harness({ timezone = 'Asia/Seoul' }: { timezone?: string }) {
  const sync = useMeasurementFeed(timezone);
  seen.push(sync.feed?.rows);
  return <><ClientSyncHint sync={sync} timezone={timezone} />
    <ul>{sync.feed?.rows?.map(r => <li key={r.id}>{r.title}</li>)}</ul></>;
}
```

  - `polls every 30 s with the validator and keeps rows on 304`: nach dem ersten Laden heißt der Hinweis `Client-Sync vor 1 h`; zweiter Aufruf erst nach 30 000 ms, mit `{ 'If-None-Match': 'first' }`; `First task` bleibt sichtbar; **die Zeilen sind nach der 304-Antwort dasselbe Array wie davor** (`expect(seen.at(-1)).toBe(rowsBefore)`); nach weiteren 30 000 ms erscheint `New task`; nach `unmount()` gibt es keine weiteren Aufrufe.
  - `hidden tabs pause polling and refresh on return`: Ablauf und Zählungen wie im alten Test.
  - `cancels an in-flight read when hidden and ignores the late answer`: während der ersten Anfrage ist `aria-busy="true"`; beim Verstecken ist das Signal abgebrochen; nach der Rückkehr und der verspäteten ersten Antwort heißt der Hinweis `Noch kein Client-Sync` und `First task` steht nicht in der Liste.
  - `a failed poll keeps the last rows, a manual retry recovers, a new time zone starts clean`: nach dem Fehler ist `First task` noch sichtbar und der Hinweis heißt `Client-Sync fehlgeschlagen`; ein Klick auf den Hinweis lädt neu und der Hinweis heißt wieder `Client-Sync vor 1 h`; direkt nach `rerender(<Harness timezone="UTC" />)` ist die Liste leer, und der vierte Aufruf hat keinen `If-None-Match`.
- [ ] **Schritt 3: `npm test -- ClientSyncHint useMeasurementFeed`.** Erwartet: scheitert, weil die Komponente fehlt.
- [ ] **Schritt 4: `ClientSyncHint` schreiben.**
- [ ] **Schritt 5: `npm test`, `npm run lint`, `npx tsc -b`.** Erwartet: alles fehlerfrei.

---

### Aufgabe 3: Tabelle im alten Zuschnitt

**Dateien:**
- Ändern: `src/components/DashboardTable.tsx`, `src/components/SourceBadge.tsx`, `src/components/ProjectCell.tsx`, `src/lib/dashboard-data.ts` (`SortKey`, `sortAndFilterTableEntries`), `src/components/AuthenticatedApp.tsx` (nur der Aufruf von `DashboardTable`)
- Löschen: `src/lib/dashboard-table.ts`
- Test: `src/components/__tests__/DashboardTable.test.tsx` (neu schreiben), `src/components/__tests__/SourceBadge.test.tsx` (ergänzen)

**Schnittstellen:**
- Nutzt: `desktopActor` und `measurementEntries` (für Testdaten) aus Aufgabe 1, `isLockedSource` aus `src/lib/sources.ts`.
- Liefert:
  - `DashboardTable` mit den Props `entries: ParsedTimeEntry[]`, `day: string | null`, `timezone: string`, `jiraBaseUrl: string | null`, `onClearDay`, `onEdit`, `onDelete`, `onDeleteSelected`. Die Prop `measurements` entfällt.
  - `SourceBadge({ source, actor }: { source: string; actor?: 'human' | 'agent' })`: bei `DESKTOP` und `actor === 'agent'` der Text `VTT Desktop · Agent`, sonst wie bisher.
  - `ProjectCell` bekommt die optionale Prop `label?: string`. Ohne Jira-Schlüssel zeigt die Zelle `label ?? project`. Bei Tempo mit erkanntem Jira-Schlüssel bleibt der Schlüssel-Link, und `label` ersetzt den Resttext dahinter (`WORK-13 - Shop` statt `WORK-13 - Original`), alles in einer Zeile.
  - `SortKey = 'date' | 'source' | 'project' | 'description' | 'duration'` (ohne `'client'`).

Vorgaben für die Tabelle:

- Spalten: Checkbox, Datum, Quelle, Projekt, Beschreibung, Dauer, Aktionen. Keine Spalte „Kunde“.
- Überschrift `Alle Einträge im Zeitraum`, bei gewähltem Tag `Details für TT.MM.JJJJ` mit dem Knopf `Auswahl aufheben`.
- Zeilen über `sortAndFilterTableEntries(entries, day, sort)`, Standard Datum absteigend. Ein Klick auf eine andere Spalte sortiert aufsteigend, ein zweiter Klick absteigend (wie im Bestand).
- Die Auswahl bleibt wie im Bestand als Menge von IDs im Zustand der Tabelle und wird bei neuen `entries` nicht zurückgesetzt.
- Zeilen mit `isLockedSource(entry.source)`: keine Checkbox, Aktionen-Zelle leer, kein Symbol.
- Übrige Zeilen: Checkbox, Bearbeiten und Löschen wie im Bestand (`title="Bearbeiten"`, `title="Löschen"`). Kopf-Checkbox mit `aria-label="Alle bearbeitbaren Einträge auswählen"`, bei Auswahl im Kopf der Knopf `n löschen`.
- Projekt: `<ProjectCell project={entry.project} label={entry.catalogProject || undefined} …/>`. Ohne Katalog-Projekt steht also der Projekttext des Eintrags da, nie „Ohne Projekt“.
- Beschreibung einzeilig mit `truncate` und dem vollen Text im `title`.
- Dauer `entry.duration.toFixed(2) + ' h'`, rechtsbündig, Monospace.
- Fußzeile nur `Gesamt:` und die Summe der angezeigten Zeilen mit zwei Nachkommastellen und ` h`.
- Leer: `Keine Einträge im gewählten Zeitraum.` beziehungsweise `Keine Einträge an diesem Tag.`
- Entfernt: Gruppierung, Überschneidungs-Hinweise, Aufklapper, Unterzeilen, zweite Zeitangabe, Hinweistext unter der Überschrift, Schloss-Symbole, die Zeile `MeasuredRow`.

Hinweis: Bis Aufgabe 4 fehlen Client-Zeiten in der Tabelle, weil die Liste erst dort zusammengeführt wird. Das ist auf dem Branch in Ordnung.

- [ ] **Schritt 1: Tests neu schreiben.** Testdaten: ein zugeordneter Tempo-Eintrag `{ id: 'same', source: 'TEMPO', project: 'WORK-13 - Original', catalogProject: 'Shop', projectKey: 'WORK', client: 'Example', description: 'Booked in Jira', duration: 2 }` am 16.12., derselbe am 15.12. mit `id: 'other-day'` und `duration: 3`, dazu `measurementEntries` aus einer menschlichen Zeile (1 h, Ticket `WORK-14`, Titel `Review`) und einer Agenten-Zeile (0,5 h) am 16.12., Zeitzone `UTC`.
  - `client entries are plain read-only rows`: mit `day="2026-12-16"` drei Zeilen; kein Spaltenkopf `Kunde`; eine Zeile enthält `VTT Desktop · Agent`; in den beiden Client-Zeilen gibt es weder Checkbox noch `Bearbeiten` noch `Löschen`; die Fußzeile enthält `Gesamt:` und `3.50 h`; der Link `WORK-13` zeigt auf `https://example.test/browse/WORK-13` und steht in derselben Zelle wie `Shop`, der Text `Original` kommt nicht vor; `Alle bearbeitbaren Einträge auswählen` und danach `1 löschen` ruft `onDeleteSelected(['same'])`; `Auswahl aufheben` ruft `onClearDay`.
  - `nothing of the booked and measured split is left`: kein Text, der auf `/Gruppiert|Einzeln|Überschneidung|gemessen|gebucht|Messung/i` passt, kein `details`-Element, kein Element mit `aria-label` `Nur lesen` oder `Geschützt`.
  - `sorting covers all rows`: ohne Tag vier Zeilen; Klick auf `Dauer` stellt die Agenten-Zeile (0.50 h) nach oben; es gibt keinen Knopf `Kunde`.
  - `a poll with the same rows keeps selection and sort`: Zeile `same` auswählen, dann `rerender` mit einem neuen Array derselben Einträge; `1 löschen` ist weiter sichtbar.
  - `headline and empty state`: ohne Tag `Alle Einträge im Zeitraum`; mit `entries={[]}` `Keine Einträge im gewählten Zeitraum.`
  - In `SourceBadge.test.tsx`: `marks agent timers` erwartet `VTT Desktop · Agent` für `source="DESKTOP" actor="agent"` und `VTT Desktop` ohne `actor`.
- [ ] **Schritt 2: `npm test -- DashboardTable SourceBadge`.** Erwartet: scheitert.
- [ ] **Schritt 3: Umbauen.** `DashboardTable.tsx` wie oben; `SourceBadge` und `ProjectCell` erweitern; `'client'` aus `SortKey` und aus `sortAndFilterTableEntries` entfernen; `src/lib/dashboard-table.ts` löschen; in `AuthenticatedApp.tsx` die Prop `measurements` beim Aufruf von `DashboardTable` streichen.
- [ ] **Schritt 4: `npm test`, `npm run lint`, `npx tsc -b`.** Erwartet: alles fehlerfrei.

---

### Aufgabe 4: Eine Liste, eine Ansicht

**Dateien:**
- Ändern: `src/lib/dashboard-data.ts`, `src/lib/measurements.ts`, `src/components/DashboardChart.tsx`, `src/components/AuthenticatedApp.tsx`
- Löschen: `src/components/VttMeasurements.tsx`, `src/components/__tests__/VttMeasurements.test.tsx`, `src/components/__tests__/VttRefresh.test.tsx`
- Test: `src/lib/__tests__/overview.test.ts` (neu schreiben), `src/lib/__tests__/dashboard-data.test.ts` (anpassen)

**Schnittstellen:**
- Nutzt: `combineEntries` und `measurementEntries` aus Aufgabe 1.
- Liefert:
  - `buildDashboardMetrics(rawEntries, dateRange, datePreset, excludedSources, filter, timezone, now?)` ohne achten Parameter. `DashboardMetrics` ohne `measured`.
  - `DailyStats` ohne `desktopPersonalHours`, `desktopAgentHours`, `desktopMixedHours`. `desktopHours` bleibt.
  - `TimeEntry` ohne `desktopAgentMs`, `desktopMixed`, `desktopClaims`.

Vorgaben:

- `dashboard-data.ts`: Der Block, der Messungen getrennt einrechnet, entfällt ersatzlos. Client-Einträge laufen wie jede andere Quelle durch die eine Schleife.
- `measurements.ts`: `unbookedMeasurements` und `measurementChart` entfernen.
- `DashboardChart.tsx`: genau ein `<Bar>` für `DESKTOP` mit `name="VTT Desktop"`, `dataKey="desktopHours"`, Farbe `#06b6d4`, Ecken über `barRadius('DESKTOP')`, Deckkraft je Tag wie bei den anderen Quellen. Die Reihen `VTT · Agent` und `VTT · Gemischt`, das Streifenmuster und der Sonderfall in der Legende entfallen; die Legende zeigt `VTT Desktop n%` über `sourcePercentages`.
- `AuthenticatedApp.tsx`:
  - Zustand `view` samt `overview` und `measurements` entfernen, ebenso die Knopfgruppe „Datenansicht“, den Zweig mit `VttMeasurements` und alle Bedingungen `!measurements &&`.
  - `const showDesktop = !excludedSources.includes('DESKTOP')`; der Abruf läuft mit `useMeasurementFeed(timezone, showDesktop && currentView === 'dashboard')`. Beides wandert vor die Berechnung von `entries` (heute Zeile 194).
  - `const entries = useMemo(() => combineEntries(rawEntries, sync.feed?.rows ?? [], timezone), [rawEntries, sync.feed?.rows, timezone])`. Nicht auf `ledgerState` warten. Der Hook liefert bei ausgeblendeter Quelle und bei anderer Zeitzone kein `feed`, die Client-Einträge fallen dann von selbst weg.
  - Kacheln ohne `detail`: `hoursToday`, `totalHoursFiltered`, `filteredEntries.length`, `hoursThisWeek` direkt aus `buildDashboardMetrics`.
  - `catalogOptions(entries, catalogFilter.client)` und `calculateSourcePercentages(filteredEntries)`.
  - Untertitel des Charts ohne den Zusatz zu Buchungen und Messungen.
  - Den Hinweis zur nicht zuordenbaren Teilbuchung entfernen. Der Fehlertext bei gescheitertem `/api/stats` lautet `Einträge konnten nicht aktualisiert werden. Die angezeigten Werte sind unvollständig.`
  - Die Zeile mit `MeasurementStatus` bleibt in dieser Aufgabe stehen, gezeigt bei `showDesktop`.

- [ ] **Schritt 1: `overview.test.ts` neu schreiben.** Hilfsfunktion `run(rows, excluded = [], filter = allCatalog, ledger = [toggl])`, die `buildDashboardMetrics(combineEntries(ledger, rows, 'Asia/Seoul'), range, 'CUSTOM', excluded, filter, 'Asia/Seoul', now)` aufruft. Tag 16.12.2026, `toggl` mit 2 h, `row` mit 1 h, `agent` mit 0,5 h, `now` innerhalb dieses Tages.
  - `client time counts like any other source`: `chartData` passt auf `[{ dateStr: '2026-12-16', totalHours: 3.5, togglHours: 2, desktopHours: 1.5 }]`; `totalHoursFiltered` 3.5; `filteredEntries` hat 3 Einträge; `hoursToday` 3.5.
  - `hiding VTT Desktop removes it everywhere`: mit `['DESKTOP']` sind `totalHoursFiltered` 2, `chartData[0].desktopHours` 0 und alle `filteredEntries` von `TOGGL`.
  - `showing only VTT Desktop leaves just client entries`: mit `['TOGGL', 'TEMPO', 'CLOCKIFY', 'MANUAL']` ist `totalHoursFiltered` 1.5.
  - `parallel timers each count in full`: zwei Zeilen mit demselben Intervall von je 1 h ergeben zusammen mit `toggl` 4 h.
  - `client and project filters apply to client entries`: aus dem bisherigen Test `a customer and project constrain KPIs…` übernommen, mit `filteredEntries` statt `measured.rows`.
  - `comparisons include client time of the comparison period`: aus dem bisherigen Vergleichstest übernommen.
  - `the selected zone decides the day on a month boundary`: aus dem bisherigen Test übernommen.
  - Die bisherigen Tests zu verknüpften Buchungen, Teilbuchungen und nicht eindeutigen Korrekturen entfallen.
- [ ] **Schritt 2: `dashboard-data.test.ts` anpassen** (keine entfernten Felder mehr, kein `measured`).
- [ ] **Schritt 3: `npm test -- overview dashboard-data`.** Erwartet: scheitert.
- [ ] **Schritt 4: Umbauen wie oben und die drei Dateien löschen.**
- [ ] **Schritt 5: `npm test`, `npm run lint`, `npx tsc -b`.** Erwartet: alles fehlerfrei. Zusätzlich darf `grep -rnE "unbookedMeasurements|measurementChart|desktopClaims|desktopMixed|desktopAgentMs|VttMeasurements" src` nichts finden.

---

### Aufgabe 5: Filterzeile mit Pills und Sync-Hinweis

**Dateien:**
- Ändern: `src/components/SourceFilterToggle.tsx`, `src/components/AuthenticatedApp.tsx` (Block „CONTROLS“), `src/index.css`, `src/lib/measurements.ts`
- Löschen: `src/components/MeasurementDetails.tsx`
- Test: `src/components/__tests__/SourceFilterToggle.test.tsx` (neu schreiben)

**Schnittstellen:**
- Nutzt: `ClientSyncHint` aus Aufgabe 2.
- Liefert: `SourceFilterToggle({ value, onChange })` mit unveränderten Props (`value` sind die ausgeblendeten Quellen).

Vorgaben:

- `SourceFilterToggle`: Aufbau und Klassen wie in `b7e9068` (Filter-Symbol, dann die Gruppe mit einem Knopf je Quelle, `aria-pressed`, ausgeblendet durchgestrichen). Fünf Quellen in dieser Reihenfolge: Toggl, Tempo, Clockify, Manual, VTT Desktop. Die Farben der fünften Pill stehen schon im Bestand (Cyan). Kein Menü, kein Knopf „Quellen n/5“. Die Gruppe darf umbrechen (`flex-wrap`, Höhe nicht fest).
- Filterzeile in `AuthenticatedApp.tsx`, in dieser Reihenfolge: Zeitraum-Auswahl, `SourceFilterToggle`, Kunden-Filter, Projekt-Filter, Reset, und ganz rechts (`ml-auto`) `ClientSyncHint`, nur wenn `showDesktop`. Eine umbrechende Zeile wie in `b7e9068` (`flex flex-wrap items-center`). Die eigene Zeile mit `MeasurementStatus` entfällt.
- Reset bleibt wie im Bestand (immer sichtbar, ohne Wirkung deaktiviert) und setzt Quellen, Kunde, Projekt, Zeitraum und Tagesauswahl zurück.
- Aufklapplisten dürfen nie aus dem Fenster ragen, egal wie die Zeile umbricht. Dafür stehen Kunden- und Projekt-Filter gemeinsam in einer Gruppe, die mindestens 20rem breit ist und unterhalb von 41rem Containerbreite die ganze Zeile einnimmt (zwei gleich breite Spalten). Die Kunden-Liste klappt immer linksbündig auf, die Projekt-Liste immer rechtsbündig; beide sind höchstens so breit wie der Container (`100cqw`). Der Kalender klappt immer linksbündig auf.
- In `index.css` bleiben nur Regeln, die dieser Aufbau braucht. Alles zu `.dashboard-toolbar`, `.dashboard-navigation`, `.source-options` und zur Knopfgruppe „Datenansicht“ entfällt.
- `measurements.ts` enthält danach nur noch den Typ `Measurement`.

- [ ] **Schritt 1: Test neu schreiben.**
  - `five pills toggle their source without a menu`: mit `value={[]}` sind die Knöpfe `Toggl`, `Tempo`, `Clockify`, `Manual`, `VTT Desktop` sofort sichtbar und haben `aria-pressed="true"`; es gibt keinen Knopf, der auf `/Quellen/` passt; Klick auf `VTT Desktop` ruft `onChange(['DESKTOP'])`; mit `value={['DESKTOP']}` hat der Knopf `aria-pressed="false"` und ein Klick ruft `onChange([])`.
- [ ] **Schritt 2: `npm test -- SourceFilterToggle`.** Erwartet: scheitert.
- [ ] **Schritt 3: Umbauen wie oben, `MeasurementDetails.tsx` löschen, `measurements.ts` und `index.css` aufräumen.**
- [ ] **Schritt 4: `npm test`, `npm run lint`, `npx tsc -b`.** Erwartet: alles fehlerfrei. Zusätzlich darf `grep -rnE "MeasurementStatus|MeasurementDetails|summarizeDays|periodFormatter|dashboard-toolbar" src` nichts finden.

---

### Aufgabe 6: Export mit Client-Einträgen

**Dateien:**
- Ändern: `src/lib/csv-export.ts`, `src/components/AuthenticatedApp.tsx` (`handleExportPDF`)
- Test: `src/lib/__tests__/csv-export.test.ts` (neu)

**Schnittstellen:**
- Liefert: `exportSource(entry: { source: string; desktopActor?: 'human' | 'agent' }): string`. Ergebnis `DESKTOP (Agent)` bei `source === 'DESKTOP'` und `desktopActor === 'agent'`, sonst `entry.source`.

Vorgaben: Die Spalte `Quelle` im CSV und das Feld `source` in der PDF-Anfrage nutzen `exportSource`. `totalHours` in der PDF-Anfrage bleibt `totalHoursFiltered` und enthält seit Aufgabe 4 die Client-Zeiten. Die Uhrzeit im Export ist der Zeitstempel des Eintrags, unverändert.

- [ ] **Schritt 1: Tests schreiben** (`export-to-csv` wird gemockt, sodass `generateCsv` die Zeilen an den Test übergibt und `download` nichts tut):
  - `exportSource marks agent timers only`: `DESKTOP` mit `agent` ergibt `DESKTOP (Agent)`, `DESKTOP` mit `human` und ohne Angabe ergibt `DESKTOP`, `TOGGL` ergibt `TOGGL`.
  - `the CSV contains client entries with their source`: `exportToCSV` mit einem Toggl-Eintrag und zwei Einträgen aus `measurementEntries` (Mensch 1,44 h, Agent 0,5 h) liefert drei Zeilen; die Agenten-Zeile hat `Quelle: 'DESKTOP (Agent)'`, `Stunden: '0.50'`, `Projekt: 'TALENTUS'` und die Beschreibung aus Ticket und Titel.
- [ ] **Schritt 2: `npm test -- csv-export`.** Erwartet: scheitert.
- [ ] **Schritt 3: `exportSource` schreiben und an beiden Stellen einsetzen.**
- [ ] **Schritt 4: `npm test`, `npm run lint`, `npx tsc -b`.** Erwartet: alles fehlerfrei.

---

## Abschluss (Claude und Viktor, nicht Codex)

- [ ] Nach jeder Aufgabe: Diff lesen, Prüfbefehle selbst ausführen, dann committen. Commit-Titel: Aufgabe 1 `feat(dashboard): turn client measurements into plain entries`, Aufgabe 2 `feat(dashboard): add the client sync hint`, Aufgabe 3 `feat(dashboard): restore the plain entries table`, Aufgabe 4 `feat(dashboard): one list and one view for all sources`, Aufgabe 5 `feat(dashboard): source pills and sync hint in the filter row`, Aufgabe 6 `feat(export): include client entries in CSV and PDF`.
- [ ] `npm test`, `npm run lint` und `npm run build` im Ordner `frontend/`.
- [ ] Unabhängige Durchsicht des gesamten Branch-Diffs gegen die Spec, einschließlich der Anti-Ziele.
- [ ] Sichtprüfung im Browser bei 375 px, 768 px und 1440 px Breite, hell und dunkel: Filterzeile bricht sauber um, Aufklapplisten und Kalender bleiben im Fenster.
- [ ] Abnahme von Hand nach Abschnitt „Tests und Abnahme“ der Spec: `BACKEND_URL=https://track.vihais.com npm run dev` im Ordner `frontend/`, Viktor meldet sich an, es wird nur gelesen. Erwartete Tagessummen für den 14., 15. und 16.12.2026: 7.80, 7.12 und 5.49.
- [ ] Merge nach `main` und Deploy erst nach Viktors ausdrücklichem Go.
