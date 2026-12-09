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

  test "request serialization preserves booleans and nil as native JSON values" do
    test_pid = self()

    adapter = fn request ->
      send(test_pid, {:request_body, IO.iodata_to_binary(request.body)})

      response =
        Req.Response.json(%{
          id: "mon_1",
          enabled: false,
          task_id: "task_1",
          asset_id: "a1",
          status: "pending"
        })

      {request, response}
    end

    client =
      IceLabMedia.new("test-key", base_url: "https://example.com", http_opts: [adapter: adapter])

    assert {:ok, _} =
             IceLabMedia.update_monitor(client, "mon_1", %{
               enabled: false,
               asset_class: nil
             })

    assert_receive {:request_body, update_raw}
    assert Jason.decode!(update_raw) == %{"enabled" => false, "asset_class" => nil}

    assert {:ok, _} =
             IceLabMedia.ingest(client, %{
               source: :url,
               url: "https://example.com/clip.mp4",
               transcript_only: true,
               types: [:conversation]
             })

    assert_receive {:request_body, ingest_raw}

    assert Jason.decode!(ingest_raw) == %{
             "source" => "url",
             "url" => "https://example.com/clip.mp4",
             "transcript_only" => true,
             "types" => ["conversation"]
           }
  end
end
