# Ein unterbrochenes Organisationsupdate wiederherstellen

[English](organisation-recovery.md) · [Geplante Versionen](organisationswechsel.md) · [Spätere Versionen](spaetere-updates.md) · [Allgemeine Hub-Wiederherstellung](recovery.md)

Im Arbeitsbereich `portfolio` zeigt die Revisionsnummer die letzte erfolgreiche Bereitstellung. Ein unterbrochenes Update kann einzelne Ressourcen bereits verändert haben. **Prüfe vor der nächsten Freigabe den tatsächlichen Git-Stand, das CI-Ergebnis, die Gitea-Tickets, die Matrix-Nachrichten und die offenen Zustellungen.** Behebe zuerst die Ursache der Unterbrechung. Während der Pause setzt der Hub den Versand und den automatischen Abgleich aus.

## Ziel auswählen

| Situation | Auswahl | Freigegebene Datei für die Prüfsumme |
| --- | --- | --- |
| Der Betrieb pausiert und du möchtest den unterbrochenen Entwurf durch einen anderen ersetzen | Ausschließlich die letzte erfolgreiche Revision, etwa `1` | Datei dieser Revision, etwa `company.json` |
| Der Betrieb pausiert und du möchtest den Versuch abschließen, auch wenn er der letzten Revision entspricht | `resume` | Datei des unterbrochenen Updates, etwa `final-company.json` |
| Der Betrieb läuft und du möchtest zu einer früheren Konfiguration zurückkehren | Eine frühere erfolgreiche Revision aus dem Verlauf | Datei dieser Revision |

Beide Wege erzeugen bei Erfolg eine **neue Revision**. Der Hub verwendet für eine Wiederherstellung den gespeicherten Blueprint, seine Eingaben und die festgelegten Paketversionen. Er setzt weder die Warteschlange noch die Zähler auf frühere Werte zurück. Bereits erstellte Tickets und gesendete Nachrichten bleiben bestehen. Verlangt der Hub den Abschluss des bisherigen Plans, lass das Journal unverändert und schließe zuerst genau diesen Vorgang ab.

## In Studio prüfen

1. Öffne als Planer über die Schaltfläche mit Projekt und Revision **Workspace operations → Revisions**. Wähle **Review #1** für Revision 1 oder **Review interrupted deployment** für den gespeicherten Versuch.
2. Prüfe die Zielprüfsumme, Änderungen, Ziele und den Schutz offener Zustellungen. Achte darauf, ob der Vorschlag den unterbrochenen Versuch ersetzt. Wähle **Submit restoration** oder **Submit recovery**.
3. Öffne als zweite Person mit Betreiberrechten **Workspace operations → Proposals**. Prüfe den Vorschlag und den Vergleich mit der laufenden Version. Achte auf die Bestätigung, dass der Hub die Vorschau des Planers geprüft hat. Wähle **Approve deployment** nur bei Zustimmung. Lehne überholte Vorschläge ab.

## Lokale Kommandozeile nutzen

Arbeite mit Node.js 24 im Ordner der entpackten [Laufzeit](../START.md). Das [Hilfsprogramm](../examples/project-directory/recover.mjs) unterstützt die verschachtelten Versionen mit Gitea, CI, Issues und Matrix auf `127.0.0.1`. Ersetze `4360` durch den geprüften Hub-Port. Jede Person verwendet in einer getrennten privaten Sitzung ausschließlich ihren eigenen Zugang über `ORGKIT_TOKEN`.

Das Programm verlangt das Vieraugenprinzip und den Schutz offener Zustellungen. Teams, Komponenten, Verträge, Adapter, Arbeitsabläufe und Ziele müssen unverändert bleiben. Es erlaubt nur `check` und `update`. Für Datenübertragungen, den Abbau oder eine unterbrochene Erstbereitstellung gilt die [allgemeine Anleitung](recovery.md).

**Betrieb.** Prüfe vor und nach der Änderung [Verlauf, Ressourcen und Zustellungen](hub.md#http-and-cli). Bei mehr als 100 sichtbaren Aufträgen kannst du die vollständige Warteschlange in Studio durchsehen. Behandle die Ergebnisse vertraulich.

```sh
node bin/orgkit.js api history --url http://127.0.0.1:4360 --project portfolio
node bin/orgkit.js api status --url http://127.0.0.1:4360 --project portfolio
node bin/orgkit.js api deliveries --url http://127.0.0.1:4360 --project portfolio
```

**Planung.** Ersetze `TARGET_SHA256` durch die separat bestätigte SHA-256-Prüfsumme der gewählten Organisationsdatei in Kleinbuchstaben. Für den gespeicherten Versuch ersetze `1` in beiden Befehlen durch `resume`. Prüfe die private Vorschau und verwende anschließend ihren Wert `historyReview` als `HISTORY_REVIEW`, um denselben Plan einzureichen.

```sh
node examples/project-directory/recover.mjs preview 4360 1 TARGET_SHA256
node examples/project-directory/recover.mjs propose 4360 1 TARGET_SHA256 HISTORY_REVIEW
```

**Freigabe.** Verwende den Wert `review` des eingereichten Vorschlags als `REVIEW`. Bestätige dieselbe Zielprüfsumme unabhängig. Prüfe Revision, Paketversionen, Ausgaben und Änderungen an den Ressourcen. Übernimm den Wert `approval` als `APPROVAL` nur bei Zustimmung.

```sh
node examples/project-directory/recover.mjs inspect 4360 REVIEW TARGET_SHA256
node examples/project-directory/recover.mjs apply 4360 REVIEW TARGET_SHA256 APPROVAL
```

Vorschläge verfallen nach fünf Minuten und bei einem Neustart. Falls eine Prüfung fehlschlägt, lies den [Verlauf](spec.md#hub-deployment-recovery) erneut und beginne mit einer neuen Vorschau. Prüfe nach Erfolg die neue Revision, das Ende der Pause, den Zustand der Ressourcen und die zuvor offenen Zustellungen. Gib jedes Ticket und jede Nachricht gesondert frei.

## Lokal erproben

```sh
node --test --test-name-pattern="two nested projects" tests/project-destinations.test.js
```

Die Probe nutzt temporäre Testidentitäten und lokale HTTP-Dienste, die Gitea und Matrix nachbilden. Sie unterbricht Stock zweimal, während bei Billing Arbeit ansteht. Sie prüft die Wiederherstellung nach dem Neustart, die Ablehnung eines unzulässigen Wechsels und das Fortsetzen des offenen Vorgangs. Entziehe für diese Probe niemals produktive Zugangsdaten.
