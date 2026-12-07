"""Pytest bootstrap: make the harness importable even without installation."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]  # agent-harness/
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
