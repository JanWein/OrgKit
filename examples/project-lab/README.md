# Projektlabor für Git, Tickets und Teamkommunikation

Das Labor erstellt zwei getrennte Projekte in OrgKit Studio. In **werkstatt** entscheidest du selbst über ein Ticket und die zugehörige Teamnachricht. In **beispiel** siehst du einen abgeschlossenen Durchlauf. Hier bindet ein Unternehmen denselben Ablauf als signierten Baustein ein.

## Im Quellprojekt starten

Im Stammverzeichnis des Quellprojekts kannst du mit Node.js 24 und Git die folgenden Befehle verwenden. Für einen getrennten Versuch mit der veröffentlichten Laufzeit kopierst du diesen Beispielordner unter dem Namen `Projektlabor` in deinen privaten Arbeitsbereich.

```sh
npm ci --ignore-scripts
npm run build
node --test examples/project-lab/adapter.test.mjs
node examples/project-lab/start.mjs . --check
node examples/project-lab/start.mjs .
```

## Mit dem Programmpaket starten

Du brauchst Node.js 24, Git und die [geprüfte OrgKit-Laufzeit 1.5.0](https://github.com/JanWein/OrgKit/blob/v1.5.0/START.md). Entpacke die Ordner `Projektlabor` und `orgkit-runtime-1.5.0` nebeneinander in ein privates Verzeichnis. Prüfe den lokalen Adapter und den Starter vor der Ausführung. Öffne ein Terminal im gemeinsamen Elternverzeichnis.

```sh
node --test Projektlabor/adapter.test.mjs
node Projektlabor/start.mjs orgkit-runtime-1.5.0 --check
node Projektlabor/start.mjs orgkit-runtime-1.5.0
```

Die erste Prüfung startet für jeden Adapteraufruf einen eigenen Prozess. Die zweite prüft beide Projekte und räumt danach auf. Der dritte Befehl startet Studio auf [127.0.0.1:4396](http://127.0.0.1:4396). Bei belegtem Port kannst du `--port 4410` ergänzen. Das Labor benötigt drei aufeinanderfolgende freie Ports. Die Zugangsdaten stehen ausschließlich in der im Terminal genannten Datei `Zugang.txt`. Verwende für die Übung **Operator**.

## Einen Commit freigeben

1. Melde dich in **werkstatt** an. Git liefert dem Prüfadapter und dem Review Desk dieselbe Revision. Im Projektmenü öffnet **Operating model** die Datenflüsse, die Beteiligten und beide Freigabeschritte.
2. Öffne **Workspace operations → Actions → check · result.current**. Wähle **Invoke action** mit `{}`. Vergleiche den Commit mit der Zugangskarte. Erwarte `success`, `local-ci` und `project/verify`.
3. Wähle **Deliveries → Awaiting approval**. Prüfe den Auftrag `review` und den Commit. Mit **approve** genehmigst du das Ticket. Wähle **Refresh activity → Process due deliveries**. Ein Abruf von `desk · queue.recent` zeigt das Ticket.
4. Wähle **Revisions → Reconcile now**. Wechsle zurück zu **Deliveries**. Prüfe bei `notify` die Ticketnummer und den Text. Genehmige und verarbeite die Nachricht wie das Ticket oder verwirf sie mit **reject**.
5. Mit `desk · channel.recent` liest du die lokale Nachricht. Zum Vergleich kannst du **beispiel** in einem zweiten Tab öffnen. Dort heißen die Aktionen `technik · queue.recent` und `technik · channel.recent`. Änderungen in einem Projekt lassen die Datensätze im anderen unverändert.

Der erste Git-Commit hat keinen Testplan und fällt durch. Beim zweiten Commit meldet das Labor zunächst einen laufenden Test. Erst der bestandene Test erzeugt einen einzelnen Auftrag. Dieselbe Revision löst bei wiederholtem Abgleich keinen zweiten Auftrag aus. Das Labor prüft die Datei `projekt.json` mit [einem fest vorgegebenen Test](verify.mjs). Es startet keinen Code aus dem Git-Arbeitsverzeichnis.

## Die Bausteine

| Ebene | Umsetzung |
| --- | --- |
| Geschäftsobjekte und Rollen | [Blueprint-Metadaten](blueprint.json) verbinden Revision, Prüfergebnis, Ticket und Teamnachricht mit den zuständigen Rollen. |
| Gemeinsamer Vertrag | Der [Commit-Status](https://github.com/JanWein/OrgKit/blob/v1.5.0/examples/projects/status/commit-status.json) beschreibt das Ergebnis, die Leseaktion `current` und das Ereignis `passed`. |
| Adapter | [adapter.mjs](adapter.mjs) liest den lokalen Bericht und speichert erfolgreiche Prüfungen sowie wiederholbare Antworten in SQLite. |
| Komponente | [lab/local-check](component.json) verarbeitet `forge/revision` und liefert `forge/commit-status`. Der [Gitea-Leser](https://github.com/JanWein/OrgKit/blob/v1.5.0/docs/commit-status.md) verwendet denselben Vertrag. |
| Team | Der [Review Desk](https://github.com/JanWein/OrgKit/blob/v1.5.0/examples/projects/blueprints/triage.json) kombiniert Ticketverwaltung und Teamprotokoll. |
| Projekt | [lab/review](blueprint.json) kombiniert Git, Prüfergebnis und Review Desk mit zwei getrennten Freigaben. |
| Betrieb | Der [Beispielbetrieb](company.json) verwendet die signierte Version `lab/review@1.0.0` als Abteilung und stellt die Ergebnisse über deren Schnittstellen bereit. |

## Grenzen der Übung

Das Labor verwendet zwei temporäre Signaturschlüssel für `forge` und `lab` auf einem lokalen Registry-Dienst. Ein Betreiber kontrolliert die Schlüssel, Testrollen und den Bericht. Ein externes Audit oder eine unabhängige CI-Bestätigung lässt sich daraus nicht ableiten. Die Rollen im Modell beschreiben Verantwortung. Konkrete Rechte werden in der Hub-Konfiguration vergeben. Beide Testkonten haben keine Löschrechte.

Git, Node-Tests, der Hub, der Worker und die SQLite-Datenbanken laufen lokal. Der Teamkanal ist ein lokales Protokoll. Die Konten Planner und Operator werden beim Start für die Bereitstellung beider Beispiele simuliert. Nur in **beispiel** genehmigt der Starter die beiden Testzustellungen selbst. Die Oberfläche bleibt englisch. Es werden keine realen Teammitglieder angeschrieben.

Der Starter nutzt die internen Module der angegebenen Laufzeit und ist auf diese Version abgestimmt. Das Beispiel enthält einen nativen Adapter, der mit den Rechten des lokalen Betriebssystemkontos läuft. Verwende ausschließlich Testdaten. Mit Strg+C beendest du die Sitzung und verwirfst die temporären Daten. Bei einem harten Abbruch können Dateien im privaten Temp-Ordner zurückbleiben. Für eigene Dienste findest du eine [Anleitung zu Gitea und Matrix](https://github.com/JanWein/OrgKit/blob/v1.5.0/docs/projects.md).

Die Dateien in diesem Labor stehen unter der [MIT-Lizenz](LICENSE).
