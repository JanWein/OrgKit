# Eine Teamvorlage mit einem eigenen Git-Projekt verbinden

[English](part-transfer.md) · [Katalog](../examples/projects/configure.html#de) · [Beispielprojekt](../examples/project-directory/parent.json)

Das Team stellt eine Ticketliste und einen Nachrichtenkanal bereit. Das Projekt liefert den Git-Stand. Du kannst diese Teamvorlage ohne Repository, Zugangsdaten oder Betriebsrechte weitergeben. Der Empfänger wählt seinen Git-Leser selbst.

Verwende die [geprüfte Laufzeit](../START.md) mit Node.js 24. Beginne im entpackten Laufzeitordner und verwende jeweils neue Zielordner. Die Beispieldaten stammen aus einer gemeinsamen Testumgebung. Bei fremden Quellen bestätige Schlüssel, Verträge und Prüfsumme über einen unabhängigen Kanal.

## Sofort ausprobieren

Die geprüfte Laufzeit enthält vier fertige Pakete. Mit diesem Befehl erhältst du direkt die Vorschau für das lokale Git-Projekt. Der Befehl schreibt noch keine Dateien. Für das Speichern folge Schritt 3 und nutze denselben Zielordner wie in der Vorschau.

```sh
node bin/orgkit.js bind-part examples/project-directory/parts/triage.orgkit.json examples/project-directory/parent.json ../author --policy examples/project-directory/sample/policy.json --sha256 27d1ecae41bbfabd54d0d1103b780a7cbf80fa477bebe1face20c0246d263327 --include forge/git@1.0.0
```

| Teamvorlage | SHA-256 |
| --- | --- |
| [SQLite · Teamlog](../examples/project-directory/parts/triage.orgkit.json) | `27d1ecae41bbfabd54d0d1103b780a7cbf80fa477bebe1face20c0246d263327` |
| [SQLite · Matrix](../examples/project-directory/parts/desk-tickets-matrix.orgkit.json) | `787fecf3c87448d9ca590b301df51cc65f33c7a7d9f4ea9017252d3eeaff87bb` |
| [Gitea Issues · Teamlog](../examples/project-directory/parts/desk-gitea-issues-channel-log.orgkit.json) | `ab3702630744d245aead65f300501baf63f567845308a7a301987caa53c5a436` |
| [Gitea Issues · Matrix](../examples/project-directory/parts/desk-gitea-issues-matrix.orgkit.json) | `2b7cf7be9d3551dacddc0254ce38d1e2dc1b7d3b6239b548d4a095796e273c09` |

## 1. Teamvorlage weitergeben

```sh
node bin/orgkit.js pack-blueprint forge/triage@1.1.0 ../team.orgkit.json --policy examples/project-directory/sample/policy.json --part
```

Die Vorschau enthält sechs signierte Einträge. Prüfe insbesondere den Eingang `head` mit dem Vertrag `forge/revision@1.0.0` und die leere Adapterliste. Erst wenn du zustimmst, wiederhole den Befehl mit `--review REVIEW` und ersetze `REVIEW` durch den angezeigten Wert von `review`. Gib nur die erzeugte JSON-Datei weiter. Prüfe vorab, ob ihre Klartextinhalte und Lizenzbedingungen die Weitergabe zulassen. Übermittle den Wert von `sha256` separat und authentifiziert.

Für einen Eingang mit Versionsbereich brauchst du eine genaue Auswahl, beispielsweise `--contract head=forge/revision@1.0.0`. Bei der mitgelieferten Vorlage ist die Version bereits festgelegt.

## 2. Beim Empfänger prüfen

Ersetze `SHA256` durch die bestätigte Prüfsumme der gesamten Datei. Für die reine Übernahme reichen die lokalen öffentlichen Schlüssel und die Richtlinie des Empfängers. Der Empfänger braucht keinen Zugriff auf das Register des Absenders.

```sh
node bin/orgkit.js unpack-blueprint ../team.orgkit.json ../desk --policy examples/project-directory/sample/policy.json --sha256 SHA256 --part
```

Prüfe alle Herausgeber, Versionen, Verträge und den Zielordner. Wiederhole erst nach Zustimmung mit `--review REVIEW` aus **dieser** Vorschau. Danach kannst du die Vorlage mit dem lokalen Katalog prüfen.

```sh
node bin/orgkit.js starter blueprint agency/desk ../desk-design --policy ../desk/policy.json --from forge/triage@1.1.0
node bin/orgkit.js design ../desk-design/blueprint.json --part --policy ../desk/policy.json
```

## 3. Ein vollständiges Projekt erstellen

Der folgende Schritt ist auch direkt nach Erhalt der Datei möglich. Das [Beispielprojekt](../examples/project-directory/parent.json) liefert die Git-Revision und fordert je eine Entscheidung für das Ticket und die Nachricht an. Du kannst die Vorlage kopieren, den Projektcode `werkstatt` ändern und den Pfad im Befehl anpassen.

```sh
node bin/orgkit.js bind-part ../team.orgkit.json examples/project-directory/parent.json ../author --policy examples/project-directory/sample/policy.json --sha256 SHA256 --include forge/git@1.0.0
```

Nur ausdrücklich mit `--include` gewählte zusätzliche Pakete werden aus den freigegebenen Registern des Empfängers gelesen. Das Beispiel nutzt einen lokalen Ordner. Ein entferntes Register wird über das Netzwerk angesprochen. Für die Teamvorlage selbst ist keine erneute Verbindung zum Absender erforderlich.

Prüfe die Bindung `desk.head` an `repo.head`, sieben signierte Pakete, drei Ressourcen und zwei Freigaben. Überprüfe bei eigenen Entwürfen jeden Arbeitsablauf einzeln. Der Autor kann auch Arbeitsabläufe ohne Freigabe definieren. Wiederhole den Befehl nach deiner Prüfung mit `--review REVIEW` und dem neuen Prüfwert. Das Ergebnis enthält den Entwurf und einen lokalen Katalog ohne Betriebsrechte.

```sh
node bin/orgkit.js design ../author/draft.json --policy ../author/policy.json
node bin/orgkit.js studio ../author/draft.json --policy ../author/policy.json
```

Vor einer [eigenen Veröffentlichung](design.md#sign-the-reviewed-release) prüfe die Eingaben, Metadaten und den Wert von `draftSha256`. Schlüssel und Zugänge bleiben privat.

## Den Ablauf selbst ausprobieren

```sh
node qualification/part-transfer.mjs
```

Der Test nutzt Git, Node.js 24 und den mitgelieferten lokalen Adapter mit den Rechten deines Benutzerkontos. Ein zweiter Testherausgeber signiert das neue Projekt. Eine getrennte lokale Betriebsumgebung übernimmt es und prüft ein Ticket, eine Nachricht, einen Neustart und eine Ablehnung. Das belegt den Ablauf mit kontrollierten Testdaten. Die Bestätigung durch unabhängige Betreiber steht noch aus.
