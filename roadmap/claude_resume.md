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
- **SDK `@getpaseo/plugin` 0.22.4**, choix d'Alan : il faut d'abord mettre Paseo à jour sur le PC (et le VPS avec `vps_install`). L'audit npm signale des failles modérées dans `i18next` et `semver`, dépendances du SDK lui-même : en développement seulement, à l'exécution c'est le daemon qui fournit le sien.
- **Repérage par le hook `agent.turn.after`** : un tour en échec (`outcome.kind = "failed"`) dont le message est celui de la limite de Claude. Vu dans les transcripts : `error: "rate_limit"`, `apiError: "usage_limit_reached"`, texte « You've hit your … limit · resets … ».
- **Heure du reset : la source d'usage de Paseo, le texte du message en secours** (recommandation acceptée au lancement). Dans `paseo.providers.listUsage()`, l'entrée `providerId: "claude"`, ses fenêtres `five_hour` et `weekly` seulement, à 100 % et dont `resetsAt` est à venir : la plus tardive. Les fenêtres propres à un modèle sont ignorées, elles feraient attendre une session qui ne l'utilise pas. Sans fenêtre épuisée, usage coupé, en erreur ou muet après 20 s, ou plusieurs comptes Claude (on ne sait pas lequel sert la session) : le texte.
- **Marge de 60 s après le reset** (acceptée au lancement), avec un contrôle de l'horloge toutes les 30 s : au pire 90 s de retard. Un contrôle régulier plutôt qu'un minuteur long, qui n'avance pas pendant la veille du PC.
- **Aucune heure trouvée : réessayer toutes les 30 min, au plus 12 fois** (accepté au lancement). Le même compteur sert à un envoi refusé par Paseo et à un reset annoncé à moins de 30 min : rien ne peut boucler vite. Il repart de zéro quand un tour se termine autrement que par le quota, ou quand le reset est à plus de 30 min.
- **Alan a relancé lui-même : `agent.turn.before` efface l'attente** (accepté au lancement). En plus, juste avant l'envoi, on relit l'agent : `lastUserMessageAt` plus récent que l'attente et l'attente tombe, ce qui couvre une relance faite pendant que le plugin ne tournait pas.
- **Essai réel sur le PC, avec l'accord d'Alan** (accepté au lancement). Avant cela, essai sur un daemon Paseo isolé (son propre `PASEO_HOME`, un autre port), jamais sur le vrai.
- **Quota reconnu = trois conditions** : `agent.provider` vaut `claude`, `error.code` vaut `rate_limit` (posé par le daemon) et le texte est celui d'une limite d'usage (« hit your … limit »). Le code seul couvre aussi un simple 429 passager, le texte seul ressemble à celui de Codex.
- **L'objet `paseo`** : `PluginServerContext` n'en donne pas au chargement, seuls les hooks en reçoivent un ; c'est le même pendant toute la vie du plugin, on garde donc le premier. Aucun hook ne part de lui-même au démarrage du daemon : pour relancer après un redémarrage, le plugin ouvre une connexion au daemon local avec `createPaseoClient` (`@getpaseo/client`, API publique, passé en `dependencies`), à l'adresse `listen` de `$PASEO_HOME/paseo.pid` (`~/.paseo` par défaut), relue à chaque essai, un essai par contrôle de l'horloge, 10 au plus. Dès qu'un hook donne son `paseo`, il remplace cette connexion, qui est fermée.
- **Avant d'envoyer, l'agent doit être au repos** : `send` interrompt un tour en cours et efface les permissions en attente. Donc rien n'est envoyé à un agent introuvable, archivé, en cours (`running`, `initializing`) ou qui attend une permission ; son attente tombe.
- **Fermeture** : le daemon ferme tous ses agents quand il s'arrête et les montre `closed` au retour. Une attente ne tombe donc sur `agent.close.after` que si, au moins 30 s plus tard, le plugin tourne toujours et l'agent est toujours `closed`. `agent.archive.after` l'efface tout de suite.
- **Les agents d'arrière-plan (`background`) ne sont pas relancés** : ce sont des aides cachées des listes, personne ne verrait la dépense. Les sous-agents visibles le sont.
- **Métadonnée `tokenmaxxing.wait`** : `{ resume_at, since, attempts }`, dates ISO, relue avec un schéma zod ; une valeur illisible est ignorée et effacée. Ni message d'erreur, ni compte. En mémoire, une table des attentes fait foi ; les écritures d'un même agent se suivent dans l'ordre.
- **Sécurité, ce qui est protégé** : le plugin n'envoie que le texte fixe « continue », jamais un texte lu dans une session ; le message d'erreur ne sert qu'à reconnaître la limite et lire une heure. Il ne relance que les agents de ce daemon, dont le dernier tour a échoué sur un quota reconnu. Il ne change ni mode, ni permissions, ni options.
- **Sécurité, la connexion locale** : elle ne vise que l'adresse de ce daemon, écrite par lui dans le dossier de l'utilisateur, et n'utilise aucun mot de passe. Un daemon protégé par mot de passe la refuse : les relances d'après redémarrage attendent alors le premier hook, et le journal le dit.
- **Sécurité, ce qui ne l'est pas** : le plugin tourne sans sandbox dans le daemon, avec les droits d'Alan, et relance aussi les sessions en mode sans permissions, qui reprennent leur travail sans personne pour regarder. Qui peut écrire le message d'erreur d'un agent (un provider compromis) peut au plus déclencher un « continue » à une heure choisie.

## Cas limites

- L'heure du message est en 12 h avec un fuseau (« 12:50pm (UTC) », « 3pm (Europe/Paris) »), parfois avec une date pour l'hebdomadaire (« Oct 14, 3pm ») : passée la minuit, c'est le lendemain. Une heure passée depuis moins de 2 h n'est pas demain : c'est un reset déjà venu, donc aucune heure trouvée. Un fuseau inconnu : aucune heure trouvée.
- Alan relance, archive ou ferme pendant que le plugin cherche l'heure du reset : l'attente n'est pas notée.
- Deux limites à la fois (5 h épuisée et hebdo épuisée) : c'est le reset le plus tardif qui compte.
- Le reset est passé quand le daemon redémarre : relancer tout de suite.
- La session est relancée mais le crédit n'est pas encore là (horloge, marge) : elle retombe en échec, une nouvelle attente est notée, sans boucle.
- Un agent supprimé entre-temps : son attente disparaît avec lui, rien n'est envoyé.

## Hors périmètre

- Codex et Antigravity : `codex_resume`, `antigravity_resume`.
- Marquer un agent « ne pas relancer » : `opt_out`.
- La notification des relances : `resume_notification`.
- Le VPS et la publication sur GitHub : `vps_install`.
- Un écran dans Paseo (liste des sessions en attente, « relancer maintenant ») : proposé au cadrage, non retenu pour la V1.
- Un plafond de relances par jour : proposé au cadrage, non retenu.
- La reprise dès qu'on achète de l'extra usage avant le reset : proposée au cadrage, non retenue.
