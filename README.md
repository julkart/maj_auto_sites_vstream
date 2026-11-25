# vstream2

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

Projet JavaScript pur (Node.js 26 LTS), ESM natif sans transpilation, typage
JSDoc vérifié par `tsc --checkJs`.

## Démarrage

```bash
mise run install   # npm install
mise run check     # lint + types + tests
mise run run -- --help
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

## Configuration

Copier `.env.example` vers `.env` puis renseigner les valeurs (GitHub, SSH,
scraping, fichiers). `.env` est gitignoré ; seuls les noms de variables sont
versionnés dans `.env.example`.

## Dépôt GitHub

Le dépôt `julkart/vstream2` est sur GitHub ; les opérations git passent par
SSH (clé `~/.ssh/id_ed25519_github`, host `github` de `~/.ssh/config`).
`mise run push` pousse les commits vers l'origine.

Voir `AGENTS.md` pour les règles du projet et `docs/` pour l'architecture.
