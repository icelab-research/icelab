class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.8"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.8/icelab-v0.1.8-aarch64-apple-darwin.tar.gz"
      sha256 "94da696c48656417e03a112369d1408956d97d8d7f94fd7b715c72523976ed94"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.8/icelab-v0.1.8-x86_64-apple-darwin.tar.gz"
      sha256 "7512f96de0c005b5a6b085d92079adf29d98711d9d2d74a618e3cb7433aeaf92"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.8/icelab-v0.1.8-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "a0dee6120db14bda0351383a3aa8b9a73359b63d1bc1113bbf82b7b9e0d4773d"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.8/icelab-v0.1.8-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "02c9a93405820d785f3568ec61a19436e7bf92551f7a7083742c76616e7d4efa"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
