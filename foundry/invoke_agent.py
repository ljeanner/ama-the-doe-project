"""Local stdin/stdout launcher; run with the existing isolated x64 Python runtime."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path[:0] = [str(ROOT / ".sdk-packages"), str(ROOT / "src")]

if __name__ == "__main__":
    try:
        from meridian_foundry.invocation import main
    except ImportError:
        sys.stderr.write('{"event":"foundry.invocation.failed","code":"dependencies_missing"}\n')
        sys.stdout.buffer.write(
            b'{"schemaVersion":1,"ok":false,"error":{"code":"dependencies_missing",'
            b'"message":"Use the documented x64 Python runtime with the installed SDK packages."}}\n'
        )
        raise SystemExit(1) from None
    raise SystemExit(main(ROOT))
