package icu.raidzero.demo

import icu.raidzero.demo.routes.ingestRoutes
import icu.raidzero.demo.routes.searchRoutes
import icu.raidzero.media.RaidzeroMediaClient
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.routing.*

/**
 * raidzero media SDK demo — Ktor server with coroutine-native SDK.
 *
 * Same REST surface as the Java/Spring Boot demo but using suspend functions
 * throughout. Shows how a Kotlin-first platform would integrate the SDK.
 *
 * Run:
 *   RAIDZERO_API_KEY=... gradle :kotlin-example:run
 */
/**
 * Starts the Ktor Netty server for the raidzero media SDK demo and registers HTTP routes.
 *
 * Reads RAIDZERO_API_KEY from the environment (throws if missing), RAIDZERO_BASE_URL (defaults to `https://api.raidzero.icu` if empty), and SERVER_PORT (defaults to `8081` if unset or not an integer), constructs an `RaidzeroMediaClient`, installs JSON content negotiation, and registers ingest and search routes before starting the server.
 *
 * @throws IllegalStateException if `RAIDZERO_API_KEY` is not set.
 */
fun main() {
    val apiKey = System.getenv("RAIDZERO_API_KEY")
        ?: error("required env var missing: RAIDZERO_API_KEY")
    val baseUrl = System.getenv("RAIDZERO_BASE_URL")?.takeIf { it.isNotBlank() }
        ?: "https://api.raidzero.icu"
    val port = System.getenv("SERVER_PORT")?.toIntOrNull() ?: 8081

    val sdkClient = RaidzeroMediaClient(apiKey = apiKey, baseUrl = baseUrl)

    embeddedServer(Netty, port = port) {
        install(ContentNegotiation) { json() }

        routing {
            ingestRoutes(sdkClient)
            searchRoutes(sdkClient)
        }
    }.start(wait = true)

    println("raidzero kotlin demo running on http://0.0.0.0:$port")
}
