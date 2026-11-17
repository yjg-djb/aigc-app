import hashlib,importlib.metadata,json,platform,tomllib
from pathlib import Path
from packaging.requirements import Requirement
pins={'pyproject.toml': 'a1a6e08579cbf53a8676ac17fdc53d8aeb62237108238a92a69b6b525619f96a', 'runtime-wheels.json': '99f0240d0b298367d8239589a2d2515b1e7fb81b70a28eb3bdfbad05364e1187', 'requirements.runtime.txt': '8da440ead07ee068c0e12d42dceffed58be350b9cfbbc903008e4bf72fb7ce1c'};root=Path('/app')
for name,digest in pins.items():
 p=root/name
 if p.is_symlink() or not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:raise ValueError('AGENT_DEPENDENCY_FILE_CHANGED')
policy=json.loads((root/'runtime-wheels.json').read_bytes())
if policy['format']!='ido-python-runtime-wheels-v1' or policy['requirementsSha256']!=pins['requirements.runtime.txt'] or policy['python']!=platform.python_version() or policy['platform']!='linux/amd64' or platform.system()!='Linux' or platform.machine()!='x86_64':raise ValueError('AGENT_DEPENDENCY_RUNTIME_CHANGED')
for entry in policy['packages']:
 if importlib.metadata.version(entry['name'])!=entry['version']:raise ValueError('AGENT_INSTALLED_VERSION_CHANGED')
declared=tomllib.loads((root/'pyproject.toml').read_text())['project']['dependencies'];checked=0
for raw in declared:
 required=Requirement(raw)
 if required.marker is None or required.marker.evaluate():
  if importlib.metadata.version(required.name) not in required.specifier:raise ValueError('AGENT_DECLARED_DEPENDENCY_MISMATCH')
  checked+=1
print(json.dumps(dict(status='local-agent-dependency-versions-verified',packagesVerified=len(policy['packages']),declaredDependenciesVerified=checked,python=platform.python_version(),platform='linux/amd64',dependencyFilePins=pins)))
