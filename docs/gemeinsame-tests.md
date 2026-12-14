# Zwei Implementierungen desselben Ticketvertrags vergleichen

[English](shared-tests.md) · [Signierte Tests veröffentlichen](signierte-tests.md) · [Nachweise zusammenführen](mehrere-tests.md)

Billing verwendet eine Ticketliste in Node.js, Stock eine Implementierung in Python. Beide bieten `forge/queue@1.0.0` an. Mit `intake --suites … --by-output` prüfst du beide mit denselben Erwartungen und verlangst für jede Implementierung einen eigenen signierten Nachweis.

## Den Vergleich lokal ausführen

Starte im Stammverzeichnis einer vertrauenswürdigen [Laufzeit](../START.md) oder einer vorbereiteten Arbeitskopie. Du brauchst Node.js 24, Git und Python 3.12 mit SQLite unter dem Befehlsnamen `python`. Verwende eine isolierte Testumgebung. Die Übung führt native Adapter unter deinem Benutzerkonto aus und startet einen lokalen Hub.

```powershell
node qualification/authoring.mjs --compare
```

Das kontrollierte Beispiel führt acht Fälle aus, zwei für jeden der vier Ausgänge. Der Empfänger prüft vier signierte Berichte. Im anschließenden Betriebstest stehen vier Freigaben an. Jedes Projekt benötigt eine Freigabe für das Ticket und eine weitere für die Teamnachricht. Alle simulierten Rollen stehen unter derselben Verwaltung. Die Übung entfernt ihre temporären Ordner.

## Einen Export bis zur Komponente verfolgen

Der [Projekt-Blueprint](../examples/projects/blueprints/comparison.json) bietet sechs Ausgänge an. Beide Teams verwenden dieselben Git- und Chat-Komponenten in derselben Version. Pro Ausgang genügt dafür jeweils ein Bericht für beide Instanzen. Die Ticketkomponenten stammen von verschiedenen Herausgebern und brauchen je einen eigenen Nachweis.

| Projektexporte | Exakte Komponente und Ausgang | Signierter Test-Blueprint | Testexport |
| --- | --- | --- | --- |
| `head-a`, `head-b` | `forge/git@1.0.0#head` | `checks/project@1.0.0` | `head` |
| `queue-a` | `issues/tickets@1.0.0#queue` | `checks/project@1.0.0` | `queue` |
| `queue-b` | `partner/tickets@1.0.0#queue` | `peer/queue@1.0.0` | `inbox` |
| `channel-a`, `channel-b` | `chat/channel-log@1.0.0#channel` | `checks/project@1.0.0` | `channel` |

Bei Stock verweisen der Projektexport `queue-b` und der Testexport `inbox` beide auf `tracker.queue`. In der Prüfliste nennt `suiteSource.target` die exakte Komponentenversion und deren tatsächlichen Ausgang. Der gemeinsame Vertrag allein unterscheidet die Implementierungen nicht.

## Die Tests aus bereitgestellten Katalogen auswählen

Für die manuellen Befehle brauchst du aktuelle signierte Angebote und Register für das Projekt, alle Abhängigkeiten, beide Test-Blueprints und die vier Adapter. Lege deine eigenen Dateien `indexes.json` und `anchors.json` in einer privaten Arbeitskopie bereit. Bestätige Fingerabdruck und Bezugsort jedes Herausgebers unabhängig. Die [Anleitung zur Übernahme](uebernahme.md) erklärt beide Dateien. Im Beispiel enthält das Objekt `adapters` in `anchors.json` folgende Zuordnungen.

```json
{
  "forge/git": "localgit/reader@1.0.0",
  "issues/tickets": "localqueue/issues@1.0.0",
  "partner/tickets": "partner/reader@1.0.0",
  "chat/channel-log": "localchat/messages@1.0.0"
}
```

```powershell
node bin/orgkit.js intake office/comparison@1.0.0 catalog --as recipient/project@1.0.0 --indexes indexes.json --anchors anchors.json --suites 'checks/project@1.0.0,peer/queue@1.0.0' --by-output
```

Prüfe das Ziel, die Signaturschlüssel, die Prüfsummen, `suiteLinks` und `behaviorSuites`. Unter `forge/queue@1.0.0` erwartest du einen gemeinsamen Prüfwert in `suite` und zwei Einträge in `outputs`. Wenn die Vorschau vollständig ist und du sie freigeben möchtest, wiederhole den Aufruf mit `--review INTAKE_DIGEST`. Ersetze den Platzhalter durch den Wert von `review`. Lass OrgKit den Zielordner `catalog` selbst anlegen. Die Übernahme erteilt keine Ausführungsrechte.

Du wählst die Tests ausdrücklich aus. Ohne `--by-output` lehnt OrgKit zwei Testdefinitionen für denselben Vertrag ab. Mit dieser Option ordnet es auch eine einzelne Quelle den jeweiligen Ausgängen zu. Wählst du nur `checks/project@1.0.0`, bleibt der Ausgang der Partnerkomponente auf `missing-suite`. OrgKit überträgt keinen Test automatisch auf eine andere Implementierung.

## Vier Berichte vorbereiten und prüfen

```powershell
node bin/orgkit.js plan-checks catalog/draft.json --policy catalog/policy.json --releases catalog/bindings.json
node bin/orgkit.js find-harnesses catalog/draft.json --policy catalog/policy.json --releases catalog/bindings.json
node bin/orgkit.js prepare-checks catalog/draft.json checks/project@1.0.0 peer/queue@1.0.0 --policy catalog/policy.json --releases catalog/bindings.json --require-complete
```

Der erste Bericht zeigt vier offene Ausgänge und null geprüfte Nachweise. Die Suche listet passende Test-Blueprints auf. Im letzten Bericht erwartest du bei `expected` und `covered` jeweils 4. Kontrolliere die Auswahl und die Adapterzuordnungen. Wiederhole den letzten Befehl mit `--save prepared --review PREPARATION_DIGEST` und dem zugehörigen Freigabewert. Verwende `prepared/test-01` für `head`, `queue` und `channel` sowie `prepared/test-02` für `inbox`. Jeder Ordner enthält eigene Dateien für `harness.json` und `bindings.json`.

Nutze diese Dateien auf isolierten Testrechnern. Folge der [Anleitung zum Prüfen und Signieren](signierte-tests.md). Der Prüfschlüssel muss sich von allen ausgewählten Herausgeberschlüsseln unterscheiden. Kopiere `prepared/checks-template.json` nach `prepared/checks.json` und ergänze die vier signierten Nachweise, die vertrauenswürdigen Prüferdaten, die Freigabewerte der Berichte und gegebenenfalls die Pfade zu Testwerten.

```powershell
node bin/orgkit.js plan-checks catalog/draft.json --policy catalog/policy.json --releases catalog/bindings.json --checks prepared/checks.json --require-complete
```

Erwarte `matched` gleich 4 und `complete` gleich `true`. Im strengen Modus steht der Rückgabewert 2 für unvollständige Abdeckung und 1 für ungültige Eingaben. Auch eine vollständige Prüfliste erteilt keine Freigabe für eine Bereitstellung oder einen Workflow.

## Einen kompatiblen Test beitragen

Vergleiche die [ursprünglichen Fälle für queue](../examples/projects/blueprints/behavior.json) mit den [Fällen für inbox](../examples/projects/blueprints/peer-behavior.json). Veröffentliche einen signierten Test-Blueprint mit festen Abhängigkeiten ohne Workflows oder offene Anschlüsse zum Elternprojekt. Seine Komponenten müssen bereits zur angeforderten Auswahl gehören. Jeder Ausgang darf genau einem Test zugeordnet werden. Eingebettete Vertragstests lassen sich nicht ersetzen.

Übernimm pro Vertragsversion das vollständige Testobjekt einschließlich der Reihenfolge von Fällen und JSON-Schlüsseln. OrgKit bildet den Prüfwert über die kompakte JSON-Darstellung. Die Berichte für denselben Vertrag müssen auch denselben Prüfwert für die Testdaten haben. Beide Ticketlisten verwenden leere Testdaten. Nur für Git brauchst du den unabhängig ermittelten Commit. Übereinstimmende Ergebnisse belegen das geprüfte Verhalten. Eine allgemeine Austauschbarkeit der Implementierungen folgt daraus nicht.
