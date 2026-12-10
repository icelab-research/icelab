class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.4"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.4/icelab-v0.1.4-aarch64-apple-darwin.tar.gz"
      sha256 "32ff1bd6a93f15603102a5bc8bb450b5c5f53713bded527d907f044731399299"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.4/icelab-v0.1.4-x86_64-apple-darwin.tar.gz"
      sha256 "ef9526432b6000ea7b2e4b0a43337ad72a10dba070965a91a71431a730386b3f"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.4/icelab-v0.1.4-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "da460d800ceb4a47ee5cace3665eec6351cd932b2e5ba94061a5dec786b061c9"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.4/icelab-v0.1.4-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "23e9d5098244bacd0846906d5dc05d6799018668e6010cc782529577e70b11bf"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
