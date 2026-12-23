## Parcours

1. Une session Claude Code dans Paseo s'arrête sur « You've hit your 5-hour limit · resets 12:50pm (UTC) · out of usage credits ».
2. Le plugin la note comme en attente, avec l'heure du reset, dans les métadonnées de l'agent.
3. À l'heure du reset, toutes les sessions en attente reçoivent « continue » d'un coup, sans que je sois là.
4. Elles reprennent là où elles s'étaient arrêtées. Si le quota est encore épuisé, elles retombent et attendent le reset suivant.

## Terminée quand

- Une session Claude Code coupée par la limite de 5 h ou la limite hebdomadaire reçoit « continue » au plus 2 minutes après l'heure du reset, sans action de ma part.
- Toutes les sessions en attente repartent ensemble.
- Le daemon redémarré entre-temps, les sessions en attente repartent quand même.
- Une session que j'ai relancée moi-même, archivée ou fermée avant le reset n'est pas relancée.
- Une session en échec pour une autre raison (réseau, 529 « overloaded », erreur d'outil) n'est pas touchée.
- Le mode et les permissions de la session relancée sont ceux qu'elle avait.
- Paseo est en 0.22.4 sur le PC, le plugin y est installé et activé.

## Décisions

- **Claude Code d'abord, tous les providers à terme** : Claude donne l'heure exacte du reset (`resetsAt`), Codex et Antigravity viennent en features à part (`codex_resume`, `antigravity_resume`), validé avec la feuille de route.
- **Toutes les sessions coupées sont relancées** : c'est le but. Le « ne pas relancer » choisi au cadrage vient avec `opt_out`, juste après.
- **Toujours le texte fixe « continue »**, aucun réglage : choix d'Alan. Renvoyer le dernier prompt risquerait de refaire une action à moitié faite.
- **Toutes d'un coup au reset**, pas échelonnées : choix d'Alan, le plus rapide, en sachant que plusieurs sessions en parallèle consomment vite la nouvelle fenêtre.
- **Relancer tel quel** : la session garde son mode et ses permissions, le plugin ne donne aucun droit en plus ; une permission demandée après la relance reste à Alan.
- **L'attente est rangée dans les métadonnées de l'agent** (`setMetadata`) : elle survit à un redémarrage du daemon sans fichier d'état à nous.
- **SDK `@getpaseo/plugin` 0.22.4**, choix d'Alan : il faut d'abord mettre Paseo à jour sur le PC (et le VPS avec `vps_install`). L'audit npm signale des failles modérées dans `i18next` (développement seulement) et `semver` 7.8.5, amené par `@getpaseo/client` et donc installé avec le plugin : une lecture de plage de versions qui peut être ralentie par un texte piégé. Accepté : le client ne parle qu'au daemon local, et Paseo fixe cette version.
- **Repérage par le hook `agent.turn.after`** : un tour en échec (`outcome.kind = "failed"`) dont le message est celui de la limite de Claude. Vu dans les transcripts : `error: "rate_limit"`, `apiError: "usage_limit_reached"`, texte « You've hit your … limit · resets … ».
- **Heure du reset : la source d'usage de Paseo, le texte du message en secours** (recommandation acceptée au lancement). Dans `paseo.providers.listUsage()`, l'entrée `providerId: "claude"`, ses fenêtres `five_hour` et `weekly` seulement, à 100 % et dont `resetsAt` est à venir : la plus tardive. Les fenêtres propres à un modèle sont ignorées, elles feraient attendre une session qui ne l'utilise pas. Sans fenêtre épuisée, usage coupé, en erreur ou muet après 20 s, ou plusieurs comptes Claude (on ne sait pas lequel sert la session) : le texte.
- **Marge de 60 s après le reset** (acceptée au lancement), avec un contrôle de l'horloge toutes les 30 s : au pire 90 s de retard. Un contrôle régulier plutôt qu'un minuteur long, qui n'avance pas pendant la veille du PC.
- **Aucune heure trouvée : réessayer toutes les 30 min, au plus 12 fois** (accepté au lancement). Le même compteur sert à un envoi refusé par Paseo et à un reset annoncé à moins de 30 min : rien ne peut boucler vite. Il repart de zéro quand un tour se termine autrement que par le quota, ou quand le reset est à plus de 30 min.
- **Alan a relancé lui-même : `agent.turn.before` efface l'attente** (accepté au lancement). En plus, juste avant l'envoi, on relit l'agent : `lastUserMessageAt` plus récent que l'attente et l'attente tombe, ce qui couvre une relance faite pendant que le plugin ne tournait pas.
- **Essai réel sur le PC, avec l'accord d'Alan** (accepté au lancement). Avant cela, essai sur un daemon Paseo isolé (son propre `PASEO_HOME`, un autre port), jamais sur le vrai.
- **Essayé pour de vrai** le 2026-12-23 : daemon Paseo 0.22.4 isolé, vrai Claude Code, fausse API au quota épuisé. Reprise 11 à 87 s après le reset (six resets), avec et sans redémarrage du daemon, avec et sans projet, modes conservés, session archivée laissée tranquille. Le dernier correctif (démarrage refusé) n'est prouvé que par les tests.
- **Quota reconnu = trois conditions** : `agent.provider` vaut `claude`, `error.code` vaut `rate_limit` (posé par le daemon) et le texte est celui d'une limite d'usage (« hit your … limit »). Le code seul couvre aussi un simple 429 passager, le texte seul ressemble à celui de Codex.
- **L'objet `paseo`** : `PluginServerContext` n'en donne pas au chargement, seuls les hooks en reçoivent un ; c'est le même pendant toute la vie du plugin, on garde donc le premier. Aucun hook ne part de lui-même au démarrage du daemon : pour relancer après un redémarrage, le plugin ouvre une connexion au daemon local avec `createPaseoClient` (`@getpaseo/client`, API publique, passé en `dependencies`), à l'adresse `listen` de `$PASEO_HOME/paseo.pid` (`~/.paseo` par défaut), relue à chaque essai, un essai par contrôle de l'horloge, 10 au plus. **Corrigé à la livraison** : cette connexion sert en premier, tout le temps, et celle des hooks seulement si le daemon la refuse. La connexion des hooks ne voit pas les agents d'un espace sans projet (Paseo les cache à qui n'annonce pas `projectless_workspaces`), qui n'étaient donc jamais relancés.
- **Avant d'envoyer, l'agent doit être au repos** : `send` interrompt un tour en cours et efface les permissions en attente. Donc rien n'est envoyé à un agent introuvable, archivé, en cours (`running`, `initializing`) ou qui attend une permission ; son attente tombe.
- **Fermeture** : le daemon ferme tous ses agents quand il s'arrête et les montre `closed` au retour. Une attente ne tombe donc sur `agent.close.after` que si, au moins 30 s plus tard, le plugin tourne toujours et l'agent est toujours `closed`. `agent.archive.after` l'efface tout de suite. **Corrigé à la construction** : Paseo ferme lui-même tout agent inactif depuis 60 min (`idleRuntimeCleanup`, actif par défaut), sans que le hook dise pourquoi ; appliquée telle quelle, la règle faisait perdre toute attente de plus d'une heure. Elle ne vaut donc que pour une fermeture dans les 55 min qui suivent la coupure, qui ne peut pas venir de ce ménage. Au-delà, l'attente reste : un agent fermé (sans être archivé ni supprimé) plus de 55 min après la coupure est relancé au reset.
- **Les agents d'arrière-plan (`background`) ne sont pas relancés** : ce sont des aides cachées des listes, personne ne verrait la dépense. Les sous-agents visibles le sont.
- **Métadonnée `tokenmaxxing.wait`** : `{ resume_at, since, attempts }`, dates ISO, relue avec un schéma zod ; une valeur illisible est ignorée et effacée. Ni message d'erreur, ni compte. En mémoire, une table des attentes fait foi ; les écritures d'un même agent se suivent dans l'ordre.
- **Sécurité, ce qui est protégé** : le plugin n'envoie que le texte fixe « continue », jamais un texte lu dans une session ; le message d'erreur ne sert qu'à reconnaître la limite et lire une heure. Il ne relance que les agents de ce daemon, dont le dernier tour a échoué sur un quota reconnu. Il ne change ni mode, ni permissions, ni options.
- **Sécurité, la connexion locale** : elle ne vise que l'adresse de ce daemon, écrite par lui dans le dossier de l'utilisateur, et n'utilise aucun mot de passe. Un daemon protégé par mot de passe la refuse : les relances d'après redémarrage attendent alors 5 min et le premier hook, les sessions d'un espace sans projet ne sont pas relancées, et le journal le dit.
- **Sécurité, ce qui ne l'est pas** : le plugin tourne sans sandbox dans le daemon, avec les droits d'Alan, et relance aussi les sessions en mode sans permissions, qui reprennent leur travail sans personne pour regarder. Qui peut écrire le message d'erreur d'un agent (un provider compromis) peut au plus déclencher un « continue » à une heure choisie.
- **Attente relue après un redémarrage** : le provider et l'arrière-plan sont revérifiés avant l'envoi, une métadonnée seule ne suffit pas à relancer un agent Codex ou caché.
- **Agent illisible au moment de relancer** (connexion perdue) : rien n'est envoyé, nouvel essai au contrôle suivant, 30 s plus tard, sans entamer le compteur ; seul un envoi refusé attend 30 min.
- **Connexion locale sans reconnexion automatique** : avec elle, `connect()` du SDK n'échoue jamais et les 10 essais ne se compteraient pas. Le contrôle de l'horloge rouvre une connexion perdue.  Un daemon qui écoute sur un socket Unix n'est pas joignable ainsi : on attend le premier hook.
- **« continue » est envoyé avec `activeTurnBehavior: "steer"`** : si Alan écrit pendant que Paseo rouvre l'agent, son tour n'est pas coupé, « continue » le rejoint ; pendant ces quelques secondes, une permission que ce tour demanderait est refusée d'office par Paseo. Écarté : `queue`, où Paseo répond « accepté » avant de lancer le tour ; un démarrage refusé resterait alors en file et partirait des jours plus tard.
- **Un tour en échec sans avoir commencé n'efface pas l'attente** : Paseo l'annonce quand il refuse l'envoi, réessayé 30 min plus tard. Si c'est Claude Code lui-même qui ne se lance pas (binaire absent), Paseo dit le tour commencé puis raté : c'est un échec pour une autre raison, pas de relance.
- **Agent introuvable par la connexion des hooks** : pas une preuve, elle cache les espaces sans projet. Tant que la nôtre n'est pas abandonnée (10 essais), on relit au contrôle suivant.
- **L'heure du texte est rangée tout de suite**, puis corrigée par l'usage : un daemon arrêté pendant la lecture de l'usage ne perd pas la session.
- **Limites passagères et plafonds de dépense** (« rate », « requests », « spend ») : pas relancés, aucun reset proche ne les lève. Celles d'un modèle (« your Opus limit ») le sont. Seuls les 500 premiers caractères du message sont lus.
- **Date du message à plus de 32 jours** : c'est une date déjà passée (le message ne donne pas l'année), donc aucune heure trouvée.
- **Le journal ne recopie jamais une erreur de Paseo ou de Claude** : l'agent, l'heure et une phrase fixe. Seule exception, la raison d'un échec de la connexion locale.
- **Dépôt GitHub public, comme azimut** : choix d'Alan, `alferann/tokenmaxxing`. Historique relu avant : ni secret, ni adresse privée, ni nom de machine.
- **Paseo installe les dépendances par la commande `build` du manifeste** (`npm ci --omit=dev --ignore-scripts`) : il clone le dépôt et rien d'autre, sans elle le plugin ne se charge pas. Vérifié sur un daemon isolé, installation depuis Git puis redémarrage.
- **Une session fermée à la main plus de 55 min après la coupure est relancée** : accepté par Alan, Paseo ne distingue pas cette fermeture de son propre ménage. Archiver la session l'exclut.

## Cas limites

- L'heure du message est en 12 h avec un fuseau (« 12:50pm (UTC) », « 3pm (Europe/Paris) »), parfois avec une date pour l'hebdomadaire (« Oct 14, 3pm ») : passée la minuit, c'est le lendemain. Le texte arrondit à la minute inférieure : coupée dans la minute même du reset, la session attend la fin de cette minute. Une heure passée depuis moins de 2 h n'est pas demain : c'est un reset déjà venu, donc aucune heure trouvée. Un fuseau inconnu : aucune heure trouvée.
- Alan relance, archive ou ferme pendant que le plugin cherche l'heure du reset : rien n'est envoyé.
- Deux limites à la fois (5 h épuisée et hebdo épuisée) : c'est le reset le plus tardif qui compte.
- Le reset est passé quand le daemon redémarre : relancer tout de suite.
- La session est relancée mais le crédit n'est pas encore là (horloge, marge) : elle retombe en échec, une nouvelle attente est notée, sans boucle.
- Un agent supprimé entre-temps : son attente disparaît avec lui, rien n'est envoyé.

## Étapes

- [ ] Créer le dépôt public vide `alferann/tokenmaxxing` sur GitHub (Alan, le VPS n'a que la clé SSH, qui ne crée pas de dépôt), puis y pousser `main`, `dev` et `feature/claude_resume`.
- [ ] Installer et activer le plugin sur le PC (Alan, le VPS ne joint pas le PC) : `paseo --version` donne 0.22.4, puis `paseo plugin install github:alferann/tokenmaxxing --ref feature/claude_resume`, et `paseo plugin ls` dit `running`. S'il dit `disabled`, l'interrupteur général des plugins de Paseo est éteint. La fusion dans `dev` vient après.

## Hors périmètre

- Codex et Antigravity : `codex_resume`, `antigravity_resume`.
- Marquer un agent « ne pas relancer » : `opt_out`.
- La notification des relances : `resume_notification`.
- Le VPS : `vps_install`.
- Un écran dans Paseo (liste des sessions en attente, « relancer maintenant ») : proposé au cadrage, non retenu pour la V1.
- Un plafond de relances par jour : proposé au cadrage, non retenu.
- La reprise dès qu'on achète de l'extra usage avant le reset : proposée au cadrage, non retenue.

## Repères dans le code

- `server/quota.ts` : reconnaître la limite (`quota_message`) et trouver le reset, par l'usage (`reset_from_usage`) ou le texte (`reset_from_text`). Fonctions pures.
- `server/waits.ts` : la table des attentes, les métadonnées, le contrôle de l'horloge, l'envoi de « continue » ; toutes les durées sont en tête du fichier, les raisons de ne pas relancer dans `find_obstacle`.
- `server/local_daemon.ts` : la connexion au daemon local après un redémarrage.
- `server/contribute.ts` : les quatre hooks et le nettoyage.
- `server/fake_paseo.ts` : le faux daemon des tests ; `server/*.test.ts` à côté de chaque fichier, l'horloge simulée par `node:test`.

## Relectures

- relay 2, codex/gpt-6.3-astra high: 4 changes, 2 kept (une fermeture juste après un redémarrage, les limites passagères et les plafonds de dépense écartés ; annulés : la borne de 55 min portée à 60, qui pouvait perdre une attente, et les erreurs de connexion masquées)
- relay 3, agy/gemini-4-neon high left out (aucune réponse : Antigravity refuse les commandes quand personne ne peut les accepter)
- security, claude-opus-5-6: 3 reported, 3 true
- security, claude-opus-5-6, deuxième lecture: 2 reported, 2 true
- security, claude-opus-5-6, troisième lecture: 2 reported, 2 true
- security, claude-opus-5-6, quatrième lecture: 0 reported, 0 true
