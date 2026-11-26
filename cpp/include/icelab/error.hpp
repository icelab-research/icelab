#pragma once

#include <stdexcept>
#include <string>

namespace icelab {

// api error payload — carries the structured error returned by the server,
// or a synthetic error for network/parse failures.
struct IceLabMediaError {
    std::string code;      // machine-readable code (e.g. "not_found", "unauthorized")
    std::string message;   // human-readable description
    int status_code = 0;   // HTTP status; 0 for transport/parse errors

    IceLabMediaError() = default;

    IceLabMediaError(std::string code, std::string message, int status_code = 0)
        : code(std::move(code))
        , message(std::move(message))
        , status_code(status_code) {}

    // factory helpers — keep call sites readable
    static IceLabMediaError network(const std::string& msg) {
        return {"network_error", msg, 0};
    }
    static IceLabMediaError http(int status, const std::string& body) {
        return {"http_error", body, status};
    }
    static IceLabMediaError parse(const std::string& detail) {
        return {"parse_error", detail, 0};
    }
    static IceLabMediaError timeout(const std::string& task_id) {
        return {
            "poll_timeout",
            "task " + task_id + " did not reach a terminal state before the timeout",
            0
        };
    }
};

// throwable variant — wraps IceLabMediaError for exception-based usage
class IceLabMediaException : public std::runtime_error {
public:
    IceLabMediaError error;

    explicit IceLabMediaException(IceLabMediaError err)
        : std::runtime_error(err.message)
        , error(std::move(err)) {}

    IceLabMediaException(std::string code, std::string message, int status_code = 0)
        : IceLabMediaException(IceLabMediaError{std::move(code), std::move(message), status_code}) {}
};

} // namespace icelab
