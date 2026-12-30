"""Print a timestamped shot list of the moments Ice Lab finds in your videos.

There are two ways to run it.

1. Search with the Ice Lab Python client and an API key.

    pip install icelab-media
    export ICELAB_API_KEY=...   # create one at https://console.icelab.sh/settings/api-tokens

   Try the sample collection first. It uses no credits.

    python3 search-library.py "robot arm wiping a table" --scope demo --index robotics

   Then search your own indexed videos. A visual search uses credits.
   See https://icelab.sh/pricing.

    python3 search-library.py "a red car at night" --limit 10
    python3 search-library.py "a red car at night" --asset-id video

2. Pipe in results from the Ice Lab CLI (https://docs.icelab.sh/docs/cli).
   This way needs no API key in the script and nothing but Python.

    icelab search "robot arm wiping a table" --scope demo --index robotics --json | python3 search-library.py

The script reads the API key from the environment only. It omits playback links
so the output doesn't include signed URLs. Keep asset names and timestamps
private when appropriate.
"""

import argparse
import json
import os
import sys
from datetime import timedelta


def timestamp(milliseconds):
    return str(timedelta(milliseconds=milliseconds))


def arguments():
    parser = argparse.ArgumentParser(
        description="Print a timestamped shot list from an Ice Lab video search.",
        epilog="Without a query, reads `icelab search --json` output from stdin.",
    )
    parser.add_argument("query", nargs="?", help="what to look for, in plain words")
    parser.add_argument("--limit", type=int, default=5, help="most matches to print (default 5)")
    parser.add_argument("--asset-id", action="append", help="search only this video (repeatable)")
    parser.add_argument("--index", help="search one index")
    parser.add_argument("--scope", choices=["demo"], help="demo searches the sample collection")
    return parser.parse_args()


def search(options):
    """Search with the Ice Lab client and return the matches as dictionaries."""
    api_key = os.environ.get("ICELAB_API_KEY", "").strip()
    if not api_key:
        sys.exit("Set ICELAB_API_KEY first. Create a key at https://console.icelab.sh/settings/api-tokens.")
    try:
        from icelab import IceLabMedia, IceLabMediaError
    except ImportError:
        sys.exit("Install the Ice Lab client first: pip install icelab-media")

    request = {"query": options.query, "limit": options.limit}
    if options.asset_id:
        request["asset_ids"] = options.asset_id
    if options.index:
        request["index"] = options.index
    if options.scope:
        request["scope"] = options.scope

    base_url = os.environ.get("ICELAB_BASE_URL", "https://api.icelab.sh")
    # errors from the http layer can quote the request, key included, so print only their kind.
    try:
        with IceLabMedia(api_key=api_key, base_url=base_url) as client:
            return [vars(hit) for hit in client.search(request).results]
    except IceLabMediaError as error:
        sys.exit(f"Search failed: the API answered HTTP {error.status}. Check the key, the query and your credits.")
    except Exception as error:
        sys.exit(f"Search failed: could not complete the request to {base_url} ({type(error).__name__}).")


def main():
    options = arguments()
    if options.query:
        hits = search(options)
    elif sys.stdin.isatty():
        sys.exit('Pass a query, for example: python3 search-library.py "a red car at night"')
    else:
        hits = json.load(sys.stdin)["results"]
    if not hits:
        print("No matches. Try a different description.", file=sys.stderr)
    for hit in hits:
        source = hit.get("asset_id") or hit.get("document_id") or hit["clip_id"]
        start, end = timestamp(hit["start_ms"]), timestamp(hit["end_ms"])
        print(f"{start} – {end}  {source}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, AttributeError) as error:
        sys.exit(f"Expected Ice Lab search --json output. Check the CLI response ({error}).")
