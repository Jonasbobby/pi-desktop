# Pi Desktop für Windows

Ein eigenständiges Windows-Fenster für die vorhandene Pi-Installation. Pi läuft lokal im RPC-Modus und verwendet dieselbe Modellkonfiguration und Anmeldung wie im Terminal. Der Chat zeigt Antworten während des Streamings als Markdown an; Tool-Aufrufe und ihre Textausgaben, einschließlich verfügbarer Live-Ausgaben, bleiben während des Auftrags offen. Wenn Pi fertig ist, werden sie eingeklappt und lassen sich wieder öffnen.

## Starten und anheften

- **Pi Desktop** im Startmenü suchen oder die Verknüpfung auf dem Desktop doppelklicken.
- Im Terminal-Pi nach `/reload` den Befehl `/desktop` eingeben, um das aktuelle Projekt im Fenster zu öffnen.
- Im Startmenü **Pi Desktop** suchen, rechtsklicken und **An Taskleiste anheften** wählen (je nach Windows-Version unter **Mehr**). Windows verlangt hierfür deinen Klick. Fehlende Verknüpfungen lassen sich über das Setup erneut erstellen.

## Projekte und Chats

Links **Projekt öffnen** wählen. Pi verwendet den gewählten Ordner als Arbeitsverzeichnis. Zuletzt geöffnete Projekte erscheinen links; beim Start wird das letzte verfügbare Projekt wieder geöffnet. Jedes Projekt setzt seinen letzten Desktop-Chat fort. **Neuer Chat** startet eine frische Sitzung, ohne die vorherige zu löschen. Die Desktop-Sitzungen liegen getrennt von den Terminal-Sitzungen unter `%APPDATA%\Pi Desktop\sessions`; `/desktop` überträgt keinen laufenden Terminal-Chat.

Du kannst schon vor der Projektauswahl einen Entwurf schreiben. Er bleibt beim Öffnen des ersten Projekts erhalten. Sobald Pi bereit ist, kannst du die Nachricht mit **Enter** oder **Senden** abschicken. **Strg+Enter** fügt einen Zeilenumbruch ein. Während Pi arbeitet, bietet **Senden** zwei Optionen: **Hinten anstellen** wartet auf den Abschluss des Auftrags; **Als Nächstes bearbeiten** übergibt die Nachricht nach der aktuellen Runde samt laufenden Tool-Aufrufen. Die Warteschlange wird oberhalb des Eingabefelds angezeigt. **Stoppen** bricht den Auftrag ab und leert die Warteschlange. Pi kann weiterhin Dateien ändern und Tools ausführen: Der Projektordner ist keine Sandbox. Das Fenster ändert keine Vertrauenseinstellungen von Pi. Terminal-spezifische Erweiterungsoberflächen sind in RPC nicht verfügbar. Markdown lädt keine externen Bilder; Browser-Links werden erst nach Bestätigung geöffnet.

Wenn Pi eine Auswahl braucht, kann es per Werkzeug eine klickbare Frage mit Einfach- oder Mehrfachauswahl im Chat stellen. **Eigene Antwort** erlaubt Freitext anstelle eines Vorschlags oder, bei Mehrfachauswahl, zusätzlich zu Vorschlägen. Die bestätigte Antwort geht als Tool-Ergebnis an Pi zurück.

Über **Anweisungen** neben dem Projektnamen öffnest du die von Pi bereits geladenen `AGENTS.md`- und `AGENTS.override.md`-Dateien, auch aus übergeordneten Ordnern und der globalen Konfiguration. Noch nicht geladene Dateien aus Unterordnern werden nicht als aktive Dateien aufgelistet. Fehlt im Projektordner eine eigene `AGENTS.md` oder `AGENTS.override.md`, öffnet **AGENTS.md anlegen** eine Markdown-Vorlage. Erst **Datei anlegen** schreibt die Datei. **Speichern** aktualisiert eine bestehende Datei und schützt vor versehentlichem Überschreiben externer Änderungen. Beide Aktionen laden die Pi-Ressourcen für den aktuellen Chat neu.

## Modelle und Pi-Befehle

Das Dropdown unter dem Chat zeigt das aktive Modell und die von Pi gemeldeten verfügbaren Modelle. `/model` öffnet die Auswahl, `/model anbieter/modell` wechselt direkt.

Tippe `/` am Anfang der Nachricht, um Befehle zu finden. **↑/↓** markiert einen Vorschlag, **Tab** oder ein Klick übernimmt ihn, **Enter** führt den eingegebenen Befehl aus, **Esc** schließt die Liste. Die App fragt Erweiterungsbefehle, Prompt-Vorlagen und Skills für das aktuelle Projekt bei Pi ab. Die Vervollständigung gilt für Befehlsnamen, nicht für ihre Argumente.

Desktop-Aktionen sind `/model`, `/thinking`, `/new`, `/resume`, `/name`, `/session`, `/fork`, `/clone`, `/compact`, `/copy`, `/export` (HTML), `/hotkeys`, `/changelog`, `/reload` und `/quit`. Die übrigen eingebauten Pi-Befehle (z. B. `/login`, `/settings` und `/mcp`) sind in der Liste als noch nicht verfügbar markiert. Erweiterungsfunktionen, die eine echte Terminal-UI voraussetzen, laufen nicht im RPC-Modus. Es gibt keine eigene Shell-Eingabe.

## Erneut installieren / testen

In `%USERPROFILE%\.pi\agent\desktop`:

```powershell
npm ci
npm run setup
npm test
```

Das Setup erstellt die beiden Windows-Verknüpfungen und kopiert den Launcher nach `~/.pi/agent/extensions/pi-desktop.ts`. `npm test` prüft das RPC-Protokoll sowie den Start mit der installierten Pi-Version ohne Modellanfrage. `npm start` öffnet das Fenster direkt.
