class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.10"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.10/icelab-v0.1.10-aarch64-apple-darwin.tar.gz"
      sha256 "40e189ea38be7a5033b1489103c4624c081c1e65089100d7807a98f12519a0a3"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.10/icelab-v0.1.10-x86_64-apple-darwin.tar.gz"
      sha256 "1cb2baff5e1ab449bdb47df2fb3392bcd457ebfba9cea2c6c49539c965e0e971"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.10/icelab-v0.1.10-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "9f2ca034402b101ceb8690b32c93647aec40ca216cc3e9295124487e97a9429b"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.10/icelab-v0.1.10-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "0163f1fda6ade65b8765254655c989ef3ec648a502a14660c1fa0d885889c6b6"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
