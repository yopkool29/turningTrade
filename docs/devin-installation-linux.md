# Devin partout dans TurningTrade — installation Linux

Deux intégrations, deux mécanismes différents :

| Cible | Mécanisme | Fichiers |
|---|---|---|
| **TT Agent** (la salle, port 9199) | `customAcp` natif + wrapper ACP | `~/.local/share/TurningTrade/tt-agent/devin-acp.js` |
| **ALFRED** (port 8765) | faux binaire `claude` sur le PATH | `~/.local/bin/claude` + `~/.local/share/TurningTrade/alfred-shim/claude-devin.js` |

Sources dans ce dépôt : `settings/devin-acp.js`, `settings/alfred-shim/`.
Docs détaillées : `devin-dans-tt-agent.md` (protocole ACP), `devin-dans-alfred.md`
(protocole claude print-mode capturé).

## 0. Prérequis

```bash
# devin CLI + login OAuth (écrit ~/.local/share/devin/credentials.toml)
devin version          # ex. 3000.16.16
devin auth login       # si pas déjà fait

# node dans le PATH du service tt-agent — le service cherche
# ~/.local/bin mais node peut n'exister que via nvm :
mkdir -p ~/.local/bin
ln -sf ~/.nvm/versions/node/v20.19.2/bin/node ~/.local/bin/node
# (adapter le chemin : node -v && which node)
```

## 1. TT Agent

### 1.1 Le wrapper

```bash
cp settings/devin-acp.js ~/.local/share/TurningTrade/tt-agent/devin-acp.js
chmod +x ~/.local/share/TurningTrade/tt-agent/devin-acp.js
```

Adaptations Linux déjà faites dans la version déployée : `devin` résolu via
le PATH avant `devin.exe`, et `~/.local/share/devin/credentials.toml` avant
`%APPDATA%`.

Le wrapper shimme le JSON-RPC (voir `devin-dans-tt-agent.md`) : injection de
`authenticate` (clé lue dans credentials.toml), `session/set_mode` (bypass)
et `session/set_config_option` (modèle via `DEVIN_ACP_MODEL`) après chaque
création de session.

### 1.2 config.json

`~/.local/share/TurningTrade/tt-agent/config.json` — merger (PAS écraser) :

```jsonc
{
  // ... contenu existant conservé ...
  "instances": {
    "devin": {
      "driver": "customAcp",
      "displayName": "Devin",
      "config": { "cli": "/home/<utilisateur>/.local/share/TurningTrade/tt-agent/devin-acp.js" },
      "environment": { "DEVIN_ACP_MODEL": "swe-2-high" }
    }
    // ... les 13 autres moteurs de la flotte si souhaité ...
  },
  "defaultModelSelection": { "instanceId": "devin", "model": "agent-default" }
}
```

Toujours faire un backup avant : `cp config.json config.json.bak-avant-devin`.

### 1.3 Recharger à chaud (sans restart)

Le token owner est dans le fichier lease (pas dans le HTML) :

```bash
TOKEN=$(python3 -c "import json; print(json.load(open('$HOME/.local/share/TurningTrade/tt-agent/openmausbot-server.lease'))['token'])")

curl -X PATCH http://127.0.0.1:9199/api/config \
  -H "Content-Type: application/json" \
  -H "x-openmausbot-desktop-owner: $TOKEN" \
  -d @config.json   # ou juste le diff selon l'API

# vérifier :
curl -s http://127.0.0.1:9199/api/instances -H "x-openmausbot-desktop-owner: $TOKEN" \
  | python3 -m json.tool | grep -A3 '"devin"'
# attendu : state "available", authenticated: true
```

### 1.4 Basculer les bots existants

Le défaut ne touche pas les bots existants — chacun a sa `modelSelection`
dans `bots.json`. Bascule en masse via l'API (boucle sur
`GET /api/bots` → `PATCH /api/bots/<id>` avec
`modelSelection: {instanceId:"devin", model:"agent-default"}`), ou
individuellement dans l'UI.

## 2. ALFRED

ALFRED n'a pas d'entrée custom : il spawn un binaire du catalogue sur le
PATH. On pose un faux `claude`. Protocole capturé dans
`devin-dans-alfred.md`.

```bash
mkdir -p ~/.local/share/TurningTrade/alfred-shim
cp settings/alfred-shim/claude          ~/.local/bin/claude
cp settings/alfred-shim/claude-devin.js ~/.local/share/TurningTrade/alfred-shim/
chmod +x ~/.local/bin/claude
```

Le dispatcher bash répond aux sondes (`auth status` → JSON fixe,
`--version`) et délègue tout le reste au traducteur node : lecture du prompt
sur stdin, découverte live des outils MCP (token frais dans
`HFQ_ALFRED_MCP_TOKEN`, ~85 outils), session devin via le wrapper ACP,
ré-émission en stream-json claude avec `stream_event` partiels (sinon
l'UI reste sur « … » pendant toute la génération).

**Modèle** : éditer `export DEVIN_ACP_MODEL=""` dans `~/.local/bin/claude`
(vide = défaut devin ; ex. `swe-2-high`, `adaptive`…).

Vérification : panneau « IA et agents › Connexion » → Claude Code doit
afficher installé + connecté (compte `devin@shim.local`). Test direct :

```bash
curl -sN -X POST http://127.0.0.1:8765/api/ai/chat \
  -H "Content-Type: application/json" -H "X-HFQ-Client: 1" \
  -d '{"messages":[{"role":"user","content":"dis bonjour"}],"langue":"fr","role":"test","portee":"lecture"}'
# attendu : events "texte" progressifs puis "final"
```

## 3. Logs & dépannage

| Où | Quoi |
|---|---|
| `/tmp/claude-devin-shim.log` | shim ALFRED : spawn, stdin, outils MCP, session, stopReason |
| `erreur "sans-moteur"` | moteur pas sélectionné → rouvrir le panneau Connexion |
| `erreur "cli-armee"` | init sans outils MCP → le fetch `tools/list` a échoué (token ?) |
| réponses lentes | ~1,3 s spawn + 8-12 s inférence cloud devin — normal ; accélérer via `DEVIN_ACP_MODEL` plus léger |
| ALFRED silencieux | chunks non streamés → vérifier que `streamDelta` est bien dans claude-devin.js |
| `devin` unavailable | `node` cassé (symlink nvm ?) ou clé expirée → `devin auth login` |

## 4. Fragilités connues

- `~/.local/bin/node` pointe vers nvm `v20.19.2` — si la version disparaît
  (maj nvm), recréer le symlink vers la nouvelle.
- Le shim ALFRED mime claude : une maj plateforme qui change la détection
  (`auth status`, validation du `system/init`, stream-json) le cassera —
  re-espionner avec un shim qui log argv/stdin/env (méthode dans
  `devin-dans-alfred.md`).
- Token owner TT Agent regénéré à chaque démarrage du serveur — le relire
  dans le lease à chaque fois.
- Hack non supporté des deux côtés : ne pas ouvrir de ticket chez
  TurningTrade en citant ces fichiers.
