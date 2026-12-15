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

### TURN (optionnel, recommandé)
Sans TURN, le P2P échoue sur certains réseaux (4G, Wi-Fi d'entreprise). Créer une clé TURN dans Cloudflare (Realtime → TURN) puis :
```bash
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN
```

## Dev local
```bash
npx wrangler dev
```

## Limites connues
- Les fichiers reçus sont gardés en mémoire avant enregistrement : au-delà de ~1-2 Go sur téléphone, risque de saturation.
- iOS coupe la connexion si l'écran se verrouille : l'appli demande un wake lock pendant les transferts.
- Un iPhone en IPv6 et un Android en IPv4 sur le même Wi-Fi peuvent ne pas se voir : utiliser le code.
