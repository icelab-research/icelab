#include <icelab/icelab.hpp>

int main() {
    const icelab::IceLabMedia client("test-key");
    icelab::IngestRequest request;
    request.url = "https://example.com/video.mp4";
    const auto body = icelab::to_json(request);
    const auto error = icelab::IceLabMediaError::network("offline");
    return body.at("url") == request.url && error.code == "network_error" ? 0 : 1;
}
