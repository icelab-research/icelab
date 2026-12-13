#include <icelab/icelab.hpp>

int main() {
    const icelab::IceLabMedia client("test-key");
    icelab::IngestRequest request;
    request.url = "https://example.com/video.mp4";
    const auto body = icelab::to_json(request);
    const auto error = icelab::IceLabMediaError::network("offline");

    const auto page = nlohmann::json{
        {"page", 1}, {"limit", 20}, {"total", 42}, {"next_page_token", "tok_2"}
    }.get<icelab::PageInfo>();
    if (!page.next_page_token || *page.next_page_token != "tok_2" || !page.has_more) return 1;

    const auto asset = nlohmann::json{
        {"asset_id", "a1"},
        {"status", "ready"},
        {"media_type", "video"},
        {"source_type", "upload"},
        {"duration_ms", 12500},
        {"thumbnail_url", "https://cdn.example/thumb.jpg"},
        {"thumbnail_status", "ready"},
        {"hls_url", "https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8"},
        {"hls_expires_at", "2026-12-09T06:00:00Z"},
        {"types", {"video", "transcript"}},
        {"metadata", {{"camera", "front"}}}
    }.get<icelab::Asset>();
    if (asset.types.size() != 2 || asset.types[0] != icelab::SearchType::Video ||
        asset.types[1] != icelab::SearchType::Transcript ||
        asset.media_type != "video" || asset.source_type != "upload" ||
        asset.duration_ms != 12500 || asset.thumbnail_url != "https://cdn.example/thumb.jpg" ||
        asset.thumbnail_status != "ready" ||
        asset.hls_url != "https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8" ||
        asset.hls_expires_at != "2026-12-09T06:00:00Z" ||
        asset.custom_metadata != nlohmann::json{{"camera", "front"}} ||
        asset.metadata.at("asset_id") != "a1") {
        return 1;
    }

    const auto hit = nlohmann::json{
        {"document_id", "doc_1"},
        {"index", "footage"},
        {"model", "v2"},
        {"playback_url", "https://cdn.example/play.mp4"},
        {"hls_url", "https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8"},
        {"thumbnail_url", "https://cdn.example/hit.jpg"},
        {"metadata", {{"tag", "demo"}}}
    }.get<icelab::SearchResult>();
    if (hit.index != "footage" || hit.model != "v2" ||
        hit.playback_url != "https://cdn.example/play.mp4" ||
        hit.clip_url != "https://cdn.example/play.mp4" ||
        hit.hls_url != "https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8" ||
        hit.thumbnail_url != "https://cdn.example/hit.jpg" ||
        hit.custom_metadata != nlohmann::json{{"tag", "demo"}} ||
        hit.metadata.at("document_id") != "doc_1") {
        return 1;
    }

    const auto legacy_hit = nlohmann::json{
        {"document_id", "doc_2"},
        {"clip_id", "clip_9"},
        {"clip_url", "https://cdn.example/legacy.mp4"}
    }.get<icelab::SearchResult>();
    if (legacy_hit.playback_url != "https://cdn.example/legacy.mp4" ||
        legacy_hit.metadata.at("clip_id") != "clip_9" ||
        legacy_hit.metadata.at("document_id") != "doc_2" ||
        asset.metadata.at("asset_id") != "a1") {
        return 1;
    }

    // decoding into a reused object must not keep the previous custom metadata.
    auto reused = hit;
    nlohmann::json{{"document_id", "doc_3"}}.get_to(reused);
    if (reused.index || reused.model || !reused.custom_metadata.is_null()) {
        return 1;
    }

    return body.at("url") == request.url && error.code == "network_error" ? 0 : 1;
}
