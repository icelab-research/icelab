class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.6"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.6/icelab-v0.1.6-aarch64-apple-darwin.tar.gz"
      sha256 "caadff7d1ed1dbdb99e3d2aca6995f7bb321fb733144a9e3db3c4a42cdae4a80"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.6/icelab-v0.1.6-x86_64-apple-darwin.tar.gz"
      sha256 "ccc40dcb7d8d35bc03bd34157de43ff934d6abc8a9dcb0157b3d18e862d82b67"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.6/icelab-v0.1.6-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "92f8f89b832fc13febd7aab5d222f84c8746c8efedebd14709327660f256aec9"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.6/icelab-v0.1.6-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "4e3b9ec2162c9b34e708924b44315ad8244bfa17f23c774ebd0d0f8f5784b017"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
