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

## Für den eigenen Betrieb

- Das [Beispiel für die Berechtigungen](git-cursor.md#reuse-the-reader) bindet den Leser an `durableApply` und `checkpointSources`. Beides entscheidet der Betreiber. Bei einem entfernten Leser müssen Hub und Worker zustimmen. Nur der ausführende Rechner braucht den lokalen Pfad zum Repository.
- **Start** liest den aktuellen Stand. Frühere Commits werden beim ersten Start nicht nachträglich erfasst. **Hold** verwendet den letzten bestätigten Stand. **Retry** wiederholt einen unvollständigen Lesevorgang mit derselben Vorgangs-ID. Nur der reguläre Abgleich verarbeitet weitere Commits.
- Git folgt bei einem Merge dem jeweils ersten Eltern-Commit. Ein Merge zählt einmal. Der Leser fordert eine vollständige lokale Arbeitskopie und verarbeitet höchstens 1.024 ausstehende Commits. Bei einer geänderten oder unvollständigen Historie, einer ersetzten Arbeitskopie oder einem größeren Rückstand hält er an. Prüfe den Verlauf und die Zuordnung der Arbeitskopie, bevor du fortfährst.
- Sichere Hub, Ereignisdatenbank, Leser und Ticketdienst [gemeinsam](operations.md#consistent-backups). Bei widersprüchlichen Bestätigungen müssen die zusammengehörigen Sicherungsstände wiederhergestellt werden. Das Löschen einzelner Einträge kann zu ungeprüften Wiederholungen führen.
- Während des Kopierens müssen die Ticketdatenbanken vor parallelen Schreibzugriffen geschützt sein. Der Versuch demonstriert neue Git-Commits während einer Pause. Für konkurrierende Änderungen an Tickets sowie den Betrieb durch voneinander unabhängige Organisationen fehlen noch Nachweise.
