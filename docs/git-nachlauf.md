# Git-Änderungen nach einem Ticketwechsel nachholen

[English](git-cursor.md) · [Komponente](../examples/git-cursor/git.json) · [Adapter](../examples/git-cursor/provider.mjs) · [Blueprint](../examples/git-cursor/engineering.json)

Während der Umstellung von Node.js auf Python kommen zwei neue Commits an. Der bisherige Leser `forge/git` fragt bei jedem Abgleich den aktuellen Git-Stand ab. Dadurch kann ein Zwischenstand fehlen. Der zusätzliche Leser `forge/git-cursor` hält die zuletzt bestätigte Revision für den Wechsel fest. Danach verarbeitet er pro Abgleich einen weiteren Commit auf der Hauptlinie des ausgecheckten Verlaufs. Die Git-Arbeitskopie bleibt unverändert.

## Automatisch prüfen

Entpacke die [portable Laufzeit](../START.md) in einen neuen Ordner. Öffne dort PowerShell. Du brauchst Node.js 24, Git und Python 3.12 mit SQLite als `python`. Nutze eine vertrauenswürdige Testumgebung. Die nativen Adapter laufen mit deinen Benutzerrechten.

```powershell
node qualification/portable/recovery.mjs . --ordered
```

Die Übung kann mehrere Minuten dauern. Sie erzeugt lokale Register, Schlüssel, ein Git-Projekt, einen Hub und einen getrennten Worker. Ein erstes Angebot zum Kopieren der Tickethistorie scheitert an fehlenden Rechten. Beim freigegebenen Wechsel fällt der Worker nach dem Import aus. Während der Pause kommen die Commits C und D hinzu. Der Hub setzt die Übernahme beim zuvor bestätigten Stand B fort.

Beim nächsten Abgleich liest der Adapter C. Ein zweiter simulierter Ausfall verhindert, dass der Tracker diesen Commit bekommt. Erst nach einem Neustart und der erfolgreichen Wiederholung erscheint der Auftrag für C. Solange er auf seine Ticketfreigabe wartet, bleibt der Leser bei C. Danach folgt D.

Am Ende zeigen `"passed":true`, `"replayedInOrder":2` und `"duplicatesAfterReconcile":0`, dass die Übung alle Prüfungen bestanden hat. Zu den vier Commits gehören vier Tickets, vier Teamnachrichten und acht getrennte Freigaben. Der Ablauf verwendet ein lokales Teamprotokoll und kurzlebige Testdaten. Die [Anleitung für Gitea und Matrix](projektziele.md) beschreibt eine eigene Umgebung.

## Die Freigaben selbst durchführen

```powershell
node qualification/portable/recovery.mjs . --ordered --studio
```

In dieser Variante bleibt der Hub nach der Wiederherstellung angehalten. Die beiden neuen Commits sind bereits in Git. Der zweite Ausfall ist ausgeschaltet. Die Konsole zeigt die lokale Adresse und den Pfad zur privaten Anmeldedatei. Öffne zwei Tabs und melde dich mit den getrennten Rollen an. Wähle jeweils **engineering**.

1. Öffne als **Planner** die Projektverwaltung und dann **Revisions → Review interrupted deployment**. Prüfe bei `repo` den Hinweis **Hold**. Der Leser verwendet den bestätigten Stand B. Kontrolliere beim Tracker die Richtung und den Vertrag für den Ticketverlauf. Öffne **Manifest SHA-256 pins** und prüfe die Prüfsummen. Wähle **Submit recovery**.
2. Öffne als **Operator** in der Projektverwaltung unter **Proposals** den Vorschlag **Resume interrupted deployment**. Prüfe dieselben Angaben und wähle **Approve deployment**. Wähle unter **Actions** den Eintrag `tracker · queue.recent`. Gib `{}` ein und klicke auf **Invoke action**. Du solltest die Tickets 2 und 1 sehen.
3. Starte für jede Tabellenzeile **Revisions → Reconcile now**. Öffne **Deliveries** und bestätige mit **approve** nur die angegebenen Aufträge. Wähle nach jeder Entscheidung **Refresh activity**. Starte danach **Process due deliveries**. Über **Actions** und `repo · head.current` kannst du den zuletzt gelesenen Git-Stand vergleichen.

| Abgleich | Gelesener Stand | Entscheidung |
| --- | --- | --- |
| 1 | C | Nachricht `notify` zu B freigeben. Die Ticketfreigabe `review` für C offen lassen. |
| 2 | Weiterhin C | Ticket `review` für C freigeben. |
| 3 | D | Nachricht `notify` zu C und Ticket `review` für D freigeben. |
| 4 | D | Nachricht `notify` zu D freigeben. |
| 5 | D | Prüfen, ob die Warteschlange abgearbeitet ist. |

Prüfe unter **Actions** die vier Tickets mit `tracker · queue.recent` und die vier Nachrichten mit `team · channel.recent`. Vergleiche die Commit-IDs. Beende die Übung mit Strg+C. Das Testprojekt und die Anmeldedatei werden entfernt.

## Eigenes Projekt mit Ticketdienst und Teamprotokoll

Öffne in der entpackten Laufzeit 1.34.0 den [Projektkonfigurator](../examples/projects/configure.html) und wähle Deutsch. Er erstellt eine Verbindungsdatei im Browser. Deine Zugangsdaten bleiben in eigenen Dateien auf dem Worker. Für den lokalen Git-Leser brauchst du keine Zugangsdaten. Alternativ kannst du die [Projekteinrichtung](projects.md#choose-one-project-and-keep-intermediate-revisions) von Hand vorbereiten. Lege eine private Datei `../verbindungen.json` außerhalb des Quellordners an. Der Pfad gilt relativ zu dieser Datei.

```json
{
  "checkout": "../meine-app",
  "ordered": true,
  "layout": "engineering"
}
```

```powershell
node examples/projects/setup.mjs ../betrieb ../verbindungen.json 4350
```

Prüfe im neuen Ordner `betrieb` die Dateien `engineering.json`, `hub.json`, `policy.json` und `publisher/policy.json`. Starte mit `node bin/orgkit.js team ../betrieb`. Öffne **engineering**. Lege vor dem ersten Vorschlag den Projektcode bei **repo** fest. Er muss mit einem ASCII-Buchstaben oder einer Ziffer beginnen. Insgesamt sind 1 bis 48 Zeichen erlaubt, einschließlich Punkt, Unterstrich und Bindestrich ab der zweiten Stelle. **desk** enthält die Bausteine für Tickets und Teamkommunikation. Prüfe jede Freigabe und vergleiche die Ergebnisse mit **desk · queue.recent** und **desk · channel.recent**. Nur der Modus `ordered` arbeitet einzelne Zwischenstände ab.

Der Standardaufbau verwendet lokale SQLite-Datenbanken. Matrix kann das Teamprotokoll ersetzen. Gitea ersetzt Git und den Ticketdienst gemeinsam und benötigt einen Aufbau ohne `ordered` und `checkout`. Für getrennte Karten wähle `"layout": "project"`. Diese Optionen gelten für neue Einrichtungen. Der Ticketwechsel der Übung oben verwendet einen anderen Tracker mit zusätzlicher Schnittstelle zur Datenübernahme.

## Gitea mit CI vor der Ticketerstellung

Mit `commitStatus` gilt die zusätzliche Prüfung für **neu eingerichtete** Einzelprojekte ab 1.30.0. Der Git-Leser und der CI-Monitor erhalten den getrennten Lesezugang. Nur der Ticketadapter bekommt den Zugang mit Schreibrechten für Issues. Prüfe in `publisher/check/rule.json` und `publisher/issues/rule.json` den Kontext und das CI-Konto. Die zweite Datei legt auch Repository und Ressourcenpfad fest. Für getrennte Karten ist der Pfad `tracker`, für den gemeinsamen Desk `desk/tracker`.

Ein erfolgreicher Status führt zur Freigabeanfrage. Direkt vor dem ersten Anlegen des Issues prüft der Ticketadapter den Standardzweig und die CI für genau diesen Commit erneut. Ein neuer Stand, eine fehlgeschlagene Prüfung oder eine unvollständige Antwort sperren den Schreibversuch. Der bisherige Status in Studio kann noch den früheren Erfolg zeigen. Die Abfragen und das Schreiben bilden keine gemeinsame Transaktion.

Prüfe bei einer fehlgeschlagenen Zustellung zuerst den Auftrag und das Ziel in Gitea. Verwirf einen überholten Auftrag. Wenn der gleiche Commit weiterhin aktuell ist und die Prüfung wieder besteht, kannst du als Operator denselben Auftrag über **Retry** erneut anstoßen. Falls bereits ein Schreibversuch begonnen hat, sucht der Adapter ausschließlich nach dessen Kennung. Er erstellt dafür kein zweites Issue. Das gilt auch bei verlorener Antwort. Die Teamnachricht braucht weiterhin eine eigene Freigabe.

Bereits eingerichtete Projekte behalten ihre freigegebenen Programme. Überschreibe weder Dateien im Worker noch vorhandene Bestätigungen. Prüfe ausstehende Aufträge und sichere die zusammengehörigen Daten vor einer getrennten Neueinrichtung. Die erste Beobachtung kann erneut einen Vorschlag für denselben Commit auslösen. [Details und Tests](commit-status.md#before-the-first-issue-write).

## Für den eigenen Betrieb

- Das [Beispiel für die Berechtigungen](git-cursor.md#reuse-the-reader) bindet den Leser an `durableApply` und `checkpointSources`. Beides entscheidet der Betreiber. Bei einem entfernten Leser müssen Hub und Worker zustimmen. Nur der ausführende Rechner braucht den lokalen Pfad zum Repository.
- **Start** liest den aktuellen Stand. Frühere Commits werden beim ersten Start nicht nachträglich erfasst. **Hold** verwendet den letzten bestätigten Stand. **Retry** wiederholt einen unvollständigen Lesevorgang mit derselben Vorgangs-ID. Nur der reguläre Abgleich verarbeitet weitere Commits.
- Git folgt bei einem Merge dem jeweils ersten Eltern-Commit. Ein Merge zählt einmal. Der Leser fordert eine vollständige lokale Arbeitskopie und verarbeitet höchstens 1.024 ausstehende Commits. Bei einer geänderten oder unvollständigen Historie, einer ersetzten Arbeitskopie oder einem größeren Rückstand hält er an. Prüfe den Verlauf und die Zuordnung der Arbeitskopie, bevor du fortfährst.
- Sichere Hub, Ereignisdatenbank, Leser und Ticketdienst [gemeinsam](operations.md#consistent-backups). Bei widersprüchlichen Bestätigungen müssen die zusammengehörigen Sicherungsstände wiederhergestellt werden. Das Löschen einzelner Einträge kann zu ungeprüften Wiederholungen führen.
- Während des Kopierens müssen die Ticketdatenbanken vor parallelen Schreibzugriffen geschützt sein. Der Versuch demonstriert neue Git-Commits während einer Pause. Für konkurrierende Änderungen an Tickets sowie den Betrieb durch voneinander unabhängige Organisationen fehlen noch Nachweise.

## Git-Leser einzeln testen

Starte im entpackten Laufzeitordner mit Git und Node.js 24 einen kurzen Test oder den vollständigen Durchlauf. Beide Aufrufe erzeugen ein eigenes lokales Git-Projekt. Der native Adapter läuft mit deinen Benutzerrechten. Du brauchst weder einen Hub noch Python oder Zugangsdaten.

```powershell
node qualification/portable/git-cursor.mjs . --commits 16
node qualification/portable/git-cursor.mjs . --commits 1024
```

Der [Test](../qualification/portable/git-cursor.mjs) vergleicht jeden gelesenen Stand und jedes Ereignis mit dem Git-Verlauf. Er wiederholt gezielt erfolgreiche Anfragen und prüft zwischendurch den Status. Bei einem zweiten Rückstand von 1.025 Commits muss der Leser anhalten. Der letzte bestätigte Stand muss abrufbar bleiben. Plane für den vollständigen Lauf Zeit für über tausend Prozessstarts ein.

`passed` zeigt das Ergebnis, `total` die Zahl nachgeholter Commits und `lastConfirmed` die Prüfung des gespeicherten Stands. Das Testprogramm startet keinen fehlgeschlagenen Vorgang neu. Deshalb steht `callerRetries` auf null. Gezielte Wiederholungen erfolgreicher Anfragen werden separat gezählt. `elapsedMs` misst das Nachholen mit den Statusprüfungen und Wiederholungen innerhalb der Schleife. Die Einzelzeiten beziehen sich auf neue Lesevorgänge in dieser Schleife.

## Störungen einordnen

| Anzeige | Nächster Schritt |
| --- | --- |
| `N commits pending` | Prüfe offene Ticketfreigaben, fehlgeschlagene Zustellungen und unterbrochene Aufträge. |
| `recovered Git timeouts N` | Der Leser konnte einen Git-Befehl nach einer Zeitüberschreitung erfolgreich wiederholen. Prüfe bei steigendem Zähler die Dauer von Prozessstarts und Datenträgerzugriffen. |
| `Git … timed out` | Prüfe die Reaktionszeit von Git. Setze den offenen Vorgang über die regulären Bedienelemente mit derselben Vorgangs-ID fort. |
| `Git executable unavailable` oder `Git checkout is unavailable` | Prüfe die Git-Installation und den Zugriff auf die ursprüngliche Arbeitskopie auf dem ausführenden Rechner. |
| `Git cursor database busy` | Prüfe, ob ein weiterer Prozess schreibt. Warte, bis die Datenbank frei ist. |
| `Git cursor database damaged` oder widersprüchliche Bestätigungen | Halte den Abgleich an. Prüfe die Sicherungen und stelle zusammengehörige Datenstände gemeinsam wieder her. |

Pro Anfrage darf der Leser höchstens einen Git-Befehl nach einer Zeitüberschreitung wiederholen. Bei einem Fehler im Verlauf, einem regulären Git-Fehler oder einem Datenbankfehler bricht der Leser ab. `recoveredTimeouts` zählt bestätigte Lesevorgänge mit erfolgreicher Wiederholung im gesamten Versuch, auch beim Start und bei unverändertem Stand. Ein erneuter Abruf derselben Vorgangs-ID erhöht den Zähler nicht. Bei geschützten Verbindungen können Details ausgeblendet bleiben.

## Bestehenden Leser aktualisieren

Die Übung in 1.29.1 signiert `forge/cursor-adapter@1.0.1` für die unveränderte Komponente `forge/git-cursor@1.0.0`. Ein Update der Laufzeit belässt laufende Leser bei ihrem geprüften Adapter. Ein Austausch der Datei oder der Freigabe unter einem aktiven Leser scheitert an der Identitätsprüfung.

Schließe vor einem Wechsel offene Vorgänge ab, arbeite die Warteschlange ab und pausiere neue Änderungen. Vergleiche den letzten freigegebenen Commit mit der Arbeitskopie. Sichere alle Datenstände gemeinsam. Prüfe den neuen Adapter und die Berechtigungen. Starte einen neuen Leser mit eigener Identität in einem getrennten Projekt. Er meldet den aktuellen Stand einmal. Prüfe diesen ersten Auftrag ausdrücklich, damit kein zweites Ticket für denselben Stand entsteht. Kontrolliere vor der Fortsetzung mögliche Lücken. Eine direkte Übernahme des gespeicherten Lesestands ist nicht verfügbar. Kopiere oder ändere `cursor.sqlite` dafür nicht.
