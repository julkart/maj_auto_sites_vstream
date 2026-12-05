# Architecture — maj_auto_sites_vstream

Pipeline de scraping web et de mise à jour de fichiers, avec récupération de code
source depuis GitHub et déploiement sur un hôte distant par SSH.

**État :** modules et orchestrateur de niveau supérieur implémentés et testés.

## 1. Résumé des besoins

**Socle technique**

- Projet JavaScript simple, exécuté par Node.js, aux standards actuels.
- Documenté et testé.
- Gestion de l'environnement par `.env` et par **mise**.

**Structure**

- Des modules indépendants.
- Chaque module a son propre répertoire et son propre `main`, et peut s'exécuter seul.
- Les modules ont un CLI de type getopt (options courtes et longues, `--help`).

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
maj_auto_sites_vstream/
├─ mise.toml              # outils, env (.env), tâches (install, test, lint, check, push)
├─ .env.example           # versionné ; .env est dans .gitignore
├─ package.json           # type: module, "imports": "#shared/*"
├─ biome.json
├─ jsconfig.json          # checkJs strict
├─ README.md
├─ AGENTS.md
├─ docs/
│  └─ architecture.md     # ce fichier
└─ src/
   ├─ index.js             # orchestrateur : logique pure (pull, scrape, push, --all)
   ├─ main.js              # CLI de niveau supérieur (commander)
   ├─ shared/
   │  ├─ config.js        # charge .env (process.loadEnvFile) + validation zod
   │  └─ tmp.js           # répertoire de travail : <tmp système>/.vstream (os.tmpdir)
   └─ modules/
      ├─ scrape-web/      # main.js  index.js  README.md  test/
      ├─ github/          # (même structure)
      ├─ ssh-push/
      └─ wake/
```

### Modules

| Module       | Rôle                                                                             |
| ------------ | -------------------------------------------------------------------------------- |
| `scrape-web` | Web scraping (cheerio)                                                           |
| `github`     | Récupération de code source depuis GitHub (@octokit/rest)                        |
| `ssh-push`   | Copie et remplacement sur un hôte SSH (`spawnSync` ssh/scp) ; opérations réelles |
| `wake`       | Wake-on-LAN (`wakeonlan`) et vérification du boot (ssh) ; réutilisé par ssh-push |

**Pipeline :** `scrape-web` (données web) et `github` (code source) alimentent
`ssh-push`, qui déploie le résultat sur l'hôte distant.

### Orchestrateur de niveau supérieur

`src/main.js` (CLI **commander**) + `src/index.js` (logique pure) orchestrent
les modules. Quatre modes d'action **exclusifs** :

| Mode | Options                           | Action                                                |
| ---- | --------------------------------- | ----------------------------------------------------- |
| pull | `--pull [--to <dir>]`             | Récupère `sites.json` depuis GitHub (module `github`) |
| url  | `--url <valeur>`                  | Résout une URL (module `scrape-web`)                  |
| push | `--mac --host --src --dest`       | Pousse un fichier (module `ssh-push`)                 |
| all  | `--all --mac --host --src --dest` | Pipeline complet, ci-dessous                          |

`-h`/`--help` (commander) affiche l'aide ; sans option, l'aide est affichée et
le code de sortie est 0. Une option inattendue ou une combinaison non
autorisée (ex. `--to` sans `--pull`) produit une erreur d'usage (sortie 1).

**Pipeline `--all`** (logs pino à chaque étape) :

1. Pull `sites.json` depuis GitHub (`dataDir()`) et vérification du fichier.
2. Copie de travail `sites.old.json` : c'est elle qui est **parsée** pour
   lire les vieilles URLs ; `sites.json` est le fichier **mis à jour**.
3. Pour chaque entrée ayant un champ `url` non vide : invocation du CLI du
   module `scrape-web` (`--url <oldUrl>`). Sur succès (sortie 0), le stdout
   porte le `newUrl` ; toutes les occurrences **entre guillemets** de
   `oldUrl` dans `sites.json` sont remplacées par `newUrl` (remplacement de
   chaîne, pas de re-sérialisation : indentation et fins de ligne CRLF
   préservées). Une entrée en échec garde son URL et la boucle continue ;
   seul un échec majeur (pull, copie, parse, écriture, push) stoppe le
   pipeline.

   **Cache du répertoire :** `scrape-web` met en cache le répertoire de
   sites (fichier `os.tmpdir()/.vstream/scrape-cache.json`, TTL 24 h). La
   première invocation d'un run le télécharge ; les suivantes le lisent sans
   HTTP — essentiel ici, car le pipeline lance un processus CLI **par site**
   (sans cache, il refetcherait les ~525 sites à chaque site). Le pipeline
   vide le cache au démarrage de chaque run ; pour une invocation
   standalone, le cache expire après le TTL (`SCRAPE_CACHE_TTL_MS`).
4. Pousse `sites.json` vers l'hôte distant (module `ssh-push`).

**Pourquoi commander ici ?** Le CLI de niveau supérieur a des modes
mutuellement exclusifs avec options conditionnelles (`--to` seulement avec
`--pull`, `--all` exige les quatre options push) : commander gère cela
naturellement, là où `parseArgs` (modules) resterait verbeux. Les modules
conserveront `parseArgs`.

### Contrat d'un module

- `index.js` contient la logique pure, sous forme de fonctions exportées. C'est ce
  que les tests ciblent.
- `main.js` est une fine couche CLI : elle parse les arguments via `node:util`
  `parseArgs` puis appelle `index.js`. Elle exporte `meta` (nom, description, options) et
  `run(argv)`. Elle s'exécute seule avec `node src/modules/<nom>/main.js …`.
- Chaque module a son README et ses tests dans son répertoire.

### Logs (pino)

Chaque `index.js` (modules et orchestrateur) crée son propre logger **pino**
au niveau module, avec **pino-pretty** pour une sortie lisible. Configuration
identique partout :

| Option          | Valeur           |
| --------------- | ---------------- |
| `colorize`      | `true`           |
| `singleLine`    | `false`          |
| `translateTime` | `"HH:MM:ss Z"`   |
| `ignore`        | `"hostname,pid"` |

- `src/index.js` (orchestrateur), `ssh-push` et `github` : `destination: 1`
  (stdout).
- `scrape-web` : `destination: 2` (stderr) — la URL résolue doit rester la
  seule chose imprimée sur stdout (contrat de composition du CLI).
- Les `main.js` (couches CLI) gardent `console.log`/`console.error` pour le
  `--help` et les erreurs d'usage.
- Chaque `index.js` importe `pino` et `pino-pretty` directement (pas de
  wrapper partagé).
- Le logger est injectable (option `logger`) pour les tests, qui injectent
  un faux logger au lieu de capturer la console.

### Variables d'environnement (`.env.example`)

| Variables                                                  | Rôle                                                  |
| ---------------------------------------------------------- | ----------------------------------------------------- |
| `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`              | Accès GitHub (dépôt `julkart/maj_auto_sites_vstream`) |
| `SSH_HOST`, `SSH_PORT`, `SSH_USER`, `SSH_IDENTITY`         | Connexion SSH (clé, pas de mot de passe)              |
| `SSH_MAC`, `WOL_BROADCAST`                                 | WakeOnLAN (MAC cible, adresse broadcast)              |
| `SCRAPE_BASE_URL`, `SCRAPE_DELAY_MS`, `SCRAPE_CONCURRENCY` | Scraping                                              |

Chargement : mise (`_.file = ".env"`) pour les tâches, et
`process.loadEnvFile()` dans `#shared/config.js` pour exécuter un module sans
mise. Zod valide les variables au démarrage.

Le répertoire de travail n'est pas codé en dur : au démarrage, le programme
principal et les modules le résolvent via `#shared/tmp.js`, sous le
répertoire temporaire du système, lisible et écrivable par l'utilisateur
courant :

- Linux : `/tmp/.vstream`
- macOS : `$TMPDIR/.vstream` (ou `/tmp/.vstream` si `$TMPDIR` est absent)
- Windows : `%TEMP%\.vstream`

`dataDir()` renvoie le chemin ; `ensureDataDir()` crée le répertoire s'il est
absent et vérifie qu'il est lisible et accessible en écriture.

### Flux de copie / remplacement SSH

Télécharger le fichier, appliquer le remplacement avec une fonction partagée et
testée localement, puis renvoyer le résultat sous un nom temporaire et le
renommer. Le fichier existant est d'abord roté (déplacé avec un suffixe timestamp) pour servir de sauvegarde, puis le nouveau fichier est copié via SCP. C'est plus sûr et plus testable qu'un `sed` distant.

## 4. Bibliothèques

| Besoin                    | Choix                                                                    | Remarque                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI façon getopt          | `node:util` `parseArgs` (modules) ; **commander** (orchestrateur racine) | Natif pour les modules ; commander pour les modes exclusifs du CLI de niveau supérieur.                                                          |
| Tests                     | `node:test` + `node:assert`                                              | Natif, couverture intégrée à `node --test`.                                                                                                      |
| Fichiers et répertoires   | `node:fs/promises`, `node:path`, `fs.glob`, `fs.cp`                      | Natif, pas besoin de fast-glob ni de fs-extra.                                                                                                   |
| Config / `.env`           | `process.loadEnvFile()` + **zod**                                        | mise charge le `.env` ; `loadEnvFile` permet de lancer un module sans mise ; zod valide au démarrage.                                            |
| HTTP                      | `fetch` natif                                                            | `p-retry` / `p-limit` pour les reprises et la concurrence : à ajouter seulement si besoin (non installés).                                       |
| Scraping HTML statique    | **cheerio**                                                              | Léger et rapide.                                                                                                                                 |
| Scraping de pages avec JS | **playwright** (optionnel)                                               | À n'ajouter que si nécessaire (non installé).                                                                                                    |
| GitHub                    | **octokit** (`@octokit/rest`)                                            | Télécharge l'archive d'un dépôt via l'API sans git. `tar` (optionnel) pour l'extraction ; `simple-git` si de vrais clones avec historique.       |
| SSH, exec et copie        | **node-ssh** (basé sur `ssh2`)                                           | Pensé pour exécuter des commandes à distance, avec envoi et récupération de fichiers ou de répertoires.                                          |
| SFTP intensif             | `ssh2-sftp-client` (alternative)                                         | La lib SFTP la plus utilisée ; à prendre si le transfert de fichiers devient l'essentiel.                                                        |
| Logs                      | **pino** + **pino-pretty**                                               | Chaque module crée son logger dans son `index.js` ; `scrape-web` log sur stderr (`destination: 2`), les autres sur stdout. Voir « Logs (pino) ». |
| Lint / format             | **Biome**                                                                | Un seul outil, configuration minimale. ESLint 9 + Prettier restent une alternative.                                                              |
| Documentation             | JSDoc + README par module + `--help`                                     | TypeDoc en option.                                                                                                                               |
| CI                        | Aucune pour l'instant                                                    | Si une CI arrive : GitHub Actions + `jdx/mise-action` pour réutiliser les mêmes tâches que le poste.                                             |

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

[tasks.run]
description = "Pipeline complet (--all) : pull, update des URLs, push SSH (voir run.sh)"
run = "./run.sh"

[tasks.push]
description = "Pousse les commits vers GitHub (origin)"
run = "git push origin HEAD"
```

On lance par exemple `mise run check`, `mise run run` ou `mise run push`.
`./run.sh` à la racine est le lanceur auto-suffisant du pipeline (sans mise :
il charge le `.env` et appelle `node` directement) ; la tâche mise `run` y
délègue.

## 6. Sécurité

- `.env` est ignoré par git et `.env.example` est versionné (seuls les noms de
  variables).
- Le pipeline complet (`mise run run`, `./run.sh`) ne référence que des noms de
  variables (`SSH_MAC`, `SSH_HOST`, `SSH_SRC`, `SSH_DEST`) ; les valeurs vivent
  dans `.env` et ne sont jamais versionnées. Le dépôt est privé.
- Le jeton GitHub est un token fine-grained avec des droits minimaux ; sa
  valeur vit dans `.env` (`GITHUB_TOKEN`) et n'est jamais versionnée.
- L'authentification SSH passe par une clé (`SSH_IDENTITY`) ou ssh-agent, sans
  mot de passe en clair. La vérification des `known_hosts` reste activée.
- Le dépôt `julkart/maj_auto_sites_vstream` est sur GitHub ; les opérations git passent par
  SSH (clé `.ssh/id_ed25519_github`, host `github` de `.ssh/config`), et
  `mise run push` pousse les commits vers l'origine.
- `ssh-push` exécute des opérations SSH réelles (wake, ls, mv, scp). Ne jamais cibler l'hôte de production : utiliser une clé dédiée d'automatisation et vérifier les clés de hôte avec `StrictHostKeyChecking=accept-new`.
- Le scraping respecte `robots.txt`, avec un délai et une limite de concurrence
  configurables (`SCRAPE_DELAY_MS`, `SCRAPE_CONCURRENCY`).
