Le plugin tourne sur le VPS, installé depuis Git (`paseo plugin install github:alferann/tokenmaxxing`), et le dépôt public a son README et sa licence.

## Décisions

- **Licence CC BY-NC 4.0, la même qu'azimut** : pas d'usage commercial. Écartés : PolyForm Noncommercial, MIT, Apache-2.0 (answered by the user).
- **README en anglais, avec sa version française**, comme azimut : `README.md` et `README.fr.md`, chacun renvoie à l'autre. Un changement de comportement du plugin se reporte dans les deux.
- **La commande d'installation du README ne nomme pas de branche** : elle prend `main`, donc la dernière version publiée. Le VPS suit `main` aussi, depuis la 0.1 (answered by the user).
- **Le README dit les risques avant l'installation** : pas de sandbox, du crédit dépensé sans personne devant, des sessions sans permissions relancées aussi.

## Hors périmètre

- L'installation sur le PC : quand Alan le voudra, même commande.

## Repères dans le code

- `README.md`, `README.fr.md`, `LICENSE`, et le champ `license` de `package.json`.
