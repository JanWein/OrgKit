# Drei Git-Projekte in Studio prüfen

Web, Mobile und Support verwenden dreimal denselben Blueprint `lab/review@1.0.0`. Jeder Bereich hat ein eigenes lokales Git-Repository, einen Prüfbericht, eine Ticketliste und ein Teamprotokoll. In diesem Beispiel entscheidest du, ob für den Support-Commit ein Ticket und anschließend eine Nachricht entstehen.

## Als Operator anmelden

Du brauchst Node.js 24, Git und die [entpackte OrgKit-Laufzeit](../../START.md) ab Version 1.12.0. Öffne dort ein Terminal. Der Test legt temporäre Git-Repositories an und führt die geprüften Beispieladapter unter deinem Betriebssystemkonto aus.

```sh
node qualification/portable/design.mjs . --separate --studio
```

1. Warte, bis im Terminal **OrgKit Studio** und **Private login file** erscheinen. Öffne die angezeigte lokale Adresse im Browser und die Datei `demo-access.txt` auf deinem Rechner.
2. Kopiere die Zeile unter **Operator** in **Access token** und wähle **Continue → company**. Die Datei enthält auch einen Zugang für **Planner** und die drei Commit-IDs. Halte sie privat.
3. Öffne über den Projektnamen **Operations → Deliveries**. Wähle bei Bedarf **All statuses**. Der Hub hat Web und Mobile bereits eingerichtet und beim Wechsel auf die zweite Version Support hinzugefügt.

| Bereich | Was du unter **Deliveries** siehst                      | Erwartetes Ergebnis                                                     |
| ------- | ------------------------------------------------------- | ----------------------------------------------------------------------- |
| Web     | `source/web/review` und `source/web/notify` sind `done` | Ein Ticket und eine Nachricht                                           |
| Mobile  | `source/mobile/review` ist `rejected`                   | Die Ablehnung bleibt nach dem Wechsel erhalten. Beide Listen sind leer. |
| Support | `source/support/review` ist `waiting`                   | Das Ticket wartet auf deine Entscheidung.                               |

## Den richtigen Commit finden

Öffne in **Operations** den Reiter **Actions**. Wähle eine Leseaktion, lass **Action input** auf `{}` und klicke auf **Invoke action**. Über **Actions** kommst du zurück zur Liste.

| Aktion                            | Was du prüfen kannst                                                          |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `source/support · head.current`   | Der Wert `commit` stimmt mit der Zeile `support` in der Zugangsdatei überein. |
| `source/support · result.current` | Der Bericht gehört zu genau diesem Commit und meldet `success`.               |
| `source/support · queue.recent`   | Hier erscheint das Ticket nach der ersten Freigabe.                           |
| `source/support · channel.recent` | Hier erscheint die Nachricht nach der zweiten Freigabe.                       |

Wiederhole den Vergleich mit `source/web` und `source/mobile`. Alle drei Bereiche verwenden im Beispiel den Projektnamen `werkstatt`. Der Pfad und die Commit-ID zeigen dir, welcher Bereich gemeint ist. Ein erfolgreicher Prüfbericht kann daher auch neben einer abgelehnten Ticketanfrage stehen.

## Über das Support-Ticket entscheiden

1. Öffne **Deliveries** und vergleiche bei `source/support/review` das Feld `commit` mit dem Support-Bericht. Mit **reject** endet dieser Ablauf ohne Ticket. Für den vollständigen Durchlauf wähle **approve**.
2. Wähle **Back to deliveries → Process due deliveries**. Damit verarbeitet der Hub alle fälligen Zustellungen. Prüfe unter **Actions**, dass `queue.recent` genau ein Support-Ticket mit dem passenden Commit enthält und `channel.recent` noch leer ist.
3. Wähle **Revisions → Reconcile now**. Wechsle zurück zu **Deliveries** und prüfe bei `source/support/notify` die Ticketnummer und den Commit.
4. Wähle **approve → Back to deliveries → Process due deliveries**. Lies unter **Actions** die Support-Nachricht mit `channel.recent`. Sie enthält dieselbe Commit-ID. Web behält seine Einträge und Mobile bleibt leer.

### Mehrere Instanzen in der Seitenleiste erkennen

Schließe **Operations** und wähle auf der Arbeitsfläche die Karte `source`. Im **Inspector** siehst du die lokale ID und das Paket `studio/portfolio`. Klappe **Inside this blueprint** auf. Alle drei Einträge haben denselben Titel. An den IDs `web`, `mobile` und `support` erkennst du, welche Instanz du öffnest.

Aus diesen IDs ergeben sich die vollständigen Pfade für die lokalen Verbindungen. Beim Git-Leser `source/web/repo` verweist `paths.REPOSITORY` auf das Web-Repository. Bei `source/web/check` verweist `paths.REPORT` auf den zugehörigen Prüfbericht. Vom Ordner der Betriebsrichtlinie aus liegen sie unter `../web/repo` und `../web/report.json`. Mobile und Support haben eigene Verzeichnisse. Diese Zuordnung legt der Empfänger fest.

Beende den Test mit **Strg+C** im Terminal. Die temporären Projekte und die Zugangsdatei werden verworfen.

## Ausfall und neue Mobile-Revision automatisch prüfen

Starte für diese Prüfung einen eigenen Lauf ohne Browser.

```sh
node qualification/portable/design.mjs . --separate
```

Ab OrgKit 1.16 lässt der automatische Test die Web-Nachricht bis nach dem Update offen. Der [Projektschutz](../../docs/auftraege.md) verhindert zunächst den Abbau. Die Nachricht behält ihre ID, während Support hinzukommt.

Der Test benennt kurz die Datei `.git/HEAD` im eigens erzeugten Mobile-Repository um. Nur `source/mobile/repo` fällt aus. Nach der Wiederherstellung erzeugt der Test einen neuen Mobile-Commit. Solange nur der alte Prüfbericht vorliegt, bleibt die neue Revision `unverified`. Erst ein passender Bericht löst eine neue Freigabeanfrage aus. Die ursprüngliche Ablehnung bleibt erhalten.

Bei Erfolg enthält `deployment` drei Repositories, vier Commits, sechs Freigaben, eine Ablehnung, drei Tickets und drei Nachrichten. Nach der Wiederherstellung sind alle zwölf Ressourcen gesund. Anschließend räumt der Test sie ab.

Alle Daten und Nachrichten bleiben lokal. Ein gemeinsames Betriebssystemkonto simuliert Herausgeber, Empfänger und Rollen. Eine unabhängige Abnahme durch andere Betreiber steht noch aus.
