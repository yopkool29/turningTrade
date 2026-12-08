#!/usr/bin/env node
// Traducteur claude-print-mode → devin ACP, pour ALFRED (TurningTrade).
// Cross-platform : Linux (~/.local/share) et Windows (%LOCALAPPDATA%).
//
// hfq-server spawn `claude -p --output-format stream-json …` et écrit le
// prompt sur stdin (texte brut "Opérateur : …"). Ici on relaye vers devin
// via le wrapper ACP (auth injectée) et on ré-émet un stream-json compatible.
const { spawn } = require("node:child_process");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOME = os.homedir();
const BASE = process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local"), "TurningTrade")
    : path.join(HOME, ".local", "share", "TurningTrade");
const WRAPPER = path.join(BASE, "tt-agent", "devin-acp.js");
const CWD_VIDE = path.join(BASE, "alfred-shim", "cwd-vide");
const NODE = process.execPath;
const LOG = path.join(os.tmpdir(), "claude-devin-shim.log");
const log = (s) => { try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${s}\n`); } catch {} };

// ---- parse argv ------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : "";
};
const systemPrompt = opt("--system-prompt");
const mcpConfigRaw = opt("--mcp-config");
const sessionId = "shim-" + Math.random().toString(16).slice(2, 10);
const started = Date.now();

log(`spawn argv(${argv.length})`);

// ---- stdin : le prompt -----------------------------------------------------
let stdinData = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (stdinData += d));
process.stdin.on("end", () => main().catch((e) => { log(`FATAL ${e.stack || e}`); process.exit(1); }));
process.stdin.resume();

// ---- sortie stream-json façon claude ---------------------------------------
// Enveloppe complète comme le vrai CLI (uuid/timestamp/cwd sur chaque event).
const uuid = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
});
const out = (obj) => process.stdout.write(JSON.stringify({
    uuid: uuid(), timestamp: new Date().toISOString(), cwd: process.cwd(), ...obj,
}) + "\n");
function emitInit(tools, mcpServers) {
    out({
        type: "system", subtype: "init", session_id: sessionId,
        cwd: process.cwd(), tools, mcp_servers: mcpServers, model: "opus",
        permissionMode: "manual", apiKeySource: "oauth",
    });
}
let msgSeq = 0;
function emitAssistantBlocks(content, reason) {
    out({
        type: "assistant", session_id: sessionId, parent_tool_use_id: null,
        requestId: "req_" + sessionId + "_" + msgSeq, userType: "external", isApiErrorMessage: false,
        message: {
            id: "msg_" + sessionId + "_" + msgSeq, type: "message", role: "assistant",
            model: "opus", content,
            stop_reason: reason, stop_sequence: null,
            usage: {
                input_tokens: 0, output_tokens: 0,
                cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
                service_tier: "standard",
            },
        },
    });
}
function emitStreamEvent(event) {
    out({ type: "stream_event", event, session_id: sessionId, parent_tool_use_id: null });
}
// Format claude : chaque message assistant est une suite de content_blocks ;
// stop_reason "tool_use" quand il s'arrete sur un appel d'outil (event
// assistant dedie + user/tool_result derriere), "end_turn" pour le final.
let msgOpen = false;
let textOpen = false;
let blockIdx = -1;
let curBlocks = [];
function msgStart() {
    if (msgOpen) return;
    msgOpen = true;
    blockIdx = -1;
    emitStreamEvent({ type: "message_start", message: { id: "msg_" + sessionId + "_" + msgSeq, type: "message", role: "assistant", model: "opus", content: [], stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } } });
}
function textEnd() {
    if (!textOpen) return;
    textOpen = false;
    emitStreamEvent({ type: "content_block_stop", index: blockIdx });
}
function msgStop(reason) {
    if (!msgOpen) return;
    msgOpen = false;
    textEnd();
    emitStreamEvent({ type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: 0 } });
    emitStreamEvent({ type: "message_stop" });
    if (curBlocks.length) emitAssistantBlocks(curBlocks, reason);
    curBlocks = [];
    msgSeq++;
}
function pushText(text) {
    const last = curBlocks[curBlocks.length - 1];
    if (last?.type === "text") last.text += text;
    else curBlocks.push({ type: "text", text });
}
function streamDelta(text) {
    if (!text) return;
    msgStart();
    if (!textOpen) {
        textOpen = true;
        emitStreamEvent({ type: "content_block_start", index: ++blockIdx, content_block: { type: "text", text: "" } });
    }
    pushText(text);
    emitStreamEvent({ type: "content_block_delta", index: blockIdx, delta: { type: "text_delta", text } });
}
// Appel d'outil : bloc tool_use dans le message courant, qui se clot
// ensuite (stop_reason "tool_use") comme dans le vrai flux claude.
function toolUse(id, name, input) {
    msgStart();
    textEnd();
    const idx = ++blockIdx;
    emitStreamEvent({ type: "content_block_start", index: idx, content_block: { type: "tool_use", id, name, input: {} } });
    emitStreamEvent({ type: "content_block_delta", index: idx, delta: { type: "input_json_delta", partial_json: JSON.stringify(input ?? {}) } });
    emitStreamEvent({ type: "content_block_stop", index: idx });
    curBlocks.push({ type: "tool_use", id, name, input: input ?? {} });
    msgStop("tool_use");
}
function toolResult(id, output, isErr) {
    let c = output;
    if (typeof c !== "string") { try { c = JSON.stringify(c); } catch { c = String(c); } }
    if (c && c.length > 4000) c = c.slice(0, 4000) + "…";
    out({
        type: "user", session_id: sessionId, parent_tool_use_id: null, tool_use_result: c || "",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: c || "", is_error: !!isErr }] },
    });
}
const toolIds = new Map();
function toolId(raw) {
    if (!toolIds.has(raw)) toolIds.set(raw, "toolu_" + String(toolIds.size + 1).padStart(3, "0"));
    return toolIds.get(raw);
}
// N'emet un tool_result que pour un tool_use deja relaye (les outils
// internes devin sont filtres a l'appel — pas de result orphelin).
function resultSiRelaye(raw, output, isErr) {
    if (!toolIds.has(raw)) return;
    toolResult(toolIds.get(raw), output, isErr);
}
// Titre ACP "Calling <outil> from <serveur>" pour les appels MCP ; les
// autres titres sont des outils internes devin (search/read/exec) qu'on
// ne relaie pas — hfq n'autorise que mcp__turningtrade__*.
function nomOutilMcp(title) {
    const m = /^Calling (\S+) from (\S+)\s*$/.exec(String(title || ""));
    return m ? `mcp__${m[2]}__${m[1]}` : null;
}
function streamStop() {
    msgStop("end_turn");
}
function emitResult(text, isErr) {
    out({
        type: "result", subtype: isErr ? "error" : "success", is_error: !!isErr,
        duration_ms: Date.now() - started, duration_api_ms: Date.now() - started, num_turns: 1,
        result: text, session_id: sessionId, total_cost_usd: 0,
        stop_reason: "end_turn", permission_denials: [],
        usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    });
}

// ---- MCP : config hfq + token d'env ----------------------------------------
function mcpConf() {
    try {
        const cfg = JSON.parse(mcpConfigRaw.replace(/\$\{(\w+)\}/g, (_, n) => process.env[n] ?? ""));
        const tt = cfg.mcpServers?.turningtrade;
        if (tt?.url) {
            const auth = tt.headers?.Authorization ?? "";
            return { url: tt.url, auth };
        }
    } catch (e) { log(`mcp parse: ${e.message}`); }
    return null;
}
function acpMcpServers(conf) {
    if (!conf) return [];
    const headers = conf.auth ? [{ name: "Authorization", value: conf.auth }] : [];
    return [{ type: "http", name: "turningtrade", url: conf.url, headers }];
}

// Liste live des outils MCP (le token d'env est frais à l'instant du spawn).
function mcpPost(conf, method, params, id) {
    return new Promise((resolve) => {
        try {
            const u = new URL(conf.url);
            const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
            const req = http.request({
                hostname: u.hostname, port: u.port, path: u.pathname, method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(conf.auth ? { Authorization: conf.auth } : {}),
                },
                timeout: 4000,
            }, (res) => {
                let data = "";
                res.on("data", (c) => (data += c));
                res.on("end", () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
            });
            req.on("error", () => resolve(null));
            req.on("timeout", () => { req.destroy(); resolve(null); });
            req.end(body);
        } catch { resolve(null); }
    });
}
async function listeOutilsMcp(conf) {
    if (!conf) return { tools: [], servers: [] };
    const init = await mcpPost(conf, "initialize", {
        protocolVersion: "2024-11-05", capabilities: {},
        clientInfo: { name: "alfred-shim", version: "1" },
    }, 1);
    if (!init?.result) { log("mcp init KO"); return { tools: [], servers: [] }; }
    const list = await mcpPost(conf, "tools/list", {}, 2);
    const names = (list?.result?.tools ?? []).map((t) => "mcp__turningtrade__" + t.name);
    log(`mcp: ${names.length} outils vus`);
    return { tools: names, servers: [{ name: "turningtrade", status: "connected" }] };
}

// ---- driver ACP ------------------------------------------------------------
async function main() {
    const promptText = stdinData.trim();
    log(`stdin ${stdinData.length}o: ${JSON.stringify(promptText.slice(0, 80))}`);
    const conf = mcpConf();
    const { tools, servers } = await listeOutilsMcp(conf);
    emitInit(tools, servers);
    if (!promptText) { emitResult("", false); process.exit(0); }

    try { fs.mkdirSync(CWD_VIDE, { recursive: true }); } catch {}

    const child = spawn(NODE, [WRAPPER], { stdio: ["pipe", "pipe", "pipe"] });
    child.stderr.on("data", () => {});
    child.on("error", (e) => log(`spawn err ${e.message}`));
    const killChild = () => { try { child.kill("SIGKILL"); } catch {} };
    // hfq peut nous tuer (timeout interne) → propager à l'enfant
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"])
        process.on(sig, () => { killChild(); process.exit(1); });
    process.on("exit", killChild);
    // timeout global : les appels d'outils MCP (bougies, scans…) peuvent
    // dépasser 90 s facilement — hfq attend et retente derrière.
    const TIMEOUT_MS = 300000;
    const timeout = setTimeout(() => {
        log(`TIMEOUT ${TIMEOUT_MS / 1000}s — abandon`);
        killChild();
        streamStop();
        emitResult("Delai depasse : le moteur n'a pas repondu a temps.", true);
        process.exit(1);
    }, TIMEOUT_MS);

    let buf = "";
    const pending = new Map();
    let textAcc = "";
    child.stdout.on("data", (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line) continue;
            let msg;
            try { msg = JSON.parse(line); } catch { continue; }
            if (msg.method === "session/update") {
                const u = msg.params?.update;
                if (u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") {
                    textAcc += u.content.text;
                    streamDelta(u.content.text);
                    continue;
                }
                if (u?.sessionUpdate === "tool_call") {
                    const nom = nomOutilMcp(u.title);
                    if (!nom) { log(`outil interne: ${u.title}`); continue; }
                    log(`outil: ${nom}`);
                    toolUse(toolId(u.toolCallId), nom, u.rawInput);
                    continue;
                }
                if (u?.sessionUpdate === "tool_call_update" && (u.status === "completed" || u.status === "failed")) {
                    resultSiRelaye(u.toolCallId, u.rawOutput ?? u.title, u.status === "failed");
                    continue;
                }
                continue;
            }
            if (msg.id !== undefined && pending.has(String(msg.id))) {
                pending.get(String(msg.id))(msg);
                pending.delete(String(msg.id));
            }
        }
    });
    let seq = 0;
    const send = (method, params) => new Promise((resolve) => {
        const id = "req-" + seq++;
        pending.set(id, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

    const gardeFou = "CONTEXTE : tu es un moteur de chat embarque dans un terminal de trading. " +
        "Reponds directement et brievement a l'operateur. " +
        "N'utilise JAMAIS d'outil shell, exec, terminal, fichier ou recherche locale — " +
        "ils ne fonctionnent pas ici et bloqueraient la reponse. " +
        "Les seuls outils autorises sont les outils MCP turningtrade, uniquement quand la question le demande.\n\n";
    const full = gardeFou + (systemPrompt ? systemPrompt + "\n\n" : "") + promptText;
    const init = await send("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "alfred-shim", version: "1.0" },
    });
    if (init.error) { log(`init err ${JSON.stringify(init.error)}`); killChild(); process.exit(1); }

    const sess = await send("session/new", { cwd: CWD_VIDE, mcpServers: acpMcpServers(conf) });
    if (sess.error) { log(`session err ${JSON.stringify(sess.error)}`); killChild(); process.exit(1); }
    const sid = sess.result.sessionId;
    log(`session ${sid}, prompt ${full.length}o`);

    const done = await send("session/prompt", {
        sessionId: sid, prompt: [{ type: "text", text: full }],
    });
    clearTimeout(timeout);
    log(`fin stopReason=${done.result?.stopReason ?? "?"} texte ${textAcc.length}o`);
    killChild();

    streamStop();
    emitResult(textAcc, done.error != null);
    process.exit(0);
}
