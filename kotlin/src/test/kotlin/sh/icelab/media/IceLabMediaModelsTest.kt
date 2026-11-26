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
        IceLabMediaClient("test-key").close()
    }
}
