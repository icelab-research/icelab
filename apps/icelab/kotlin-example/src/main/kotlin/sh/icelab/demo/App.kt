package sh.icelab.demo

import sh.icelab.demo.routes.ingestRoutes
import sh.icelab.demo.routes.searchRoutes
import sh.icelab.media.IceLabMediaClient
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.routing.*

/**
 * Ice Lab media SDK demo — Ktor server with coroutine-native SDK.
 *
 * Same REST surface as the Java/Spring Boot demo but using suspend functions
 * throughout. Shows how a Kotlin-first platform would integrate the SDK.
 *
 * Run:
 *   ICELAB_API_KEY=... gradle :kotlin-example:run
 */
/**
 * Starts the Ktor Netty server for the Ice Lab media SDK demo and registers HTTP routes.
 *
 * Reads ICELAB_API_KEY from the environment (throws if missing), ICELAB_BASE_URL (defaults to `https://api.raidzero.icu` if empty), and SERVER_PORT (defaults to `8081` if unset or not an integer), constructs an `IceLabMediaClient`, installs JSON content negotiation, and registers ingest and search routes before starting the server.
 *
 * @throws IllegalStateException if `ICELAB_API_KEY` is not set.
 */
fun main() {
    val apiKey = System.getenv("ICELAB_API_KEY")
        ?: error("required env var missing: ICELAB_API_KEY")
    val baseUrl = System.getenv("ICELAB_BASE_URL")?.takeIf { it.isNotBlank() }
        ?: "https://api.raidzero.icu"
    val port = System.getenv("SERVER_PORT")?.toIntOrNull() ?: 8081

    val sdkClient = IceLabMediaClient(apiKey = apiKey, baseUrl = baseUrl)

    embeddedServer(Netty, port = port) {
        install(ContentNegotiation) { json() }

        routing {
            ingestRoutes(sdkClient)
            searchRoutes(sdkClient)
        }
    }.start(wait = true)

    println("Ice Lab Kotlin demo running on http://0.0.0.0:$port")
}
