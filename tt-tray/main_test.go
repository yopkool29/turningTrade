package main

import "testing"

func TestOrphelins(t *testing.T) {
	estFeed := func(p procInfo) bool { return p.name == "feed" }
	estTT := func(p procInfo) bool { return p.name == "hfq-server" || p.name == "hfq-desktop" }
	procs := []procInfo{
		{pid: 1, ppid: 0, name: "init"},
		{pid: 50, ppid: 1, name: "systemd-user"}, // subreaper vivant, pas TT
		{pid: 100, ppid: 1, name: "hfq-server"},
		{pid: 200, ppid: 100, name: "feed"}, // fils légitime du serveur — protégé
		{pid: 300, ppid: 1, name: "feed"},   // rattaché à init — orphelin
		{pid: 400, ppid: 999, name: "feed"}, // parent mort absent du snapshot — orphelin
		{pid: 500, ppid: 50, name: "feed"},  // adopté par un subreaper — orphelin
		{pid: 600, ppid: 1, name: "autre"},  // orphelin mais pas une cible
	}
	var pids []int
	for _, p := range orphelins(procs, estFeed, estTT) {
		pids = append(pids, p.pid)
	}
	if len(pids) != 3 || pids[0] != 300 || pids[1] != 400 || pids[2] != 500 {
		t.Fatalf("orphelins = %v, attendu [300 400 500]", pids)
	}
}

func TestOrphelinsAucun(t *testing.T) {
	estFeed := func(p procInfo) bool { return p.name == "feed" }
	estTT := func(p procInfo) bool { return p.name == "hfq-server" }
	procs := []procInfo{
		{pid: 1, ppid: 0, name: "init"},
		{pid: 100, ppid: 1, name: "hfq-server"},
		{pid: 200, ppid: 100, name: "feed"}, // parent TT vivant
	}
	if got := orphelins(procs, estFeed, estTT); len(got) != 0 {
		t.Fatalf("orphelins = %v, attendu aucun (parent TT vivant)", got)
	}
}
