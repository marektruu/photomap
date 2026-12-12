# PhotoMap PWA

Staatiline veebirakendus (ilma Maci ja Xcode'ita). iPhone'is: Safari → Jaga → **Lisa avaekraanile**.

## Hostimine (vajalik HTTPS, muidu kaamera/GPS/kompass ei tööta)
Lae kausta sisu üles ükskõik kuhu staatilisse HTTPS-hosti:
- **Netlify Drop** (app.netlify.com/drop): lohista kaust brauserisse, saad lingi.
- **GitHub Pages** või **Cloudflare Pages**.

## Google Drive
1. console.cloud.google.com → loo projekt, luba **Google Drive API**.
2. OAuth consent screen → External; lisa end Test user'iks.
3. Credentials → OAuth client ID → **Web application**; *Authorized JavaScript origins* = sinu hosti aadress (nt `https://minu.netlify.app`).
4. Sisesta Client ID rakenduses (☁️) või `config.js`-is.

## Kasutus
📷 pilt (asukoht + suund) · ✒️ Bezier: puuduta = sõlm, lohista = käepidemed · 🖼️ pildid · 〰️ trajektoorid · 🎨 värvikoodid · ☁️ Drive · 🛰️ satelliit/kaart.
Pildi vaates: kommentaar, värvikood, kaugus lähimast trajektoorist ja selle punkti kaugus trajektoori algusest (m), suuna käsitsi parandus.
Pildid salvestatakse max 1600 px (JPEG 80%).

## Teejooned ja eksport

Kaardi valik **Oma trajektoorid** kasutab joonistatud kõveraid. **Teeregister** kuvab Transpordiameti teeosi alates suumitasemest 13. Pildi vaates näed lähima tee numbrit ja nime, kaugust teejoonest meetrites ning ligikaudset teekilomeetrit. Ruudud püsivad värskena 30 päeva ja ühenduse tõrke korral saab rakendus kasutada varem salvestatud teejooni.

**Seaded ja eksport** võimaldab salvestada JSON-i või ZIP-i. ZIP sisaldab fotosid, nende andmeid failis `andmed.json` ja oma trajektoore failis `trajektoorid.geojson`. Veebisuuruses fotod on kuni 2048 px JPEG-id kvaliteediga 80%. Täissuurus kasutab olemasolevaid originaale, kui originaalide säilitamine on sisse lülitatud. Muul juhul kasutab see salvestatud kuni 1600 px JPEG-e. Kui originaal on muus vormingus kui JPEG, säilitab ZIP selle vormingu ja faililaiendi.

Originaalide säilitamine on vaikimisi väljas. Seade kehtib uutele piltidele ning originaalid asuvad seadme kohalikus hoidlas. Kui brauser seda toetab, näevad kasutajad seadetes hinnangulist kasutatud ja saadaolevat mahtu.
