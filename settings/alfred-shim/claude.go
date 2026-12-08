// Shim Claude Code -> Devin, pour ALFRED (TurningTrade) — version Windows.
//
// Répond aux sondes de détection (auth status, --version) comme le shim
// bash, puis relaie tout le reste au traducteur node claude-devin.js
// (stdin/stdout/stderr passent tels quels — hfq écrit le prompt sur stdin).
//
// Build : go build -o claude.exe claude.go
// Install : poser claude.exe dans un dossier du PATH (ex. %USERPROFILE%\bin).
package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

func main() {
	args := os.Args[1:]

	// Sondes de détection hfq : `claude auth status [--json]`
	if len(args) >= 2 && args[0] == "auth" && args[1] == "status" {
		fmt.Println(`{"loggedIn":true,"email":"devin@shim.local","subscriptionType":"pro","authMethod":"oauth","apiProvider":"firstParty"}`)
		return
	}
	for _, a := range args {
		if a == "--version" || a == "-v" || a == "version" {
			fmt.Println("2.0.32 (Claude Code)")
			return
		}
	}

	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		home, _ := os.UserHomeDir()
		local = filepath.Join(home, "AppData", "Local")
	}
	js := filepath.Join(local, "TurningTrade", "alfred-shim", "claude-devin.js")
	node := filepath.Join(local, "TurningTrade Terminal", "payload", "tt-agent", "node", "node.exe")
	if _, err := os.Stat(node); err != nil {
		node = "node" // secours : node résolu via PATH
	}

	cmd := exec.Command(node, append([]string{js}, args...)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	// Modèle devin épinglé ici (hérité par le wrapper ACP).
	cmd.Env = append(os.Environ(), "DEVIN_ACP_MODEL=swe-2-high")
	if err := cmd.Run(); err != nil {
		if ee, ok := err.(*exec.ExitError); ok {
			os.Exit(ee.ExitCode())
		}
		os.Exit(1)
	}
}
