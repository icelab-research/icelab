package sh.icelab.media;

import icu.raidzero.media.RaidzeroMediaClient;
import icu.raidzero.media.RaidzeroMediaException;
import icu.raidzero.media.models.SearchRequest;

/** verifies the canonical client and legacy imports share one API. */
public class CompatibilityCheck {
    @org.junit.Test
    public void canonicalAndLegacyApiRemainCompatible() throws Exception {
        IceLabMediaClient canonical = new IceLabMediaClient.Builder()
            .apiKey("test-key").baseUrl("http://localhost:1").build();
        RaidzeroMediaClient legacy = canonical;
        if (legacy == null || !SearchRequest.query("video").build().getQuery().equals("video")) {
            throw new AssertionError("legacy API compatibility failed");
        }
        try {
            throw new RaidzeroMediaException("unauthorized", "invalid key", 401);
        } catch (IceLabMediaException error) {
            if (!error.getCode().equals("unauthorized") || error.getStatus() != 401) {
                throw new AssertionError("legacy error fields were lost");
            }
        }
        for (boolean useCanonical : new boolean[] {false, true}) {
            try {
                if (useCanonical) new IceLabMediaClient.Builder().build();
                else new RaidzeroMediaClient.Builder().build();
                throw new AssertionError("missing API key accepted");
            } catch (IllegalStateException expected) {
                // both builders must reject missing credentials before any request.
            }
        }
    }
}
