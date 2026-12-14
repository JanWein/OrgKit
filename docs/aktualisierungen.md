# Eine neue Blueprint-Version im Entwurf prüfen

[English](updates.md) · [OrgKit 1.14.0 starten](../START.md)

Dein Entwurf `team/company` bindet über den Knoten `source` ein signiertes Projektportfolio ein. Version 1.0.0 enthält Web und Mobile. Prüfe, welche Ressourcen und Freigaben mit Support in Version 1.1.0 hinzukommen. Der Vergleich braucht keine Ausführungsrechte für Adapter.

## In Studio vergleichen

Starte im Stammverzeichnis der entpackten OrgKit-Laufzeit mit Node.js 24. Für die Übung reichen ein beschreibbares temporäres Verzeichnis und eine lokale Verbindung zu `127.0.0.1`.

```sh
node qualification/portable/design.mjs . --studio
```

1. Öffne die Adresse hinter **OrgKit Studio**. Öffne die Datei hinter **Private login file** lokal. Kopiere nur die Zeile unter **Designer** in **Access token** und wähle **Continue → comparison**. Halte die Datei privat.
2. Öffne oben das Menü **company → Review updates**. Wechsle unter **Update source** von **Keep 1.0.0** zu **Use 1.1.0** und wähle **Preview changes**. Der Arbeitsbereich **comparison** kennt beide Versionen. **initial** und **update** zeigen jeweils nur einen der beiden Katalogstände.
3. Kontrolliere unter **Design preview** die Änderungen aus der Tabelle. Öffne **Signed releases**. Vergleiche **SHA-256** und **Signer** für beide Versionen mit den erwarteten Werten. In der Übung signiert derselbe Herausgeber beide Versionen.
4. Wähle **Cancel**, um die Vorschau zu verwerfen, oder **Stage updates**, um die Version in den Entwurf zu übernehmen. Studio prüft vor der Übernahme erneut. Weicht das Ergebnis ab, bleibt der Entwurf unverändert. Lade bei einem Katalogwechsel den Arbeitsbereich neu und prüfe die Vorschau erneut.

| Bereich       | Erwartetes Ergebnis                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Resources** | 8 → 12. Unter `source/support/` kommen Git-Leser, Commit-Prüfung, Ticketverwaltung und Teamprotokoll hinzu.                                            |
| **Workflows** | 4 → 6. Für `source/support/review` und `source/support/notify` steht jeweils **Approval required**. Ticket und Nachricht brauchen getrennte Freigaben. |
| **Exports**   | **No changes**. `team/company` gibt weiterhin nur `web` und `mobile` nach außen weiter.                                                                |

Prüfe nach **Stage updates** unter **Code** den Wert `nodes.source.use`. Er wechselt von `studio/portfolio@1.0.0` zu `studio/portfolio@1.1.0`. Die eigene Version von `team/company` bleibt unverändert. Schließe den Dialog. Mit **company → Download blueprint** kannst du den Entwurf behalten. **Undo** auf der Zeichenfläche oder **Strg+Z** nimmt die Übernahme in einem Schritt zurück.

## Mit zwei Katalogständen in der CLI prüfen

Lass Studio laufen. Öffne ein zweites Terminal im selben Laufzeitverzeichnis. Ersetze in allen Befehlen `DEMO` durch den vollständigen Pfad zum Ordner der Datei `demo-access.txt`. Behalte die Anführungszeichen bei. Die CLI liest den ursprünglichen Entwurf von der Festplatte. Änderungen im Browser sind davon unabhängig.

Die Übung hat `updates.json` bereits angelegt. Jeder Schlüssel bezeichnet einen Knoten auf der obersten Ebene.

```json
{ "source": "studio/portfolio@1.1.0" }
```

`--before-policy` bestimmt den bisherigen Katalog, `--policy` den neuen. Enthält ein Katalog beide Versionen und ihre Abhängigkeiten, genügt `--policy` allein.

```sh
node bin/orgkit.js review-update "DEMO/team/blueprint.json" "DEMO/updates.json" --policy "DEMO/update/policy.json" --before-policy "DEMO/initial/policy.json"
```

Prüfe `changes`, `resources`, `workflows`, `exports`, `releases` und `warnings`. Im Beispiel ist die Warnliste leer. Ersetze `PRUEFWERT` durch den vollständigen Wert von `review`.

```sh
node bin/orgkit.js review-update "DEMO/team/blueprint.json" "DEMO/updates.json" --policy "DEMO/update/policy.json" --before-policy "DEMO/initial/policy.json" --save "DEMO/entwurf-neu.json" --review PRUEFWERT
```

Die CLI prüft erneut und schreibt ausschließlich eine neue Datei. Das Original bleibt erhalten. Der Prüfwert umfasst beide Entwürfe und alle verwendeten Pakete einschließlich unveränderter Abhängigkeiten.

**Gegenprobe.** In `edited.json` hat die Übung die Version von `team/company` auf `1.0.1` geändert. Verwende denselben Prüfwert wie zuvor. Erwarte `Update review changed`. Die Datei `veraltet.json` darf nicht entstehen.

```sh
node bin/orgkit.js review-update "DEMO/edited.json" "DEMO/updates.json" --policy "DEMO/update/policy.json" --before-policy "DEMO/initial/policy.json" --save "DEMO/veraltet.json" --review PRUEFWERT
```

Beende die Übung im ersten Terminal mit **Strg+C**. Der temporäre Ordner einschließlich der dort gespeicherten Entwürfe wird gelöscht. Browser-Downloads bleiben erhalten.

## Grenzen und Datenschutz

- Verwende einen unveröffentlichten Blueprint-Entwurf ohne `metadata["orgkit.dependencies"]`, einmalige Verschiebungen oder Transfers. Wähle bis zu 100 direkte Knoten. Ausgangs- und Zielversion müssen exakt angegeben sein. Zulässig ist jeweils eine neuere Version derselben Komponente oder desselben Blueprints. Bei Versionsbereichen in anderen Knoten können sich indirekte Änderungen ergeben.
- Prüfe auch bei unveränderten Gesamtzahlen die aufgelösten Ziele unter **Resolved**, entfallene Freigaben, automatische Aktionen und gewechselte Signaturschlüssel. Der Vergleich beurteilt den Entwurf anhand der Kataloge. Der laufende Betrieb kann andere Versionen verwenden.
- Im Hub braucht der Designer `catalog` und `plan`. Studio übermittelt den vollständigen Entwurf an den Hub. Der Bericht lässt Eingabe- und Filterwerte aus, enthält aber Namen, Ressourcenpfade und Fingerabdrücke der Signaturschlüssel. Prüfe Entwürfe und Downloads vor der Weitergabe auf vertrauliche Daten.
- Die Übernahme veröffentlicht nichts und startet keine Adapter. Für eine Veröffentlichung folgt eine eigene [Entwurfsprüfung](design.md). Die Bereitstellung braucht einen separaten Plan und eine eigene Freigabe. Die [Betriebsübung](../examples/project-transfer/VERBINDUNGEN.md) startet mit frischen Beispieldaten und führt lokale Adapter aus.
