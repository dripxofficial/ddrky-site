# DDRKY — site local et GitHub Pages

La version locale du site est composée de `index.html`, `style.css`,
`sript.js` et des images à la racine du dossier. Elle ne nécessite aucune
installation. Le site peut aussi être publié comme site statique avec GitHub
Pages.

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

L’espace admin et les comptes de démonstration ne sont pas sécurisés côté
serveur. N’utilise pas cette version pour gérer de vraies commandes ou des
informations sensibles.

## Publier sur GitHub Pages

Le workflow `.github/workflows/pages.yml` publie le site à chaque push sur
`main` ou `master`. Pour l’activer :

1. Ajoute les fichiers du site à un dépôt GitHub.
2. Dans **Settings > Pages**, choisis **GitHub Actions** comme source de
   déploiement si nécessaire.
3. Consulte l’exécution du workflow dans l’onglet **Actions** pour obtenir
   l’adresse du site.

Le site publié reste entièrement statique : paniers, comptes et commandes
restent enregistrés dans le navigateur du visiteur et ne sont pas transmis à
DDRKY. Les fichiers publiés sont accessibles publiquement.

## Fichiers

- `index.html` : pages et formulaires du site.
- `style.css` : mise en page et styles.
- `sript.js` : catalogue de démonstration, navigation et fonctions locales.
- Les fichiers `.jpeg` à la racine : images utilisées par le site.
