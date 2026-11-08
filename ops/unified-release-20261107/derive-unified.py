"""Derive review33 from verified review32 bytes and a verified server image receipt.

CORE is the sealed generic derivation. It preserves the parent runtime, web routes,
limits, credentials and all unrelated settings. This wrapper changes only the
explicit 0148 host contract and the engine image, then regenerates every affected pin.
"""
import copy,json,hashlib
CORE = None
ID='34bcd68236c945dcaa6c181b1d505867'
BEFORE='/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1'
AFTER='/srv/ido-mobile-candidate-v1/creation-review33-20261107-v1'
PARENT='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501'
OLD_TEMPLATE='21024cc9e49d519e8a63724464c5e6138424eb224a0eb7b49b84308b885ddc66'
OLD_WEB='348fd267fca772e0eba41a34d0c7af13e4e5f938483c527c1c2edd806db29367'
OLD_IMAGE='sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7'
OLD_AGENT_IMAGE='sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
IMAGE_SOURCE='e6a90734c394ceb3b66236c9c619289207a2ab6d'
SOURCE='24c4d59dc67fed6f196ae970b00685d5d9527761'
WEB='9afafed482d8a2ca4ea05d6749bf1f0cc4ae25026f508b82e1c372e9694eec59'
WEB_SOURCE='397b62e18d3c4acc4a314149492113d20ebd120aff4edb3289add239b1a5e188'
WEB_FILES=58
AUTHORITY='646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY='9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
OLD_SCHEMA='0138_designer_order_intents'
SCHEMA='0148_display_payload_erasure_candidate'
IMAGE=AGENT_IMAGE=None

def require(ok,code='UNIFIED_DERIVATION_REFUSED'):
    if ok is not True:raise ValueError(code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(b):return dict(bytes=len(b),sha256=sha(b))
def replace(raw,before,after):
    require(raw.count(before)==1,'UNIFIED_RUNTIME_ANCHOR_CHANGED')
    return raw.replace(before,after)

def bind(receipt):
    global IMAGE,AGENT_IMAGE
    require(CORE is not None and IMAGE is None and AGENT_IMAGE is None,'UNIFIED_IMAGE_BIND_ONCE')
    require(receipt['apiParentImage']==OLD_IMAGE and receipt['agentParentImage']==OLD_AGENT_IMAGE
        and receipt['sourceCommit']==IMAGE_SOURCE,'UNIFIED_IMAGE_PARENT_CHANGED')
    IMAGE,AGENT_IMAGE=receipt['apiImage'],receipt['agentImage']
    require(IMAGE!=OLD_IMAGE and AGENT_IMAGE!=OLD_AGENT_IMAGE,'UNIFIED_SUCCESSOR_REQUIRED')

def derive(read,web_read):
    require(IMAGE is not None and AGENT_IMAGE is not None,'UNIFIED_ORIGINAL_RECEIPT_REQUIRED')
    raw=read('ai-deployment-manifest.json');require(sha(raw)==PARENT,'UNIFIED_PARENT_CHANGED')
    parent=json.loads(raw)
    prior=parent['creationReview32Release']
    require(parent['schema']==OLD_SCHEMA and prior['image']==OLD_IMAGE and prior['agentImage']==OLD_AGENT_IMAGE
        and prior['schemaChanges']==0 and prior['servedWebManifestSha256']==OLD_WEB,'UNIFIED_PARENT_SCOPE')
    # CORE performs its exact checks on the complete old runtime before modifying any byte.
    values=dict(BEFORE=BEFORE,AFTER=AFTER,PARENT=PARENT,OLD_TEMPLATE=OLD_TEMPLATE,PARENT_FILES=107,
        PRIOR_KEY='creationReview32Release',PRIOR_EXPECT=prior,OLD_IMAGE=OLD_IMAGE,IMAGE=IMAGE,IMAGE_CHANGE=True,
        OLD_AGENT_IMAGE=OLD_AGENT_IMAGE,AGENT_IMAGE=OLD_AGENT_IMAGE,IMAGE_SOURCE=IMAGE_SOURCE,
        WEB_CHANGE=True,OLD_WEB=OLD_WEB,WEB=WEB,WEB_SOURCE=WEB_SOURCE,WEB_FILES=WEB_FILES,SOURCE=SOURCE,
        ENV_ADD={'DISPLAY_PRODUCTS_ENABLED':'true','VEHICLE_DISPLAY_ENABLED':'true'},
        ENV_REQUIRE={'CROWDFUNDING_ENABLED':'true','CREATIVE_MATERIALS_ENABLED':'true','MOBILE_NATIVE_ACCOUNTS_URL':'http://identity:8080/mobile-candidate/auth'},
        RECORD_KEY='creationReview33Release',RECORD_FLAGS=dict(imageChanged=True,webChanged=True,agentChanged=True,
            edgeRoutesChanged=False,nativeAuthConfigurationChanged=False,pluginChanged=False,
            schemaChanges=9,paidCalls=0,mobileBuilds=0,displayErasureCompatibility=True,displayProducts=True,
            messageCenter=True,experiencePolicy=True,experienceRuntime=True,policyActivated=False))
    for k,v in values.items():setattr(CORE,k,v)
    files=CORE.derive(read,web_read)
    name='runtime/linux-runtime-template.json';template=json.loads(files[name]);prior_template=copy.deepcopy(template)
    service=template['compose']['services'];env=service['api']['environment']
    expected={'APP_SCHEMA_VERSION':OLD_SCHEMA,'CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE':'staging-edge-0138',
        'CANDIDATE_DESIGNER_ORDER_HOST_PROFILE':'designer-orders-0138'}
    replacement={'APP_SCHEMA_VERSION':SCHEMA,'CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE':'staging-edge-0148',
        'CANDIDATE_DESIGNER_ORDER_HOST_PROFILE':'display-products-0148'}
    require(all(env.get(k)==v for k,v in expected.items()) and service['agent']['image']==OLD_AGENT_IMAGE,'UNIFIED_HOST_PROFILE_CHANGED')
    prefix='release/'+ID+'/'
    contract=json.loads(files[prefix+'designer-deployment-contract.json'])
    require(contract['schema']==OLD_SCHEMA and env['DESIGNER_DEPLOYMENT_CONTRACT_SHA256']==sha(files[prefix+'designer-deployment-contract.json']),'UNIFIED_CONTRACT_PIN')
    contract['schema']=SCHEMA;files[prefix+'designer-deployment-contract.json']=canonical(contract)
    files[prefix+'api-start.mjs']=replace(files[prefix+'api-start.mjs'],OLD_SCHEMA.encode(),SCHEMA.encode())
    files[prefix+'designer-bind-resources.mjs']=replace(files[prefix+'designer-bind-resources.mjs'],b'designer-orders-0138',b'display-products-0148')
    env.update(replacement);env['DESIGNER_DEPLOYMENT_CONTRACT_SHA256']=sha(files[prefix+'designer-deployment-contract.json'])
    service['agent']['image']=AGENT_IMAGE
    for launcher in template['launchers']:launcher.update(pin(files[prefix+launcher['name']]))
    restored=copy.deepcopy(template);restored['compose']['services']['agent']['image']=OLD_AGENT_IMAGE
    restored['compose']['services']['api']['environment'].update(expected)
    restored['compose']['services']['api']['environment']['DESIGNER_DEPLOYMENT_CONTRACT_SHA256']=prior_template['compose']['services']['api']['environment']['DESIGNER_DEPLOYMENT_CONTRACT_SHA256']
    restored['launchers']=prior_template['launchers'];require(restored==prior_template,'UNIFIED_UNEXPECTED_TEMPLATE_CHANGE')
    prior_pin=sha(files[name]);files[name]=canonical(template)
    files['runtime/linux-runtime.py']=replace(files['runtime/linux-runtime.py'],prior_pin.encode(),sha(files[name]).encode())
    manifest=json.loads(files.pop('ai-deployment-manifest.json'))
    manifest.update(schema=SCHEMA,newTemplateSha256=sha(files[name]))
    manifest['creationReview33Release'].update(agentImage=AGENT_IMAGE)
    manifest['files']={n:pin(b) for n,b in sorted(files.items())};files['ai-deployment-manifest.json']=canonical(manifest)
    for n,b in files.items():
        if n.endswith('.py'):compile(b,n,'exec')
    return files
