defmodule IceLabMediaTest do
  use ExUnit.Case, async: true

  test "canonical client config trims the base URL" do
    assert %IceLabMedia.Client{api_key: "test-key", base_url: "https://example.com"} =
      IceLabMedia.new("test-key", base_url: "https://example.com/")
  end

  test "API failures use the canonical error struct" do
    error = IceLabMedia.Error.from_response(401, %{"error" => %{"code" => "unauthorized", "message" => "invalid key"}})
    assert %IceLabMedia.Error{code: "unauthorized", status: 401} = error
    assert Exception.message(error) == "[unauthorized] invalid key (HTTP 401)"
  end
end
