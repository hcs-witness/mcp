# Changelog

Toutes les modifications notables de ce projet sont consignées ici.
Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/)
et le projet respecte [Semantic Versioning](https://semver.org/lang/fr/).

## [1.0.0] - non publiée

### Ajouté

- Serveur MCP sur stdio exposant exactement deux outils :
  `request_human_approval` (demande d'approbation humaine avec livraison
  par e-mail, sujets limités à la liste autorisée) et
  `wait_for_approval_decision` (lecture ou attente bornée de la décision,
  0 à 120 secondes).
- Le serveur n'approuve ni ne refuse jamais, ne transmet jamais le lien
  d'approbation, ne lit ni ne vérifie aucune preuve et n'exécute rien.
- Validation stricte de la configuration au démarrage ; la clé API
  n'apparaît jamais dans stdout, stderr ni les résultats.
- Client HTTP borné : 10 s par requête, 64 Kio par réponse, aucune
  redirection suivie, aucune nouvelle tentative ; 429 et 503 rendus avec
  leur délai.
- Arrêt propre sur SIGINT, SIGTERM et fermeture de stdin.
- Chaîne de confiance : TypeScript strict, couverture complète, lint
  zéro avertissement, audit, SBOM, publication par trusted publishing
  OIDC avec provenance.

## [Unreleased]

### Ajouté

- Squelette A3.1 en développement : chaîne TypeScript stricte, contrats de
  surface des deux outils prévus, fausse API locale de test, CI, audit et
  génération de SBOM. Aucune version n'est publiée.
- Lot A3.2 en développement : validation stricte de la configuration, erreurs
  projetées sans détail sensible, client HTTP Witness borné à 10 s et 64 Kio,
  sans nouvelle tentative ni redirection suivie, et tests de non-fuite de la
  clé. Aucun outil MCP n'est encore enregistré.
