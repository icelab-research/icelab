class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.3"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.3/icelab-v0.1.3-aarch64-apple-darwin.tar.gz"
      sha256 "006e0e6cee6a66be3efaa33213083e0468733e07bd21ebf5a5fd88238ab7a8f5"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.3/icelab-v0.1.3-x86_64-apple-darwin.tar.gz"
      sha256 "d4176f4e3990527ba6c746db42a1a8a3f1737893ff94f8b66d48529a0cb1f6ce"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.3/icelab-v0.1.3-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "da504b1ebde7411681bcb03bab6d8ede30319295fab3408b15f9b0e3f1e0e1e0"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.3/icelab-v0.1.3-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "2a3a784ba4e8b6aabe94c52d04fcf09bdf45501936d91d5875cf357133cf7e41"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
