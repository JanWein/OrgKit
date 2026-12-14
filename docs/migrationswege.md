# Einen Ticketwechsel auf eine Ressource beschränken

[English](migration-routes.md) · [Ticketverlauf](ticket-history.md) · [Anleitung für Studio](../examples/ticket-history/README.md) · [Spezifikation](spec.md#scoped-migration-routes)

Billing und Stock können denselben Ticketdienst und denselben Vertrag für den Verlauf verwenden. Mit einem freigegebenen Migrationsweg wechselt nur Billing zu einem bestimmten neuen Dienst. Stock bleibt beim bisherigen Anbieter.

## Lokal ausprobieren

Nutze die [portable Laufzeit](../START.md) oder eine vorbereitete Arbeitskopie mit Studio, Node.js 24, Git und Python 3.12 als `python`. Starte die Übung im Stammverzeichnis der Laufzeit auf einem vertrauenswürdigen Testrechner.

| Befehl | Was die Übung prüft |
| --- | --- |
| `node qualification/portable/history.mjs . --teams` | Nur `tracker-a` von Billing wechselt. OrgKit verweigert den Wechsel für Stock und erhält dessen wartende Nachricht über den Neustart hinweg. Am Ende gibt es zwei Tickets, zwei Nachrichten und vier Zustellfreigaben. |
| `node qualification/portable/history.mjs .` | Node.js → Python → Node.js mit Freigaben für beide Richtungen. Vor dem Aufräumen gibt es vier Tickets, vier Nachrichten und zwei aufbewahrte Quelldatenbanken. |
| `node qualification/portable/recovery.mjs .` | Ein Worker lehnt den Wechsel ab, bevor der Hub pausiert. Im zweiten Versuch simuliert die Übung einen Ausfall nach dem Import, stellt beide Speicher wieder her und prüft die Wiederholung anhand des zurückgegebenen Prüfwerts. |

Die Übungen erzeugen lokale Signaturschlüssel, Beispieldaten und einen temporären vertrauenswürdigen Katalog. **Jede Übung löscht beim Beenden diesen Katalog einschließlich `trust.json`.** Ein Benutzerkonto kontrolliert alle Rollen. Die Signaturen gelten nur für die lokale Übung. Es wird nichts veröffentlicht. Native Adapter laufen mit den Rechten des Benutzerkontos.

## Beide Teams in Studio übernehmen

```sh
node qualification/portable/history.mjs . --teams --studio
```

Öffne die angezeigte Adresse in zwei Tabs. Melde dich über die private Zugangsdatei getrennt als **Planner** und **Operator** im Projekt `engineering` an. Im [Team-Blueprint](../examples/ticket-history/teams.json) ist das Ticket von Billing gespeichert. Sein Ereignis hat den Hub noch nicht erreicht. Die Nachricht `notify-b` von Stock wartet bereits unter **Deliveries**. Lass sie offen und ändere nichts in Git.

1. Prüfe als Planner die Beschränkung an `tracker-b` von Stock. Wähle **Replace component**, `partner/tickets@1.1.0`, Port `history` und **Stage replacement**. Die Planung muss diesen Weg ablehnen. Klicke **Undo**.
2. Wiederhole die Schritte an `tracker-a` von Billing und wähle **Propose**. Prüfe unter **Scoped migration route**, dass nur `tracker-a.history` wechselt und die Aufträge von Stock bestehen bleiben. Wähle **Submit proposal**.
3. Öffne als Operator **Proposals**. Kontrolliere die Paketversionen und unter **Manifest SHA-256 pins** alle drei Prüfwerte. Wähle **Approve deployment**. Kontrolliere, dass `notify-b` weiter wartet. Mit **Revisions → Reconcile now** übernimmst du das Ereignis von Billing in den Hub.
4. Gib unter **Deliveries** den ursprünglichen Auftrag `notify-b` und den neuen Auftrag `notify-a` einzeln frei. Wähle nach jeder Entscheidung **Refresh activity**, dann **Process due deliveries**. Rufe unter **Actions** für `team-a` und `team-b` jeweils `channel.recent` mit `{}` auf. Erwarte je eine Nachricht. Strg+C beendet die Übung und verwirft die Testdaten.

## Einen Migrationsweg im eigenen Katalog vorschlagen

Verwende deine eigene geprüfte `trust.json` mit beiden signierten Komponenten und dem gemeinsamen Vertrag. Im Einzelprojekt heißt die Ressource `tracker`. Bei verschachtelten Ressourcen brauchst du die vollständige ID, etwa `billing/tracker`, sowie den tatsächlichen Ausgang der Komponente.

```sh
node bin/orgkit.js migration-route tracker history forge/tickets@1.1.0 partner/tickets@1.1.0 --policy trust.json
```

Der Befehl gibt ein einzelnes JSON-Objekt für die Liste `migrationRoutes` aus. Er erteilt keine Rechte, prüft keine laufende Installation und führt keinen Adapter aus. Bestätige die Fingerabdrücke der Herausgeber unabhängig. Vergleiche `resource` und `port` mit der Installation. Prüfe `from`, `to`, `contract` und die Werte `fromSha256`, `toSha256`, `contractSha256` anhand der vertrauenswürdigen Paketmanifeste. Hier gilt `records/ticket-history@1.0.0`. Aus dem Zähler von `queue` lässt sich der Verlauf nicht wiederherstellen.

## Freigeben und prüfen

1. Lass beide Betreiber die Endpunkte und die zu übertragenden Daten unabhängig prüfen. Trage **dasselbe Objekt** in `migrationRoutes` bei beiden Providern des Controllers und bei jedem beteiligten Worker ein. In `migrate` gehört die exakte Vertragsversion, in `packages` und `durableApply` jeweils der eigene Paketname ohne Version. Der Rückweg braucht einen eigenen Eintrag.
2. Stoppe Schreibzugriffe, sichere beide Datenbestände und kläre offene Zustellungen auf betroffenen Workflow-Pfaden. Bereite den Wechsel mit `transfer` gleich `history` vor. Vergleiche vor der Freigabe `migrationRoute` im Plan mit dem genehmigten Eintrag. Behält die Quelle nach einem Umzug ihre frühere Speicher-ID, ist dieser Migrationsweg gesperrt.
3. Beim Anwenden sendet der Controller vor dem Kopieren `check-migration` an jeden entfernten Endpunkt. Die Worker wiederholen die Prüfung beim tatsächlichen Zugriff. Der private Datenbestand läuft über den Controller. Der Ziel-Worker prüft die zurückgelesenen Daten lokal und liefert nur `snapshotDigest`. Der Controller vergleicht diesen Wert mit dem Prüfwert der Quelldaten.
4. Prüfe Tickets und ausstehende Nachrichten, bewahre die Quelle auf und entferne den einmaligen Übertragungsmarker. Halte nach einer Unterbrechung Schreibzugriffe an und folge der [Wiederherstellungsanleitung](recovery.md). Ein gleicher Prüfwert deckt nur die vereinbarte Darstellung ab. Er garantiert weder Isolation noch einen vollständigen Export oder das Zurücksetzen externer Änderungen.

Pro Freigabe sind bis zu 256 unterschiedliche Einträge zulässig. Eine leere Liste `migrationRoutes` sperrt alle Übertragungen. Fehlt das Feld überall, bleibt die bisherige vertragsweite Freigabe erhalten. Sobald einer der beiden Provider beim Controller eine Liste hat, müssen beide Provider und die beteiligten Worker denselben Migrationsweg erlauben. Aktualisiere die Worker zuerst.
