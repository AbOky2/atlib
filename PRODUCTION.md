# Préparation de la sortie Naakul — 8 septembre 2026, mise à jour le 27 septembre 2026

## État de validation

Le propriétaire confirme que le suivi fonctionne sur son iPhone. Cet essai est enregistré comme validation utilisateur iOS ; le numéro du binaire et les scénarios précis n’ont pas été fournis. La recette Android reste ouverte.

Vérifications locales : 120 tests réussis, TypeScript mobile et dashboard sans erreur, lint dashboard sans erreur (quatre avertissements images préexistants). Les vérifications précédentes ont aussi validé les transactions SQL sur une fixture jetable, le typecheck du widget Swift et les exports JavaScript natifs. Ces résultats ne certifient pas le schéma Supabase distant ni les credentials de production.

Le compte EAS connecté a été vérifié en lecture seule : `okimy`, projet `@okimy/chad-delivery`, ID `faf27282-9135-45c0-a820-0c8d3ea053f0`. Les trois derniers builds consultés sont des builds iOS internes du profil development ; aucun nouveau build ni aucune soumission n’a été lancé pendant cette préparation.

## Configuration préparée

- `eas.json` : versions de build distantes avec incrémentation automatique, environnements explicitement définis, Node 22.13.1 et production pour les stores ; Android produit un app-bundle.
- `app.config.js` conserve app.json et accepte le fichier Firebase client via `GOOGLE_SERVICES_JSON`, variable de type fichier dans EAS.
- `.env.example` décrit le support public et le fichier Firebase. Les clés APNs, Supabase service-role et FCM de compte de service restent exclusivement côté serveur ou dans EAS Credentials.
- `npm run release:verify` exécute tests, TypeScript et contrôle local de configuration. Ce mode signale les paramètres absents sans bloquer le travail local.
- `npm run release:check -- --strict --platform=ios` bloque si les paramètres locaux iOS requis sont absents ; utiliser `--platform=android` pour inclure Firebase. Exécuter avec l’environnement de production chargé. Ce contrôle ne valide pas les exigences des stores ni les services distants.

## Points à fermer avant publication publique

1. **Support et confidentialité** : fournir le vrai numéro WhatsApp du support ; configurer `EXPO_PUBLIC_SUPPORT_PHONE` dans EAS production. Fournir la politique de confidentialité publique et la rendre accessible dans l’app et les fiches stores. Ne pas publier des coordonnées fictives.
2. **Suppression du compte** : en place depuis le 23 septembre (Profil → Confidentialité, Edge Function `delete-account`, commandes passées anonymisées). Reste à vérifier sur le binaire candidat. [Exigence Apple](https://developer.apple.com/support/offering-account-deletion-in-your-app/).
3. **Backend** : appliquer et vérifier les migrations sur le projet cible, l’auth email et SMTP, les deux liens de redirection, `pg_net`, le job de reprise, les secrets APNs et les reçus. Lire [EMAIL_AUTH.md](EMAIL_AUTH.md) et [le runbook backend](supabase/migrations/DEPLOIEMENT_NOTIFICATIONS.md). Les migrations locales ne prouvent pas leur déploiement.
4. **Android** : fournir la configuration Firebase client correspondant à `com.okimy.chaddelivery` via la variable fichier `GOOGLE_SERVICES_JSON`, et configurer séparément le compte de service FCM V1 dans EAS Credentials. Le fichier client n’est pas la clé privée de compte de service. Tester l’app installée et les notifications avant une sortie Android. [Instructions Expo](https://docs.expo.dev/push-notifications/fcm-credentials/).
5. **Ajouts acceptés précédemment** : le renvoi de l’email de confirmation et le motif de refus client restent à implémenter ; ils ne sont pas inclus dans cette préparation EAS.
6. **Binaire candidat** : installer le build store/TestFlight et refaire inscription, commande cash, réception restaurant, suivi verrouillé, livraison, annulation et reconnexion. Les credentials APNs production doivent correspondre à ce binaire ; le succès d’un build de développement ne les valide pas.

## Ordre recommandé pour la livraison

1. Fermer les points applicatifs et de configuration ci-dessus. Sauvegarder et vérifier le backend ; déployer les migrations et la fonction compatible avant l’application qui en dépend. Ne pas rejouer les anciens scripts SQL après les migrations.
2. Exécuter `npm run release:verify`, puis le contrôle strict de la plateforme ciblée. Le support n’est actuellement pas défini dans l’environnement local ; le mode strict le signale volontairement.
3. Revoir et sauvegarder les modifications Git avant la livraison. Aucun commit de sortie n’a été créé automatiquement ; le répertoire contient l’ensemble des corrections des passes précédentes.
4. Vérifier les versions déjà utilisées dans les stores avant le premier build avec la source remote. Si nécessaire, synchroniser la dernière version avec `eas build:version:set` plutôt que repartir d’un numéro arbitraire. [Versionnement EAS](https://docs.expo.dev/build-reference/app-versions/).
5. Construire le candidat iOS :

```sh
eas build --platform ios --profile production
```

6. Après succès, soumettre **l’identifiant exact du build revu**, via `eas submit --platform ios --id IDENTIFIANT_DU_BUILD`, pour traitement App Store Connect/TestFlight. Ne pas utiliser `--latest` si plusieurs builds ont été créés. Préparer la fiche, les captures, les déclarations de données et les accès de revue avant la soumission App Review. La publication publique est une étape distincte.
7. Construire Android avec `eas build --platform android --profile production`, seulement après configuration Firebase et recette Android ; commencer par une piste de test Play Console.

Le CLI installé est 16.17.4 ; il annonce une version plus récente. Aucune installation globale n’a été modifiée. Si le service exige un CLI récent pour SDK 56, mettre à jour le CLI avant de construire, sans changer simultanément les dépendances applicatives validées.

Les modifications natives de notifications et ActivityKit nécessitent un nouveau binaire. Elles ne se distribuent pas uniquement par mise à jour JavaScript.

## Après ouverture

Surveiller les commandes PENDING non prises en charge, les événements de notification non terminés et les erreurs de reçus Expo. Vérifier le contact support et garder un moyen de fermer la prise de nouvelles commandes en cas d’incident. Conserver la migration d’intégrité même si un retour à une précédente interface devient nécessaire.


## Mise à jour du 23 septembre 2026 — revue finale

L’application s’appelle désormais **Naakul** (« manger », arabe tchadien). Les identifiants techniques
(`slug`, `bundleIdentifier`, `scheme chaddelivery`, projet EAS, stockage local) n’ont pas changé.

### Nouveautés à déployer, dans cet ordre

1. Migrations SQL, après les précédentes : `202609220001_account_deletion.sql`, `202609230001_order_lifecycle.sql`,
   `202609230002_access_hardening.sql`. Rejouables localement avec `npm run test:sql`. `supabase/verify_remote.sql`
   vérifie leur présence sur le projet distant.
2. Edge Functions : `supabase functions deploy notify-order` (motif d’annulation, heure d’arrivée basée sur
   l’acceptation) et `supabase functions deploy delete-account` (suppression de compte, JWT vérifié).
3. Supabase Auth : le client utilise désormais le flux **PKCE**. Les URL de redirection restent
   `chaddelivery://confirm-email` et `chaddelivery://reset-password` ; le modèle d’email standard
   (`{{ .ConfirmationURL }}`) convient. Un lien ne s’ouvre que sur le téléphone qui l’a demandé : c’est voulu
   (protection contre la fixation de session), et l’écran l’explique.
4. Variables d’environnement EAS production : `EXPO_PUBLIC_SUPPORT_PHONE`, `EXPO_PUBLIC_LEGAL_PUBLISHER`,
   `EXPO_PUBLIC_LEGAL_EMAIL` (optionnel : `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY`).
   Puis `npm run legal:build` avec cet environnement chargé et héberger `legal/privacy.html` (URL exigée par
   les deux stores — voir `legal/README.md`).
5. Nouveau binaire natif : icônes et splash Naakul, icône de notification Android, `supportsTablet: false`,
   langue de développement `fr`. `npx expo export` passe ; la recette sur appareils reste à faire.

### Ce que couvre maintenant l’app

- Suppression de compte dans Profil → Confidentialité (refusée tant qu’une commande est en cours ; les
  commandes passées sont conservées anonymisées).
- Politique de confidentialité lisible dans l’app et générée en page hébergeable depuis la même source.
- Motif d’annulation choisi par le restaurant (mobile et web), transmis au client par push et affiché dans le suivi.
- Le client confirme la réception d’une livraison ; les commandes fantômes sont clôturées par `expire_stale_orders`
  (20 min sans confirmation, 12 h sans clôture) planifiée par la migration si `pg_cron` est actif.
- Dashboard web : alerte sonore + notification navigateur + compteur d’onglet à chaque nouvelle commande.

### Reste hors du code

- Recette sur iPhone et Android (aucun simulateur disponible pendant cette passe).
- Rapport de crash (Sentry ou équivalent) : à ajouter avec un rebuild natif et un DSN.
- Comptes de démonstration pour la revue Apple/Google, avec un restaurant qui répond.

## Mise à jour du 27 septembre 2026 — passage au SDK 57 et checklist de mise en ligne

### Ce qui a été fait

- **Expo SDK 57** (`expo` 57.0.25, React Native 0.86.3, React 19.2 inchangé) : `npx expo install expo@^57.0.0 --fix`,
  `expo-doctor` 21/21, TypeScript et 139 tests verts, `npx expo export` iOS et Android réussis.
- **iOS 27** : Apple exige le cycle de vie UIScene pour les apps compilées avec le SDK iOS 27. C'est pris en
  charge par `expo-build-properties` (`ios.enableSceneSupport`) déclaré dans `app.json` ; plus aucun
  `SceneDelegate` écrit à la main. Vérifié par une régénération complète du projet iOS (`expo prebuild --clean`),
  une compilation Xcode 27 et un lancement sur simulateur iOS 27 (voir la ligne de résultat ci-dessous).
- **Connexion** : e-mail + mot de passe, numéro de téléphone obligatoire à l'inscription (mémorisé sur le
  compte, prérempli à la commande). Google et Apple retirés ; le SMS reste codé mais désactivé.
- **Config Expo** : clé `splash` obsolète retirée (le plugin la remplace), `@expo/prebuild-config` n'est plus
  une dépendance directe, versions alignées sur le SDK.
- **Base** : deux migrations de plus, `202609230003_local_not_africain.sql` (donnée « Africain » → « Cuisine
  locale » / « Plats locaux ») et `202609230004_customer_order_updates.sql` (politique RLS permettant au
  client d'annuler en attente et de confirmer la réception — sans elle, l'annulation ne faisait rien).
- **Recette au simulateur iOS avec un compte de test** : profil, adresses, checkout, paiement, commande,
  confirmation, suivi, dialogue d'annulation, notifications, historique.

### Checklist de mise en ligne, dans l'ordre

1. **SQL Editor Supabase** : passer `202609230003_local_not_africain.sql` puis
   `202609230004_customer_order_updates.sql` (idempotentes). Vérifier avec `supabase/verify_remote.sql`.
2. **Supabase Auth** : décider de « Confirm email » (recommandation : désactivé pour le lancement, voir
   `EMAIL_AUTH.md`). Vérifier les deux URL de redirection `chaddelivery://confirm-email` et
   `chaddelivery://reset-password`.
3. **Variables EAS production** : `EXPO_PUBLIC_SUPPORT_PHONE` (numéro WhatsApp réel, format +235…),
   `EXPO_PUBLIC_LEGAL_PUBLISHER`, `EXPO_PUBLIC_LEGAL_EMAIL`. Puis `npm run legal:build` avec cet
   environnement et héberger `legal/privacy.html` (URL demandée par les deux stores).
4. **Contrôle local** : `npm run release:verify`, puis `npm run release:check -- --strict --platform=ios`
   (et `--platform=android` une fois Firebase fourni). Ces deux commandes échouent aujourd'hui, à raison,
   sur le support et l'éditeur légal absents.
5. **EAS CLI** : mettre à jour (`npm install -g eas-cli`) — le SDK 57 demande un CLI récent — puis
   `eas build:version:set` si les stores ont déjà des numéros de build.
6. **iOS** : `eas build --platform ios --profile production`, TestFlight, recette complète sur iPhone
   (inscription avec numéro, commande, acceptation côté restaurant, suivi, Live Activity, annulation,
   suppression de compte), puis `eas submit --platform ios --id <build>`.
7. **Android** : suivre [ANDROID.md](ANDROID.md) — Firebase (`GOOGLE_SERVICES_JSON` + clé FCM V1), build de
   production, premier envoi manuel sur la piste de test interne, recette, puis production.
8. **Fiches stores** : captures, description, déclarations de données (e-mail, nom, téléphone, adresse de
   livraison, aucun suivi publicitaire), URL de confidentialité, compte de démonstration pour la revue avec
   un restaurant qui répond.
9. **Après ouverture** : rapport de crash (Sentry) à ajouter avec un rebuild, surveillance des commandes
   PENDING et des reçus de notification (voir « Après ouverture » plus haut).

### Résultat de la vérification native SDK 57

Le 27 septembre 2026 : `expo prebuild --platform ios --clean` génère `UIApplicationSceneManifest` avec
`EXExpoAppSceneDelegate`, `pod install` puis `xcodebuild` (Xcode 27, SDK iOS 27) réussissent, l'app s'installe et
s'ouvre sur le simulateur iOS 27 avec la session et le catalogue, sans rapport de crash. Ce qui bloquait le
SDK 56 sur Xcode 27 est résolu par le SDK lui-même. Les builds EAS restent à faire avec un CLI à jour.

## Mise à jour du 2 octobre 2026 — dashboard restaurant en ligne

- **Espace restaurant** : https://naakul-dashboard.vercel.app (Vercel, projet `naakul-dashboard`, dépôt
  `chad-delivery-dashboard`, déploiement par `npx vercel@latest deploy --prod`). Sans lui, aucune commande ne peut
  être acceptée : c'est l'outil que chaque restaurant partenaire ouvre pendant ses heures de service.
- **Accès d'un restaurant** : compte e-mail + mot de passe créé dans Supabase Auth, rattaché au restaurant par
  `supabase_test_users.sql` dans le SQL Editor (voir le README du dashboard).
- iOS : build 3 en revue App Store, identifiants de démonstration renseignés pour TestFlight et la soumission.
  Android : build 1.0.0 (3) déposé sur Google Play, en revue.

## Mise à jour du 17 novembre 2026 — rejet App Store 2.1(a) du 21 octobre

- **Le rejet** : « Order completion », un message d'erreur après une commande, sur iPad Air 11" (M3), iPadOS 27.0.1,
  build 1.0 (3). En base, la commande de l'examinateur a bien été créée (21 octobre, 10:27 UTC), est restée en
  attente faute de restaurant pour l'accepter, puis a expiré (NO_RESPONSE). Le parcours complet rejoué sur un
  simulateur iPad Air 11" en Release (connexion, commande, suivi, annulation) ne montre aucune erreur : la cause
  la plus probable est la commande bloquée « en attente », derrière laquelle repasser commande ou supprimer le
  compte affichent « Commande en cours ».
- **Correctifs** : `202611170001_review_autopilot.sql` mène seules les commandes des comptes de revue jusqu'à la
  livraison (plus besoin de laisser tourner `scripts/auto-restaurant.cjs`) ; l'app retrouve une commande
  enregistrée dont la réponse s'est perdue (clé d'idempotence) au lieu d'afficher une erreur ; notes d'examen
  réécrites dans `store/LISTING.md`.
- **Avant la prochaine soumission** :
  1. Appliquer `supabase/migrations/202611170001_review_autopilot.sql` (SQL Editor), puis `supabase/verify_remote.sql` :
     les lignes « comptes de revue » et le job `naakul-review-autopilot` doivent être au vert.
  2. Passer une commande avec `testadmin@test.td` : elle doit être acceptée en une minute environ, puis livrée.
  3. Nouvelle build iOS (`eas build --platform ios --profile production`), coller les nouvelles notes d'examen,
     soumettre ; répondre au message d'Apple dans App Store Connect.
  4. Si l'examinateur supprime le compte de revue, le recréer avec la même adresse avant la soumission suivante :
     l'autopilote le reconnaît par e-mail.
- **En local** : `ios/` a été régénéré pour le SDK 57 (l'ancien dossier, resté au SDK 56, est dans `ios.bak-20261116`).
  Le chemin du projet contient des espaces (« dossier sans titre ») : un script d'`expo-constants` ne les gère pas
  et la build Xcode locale échoue. EAS n'est pas concerné ; pour builder en local, travailler depuis un chemin sans espace.

## Mise à jour du 25 décembre 2026 — relecture du parcours de commande

- **Défaut reproduit** : après « Envoyer au restaurant », l'app attendait la relecture de la liste des commandes. Si
  cette lecture échouait, le bouton tournait puis le suivi affichait « Suivi indisponible / Impossible d'actualiser les
  commandes » alors que la commande était enregistrée. Cela correspond au message décrit par Apple ; c'est une cause
  plausible, non prouvée (le texte exact vu par l'examinateur n'est pas connu).
- **Corrigé** : la commande confirmée s'affiche aussitôt depuis la réponse du serveur ; le suivi relit une fois avant de
  dire « introuvable » et n'alerte qu'après 90 s sans données fraîches ; un billet choisi avant de modifier le panier ne
  fait plus refuser la commande ; une session expirée renvoie à la connexion ; le bandeau de commande ne recouvre plus
  les écrans sans barre d'onglets ; titre du suivi raccourci (il était tronqué).
- **CI** : elle échouait à chaque push (variables légales absentes), ce qui sautait les scénarios SQL et l'export.
- La procédure « Avant la prochaine soumission » ci-dessus reste à suivre, migration en premier.

## 25 décembre 2026 — refonte visuelle et tenue en charge

**Interface** : gouttière de 16 pt, fond blanc, barre d'onglets pleine avec libellés, recherche sur l'accueil, squelettes de
chargement, carte des plats à grande photo, heure d'arrivée écrite dans le suivi sur tous les appareils (elle dépendait de
la Dynamic Island), frais détaillés dans le suivi. Boutons renommés : « Continuer », puis « Commander ».

**Évaluation selon *Designing Data-Intensive Applications*** (PostgreSQL local, 4 cœurs, 500 000 commandes, 1 million
d'événements, 32 clients ; ces chiffres comparent deux versions, ils ne prédisent pas ceux du plan Supabase) :

| Cycle complet d'une commande (6 écritures) | Avant | Après |
|---|---|---|
| Notifications à jour | 147/s, 217 ms | 493/s, 65 ms |
| Service de notifications arrêté, 15 000 en attente | 105/s, 306 ms | 503/s, 64 ms |

- **Fiabilité** : idempotence, file transactionnelle avec reprises bornées, transitions gardées en base ; le menu reste
  lisible hors ligne pendant 24 h ; une panne des notifications n'atteint plus les commandes.
- **Charge** : un client sans commande en cours interroge la base toutes les 5 min au lieu d'une.
- **Exploitation** : `SELECT * FROM public.system_health();` (inclus dans `verify_remote.sql`) ; à relever chaque jour.
- **Reste à traiter** : alerte automatique sur `system_health()` ; collecte des plantages (Sentry ou équivalent) ;
  sauvegardes et restauration à vérifier sur Supabase ; tarif et délais dupliqués entre l'app et le SQL (changer un prix
  bloque les anciennes versions) ; quota Realtime du plan ; aucune limite de cadence sur créer/annuler ; photos servies
  par Unsplash ; l'historique d'un restaurant est relu en entier pour en afficher 30 lignes (11 ms à 2 500 commandes).
- **À faire** : appliquer `202612250001_scale_and_health.sql` après `202611170001_review_autopilot.sql`.

## 26 décembre 2026 — dessins des cuisines et seconde passe visuelle

- **Icônes** : les emojis Fluent sont remplacés par cinq dessins propres à Naakul (`src/assets/cuisineArt.ts`), dont une
  boule à la sauce gombo pour « Local ».
- **Corrigé** : un restaurant fermé pouvait rester affiché ouvert sur l'accueil jusqu'à 30 min (la liste est maintenant
  relue à chaque ouverture) ; le client et la cuisine lisent le même numéro de commande ; les articles sont comptés à
  l'unité ; la consigne d'un plat a sa propre ligne en cuisine ; plus de « + » sur un restaurant fermé.
- **Bouton du panier** : « Continuer » (seul le dernier s'appelle « Commander »).

## 26 décembre 2026 — base sous la limite du plan gratuit, notifications réparées

- **Constat** : 1,6 Go pour 500 Mo autorisés. `net._http_response` en occupait 1,57 Go pour 3 900 lignes vivantes :
  pg_net efface ses réponses au bout de 6 h, mais l'autovacuum n'est jamais passé sur cette table (son processus ne
  déclare pas ses écritures aux statistiques), donc l'espace n'était jamais réutilisé. Toutes les commandes, tous
  les comptes et tous les menus réunis pèsent moins de 1 Mo.
- **Cause de l'accumulation** : `notify-order` répondait 401 à chaque appel de la base. Elle comparait l'en-tête à
  `SUPABASE_SERVICE_ROLE_KEY`, qui ne vaut plus le JWT `service_role` stocké dans `app_settings` depuis le passage du
  projet aux nouvelles clés d'API. Aucune notification push n'était envoyée, et le job de reprise renvoyait les mêmes
  16 événements chaque minute.
- **Corrigé** : `notify-order` accepte un JWT `service_role` de ce projet (la passerelle en vérifie la signature :
  ne jamais la déployer avec `--no-verify-jwt`), `supabase/functions/notify-order/auth.ts` ;
  `202612260001_free_plan_size.sql` vide la table, la revide chaque nuit (un `VACUUM` serait ignoré : la table appartient à
  `supabase_admin`) et classe obsolètes les
  événements jamais envoyés depuis plus d'un jour (sinon des clients recevraient « Commande annulée » des mois après).
- **Ordre en production** : `202611170001_review_autopilot.sql`, `202612250001_scale_and_health.sql`,
  `202612260001_free_plan_size.sql`, puis `supabase functions deploy notify-order`, puis `supabase/verify_remote.sql`
  (taille de la base sous 400 Mo, réponses pg_net sous 50 Mo).
- **Build iOS** : le profil de provisionnement App Store a expiré. Une build non interactive exige une clé API App
  Store Connect ; sinon lancer `eas build --platform ios --profile production --auto-submit` dans un terminal et se
  connecter au compte Apple. La tentative du 25 décembre a consommé le numéro de build 4.

## 27 décembre 2026 — livraison : chaque restaurant a ses tarifs

- **Décision** : le restaurant livre et garde les frais de livraison ; Naakul garde 500 F de service.
  Chaque restaurant fixe avec nous un prix par quartier du client (administration → Restaurants → Tarifs de livraison).
  Tant qu'un prix n'est pas fixé, le tarif commun s'applique :
  500 F sous 3 km, 1 000 F de 3 à 7 km, 1 500 F au-delà. Tous les quartiers sont livrés.
- **Aucun refus de quartier** : le motif « Adresse non desservie » n'est plus proposé aux restaurants.
- **Distance** : à vol d'oiseau, de quartier à quartier. Pas de GPS : aucune donnée nouvelle, aucune autorisation, et les
  déclarations Google Play et Apple restent justes. Le GPS viendra avec la seconde version, si besoin.
- **Un seul endroit** : l'app lit ses prix dans la base (`delivery_fees`), qui recalcule le total de chaque commande.
  Changer un tarif ne bloque donc plus les versions installées.
- **Ordre** : `202612260003_delivery_by_distance.sql` **avant** la publication de l'app et de l'espace restaurant.
- **Seconde version** : arabe (droite à gauche) et mobile money (Moov, Airtel).
