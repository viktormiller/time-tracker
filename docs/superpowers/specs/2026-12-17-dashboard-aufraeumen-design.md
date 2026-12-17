# Dashboard aufräumen: Client-Zeiten als normale Einträge

Stand: 17.12.2026. Status: von Viktor am 17.12.2026 freigegeben.

## Anlass

Seit der Anbindung von VTT Desktop (dem Client unter `vihais-time-tracker-client`) trennt das Dashboard „gebuchte“ Einträge von „gemessenen“ Zeiten. Daraus entstanden drei Ansichten (Übersicht, Buchungen, VTT-Messungen), Unterzeilen in der Tabelle, Schloss-Symbole, Überschneidungs-Banner und Zusatzzeilen in den Kacheln.

Viktor will das nicht. Er will auf einen Blick sehen, wie viele Stunden er an einem Tag insgesamt gearbeitet hat. Woher eine Zeit stammt, klärt er über den Quellen-Filter. Die Tabelle soll wieder zeigen, was gemacht wurde, und nicht mehr.

## Zielbild über dieses Vorhaben hinaus

Dieses Dokument beschreibt nur Vorhaben 1. Die Reihenfolge ist mit Viktor abgestimmt:

1. **Dashboard aufräumen** (dieses Dokument). Client-Einträge sind im Dashboard zunächst nur lesbar.
2. **Server als Wahrheit.** track.vihais.com wird maßgeblich für Client-Zeiten. Einträge im Dashboard bearbeiten, löschen, nachtragen und Timer im Browser starten, auch mobil. Braucht Umbau im Rust-Client.
3. **SchubWorx-Anbindung.** Offen. schubwerk arbeitet seit dem 14.12.2026 mit SchubWorx statt Jira/Tempo. SchubWorx hat eine REST-API (GET lesen, PUT schreiben), aber keinen Tracker.
4. **Tagesreview entfernen.** Die Freigabe-Strecke im Client (Review, Buchung, Claims) wurde nie benutzt und fällt später aus Client und Server weg.

Grundsätze, die für alle Vorhaben gelten:

- Der Client löst Toggl und Clockify ab. Toggl, Clockify und Tempo bleiben nur als Historie im Dashboard.
- Jede gestoppte Messung ist ein Eintrag und zählt sofort.
- Parallele Timer zählen jeweils voll, auch die von Agenten. Die Tagessumme ist die Summe aller Zeilen des Tages.

## Ziele

- Eine einzige Dashboard-Ansicht ohne Umschaltung.
- VTT Desktop ist eine Quelle wie Toggl: im Filter, im Chart, in den Kacheln, in der Tabelle und im Export.
- Die Tabelle hat wieder den Zuschnitt von vor dem Umbau (Commit `b7e9068`).
- Filter oben wirken auf Kacheln, Chart, Tabelle und Export gleichermaßen.

## Nicht-Ziele

- Keine Änderung an Backend, Datenbank oder Client.
- Client-Einträge im Dashboard bearbeiten oder löschen (Vorhaben 2).
- Laufende Timer anzeigen. Der Client lädt nur gestoppte Timer hoch, ein laufender Timer fehlt bis zum Stopp in „Stunden heute“ (Vorhaben 2).
- Client-Zeiten in Schätzungen und in der CLI-Zusammenfassung. Beide rechnen auf dem Server über `TimeEntry` und sehen Client-Zeiten weiter nicht (Vorhaben 2).
- SchubWorx-Anbindung, Abgleich mit Tempo, Entfernen der Review-Strecke im Backend.
- Änderungen an der Seite „Projekte“ und am Katalog-Mapping.

## Anti-Ziele

Auch wenn es technisch funktioniert, wäre das Ergebnis verfehlt, wenn:

- im Dashboard irgendwo noch zwischen „gebucht“ und „gemessen“ unterschieden wird,
- eine Tabellenzeile mehr als eine Textzeile pro Zelle braucht (Unterzeilen, Aufklapper, zweite Zeitangabe),
- Banner oder Hinweistexte zu Überschneidungen, Schreibschutz oder Teilbuchungen erscheinen,
- Viktor die Ansicht wechseln muss, um die Tagessumme zu sehen.

## Rahmenbedingungen

- Nur das Frontend unter `frontend/` wird geändert.
- Auf `main` liegen nicht committete Änderungen von Codex (23 Dateien geändert, dazu neue Dateien wie `DashboardTable.tsx`). Dieser Stand läuft auf track.vihais.com. Er ist der Ausgangspunkt, nicht `HEAD`.
- `.env`-Dateien werden nicht angefasst. Kein `git stash`. Commits und Deploy nur nach Viktors Go.
- UI-Texte sind deutsch, mit echten Umlauten. Keine Gedankenstriche in Texten und Kommentaren.
- Die Katalog-Auflösung (Kunde und Katalog-Projekt für importierte Einträge über `/api/stats?desktop=actors`) bleibt, weil der Kunden-Filter sie braucht.

## Bauweisen

Drei Wege standen zur Wahl, die Client-Messungen mit den übrigen Einträgen zusammenzuführen:

- **A. Im Frontend.** Der Server bleibt unverändert. Das Frontend macht aus jeder Messung direkt nach dem Laden einen normalen Eintrag und arbeitet danach mit einer einzigen Liste. Kleinster Umbau, kein Eingriff in Datenbank und Prod-Daten. Nachteil: Schätzungen und CLI sehen Client-Zeiten nicht.
- **B. Im Server beim Lesen.** `/api/stats` liefert Messungen als Einträge mit. Schlankeres Frontend, aber Schätzungen und CLI bräuchten trotzdem eigene Anpassungen an drei Stellen, und die 30-Sekunden-Aktualisierung bräuchte einen neuen Weg.
- **C. Echte Einträge in der Datenbank.** Der Server legt je Messung einen `TimeEntry` an. Alles stimmt überall, zieht aber die Grundsatzfragen von Vorhaben 2 nach vorn (wer gewinnt bei Änderungen, Tagesgrenzen beim Zeitzonenwechsel im Februar 2027).

**Viktor hat A gewählt.** Grund: schnell sichtbar, ohne Risiko für Prod-Daten. C ist als Fundament von Vorhaben 2 vorgesehen.

## Entscheidungen von Viktor

- Eine Ansicht, keine Umschaltung zwischen Übersicht, Buchungen und VTT-Messungen.
- Quellen wieder als anklickbare Pills, jetzt fünf: Toggl, Tempo, Clockify, Manual, VTT Desktop.
- Kunden-Filter und Projekt-Filter bleiben als zwei Auswahlfelder. Die Kunde-Spalte entfällt aus der Tabelle.
- Parallele Timer zählen voll, Agenten-Timer ebenfalls.
- Agenten-Timer sind in der Tabelle am Quellen-Badge erkennbar („VTT Desktop · Agent“). Kein eigener Agenten-Filter.
- Client-Zeilen sind nur lesbar: keine Checkbox, leere Aktionen-Zelle, kein Schloss-Symbol.
- Von der Statuszeile bleibt ein kleiner Hinweis „Client-Sync vor 2 min“ rechts in der Filterzeile. Ein Klick lädt neu.
- Das Layout wurde am 17.12.2026 anhand eines Mockups abgestimmt. Das Mockup liegt nicht im Repository. Maßgeblich sind dieser Text und, für das Aussehen von Pills und Tabelle, der Stand `b7e9068`.

## Verhalten im Detail

### Datenfluss

1. `/api/stats?desktop=actors` liefert wie bisher die Einträge aus Toggl, Tempo, Clockify und Manual mit aufgelöstem Kunden und Katalog-Projekt.
2. `/api/vtt/measurements?tz=…` liefert wie bisher die gestoppten Client-Messungen, je Sitzung und Kalendertag eine Zeile. Der bestehende Abruf mit ETag und 30-Sekunden-Takt (`useMeasurementFeed`) bleibt.
3. Neu: Eine reine Funktion wandelt jede Messungszeile in einen Eintrag um.

| Feld des Eintrags | Wert |
| --- | --- |
| `id` | `desktop:<Sitzungs-ID>:<Tag>` (eindeutig und stabil) |
| `source` | `DESKTOP` |
| `project`, `client`, `projectKey` | aus der Messung übernommen |
| `description` | Ticket und Titel, mit Leerzeichen verbunden, leere Teile weggelassen |
| `duration` | `ms / 3 600 000` in Stunden, ungerundet |
| Tag | exakt der `day` der Messung in der gewählten Zeitzone |
| Akteur | neues optionales Feld, `human` oder `agent` |

4. Beide Listen werden zu einer zusammengeführt. Kacheln, Chart, Tabelle, CSV und PDF arbeiten nur noch mit dieser einen Liste. Der getrennte Messungs-Parameter und das getrennte `measured`-Ergebnis in `buildDashboardMetrics` entfallen.

Schutz vor Doppelzählung: `TimeEntry`-Zeilen mit Quelle `DESKTOP` aus `/api/stats` entstehen nur durch das Tagesreview. Das Frontend verwirft sie, damit eine Zeit nie als Buchung und als Messung zugleich zählt. Die Logik rund um Claims und Teilbuchungen (`unbookedMeasurements`, `desktopClaims`, `desktopAgentMs`, `desktopMixed`) entfällt im Frontend.

Client-Einträge erscheinen, sobald der Messungs-Abruf geantwortet hat. Auf das Laden der übrigen Einträge wird dafür nicht gewartet.

### Filterzeile

Reihenfolge von links: Zeitraum-Auswahl, Quellen-Pills, Kunden-Filter, Projekt-Filter, Reset, ganz rechts der Sync-Hinweis. Auf schmalen Bildschirmen bricht die Zeile um. Auf Handy-Breite dürfen auch die fünf Pills innerhalb ihrer Gruppe umbrechen; nichts wird abgeschnitten oder horizontal gescrollt.

- Die Pills sehen aus und verhalten sich wie vor dem Umbau (`git show b7e9068:frontend/src/components/SourceFilterToggle.tsx`): Klick blendet eine Quelle aus oder ein, ausgeblendete Quellen sind durchgestrichen. Neu ist die fünfte Pill „VTT Desktop“ in Cyan. Die Auswahl bleibt wie bisher im Browser gespeichert.
- Ist „VTT Desktop“ ausgeblendet, werden keine Messungen abgerufen und der Sync-Hinweis ist nicht zu sehen.
- Kunden- und Projekt-Filter bieten wie heute auch Kunden und Projekte an, die nur in Client-Einträgen vorkommen.
- Reset setzt Quellen, Kunde, Projekt, Zeitraum und Tagesauswahl zurück.

### Sync-Hinweis

Ein kleiner, unaufdringlicher Text mit Symbol (kleinste Schriftgröße der Filterzeile, graue Nebenfarbe, Aktualisieren-Symbol davor, kein Rahmen): „Client-Sync vor 2 min“, relativ zum letzten Empfang vom Client. Tooltip mit absoluter Zeit. Klick lädt die Messungen neu, währenddessen dreht sich das Symbol. Noch nie synchronisiert: „Noch kein Client-Sync“. Schlägt der Abruf fehl, wechselt der Hinweis in eine Warnfarbe mit dem Text „Client-Sync fehlgeschlagen“; der letzte gute Stand bleibt sichtbar. Weitere Texte oder Zeilen gibt es dazu nicht.

### Kacheln

„Stunden heute“, „Summe im Zeitraum“, „Einträge“ und „Stunden Woche“ zeigen je eine Zahl über alle sichtbaren Quellen. Die Zusatzzeilen „… gebucht · … gemessen“ entfallen. Ziele, Farben und Vergleichs-Badges bleiben wie sie sind.

### Chart

VTT Desktop ist eine gestapelte Reihe in Cyan wie die anderen Quellen, mit Anteil in der Legende. Der Untertitel-Zusatz „Buchungen und ungebuchte VTT-Messungen“ entfällt. Klick auf einen Balken filtert die Tabelle auf den Tag, wie bisher.

### Tabelle

Spalten: Checkbox, Datum, Quelle, Projekt, Beschreibung, Dauer, Aktionen. Sortierbar nach Datum, Quelle, Projekt, Beschreibung und Dauer. Standard ist Datum absteigend, innerhalb eines Tages nach Startzeit.

```
     Datum        Quelle                Projekt            Beschreibung                 Dauer    Aktionen
     Di. 15.12.   VTT Desktop           SchubWorx          SW-12 Testing                0.36 h
     Di. 15.12.   VTT Desktop           TALENTUS           WEKA-300 FFD Anpassungen     1.44 h
     Di. 15.12.   VTT Desktop · Agent   TALENTUS           WEKA-300 Tests schreiben     0.50 h
[ ]  Di. 15.12.   TOGGL                 forHim             Tickets bearbeiten           1.73 h   ✎ 🗑
                                                                              Gesamt:  83.38 h
```

- Überschrift: „Alle Einträge im Zeitraum“, bei gewähltem Tag „Details für TT.MM.JJJJ“ mit „Auswahl aufheben“.
- Eine Zeile je Client-Sitzung und Tag. Keine Gruppierung, kein Umschalter „Gruppiert/Einzeln“.
- Client-Zeilen: keine Checkbox, Aktionen-Zelle leer. „Alle auswählen“ erfasst nur bearbeitbare Zeilen.
- Übrige Zeilen: Bearbeiten und Löschen beim Überfahren, Mehrfachauswahl mit „n löschen“, wie bisher.
- Dauer als Dezimalstunden mit zwei Nachkommastellen. Keine zweite Angabe in h:mm:ss.
- Projekt-Zelle einzeilig: der Katalog-Projektname, sonst der Projekttext des Eintrags. Bei Tempo steht der Jira-Schlüssel als Link davor, in derselben Zeile. Die heutige zweite Zeile unter dem Katalognamen entfällt.
- Fußzeile: nur „Gesamt: … h“ über die angezeigten Zeilen.
- Leerer Zustand: „Keine Einträge im gewählten Zeitraum.“ beziehungsweise „… an diesem Tag.“

### Export

CSV und PDF enthalten alle Zeilen, die der aktuelle Filter zeigt, also auch Client-Einträge. Die Gesamtsumme im PDF schließt sie ein.

- Beide Exporte zeigen Datum mit Uhrzeit. Für Client-Einträge ist das der echte Beginn des ersten Intervalls an diesem Tag.
- Spalte „Quelle“: `DESKTOP` für eigene Timer, `DESKTOP (Agent)` für Agenten-Timer, damit sich parallele Agenten-Zeit in einer Abrechnung trennen lässt.
- Bekannte Grenze, unverändert: Das PDF wird auf dem Server erzeugt und zeigt Uhrzeiten in der Zeitzone des Servers. Das gilt heute schon für alle Quellen und wird hier nicht behoben, weil das Backend unberührt bleibt.

## Was entfällt

- Der Umschalter Übersicht, Buchungen, VTT-Messungen samt der eigenen Ansicht „VTT-Messungen“ (`VttMeasurements.tsx` und zugehörige Tests).
- Die Messungs-Detailbausteine: Aufklapper, Überschneidungs-Hinweise, Gruppierung, die breite Statuszeile (`MeasurementDetails.tsx`, soweit nicht für den Sync-Hinweis weiterverwendet).
- Die getrennte Tabellen-Zusammenführung in `dashboard-table.ts` und die Überschneidungs-Berechnung in `measurements.ts`.
- Die Kunde-Spalte und die Sortierung nach Kunde.
- Die Texte „Messungen sind ungebucht und schreibgeschützt …“ und „Teilbuchung nicht eindeutig zuzuordnen …“.
- Das Auswahlmenü „Quellen 3/5“.

## Tests und Abnahme

Automatisch, im Ordner `frontend/`: `npm test`, `npm run lint` und `npm run build` laufen fehlerfrei. Tests, die das alte Verhalten prüfen, werden angepasst oder entfernt. Neu abgedeckt sind mindestens:

- die Umwandlung Messung zu Eintrag (Felder, Tag, Agent, leeres Ticket oder leerer Titel),
- Summen über gemischte Quellen einschließlich paralleler Client-Zeilen,
- Quellen-Filter mit fünf Pills, einschließlich Ausblenden von VTT Desktop,
- das Verwerfen von `DESKTOP`-Zeilen aus `/api/stats`,
- Tabelle: Client-Zeile ohne Checkbox und ohne Aktionen, Agenten-Badge, Fußzeile.

Von Hand, mit dem lokalen Dev-Frontend gegen die echten Daten von track.vihais.com (siehe „Vor dem Start geklärt“). Dabei wird nur gelesen: keine Einträge anlegen, ändern oder löschen, kein Sync, kein Import.

1. Dezember 2026 zeigt für den 14., 15. und 16.12. dieselben Tagessummen wie heute in der Übersicht (7.80, 7.12, 5.49).
2. „VTT Desktop“ ausblenden: Chart, Kacheln und Tabelle zeigen nur noch die übrigen Quellen. Nur „VTT Desktop“ einblenden: Es bleiben nur Client-Einträge.
3. Klick auf einen Balken filtert die Tabelle auf den Tag.
4. CSV-Export enthält die Client-Einträge des Zeitraums.
5. Helles und dunkles Design, Desktop-Breite und Handy-Breite.

## Dem Umsetzer überlassen

- Dateizuschnitt und Namen (zum Beispiel ob die Umwandlung in `measurements.ts` bleibt oder eine eigene Datei bekommt).
- Wie der Tag eines Client-Eintrags technisch gesetzt wird, solange er im Dashboard exakt dem `day` der Messung entspricht. Der Zeitstempel ist der Beginn des ersten Intervalls dieser Tageszeile. Hat eine Zeile kein Intervall (reine Korrektur), gilt 12:00 Uhr dieses Tages in der gewählten Zeitzone.
- Ob `DashboardTable.tsx` umgebaut oder die Tabelle aus `b7e9068` übernommen wird.
- Genaue Tailwind-Klassen, solange Pills und Tabelle dem Stand von `b7e9068` entsprechen.

## Festlegungen von Claude (bitte beim Lesen prüfen)

Diese Punkte hat Viktor nicht ausdrücklich entschieden:

- Im Chart gibt es nur noch eine Reihe „VTT Desktop“. Die bisherige Schraffur für Agenten-Zeit und die Reihe „Gemischt“ entfallen. Agenten sind nur in der Tabelle erkennbar.
- Timer über Mitternacht zählen anteilig auf beide Tage, wie der Server sie heute schon liefert.
- `DESKTOP`-Zeilen aus `/api/stats` werden verworfen (Schutz vor Doppelzählung, siehe Datenfluss).
- Texte und Aussehen des Sync-Hinweises wie oben beschrieben.
- CSV und PDF enthalten Client-Einträge, Agenten-Timer sind dort als `DESKTOP (Agent)` gekennzeichnet.
- Die Projekt-Zelle ist einzeilig, auch bei zugeordneten Tempo-Einträgen.

## Vor dem Start geklärt

- **Ausgangsstand.** Viktor hat am 17.12.2026 zugestimmt, den laufenden, bis dahin nicht committeten Stand in logischen Commits auf `main` zu sichern. Der Umbau läuft auf dem Branch `dashboard-aufraeumen`. Es wird nichts gepusht.
- **Abnahme mit echten Zahlen.** Die Client-Messungen liegen nur auf track.vihais.com. Für die Abnahme läuft das lokale Dev-Frontend mit `BACKEND_URL=https://track.vihais.com npm run dev`, sodass API-Anfragen an track.vihais.com gehen. Viktor meldet sich dort selbst an. Dieser Weg ist noch nicht ausprobiert. Scheitert die Anmeldung über den Proxy, prüft Viktor stattdessen nach dem Deploy.
- **Deploy.** Erst nach Viktors ausdrücklichem Go.
