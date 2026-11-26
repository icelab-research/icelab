package icelab_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	legacy "github.com/icelab-research/icelab/go"
	"github.com/icelab-research/icelab/go/icelab"
)

func TestClientAcceptsLegacyTypes(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Error("missing API authentication")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"task_id":"task-1","asset_id":"asset-1"}`))
	}))
	defer server.Close()

	var client *legacy.Client = icelab.NewWithHTTPClient(server.URL, "test-key", server.Client())
	response, err := client.Ingest(context.Background(), icelab.IngestRequest{Source: "url", URL: "https://example.com/video.mp4"})
	if err != nil {
		t.Fatal(err)
	}
	if response.TaskID != "task-1" {
		t.Fatalf("expected task-1, got %q", response.TaskID)
	}
	var _ legacy.TaskStatus = icelab.TaskStatusReady
}
