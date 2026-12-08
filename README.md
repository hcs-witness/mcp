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

L'état actuel contient la chaîne de construction, les contrats de surface, la
validation stricte de la configuration, un client HTTP Witness borné et testé
contre une fausse API locale, ainsi que les contrôles de publication
préparatoires. Les deux outils ne sont pas encore enregistrés.

Licence : Apache-2.0.
