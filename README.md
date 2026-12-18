# DDRKY — site, Supabase et Vercel

Le site utilise `index.html`, `style.css`, `sript.js`, les images à la racine,
les fonctions Node.js de `api/` et le schéma `supabase/schema.sql`. Vercel sert
le site et les fonctions; Supabase conserve le catalogue, les commandes, les
comptes, les codes Pattern et les retraits.

## Ouvrir le site

- Ouvre `index.html` dans un navigateur moderne, ou utilise l’extension
  Live Server de VS Code.
- Pour les fonctions de démonstration, ouvre le site depuis `file://` ou
  `localhost` (pas depuis une adresse réseau locale).
- Les panneaux **Accueil**, **Boutique**, **Vision**, panier et espaces
  secondaires se parcourent avec les liens du site. Sur ordinateur, les flèches
  gauche et droite fonctionnent lorsque la zone principale a le focus.

## Fonctionnement local

Le catalogue commence avec le T-shirt AMBITION de démonstration. Les produits,
le panier, les comptes et les commandes sont enregistrés dans le navigateur;
les captures de paiement sont conservées dans IndexedDB. Ces données ne sont
disponibles que sur cet appareil et dans ce navigateur.

Les commandes et paiements ne sont pas transmis ni traités en ligne. Les
estimations de livraison sont calculées localement à 100 FCFA/km à vol
d’oiseau; DDRKY doit confirmer les frais finaux. La géolocalisation nécessite
l’autorisation du navigateur.

L’espace admin local utilise le nom `DDRKY` et le code `FDTG`; ces identifiants
ne fonctionnent pas comme authentification en ligne. En production, l’ADMIN
utilise les secrets configurés dans Vercel. Les comptes de démonstration
locaux ne sont pas partagés avec Supabase.

## Préparer Supabase

1. Dans le nouveau projet Supabase, ouvre **SQL Editor**, colle le contenu de
   `supabase/schema.sql` et exécute-le.
2. Dans **Authentication → URL Configuration**, définis le **Site URL** sur
   `https://ddrky-site.vercel.app` et ajoute
   `https://ddrky-site.vercel.app/**` à la liste des redirections autorisées.
   Ajoute aussi les domaines Vercel d’aperçu si tu veux y tester les
   liens de confirmation et de réinitialisation.
3. Configure l’envoi d’e-mails Auth dans Supabase. L’inscription en ligne
   nécessite la confirmation de l’adresse e-mail.

Ne publie jamais la clé `service_role` dans le site, GitHub ou une conversation.
Elle est utilisée uniquement par les fonctions serveur Vercel.

## Déployer sur Vercel

Connecte le dépôt GitHub à Vercel, garde le dossier racine comme **Root
Directory** et choisis **Other** comme **Framework Preset**. Aucun build ni
installation de dépendances n’est nécessaire. Ajoute les variables suivantes
dans **Project Settings → Environment Variables** pour l’environnement
Production (et Preview si nécessaire) :

- `SUPABASE_URL` : URL du projet Supabase.
- `SUPABASE_ANON_KEY` : clé publique `anon`/publishable du projet.
- `SUPABASE_SERVICE_ROLE_KEY` : clé secrète service-role du projet.
- `SITE_URL` : `https://ddrky-site.vercel.app`.
- `ADMIN_USERNAME` : `DDRKY`.
- `ADMIN_PASSWORD` : mot de passe ADMIN fort, unique, de 16 à 256 caractères,
  conservé en lieu sûr.
- `ADMIN_SESSION_SECRET` : valeur aléatoire d’au moins 32 octets.

Enregistre les variables puis déclenche un nouveau déploiement. Le catalogue et
les fonctions en ligne ne seront opérationnels qu’après exécution du schéma et
configuration correcte de ces variables. Les paiements restent manuels par
Orange Money ou Moov Money; DDRKY confirme les frais et le paiement.

## Fichiers

- `index.html` : pages et formulaires du site.
- `style.css` : mise en page et styles.
- `sript.js` : catalogue de démonstration, navigation et fonctions locales.
- Les fichiers `.jpeg` à la racine : images utilisées par le site.
