# Tokenmaxxing

Plugin Paseo qui relance tout seul les sessions d'agents coupées par un quota (« out of credit », limite de 5 h ou hebdomadaire) dès que le crédit revient : chacune reçoit « continue » et reprend là où elle s'était arrêtée.
Pour Alan, sur son PC et son VPS : un daemon Paseo par machine, chacun relance ses propres agents.

Method: Azimut, see `/azimut`. Lire `roadmap.toml` et la fiche de la feature (`roadmap/<id>.md`) avant d'y toucher.

Settings of the Azimut method for this project: azimut.toml, if it exists. Read it before working with the method.

## Contraintes

- Plugin Paseo côté serveur seulement : `paseo-plugin.json`, `index.server.ts`, le code dans `server/`. SDK `@getpaseo/plugin` 0.22.4, épinglé à la version exacte du daemon visé ; on le monte avec Paseo, jamais avant.
- Node 24, TypeScript lu sans build (`node --test` sur les `.ts`). Dépendances : le SDK Paseo et zod, rien d'autre sans raison écrite dans une fiche.
- Commentaires du code en anglais, fiches et docs en français, noms en anglais et en snake_case pour les fichiers (sauf `index.server.ts`, imposé par Paseo).
- Ne jamais lancer, arrêter, archiver ni modifier un agent Paseo réel pendant les tests : tout passe par des faux `PaseoApi`. Un essai sur le vrai daemon se fait avec l'accord d'Alan.

## Lancer et tester

- `npm install` puis `npm test` : vérification des types et toute la suite.
- Installer dans Paseo depuis ce dossier : `paseo plugin install <chemin du dossier>` (voir `paseo plugin --help`), puis l'activer.

## Ce qui est sensible

- Le plugin tourne dans le daemon, sans sandbox, avec les droits de l'utilisateur, et envoie des prompts à des agents qui peuvent être en mode sans permissions : il ne doit envoyer qu'un texte fixe, jamais un texte lu dans une session, et ne jamais changer le mode ni les permissions d'un agent.
- Il dépense du crédit sans qu'on soit là : il ne relance que les sessions coupées par un quota reconnu.
- Aucun jeton, identifiant de compte ni e-mail dans le code, les logs, les métadonnées d'agent ou les fiches.
