## Terminée quand

- Un visiteur du dépôt comprend en une minute ce que fait le plugin, ce qu'il ne fait pas et ce qu'il risque, puis l'installe avec une commande.
- Le dépôt a sa licence, et `package.json` dit la même.
- Le plugin tourne sur le VPS, installé depuis Git.

## Décisions

- **Licence CC BY-NC 4.0, la même qu'azimut** : pas d'usage commercial. Écartés : PolyForm Noncommercial, MIT, Apache-2.0 (answered by the user).
- **README en anglais, avec sa version française**, comme azimut : `README.md` et `README.fr.md`, chacun renvoie à l'autre.
- **La commande d'installation ne nomme pas de branche** : elle prend `main`, qui n'aura le plugin qu'à la première version. D'ici là, `--ref dev`, dit ici et pas dans le README, que les visiteurs ne voient que sur `main`.
- **Le README dit les risques avant l'installation** : pas de sandbox, du crédit dépensé sans personne devant, des sessions sans permissions relancées aussi.

## Hors périmètre

- L'installation sur le PC : quand Alan le voudra, même commande.
- La mise en ligne sur `main` : `/azimut release`.
