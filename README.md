# Passalis

Transfert de fichiers entre iPhone, Android et ordinateurs, façon ShareIt / AirDrop, sans appli à installer ni compte.
PWA + WebRTC (P2P chiffré DTLS) ; le Worker Cloudflare ne sert qu'à la mise en relation, les fichiers ne transitent pas par le serveur.

## Fonctionnalités
- **Détection automatique** des appareils sur le même Wi-Fi (même IP publique), affichés en radar.
- **Appairage par code / QR** (6 chiffres) pour relier des appareils sur des réseaux différents ; scan QR intégré sur Android, lien copiable.
- **Envoi** : fichiers, photos & vidéos, appareil photo, dossier (ordinateur), texte / lien, presse-papiers (texte ou image).
- **Envoi à tous** les appareils visibles (raccourcis, glisser-déposer hors d'un appareil).
- **Acceptation / refus** côté destinataire, avec **appareils de confiance** (acceptation automatique).
- Progression, **débit et temps restant**, anneau de progression sur l'avatar, annulation des deux côtés.
- **Reçus** : aperçu plein écran (images, vidéos, audio), Enregistrer, Partager (→ Photos sur iPhone), Tout enregistrer, historique conservé (IndexedDB, 60 derniers).
- **Partager vers Passalis** depuis les autres applis Android (fichiers, textes, liens).
- Coller (Ctrl/Cmd+V) un fichier ou un texte pour l'envoyer.
- Notifications de réception en arrière-plan, wake lock pendant les transferts, vibrations.
- Thème clair / sombre / automatique, nom d'appareil modifiable, PWA installable (hors ligne pour l'interface).
- **Code de sécurité** : 4 emojis dérivés des empreintes DTLS, identiques sur les deux écrans.
- **Conversion HEIC → JPEG** automatique vers Android / PC, option « photos optimisées » (≈ 2560 px).
- **Gros fichiers** écrits directement sur disque (OPFS) et **reprise automatique** après coupure (réception reprise à l'octet près, même après rechargement).
- **Liens de téléchargement** chiffrés de bout en bout (AES-256-GCM, clé dans le fragment `#`), expiration 1 h à 7 j, mot de passe optionnel, page `/d/<id>` sans compte ni appli.
- **Mes appareils** (compte) : liste des appareils, envoi aux appareils hors ligne via une file d'attente chiffrée (clé de coffre dérivée du mot de passe, jamais envoyée), presse-papiers partagé.
- **Groupes permanents** (famille, équipe) via lien d'invitation.
- **Messages secrets serveur** (`/s/<id>`) : lecture unique / N lectures (autodestruction), vraie capsule temporelle (moitié de clé retenue par le serveur), accusés de lecture, réponse chiffrée, pièces jointes (photo, vocal enregistré dans l'appli, vidéo), cartes collectives (lien participants + QR destinataire), calendriers à surprises (une case par jour), suivi dans « Mes messages secrets ». Clé = HKDF(k1 du lien ‖ k2 serveur ‖ mot de passe) : le serveur ne peut rien lire.
- **Chasse au trésor** (cartes QR chaînées par énigmes, sans serveur) et **QR Wi-Fi invités**.
- **Enregistrés** (compte) : liens, publications Facebook/Instagram, textes et captures gardés et synchronisés en direct sur tous les appareils ; titre renommable, note, tags, recherche, lu/non lu, aperçu automatique (Open Graph). Enregistrement depuis le menu Partager (bouton 🔖 du bandeau), l'**extension** Chrome/Edge/Firefox (`extension/`, zip servi sur `/passalis-extension.zip`), le **Raccourci iOS** (clé personnelle `psk_…`, `POST /api/saves`) ou le **favori** (`/save`). Contrairement aux transferts, ces données sont stockées en clair dans D1 (tables `saves`, `saves_deleted`, `save_keys`, créées automatiquement).
- **QR codes secrets** : message chiffré (AES-256-GCM) contenu dans le QR lui-même, sans serveur ; thèmes (vœux, anniversaire, mot doux, merci, surprise, secret), mot de passe + indice, date d'ouverture, carte PNG à imprimer/partager, page `/m` avec enveloppe animée.

## Stack
- `src/index.ts` : Worker + Durable Object `Room` (WebSocket hibernation) pour la signalisation, `/api/ice` pour STUN/TURN.
- `public/` : PWA vanilla JS (aucun build), `vendor/qrcode.js` (MIT).

## Déploiement
```bash
npm install
npx wrangler login
npx wrangler deploy
```
Domaine perso (ex. `passalis.amn-conseil.fr`) : Workers & Pages → passalis → Settings → Domains & Routes.

### Comptes et relais TURN
- Sur le même réseau, Passalis fonctionne sans compte (P2P direct).
- Le relais TURN Cloudflare (4G, autre Wi-Fi, réseau d'entreprise) est réservé aux utilisateurs connectés : `/api/ice` ne renvoie des identifiants TURN (valables 10 min) qu'avec un jeton de session valide.
- Comptes e-mail + mot de passe (PBKDF2-SHA256 100k), base D1 `passalis-db` (tables créées automatiquement), sessions signées HMAC de 90 jours, limitation des échecs de connexion (8 / 15 min / IP) et des inscriptions (5 / h / IP).
- Secrets du Worker : `AUTH_SECRET`, `TURN_KEY_ID`, `TURN_KEY_API_TOKEN`.
- R2 `passalis-drops` : dépôts chiffrés (cycle de vie 8 jours), purge horaire par cron des dépôts expirés. Quotas : 2 Go par envoi, 10 Go / 50 envois par jour et par compte.

## Dev local
```bash
echo 'AUTH_SECRET=dev' > .dev.vars
npx wrangler dev
```

## Limites connues
- Les fichiers reçus sont gardés en mémoire avant enregistrement : au-delà de ~1-2 Go sur téléphone, risque de saturation.
- iOS coupe la connexion si l'écran se verrouille : l'appli demande un wake lock pendant les transferts.
- Un iPhone en IPv6 et un Android en IPv4 sur le même Wi-Fi peuvent ne pas se voir : utiliser le code.
