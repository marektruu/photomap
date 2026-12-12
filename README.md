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
