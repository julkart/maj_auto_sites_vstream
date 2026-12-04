# vstream2

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

Projet JavaScript pur (Node.js 26 LTS), ESM natif sans transpilation, typage
JSDoc vérifié par `tsc --checkJs`.

## Démarrage

```bash
mise run install   # npm install
mise run check     # lint + types + tests
```

## Modules

| Module        | Rôle                                                      |
| ------------- | --------------------------------------------------------- |
| `scrape-web`  | Web scraping (cheerio)                                    |
| `github`      | Récupération de code source depuis GitHub (@octokit/rest) |
| `ssh-push`    | Copie et remplacement sur un hôte SSH (node-ssh)          |
| `update-file` | Manipulation et mise à jour de fichiers et répertoires    |

Chaque module est indépendant : son propre `main.js` (CLI), son `index.js`
(logique pure), son répertoire `test/`, et il s'exécute seul :

```bash
node src/modules/<nom>/main.js --help
```

## Journalisation

Chaque module journalise via **pino** + **pino-pretty** (logger créé dans
chaque `index.js`, sortie lisible, horodatage `HH:MM:ss`). `scrape-web` log
sur **stderr** pour que l'URL résolue reste la seule sortie sur **stdout** ;
les autres modules loguent sur **stdout**. Les `main.js` gardent `console`
pour le `--help` et les erreurs d'usage. Détails dans `docs/architecture.md`
(section « Logs (pino) »).

## Configuration

Copier `.env.example` vers `.env` puis renseigner les valeurs (GitHub, SSH,
scraping, fichiers). `.env` est gitignoré ; seuls les noms de variables sont
versionnés dans `.env.example`.

## Dépôt GitHub

Le dépôt `julkart/vstream2` est sur GitHub ; les opérations git passent par
SSH (clé `.ssh/id_ed25519_github`, host `github` de `.ssh/config`).
`mise run push` pousse les commits vers l'origine.

Voir `AGENTS.md` pour les règles du projet et `docs/` pour l'architecture.
