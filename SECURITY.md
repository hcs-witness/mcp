# Politique de sécurité / Security Policy

## Versions supportées / Supported Versions

| Version | Supportée                                |
| ------- | ---------------------------------------- |
| 1.x     | oui, à partir de la première publication |
| < 1.0   | non                                      |

No 1.x release is published yet. Once the first release is out, the 1.x
line is supported and anything older is not.

## Signaler une vulnérabilité / Reporting a Vulnerability

**FR** — Merci de signaler toute vulnérabilité par courriel à
**contact@ia-solution.fr**. N'ouvrez pas de ticket public avant que le
problème soit corrigé.

- Accusé de réception sous **72 heures**.
- Première évaluation sous **7 jours** ; correctif ou plan d'action
  communiqué sous **30 jours** selon la sévérité.
- Divulgation coordonnée : nous publions un avis après la sortie du
  correctif et nous créditons le chercheur si souhaité.

**EN** — Please report any vulnerability by email to
**contact@ia-solution.fr**. Do not open a public issue before the problem is
fixed.

- Acknowledgement within **72 hours**.
- First assessment within **7 days**; a fix or action plan is communicated
  within **30 days** depending on severity.
- Coordinated disclosure: we publish an advisory once the fix is out and
  credit the reporter if desired.

### Périmètre / Scope

Sont notamment dans le périmètre : toute fuite de la clé API ou d'un lien
d'approbation, toute exposition d'un outil de décision humaine ou de preuve,
tout contournement de la liste de sujets autorisés, toute persistance locale
non documentée de données d'approbation, et toute faiblesse dans la chaîne de
publication (provenance, trusted publishing).
La toute première version d'un paquet est créée par un `npm stage publish`
unique, avec un jeton granulaire limité au stage, révoqué dès la création ;
toutes les versions suivantes passent par le trusted publishing OIDC, sans
jeton.
