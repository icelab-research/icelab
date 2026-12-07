class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.1/icelab-v0.1.1-aarch64-apple-darwin.tar.gz"
      sha256 "1deeeea1b3886f2e66eb3a398f3cd35d1cc9a0ba7c205ae8266ccfaa1442b025"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.1/icelab-v0.1.1-x86_64-apple-darwin.tar.gz"
      sha256 "283689bf959ad348e759dcae702297c2d7eafb1c5dfa7711e278acb71d9ddd26"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.1/icelab-v0.1.1-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "b8f43ed5ac74f218880ef68cea1b29120f869ecf0789c6641daf5418198b11f8"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.1/icelab-v0.1.1-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "6b6679b8fc4c0631b2524110141825d8ddc60be83ee7c88f787728c21c4b20d6"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
