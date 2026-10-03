# Frozen quality DTO compatibility fixtures

These are unchanged schema source snapshots from commit `42054527ad752fcf826ee68c6ef4e8da533f9c50`:

- `image_generation.py.txt`: `ido-ai-engine/backend/app/schemas/image_generation.py`
- `presentation.py.txt`: `ido-ai-engine/backend/app/schemas/presentation.py`

`test_quality_advisory.py` checks their SHA-256 after normalizing checkout line endings
to LF, then loads them into isolated modules to parse complete current Agent outputs.
The snapshots must not follow production schema edits: they represent the rollback
baseline. Keeping them here makes the test independent of Git history, shallow checkout
settings, or an installed Git executable. The `.txt` suffix prevents Python tooling
from treating the old snapshots as current implementation files.
