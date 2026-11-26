package sh.icelab.demo;

import sh.icelab.media.IceLabMediaClient;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * wires the raidzero SDK client as a Spring bean.
 * fails fast at startup if ICELAB_API_KEY is missing.
 */
@Configuration
public class Config {

    /**
     * Creates and configures an IceLabMediaClient bean from environment variables.
     *
     * <p>Reads the environment variable {@code ICELAB_API_KEY} and fails fast if it is missing or blank.
     * If {@code ICELAB_BASE_URL} is missing or blank, the client is configured to use {@code https://api.raidzero.icu}.</p>
     *
     * @return an IceLabMediaClient configured with the resolved API key and base URL
     * @throws IllegalStateException if {@code ICELAB_API_KEY} is missing or blank
     */
    @Bean
    public IceLabMediaClient sfVoiceClient() {
        String apiKey = System.getenv("ICELAB_API_KEY");
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException("required env var missing: ICELAB_API_KEY");
        }

        String baseUrl = System.getenv("ICELAB_BASE_URL");
        if (baseUrl == null || baseUrl.isBlank()) {
            baseUrl = "https://api.raidzero.icu";
        }

        return new IceLabMediaClient.Builder()
                .apiKey(apiKey)
                .baseUrl(baseUrl)
                .build();
    }
}
