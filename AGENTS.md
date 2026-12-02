# vstream2

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

Projet JavaScript pur (Node.js 26 LTS), ESM natif sans transpilation, typage JSDoc
vérifié par `tsc --checkJs`. Tâches, outils et variables d'environnement regroupés
dans `mise.toml`.

## Commandes

- Tout vérifier : `mise run check` (lint + types + tests). À lancer avant de conclure.
- Installer les dépendances : `mise run install` (npm install)
- Lancer le programme principal : `mise run run -- [options]`
- Lancer un module seul : `node src/modules/<nom>/main.js --help`
- Tests : `mise run test` (node:test)
- Lint / format : `mise run lint` (correction : `mise run lint-fix`)
- Types : `mise run types`
- Pousser vers GitHub : `mise run push`

## Outils

- Runtime : Node 26 LTS, installé via mise.
- Langage : JavaScript ESM natif, JSDoc obligatoire, vérifié par `tsc --checkJs` (strict).
- Lint / format : Biome (`biome.json`), installé via mise (`npm:@biomejs/biome`).
- Tests : `node:test` + `node:assert`, fixtures locales pour le réseau.
- Éditeur : Zed.

## Structure

| Chemin                    | Rôle                                                                       |
| ------------------------- | -------------------------------------------------------------------------- |
| `src/main.js`             | Programme principal : découvre les modules et délègue à leur `run()`       |
| `src/shared/cli.js`       | Wrapper `node:util` `parseArgs` (options, `--help`, codes de sortie)       |
| `src/shared/config.js`    | Lecture et validation de `process.env` (zod)                               |
| `src/shared/tmp.js`       | Répertoires : `<tmp système>/.data` (transitoire) et `saved/` (persistant) |
| `src/shared/logger.js`    | Logs (pino)                                                                |
| `src/shared/error.js`     | Erreurs partagées                                                          |
| `src/modules/scrape-web`  | Web scraping (cheerio)                                                     |
| `src/modules/github`      | Récupération de code source depuis GitHub (@octokit/rest)                  |
| `src/modules/ssh-push`    | Copie et remplacement sur un hôte SSH (node-ssh)                           |
| `src/modules/update-file` | Manipulation et mise à jour de fichiers et répertoires (node:fs)           |

Chaque module est indépendant : son propre `main.js`, son CLI, son répertoire `test/`,
et il s'exécute seul.

## Règles du projet

- ESM uniquement, JSDoc obligatoire sur les fonctions exportées.
- Un module = `index.js` (logique pure) + `main.js` (CLI fin). Jamais de logique dans `main.js`.
- Options CLI via `#shared/cli.js` (parseArgs), jamais de lecture directe de `process.argv`.
- Variables d'env : uniquement via `#shared/config.js` (zod). Ne jamais lire ni modifier `.env`.
- Fichiers et répertoires : `node:fs/promises`, `node:path`, `fs.glob`, `fs.cp`.
- Logs : pino via `#shared/logger.js`.
- Tests réseau : fixtures locales, jamais d'appel réel.

## Environnement

- `.env` est chargé par mise (`_.file`) et par `process.loadEnvFile()` dans `#shared/config.js`.
- `.env` est gitignoré ; `.env.example` est versionné (modèle des secrets).
- `DATA_DIR` (répertoire de travail de `update-file`) est déterminé
  programmatiquement à l'exécution par `#shared/tmp.js` : `.data` sous le
  répertoire temporaire du système (`os.tmpdir()`) — Linux `/tmp/.data`,
  macOS `$TMPDIR/.data` (ou `/tmp/.data`), Windows `%TEMP%\.data`.
- `SAVED_DIR` (sauvegarde persistante de `sites-old.json`, module `github`)
  est résolu à l'exécution par `#shared/tmp.js` : `saved/` à la racine du
  projet, hors du répertoire temporaire (il survit aux redémarrages et au
  nettoyage du tmp). Gitignoré.
- GitHub : dépôt `julkart/vstream2`, remote SSH `git@github.com` avec la clé
  `id_ed25519_github`. Pas de CI, pas de GitHub Actions. Le token fine-grained
  est dans `.env` (`GITHUB_TOKEN`).
- Le code partagé s'importe via l'alias `#shared/*` (voir `package.json`, `imports`).

## Interdits

- Pas de nouvelle dépendance sans le signaler.
- Le module `ssh-push` tourne en `--dry-run` par défaut ; ne jamais cibler l'hôte de production.
- Ne jamais pousser `.env`, `node_modules/`, les fichiers de couverture ni `saved/`.
