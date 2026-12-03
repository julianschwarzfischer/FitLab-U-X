# Messauftrag 13 · Nachweise

Die Screenshots stammen aus Chromium mit Touch- und Mobil-Emulation bei 320 × 568 und 390 × 844 CSS-Pixeln. Alle Tagebuchdaten sind synthetisch.

Die beiden Tests „Food Studio audit corrections“ prüfen denselben Tageszustand vor und nach dem Hinzufügen eines Alteintrags mit insgesamt 120 g Makronährstoffen je 100 g. Sie prüfen die Sperre von Aufnahme, Bilanz, Restbudget und Makroanzeige, den gespeicherten Rohwert, die manuelle Korrektur sowie die Rückwege und das Verwerfen des Entwurfs.

Der Offline-Test startet mit einem frischen Browserkontext und einem lokalen HTTP-Server. Er wartet online auf den aktiven Service Worker, lädt die Seite neu und prüft den Controller. Ein Vortagsentwurf wird bewusst beibehalten und nach erneutem Laden wiederhergestellt. Erst dann schaltet Playwright den gesamten Browserkontext offline. Die Buchung wird in IndexedDB am Vortagsdatum geprüft. Der Browser lädt die App anschließend offline neu und zeigt den gebuchten Eintrag für diesen Tag.

Die Ergebnisse gelten für den lokalen Entwicklungsbuild. Der unabhängige Nachtest und die persönliche Abnahme auf einer installierten iPhone-PWA stehen aus.
