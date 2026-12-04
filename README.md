# maj_auto_sites_vstream

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

Projet JavaScript pur (Node.js 26 LTS), ESM natif sans transpilation, typage
JSDoc vérifié par `tsc --checkJs`.

## Démarrage

```bash
mise run install   # npm install
mise run check     # lint + types + tests
mise run run       # pipeline complet : pull, update des URLs, push SSH (--all)
```

Le pipeline complet (`--all`) peut aussi se lancer avec `./run.sh`
(auto-suffisant, sans mise : il charge le `.env` et appelle `node`
directement) ; la tâche mise `run` délègue à ce script. Les valeurs
(`SSH_MAC`, `SSH_HOST`, `SSH_SRC`, `SSH_DEST`) proviennent du `.env`.

## Modules

| Module       | Rôle                                                      |
| ------------ | --------------------------------------------------------- |
| `scrape-web` | Web scraping (cheerio)                                    |
| `github`     | Récupération de code source depuis GitHub (@octokit/rest) |
| `ssh-push`   | Copie et remplacement sur un hôte SSH (node-ssh)          |

Chaque module est indépendant : son propre `main.js` (CLI), son `index.js`
(logique pure), son répertoire `test/`, et il s'exécute seul :

```bash
node src/modules/<nom>/main.js --help
```

## Orchestrateur (racine)

`src/main.js` est le CLI de niveau supérieur (**commander**) ; `src/index.js`
contient la logique pure. Quatre modes d'action exclusifs :

```bash
node src/main.js --pull [--to <dir>]          # module github
node src/main.js --url <url>                  # module scrape-web
node src/main.js --mac <MAC> --host <HOST> --src <SRC> --dest <DEST>  # module ssh-push
node src/main.js --all --mac <MAC> --host <HOST> --src <SRC> --dest <DEST>
```

`--all` enchaîne les étapes : récupération de `sites.json` depuis GitHub,
mise à jour des URLs (module `scrape-web`), puis poussée du fichier vers
l'hôte distant. `-h`/`--help` affiche l'aide.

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

Le dépôt `julkart/maj_auto_sites_vstream` est sur GitHub ; les opérations git passent par
SSH (clé `.ssh/id_ed25519_github`, host `github` de `.ssh/config`).
`mise run push` pousse les commits vers l'origine.

Voir `AGENTS.md` pour les règles du projet et `docs/` pour l'architecture.
