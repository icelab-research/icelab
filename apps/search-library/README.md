# Ice Lab shot list example

`search-library.py` prints one line for each moment a search finds: start time, end time and the video it is in.

```
1:18:25 – 1:18:40  droid_c000_f220_exterior_2_left
0:03:15 – 0:03:25  droid_c000_f124_exterior_2_left
```

Run the commands below from this folder.

## Search with the Python client and an API key

```sh
pip install icelab-media
export ICELAB_API_KEY=...   # create one at https://console.icelab.sh/settings/api-tokens
```

Try the sample collection first. It uses no credits.

```sh
python3 search-library.py "robot arm wiping a table" --scope demo --index robotics
```

Then search your own indexed videos. A visual search [uses credits](https://icelab.sh/pricing).

```sh
python3 search-library.py "a red car at night" --limit 10
python3 search-library.py "a red car at night" --asset-id video
```

## Or pipe in results from the CLI

This way needs no API key in the script and nothing but Python. Install the [`icelab` CLI](https://docs.icelab.sh/docs/cli) and sign in first.

```sh
icelab search "robot arm wiping a table" --scope demo --index robotics --json | python3 search-library.py
```

The script reads the API key from the environment only and never prints playback links.
