import argparse
import sys
import tempfile
from pathlib import Path

from profiler.sources import SourceError

from . import __version__
from .server import serve


def main():
    p = argparse.ArgumentParser(prog="crosshire-profile-ui", description="Crosshire Profile in the browser: a small server on this computer only. It starts the commands of crosshire-profile and deletes its results when it ends.")
    p.add_argument("--version", action="version", version=f"crosshire-profile-ui {__version__}")
    p.add_argument("--port", type=int, default=0, help="a fixed port; without it any free one")
    p.add_argument("--no-browser", action="store_true", help="only print the address")
    p.add_argument("--temp", metavar="DIR", help="where the private temporary folder is made, for example on an encrypted disk")
    a = p.parse_args()
    if a.temp:
        if not Path(a.temp).expanduser().is_dir():
            sys.exit(f"Error: --temp {a.temp}: there is no such folder.")
        tempfile.tempdir = str(Path(a.temp).expanduser().resolve())
    try:
        serve(a.port, not a.no_browser)
    except SourceError as e:
        sys.exit(f"Error: {e}")


if __name__ == "__main__":
    main()
