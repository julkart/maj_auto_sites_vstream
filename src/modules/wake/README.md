# wake

Wake-on-LAN : éveiller un hôte dormant avec le paquet magique `wakeonlan`,
puis vérifier qu'il est de retour en sondant SSH dans la limite de temps
configurable.

## Exports

| Export       | Rôle                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `wakeHost`   | Envoie le paquet magique (MAC, broadcast) via `spawnSync("wakeonlan")`. Renvoie `{ success, error? }`.                          |
| `verifyWake` | Sonde SSH (`ssh -o ConnectTimeout=5 -o StrictHostKeyChecking=accept-new <host> echo`) en boucle. Renvoie `{ success, error? }`. |
| `EXIT`       | Codes de sortie partagés entre le CLI et les tests : `OK` 0, `ERROR` 1, `USAGE` 2.                                              |

## Utilisation

```bash
# Éveiller l'hôte et attendre jusqu'à 90 s qu'il réponde en SSH.
node src/modules/wake/main.js --mac 1C:69:7A:6A:38:57 --host julien@192.168.1.12

# Envoyer seulement le paquet magique (sans attente), puis quitter.
node src/modules/wake/main.js --mac 1C:69:7A:6A:38:57
```

Options du CLI :

- `--mac <mac>` — adresse MAC de la cible (`AA:BB:CC:DD:EE:FF`), **requis**.
- `--host <host>` — hôte SSH à vérifier (ex. `julien@192.168.1.12`). Optionnel :
  si présent, le CLI attend jusqu'à 90 s que l'hôte réponde en SSH, sinon il
  quitte après l'envoi du paquet.
- `-h`, `--help` — afficher l'aide.

L'adresse broadcast est lue dans `WOL_BROADCAST` (`.env`, défaut
`192.168.0.255`) via `#shared/config.js`.

## Rôle dans le pipeline

Ce module est la **source canonique** de la logique Wake-on-LAN du projet.
Le module `ssh-push` l'importe directement
(`import { verifyWake, wakeHost } from "../wake/index.js"`) pour éveiller
l'hôte avant le transfert SCP. Il s'exécute aussi seul, pour un diagnostic
ou un éveil manuel.
