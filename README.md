# @hcs-witness/mcp

**État : en développement, non publié.** Ce dépôt ne fournit pas encore un
serveur exécutable en production et ne contient volontairement aucune
instruction d'installation.

Serveur MCP de HCS Witness, destiné à permettre à un agent IA de demander une
approbation humaine puis d'en suivre l'état. La surface finale prévue est
strictement limitée à deux outils :

- `request_human_approval` ;
- `wait_for_approval_decision`.

Le serveur ne doit jamais approuver ni refuser à la place d'un humain. Il
n'exposera aucun outil de lecture ou de vérification de preuve : l'exécutant
récupère et vérifie la preuve lui-même avant d'agir. Aucun lien d'approbation
ne doit apparaître dans une sortie MCP ; les demandes créées utiliseront la
remise par e-mail de Witness.

Ce squelette du lot A3.1 contient seulement la chaîne de construction, les
contrats de surface, une fausse API locale de test et les contrôles de
publication préparatoires. Les deux outils ne sont pas encore enregistrés.

Licence : Apache-2.0.
