// the whole browser setup: one call at your app's entry, before it renders.
// the key is an ingest-only key (rzi_…), so it is safe in browser code.
// with no key (a local build, say) the sdk stays off.
import { init, setUser, usage } from "@raidzero/sdk";

init({
  key: import.meta.env.PUBLIC_RAIDZERO_KEY,
  service: "web",
  environment: "production",
  // your own origin always gets traceparent; list other apis you own here.
  propagateTo: ["https://api.example.com"],
});

// optional: after sign-in, so support can find the sessions of one person.
setUser({ id: "user_123" });

// optional: spend you pay for from the browser.
usage.recordProviderUsage({ provider: "replicate", resource: "flux-schnell", quantity: 1, unit: "request" });

declare global {
  interface ImportMeta {
    readonly env: { readonly PUBLIC_RAIDZERO_KEY?: string };
  }
}
