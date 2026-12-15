# Eine erst nach der Bereitstellung veröffentlichte Version übernehmen

[English](late-updates.md) · [Organisationsformular](../examples/project-directory/configure.html#de) · [Vorab geplante Updates](organisationswechsel.md) · [Wiederherstellung](wiederherstellung.md)

Du arbeitest mit getrennten Herausgebern? [Veröffentlicht jede Ebene mit einem eigenen Schlüssel](getrennte-herausgeber.md). Dann entfallen die Schritte zur gemeinsamen Erzeugung des Testkatalogs.

Beginne mit einer signierten Engineering-Version. Später kommen je Team die Zahl der angelegten Tickets und dann die Zahl der bestätigten Nachrichten hinzu. **Die Katalogaktualisierung stellt einen Entwurf zur Auswahl. Die Bereitstellung erfordert einen eigenen Vorschlag und eine gesonderte Freigabe.** Die Zähler beruhen auf den Belegen dieser Installation.

Öffne im Ordner der entpackten [Laufzeit](../START.md) ein Terminal mit Node.js 24. Bewahre private Dateien und Schlüssel außerhalb der Laufzeit, von Git und der Cloud-Synchronisierung auf. Schütze die Installation und die übergeordneten Ordner vor fremden Schreibzugriffen. Die Beispiele verwenden benachbarte Ordner auf einem Testrechner. Ersetze die Platzhalter für Prüfsummen durch bestätigte SHA-256-Werte in Kleinbuchstaben.

## 1. Erste Version veröffentlichen

Für die lokale Probe erzeugt der folgende Befehl einen öffentlichen Ordner und einen getrennten privaten Schlüsselordner. Beide müssen neu sein.

```sh
node examples/project-directory/publish-edition.mjs ../edition0 ../publisher-keys 0
```

Der Befehl signiert zwölf Definitionen mit drei gemeinsam verwalteten Testidentitäten. Unabhängige Herausgeber können [jede Ebene separat entwerfen](organisation-updates.md#publish-from-your-own-repository) und ihre eigenen Schlüssel behalten. Gib nur den öffentlichen Versionsordner weiter. Bestätige für jede Version die Fingerabdrücke der Herausgeber und die Prüfsumme der vollständigen, auf Lesezugriffe beschränkten `policy.json` über einen getrennten vertrauenswürdigen Weg. Notiere den bestätigten Wert für Version 0 als `POLICY_SHA256`. Eine mitgelieferte Prüfsumme allein belegt keine Herkunft.

## 2. Als Empfänger installieren

Wähle im Formular **Spätere Versionen übernehmen**. Speichere `../private/teams.json` für ein bis zwölf Teams und bereite [drei getrennte Zugangsdateien je Team](projektziele.md) vor. Nutze getrennte Test-Repositories, CI-Prüfungen und Matrix-Räume. Begrenze Team-IDs auf 40 Zeichen und vermeide Überschneidungen mit den erzeugten Namen, die mit `tickets-` oder `notices-` beginnen.

```sh
node bin/orgkit.js keygen ../private-key/selector
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --policy ../edition0/policy.json --sha256 POLICY_SHA256 --recipient-key ../private-key/selector.key --port 4360
```

Erzeuge den Empfängerschlüssel einmalig. Sichere ihn separat und halte ihn aus der Installation und allen Veröffentlichungen heraus. Notiere den angezeigten Fingerabdruck des Empfängers. Dieses Profil erfordert eine neue Installation ohne `--updates`. Prüfe vor dem Start den Organisationsentwurf, Hub-Rollen und Freigabewege, Worker-Rechte, CI-Regeln und Ziele.

```sh
node bin/orgkit.js team ../private/stack
```

Der Starter betreibt die Dienste unter einem Konto. Bewahre die angezeigten Zugangsdaten privat auf. Native Adapter arbeiten mit den Rechten dieses Kontos. Freigegebene Aktionen können in echten Diensten schreiben. Öffne in Studio **portfolio**. Lass den Planner die erste Bereitstellung vorschlagen und einen anderen Operator diese prüfen und anwenden. Lass die Dienste weiterlaufen.

## 3. Nächsten Katalog veröffentlichen und prüfen

Erst jetzt erzeugt der Testherausgeber Version 1 auf Grundlage des bestätigten Vorgängers. Der neue Ordner enthält die bisherigen Einträge sowie vier neue Blueprints.

```sh
node examples/project-directory/publish-edition.mjs ../edition1 ../publisher-keys 1 ../edition0/policy.json POLICY_SHA256
```

Bestätige als Empfänger die neue Prüfsumme der Richtlinie als `NEXT_SHA256`. Die lokale Vorschau benötigt weder Signaturschlüssel noch Hub-Zugang.

```sh
node examples/project-directory/refresh.mjs ../private/stack 1 ../edition1/policy.json NEXT_SHA256
```

Prüfe die fünf Versionen einschließlich deiner privaten Auswahl, die Fingerabdrücke der Herausgeber, die Prüfsummen und die neuen Ausgaben. Die Vorschau zeigt Dateinamen und Prüfsumme des Entwurfs, ohne ihn zu speichern. Notiere `sha256` aus der Vorschau als `TARGET_SHA256`. Verwende `review` als `CATALOG_REVIEW` nur bei Zustimmung.

```sh
node examples/project-directory/refresh.mjs ../private/stack 1 ../edition1/policy.json NEXT_SHA256 --review CATALOG_REVIEW --recipient-key ../private-key/selector.key
```

Erwartet werden `installed: true` und `deployed: false`. In der Installation hält `registry/policy.json` die ursprüngliche Auswahl fest. Der Hub liest die zuletzt aktualisierte `policy.json` im Installationsordner. Diese Änderung macht offene Bereitstellungspläne ungültig. Der laufende Stand, die Rechte des Workers und wartende Zustellungen bleiben erhalten. Tickets und Nachrichten erfordern weiterhin gesonderte Entscheidungen.

## 4. Geprüften Entwurf bereitstellen

Prüfe nach erfolgreicher Katalogaktualisierung die Datei `../private/stack/next-company.json`. Vergleiche ihre Prüfsumme mit `TARGET_SHA256`, etwa mit `Get-FileHash` oder `sha256sum`. Beide Rollen setzen in getrennten privaten Terminals jeweils nur ihren eigenen Hub-Zugang in `ORGKIT_TOKEN`. Der Planner führt den ersten Befehl aus. Der Operator nutzt dessen neue Vorschlagskennung `REVIEW` im zweiten Befehl, prüft Versionswechsel, Ressourcen, Ziele und Ausgaben und verwendet den zurückgegebenen Wert `approval` nur bei Zustimmung als `APPROVAL`.

```sh
node examples/project-directory/adopt.mjs propose 4360 ../private/stack/next-company.json TARGET_SHA256
node examples/project-directory/adopt.mjs inspect 4360 REVIEW TARGET_SHA256
node examples/project-directory/adopt.mjs apply 4360 REVIEW TARGET_SHA256 APPROVAL
```

Veröffentliche für die zweite Änderung auf Grundlage von Version 1.

```sh
node examples/project-directory/publish-edition.mjs ../edition2 ../publisher-keys 2 ../edition1/policy.json NEXT_SHA256
```

Wiederhole beide Katalogbefehle mit Stufe `2`, `../edition2/policy.json`, der separat bestätigten Prüfsumme und einer neuen Katalogprüfung. Wiederhole die Bereitstellung mit `final-company.json`, ihrer eigenen Prüfsumme, einem neuen Vorschlag und einer neuen Freigabe. Der Hilfsbefehl erlaubt nur den Wechsel von der aktiven zur jeweils nächsten Version.

## Wiederaufnahme und Grenzen

- **Veröffentlichung unterbrochen.** Gib unvollständige Dateien nicht weiter. Nutze einen neuen Zielordner und den letzten bestätigten Stand mit den ursprünglichen Schlüsseln. Scheiterte bereits die erste Schlüsselerzeugung vor jeder Veröffentlichung, starte die Probe mit neuen Ordnern.
- **Katalogaktualisierung unterbrochen.** Sobald der schreibende Prozess beendet ist, öffne erneut die Vorschau derselben Version. Übereinstimmende Teildaten sind wiederverwendbar. Bei `alreadyAvailable: true` enthält der Hub-Katalog diese Version bereits. Prüfe in Studio den tatsächlich bereitgestellten Stand. Wiederhole bei Bedarf die bestätigte Katalogaktualisierung mit den geprüften Eingaben.
- **Konflikt oder veraltete Freigabe.** Halte bei abweichenden Dateiinhalten, Schlüsseln, Einstellungen oder Freigaben an. Prüfe die vertrauenswürdigen Originale und wiederhole die Prüfung. Lehne überholte offene Vorschläge in Studio ab. Ändere keine Registerindizes, offenen Aufträge oder Sperren von Hand.

Herausgeber, Verträge, Komponenten und Ziele bleiben gleich. Die Probe unterstützt keine Nachrüstung älterer Installationen, Wechsel von Signaturschlüsseln oder Datenmigration. Erneuere die Zugangsdaten der Dienste separat und bewahre den ursprünglichen Signaturschlüssel des Empfängers auf. Gemeinsam verwaltete Testidentitäten belegen keine unabhängige Nutzung.
