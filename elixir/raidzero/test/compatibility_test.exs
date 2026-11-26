defmodule IceLabMedia.CompatibilityTest do
  use ExUnit.Case, async: true

  test "both entry points return the same legacy client struct" do
    options = [base_url: "https://example.com/", http_opts: [receive_timeout: 100]]
    client = IceLabMedia.new("test-key", options)
    assert client == RaidzeroMedia.new("test-key", options)
    assert %RaidzeroMedia.Client{base_url: "https://example.com"} = client
  end

  test "canonical API retains the legacy function arities" do
    legacy_exports = RaidzeroMedia.__info__(:functions)
    assert Enum.all?(legacy_exports, fn {name, arity} ->
      function_exported?(IceLabMedia, name, arity)
    end)
  end
end
