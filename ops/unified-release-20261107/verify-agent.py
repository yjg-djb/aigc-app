"""Offline verification of the sealed display engine. No credentials, model calls or database."""
import asyncio,hashlib,importlib.util,json,sys
from pathlib import Path
ROOT=Path('/app')
FILES = None
SOURCE_COMMIT = None
def require(ok,code):
 if not ok:raise ValueError(code)
def extended_smoke():
 from uuid import uuid4
 from pydantic import ValidationError
 from app.schemas.wearable_display import WearableDisplayInput,wearable_views
 from app.schemas.presentation import VehicleCatalogFilmInput
 image=dict(url='https://synthetic.invalid/reference.png',mime_type='image/png',content_sha256='a'*64)
 ring=dict(item_id=uuid4(),slot='hand',image=image)
 body=dict(contract_version='wearable_display_v1',person=image,items=[ring],view='hand',scene='plain studio')
 parsed=WearableDisplayInput.model_validate(body)
 require(wearable_views(parsed.items)==('hand',()),'UNIFIED_JEWELRY_VIEW')
 mixed={**body,'items':[dict(item_id=uuid4(),slot='top',image=image),ring],'view':'overall'}
 require(wearable_views(WearableDisplayInput.model_validate(mixed).items)==('overall',('hand',)),'UNIFIED_MIXED_VIEW')
 for invalid in [{**body,'view':'overall'},{**mixed,'view':'hand'}, {**mixed,'items':[ring,ring]}]:
  try:WearableDisplayInput.model_validate(invalid)
  except ValidationError:continue
  raise ValueError('UNIFIED_CONFLICT_ACCEPTED')
 film=dict(contract_version='vehicle_catalog_film_v1',item_id=uuid4(),image=dict(url=image['url'],mime_type='image/png'),content_sha256='a'*64)
 VehicleCatalogFilmInput.model_validate(film)
 try:VehicleCatalogFilmInput.model_validate({**film,'film_type':'window_film'})
 except ValidationError:pass
 else:raise ValueError('UNIFIED_WINDOW_FILM_ACCEPTED')
 from app.api.routes import mobile_contract as routes
 class Gateway:
  def __init__(self,available):self.available=available
  def supports_wearable_display(self):return self.available
  def supports_vehicle_transfer(self):return self.available
 old=routes.get_model_gateway
 try:
  for available in (False,True):
   routes.get_model_gateway=lambda:Gateway(available)
   require(asyncio.run(routes.get_wearable_display_capability())==dict(version='wearable_display_v1',available=available),'UNIFIED_WEARABLE_CAPABILITY')
   require(asyncio.run(routes.get_vehicle_catalog_film_capability())==dict(version='vehicle_catalog_film_v1',available=available),'UNIFIED_VEHICLE_CAPABILITY')
 finally:routes.get_model_gateway=old

def main(mode):
 require(mode in ('parent','successor') and isinstance(FILES,dict) and len(FILES)==19,'UNIFIED_AGENT_ARGUMENTS')
 for name,pins in FILES.items():
  require(name.startswith('app/') and '..' not in name,'UNIFIED_AGENT_PATH')
  p=ROOT/name;require(not p.is_symlink(),'UNIFIED_AGENT_LINK')
  if mode=='parent' and pins['parent'] is None:require(not p.exists(),'UNIFIED_AGENT_NEW_EXISTS');continue
  require(p.is_file(),'UNIFIED_AGENT_FILE_MISSING')
  sha=hashlib.sha256(p.read_bytes()).hexdigest()
  require(sha in pins['parent'] if mode=='parent' else sha==pins['successor'],'UNIFIED_AGENT_BYTES_CHANGED')
 if mode=='parent':return dict(status='unified-agent-parent-verified',files=len(FILES))
 sys.path.insert(0,str(ROOT))
 import app.main
 # Keep the existing independent creation/composition regressions, without requiring the old source hashes on replaced display files.
 spec=importlib.util.spec_from_file_location('previous_release',ROOT/'verify-creation-review12-agent.py')
 old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old)
 require(old.fix_smoke(),'UNIFIED_PREVIOUS_ENGINE_REGRESSION')
 extended_smoke()
 return dict(status='unified-agent-source-verified',sourceCommit=SOURCE_COMMIT,files=len(FILES),modulesLoaded=True,
  previousCreationRegression=True,wearableDisplay=True,vehicleCatalogFilm=True,conflictsRejected=True,capabilityRoutes=True,paidCalls=0,databaseWrites=0)

if __name__=='__main__':
 try:
  require(len(sys.argv)==2,'UNIFIED_AGENT_ARGUMENTS');print(json.dumps(main(sys.argv[1]),sort_keys=True))
 except Exception as error:
  text=str(error);print(text if text.startswith('UNIFIED_') else 'UNIFIED_AGENT_VERIFY_FAILED',file=sys.stderr);sys.exit(1)
