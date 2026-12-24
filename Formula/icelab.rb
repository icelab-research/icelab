class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.9"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.9/icelab-v0.1.9-aarch64-apple-darwin.tar.gz"
      sha256 "05bd320bc4ee265e37cf0d75d6dd81e485d3ecfdcbf999bc640a34aff0d9a33a"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.9/icelab-v0.1.9-x86_64-apple-darwin.tar.gz"
      sha256 "d7b30adde2d593a17f0d784738b22e54969f5f7300fb4bb0fbf4c242383f76e5"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.9/icelab-v0.1.9-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "fce3f8542dcbb682eeda3d24dda53e349304cb2e1198676be87a22fd5bc95f37"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.9/icelab-v0.1.9-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "b91aed7e500d47f5e82dabbfdf2dca77b317eb09a19e0d3404c6e76cb8fe9bea"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
