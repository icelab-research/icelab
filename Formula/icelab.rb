class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.0/icelab-v0.1.0-aarch64-apple-darwin.tar.gz"
      sha256 "da7d4e4e74b3a4a693da00d21a4562c6d91a423be40aaa3ed135750af519d4fa"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.0/icelab-v0.1.0-x86_64-apple-darwin.tar.gz"
      sha256 "4e606a9fca44f149789bd844634e03b62ea4147092e7014c912f0a9ecf22a9d4"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.0/icelab-v0.1.0-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "3b5da7006968f63682deb5b4b9f1bc39e2f519e7785122bb4c90b989b98c77a2"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.0/icelab-v0.1.0-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "d61e9ef440aabf764717d6bdd95a52f38781009629e51e4785d34a57b75157f6"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
