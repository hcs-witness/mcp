# Publication

Ce document décrit la publication de `@hcs-witness/mcp` sur npm : la première
version, créée par une publication en file (staged publishing), puis la bascule
vers le trusted publishing OIDC pour toutes les versions suivantes.

Deux workflows existent :

- `.github/workflows/first-publish.yml` : déclenché à la main
  (`workflow_dispatch`) sur un tag `vX.Y.Z`, il met la version en file avec
  `npm stage publish`, un jeton granulaire limité au stage et la provenance.
  Il ne sert qu'une fois : il échoue si le paquet existe déjà sur le registre.
- `.github/workflows/release.yml` : déclenché par le push d'un tag, il publie
  directement par trusted publishing avec provenance. Son job `publish` ne
  tourne que si la variable de dépôt `NPM_TRUSTED_PUBLISHING` vaut `true` ;
  tant qu'elle n'est pas définie, le job est ignoré et le run n'est pas en
  échec.

Les deux workflows exécutent les mêmes contrôles, dans le même ordre : `npm ci`,
`format:check`, `lint`, `typecheck`, `knip`, `build`, `test:cov`, audit,
`npm pack --dry-run`, tag égal à la version de `package.json`, commit du tag
contenu dans `main`.

## Prérequis

- Compte npm avec la 2FA activée et le droit de créer des paquets dans le
  scope `@hcs-witness`.
- Environnement GitHub `npm-release` (réviseurs requis recommandés).
- npm CLI 11.15.0 ou plus récent pour le staged publishing (installé à
  l'identique par `first-publish.yml`), 11.5.1 ou plus récent pour le trusted
  publishing (installé par `release.yml`).

## 1. Première publication (création du paquet)

1. Sur npmjs.com, Access Tokens, Generate New Token : jeton granulaire
   - Packages and scopes : **Read and write (stage only)**, limité au scope
     `@hcs-witness` (Only select packages and scopes) ;
   - Bypass two-factor authentication : décoché ;
   - Organizations : No access ;
   - expiration courte (quelques jours).
2. Dans GitHub, environnement `npm-release`, ajouter le secret
   d'environnement `NPM_STAGE_TOKEN` avec ce jeton. Ne pas créer la variable
   `NPM_TRUSTED_PUBLISHING`.
3. Vérifier que `package.json` porte la version visée (`1.0.0`) et que le
   commit est sur `main`, puis créer et pousser le tag `v1.0.0`. Le run de
   `release.yml` déclenché par ce push est ignoré (job `publish` sauté).
4. Actions, workflow `first-publish`, Run workflow, en choisissant le tag
   `v1.0.0` comme ref. Le workflow refuse tout autre ref.
5. Le workflow met la version en file. npm crée alors le paquet avec une
   version de remplacement publique `0.0.0-stage` ; la version `1.0.0` et son
   contenu restent invisibles jusqu'à l'approbation.

## 2. Promotion

Un mainteneur, avec la 2FA :

```sh
npm stage list @hcs-witness/mcp
npm stage view <stage-id>
npm stage download <stage-id>   # inspection du tarball
npm stage approve <stage-id> --otp <code>
```

Ou depuis npmjs.com, onglet **Staged Packages**, bouton **Approve**. Une
version refusée se retire avec `npm stage reject <stage-id>`. Vérifier ensuite
la page du paquet, le dist-tag `latest` et la provenance.

## 3. Bascule vers le trusted publishing

1. Sur npmjs.com, paquet `@hcs-witness/mcp`, Settings, Trusted publishing,
   GitHub Actions :
   - Organization or user : `hcs-witness` ; Repository : `mcp` ;
   - Workflow filename : `release.yml` ;
   - Environment name : `npm-release` ;
   - Allowed actions : cocher la publication directe (`npm publish`) ; le
     stage reste toujours autorisé.
2. Dans GitHub, définir la variable de dépôt `NPM_TRUSTED_PUBLISHING` à
   `true`.
3. Pousser le tag de la version suivante dans les 2 jours : une configuration
   de publieur de confiance qui n'a pas réussi de publication en 2 jours
   expire et doit être recréée.
4. Supprimer le secret `NPM_STAGE_TOKEN` de l'environnement `npm-release`,
   puis révoquer le jeton sur npmjs.com (Access Tokens).
5. Recommandé : paquet, Settings, Publishing access, **Require two-factor
   authentication and disallow tokens**. Le trusted publishing n'est pas
   affecté par ce réglage.

`first-publish.yml` peut rester dans le dépôt : sans secret il échoue, et le
contrôle d'existence du paquet le bloque de toute façon.

## Publications suivantes

Mettre à jour `version` dans `package.json` et `CHANGELOG.md` sur `main`, puis
pousser le tag `vX.Y.Z` (ou `vX.Y.Z-suffixe`, publié sous le dist-tag `next`).
`release.yml` fait le reste.

## Références

- https://docs.npmjs.com/staged-publishing
- https://docs.npmjs.com/cli/v11/commands/npm-stage
- https://docs.npmjs.com/about-access-tokens
- https://docs.npmjs.com/trusted-publishers
- https://docs.npmjs.com/generating-provenance-statements
