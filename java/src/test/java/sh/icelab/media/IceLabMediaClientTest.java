package sh.icelab.media;

import com.sun.net.httpserver.HttpServer;
import sh.icelab.media.models.IngestRequest;
import sh.icelab.media.models.SearchRequest;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import static org.junit.Assert.*;

public class IceLabMediaClientTest {
    @Test
    public void canonicalClientIngestsAndSearches() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/ingest", exchange -> {
            byte[] response = "{\"asset_id\":\"clip-1\",\"task_id\":\"task-1\",\"status\":\"pending\"}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.createContext("/api/v1/search", exchange -> {
            byte[] response = "{\"search_query_id\":\"search-1\",\"results\":[]}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
        try {
            IceLabMediaClient client = new IceLabMediaClient.Builder()
                .apiKey("test-key").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).build();
            assertEquals("task-1", client.ingest(IngestRequest.fromUrl("clip-1", "https://example.com/clip.mp4").build()).getTaskId());
            assertEquals("search-1", client.search(SearchRequest.query("video").build()).getSearchQueryId());
        } finally {
            server.stop(0);
        }
    }
}
