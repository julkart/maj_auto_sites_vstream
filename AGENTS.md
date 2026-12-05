# maj_auto_sites_vstream

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

Projet JavaScript pur (Node.js 26 LTS), ESM natif sans transpilation, typage JSDoc
vérifié par `tsc --checkJs`. Tâches, outils et variables d'environnement regroupés
dans `mise.toml`.

## Commandes

- Tout vérifier : `mise run check` (lint + types + tests). À lancer avant de conclure.
- Installer les dépendances : `mise run install` (npm install)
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

| Chemin                   | Rôle                                                           |
| ------------------------ | -------------------------------------------------------------- |
| `src/shared/config.js`   | Lecture et validation de `process.env` (zod)                   |
| `src/shared/tmp.js`      | Répertoire de travail : `<tmp système>/.vstream` (transitoire) |
| `src/modules/scrape-web` | Web scraping (cheerio)                                         |
| `src/modules/github`     | Récupération de code source depuis GitHub (@octokit/rest)      |
| `src/modules/ssh-push`   | Copie et remplacement sur un hôte SSH (`spawnSync` ssh/scp)    |
| `src/modules/wake`       | Wake-on-LAN (wakeonlan) et vérification du boot (ssh)          |

Chaque module est indépendant : son propre `main.js`, son CLI, son répertoire `test/`,
et il s'exécute seul.

## Règles du projet

- ESM uniquement, JSDoc obligatoire sur les fonctions exportées.
- Un module = `index.js` (logique pure) + `main.js` (CLI fin). Jamais de logique dans `main.js`.
- Options CLI via `node:util` `parseArgs` (strict), jamais de lecture directe de `process.argv`.
- Variables d'env : uniquement via `#shared/config.js` (zod). Ne jamais lire ni modifier `.env`.
- Fichiers et répertoires : `node:fs/promises`, `node:path`, `fs.glob`, `fs.cp`.
- Logs : pino + pino-pretty. Chaque module crée son propre logger au niveau module
  dans son `index.js` (configuration identique : `colorize: true`,
  `singleLine: false`, `translateTime: "HH:MM:ss Z"`, `ignore: "hostname,pid"`).
  Le logger est injectable via une option `logger` pour les tests (faux logger).
- Destination : stdout (`destination: 1`) par défaut ; `scrape-web` log sur
  stderr (`destination: 2`) pour que la URL résolue reste seule sur stdout.
  Les `main.js` gardent `console.log`/`console.error` pour le `--help` et les
  erreurs d'usage.
- Tests réseau : fixtures locales, jamais d'appel réel.
- Code de test unitaire : exclusivement dans le répertoire `test/` de chaque module, c'est le seul endroit. Les autres fichiers (`index.js`, `main.js`, `src/shared/*`) ne contiennent que du code métier, jamais de code dédié au test.

## Environnement

- `.env` est chargé par mise (`_.file`) et par `process.loadEnvFile()` dans `#shared/config.js`.
- `.env` est gitignoré ; `.env.example` est versionné (modèle des secrets).
- GitHub : dépôt `julkart/maj_auto_sites_vstream`, remote SSH `git@github.com` avec la clé
  `id_ed25519_github`. Pas de CI, pas de GitHub Actions. Le token fine-grained
  est dans `.env` (`GITHUB_TOKEN`).
- Le code partagé s'importe via l'alias `#shared/*` (voir `package.json`, `imports`).

## Interdits

- Pas de nouvelle dépendance sans le signaler.
- Le module `ssh-push` exécute des opérations SSH réelles (wake, ls, mv, scp). Ne jamais cibler l'hôte de production — utiliser une clé dédiée d'automatisation et vérifier les clés de hôte avec `StrictHostKeyChecking=accept-new`.
- Ne jamais pousser `.env`, `node_modules/` ni les fichiers de couverture.
