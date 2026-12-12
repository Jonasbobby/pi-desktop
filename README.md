# Pi Desktop für Windows

Ein eigenständiges Windows-Fenster für die vorhandene Pi-Installation. Pi läuft lokal im RPC-Modus und verwendet dieselbe Modellkonfiguration und Anmeldung wie im Terminal. Der Chat zeigt Antworten während des Streamings als Markdown an; Tool-Aufrufe und ihre Textausgaben, einschließlich verfügbarer Live-Ausgaben, sind zu Beginn geöffnet, lassen sich aber auch während des Auftrags einklappen. Wenn Pi fertig ist, werden sie eingeklappt und lassen sich wieder öffnen.

## Unter Windows installieren

1. Installiere zuerst Pi mit dem **offiziellen Windows-Installer** von [pi.dev](https://pi.dev/). Pi Desktop braucht die verwaltete Pi-Installation und verwendet deren Node.js und Pi-Konfiguration. Eine rein globale npm-Installation von Pi reicht nicht.
2. Lade die Datei **`Pi-Desktop-Setup-<Version>-x64.exe`** aus den [GitHub-Releases](https://github.com/Jonasbobby/pi-desktop/releases/latest) und führe sie aus. Sie enthält Electron und die App-Abhängigkeiten; `npm` und Git sind für die Desktop-Installation nicht nötig. Der Installer ist derzeit nicht signiert, deshalb kann Windows eine SmartScreen-Warnung anzeigen. Nutze nur das offizielle Release dieses Repos.
3. Öffne **Pi Desktop**, wähle einen Projektordner und verbinde bei Bedarf deinen eigenen Modellanbieter.

Die Installation verwendet denselben Desktop-Datenordner wie das manuelle Setup. Das Deinstallieren entfernt die App, nicht die vorhandenen Chats und nicht Pi selbst.

## Starten und anheften

- **Pi Desktop** im Startmenü suchen oder die Verknüpfung auf dem Desktop doppelklicken.
- Nach dem manuellen Setup kannst du im Terminal-Pi mit `/reload` und dann `/desktop` das aktuelle Projekt im Fenster öffnen. Der Windows-Installer richtet diese Terminal-Erweiterung nicht ein.
- Im Startmenü **Pi Desktop** suchen, rechtsklicken und **An Taskleiste anheften** wählen (je nach Windows-Version unter **Mehr**). Windows verlangt hierfür deinen Klick. Fehlende Verknüpfungen lassen sich über das Setup erneut erstellen.
- Pi Desktop prüft beim Start im Hintergrund auf Updates der **Pi-Laufzeit**, nicht der Desktop-App. Der Hinweis lässt sich mit **Später** bis zum nächsten Start schließen. **Aktualisieren** startet erst nach einem Klick den offiziellen Pi-Updater und lädt den aktuellen Chat neu. Während Pi arbeitet, kannst du nicht aktualisieren. Offline läuft die App wie gewohnt.

## Projekte und Chats

Das Menü links oben blendet die Navigation ein oder aus. In schmalen Fenstern startet sie eingeklappt und öffnet sich über dem Chat, ohne ihn zu verkleinern. **Esc** schließt die eingeblendete Navigation.

**Allgemein** links ist ein eigener Bereich für Chats ohne Projektordner. Der Verlauf wird getrennt von Ordnerprojekten gespeichert. Pi lädt dort keine Projektanweisungen, Skills, zusätzlichen Erweiterungen oder MCP-Server und erhält keine Datei- oder Shell-Werkzeuge. Ein Modellanbieter ist weiterhin nötig.

Für die Arbeit an vorhandenen Dateien links **Projekt öffnen** wählen. Pi verwendet den gewählten Ordner als Arbeitsverzeichnis. Zuletzt geöffnete Projekte erscheinen links; beim Start wird das letzte verfügbare Projekt wieder geöffnet. Jedes Projekt setzt seinen letzten Desktop-Chat fort. Das **+** über der Chatliste startet einen neuen Chat, ohne den vorherigen zu löschen. Links unter **Chats im Projekt** kannst du frühere Chats mit Datum und Vorschau öffnen, nach Namen oder Vorschau suchen und sie über den Stift umbenennen oder nach Bestätigung in den Papierkorb verschieben. Wenn du den aktiven Chat löschst, bleibt die Chatliste offen, ohne dass Pi automatisch einen neuen Chat startet. `/resume` fokussiert die Chatliste. Leere Chats ohne gespeicherte Nachrichten erscheinen nach dem Neustart nicht im Verlauf. Die Desktop-Sitzungen liegen getrennt von den Terminal-Sitzungen unter `%APPDATA%\Pi Desktop\sessions`; `/desktop` überträgt keinen laufenden Terminal-Chat.

Du kannst schon vor der Projektauswahl einen Entwurf schreiben. Ist das Eingabefeld beim Öffnen des ersten Projekts frei, wird dieser Text übernommen. Textentwürfe bleiben im lokalen App-Profil gespeichert und werden beim Chatwechsel oder nach einem Neustart wiederhergestellt. Jedes Projekt hat zusätzlich einen separaten Entwurf für einen noch nicht gespeicherten Chat; er wird beim Öffnen eines leeren Chats verfügbar, nicht in einen vorhandenen Chat übernommen. Erst wenn Pi die Nachricht oder den Warteschlangeneintrag angenommen hat, wird der abgeschickte Entwurf entfernt. Nicht gesendete Anhänge bleiben nur im laufenden Fenster. Nach einem Neustart werden sie weder erneut gelesen noch automatisch gesendet. Sobald Pi bereit ist, kannst du die Nachricht mit **Enter** oder **Senden** abschicken. **Strg+Enter** fügt einen Zeilenumbruch ein. Während Pi arbeitet, bietet **Senden** zwei Optionen: **Hinten anstellen** wartet auf den Abschluss des Auftrags; **Als Nächstes bearbeiten** übergibt die Nachricht nach der aktuellen Runde samt laufenden Tool-Aufrufen. Anstehende Nachrichten und aktive Subagenten stehen in einer gemeinsamen Zeile über dem Eingabefeld. Ein Klick zeigt die Details, ohne den Verlauf zu verkleinern. **Stoppen** bricht den laufenden Auftrag ab. Sind Nachrichten in der Warteschlange, kannst du sie entweder anschließend weiter bearbeiten lassen oder ausdrücklich verwerfen. Pi kann weiterhin Dateien ändern und Tools ausführen: Der Projektordner ist keine Sandbox. Das Fenster ändert keine Vertrauenseinstellungen von Pi. Terminal-spezifische Erweiterungsoberflächen sind in RPC nicht verfügbar. Markdown lädt keine externen Bilder; Browser-Links werden erst nach Bestätigung geöffnet. Codeblöcke in Pi-Antworten zeigen ihre Sprache und färben bekannte Syntax lokal ein. Das Kopier-Icon oben rechts kopiert nur den Code. Ohne Sprachangabe steht im Kopf **Klartext**.

Wenn Pi eine Auswahl braucht, kann es per Werkzeug eine klickbare Frage mit Einfach- oder Mehrfachauswahl im Chat stellen. **Eigene Antwort** erlaubt Freitext anstelle eines Vorschlags oder, bei Mehrfachauswahl, zusätzlich zu Vorschlägen. Wenn du nur ins Freitextfeld wechselst, bleibt eine bereits getroffene Auswahl bestehen. Erst beim Eingeben von Text wird „Eigene Antwort“ ausgewählt. Die bestätigte Antwort geht als Tool-Ergebnis an Pi zurück.

Über **Anweisungen** unter **Projekt öffnen** öffnest du die von Pi bereits geladenen `AGENTS.md`- und `AGENTS.override.md`-Dateien, auch aus übergeordneten Ordnern und der globalen Konfiguration. Noch nicht geladene Dateien aus Unterordnern werden nicht als aktive Dateien aufgelistet. Fehlt im Projektordner eine eigene `AGENTS.md` oder `AGENTS.override.md`, öffnet **AGENTS.md anlegen** eine Markdown-Vorlage. Erst **Datei anlegen** schreibt die Datei. **Speichern** aktualisiert eine bestehende Datei und schützt vor versehentlichem Überschreiben externer Änderungen. Beide Aktionen laden die Pi-Ressourcen für den aktuellen Chat neu. Der Editor hebt Markdown-Zeichen farblich hervor. **Enter** übernimmt die Einrückung und setzt Listen fort; auf einem leeren Listenpunkt beendet es die Liste. **Umschalt+Enter** fügt einen einfachen Zeilenumbruch ein. Mit **Bearbeiten** und **Vorschau** wechselst du zwischen Markdown-Quelltext und formatierter Ansicht. Die Vorschau zeigt auch ungespeicherte Änderungen; der Wechsel speichert nichts.

## Diagramme und HTML-Vorschau

Bitte Pi zum Beispiel um ein **interaktives Balken- oder Liniendiagramm** mit deinen Daten. Über die Datenpunkte siehst du die Werte; die JSON-Quelle lässt sich aufklappen. Für einfache Klick-Prototypen bitte um eine **interaktive HTML-Vorschau** und wähle am Codeblock **Vorschau öffnen**. Aufklappbare Bereiche, Popovers, Auswahl- und Eingabefelder funktionieren. Die Vorschau läuft offline: Sie führt kein JavaScript aus und lädt keine eigenen Stile, Links oder externen Ressourcen. Eine echte React-/Vite-App benötigt weiterhin ihren Dev-Server und wird hier nicht ausgeführt.

## Modelle, Screenshots und Darstellung

Unter **⚙ Einstellungen → Modellanbieter** oder mit `/login [anbieter]` verwaltest du Anmeldungen im Pi-Anbieterkatalog. In der Anbieterliste kannst du nach Namen oder ID suchen. Je nach Anbieter öffnest du die Anmeldung im Browser oder gibst einen API-Schlüssel in ein separates, maskiertes Feld ein. Die App verwendet Pis lokale Anmeldedaten; Schlüssel und Browser-Codes erscheinen nicht im Chat. `/logout` entfernt eine lokal gespeicherte Anmeldung, nicht die Berechtigung beim Anbieter oder Variablen in Windows. Anbieter ohne interaktive Anmeldung und zusätzliche Endpunkte werden weiter über Pis Konfiguration eingerichtet. Anbieter, die erst durch Projekt-Erweiterungen registriert werden, sind von diesem Anmeldefenster nicht abgedeckt.

Die durchsuchbare Auswahl unter dem Chat zeigt das aktive Modell und die von Pi gemeldeten verfügbaren Modelle. Bei gleichen Anzeigenamen steht der Anbieter darunter, bei weiteren Namensgleichheiten auch die Modell-ID. Ohne aktives Modell bleiben Entwürfe erhalten und normale Nachrichten werden nicht gesendet. Wähle ein verfügbares Modell oder öffne **Anbieter verbinden**. In der Modell- und Anbieterliste blätterst du mit **↑/↓**, wählst mit **Enter** und schließt die Liste mit **Esc**. `/model` öffnet die Auswahl, `/model anbieter/modell` wechselt direkt. Direkt links daneben zeigt **Denken** die aktive Denkstufe. Es sind nur die Stufen auswählbar, die das aktuelle Modell unterstützt, mit der höchsten Stufe zuerst. `/thinking [stufe]` bleibt ebenfalls verfügbar. Unter **⚙ Einstellungen → Modelle im Chat** stellst du ein, welche Modelle die Liste ohne Suche zeigt. Sobald du suchst, werden alle verfügbaren Modelle durchsucht. Die App merkt sich die Auswahl lokal und ändert dabei nicht das aktuell aktive Modell.

Mit **+**, **Strg+V** oder per **Drag-and-drop in den Chat** kannst du bis zu vier Bilder (PNG, JPEG oder WebP mit je höchstens 5 MB) anhängen. Die Vorschau zeigt, was beim Senden an ein bildfähiges Modell übertragen und im Chat gespeichert wird. Fehler zu Anhängen stehen direkt an der Eingabe, auch wenn du weiter oben im Chat liest.

Unter **⚙ Einstellungen → Darstellung** findest du elf Design-Themes. **Taschenkonsole** hat ein olivfarbenes LCD-Raster und kompakte, eckige Karten. **Redaktion** erinnert mit Serifenschrift und Trennlinien an eine Zeitschrift. **Raumstation** setzt auf ein Punktmuster und abgeschrägte Module. **Terminal** setzt auf Monospace-Schrift, eckige Flächen, feine Scanlines und ein Prompt-Zeichen; dunkel ist es schwarz-grün. **Studio** hat runde Karten, pillenförmige Buttons und mehr Platz im Chat. **Blueprint** kombiniert ein Zeichenraster mit kantigen Flächen und markierten Nachrichtenrändern. Dazu gibt es **Nordlicht, Espresso, Papier & Tinte, Arcade und Graphit**. Die neun bisherigen Akzentfarben sind separat als Standarddesign-Varianten auswählbar. Alle Varianten haben eine Chat-Vorschau. Darüber schaltest du unabhängig davon zwischen **Dunkel**, **Hell** und **Systemstandard** um. Systemstandard folgt Windows. Beide Einstellungen bleiben beim Neustart erhalten. Das Fenster-Icon folgt der Akzentfarbe des Themes; Windows-Verknüpfungen behalten ihr ursprüngliches Symbol. Die Scrollleisten in der App passen sich dem Theme an und bleiben beim Überfahren gut sichtbar. Im Windows-Hochkontrastmodus gelten die Systemleisten.

**Nutzung** neben der Modellauswahl zeigt die Tokens, den geschätzten Kontextverbrauch, das Modelllimit pro Antwort und die geschätzten API-Kosten dieses Chats. Links neben **Nutzung** steht, wie viel vom zuletzt gemeldeten Abo-Kontingent genutzt ist. Meldet der Anbieter mehrere Zeitfenster, zeigt die App deren Prozentwerte getrennt. Bei Codex verarbeitet Pi Desktop Kontingentmeldungen aus HTTP-Antworten und aus dem Antwortstream. Im Nutzungsfenster stehen Prozentwerte für „genutzt“ und „übrig“ sowie der genaue gemeldete Reset-Termin mit Countdown. Die Chat-Tokens sind davon getrennt und nicht das monatliche Abo-Budget. Bis zur nächsten Meldung steht nach Ablauf `– %` statt eines geschätzten neuen Werts. Manche Anbieter und Verbindungsarten liefern keine Kontingentdaten.

## Subagenten

Beschreibe dein Entwicklungsziel wie gewohnt. Pi kann passende Teilaufgaben an **Scout**, **Planner**, **Reviewer** oder **Worker** delegieren. Die Karten im Chat und die aufklappbare Live-Liste zeigen pro Subagent eine kurze Aufgabe ohne Dateipfade, den Modellnamen und den Status. Unter **Details** stehen der vollständige Auftrag und das Ergebnis. Ein Klick in der Live-Liste springt zur Karte und öffnet die Details. Unabhängige Aufgaben können parallel laufen. Für kleine Aufgaben werden bekannte günstigere Modelle oder erkennbare kleinere Modellvarianten bevorzugt. Für komplexe Aufgaben wird das Hauptmodell bevorzugt, sofern es erlaubt ist. Die Auswahl ist eine Heuristik und keine Garantie für weniger Tokens oder ein anderes Abo-Kontingent.

Unter **⚙ Einstellungen → Subagenten** legst du fest, welche Modelle automatisch verwendet werden dürfen: **derselbe Anbieter** (Standard), **selbst ausgewählte Modelle** oder **alle verfügbaren Modelle**. Andere Anbieter können separat abrechnen. Fehlt ein erlaubtes Modell, wird keine Anfrage gestartet. Die Auswahl für den Chat und die Auswahl für Subagenten sind getrennt. Das ursprüngliche Subagent-Tool bleibt in Pis Terminal verfügbar; Pi Desktop verwendet seinen eigenen Runner mit der Desktop-Modellauswahl.

## Pi-Befehle

Tippe `/` am Anfang der Nachricht, um Befehle zu finden. **↑/↓** markiert einen Vorschlag, **Enter** übernimmt ihn danach. Ohne Navigation mit den Pfeiltasten führt **Enter** den eingegebenen Befehl direkt aus. **Tab** oder ein Klick übernimmt einen Vorschlag, **Esc** schließt die Liste. Die App fragt Erweiterungsbefehle, Prompt-Vorlagen und Skills für das aktuelle Projekt bei Pi ab. Die Vervollständigung gilt für Befehlsnamen, nicht für ihre Argumente.

Desktop-Aktionen sind `/model`, `/login`, `/logout`, `/thinking`, `/new`, `/resume`, `/name`, `/session`, `/fork`, `/clone`, `/compact`, `/copy`, `/export` (HTML), `/hotkeys`, `/changelog`, `/reload` und `/quit`. Die übrigen eingebauten Pi-Befehle (z. B. `/settings` und `/mcp`) sind in der Liste als noch nicht verfügbar markiert. Erweiterungsfunktionen, die eine echte Terminal-UI voraussetzen, laufen nicht im RPC-Modus. Es gibt keine eigene Shell-Eingabe.

## Aus dem Quellcode installieren / testen

In `%USERPROFILE%\.pi\agent\desktop`:

```powershell
npm ci
npm run setup
npm test
```

Das Setup erstellt die beiden Windows-Verknüpfungen und kopiert den Launcher nach `~/.pi/agent/extensions/pi-desktop.ts`. `npm test` prüft das RPC-Protokoll sowie den Start mit der installierten Pi-Version ohne Modellanfrage. `npm run test:responsive` prüft Fenstergrößen, Navigation und die Aktivitätsanzeige mit simulierten Pi-Ereignissen. `npm run test:drafts` verwendet zwei getrennte Electron-Prozesse mit demselben Testprofil, um die Wiederherstellung von Entwürfen zu prüfen. `npm start` öffnet das Fenster direkt. `npm run dist:win` erzeugt den Windows-x64-Installer in `dist/`. Der GitHub-Actions-Workflow für den Installer wird bei Bedarf manuell für einen vorhandenen Versionstag gestartet. Ein Git-Tag allein löst keinen Build aus.

## Lizenz

Pi Desktop steht ab **v1.8.1** unter der [PolyForm Noncommercial License 1.0.0](LICENSE). Der Quellcode bleibt öffentlich. Nichtkommerzielle Nutzung und Änderungen sind erlaubt. Kommerzielle Nutzung ist grundsätzlich nicht erlaubt; die Ausnahmen im Lizenztext gelten.

Bei der Weitergabe müssen die Lizenz (oder ihr Link) und der Urheberhinweis auf **Jonasbobby / Pi Desktop** erhalten bleiben. Eigene Änderungen kannst du als solche kennzeichnen; die ursprüngliche Autorenschaft muss erkennbar bleiben.

Bereits unter MIT veröffentlichte Fassungen behalten ihre Lizenz. Pi selbst und die Drittanbieter-Abhängigkeiten haben weiterhin ihre eigenen Lizenzen.
