# Architecture — vstream2

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

**État :** squelette en place (structure, `package.json`, `mise.toml`, dépendances,
configuration) ; la logique des modules est en cours d'implémentation.

## 1. Résumé des besoins

**Socle technique**

- Projet JavaScript simple, exécuté par Node.js, aux standards actuels.
- Documenté et testé.
- Gestion de l'environnement par `.env` et par **mise**.

**Structure**

- Un programme principal et des modules indépendants.
- Chaque module a son propre répertoire et son propre `main`, et peut s'exécuter seul.
- Le programme principal et les modules ont un CLI de type getopt (options courtes et
  longues, `--help`).

**Fonctionnalités**

1. Manipuler des fichiers et répertoires.
2. Faire du web scraping.
3. Récupérer du code source depuis GitHub.
4. Se connecter en SSH à un autre hôte pour faire des copies et des remplacements.

## 2. Choix de plateforme

- **Runtime :** Node 26 LTS (`v26.13.1` actuellement, `engines.node >= 26`). À partir
  de Node 27, il n'y aura plus qu'une version majeure par an, chacune passant en
  LTS : la mise à jour restera simple.
- **Modules :** ESM natif (`"type": "module"`), sans transpilation.
- **Typage :** JavaScript avec JSDoc, vérifié par `tsc --checkJs` en mode strict
  (`jsconfig.json`). Les types sont obtenus sans étape de build. Passer en
  TypeScript reste possible plus tard.
- **mise :** un seul `mise.toml` regroupe les outils (node, biome, typescript), les
  variables d'environnement et les tâches. Il remplace nvm, dotenv-cli et un
  éventuel Makefile.

## 3. Architecture

```
vstream2/
├─ mise.toml              # outils, env (.env), tâches (install, test, lint, check, push, run)
├─ .env.example           # versionné ; .env est dans .gitignore
├─ package.json           # type: module, "imports": "#shared/*", bin vstream2
├─ biome.json
├─ jsconfig.json          # checkJs strict
├─ README.md
├─ AGENTS.md
├─ docs/
│  └─ architecture.md     # ce fichier
├─ saved/                 # sauvegarde persistante (gitignoré)
└─ src/
   ├─ main.js             # programme principal : découvre les modules, délègue à leur run()
   ├─ shared/
   │  ├─ cli.js           # wrapper parseArgs, --help, codes de sortie
   │  ├─ config.js        # charge .env (process.loadEnvFile) + validation zod
   │  ├─ error.js         # erreurs partagées
   │  ├─ logger.js        # pino
   │  └─ tmp.js           # répertoires : <tmp système>/.data (os.tmpdir) et saved/ (racine)
   └─ modules/
      ├─ scrape-web/      # main.js  index.js  README.md  test/
      ├─ github/          # (même structure)
      ├─ ssh-push/
      └─ update-file/
```

### Modules

| Module        | Rôle                                                                     |
| ------------- | ------------------------------------------------------------------------ |
| `scrape-web`  | Web scraping (cheerio)                                                   |
| `github`      | Récupération de code source depuis GitHub (@octokit/rest)                |
| `ssh-push`    | Copie et remplacement sur un hôte SSH (node-ssh), `--dry-run` par défaut |
| `update-file` | Manipulation et mise à jour de fichiers et répertoires (node:fs)         |

**Pipeline :** `scrape-web` (données web) et `github` (code source) alimentent
`update-file` (mise à jour locale des fichiers), puis `ssh-push` déploie le
résultat sur l'hôte distant.

### Contrat d'un module

- `index.js` contient la logique pure, sous forme de fonctions exportées. C'est ce
  que les tests ciblent.
- `main.js` est une fine couche CLI : elle parse les arguments via `#shared/cli.js`
  puis appelle `index.js`. Elle exporte `meta` (nom, description, options) et
  `run(argv)`. Elle s'exécute seule avec `node src/modules/<nom>/main.js …`.
- Le `main.js` racine découvre les modules et délègue à leur `run()`, sans les
  connaître en dur.
- Chaque module a son README et ses tests dans son répertoire.

### Variables d'environnement (`.env.example`)

| Variables                                                  | Rôle                                                                                                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`              | Accès GitHub (dépôt `julkart/vstream2`)                                                                                                             |
| `SSH_HOST`, `SSH_PORT`, `SSH_USER`, `SSH_IDENTITY`         | Connexion SSH (clé, pas de mot de passe)                                                                                                            |
| `SCRAPE_BASE_URL`, `SCRAPE_DELAY_MS`, `SCRAPE_CONCURRENCY` | Scraping                                                                                                                                            |
| `DATA_DIR`                                                 | Répertoire de travail de `update-file` : défaut `<tmp système>/.data`, résolu à l'exécution par `#shared/tmp.js`                                    |
| `SAVED_DIR`                                                | Sauvegarde persistante de `sites-old.json` (module `github`) : `saved/` à la racine du projet, résolu à l'exécution par `#shared/tmp.js`, gitignoré |

Chargement : mise (`_.file = ".env"`) pour les tâches, et
`process.loadEnvFile()` dans `#shared/config.js` pour exécuter un module sans
mise. Zod valide les variables au démarrage.

Le répertoire de travail n'est pas codé en dur : au démarrage, le programme
principal et les modules le résolvent via `#shared/tmp.js`, sous le
répertoire temporaire du système, lisible et écrivable par l'utilisateur
courant :

- Linux : `/tmp/.data`
- macOS : `$TMPDIR/.data` (ou `/tmp/.data` si `$TMPDIR` est absent)
- Windows : `%TEMP%\.data`

`dataDir()` renvoie le chemin ; `ensureDataDir()` crée le répertoire s'il est
absent et vérifie qu'il est lisible et accessible en écriture.

De même, `saved/` (sauvegarde persistante de `sites-old.json`, hors du
répertoire temporaire) est résolu par `#shared/tmp.js` à la racine du projet :
`savedDir()` renvoie le chemin ; `ensureSavedDir()` et `ensureSavedFile()`
créent le répertoire et les fichiers manquants au démarrage.

### Flux de copie / remplacement SSH

Télécharger le fichier, appliquer le remplacement avec une fonction partagée et
testée localement, puis renvoyer le résultat sous un nom temporaire et le
renommer. Un `--dry-run` et une sauvegarde `.bak` sont prévus. C'est plus sûr et
plus testable qu'un `sed` distant.

## 4. Bibliothèques

| Besoin                    | Choix                                               | Remarque                                                                                                                                   |
| ------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI façon getopt          | `node:util` `parseArgs`                             | Natif, zéro dépendance. Commander.js seulement si des sous-commandes riches sont nécessaires.                                              |
| Tests                     | `node:test` + `node:assert`                         | Natif, couverture intégrée à `node --test`.                                                                                                |
| Fichiers et répertoires   | `node:fs/promises`, `node:path`, `fs.glob`, `fs.cp` | Natif, pas besoin de fast-glob ni de fs-extra.                                                                                             |
| Config / `.env`           | `process.loadEnvFile()` + **zod**                   | mise charge le `.env` ; `loadEnvFile` permet de lancer un module sans mise ; zod valide au démarrage.                                      |
| HTTP                      | `fetch` natif                                       | `p-retry` / `p-limit` pour les reprises et la concurrence : à ajouter seulement si besoin (non installés).                                 |
| Scraping HTML statique    | **cheerio**                                         | Léger et rapide.                                                                                                                           |
| Scraping de pages avec JS | **playwright** (optionnel)                          | À n'ajouter que si nécessaire (non installé).                                                                                              |
| GitHub                    | **octokit** (`@octokit/rest`)                       | Télécharge l'archive d'un dépôt via l'API sans git. `tar` (optionnel) pour l'extraction ; `simple-git` si de vrais clones avec historique. |
| SSH, exec et copie        | **node-ssh** (basé sur `ssh2`)                      | Pensé pour exécuter des commandes à distance, avec envoi et récupération de fichiers ou de répertoires.                                    |
| SFTP intensif             | `ssh2-sftp-client` (alternative)                    | La lib SFTP la plus utilisée ; à prendre si le transfert de fichiers devient l'essentiel.                                                  |
| Logs                      | **pino**                                            | Les couleurs et styles du terminal passent par `util.styleText` (natif).                                                                   |
| Lint / format             | **Biome**                                           | Un seul outil, configuration minimale. ESLint 9 + Prettier restent une alternative.                                                        |
| Documentation             | JSDoc + README par module + `--help`                | TypeDoc en option.                                                                                                                         |
| CI                        | Aucune pour l'instant                               | Si une CI arrive : GitHub Actions + `jdx/mise-action` pour réutiliser les mêmes tâches que le poste.                                       |

## 5. mise.toml

```toml
# Outils du projet — injectés dans le PATH par mise
[tools]
node = "26"
"npm:@biomejs/biome" = "2.6.9"
"npm:typescript" = "7.0.2"

# Variables d'environnement (secrets dans .env, ignoré par git)
[env]
_.file = ".env"

[tasks.install]
description = "Installe les dépendances (npm install)"
run = "npm install"

[tasks.test]
description = "Lance les tests"
run = "node --test"

[tasks.lint]
description = "Lint et format"
run = "biome check ."

[tasks.lint-fix]
description = "Corrige le lint et le format"
run = "biome check --write ."

[tasks.types]
description = "Vérifie les types (tsc --checkJs)"
run = "tsc --noEmit -p jsconfig.json"

[tasks.check]
description = "Tout vérifier"
depends = ["lint", "types", "test"]

[tasks.push]
description = "Pousse les commits vers GitHub (origin)"
run = "git push origin HEAD"

[tasks.run]
description = "Exécute le programme principal"
run = "node src/main.js {{ arg.* }}"
```

On lance par exemple `mise run check`, `mise run push`, ou
`mise run run -- ssh-push --host prod --dry-run`.

## 6. Sécurité

- `.env` est ignoré par git et `.env.example` est versionné (seuls les noms de
  variables).
- Le jeton GitHub est un token fine-grained avec des droits minimaux ; sa
  valeur vit dans `.env` (`GITHUB_TOKEN`) et n'est jamais versionnée.
- L'authentification SSH passe par une clé (`SSH_IDENTITY`) ou ssh-agent, sans
  mot de passe en clair. La vérification des `known_hosts` reste activée.
- Le dépôt `julkart/vstream2` est sur GitHub ; les opérations git passent par
  SSH (clé `~/.ssh/id_ed25519_github`, host `github` de `~/.ssh/config`), et
  `mise run push` pousse les commits vers l'origine.
- `ssh-push` tourne en `--dry-run` par défaut ; ne jamais cibler l'hôte de
  production.
- Le scraping respecte `robots.txt`, avec un délai et une limite de concurrence
  configurables (`SCRAPE_DELAY_MS`, `SCRAPE_CONCURRENCY`).
