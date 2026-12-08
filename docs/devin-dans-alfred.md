# Devin comme moteur d'IA derrière ALFRED

ALFRED ne sait piloter qu'un catalogue fermé de CLI agents (claude, codex,
cursor, antigravity, grok, qwen, kimi, opencode) — pas d'entrée custom,
contrairement à TT Agent. Mais il pilote ces CLI en **spawnant des binaires
trouvés sur le PATH** : un faux `claude` posé dans `~/.local/bin` suffit à
interposer devin.

Testé sur Linux (devin 3000.16.16, TurningTrade 0.5.2).

## Comment hfq-server pilote `claude`

Observé par shim espion (argv + stdin + env loggés) :

```
claude -p --output-format stream-json --include-partial-messages --verbose
  --no-session-persistence --model opus --system-prompt "<consignes ALFRED>"
  --setting-sources "" --strict-mcp-config
  --mcp-config '{"mcpServers":{"turningtrade":{"type":"http","url":"http://127.0.0.1:8765/api/mcp","headers":{"Authorization":"Bearer ${HFQ_ALFRED_MCP_TOKEN}"}}}}'
  --permission-mode manual --tools "" --allowedTools mcp__turningtrade__*
  --disallowedTools Bash PowerShell Write Edit …
```

- **Prompt** : stdin, texte brut préfixé `Opérateur : ` (l'historique
  multi-tours y est remis en forme — chaque message est un processus neuf,
  `--no-session-persistence`).
- **Sondes de détection** : `claude auth status --json` (attend
  `{"loggedIn":true,…}` — le shim répond un JSON fixe) et `claude --version`.
- **Token MCP** : hfq exporte `HFQ_ALFRED_MCP_TOKEN` dans l'env du fils —
  frais à chaque spawn, c'est lui qui authentifie le MCP plateforme.
- **Validation au démarrage** : hfq parse l'événement `system/init` du
  stream-json et exige des outils `mcp__turningtrade__*` non vides + le
  serveur MCP déclaré, sinon « cli-armee : 0 outil(s) et 0 serveur(s) MCP ».

## Installation — Linux

Prérequis : devin CLI installé et loggé (cf. `devin-dans-tt-agent.md` — le
wrapper `devin-acp.js` de TT Agent doit être en place, le shim s'en sert),
et `node` accessible dans `~/.local/bin`.

```
mkdir -p ~/.local/share/TurningTrade/alfred-shim
cp settings/alfred-shim/claude         ~/.local/bin/claude
cp settings/alfred-shim/claude-devin.js ~/.local/share/TurningTrade/alfred-shim/
chmod +x ~/.local/bin/claude
```

## Installation — Windows

Sous Windows, hfq spawn `claude` via CreateProcess : un script `.cmd`/`.bat`
ne suffit pas — il faut un vrai PE. `claude.go` est ce lanceur : il répond
aux sondes (`auth status`, `--version`), épingle `DEVIN_ACP_MODEL` et relaie
au traducteur node avec stdin/stdout/stderr intacts.

```
cd settings\alfred-shim
powershell -ExecutionPolicy Bypass -File install-windows.ps1
```

Le script vérifie les prérequis (wrapper + credentials devin), compile
`claude.exe` via Go (ou prend le binaire posé à côté avec `-SkipBuild`),
copie dans `%USERPROFILE%\bin` + `%LOCALAPPDATA%\TurningTrade\alfred-shim\`,
ajoute le dossier au PATH utilisateur si besoin et valide les sondes.
Idempotent.

À la main, sans le script :

```
go build -o claude.exe claude.go
mkdir "%LOCALAPPDATA%\TurningTrade\alfred-shim\cwd-vide"
copy claude.exe       "%USERPROFILE%\bin\claude.exe"          :: dossier dans le PATH
copy claude-devin.js  "%LOCALAPPDATA%\TurningTrade\alfred-shim\"
```

`claude-devin.js` est cross-platform : il base ses chemins sur
`%LOCALAPPDATA%\TurningTrade` sous Windows, `~/.local/share/TurningTrade`
sous Linux. `node` est celui embarqué par TT Agent
(`payload\tt-agent\node\node.exe`) — rien à installer.

En dev, après modif du repo : `powershell -ExecutionPolicy Bypass -File
settings\alfred-shim\sync-local.ps1` recopie `claude-devin.js` (et
`claude.exe` si présent) vers l'install — actif au message suivant, le
fichier est relu à chaque spawn par hfq.

Testé : les sondes répondent, et `echo "…" | claude.exe -p --output-format
stream-json …` produit une réponse devin complète (~5 s). Validé end-to-end
dans le Terminal : hfq détecte « Claude Code » (installé + connecté), ALFRED
répond via devin (~7 s/message, 142 outils MCP vus avec le token hfq).

Rouvrir le panneau « IA et agents › Connexion » : Claude Code apparaît
installé et connecté (compte `devin@shim.local`). ALFRED est alors utilisable.

## Fonctionnement du shim

`~/.local/bin/claude` (bash) : répond aux sondes `auth status` / `--version`,
tout le reste part au traducteur node.

`claude-devin.js` :
1. lit le prompt sur stdin ;
2. interroge le MCP plateforme avec le token d'env (`initialize` +
   `tools/list`) et émet `system/init` avec les vrais noms d'outils
   `mcp__turningtrade__*` (~85) + `mcp_servers: connected` ;
3. spawn le wrapper `devin-acp.js`, handshake ACP `initialize` →
   `session/new` (avec les serveurs MCP en paramètre) → `session/prompt`
   (system-prompt ALFRED + texte opérateur concaténés) ;
4. accumule les chunks `session/update` et ré-émet en fin de turn un
   événement `assistant` + `result` au format stream-json de claude.

Log : `/tmp/claude-devin-shim.log` (Windows : `%TEMP%`). Latence constatée :
~5-10 s par message simple (spawn devin + session + inférence), ~30-60 s et
plus dès que devin appelle des outils MCP (bougies, scans). Le shim abandonne
à 5 min — au-delà, ALFRED affiche « Claude Code n'a pas pu répondre » et
retente avec l'historique ré-injecté dans le prompt.

## Limites

- Hack non supporté : une maj de la plateforme qui change la détection ou
  le stream-json cassera le shim — le ré-écrire en suivant le même espionnage.
- Chaque message = une session devin neuve (multi-tours porté par le texte
  re-formaté, pas par la mémoire devin).
- Le modèle est le défaut devin ; épingler via `DEVIN_ACP_MODEL` dans le
  dispatcher bash si besoin.
- `total_cost_usd: 0` et usage à 0 : l'onglet Coûts d'ALFRED ne verra rien
  (les coûts devin ne sont pas exposés par ACP de cette façon).
