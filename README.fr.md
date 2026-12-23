# Tokenmaxxing

[English](README.md) · **Français**

Un plugin [Paseo](https://paseo.sh) qui relance vos sessions Claude Code coupées par un quota. Au reset, chacune reçoit « continue » et reprend là où elle s'était arrêtée, sans que vous soyez là.

## Ce qu'il fait

1. Une session Claude Code dans Paseo s'arrête sur « You've hit your 5-hour limit · resets 12:50pm (UTC) ».
2. Le plugin la note comme en attente, avec l'heure du reset. La note est rangée sur l'agent : elle survit à un redémarrage du daemon.
3. Au plus 90 secondes après le reset, toutes les sessions en attente reçoivent « continue », d'un coup.
4. S'il n'y a toujours pas de crédit, la session attend le reset suivant. Quand aucun reset n'est trouvé, le plugin réessaie toutes les 30 minutes, 12 fois au plus.

Cela vaut pour la limite de 5 heures, la limite hebdomadaire et celle d'un modèle. Claude Code seulement pour l'instant : Codex et Antigravity sont prévus.

## Avant de l'installer

- **Il dépense votre crédit en votre absence.** Toute session coupée par un quota est relancée, et plusieurs à la fois consomment vite une nouvelle fenêtre.
- **Il relance les sessions telles quelles.** Celle qui tourne sans demander de permissions reprend son travail sans personne pour regarder.
- **Il tourne sans sandbox, avec vos droits,** comme tout plugin Paseo.

Ce qu'il ne fait jamais : envoyer autre chose que le texte fixe « continue », changer le mode ou les permissions d'un agent, interrompre un tour, relancer une session arrêtée pour une autre raison. Son journal et ses notes ne contiennent ni nom de compte ni jeton.

## Installer

Il faut Paseo 0.22.4 ou plus récent, git et npm. Testé sous Linux seulement pour l'instant. Sur chaque machine qui fait tourner un daemon Paseo :

```bash
paseo plugin install github:alferann/tokenmaxxing
```

Il n'y a rien à régler. Chaque daemon ne relance que ses propres agents.

```bash
paseo plugin ls                    # tourne-t-il ?
paseo plugin logs tokenmaxxing     # qui attend, jusqu'à quand, qui a été relancé
paseo plugin update tokenmaxxing   # prendre la dernière version
paseo plugin disable tokenmaxxing  # ne plus rien relancer
```

## Empêcher la relance d'une session

Archivez-la. La fermer ne suffit que dans les 55 minutes qui suivent la coupure : ensuite, Paseo ferme lui-même les sessions inactives et le plugin ne voit pas la différence.

Si vous écrivez vous-même à une session en attente, le plugin oublie son attente et vous la laisse, sauf si elle retombe sur la limite.

## Limites

- Si votre daemon a un mot de passe ou écoute sur un socket Unix, le plugin ne peut pas ouvrir sa propre connexion. Les sessions d'un espace sans projet ne sont alors pas relancées, et après un redémarrage les autres attendent qu'un agent soit de nouveau actif.
- Les limites passagères (trop de requêtes) et les plafonds de dépense sont laissés de côté : aucun reset proche ne les lève. Les agents d'arrière-plan, que Paseo cache de ses listes, aussi.

## Sous le capot

Le code est dans [`server/`](server), en TypeScript sans étape de build ; le plugin dépend du client Paseo et de zod. Pour lancer les tests, avec Node 24 :

```bash
npm install
npm test
```

Le projet suit [Azimut](https://github.com/alferann/azimut) : ce qui est prévu est dans [`roadmap.toml`](roadmap.toml), et pourquoi il marche ainsi dans [`roadmap/claude_resume.md`](roadmap/claude_resume.md).

## Licence

[CC BY-NC 4.0](LICENSE) : réutilisation et modification libres, en citant l'auteur, mais pas à des fins commerciales.
