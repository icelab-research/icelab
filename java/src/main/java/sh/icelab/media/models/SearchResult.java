package sh.icelab.media.models;

import com.fasterxml.jackson.annotation.JsonProperty;

public class SearchResult {
    @JsonProperty("run_id") private String runId;

    @JsonProperty("document_id")   private String documentId;
    @JsonProperty("asset_id")      private String assetId;
    @JsonProperty("asset_class")   private String assetClass;
    @JsonProperty("project_id")    private String projectId;
    private float score;
    private String index;
    private String model;
    @JsonProperty("start_ms")      private long startMs;
    @JsonProperty("end_ms")        private long endMs;
    @JsonProperty("match_type")    private String matchType;
    private String text;
    @JsonProperty("thumbnail_url") private String thumbnailUrl;
    @JsonProperty("playback_url")  private String playbackUrl;
    @JsonProperty("hls_url")       private String hlsUrl;
    @JsonProperty("clip_url")      private String clipUrl;

    public String getRunId() { return runId; }
    public String getDocumentId()   { return documentId; }
    public String getAssetId()      { return assetId; }
    public String getAssetClass()   { return assetClass; }
    public String getProjectId()    { return projectId; }
    public String getIndex()        { return index; }
    public String getModel()        { return model; }
    public float getScore()         { return score; }
    public long getStartMs()        { return startMs; }
    public long getEndMs()          { return endMs; }
    public String getMatchType()    { return matchType; }
    public String getText()         { return text; }
    public String getThumbnailUrl() { return thumbnailUrl; }
    public String getPlaybackUrl()  { return playbackUrl; }
    public String getHlsUrl()       { return hlsUrl; }
    public String getClipUrl()      { return clipUrl; }
}
