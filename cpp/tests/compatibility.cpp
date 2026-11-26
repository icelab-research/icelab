#include <icelab/icelab.hpp>
#include <raidzero/raidzero.hpp>
#include <type_traits>

static_assert(std::is_same_v<icelab::IceLabMedia, raidzero::RaidzeroMedia>);
static_assert(std::is_same_v<icelab::IceLabMediaError, raidzero::RaidzeroMediaError>);
static_assert(std::is_same_v<icelab::IceLabMediaException, raidzero::RaidzeroMediaException>);
static_assert(std::is_same_v<icelab::IngestRequest, raidzero::IngestRequest>);
static_assert(std::is_same_v<icelab::SearchRequest, raidzero::SearchRequest>);

int main() {
    const auto error = icelab::IceLabMediaError::network("offline");
    const raidzero::RaidzeroMediaError legacy_error = error;
    return legacy_error.code == "network_error" ? 0 : 1;
}
