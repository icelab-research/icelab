package icelab

import (
	"encoding/json"
	"testing"
)

func TestIngestRequestMarshalJSONPreservesLegacyFields(t *testing.T) {
	request := IngestRequest{
		Source:    "url",
		URL:       "https://example.com/video.mp4",
		MediaType: "video",
	}

	payload, err := json.Marshal(request)
	if err != nil {
		t.Fatalf("marshal ingest request: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("decode ingest request: %v", err)
	}

	if decoded["asset_id"] != compatibilityAssetID(request.URL) {
		t.Fatalf("asset_id = %v, want compatibility id", decoded["asset_id"])
	}
	if decoded["media_kind"] != request.MediaType {
		t.Fatalf("media_kind = %v, want %q", decoded["media_kind"], request.MediaType)
	}
	if _, exists := decoded["media_type"]; exists {
		t.Fatal("legacy media_type must not be sent on the wire")
	}
}

func TestAssetUnmarshalPreservesArbitraryMetadata(t *testing.T) {
	data := []byte(`{
		"asset_id":"asset-1",
		"media_type":"audio",
		"source_type":"upload",
		"types":[],
		"status":"ready",
		"metadata":{"title":"call","score":0.9,"nested":{"source":"crm"}},
		"created_at":"2026-11-05T00:00:00Z",
		"updated_at":"2026-11-05T00:00:00Z"
	}`)

	var asset Asset
	if err := json.Unmarshal(data, &asset); err != nil {
		t.Fatalf("decode asset: %v", err)
	}
	if asset.Metadata["title"] != "call" {
		t.Fatalf("legacy title = %q", asset.Metadata["title"])
	}
	if asset.MetadataValues["score"] != 0.9 {
		t.Fatalf("raw score = %v", asset.MetadataValues["score"])
	}
}

func TestSearchRequestMarshalJSONSupportsCompositeAndImageOnly(t *testing.T) {
	composite, err := json.Marshal(SearchRequest{
		Query:    "person holding this mug",
		ImageB64: "aGVsbG8=",
	})
	if err != nil {
		t.Fatalf("marshal composite search request: %v", err)
	}
	var compositeMap map[string]any
	if err := json.Unmarshal(composite, &compositeMap); err != nil {
		t.Fatalf("decode composite search request: %v", err)
	}
	if compositeMap["query"] != "person holding this mug" || compositeMap["image_b64"] != "aGVsbG8=" {
		t.Fatalf("unexpected composite payload: %v", compositeMap)
	}
	if _, exists := compositeMap["image_url"]; exists {
		t.Fatal("unset image_url must be omitted")
	}

	imageOnly, err := json.Marshal(SearchRequest{
		ImageURL: "https://example.com/ref.jpg",
	})
	if err != nil {
		t.Fatalf("marshal image-only search request: %v", err)
	}
	var imageOnlyMap map[string]any
	if err := json.Unmarshal(imageOnly, &imageOnlyMap); err != nil {
		t.Fatalf("decode image-only search request: %v", err)
	}
	if imageOnlyMap["image_url"] != "https://example.com/ref.jpg" {
		t.Fatalf("unexpected image-only payload: %v", imageOnlyMap)
	}
	if _, exists := imageOnlyMap["query"]; exists {
		t.Fatal("empty query must be omitted for image-only search")
	}
}

func TestSearchResultPreservesIndexAndModel(t *testing.T) {
	var response SearchResponse
	if err := json.Unmarshal([]byte(`{"results":[{"index":"footage","model":"v2"},{"match_type":"transcript"}]}`), &response); err != nil {
		t.Fatal(err)
	}
	if len(response.Results) != 2 {
		t.Fatalf("got %d results, want 2", len(response.Results))
	}
	if hit := response.Results[0]; hit.Index != "footage" || hit.Model != "v2" {
		t.Fatalf("missing search metadata: %+v", hit)
	}
	if hit := response.Results[1]; hit.Index != "" || hit.Model != "" {
		t.Fatalf("unexpected search metadata: %+v", hit)
	}
}
