# Passalis

Transfert de fichiers entre iPhone, Android et ordinateurs, façon ShareIt / AirDrop, sans appli à installer ni compte.
PWA + WebRTC (P2P chiffré DTLS) ; le Worker Cloudflare ne sert qu'à la mise en relation, les fichiers ne transitent pas par le serveur.

## Fonctionnement
- **Même Wi-Fi** : les appareils ouverts sur Passalis derrière la même IP publique se voient automatiquement (salle « locale »).
- **Code / QR** : bouton *Appairer* → code à 6 chiffres + QR, pour relier deux appareils sur des réseaux différents.
- Touche un appareil → choix des fichiers → le destinataire accepte → transfert (barre de progression, annulation).
- Réception : *Enregistrer* (téléchargement) ou *Partager* (feuille de partage iOS/Android, ex. « Enregistrer l'image » dans Photos).
- Android : Passalis installée apparaît dans le menu **Partager** des autres applis (share_target).
- Ordinateur : glisser-déposer sur un appareil.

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
