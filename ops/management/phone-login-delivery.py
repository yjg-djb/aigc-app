"""Bind existing guarded installer/switch to exactly one phone-theme delivery.

No CLI, dispatch, proof renewal or implicit permission. Caller pins every module.
"""
from pathlib import Path
import hashlib
BEFORE='/srv/ido-mobile-candidate-v1/management-login-20260922-v1'
AFTER='/srv/ido-mobile-candidate-v1/phone-login-20260922-v1'
OLD_MANIFEST='b2921a1a9c9834f1fd28ede3ce7058bce770fbdc2628d57dc6a8fbc976163e91'
NEW_MANIFEST='e343cba73dfcd7a2772dcb1bec4be0140a4bb8e0fe0f89a86fb54fd7cb5afeaa'
OLD_TEMPLATE='8203bdf897826f69de5b8851674f9b4687e174cbb55f656b8d2eb890e387d9c7'
NEW_TEMPLATE='b7aed05aa7389b523e8d98203756e164b359986016747ba4915e7a596bb6c5fa'
ARCHIVE='458bbe101373d57612c725813fa4670d646e5175bd87c9f9bbef114d63f6cc76'
SIZE=3415304
VERSION='20260922-phone-v2'
FOLDER='phone-login-switch-20260922-v1'
def configure(stage,switch,derive):
 if not (switch.AFTER==BEFORE and switch.NEW_MANIFEST==OLD_MANIFEST and switch.NEW_TEMPLATE==OLD_TEMPLATE
         and stage.DEST==Path(BEFORE) and stage.MANIFEST==OLD_MANIFEST
         and derive.BEFORE==BEFORE and derive.AFTER==AFTER and derive.PARENT==OLD_MANIFEST):
  raise ValueError('PHONE_LOGIN_DELIVERY_BINDING_REFUSED')
 for name in ['BEFORE','AFTER','OLD_MANIFEST','NEW_MANIFEST','OLD_TEMPLATE','NEW_TEMPLATE']:
  setattr(switch,name,globals()[name])
 switch.OPERATION_FOLDER=FOLDER;switch.THEME_VERSION=VERSION
 switch.PLAN={**switch.PLAN,'format':'ido-phone-login-switch-v1','beforeManifest':OLD_MANIFEST,
   'afterManifest':NEW_MANIFEST,'beforeTemplate':OLD_TEMPLATE,'afterTemplate':NEW_TEMPLATE,
   'operationId':hashlib.sha256(('phone-login:'+NEW_MANIFEST).encode()).hexdigest()}
 stage.DEST=Path(AFTER);stage.MANIFEST=NEW_MANIFEST;stage.ARCHIVE=ARCHIVE;stage.SIZE=SIZE
 stage.STAGING=stage.DEST.with_name('.phone-login-'+NEW_MANIFEST[:16]+'.staging')
 return switch.PLAN.copy()
