# Git, Tickets und Teamkommunikation als Blueprint übernehmen

[English](README.md) · [Katalog im Konfigurator](../projects/configure.html#reuse) · [Projektverbindungen](../../docs/projektziele.md) · [Selbst veröffentlichen](publish.html#de) · [Getrennte Schlüssel](../../docs/getrennte-herausgeber.md)

## Eine Vorlage auswählen

Entpacke die [geprüfte Laufzeit 1.36.0](../../START.md) in ein privates Verzeichnis. Öffne dort mit Node.js 24 ein Terminal. Mit diesem Befehl überprüfst du eine vollständige Übergabe ohne Zugangsdaten und ohne laufende Dienste.

```sh
node qualification/project-directory.mjs
```

Das Beispiel findet ein Engineering-Projekt mit Gitea, CI und Matrix über drei signierte Verzeichnisse. Es prüft zwölf Definitionen und erstellt einen übergeordneten Entwurf. Die Testschlüssel stammen aus derselben Umgebung. Das Beispiel prüft den technischen Ablauf. Für unabhängige Veröffentlichungen musst du jeden Schlüssel und die zugehörige Adresse separat bestätigen.

Öffne `examples/projects/configure.html` und wähle Deutsch. Wähle oben den Git-Zugang, die Art des Projektaufbaus und den Teamkanal. Unter **Katalog** kannst du eine Vorlage auch ohne eigene Verbindungsdatei übernehmen.

| Ebene | Was du übernehmen kannst |
| --- | --- |
| Verträge und Komponenten | Vier Verträge, acht Komponenten und zwei separat signierte Adapter für Git, Tickets und Nachrichten. Die Einrichtung erzeugt die CI-Regeln und den geprüften Ticketadapter vor Ort. |
| Team | Vier Kombinationen aus Ticketdienst und Teamkanal. Der übergeordnete Entwurf liefert die Git-Revision. |
| Projekt | 16 Kombinationen aus vier Git- und CI-Varianten, zwei Kanälen und zwei Aufbauarten. |
| IT-Bereich | Jeder Bereich übernimmt ein Projekt und gibt den Projektcode weiter. |
| Organisation | Jede Organisation bindet einen Bereich ein und reicht dessen Schnittstellen nach außen weiter. |

Für ein vollständiges Beispiel nutze einen neuen Ordner neben dem Laufzeitordner.

```sh
node bin/orgkit.js starter blueprint agency/rollout ../rollout --policy examples/project-directory/sample/policy.json --from organisations/engineering-gitea-ci-matrix@1.0.0
node bin/orgkit.js design ../rollout/blueprint.json --policy examples/project-directory/sample/policy.json
node bin/orgkit.js studio ../rollout/blueprint.json --policy examples/project-directory/sample/policy.json
```

In der Vorschau siehst du die benötigte Eingabe `project`, vier Ressourcen und zwei Freigaben. Der Entwurf erhält keine Betriebsrechte. Für einen einzelnen Desk zeigt der Konfigurator die Variante mit `--part` an.

## Ein Team ohne das bisherige Projekt übernehmen

Wähle im Katalog **Team**. Der Konfigurator zeigt den Exportbefehl. Für die vier Teamvorlagen brauchst du bei der Übergabe auf beiden Seiten `--part`. Die 48 vollständigen Vorlagen nutzen das bisherige Format. Die [deutsche Anleitung](../../docs/team-uebergabe.md) zeigt, wie du den Eingang prüfst und deinen eigenen Git-Leser anschließt. Die signierten Beispielverzeichnisse behalten ihre Adressen aus Version 1.31.0.

## Öffentliche Quellen verwenden

```sh
node bin/orgkit.js intake organisations/engineering-gitea-ci-matrix@1.0.0 ../received --catalog-only --indexes examples/project-directory/sample/online-indexes.json --anchors examples/project-directory/sample/online.json
```

Vergleiche die Absender, Freigaben, Prüfsummen und den Zielordner. Prüfe `ready`, `issues` und `indexErrors`. Nur wenn du die Vorschau akzeptierst, wiederhole den Befehl mit `--review PRUEFSUMME` und dem ausgegebenen Wert von `review`. Die beiden lokalen Dateien `indexes.json` und `sources.json` ersetzen die Online-Dateien für einen Offline-Versuch.

Zum Weitergeben nutze [den Export](../../docs/transfer.md) mit der Richtlinie des Empfängers. Jede Vorschau braucht eine eigene Prüfung. Verteile ausschließlich die freigegebenen Definitionen. Verbindungsdateien, Schlüsselverzeichnisse und Dienstzustände bleiben privat.

## Eigene Projekte betreiben

Die Einrichtung für verschachtelte Organisationen unterstützt den geprüften Engineering-Aufbau mit Gitea, CI und Matrix. Für ein einzelnes Projekt mit lokaler Arbeitskopie nutze die [Einzelprojekteinrichtung](../../docs/git-nachlauf.md#eigenes-projekt-mit-ticketdienst-und-teamprotokoll).

Der [Offline-Konfigurator für Organisationen](configure.html#de) erzeugt direkt die private Datei für den Installer. Trage je Team die ID, den Projektcode, die Gitea- und Matrix-Adressen sowie den CI-Kontext und den CI-Benutzernamen ein. Prüfe die Vorschau. Speichere die Datei als `../private/teams.json` und lege die drei angezeigten Zugangsdateien je Team separat an. Die Datei eines Einzelprojekts hat ein anderes Format.

1. Alternativ lege die [private Teamdatei](../../docs/projektziele.md#dateien-für-den-betrieb-vorbereiten) mit ein bis zwölf Teams an. Jedes Team braucht ein eigenes Repository, einen eigenen Raum und getrennte Zugänge für Leser, Ticketdienst und Matrix. Verwende einen neuen Ordner außerhalb von Git und der Cloud-Synchronisierung.
2. Wähle einen der folgenden Befehle. Der erste verwendet die Vorlage der geprüften Laufzeit. Der zweite verwendet ein separat geprüftes, lokales Register. Ersetze `POLICY_SHA256` durch die bestätigte Prüfsumme der Empfängerrichtlinie. Die Einrichtung startet keine Dienste.

```sh
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --port 4360
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --policy ../received/policy.json --sha256 POLICY_SHA256 --port 4360
```

Prüfe `company.json`, `policy.json`, `worker/policy.json`, `worker/check/rule.json` und `worker/issues/rule.json` im neuen Ordner. Vergleiche bei jedem Team insbesondere die vollständigen Pfade und Ziele. Für das Team `web` lautet der Ticketpfad `projects/web/imported/imported/desk/tracker`.

Starte nach der Prüfung mit `node bin/orgkit.js team ../private/stack` und öffne **portfolio**. Planner und Operator entscheiden getrennt über den Vorschlag. Das Ticket und die Nachricht haben eigene Freigaben. Kurz vor dem ersten Schreibversuch prüft der Worker den Git-Stand und die CI erneut. Zwischen Prüfung und Ticketerstellung kann sich das Repository noch ändern. Verwende zuerst Testziele. Freigegebene Vorgänge können für andere sichtbar sein. Native Adapter laufen mit deinen Benutzerrechten.

Die Einrichtung übernimmt keine bestehenden Daten. Die schrittweise Erweiterung des alten Portfolios und der eigenständige Portfolio Audit 1.2 setzen andere Pfade voraus. Eine zurückgezogene Veröffentlichung ändert einen bereits installierten Worker nicht automatisch.

## Updates bei offener Freigabe

Mit der [Anleitung für den Versionswechsel](../../docs/organisationswechsel.md) kannst du vor der Ersteinrichtung drei geprüfte Stände vorbereiten und später zusätzliche Ticket- und Nachrichtenzähler aktivieren. Für [spätere Veröffentlichungen](../../docs/spaetere-updates.md) beginnst du mit einem Stand und bewahrst deinen eigenen Signaturschlüssel getrennt auf. Der ursprüngliche Beispielkatalog enthält nur den ersten Stand. Wenn ein Update abbricht, [prüfe den offenen Vorgang und die letzte erfolgreiche Revision](../../docs/wiederherstellung.md).
