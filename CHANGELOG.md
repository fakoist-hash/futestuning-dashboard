# Változásjegyzék

## 0.8.3-rc.5

- A Kazánház felső három információs csempéje kompakt; a magasabb rendszerrajz kapja a szabad területet. A két padlófűtéses hőleadó kígyóvonalas csőjelölést kapott. A vezérlés, érzékelők, szivattyú- és szelepvisszajelzések változatlanok.

## 0.8.3-rc.4

- A főoldali TECH körök kijelzését a szivattyúkimenet határozza meg. Hiányzó MINI-D jel esetén kattintható sárga felkiáltójel. A padlófűtés hőigény nélküli működése kék Temperálás állapot. A vezérlés változatlan.

## 0.8.3-rc.3

- A Főoldalon a normál TECH indítási küszöbök és a hozzáépítés magyarázatai a meglévő ⓘ ablakba kerültek. A négy összegző csempe kitölti a jobb oldalt. A HMV-adatok az önálló HMV-csempén maradtak.
- A Kazánházban rövidebbek a hőforrás és a HMV feliratai. A rendszerrajz alatti magyarázat az ⓘ ablakban olvasható. A vezérlés, az adatforrások és az animációk változatlanok.

## 0.8.3-rc.2

- Mindhárom TECH-kör felismeri a Home Assistant `valvePump` attribútumának `on` és `off` értékeit. A numerikus és szöveges 0/1 továbbra is működik. Hiányzó és érvénytelen jel esetén a kijelzés „Nincs adat” marad.

## 0.8.3-rc.1

- A három fő TECH-kör szivattyúgrafikája és áramlási nyilai a saját `valvePump` jelüket követik. Megszűnt a hőmérsékletalapú becslés. Az export tartalmazza az attribútumot.
- A padlófűtés keverőszelepének százaléka és mutatója csak olvasható. Az átmenet újrarajzoláskor is folytatódik.
- A nappali padlófűtését és konvektorait külön értékeljük. Egyik ág igénye sem párosul a másik ág szivattyújelével.
- Az iPades megjelenítés igazítása és öt méret böngészős ellenőrzése. Az Otthon 1.0.11 riasztóoldala hiányzó riasztóentitásnál is betöltődik.
- A HACS-csomag változatlan nevű. [Telepítés és éles ellenőrzés](README.md#frissítés-a-meglévő-ha-ban). A TECH üzemidő és az NSPanel API külön fejlesztés marad.

## 0.8.2

- Hét SONOFF TRV saját célérték-, üzemmód- és hőigényadata, ellenőrzött entitáspárok, írásvédelem eltérő célértéknél.
