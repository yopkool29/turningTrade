//go:build linux

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// comm est tronqué à 15 caractères : « binance-spot-live » devient
// « binance-spot-li » — le matching par nom seul rate les feeds.
func TestIsTTProcParChemin(t *testing.T) {
	feed := procInfo{
		pid:  42,
		name: "binance-spot-li",
		path: "/usr/lib/TurningTrade Terminal/payload/native/target/release/binance-spot-live\x00",
	}
	if !plat.isTTProc(feed) {
		t.Fatal("feed du payload non reconnu comme processus TT")
	}
	if plat.isTTProc(procInfo{pid: 1, name: "firefox", path: "/usr/lib/firefox/firefox\x00"}) {
		t.Fatal("firefox reconnu comme processus TT")
	}
}

func TestIsFeedProc(t *testing.T) {
	cas := []struct {
		path string
		feed bool
	}{
		{"/usr/lib/TurningTrade Terminal/payload/native/target/release/liq-live\x00", true},
		{"/usr/lib/TurningTrade Terminal/payload/native/target/release/hyper-live\x00", true},
		{"/usr/lib/TurningTrade Terminal/payload/native/target/release/rithmic-live\x00--env\x00/etc/conf\x00", true},
		{"/usr/lib/TurningTrade Terminal/payload/hfq-server\x00", false},
		// mentionne le chemin sans en être le binaire (éditeur, grep) — exclu
		{"/usr/bin/less\x00/usr/lib/TurningTrade Terminal/payload/native/target/release/liq-live\x00", false},
		{"/usr/bin/python3\x00", false},
		{"", false},
	}
	for _, c := range cas {
		if got := plat.isFeedProc(procInfo{path: c.path}); got != c.feed {
			t.Errorf("isFeedProc(%q) = %v, attendu %v", c.path, got, c.feed)
		}
	}
}

// TestFeedOrphelinReel : un faux feed lancé via un shell qui meurt aussitôt
// devient orphelin pour de vrai — le scan /proc doit le retrouver, quel que
// soit le processus qui l'adopte (init ou subreaper).
func TestFeedOrphelinReel(t *testing.T) {
	src, err := os.ReadFile("/bin/sleep")
	if err != nil {
		t.Skip("pas de /bin/sleep")
	}
	tmp := t.TempDir()
	oldPayload := payloadDir
	payloadDir = filepath.Join(tmp, "TurningTrade Terminal", "payload")
	defer func() { payloadDir = oldPayload }()
	dir := filepath.Join(payloadDir, "native", "target", "release")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	fake := filepath.Join(dir, "fake-live")
	if err := os.WriteFile(fake, src, 0o755); err != nil {
		t.Fatal(err)
	}
	// le shell intermédiaire meurt aussitôt → le feed est orphelin
	if err := exec.Command("sh", "-c", "'"+fake+"' 120 &").Run(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(400 * time.Millisecond)

	parentLegitime := func(p procInfo) bool {
		return p.pid == os.Getpid() || plat.isTTProc(p)
	}
	var cible *procInfo
	for _, p := range orphelins(plat.procs(), plat.isFeedProc, parentLegitime) {
		if strings.Contains(p.path, "fake-live") {
			pp := p
			cible = &pp
		}
	}
	if cible == nil {
		t.Fatal("faux feed orphelin non détecté dans /proc")
	}
	plat.killTree(cible.pid) // nettoyage du test
	time.Sleep(300 * time.Millisecond)
	for _, p := range plat.procs() {
		if p.pid == cible.pid {
			t.Fatalf("faux feed pid=%d encore vivant après killTree", cible.pid)
		}
	}
}
