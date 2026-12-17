# Fűtéstuning Dashboard · 0.8.3-rc.3

Három meglévő Home Assistant oldal: **Főoldal → Kazánház → Helyiségek**. A HACS erőforrás továbbra is `dist/futestuning-dashboard.js`; az Otthon kártya változatlanul része a csomagnak.

## 0.8.3-rc.3 – telepíthető kiadásjelölt

A csomag tartalmazza a 0.8.2 SONOFF-javításait és a közvetlen TECH-kijelzést. [Változásjegyzék](CHANGELOG.md). Az éles ellenőrzés még hátravan.

| Kör | TECH entitás | Kijelzett érték |
|---|---|---|
| Pince | `sensor.wifi_rs_beepitett_szelep_1` | `valvePump` |
| Padlófűtés | `sensor.wifi_rs_beepitett_szelep_2` | `valvePump` és a szenzor állapota százalékban |
| Radiátor | `sensor.wifi_rs_beepitett_szelep_3` | `valvePump` |

A [TECH integráció fejlesztőjének leírása](https://github.com/mariusz-ostoja-swierczynski/tech-controllers/issues/268#issuecomment-7654862553) alapján a `valvePump` a vezérlő kimenetét jelzi. A TECH 3.1.0 integráció által küldött `on` forgó jelet és mozgó nyilakat, az `off` álló jelet ad. A számmal vagy szöveggel megadott 1 és 0 is elfogadott. Hibás vagy hiányzó adatnál és jelzett kapcsolatvesztéskor nincs animáció. Csökkentett mozgásnál a feliratból olvasható ki az állapot. A szelep 0–100% között 0–90°-ot fordul, adathiánynál a mutató eltűnik és gondolatjel jelenik meg.

A hőigény és a működés körönként párosul. Hőigény nélkül a csempe szürke, igény és bekapcsolt kimenet esetén piros, igény és kikapcsolt kimenet esetén zöld. Ismeretlen igénynél vagy igény mellett hiányzó visszajelzésnél szaggatott keret jelzi az adathiányt. A TRV saját igénye számít. Az emeleti fürdő és Hanna háló külön megadott helyi igényjel hiányában a radiátorkör közös igényét használja. A nappali két ága külön körjelzést kap. Ezek a közös jelek nem igazolják az egyes helyiségek hőleadását. A hozzáépítés külön teljesítménymérése változatlan.

## Korábbi változások – 0.8.1

- A 0.8.1-ben a hét igazolt SONOFF radiátor rövid climate azonosítója elsőbbséget élvezett; a régi azonosító csak elérhető tartalék. Egy radiátorhoz egyszerre egy aktív hivatkozás tartozik, az írási engedély is ezt követi.
- A rövid entitás nem feltétlenül ad `hvac_action` attribútumot (a 2026-10-30-i diagnosztikában hiányzott). A hozzá tartozó elérhető régi entitás állapotjelzése használható, de mindkét jel hiányában a hőigény ismeretlen. A rövid entitás csak heat/off módokat közölhet; a natív időprogram állapota ekkor nem igazolható.
- A kézi `heat` mód korlátozása, a csoportos és egyedi állítás változatlan. Az elérhetetlen eszközök nem kapnak parancsot.
- Emeleti fürdő, Hanna háló, szülői háló, nappali és lenti garázs: a fűtési célértékhez nincs igazolt climate entitás; a klíma célértéke nem helyettesíti a fűtési termosztátot. Élő diagnosztikai adatok szükségesek.
- A javítás nem változtatja meg a TECH szivattyú- és keverőszelep-logikát, a grafikai elrendezést vagy a HA YAML-csomagokat. A regressziós teszt szimulált HA-adatokat használ, nem élő telepítést.

## Mi működik a kódban?

- Tíz helyiség, teljes csempeszín: szürke = nincs hőigény, piros = fűtésjelzés, zöld = hőigény, de a működés feltétele nem teljesül. Hiányzó adat külön állapot.
- Két radiátoros szobák: közös és radiátoronkénti célértékállítás, azonnali kért érték, sorba rendezett parancsok és elmaradt visszajelzés jelzése. SONOFF TRV kézi `heat` módja állítható; az automatikus programot nem írja át észrevétlenül.
- A három TECH kör Aktív/Inaktív állapota és jóváhagyott TECH kapcsolója. Hiányzó állapotnál nincs feltételezett működés. A MINI-D és a szivattyú kézzel nem kapcsolható a rajzról.
- A korábbi `pump_feedback_entities` beállítást a három fő kör már figyelmen kívül hagyja. A MINI-D, az engedélyező kapcsoló, a puffer és az indulási küszöb nem írja felül a TECH kimenetet. A dashboard nem mér mechanikai forgást vagy áramlást.
- Nappali: padló és konvektor külön állapot, bármelyik fűtésjelzése esetén piros csempe.
- Hozzáépítés: két külön 10 W-os sablonérzékelő, mindkét irányban 5 s késleltetés, adathiány-kezelés. A két köri szivattyú és a töltőszivattyú animációja ugyanazt a visszajelzést követi. Egy működő kör elég a töltőszivattyú jelzéséhez. Csak kijelzés.
- Négy Gree klíma heti időprogramja, külön HA-csomaggal. A szerkesztő nem küld közvetlen indítási parancsot; a program a HA-ban fut, az iPad nélkül is.
- Elektromos TECH üzem: három indulási hőmérséklet mentése, 10 °C, majd visszaállítás. Közös HA-script akadályozza meg a párhuzamos be-/visszaállítást. Nem vezérli az elektromos kazánt, eWeLink jeleneteket vagy kézi csapokat.

## Diagnosztika és előzmények

A Főoldal **Diagnosztika és előzmények** gombja a meglévő HA History/Recorder adatokat olvassa. Nem kell hozzá új kötelező integráció vagy új dashboard.

- Utolsó 24 óra: kültéri, puffer- és három TECH hőmérséklet, alatta a három MINI-D hőigényjel ugyanazon időtengelyen.
- Hét nap: hőigényidő, igazolt KI→BE hőigény-átmenetek, adatlefedettség, kültéri minimum/idővel súlyozott átlag/maximum, 18 °C bázisú fokóra.
- Hasonló kültéri átlagú (±2 °C), hasonló termosztát-célértékű (±0,5 °C) teljes napok összevetése. Legalább 95% lefedettség, legalább 1 fokóra. Az aktuális résznap nem referencia.
- Belső hőmérséklet és célérték kontextus; napi CSV és időbélyegzett adatsorokat/adatkimaradásokat tartalmazó JSON export.
- `unknown`/`unavailable` megszakítja a lefedettséget. Hiányzó történet nem 0 üzemóra. A Recorder által nem jelzett leállást a kártya nem tudja utólag felismerni.

A MINI-D BE-idő **hőigényidő, nem tényleges szivattyúüzemóra**. Az indulásszám sem motorindulásszám. A hőigényóra/fokóra nem energiahatásfok. Hőenergia-mérő nélkül nem számolunk fiktív kWh-t. Szél- és napsugárzás-korrekció, prediktív vezérlés és automatikus anomália-beavatkozás nincs: ehhez igazolt forrás és kalibrált referencia kell.

Kültéri forrás (fejléc és diagnosztika): explicit `outdoor_entity`, enélkül `sensor.futestuning_weather_outdoor_temperature`, majd `weather_entity` vagy `weather.forecast_home` / `weather.forecast_otthon`, végül egyetlen érvényes kültéri TECH szenzor. A dedikált szenzor kiesésekor nincs automatikus történeti forrásváltás. A telepített HA-csomagban a forrás `weather.forecast_home`. Nem használ előrejelzést történeti mérésként. A szolgáltatás helyszínét **Tokodaltáróra** az élő HA-ban ellenőrizni kell. Csak Celsius-adatot fogadunk el; a hibás -203 °C kiesik.

## Nyitott éles ellenőrzések

- HMV: a hőmérséklet nem kapcsolási állapot. A HMV-jel vizsgálata gomb a valódi TECH állapotjel azonosítására szolgál; közvetlen visszajelzés hiányában nincs igazolt animáció.
- TECH fő szivattyúk: természetes állapotváltozáskor hasonlítsuk össze a három attribútumot és a padlókör nyitását a rajzzal. Ellenőrizzük a tényleges iPaden az átmenetet, az adatkimaradást és a helyreállást.
- Gree és elektromos TECH csomag: az élő HA telepítés és működés ellenőrzendő. eWeLink nincs automatikusan összekötve.
- Teljes böngészős CI siker és élő HA ellenőrzés szükséges a stabil kiadás elfogadásához.

## Frissítés a meglévő HA-ban

1. Teljes HA-mentés, a működő dashboard konfigurációjának és a jelenlegi csomagoknak külön mentése.
2. A kiadásjelölt kipróbálásához a kiválasztott commitból **csak** a `dist/futestuning-dashboard.js` fájlt másoljuk `/config/www/futestuning-dashboard.js` néven a HA-ba. Jegyezzük fel az eredeti erőforrás URL-jét, majd a meglévő JavaScript-modul URL-jét ideiglenesen cseréljük `/local/futestuning-dashboard.js?v=0.8.3-rc.3` értékre. Ne töltsük be kétszer a kártyát. Frissítsük a böngésző gyorsítótárát, ellenőrizzük a **0.8.3-rc.3** fejlécet. Visszaállításhoz állítsuk vissza az eredeti URL-t és töltsük újra az oldalt. HACS-ból akkor frissítsünk, ha a kívánt változat ott már elérhető.
3. Csak a már meglévő Fűtéstuning dashboardot módosítsuk. Az `examples/dashboard.yaml` a sorrend és a kártyák referenciája; más dashboardot nem kell létrehozni vagy felülírni.
4. Ehhez a TECH-frissítéshez nincs új YAML vagy segédérték. Első telepítéskor a szükséges csomagokat a meglévő `homeassistant: packages:` include alá, ütközésmentesen illesszük. Konfigurációellenőrzés után a megfelelő újratöltés/újraindítás. Meglévő segédértékeket ne töröljünk.
5. Az érzékelők, klímaprogramok és TECH-scriptek élő állapotát, valamint a Recorder válaszát ellenőrizzük. Az alábbi automatikus tesztek nem bizonyítják a fizikai rendszer működését.

| Csomag | Szerep |
|---|---|
| `examples/extension-heating-package.yaml` | Szükséges a két hozzáépítéses kör késleltetett kijelzéséhez |
| `examples/gree-weekly-schedule-package.yaml` | Szükséges a heti klímaprogramhoz; első telepítéskor kikapcsolt |
| `examples/electric-boiler-tech-package.yaml` | Szükséges a jóváhagyott elektromos TECH üzemhez |
| `examples/futestuning-2-tech-monitoring-package.yaml` | Opcionális, késleltetett passzív adathiány-/hidegpuffer-jelzések |
| `examples/futestuning-2-weather-monitoring-package.yaml` | Opcionális HA-oldali fokóra-segédek; forráshely és generált entitásazonosító ellenőrzendő |

A négy Gree program engedélyező segédei és a három mentett TECH érték újraindításkor megmaradnak. Az elektromos mód részleges hibája után a visszaállítás újra megkísérelhető; a flag csak a helyreállító műveletek végén kapcsol ki.

## Fejlesztés és ellenőrzés

```
node tools/build.cjs
node tools/build.cjs --check
node tests/diagnostics-test.cjs
node tests/otthon-test.cjs
python tests/extension-template.py
python tests/tech-monitoring.py
python tests/control-packages.py
node tests/visual-browser.cjs
```

Python: PyYAML, Jinja2. Böngésző: Playwright 1.56.1 + Chromium; helyi telepített Chromiumhoz `FT_CHROMIUM_PATH` adható. A GitHub Actions a tárolt csomagot ellenőrzi. A böngészőteszt a TECH- és funkcióteszteket is betölti, a `home-browser.cjs` ugyanennek a tesztsornak a másik belépési pontja. A képernyőképek **tesztadatok**, nem otthoni állapotképek. A csomagteszt a tényleges YAML-t futtatja szimulált állapot-/szolgáltatásmodellben; nem teljes HA konfigurációellenőrzés.

Mentési ág a munka előtt: `backup/before-completion-2026-11-18`, commit `560d672175cf70110c7be75b5b2fb6e50f01a991`. Ez forrásmentés, nem élő HA backup.

## 0.8.2 – SONOFF adatforrások

A hét TRV pontos szenzortöve a hosszú climate azonosítóból származik. Aktuális célérték: current_target_temperature; hőigény: work_state (0/1); mód: work_mode (0 kézi, 1 fagyvédelem, 2 auto). openPercent beállítás, nem fizikai visszajelzés. A szenzoros célérték elsődleges; eltérő climate célértéknél az írás tiltott. A hosszú climate előnyben, ha szenzoros adat és megfelelő vezérlés elérhető. A rövid entitás csak az explicit páron belüli tartalék. Az NSPanel Pro Central Heating nincs a SonoffLAN SPEC_NSP entitáslistájában; célértékei nem helyettesíthetők HA segédértékekkel. A közös MINI-D jel körszintű becslés, nem helyiségi vagy TECH visszajelzés. A négy jelzőrelé hozzárendelése nincs igazolva, nem használjuk. Élő HA teszt szükséges.

NSPanel Pro: a gyártó 4.9.0 firmware-től a helyi webportálon Central Heating konfigurációt dokumentál. https://sonoff.tech/blogs/news/sonoff-nspanel-pro-version-update-information-and-faq . A helyi API zónasémája és kétirányú írása még nem igazolt; a panelt és jeleneteket nem módosítjuk. A v0.6.15 és v0.8.0 forrása sem rendelt fűtési célértéket az öt TRV nélküli helyiséghez.
