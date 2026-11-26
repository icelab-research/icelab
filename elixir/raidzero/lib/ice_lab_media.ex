defmodule IceLabMedia do
  @moduledoc """
  ice lab ingest and search API, sharing the existing client implementation.

  client and error structs remain `RaidzeroMedia.Client` and `RaidzeroMedia.Error`
  so existing pattern matches, rescue clauses and legacy calls keep working.
  """

  defdelegate new(api_key, opts \\ []), to: RaidzeroMedia
  defdelegate ingest(client, request), to: RaidzeroMedia
  defdelegate get_task(client, task_id), to: RaidzeroMedia
  defdelegate list_assets(client, params \\ %{}), to: RaidzeroMedia
  defdelegate get_asset(client, asset_id), to: RaidzeroMedia
  defdelegate delete_asset(client, asset_id), to: RaidzeroMedia
  defdelegate search(client, request), to: RaidzeroMedia
  defdelegate list_prefixes(client), to: RaidzeroMedia
  defdelegate create_monitor(client, request), to: RaidzeroMedia
  defdelegate list_monitors(client), to: RaidzeroMedia
  defdelegate get_monitor(client, monitor_id), to: RaidzeroMedia
  defdelegate update_monitor(client, monitor_id, request), to: RaidzeroMedia
  defdelegate delete_monitor(client, monitor_id), to: RaidzeroMedia
  defdelegate list_monitor_events(client, monitor_id, params \\ %{}), to: RaidzeroMedia
  defdelegate alert(client, text, callback, opts \\ []), to: RaidzeroMedia
  defdelegate stop_alert(handle, client), to: RaidzeroMedia
  defdelegate poll_task!(client, task_id, opts \\ []), to: RaidzeroMedia
end
