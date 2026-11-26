// env-driven config — fails fast on missing required vars.
package config

import (
	"fmt"
	"os"
	"strings"

	"github.com/joho/godotenv"
)

type Config struct {
	APIKey         string
	BaseURL        string
	SampleMediaURL string
}

// Load reads configuration from environment variables and validates required values.
// It attempts to load a `.env` file (ignored if missing), requires `ICELAB_API_KEY`
// (returns an error if empty), uses `ICELAB_BASE_URL` with a default of
// `https://api.raidzero.icu` when unset, and captures `SAMPLE_MEDIA_URL` if present.
func Load() (*Config, error) {
	// load .env if present — optional, never required
	_ = godotenv.Load()

	apiKey := strings.TrimSpace(os.Getenv("ICELAB_API_KEY"))
	if apiKey == "" {
		return nil, fmt.Errorf("required env var missing: ICELAB_API_KEY")
	}

	baseURL := strings.TrimSpace(os.Getenv("ICELAB_BASE_URL"))
	if baseURL == "" {
		baseURL = "https://api.raidzero.icu"
	}

	return &Config{
		APIKey:         apiKey,
		BaseURL:        baseURL,
		SampleMediaURL: strings.TrimSpace(os.Getenv("SAMPLE_MEDIA_URL")),
	}, nil
}
