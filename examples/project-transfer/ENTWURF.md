# Zwei Versionen eines IT-Portfolios in Studio vergleichen

Dein Team übernimmt einen signierten Ablauf für Git, Tickets und Teamnachrichten. Web und Mobile nutzen ihn schon. Jetzt kommt Support hinzu. In Studio kannst du prüfen, was sich ändert, bevor jemand einen Adapter ausführen darf.

Für den direkten Vergleich, die Übergabe der geprüften Versionen und die Freigabe im Betrieb gibt es ab OrgKit 1.15 eine [Anleitung zur Aktualisierung](../../docs/aktualisierungen.md).

## Studio öffnen

Du brauchst Node.js 24 und die [entpackte OrgKit-Laufzeit](../../START.md). Öffne dort ein Terminal. Für den Entwurf brauchst du weder Git noch ein eigenes Konto.

```sh
node qualification/portable/design.mjs . --studio
```

1. Warte, bis das Terminal die lokale Adresse hinter **OrgKit Studio** und den Pfad hinter **Private login file** ausgibt. Der Port wird bei jedem Start neu gewählt.
2. Öffne die Adresse im Browser. Öffne die Datei `demo-access.txt` lokal und kopiere nur die Zeile unter **Designer** in **Access token**. Wähle **Continue**. Halte die Datei privat.
3. Wähle unter **Choose a workspace** das Projekt **initial**. Klicke auf **Prepare design**. Alternativ öffne das Menü über den Projektnamen und wähle **Prepare release → Design only**.
4. Lass den Namen `team/company` und die Version unverändert. Wähle **Review design**. Öffne unter **Resources and providers** beim Eintrag `source/web/check` den Abschnitt **Ports and bindings**. Der Eingang `head` erhält seine Git-Revision von `source/web/repo.head`.
5. Öffne dieselbe lokale Adresse in einem zweiten Tab. Melde dich mit demselben Zugang an, wähle **update** und wiederhole die Prüfung. So kannst du beide Entwürfe direkt vergleichen.

| Projekt in Studio | Version | Enthaltene Bereiche  | Ressourcen | Freigaberegeln |
| ----------------- | ------- | -------------------- | ---------- | -------------- |
| **initial**       | 1.0.0   | Web, Mobile          | 8          | 4              |
| **update**        | 1.1.0   | Web, Mobile, Support | 12         | 6              |

Jeder Bereich enthält einen Git-Leser, eine Commit-Prüfung, eine Ticketliste und ein Teamprotokoll. Unter **Workflows** siehst du zwei Regeln pro Bereich. Ein erfolgreicher Test fordert die Freigabe für ein Ticket an. Erst wenn das Ticket angelegt wurde, steht die Nachricht zur Freigabe an. Beim Entwerfen wird keine dieser Aktionen ausgeführt.

Unter **Inspect complete release JSON** kannst du prüfen, dass sich die Version von `studio/portfolio` ändert. Die beiden bisherigen Ausgänge `web` und `mobile` von `team/company` bleiben erhalten. Wenn du eine Kopie behalten möchtest, prüfe die Inhalte auf vertrauliche Daten, bestätige **I checked the release for confidential data.** und wähle **Download release**. Die Datei enthält den Entwurf mit festgelegten Abhängigkeiten. [Signieren und Veröffentlichen](../../docs/design.md#sign-the-reviewed-release) sind separate Schritte.

Beende Studio mit **Strg+C** im Terminal. Die temporären Projekte und die Zugangsdatei werden gelöscht. Heruntergeladene Dateien bleiben erhalten.

## Den Wechsel automatisch testen

Für eine reine Entwurfsprüfung ohne Browser lass `--studio` weg. Die Ausgabe meldet unter anderem `resources: [8, 12]`, `approvalRules: 6` und `providers: 0`. Der Test lehnt einen unbekannten Herausgeber und eine falsche Prüfsumme ab. Er prüft auch, dass Version 1.0.0 nach dem Import von 1.1.0 unverändert verfügbar bleibt.

Für den **Betriebstest** brauchst du zusätzlich Git. Starte ihn als eigenen Lauf. Er verwendet frische Beispieldaten und führt die lokal geprüften Adapter mit den Rechten deines Betriebssystemkontos aus.

```sh
node qualification/portable/design.mjs . --operate
```

Der Test genehmigt das Web-Ticket und die Nachricht, lehnt das Mobile-Ticket ab und übernimmt anschließend Support. Nach dem Neustart bleiben die bisherigen Entscheidungen erhalten. Support erhält ein eigenes Ticket und eine Nachricht. Der Test unterbricht kurz die Git-Verbindung, erkennt die drei betroffenen Leser, prüft die Wiederherstellung und entfernt alle zwölf Ressourcen. Insgesamt entstehen zwei lokale Tickets und zwei lokale Nachrichten. Es wird nichts an fremde Dienste gesendet.

**Grenzen des Beispiels.** Alle drei Bereiche lesen denselben Commit aus einem gemeinsamen lokalen Git-Repository. Sie führen getrennte Ticketlisten und Teamprotokolle. Ein Skript simuliert Herausgeber, Empfänger und Freigaben unter einem Betriebssystemkonto. Eine unabhängige Prüfung durch externe Teams steht damit noch aus.

Im [Betriebstest mit getrennten Git-Verbindungen](VERBINDUNGEN.md) erhält jeder Bereich ein eigenes Repository und einen eigenen Prüfbericht. In Studio entscheidest du über das Support-Ticket und die Nachricht.
