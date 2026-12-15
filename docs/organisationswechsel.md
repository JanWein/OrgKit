# Ein Update mit offenen Tickets übernehmen

[English](organisation-updates.md) · [Spätere Veröffentlichungen](spaetere-updates.md) · [Einrichtung](../examples/project-directory/START-DE.md) · [Freigaben](auftraege.md) · [Wiederherstellung](wiederherstellung.md)

Du arbeitest mit getrennten Herausgebern? [Veröffentlicht jede Ebene mit einem eigenen Schlüssel](getrennte-herausgeber.md). Dann entfallen die Schritte zur gemeinsamen Erzeugung des Testkatalogs.

Ein IT-Bereich möchte pro Projekt die angelegten Tickets sehen. Später kommen die bestätigten Teamnachrichten dazu. Die Schalter für die beiden Freigaben, der Git-Leser, die CI-Prüfung, die Ziele und die ausführbaren Programme bleiben gleich.

| Stand | Team und Projekt | IT-Bereich, Organisation und lokale Auswahl | Zusätzliche Ergebnisse für das Team `web` |
| --- | --- | --- | --- |
| Ausgangslage | 1.1.0 | 1.0.0 | CI-Status unter `web` |
| Tickets | 1.2.0 | 1.1.0 | `tickets-web.opened` |
| Nachrichten | 1.3.0 | 1.2.0 | `notices-web.tickets` und `notices-web.messages` |

Die Zähler stammen aus den lokalen Belegen dieser Installation. Ein Repository oder Matrix-Raum kann weitere Einträge enthalten. Prüfe, wer diese Ergebnisse sehen darf. Die neuen Ausgaben vergeben keine zusätzlichen Aktionsrechte.

## Neue Testumgebung vorbereiten

Verwende die [geprüfte Laufzeit](../START.md) mit Node.js 24. Öffne das Terminal im Laufzeitordner. Die folgenden Verzeichnisse sollten neu sein und außerhalb von Git und der Cloud-Synchronisierung liegen. Für eine Probe kannst du die signierten Veröffentlichungen lokal erzeugen.

```sh
node examples/project-directory/editions.mjs ../rehearsal
```

Der Befehl erzeugt drei Testidentitäten unter gemeinsamer Kontrolle. Prüfe die zurückgegebene Richtlinie und die Prüfsumme. Bestätige bei fremden Herausgebern die Schlüssel und die Richtlinie über einen getrennten, vertrauenswürdigen Weg. Die [Anleitung für Herausgeber](organisation-updates.md#publish-from-your-own-repository) beschreibt, wie jedes Team seine eigenen Entwürfe mit den geprüften Vorlagen der anderen erstellen kann.

Bereite im [Formular für Organisationen](../examples/project-directory/configure.html#de) eine private Teamdatei mit ein bis zwölf Teams und getrennten Testzielen vor. Verwende IDs mit höchstens 40 Zeichen. Vermeide Namen, die mit `tickets-` oder `notices-` und einer anderen Team-ID zusammenfallen. Bereite die [drei Zugangsdaten je Team](projektziele.md) vor. Ersetze `POLICY_SHA256` durch die bestätigte Prüfsumme der Richtlinie.

```sh
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --policy ../rehearsal/policy.json --sha256 POLICY_SHA256 --updates --port 4360
```

Bei eigenen Veröffentlichungen behalte die Reihenfolge der Felder in den Workflow-Regeln bei. Die Laufzeit bezieht sie in die Identität einer Zustellung ein. Die Einrichtung prüft alle 20 Veröffentlichungen und unterschreibt drei lokale Teamauswahlen. Sie startet keine Dienste. Prüfe vor dem Start die Entwürfe `company.json`, `next-company.json` und `final-company.json`, die Ziele, Hub-Rollen und Freigabewege, die Worker-Richtlinie sowie die lokalen CI-Regeln. Notiere die Prüfsummen der beiden Folgeentwürfe getrennt. Diese PowerShell-Befehle zeigen sie an.

```powershell
Get-FileHash ../private/stack/next-company.json
Get-FileHash ../private/stack/final-company.json
```

Verwende für die Befehle unten jeweils den bestätigten SHA-256-Wert in Kleinbuchstaben. Starte die geprüfte Umgebung mit `node bin/orgkit.js team ../private/stack`. Native Adapter arbeiten mit den Rechten deines Kontos. Freigegebene Aktionen können für andere sichtbar sein. Bewahre die vom Starter angezeigten Zugangsdaten privat auf. Öffne im Studio das Projekt **portfolio**. Lass den Planner die erste Bereitstellung vorschlagen und den Operator diese gesondert prüfen und freigeben.

## Eine Änderung prüfen und anwenden

Nutze für beide Rollen getrennte private Terminals. Jede Rolle setzt nur ihren eigenen Hub-Zugang in `ORGKIT_TOKEN`. Verwende den beim Start geprüften lokalen Port. Der erste Befehl ist für den Planner, die beiden folgenden für den Operator.

```sh
node examples/project-directory/adopt.mjs propose 4360 ../private/stack/next-company.json TARGET_SHA256
node examples/project-directory/adopt.mjs inspect 4360 REVIEW TARGET_SHA256
node examples/project-directory/adopt.mjs apply 4360 REVIEW TARGET_SHA256 APPROVAL
```

1. Ersetze `TARGET_SHA256` durch die zuvor bestätigte Prüfsumme der gewünschten Datei. Der Vorschlag liefert `review`.
2. Ersetze `REVIEW` durch diesen Wert. Prüfe als Operator die fünf geänderten Blueprint-Versionen, die Ausgaben, Ziele und Ressourcen. Studio zeigt unter **Proposals** zusätzlich den Versionsvergleich. Bei offenen Jobs mit betroffenem Ziel muss der Betreiber die Zustellung klären und den Vorschlag erneuern.
3. Verwende nur bei Zustimmung den angezeigten Wert `approval` für `APPROVAL`. Wenn der Vorschlag abläuft, beginne mit einer neuen Prüfung. Der Planner prüft den Plan vor dem Einreichen. Ändert sich der Plan während der Übermittlung, lass den Operator den gemeldeten Vorschlag zuerst in Studio ablehnen. Die Ticket- und Nachrichtenfreigaben bleiben separate Entscheidungen.

Nach der ersten Übernahme kannst du dieselben Schritte mit `final-company.json` und der zugehörigen Prüfsumme wiederholen. Die erste Änderung betrifft Ticket- und Kanalkomponente, die zweite den Kanal. Das System prüft die gespeicherten Zustellungen vor der Übernahme erneut. Bei unveränderten Regeln und konkreten Bindungen kann ein offener Auftrag unter derselben Kennung weiterlaufen. Ändere keine gespeicherten Aufträge von Hand.

## Grenzen

Dieses Profil gilt für neue, vorab vorbereitete Installationen mit Gitea, CI und Matrix. Alle drei Stände müssen bei der Einrichtung bereits prüfbar sein. Der kurzlebige lokale Signaturschlüssel wird anschließend gelöscht. Die Hilfsbefehle steuern die beiden aufeinanderfolgenden Wechsel. Berechtigte Nutzer können über die allgemeine Hub-Schnittstelle eigene Vorschläge einreichen. Ein späterer Austausch von Schlüsseln, Anbietern, Dienstzielen oder Projektdaten setzt eine eigene Prüfung voraus. Überschreibe keine bestehende Installation.
