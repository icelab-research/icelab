package sh.icelab.media;

import icu.raidzero.media.RaidzeroMediaClient;

/** ice lab client sharing the existing wire models and implementation. */
public class IceLabMediaClient extends RaidzeroMediaClient {
    protected IceLabMediaClient(Builder builder) {
        super(builder);
    }

    /** builder retaining fluent configuration under the ice lab client name. */
    public static class Builder extends RaidzeroMediaClient.Builder {
        @Override
        public Builder apiKey(String apiKey) {
            super.apiKey(apiKey);
            return this;
        }

        @Override
        public Builder baseUrl(String baseUrl) {
            super.baseUrl(baseUrl);
            return this;
        }

        @Override
        public IceLabMediaClient build() {
            return new IceLabMediaClient(this);
        }
    }
}
