"""Compose the six reviewed domains into the existing maintenance controller.

Exact source and unit sets are required; component receipts alone cannot grant
authority. This covers the listed systemd triggers and signer exclusion, not
arbitrary root commands, original-resource absence or a finished release.
"""
import copy, json, uuid
import core_control_sources as K
import retention_control_sources as R
import remaining_control_sources as S
import host_unit_control as H

def require(ok,code):
 if ok is not True:raise ValueError('FULL_CONTROL_'+code)
canonical,sha=K.canonical,K.sha

class FullProof:
 def __init__(self,core,legacy,remaining):
  require(type(core) is K.CoreProof and type(legacy) is R.RetentionProof
   and type(remaining) is S.RemainingProof,'AUTHENTICATED_COMPONENTS')
  self.core,self.legacy,self.remaining=core,legacy,remaining
  a,b,c=core.contribution(),legacy.contribution(),remaining.contribution()
  self.sources={};self.units=[]
  for part in (a,b,c):
   require(not(set(self.sources)&set(part['sources'])),'DUPLICATE_SOURCE')
   self.sources.update(part['sources']);self.units.extend(part['units'])
  self.units.sort(key=lambda r:r['name'])
  require(len(self.units)==89 and len({r['name'] for r in self.units})==89,'UNIT_SET')
  require(len(self.sources)<=256,'SOURCE_LIMIT')
  self.selection=copy.deepcopy(a['cooperativeSelection'])
  self.inventory=dict(format='ido-maintenance-trigger-inventory-v1',domains=[
   dict(role='old-owner',control='stop-old-owner',main=K.MAIN,recovery=K.RECOVERY),
   *self.selection['domains'],b['domain'],*c['domains']])
  require({x['role'] for x in self.inventory['domains']}==
   {'old-owner','backup','review33-retention','legacy-retention','signer','certbot'},'DOMAIN_SET')
  self.inventory_raw=canonical(self.inventory)
 def verify_sources(self):
  self.core.verify_sources();self.legacy.verify_sources();self.remaining.verify_sources();return True
 def contract(self,plan):
  require(str(uuid.UUID(plan['operationId']))==plan['operationId'],'OPERATION')
  require(plan['triggerInventorySha256']==sha(self.inventory_raw),'INVENTORY_HASH')
  return canonical(dict(format='ido-launch0149-host-units-v1',operationId=plan['operationId'],
   triggerInventorySha256=sha(self.inventory_raw),sources=self.sources,units=self.units))
 def authenticate_contract(self,raw,plan):
  require(type(raw) is bytes and raw==self.contract(plan),'CONTRACT_EXACT_SET')
  self.core.verify_binding(raw,self.inventory_raw,plan)
  self.legacy.verify_binding(raw,self.inventory_raw)
  self.remaining.verify_sources()
  # All three contributions, including exact remaining-domain configuration,
  # were used to construct the immutable expected contract above. No superset.
  return True
 def authenticate_inventory(self,raw,selection):
  require(raw==self.inventory_raw and selection==self.selection,'INVENTORY_EXACT_SET')
  self.verify_sources();return True
 def summary(self):
  return dict(format='ido-launch0149-full-host-controls-v1',status='six-domains-composed',units=89,
   sourceFiles=len(self.sources),triggerInventorySha256=sha(self.inventory_raw),
   unitConfigurationSha256=sha(canonical(self.units)),sourcesSha256=sha(canonical(self.sources)),
   domains=[x['role'] for x in self.inventory['domains']],
   authorityScope='reviewed-systemd-controls-and-signer-database-writer-exclusion',
   arbitraryRootCommandsFenced=False,cronAndManualTriggersVerified=False,
   completeHostWriterClosure=False,writerQuiescenceVerified=False,
   servicesChanged=False,deploymentReady=False)

class MaintenanceControls:
 """Real callback wiring; admission/resource/handoff adapters remain separate.

 The same instance owns the fences and their parent journal attempt. No new
 journal, retry, fixture success, automatic restoration or live CLI is added.
 """
 def __init__(self,proof,journal):
  require(type(proof) is FullProof,'FULL_PROOF_REQUIRED')
  self.proof=proof
  self.host=H.HostUnitControl(journal,proof.contract(journal.plan),proof.authenticate_contract)
 def other_controls(self,inventory_raw):
  require(inventory_raw==self.proof.inventory_raw,'INVENTORY_EXACT_SET')
  if self.host.applied:self.host.verify_stopped()
  else:self.host.verify()
  digest=sha(canonical(dict(contractSha256=sha(self.host.raw),applied=self.host.applied,
   signer=self.proof.remaining.container)))
  return {role:dict(state='verified-no-writes' if role=='signer' else
   'suppressed' if self.host.applied else 'ready-to-suppress',evidenceSha256=digest)
   for role in ('legacy-retention','certbot','signer')}
 def flow_arguments(self):
  return dict(full_inventory_raw=self.proof.inventory_raw,selection=copy.deepcopy(self.proof.selection),
   authenticate_inventory=self.proof.authenticate_inventory,authenticate_other_controls=self.other_controls,
   verify_owner_units=self.host.verify,prepare_other_controls=self.host.apply)
