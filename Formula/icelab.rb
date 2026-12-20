class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.7"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.7/icelab-v0.1.7-aarch64-apple-darwin.tar.gz"
      sha256 "99de276d9b4db9d31a0a86d8054e5ea78ea896a586bf066b1492c839a920c5b8"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.7/icelab-v0.1.7-x86_64-apple-darwin.tar.gz"
      sha256 "414e43e76f4c6dd8dd241f779b9e63d14753e9ad7b1a8ddc12d0b131f9f90bac"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.7/icelab-v0.1.7-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "cacf534ef206c6e74b778b8634db87310f3b4a2f4335509f4b3146caa1247354"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.7/icelab-v0.1.7-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "1028d7784fbf59062c2dbf19930179b54eb5e5d67ccf28397321ef69d9d3f01f"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
