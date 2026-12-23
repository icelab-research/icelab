"""Ice Lab media SDK demo — CLI and programmatic usage examples."""


def _ms_to_time(ms: int) -> str:
    seconds = ms // 1000
    return f"{seconds // 60}:{seconds % 60:02d}"


def _print_results(results: list) -> None:
    if not results:
        print("  (no results)")
        return
    for i, r in enumerate(results, 1):
        start = _ms_to_time(r.start_ms)
        end = _ms_to_time(r.end_ms)
        print(f"  {i}. score={r.score:.2f}  {start}–{end}  {r.match_type}")
