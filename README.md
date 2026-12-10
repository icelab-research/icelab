# Ice Lab

[![Ice Lab](docs/logos/ice-lab-banner.png)](https://icelab.sh)

Ice Lab makes your videos searchable through one API.

This repository holds the SDKs, documentation, and example apps for ingesting
media and searching it with the [Ice Lab API](https://icelab.sh/api) and the
`icelab` CLI & MCP server.

[Documentation](https://docs.icelab.sh) · [Quickstart](https://docs.icelab.sh/quickstart) · [SDK Overview](https://docs.icelab.sh/sdks/overview) · [`llms.txt`](https://docs.icelab.sh/llms.txt) · [Explore the API](https://icelab.sh/api) · [Meet Ice Lab](https://icelab.sh/company) · [Contact](mailto:contact@icelab.sh)

## Contents

- [CLI & coding-agent install](#cli--coding-agent-install)
- [Installable SDKs](#installable-sdks)
- [Raidzero telemetry SDK](#raidzero-telemetry-sdk)
- [Example apps](#example-apps)
- [Documentation](#documentation)
- [Contributing](#contributing)

## CLI & coding-agent install

### 1. Install the CLI (`icelab`)

```sh
# Homebrew (macOS and Linux)
brew install icelab-research/tap/icelab

# Shell installer (macOS and Linux)
curl -fsSL https://raw.githubusercontent.com/icelab-research/icelab/main/install.sh | sh

# npm / npx (macOS, Linux, and Windows)
npm i -g @ice-lab/cli
npx @ice-lab/cli --help
```

Packages: [`@ice-lab/cli` on npm](https://www.npmjs.com/package/@ice-lab/cli) · [Homebrew tap](https://github.com/icelab-research/homebrew-tap) · [GitHub Releases](https://github.com/icelab-research/icelab/releases)

### 2. Connect your coding agent (MCP + skill)

Run `icelab mcp` to sign in via your browser and register `icelab` in Claude Code, Codex, Gemini CLI, Cursor, Kimi Code, and Grok:

```sh
# One-command browser sign-in and MCP registration
icelab mcp

# Or install the CLI and register MCP in one step
curl -fsSL https://raw.githubusercontent.com/icelab-research/icelab/main/install.sh | sh && icelab mcp

# Install the agent skill for video search workflows
npx skills add icelab-research/skills --skill icelab-video-search
```

Agent-readable docs: [`llms.txt`](https://docs.icelab.sh/llms.txt) · [Skill file (`SKILL.md`)](https://docs.icelab.sh/skills/icelab-video-search/SKILL.md)

### 3. Quick CLI workflow

```sh
icelab login
icelab ingest ./video.mp4 --index robotics
icelab search "object slips from gripper" --index robotics --export ./slips/ --clips
icelab config set index robotics
```

## Installable SDKs

Use the Ice Lab SDK for your language to ingest media and search it. Follow
its installation guide for setup details. For examples, copy `.env.example` to
`.env` and configure `ICELAB_API_KEY` as documented there.

| language | package | links |
| --- | --- | --- |
| TypeScript / JavaScript | [`@ice-lab/media`](https://www.npmjs.com/package/@ice-lab/media) (npm) | [source](ts/sdk) · [README](ts/sdk/README.md) · [docs](https://docs.icelab.sh/sdks/typescript) |
| Python | [`icelab-media`](https://pypi.org/project/icelab-media/) (PyPI) | [source](python) · [README](python/README.md) · [docs](https://docs.icelab.sh/sdks/python) |
| Go | [`github.com/icelab-research/icelab/go`](https://pkg.go.dev/github.com/icelab-research/icelab/go) (pkg.go.dev) | [source](go) · [README](go/README.md) · [docs](https://docs.icelab.sh/sdks/go) |
| Rust | [`icelab_media`](https://crates.io/crates/icelab_media) (crates.io) | [source](rust) · [README](rust/README.md) · [docs](https://docs.icelab.sh/sdks/rust) |
| Java | [`sh.icelab:icelab-media-java`](https://central.sonatype.com/artifact/sh.icelab/icelab-media-java) (Maven Central) | [source](java) · [README](java/README.md) · [docs](https://docs.icelab.sh/sdks/java) |
| Kotlin | [`sh.icelab:icelab-media-kotlin`](https://central.sonatype.com/artifact/sh.icelab/icelab-media-kotlin) (Maven Central) | [source](kotlin) · [README](kotlin/README.md) · [docs](https://docs.icelab.sh/sdks/kotlin) |
| Elixir | [`:icelab`](https://hex.pm/packages/icelab) (Hex) | [source](elixir/icelab) · [README](elixir/icelab/README.md) · [docs](https://docs.icelab.sh/sdks/elixir) |

The [C++ helper](cpp) is source-only ([README](cpp/README.md) · [docs](https://docs.icelab.sh/sdks/cpp)).

## Raidzero telemetry SDK

| language | SDK | installation |
| --- | --- | --- |
| Rust | [Raidzero Rust SDK](raidzero/rust): traces and metrics over OTLP | [Installation guide](raidzero/rust/README.md) |

## Example apps

Start with the full examples index in [`apps/EXAMPLES.md`](apps/EXAMPLES.md).

| language                | example                                                        | what it shows                                                |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| TypeScript / JavaScript | [`apps/fifteenlabs`](apps/fifteenlabs)                         | browser ingest/search demo                                   |
| Python                  | [`apps/cohere`](apps/cohere)                                   | sync and async SDK CLI usage                                 |
| Go                      | [`apps/livecart`](apps/livecart)                               | ingest, poll, search, asset listing, and soft delete         |
| C++                     | [`apps/chips`](apps/chips)                                     | example: calling the API from C++ with CPR and nlohmann/json |
| Java                    | [Ice Lab Java example](apps/icelab/java-example)     | Spring Boot REST proxy using the Java SDK                    |
| Kotlin                  | [Ice Lab Kotlin example](apps/icelab/kotlin-example) | Ktor REST proxy using the Kotlin SDK                         |
| Elixir                  | [`apps/resto_booking_app`](apps/resto_booking_app)             | Phoenix restaurant booking app for The Seasons               |
| Elixir                  | [`apps/ellie_ai`](apps/ellie_ai)                               | voice AI that answers the booking line for that app          |
| Rust                    | [`rust`](rust)                                                 | SDK source package; no standalone app example yet            |

## Documentation

Read the hosted documentation at [docs.icelab.sh](https://docs.icelab.sh):

- [Quickstart](https://docs.icelab.sh/quickstart) ([source](docs/quickstart.mdx))
- [How it works](https://docs.icelab.sh/how-it-works) ([source](docs/how-it-works.mdx))
- [API tokens](https://docs.icelab.sh/api-tokens) ([source](docs/api-tokens.mdx))
- [SDK overview](https://docs.icelab.sh/sdks/overview) ([source](docs/sdks/overview.mdx))
- [`llms.txt`](https://docs.icelab.sh/llms.txt) and [video search skill](https://docs.icelab.sh/skills/icelab-video-search/SKILL.md)

Each SDK directory also contains its own API, installation, and build instructions.

## Contributing

This repository is maintained through an automated source export. Open issues
and pull requests here; accepted changes are included in a subsequent export.
