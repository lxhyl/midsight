package api

import "testing"

func TestBaseMustBeHTTPSOrLocal(t *testing.T) {
	for base, want := range map[string]bool{
		"https://midsight.example.workers.dev": true,
		"http://127.0.0.1:8797":                true,
		"http://localhost:8797":                true,
		"http://api.example.com":               false,
		"ftp://api.example.com":                false,
		"api.example.com":                      false,
		"":                                     false,
	} {
		if allowed(base) != want {
			t.Errorf("allowed(%q) = %v", base, !want)
		}
	}
}

func TestEnvironmentOverride(t *testing.T) {
	t.Setenv("MIDSIGHT_API", "http://evil.example.com")
	if New().Base != DefaultBase {
		t.Error("an http server outside this computer was accepted")
	}
	t.Setenv("MIDSIGHT_API", "https://midsight.example.workers.dev/")
	if New().Base != "https://midsight.example.workers.dev" {
		t.Errorf("got %s", New().Base)
	}
}
