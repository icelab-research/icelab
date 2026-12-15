class Icelab < Formula
  desc "Unified Ice Lab CLI and stdio MCP server for video ingest, search, and export"
  homepage "https://icelab.sh"
  version "0.1.5"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.5/icelab-v0.1.5-aarch64-apple-darwin.tar.gz"
      sha256 "d9b0cdab2b60d0535abdfebef99320496394a0d09fff85395bc0d9ddf1200e52"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.5/icelab-v0.1.5-x86_64-apple-darwin.tar.gz"
      sha256 "3a113aeefc05ca6d21d7c4e708bb1357ba871dff53ff1bc962726eff917fe5f9"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.5/icelab-v0.1.5-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "145a3b1125bd103bd5dfd0ec20f58d6b142c433307a0bb8ef27a4abd6d2d8a2b"
    end
    on_intel do
      url "https://github.com/icelab-research/icelab/releases/download/cli-v0.1.5/icelab-v0.1.5-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "71953e71254b877660e65b3f5a33235ca89f13305919434eb6a9753cd32675d1"
    end
  end

  def install
    bin.install "icelab"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/icelab --version")
  end
end
