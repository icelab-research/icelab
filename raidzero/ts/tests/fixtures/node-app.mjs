// a service whose urls and logs carry secrets: tokens in paths and queries,
// credentials in a url, headers and passwords in a logged object.
import http, { createServer } from "node:http";
import { trace } from "@opentelemetry/api";

const server = createServer((req, res) => {
  console.warn("request", {
    path: req.url,
    headers: { authorization: req.headers.authorization, cookie: "sid=s3cret-cookie" },
    user: { password: "hunter2-pw" },
  });
  res.end("ok");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address();

await fetch(`http://127.0.0.1:${port}/invite/tok_fetch?invite=q-fetch#frag`, {
  headers: { authorization: "Bearer sk_header_1" },
});
await new Promise((done) => {
  http.get(`http://agent:s3cret-pass@127.0.0.1:${port}/invite/tok_http?code=q-http`, (res) => res.resume().on("end", done));
});
// a reset token, percent-encoded so a plain text match would miss it.
await fetch(`http://127.0.0.1:${port}/reset/%66ixture-secret?key=fixture-secret`);
// a url with credentials and a query inside an error, and headers in the
// shapes that serialize without their names.
console.warn(new Error("request failed https://user:fixture-secret@example.test/path?other=fixture-secret"));
console.warn(new Error("request failed https://[::1]/x?q=fixture-secret //u:fixture-secret@host.test/x data:text/plain,fixture-secret"));
console.warn("pair", ["cookie", "fixture-secret"]);
console.warn("headers", [["cookie", "fixture-secret"]], new Headers({ authorization: "Bearer fixture-secret" }), new Map([["set-cookie", "fixture-secret"]]));
// an app's own span: a url in the name, strings in an array attribute.
trace
  .getTracer("app")
  .startSpan("GET https://user:fixture-secret@host.test/x?key=fixture-secret", { attributes: { values: ["Bearer fixture-secret-0123456789", "https://u:fixture-secret@h.test/y?k=fixture-secret"] } })
  .end();
server.close();
