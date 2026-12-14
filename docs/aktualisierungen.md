# Eine neue Blueprint-Version im Entwurf prüfen

[English](updates.md) · [OrgKit 1.22.0 starten](../START.md) · [Offene Aufträge schützen](auftraege.md)

Dein Entwurf `team/company` bindet über den Knoten `source` ein signiertes Projektportfolio ein. Version 1.0.0 enthält Web und Mobile. Prüfe, welche Ressourcen und Freigaben mit Support in Version 1.1.0 hinzukommen. Ab OrgKit 1.15.0 kannst du die geprüften Abhängigkeiten für die Übergabe an den Betreiber festschreiben. Der Vergleich braucht keine Ausführungsrechte für Adapter.

## In Studio vergleichen

Starte im Stammverzeichnis der entpackten OrgKit-Laufzeit mit Node.js 24. Für die Übung reichen ein beschreibbares temporäres Verzeichnis und eine lokale Verbindung zu `127.0.0.1`.

```sh
node qualification/portable/design.mjs . --studio
```

1. Öffne die Adresse hinter **OrgKit Studio**. Öffne die Datei hinter **Private login file** lokal. Kopiere nur die Zeile unter **Designer** in **Access token** und wähle **Continue → comparison**. Halte die Datei privat.
2. Öffne oben das Menü **company → Review updates**. Wechsle unter **Update source** von **Keep 1.0.0** zu **Use 1.1.0**. Der Arbeitsbereich **comparison** kennt beide Versionen. **initial** und **update** zeigen jeweils nur einen der beiden Katalogstände.
3. Aktiviere für die Übergabe **Pin dependencies** und wähle **Preview changes**. Ohne Häkchen übernimmst du nur die gewählten Versionswechsel.
4. Kontrolliere unter **Design preview** die Änderungen aus der Tabelle. Prüfe unter **Pinned blueprint → Frozen requests** die Versionen für alle elf Anforderungen. Vergleiche unter **Signed releases** die Werte **SHA-256** und **Signer** mit den erwarteten Paketen. Halte den SHA-256-Wert des gesamten Blueprints unter **Pinned blueprint** für die Übergabe fest.
5. Wähle **Cancel**, um die Vorschau zu verwerfen, oder **Stage updates**, um die Änderungen zu übernehmen. Studio prüft erneut. Weicht das Ergebnis ab, bleibt der Entwurf unverändert. Lade bei einem Katalogwechsel den Arbeitsbereich neu und prüfe die Vorschau erneut.

| Bereich       | Erwartetes Ergebnis                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Resources** | 8 → 12. Unter `source/support/` kommen Git-Leser, Commit-Prüfung, Ticketverwaltung und Teamprotokoll hinzu.                                            |
| **Workflows** | 4 → 6. Für `source/support/review` und `source/support/notify` steht jeweils **Approval required**. Ticket und Nachricht brauchen getrennte Freigaben. |
| **Exports**   | **No changes**. `team/company` gibt weiterhin nur `web` und `mobile` nach außen weiter.                                                                |

Prüfe unter **Code** den Wert `nodes.source.use`. Er wechselt von `studio/portfolio@1.0.0` zu `studio/portfolio@1.1.0`. Die eigene Version von `team/company` bleibt unverändert. Mit **Pin dependencies** enthält `metadata["orgkit.dependencies"]` die geprüften Versionen. Schließe den Dialog und speichere den Entwurf über **company → Download blueprint**. **Undo** oder **Strg+Z** stellt den vorherigen Entwurf einschließlich seiner Abhängigkeiten wieder her.

## Mit zwei Katalogständen in der CLI prüfen

Lass Studio laufen. Öffne ein zweites Terminal im selben Laufzeitverzeichnis. Ersetze in allen Befehlen `DEMO` durch den vollständigen Pfad zum Ordner der Datei `demo-access.txt`. Behalte die Anführungszeichen bei. Die CLI liest den ursprünglichen Entwurf von der Festplatte. Änderungen im Browser sind davon unabhängig.

Die Übung hat `updates.json` bereits angelegt. Jeder Schlüssel bezeichnet einen Knoten auf der obersten Ebene.

```json
{ "source": "studio/portfolio@1.1.0" }
```

`--before-policy` bestimmt den bisherigen Katalog, `--policy` den neuen. Enthält ein Katalog beide Versionen und ihre Abhängigkeiten, genügt `--policy` allein. Verwende `--pin` für Vorschau und Speichern. Für einen einfachen Versionswechsel in einem noch nicht festgeschriebenen Entwurf kannst du die Option bei beiden Aufrufen weglassen.

```sh
node bin/orgkit.js review-update "DEMO/team/blueprint.json" "DEMO/updates.json" --policy "DEMO/update/policy.json" --before-policy "DEMO/initial/policy.json" --pin
```

Prüfe die Änderungen und Warnungen. Im Beispiel ist `warnings` leer. Unter `pinned.dependencies.selections` findest du für jede Anforderung die Version, die Prüfsumme und den Fingerabdruck des Herausgebers.

- `review` umfasst beide Entwürfe und den Vergleich einschließlich unveränderter Abhängigkeiten. Ersetze damit `PRUEFWERT` beim Speichern. Ein Wechsel zwischen den Varianten mit und ohne `--pin` erfordert eine neue Vorschau.
- `pinned.sha256` gehört zum neuen Blueprint. Dieser Wert begleitet die Datei zum Betreiber.

```sh
node bin/orgkit.js review-update "DEMO/team/blueprint.json" "DEMO/updates.json" --policy "DEMO/update/policy.json" --before-policy "DEMO/initial/policy.json" --pin --save "DEMO/entwurf-neu.json" --review PRUEFWERT
node bin/orgkit.js hash "DEMO/entwurf-neu.json"
```

Die CLI prüft erneut und erstellt ausschließlich eine neue Datei. Das Original bleibt erhalten. Vergleiche die Ausgabe von `hash` mit `pinned.sha256`. Die Datei enthält UTF-8-JSON mit zwei Leerzeichen Einrückung und abschließendem Zeilenumbruch (LF). Behalte Formatierung und Reihenfolge der Felder bei.

**Gegenprobe.** In `edited.json` hat die Übung die eigene Version von `team/company` auf `1.1.0` erhöht. Verwende denselben Prüfwert wie zuvor. Erwarte `Update review changed`. Die Datei `veraltet.json` darf nicht entstehen.

```sh
node bin/orgkit.js review-update "DEMO/edited.json" "DEMO/updates.json" --policy "DEMO/update/policy.json" --before-policy "DEMO/initial/policy.json" --pin --save "DEMO/veraltet.json" --review PRUEFWERT
```

Die Übung hat `edited.json` separat geprüft und daraus `handoff.json` erstellt. Diese Datei hat wegen der eigenen Versionsnummer eine andere Prüfsumme als `entwurf-neu.json`. Beende die Übung im ersten Terminal mit **Strg+C**. Der temporäre Ordner wird gelöscht. Browser-Downloads bleiben erhalten.

## Übergabe an den Betreiber

Übermittle den erwarteten SHA-256-Wert über einen vertrauenswürdigen Kanal getrennt von der Datei. Der Betreiber braucht die freigegebenen Pakete im eigenen Katalog, seine eigenen Adapterrechte und einen neuen Bereitstellungsplan. Der Demo fehlen diese Ausführungsrechte.

1. Öffne den Blueprint im Betriebsprojekt über das Projektmenü und **Open JSON file**. Wähle bei getrennter Freigabe als Planner **Propose**. Falls die bisher bevorzugten Versionen im Hub mit der Übergabe kollidieren, prüfe die Unterschiede. Wähle erst dann **Use pinned versions for this plan**, um neu zu planen.
2. Vergleiche **Blueprint SHA-256** im neuen Plan mit dem erwarteten Wert. Kontrolliere zusätzlich Laufzeiteingaben, Adapter, Ziele und Datenänderungen. Sende den geprüften Plan über **Submit proposal**.
3. Öffne als Operator unter **Operations → Proposals** den Vorschlag. Prüfe erneut **Blueprint SHA-256** und die geplanten Änderungen vor **Approve deployment**. Die API liefert `blueprintSha256` im Plan und im jeweiligen Vorschlag. Der Hash allein berechtigt zu keiner Ausführung.

Für den [Betrieb über die CLI](operations.md#review-and-deploy) kannst du bei `plan`, `lock` und `apply` jeweils `--expect-blueprint SHA256` ergänzen. Ersetze `SHA256` durch die 64 Hexadezimalzeichen von `pinned.sha256` in Kleinschreibung. Diese Option verlangt festgeschriebene Abhängigkeiten und prüft das von OrgKit neu formatierte JSON. Mit `hash` prüfst du die Originalbytes der erhaltenen Datei. Eine mit `--locked` angegebene Datei muss weiterhin zum Plan passen. Für `apply --review` gilt der eigene Prüfwert des Betriebsplans.

## Grenzen und Datenschutz

- Verwende einen unveröffentlichten Blueprint-Entwurf ohne einmalige Verschiebungen oder Transfers. Wähle bis zu 100 direkte Knoten. Ausgangs- und Zielversion müssen exakt angegeben sein. Zulässig ist jeweils eine neuere Version derselben Komponente oder desselben Blueprints.
- Hat dein lokaler Entwurf bereits festgeschriebene Abhängigkeiten, bleibt **Pin dependencies** eingeschaltet und gesperrt. Die CLI verlangt dann `--pin`. Bei Versionsbereichen in unveränderten Teilbäumen bleibt die bisherige Auswahl erhalten. Ohne bisherige Festschreibung kann die Katalogauswahl vom laufenden Betrieb abweichen.
- Prüfe auch bei unveränderten Gesamtzahlen die aufgelösten Ziele unter **Resolved**, entfallene Freigaben, automatische Aktionen und gewechselte Signaturschlüssel.
- Im Hub braucht der Designer `catalog` und `plan`. Studio übermittelt den vollständigen Entwurf an den Hub. Der Bericht lässt Eingabe- und Filterwerte aus, enthält aber Namen, Ressourcenpfade und Fingerabdrücke der Signaturschlüssel. Prüfe Entwürfe und Downloads vor der Weitergabe auf vertrauliche Daten.
- Die Übernahme veröffentlicht nichts und startet keine Adapter. Die [Betriebsübung](../examples/project-transfer/VERBINDUNGEN.md) startet mit frischen Beispieldaten und führt lokale Adapter aus.
