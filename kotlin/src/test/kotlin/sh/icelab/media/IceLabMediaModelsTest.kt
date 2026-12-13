package sh.icelab.media

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class IceLabMediaModelsTest {
    @Test
    fun canonicalModelsKeepTheIngestAndSearchWireFormat() {
        val request = IngestRequest(source = "url", url = "https://example.com/clip.mp4", assetId = "clip-1", mediaType = MediaType.Video)
        val encoded = Json.encodeToString(request)
        assertTrue(encoded.contains("\"asset_id\":\"clip-1\""))
        assertTrue(encoded.contains("\"media_kind\":\"video\""))
        val response = Json.decodeFromString<SearchResponse>("""{"search_query_id":"search-1","results":[],"page_info":{"total":0,"page":1,"limit":20}} """)
        assertEquals("search-1", response.searchQueryId)
        assertTrue(response.results.isEmpty())

        val assetWithHls = Json.decodeFromString<Asset>(
            """{"asset_id":"a1","media_type":"video","source_type":"upload","status":"ready","created_at":"2026-12-09T05:00:00Z","updated_at":"2026-12-09T05:00:00Z","playback_url":"https://s3.example/v.mp4","hls_url":"https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8","hls_expires_at":"2026-12-09T06:00:00Z"}"""
        )
        assertEquals("https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8", assetWithHls.hlsUrl)
        assertEquals("2026-12-09T06:00:00Z", assetWithHls.hlsExpiresAt)

        val assetWithoutHls = Json.decodeFromString<Asset>(
            """{"asset_id":"a2","media_type":"video","source_type":"upload","status":"ready","created_at":"2026-12-09T05:00:00Z","updated_at":"2026-12-09T05:00:00Z"}"""
        )
        assertEquals(null, assetWithoutHls.hlsUrl)

        val hitWithHls = Json.decodeFromString<SearchResult>(
            """{"document_id":"d1","index":"footage","model":"v2","score":0.9,"start_ms":0,"end_ms":2000,"match_type":"visual","playback_url":"https://s3.example/v.mp4","hls_url":"https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8"}"""
        )
        assertEquals("https://console.icelab.sh/api/v1/hls/tok/playlist.m3u8", hitWithHls.hlsUrl)
        assertEquals("https://s3.example/v.mp4", hitWithHls.playbackUrl)

        val hitWithoutHls = Json.decodeFromString<SearchResult>(
            """{"document_id":"d2","score":0.8,"start_ms":0,"end_ms":2000,"match_type":"visual"}"""
        )
        assertEquals(null, hitWithoutHls.hlsUrl)
        assertEquals("footage", hitWithHls.index)
        assertEquals("v2", hitWithHls.model)
        assertEquals(null, hitWithoutHls.index)
        assertEquals(null, hitWithoutHls.model)

        IceLabMediaClient("test-key").close()
    }
}
