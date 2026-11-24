package icu.raidzero.demo;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * raidzero media SDK demo — Spring Boot REST proxy.
 *
 * Demonstrates how an enterprise platform (e.g. Navan) would integrate the
 * raidzero Java SDK behind a thin REST layer: ingest recordings, poll task
 * status, and run semantic searches — all via standard HTTP endpoints.
 *
 * Run:
     *   RAIDZERO_API_KEY=... gradle :java-example:bootRun
 */
@SpringBootApplication
public class App {
    /**
     * Bootstrap and run the Spring Boot application.
     *
     * @param args command-line arguments forwarded to the application
     */
    public static void main(String[] args) {
        SpringApplication.run(App.class, args);
    }
}
