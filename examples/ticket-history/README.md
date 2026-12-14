# Den Ticketdienst im laufenden Git-Projekt wechseln

Im Beispiel sind zwei Tickets eröffnet. Für das erste gibt es schon eine Nachricht im Teamprotokoll. Die zweite Nachricht wartet noch im Ticketdienst. Du wechselst jetzt von Node.js zu Python. Anschließend prüfst du, ob genau die fehlende Nachricht zur Freigabe erscheint.

## Start

Du brauchst die [entpackte Laufzeit](../../START.md), Node.js 24, Git und Python 3.12 als `python`. Öffne im Ordner der Laufzeit ein Terminal und starte die Übung auf einem vertrauenswürdigen Einzelplatzrechner.

```sh
node qualification/portable/history.mjs . --studio
```

Die Vorbereitung erstellt vier lokale Herausgeber, prüft die signierten Pakete und legt ein eigenes Git-Projekt mit Beispieldaten an. Sobald die Adresse erscheint, öffne sie in zwei Tabs. Melde dich mit den getrennten Schlüsseln für **Planner** und **Operator** aus der genannten privaten Datei im Projekt `engineering` an. Bewahre die Datei vertraulich auf. Halte den Prozess während der Übung offen.

## Wechsel und Prüfung

1. Wähle als **Planner** die mittlere Karte **tickets** (`tracker`) und **Replace component**. Stelle `partner/tickets@1.1.0` und den Port `history` ein. Unter **Separate snapshot schema** siehst du die übertragenen Felder. `queue` enthält nur die Anzahl der Tickets.
2. Klicke **Stage replacement → Propose**. Prüfe Quelle, Ziel und `records/ticket-history@1.0.0`. Die Quelldaten bleiben erhalten. Reiche den Vorschlag mit **Submit proposal** ein.
3. Öffne als **Operator** unter **Project operations → Proposals** den Vorschlag. Prüfe die Änderung und wähle **Approve deployment**. Rufe unter **Actions → tracker · queue.recent** mit `{}` und **Invoke action** beide Tickets ab.
4. Wähle unter **Revisions** einmal **Reconcile now**. Prüfe unter **Deliveries** den Auftrag `notify` zu Ticket 2. Klicke **approve**, **Refresh activity** und anschließend **Process due deliveries**. Unter **Actions → team · channel.recent** siehst du mit `{}` und **Invoke action** beide Nachrichten. Ein weiterer Abgleich darf keine dritte erzeugen.
5. Lade das Projekt als **Planner** neu und entferne am Knoten `tracker` mit **Remove transfer marker** die einmalige Übernahme. Lass auch diese Änderung prüfen und freigeben. Für den Rückweg wählst du danach `forge/tickets@1.1.0` mit `history`.

Mit Strg+C beendest du die Sitzung und verwirfst die temporären Daten. Die Übung arbeitet lokal. Sie veröffentlicht weder das Repository noch die Nachrichten.

## Automatischer Durchlauf

```sh
node qualification/portable/history.mjs .
```

Der Test prüft vier Commits, vier Tickets, vier Teamnachrichten und acht Freigaben. Er kontrolliert die Sperre bei offenen Aufträgen und vergleicht die gesicherten Datenbanken nach beiden Wechseln.

Der [Blueprint](engineering.json) verbindet Git, Tickets und Teamprotokoll. Die [Anleitung für eigene Adapter](../adapter-author/README.md) beschreibt den Einstieg. Beachte vor einem echten Einsatz die [Voraussetzungen und Grenzen](../../docs/ticket-history.md#before-changing-a-deployment). Für bestehende Projekte mit Adapter 1.0 ist zuerst ein geprüftes Update erforderlich. Der Test umfasst je ein lokales Projekt mit höchstens 1.024 beobachteten Revisionen und 1.024 Tickets. Er überträgt keine produktiven Gitea- oder Matrix-Daten.

## Nur ein Team umstellen

Im [Blueprint für Billing und Stock](teams.json) arbeiten beide Teams mit derselben Git-Revision und getrennten Ticketdatenbanken. Starte im Stammverzeichnis `node qualification/portable/history.mjs . --teams --studio`. Lass die Nachricht für Stock offen. Prüfe mit der [deutschen Anleitung](../../docs/migrationswege.md), warum nur der Wechsel für Billing freigegeben ist. Ohne `--studio` prüft das Programm die beiden Nachrichten und den Neustart automatisch.

## Wiederanlauf nach einem Ausfall

Starte die separate Übung im Ordner der entpackten Laufzeit mit denselben Voraussetzungen wie oben.

```sh
node qualification/portable/recovery.mjs . --studio
```

Der Python-Worker hat beide Tickets übernommen. Vor der Rückprüfung beendet die Übung den Worker. Sie sichert Hub und Worker bei gestoppten Schreibzugriffen und stellt beide in neuen Verzeichnissen wieder her. Die ursprüngliche Freigabe ist ungültig. Bis zur neuen Entscheidung pausiert das Projekt.

1. Öffne die angezeigte Adresse in zwei Tabs. Nutze pro Tab eine Rolle aus der privaten Zugangsdatei und wähle jeweils **engineering**.
2. Öffne als **Planner** den Bereich **Operations → Revisions → Review interrupted deployment**. Prüfe den Wechsel von `forge/tickets` zu `partner/tickets` und den Port `history`. Wähle **Submit recovery**.
3. Öffne als **Operator** den Bereich **Operations → Proposals**. Wähle **Resume interrupted deployment · planner** und prüfe Quelle, Ziel und verbleibende Schritte. Gib den Vorschlag mit **Approve deployment** frei.
4. Überprüfe Revision 2 und die beiden Tickets. Führe für die fehlende Nachricht den Abgleich und die separate Freigabe aus Schritt 4 unter **Wechsel und Prüfung** durch. Die Nachricht zu Ticket 1 darf kein zweites Mal erscheinen.

Ohne `--studio` prüft die Übung zusätzlich einen dritten Commit. Die Ausgabe enthält bei Erfolg `passed: true`, drei Tickets, drei Nachrichten und sechs Zustellfreigaben. Der Ablauf verwendet lokale Prozesse und Beispieldaten. Lies vor einem echten Einsatz den [Betriebsleitfaden](../../docs/recovery.md). Die Wiederherstellung setzt bereits ausgeführte Änderungen in fremden Systemen nicht zurück.
