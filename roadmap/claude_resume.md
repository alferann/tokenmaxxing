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
- **Sécurité, ce qui est protégé** : le plugin n'envoie que le texte fixe « continue », jamais un texte lu dans une session ; le message d'erreur ne sert qu'à reconnaître la limite et lire une heure. Il ne relance que les agents de ce daemon, dont le dernier tour a échoué sur un quota reconnu. Il ne change ni mode, ni permissions, ni options.
- **Sécurité, ce qui ne l'est pas** : le plugin tourne sans sandbox dans le daemon, avec les droits d'Alan, et relance aussi les sessions en mode sans permissions, qui reprennent leur travail sans personne pour regarder. Qui peut écrire le message d'erreur d'un agent (un provider compromis) peut au plus déclencher un « continue » à une heure choisie.

## Cas limites

- L'heure du message est en 12 h avec un fuseau (« 12:50pm (UTC) ») : passée la minuit, c'est le lendemain.
- Deux limites à la fois (5 h épuisée et hebdo épuisée) : c'est le reset le plus tardif qui compte.
- Le reset est passé quand le daemon redémarre : relancer tout de suite.
- La session est relancée mais le crédit n'est pas encore là (horloge, marge) : elle retombe en échec, une nouvelle attente est notée, sans boucle.
- Un agent supprimé entre-temps : son attente disparaît avec lui, rien n'est envoyé.

## À décider

- D'où vient l'heure du reset : le texte du message, la source d'usage `claude` de Paseo (`resetsAt` en ISO), ou les deux. Recommandé : la source d'usage, le texte en secours.
- La marge après le reset avant d'envoyer « continue ». Recommandé : 60 s.
- Que faire quand aucune heure de reset n'est trouvée. Recommandé : réessayer toutes les 30 min, au plus 12 fois.
- Comment savoir qu'Alan a relancé lui-même : le hook `agent.turn.before` sur l'agent efface son attente. Recommandé.
- Où se fait l'essai réel (une vraie session coupée par le quota) : sur le PC, avec l'accord d'Alan, après la mise à jour de Paseo.

## Hors périmètre

- Codex et Antigravity : `codex_resume`, `antigravity_resume`.
- Marquer un agent « ne pas relancer » : `opt_out`.
- La notification des relances : `resume_notification`.
- Le VPS et la publication sur GitHub : `vps_install`.
- Un écran dans Paseo (liste des sessions en attente, « relancer maintenant ») : proposé au cadrage, non retenu pour la V1.
- Un plafond de relances par jour : proposé au cadrage, non retenu.
- La reprise dès qu'on achète de l'extra usage avant le reset : proposée au cadrage, non retenue.
