# Ein IT-Projekt in einen zweiten Betrieb übernehmen

Ein Team hat seinen Git-Ablauf als Blueprint veröffentlicht. Der zweite Betrieb übernimmt den technischen Bereich in seine eigene Organisation. Er nutzt einen eigenen Git-Arbeitsbereich und entscheidet getrennt über jedes Ticket und die Nachricht ans Team.

Du möchtest zuerst ohne Adapterfreigaben arbeiten? [Vergleiche zwei Versionen eines IT-Portfolios in Studio](ENTWURF.md) und prüfe, was sich für Web und Mobile ändert, wenn Support hinzukommt.

Mit [getrennten Git-Verbindungen für Web, Mobile und Support](VERBINDUNGEN.md) kannst du in Studio drei verschiedene Commits prüfen und das Support-Ticket selbst freigeben.

## Ausprobieren

Du brauchst Node.js 24, Git und die [geprüfte OrgKit-Laufzeit](../../START.md). Öffne im entpackten Ordner ein Terminal. Mit einem Quellcode-Checkout führst du vorher `npm ci` und `npm run build` aus.

```sh
node examples/project-transfer/try.mjs
```

Öffne [Studio](http://127.0.0.1:4410). Den Pfad zu `Zugang.txt` findest du im Terminal. Kopiere den Wert unter **Operator** in das Anmeldefeld. Halte die Datei privat. Wenn der Port belegt ist, hänge `--port 4411` an den Startbefehl an und verwende die angezeigte Adresse.

1. Wähle **beispiel**. Unter **Actions** kannst du `technik.queue.recent` und `technik.channel.recent` lesen. Vergleiche die Git-Revision im Ticket und in der Nachricht mit dem Ergebnis von `technik.result.current`.
2. Wähle **werkstatt**. Im Betriebsmodell siehst du die vier Komponenten, ihre Zuständigkeiten und die beiden Freigabeschritte. Öffne die wartenden Zustellungen und prüfe `technik/review`.
3. Gib das Ticket frei oder lehne es ab. Nach der Freigabe führe die Zustellung und den Abgleich aus, falls sie noch ausstehen. Prüfe das Ticket. Erst danach entscheidest du bei `technik/notify` über die Nachricht.
4. Zum Beenden drücke im Terminal **Strg+C**. Die beiden Projekte und die Zugangsdatei werden verworfen. Für einen automatischen Probelauf mit anschließendem Abbau nutze `node examples/project-transfer/try.mjs --check`.

## Was wird übergeben?

| Ebene                | Bausteine                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fachliche Verträge   | Git-Revision, Prüfergebnis, Ticketliste, Kommunikationskanal                                                                                                |
| Komponenten          | Git-Leser, lokale Commit-Prüfung, Ticketverwaltung, Teamprotokoll                                                                                           |
| Adapter              | Zwei signierte Node-Programme für die vier Komponenten                                                                                                      |
| Organisation         | `forge/triage` bündelt Ticketverwaltung und Teamprotokoll. `lab/review` bindet Git und Prüfung ein.                                                         |
| Empfangender Betrieb | Der [eigene Unternehmensentwurf](sample/company.json) verwendet `lab/review` als Bereich `technik`. Die Rolle für Qualitätssicherung wird lokal übernommen. |

Die [Archivdatei](sample/review.json) umfasst zwölf signierte Pakete zweier Testherausgeber. Die [Empfängerseite](try.mjs) verwendet die öffentliche CLI und die Hub-API. Sie vergleicht den Programmcode vor der Ausführung mit der geprüften Laufzeit. Der Test legt ein echtes lokales Git-Repository an und prüft dessen Commit. Tickets und Nachrichten liegen in lokalen SQLite-Datenbanken. Der Ablauf versendet keine Nachrichten an fremde Dienste. Für externe Systeme gibt es die [Anleitung zu Gitea und Matrix](../../docs/projects.md).

Im Beispiel stammen Schlüssel und Prüfsumme aus derselben vertrauenswürdigen Installation. Beide Herausgeber und die simulierten Freigaben stehen unter gemeinsamer Kontrolle. Der lokale Hub startet geprüfte Programme mit den Rechten des lokalen Betriebssystemkontos. Nutze das Beispiel ausschließlich mit vertrauenswürdigem Code und Testdaten.

## Eigene Veröffentlichung

[Export und Import](../../docs/transfer.md) erklären die getrennte Prüfung der Schlüssel und der Archiv-Prüfsumme sowie die Freigabe der Adapter. Zum Nachbauen mit frischen Testschlüsseln verwende einen neuen Ausgabeordner.

```sh
node examples/project-transfer/build.mjs ../projekt-kopie
```

Der [Generator](build.mjs) verwirft die privaten Testschlüssel nach dem Aufbau. Ein neuer Lauf liefert dadurch andere Signaturen und eine andere Prüfsumme. Für eigene Veröffentlichungen müssen die Herausgeber ihre Signaturschlüssel selbst verwalten.
