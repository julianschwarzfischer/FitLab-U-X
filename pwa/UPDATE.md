# Persönliche PWA von 3.9.1 auf 4.0 umstellen

Die bestehende Installation registriert `sw.js` im bisherigen Scope. Ihr Worker lädt bei jedem Start neues HTML aus dem Netz, während Skripte und Styles aus dem alten Cache kommen können. Auch ein lange ausgeschaltetes Gerät muss zuerst wieder eine vollständige 3.9.1-Seite erhalten können. Eine befristete Wartezeit zwischen zwei Veröffentlichungen genügt dafür nicht.

## Paket und Übergang

1. Im getesteten Git-Checkout mit zugänglichem Commit `706bf3aac8344ec435e0083bb0eab705a5519e6d` ein neues Verzeichnis erzeugen, etwa mit `python3 pwa/package.py /tmp/fitlab-forward`. Für die spätere Bereitstellung ist dieses Verzeichnis der Webroot unter dem bisherigen PWA-Pfad. Ein direktes Deployment des Quellbranches würde den Erstwechsel wieder unsicher machen.
2. Die alten Einstiegspunkte und Laufzeitdateien im Webroot bleiben bytegleich zu 3.9.1. Die unveränderlichen 4.0-Dateien liegen unter `releases/<build>/`. Zuerst dieses vollständige Verzeichnis bereitstellen, dann den generierten `sw.js` am bisherigen Ort. Die alten Root-Dateien dauerhaft vorhalten. Bei einem atomaren Deployment den gesamten erzeugten Baum gemeinsam wechseln. Bei gestaffeltem Upload bereits ausgelieferte Build-Verzeichnisse bis zum Ende des Wechsels verfügbar halten.
3. Der neue Worker verlangt für jede lokale Build-Datei den passenden SHA-256-Wert. HTTP-Fehler und falsche Inhalte verhindern die Installation. Es gibt keinen Wechsel des Controllers in einer offenen Einheit. Nach vollständigem Download alle Tabs und PWA-Fenster dieses Scopes schließen und die PWA erneut öffnen. Die Anzeige nennt Evolution 4.0, PWA 10 und das Build-Kürzel. Ein frischer, zunächst unkontrollierter Besuch startet ebenfalls mit 3.9.1.
4. Bei einer Unterbrechung kann die bisherige Installation online und offline weiterarbeiten. Das Update beim nächsten Online-Start erneut laden. Cache Storage, IndexedDB und Website-Daten müssen dafür nicht manuell geleert werden.

## Rückfall

Mit `python3 pwa/package.py --rollback /tmp/fitlab-rollback` ein neues Paket herstellen und in derselben Reihenfolge unter derselben Origin und demselben Scope bereitstellen. Es enthält die 3.9.1-Anwendung und einen eigenen atomaren Rückfall-Worker. Nach erfolgreicher Installation alle Fenster schließen und erneut öffnen. Die frühere Anwendung liest die bestehende Datenbank am ursprünglichen Pfad. Die Aktivierung entfernt ausschließlich alte App-Caches dieses Scopes. Ein erzwungener Reload oder ein manuelles Löschen von Website-Daten ist kein Bestandteil des Rückfalls.

## Gezielter Nachweis

`node_modules/.bin/playwright test tests/pwa-transition.spec.cjs` startet lokal den originalen 3.9.1-Worker. Der Test verwendet einen Unterpfad, synthetische IndexedDB-Daten, eine echte HTTP-503-Antwort und getrennte Browserfenster. Er vergleicht HTML-Version und Hashes von CSS, JavaScript und JSON nach dem Fehler, nach dem Wechsel und nach dem Rückfall, jeweils online und offline.

Für lokale Entwicklung im Quellbaum nach einer Änderung an ausgelieferten Dateien `python3 pwa/package.py --refresh-dev` ausführen und das aktualisierte Entwicklungsmanifest mit sichern. Das Bereitstellungspaket berechnet seine Prüfsummen selbst aus dem gewählten Checkout.
