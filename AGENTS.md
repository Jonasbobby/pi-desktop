# Pi Desktop

- Vor einem Release: `npm test` ausführen und die geänderten Abläufe prüfen. Bei Funktionen mit Anmeldung oder Anbietern für Tests temporäre Pi-Konfiguration und ein lokales Testmodell verwenden, nie private Zugangsdaten.
- Jede fertige Version als eigenen Git-Commit sichern, die Version in `package.json` und `package-lock.json` erhöhen und mit `vX.Y.Z` taggen. Nur explizit vorgesehene Projektdateien stagen.
- Nach einem getesteten Release den Commit und sein Tag zu `origin` pushen. Fehlt der GitHub-Remote oder die Anmeldung, den lokalen Commit und das Tag behalten und Bescheid geben. Keine Force-Pushes.
- Während der Entwicklung nur Code und Tags veröffentlichen. Installer und weitere Plattform-Builds erst auf ausdrücklichen Wunsch bauen und veröffentlichen; der bestehende Installer bleibt verfügbar.
- Keine Zugangsdaten, Pi-Sitzungen, Modellkonfiguration, Screenshots oder lokalen Laufzeitpfade committen. `node_modules/` und `runtime.json` sind nicht Teil des Repos.
