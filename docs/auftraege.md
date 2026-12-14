# Offene Aufträge bei einem Wechsel schützen

[English](deliveries.md#review-a-workflow-change) · [OrgKit 1.16 starten](../START.md)

Das Ticket ist angelegt, die Teamnachricht wartet noch auf Freigabe. Ein Wechsel des Matrix-Raums könnte diesen Auftrag unbrauchbar machen. OrgKit zeigt vor der Bereitstellung, welche Aufträge ihre bisherige Verbindung verlieren würden. Es leitet sie nie automatisch an das neue Ziel um.

## Mit Git ausprobieren

Starte im entpackten Laufzeitverzeichnis mit Node.js 24 und Git den automatischen Versuch.

```sh
node qualification/portable/design.mjs . --separate
```

1. Web erhält ein Ticket. Die Nachricht `source/web/notify` wartet auf Freigabe. Der Betreiber lehnt den ersten Ticketauftrag für Mobile ab.
2. Der Planer schlägt vor, die Installation abzubauen. Der Betreiber sieht die offene Nachricht. Der Hub verhindert den Abbau und lässt die acht Ressourcen aktiv.
3. Das Update fügt Support hinzu. Die Verbindung von Web bleibt gleich. Nach dem Neustart gibt der Betreiber die ursprüngliche Nachricht unter derselben ID frei. Die Ablehnung bei Mobile bleibt erhalten. Erst ein neuer Commit mit passendem Prüfbericht löst dort einen neuen Auftrag aus.

Prüfe in der Ausgabe unter `deployment.deliveryProtection` die Werte `destroyBlocked: true` und `retained: "source/web/notify"`. Am Ende gibt es drei Tickets und drei Nachrichten. Die Übung legt lokale Testdaten an und entfernt sie wieder. Für die [interaktive Übung](../examples/project-transfer/VERBINDUNGEN.md) mit `--studio` ist die Web-Nachricht bereits abgeschlossen und Support wartet auf deine Entscheidung.

## Die Sperre in Studio ansehen

Starte im entpackten Laufzeitverzeichnis eine neue lokale Testinstallation. Der Pfad muss beschreibbar sein. Verwende bei einem weiteren Versuch einen neuen Ordner und drei freie Ports ab dem angegebenen Port.

```sh
node bin/orgkit.js team ../orgkit-pruefung --port 4330
```

1. Öffne die angezeigte Adresse und melde dich mit dem Planer-Token aus dem Terminal an. Wähle **sales**. Lade über das Titelmenü und **Open JSON file** die Datei `examples/follow-up.json`. Klicke auf **Propose → Submit proposal**.
2. Melde dich in einem zweiten Tab als Betreiber an. Öffne **sales → Workspace operations → Proposals** und genehmige die Bereitstellung. Lass den Auftrag unter **Deliveries** offen.
3. Lade den Betreiber-Tab neu, melde dich wieder an und öffne **sales**. Wähle **Sales follow-up → Event workflows → Remove workflow**. Schließe den Editor und öffne **Deploy**.
4. Unter **Delivery impact** siehst du die Regel `followup`, das Ziel `inbox.queue.open`, einen wartenden Auftrag und null Versuche. **Deployment blocked** verhindert die Ausführung. Klicke auf **Cancel**.
5. Prüfe unter **Workspace operations → Deliveries** die Eingabe. Lehne für diese Übung den unbenutzten Testauftrag mit **reject** ab. Öffne **Deploy → Refresh plan**. Jetzt steht kein Auftrag mehr im Weg. Brich mit **Cancel** ab, um den bisherigen Workflow beizubehalten. Beende die Testdienste im Terminal mit Strg+C.

## Im eigenen Projekt einschalten

Setze im gewünschten Eintrag unter `projects` in `hub.json` neben `root` und `policy` die Option `"protectDeliveries": true`. Starte den Hub neu. Neue `sales`-Beispiele aus `team` und `init-stack` haben die Option bereits. Bei vorhandenen Projekten bleibt sie standardmäßig aus. Der ältere [Portfolio Audit 1.0](../examples/portfolio-audit/ANLEITUNG.md) prüft ausschließlich die dort beschriebene unveränderte Konfiguration.

- Ohne diese Option kann eine aktuelle Freigabe offene Aufträge unbrauchbar machen. Der Hub vergleicht bei jeder Ausführung die betroffenen offenen Aufträge erneut. Bei `Deliveries changed` prüfe den aktuellen Stand und erstelle einen neuen Plan. Geteilte Vorschläge zeigen den ursprünglichen Stand. Verwirf den alten Vorschlag und reiche einen neuen ein.
- Die Ansicht setzt `deliveries` und die jeweilige Zielaktion voraus. Eine leere Liste kann auch durch fehlende Rechte entstehen. Bei aktivem Schutz berücksichtigt der Hub alle betroffenen Aufträge.
- **Attempted** zählt Aufträge mit mindestens einem begonnenen Versuch. Auch eine gescheiterte Vorprüfung zählt. Prüfe bei Unsicherheit zuerst Gitea oder Matrix. Das Ablehnen eines Auftrags verhindert weitere lokale Versuche. Bereits angelegte Tickets oder versandte Nachrichten bleiben bestehen.
- Noch ausstehende Ereignisse im Quellsystem sind für den Hub unsichtbar. Gleiche die Installation vor dem Wechsel ab. Für einen [Datentransfer oder eine unterbrochene Bereitstellung](deliveries.md#resolve-deliveries-before-a-component-transfer) gelten zusätzliche Prüfungen.
