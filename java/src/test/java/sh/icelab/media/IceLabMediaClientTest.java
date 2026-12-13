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
            byte[] response = "{\"search_query_id\":\"search-1\",\"results\":[{\"index\":\"footage\",\"model\":\"v2\"},{}]}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
        try {
            IceLabMediaClient client = new IceLabMediaClient.Builder()
                .apiKey("test-key").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).build();
            assertEquals("task-1", client.ingest(IngestRequest.fromUrl("clip-1", "https://example.com/clip.mp4").build()).getTaskId());
            var response = client.search(SearchRequest.query("video").build());
            assertEquals("search-1", response.getSearchQueryId());
            assertEquals("footage", response.getResults().get(0).getIndex());
            assertEquals("v2", response.getResults().get(0).getModel());
            assertNull(response.getResults().get(1).getIndex());
            assertNull(response.getResults().get(1).getModel());
        } finally {
            server.stop(0);
        }
    }

    @Test
    public void deleteOperationsThrowOnNon2xxStatus() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/assets/missing", exchange -> {
            byte[] response = "{\"error\":{\"code\":\"not_found\",\"message\":\"asset missing\"}}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(404, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.createContext("/api/v1/monitors/broken", exchange -> {
            byte[] response = "{\"error\":{\"code\":\"internal_error\",\"message\":\"boom\"}}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(500, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.createContext("/api/v1/assets/ok", exchange -> {
            exchange.sendResponseHeaders(204, -1);
            exchange.close();
        });
        server.start();
        try {
            IceLabMediaClient client = new IceLabMediaClient.Builder()
                .apiKey("test-key").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).build();

            client.deleteAsset("ok");

            try {
                client.deleteAsset("missing");
                fail("expected IceLabMediaException for 404 deleteAsset");
            } catch (IceLabMediaException e) {
                assertEquals(404, e.getStatus());
                assertEquals("not_found", e.getCode());
                assertEquals("asset missing", e.getMessage());
            }

            try {
                client.deleteMonitor("broken");
                fail("expected IceLabMediaException for 500 deleteMonitor");
            } catch (IceLabMediaException e) {
                assertEquals(500, e.getStatus());
                assertEquals("internal_error", e.getCode());
            }
        } finally {
            server.stop(0);
        }
    }
}
