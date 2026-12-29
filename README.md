# ManiFlix — Stremio Watch Party

Hyperbeam gibi görüntüyü sıkıştırmadan, arkadaşlarınla **Stremio üzerinden orijinal 1080p/4K kalitede** birlikte film ve dizi izlemen için hazırlanmış, sunucu maliyetsiz Watch Party uygulaması.

## Özellikler
- **Tek Sunucu Sahibi, Sıfır Kurulum:** Stremio yalnızca senin bilgisayarında çalışır; `baslat-host.bat` yerel Stremio 5 motorunu (`host-bridge.js` CORS köprüsü + ücretsiz Cloudflare Quick Tunnel) açar, arkadaşların sadece tarayıcı linkiyle katılır.
- **PC'de Yerel Depolama (`local-data/`):**
  - `local-data/profiles.json` — Oluşturduğun profiller, avatarlar ve renkler
  - `local-data/chats/*.json` — Oda bazlı kalıcı sohbet geçmişi
  - `local-data/uploads/*` — Profil fotoğrafları ve sohbete atılan fotoğraflar
  - `local-data/addons.json` — Stremio hesabından bağlı HTTPS yayın eklentilerin
- **Fotoğraflı Sohbet:** 📷 butonuyla, sürükle-bırakla veya `Ctrl+V` ekran görüntüsü yapıştırarak sohbete fotoğraf gönderme ve tam ekran büyütme/indirme.
- **Ücretsiz P2P Senkronizasyon:** GitHub Pages üzerinden sıfır sunucu maliyetiyle oynat/duraklat, saniye eşitleme ve sohbet.

## Kullanım
1. `baslat-host.bat` dosyasına çift tıkla (Stremio, CORS + yerel depolama köprüsü ve Cloudflare tüneli otomatik açılır).
2. **Oda aç** → **Linki kopyala** → **Film seç** (bağlı Stremio eklentilerinle) ve izlemeye başla.

## GitHub Pages'e Yayınlama
1. GitHub'da yeni bir **Public** repo oluştur (ör. `maniflix`).
2. `index.html`, `styles.css`, `assets/` ve `js/` klasörlerini yükle (`local-data/` kişisel verilerin olduğu için repoya yükleme!).
3. **Settings → Pages → Branch: `main` / `(root)` → Save** yap.
4. `baslat-host.bat` içine `-AppUrl "https://<kullanici-adin>.github.io/maniflix/"` parametresini ekle.
