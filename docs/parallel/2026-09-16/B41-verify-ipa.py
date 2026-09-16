"""Windows static IPA inspection. No install, codesign, Apple portal, or private signing inputs."""
import argparse,datetime,hashlib,json,os,pathlib,plistlib,re,struct,subprocess,zipfile
from cryptography import x509
from cryptography.hazmat.primitives import hashes

ROOT=pathlib.Path(__file__).resolve().parents[2]
OPENSSL=pathlib.Path('C:/Program Files/Git/mingw64/bin/openssl.exe')
OPENSSL_SHA='822034da8a01558c17cbe53f42f33985a6eaf7c89e21273779f9c6560d8c4d78'
BUILD=json.loads((ROOT/'.tmp/b41/build-receipt.json').read_text('utf-8'))['id']
def require(ok,code):
    if not ok:raise ValueError(code)
def sha(data):return hashlib.sha256(data).hexdigest()
def sha_file(path):
    digest=hashlib.sha256()
    with path.open('rb') as handle:
        while part:=handle.read(1024*1024):digest.update(part)
    return digest.hexdigest()
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--ipa',type=pathlib.Path,required=True)
parser.add_argument('--sha256',required=True)
parser.add_argument('--output',type=pathlib.Path,required=True)
args=parser.parse_args()
require(args.ipa.is_absolute() and args.ipa.suffix=='.ipa' and args.ipa.is_file(),'IPA_PATH_INVALID')
require(not any(p.is_symlink() or p.is_junction() for p in (args.ipa,*args.ipa.parents)),'IPA_LINK_REJECTED')
before=args.ipa.stat()
require(0<before.st_size<=1024**3 and re.fullmatch('[a-f0-9]{64}',args.sha256) and sha_file(args.ipa)==args.sha256,'IPA_DIGEST_MISMATCH')
download=json.loads(args.ipa.with_name(args.ipa.name+'.download.json').read_text(encoding='utf-8'))
require(download['buildId']==BUILD and download['sourceCommit']=='7949f7bf271d8be5ae58c0474616ba3c439e3fa2'
        and download['platform']=='IOS' and download['profile']=='internal-release' and download['buildNumber']=='10'
        and download['sha256']==args.sha256 and download['bytes']==before.st_size,'DOWNLOAD_RECEIPT_MISMATCH')
binding=json.loads((ROOT/'config/mobile-staging-candidate.json').read_text(encoding='utf-8'))
expected=json.loads((ROOT/'scripts/eas-ios-existing-credentials.pins.json').read_text(encoding='utf-8'))['expected']
require(sha_file(OPENSSL)==OPENSSL_SHA,'OPENSSL_BYTES_MISMATCH')
report={'format':'ido-ipa-windows-static-review-v1','buildId':BUILD,'sourceCommit':download['sourceCommit'],
        'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'ipa':str(args.ipa),'bytes':before.st_size,'sha256':args.sha256,
        'openssl':str(OPENSSL),'opensslSha256':OPENSSL_SHA,'macosCodeSigningVerified':False,'appInstalled':False,'appExecuted':False,
        'networkUsed':False,'privateSigningMaterialRead':False,'deviceUdidsIncluded':False,'profileContentsWritten':False}
with zipfile.ZipFile(args.ipa) as archive:
    infos=archive.infolist();names=[i.filename for i in infos]
    require(len(infos)<=25000 and len(set(names))==len(names) and sum(i.file_size for i in infos)<=2*1024**3,'IPA_ARCHIVE_LIMIT')
    require(all(not name.startswith('/') and '\\' not in name and '..' not in name.split('/') for name in names),'IPA_ENTRY_PATH_INVALID')
    mains=[n for n in names if re.fullmatch(r'Payload/[^/]+\.app/Info\.plist',n)]
    require(len(mains)==1,'IPA_MAIN_APP_AMBIGUOUS')
    app=mains[0][:-len('Info.plist')]
    def read(name,limit):
        info=archive.getinfo(name);require(not info.is_dir() and info.file_size<=limit,'IPA_MEMBER_LIMIT');return archive.read(info)
    info=plistlib.loads(read(app+'Info.plist',1024**2))
    require(info.get('CFBundleIdentifier')==expected['bundleIdentifier'] and info.get('CFBundleVersion')=='10'
            and info.get('CFBundleShortVersionString')=='0.1.0','IPA_IDENTITY_MISMATCH')
    schemes=[scheme for entry in info.get('CFBundleURLTypes',[]) for scheme in entry.get('CFBundleURLSchemes',[])]
    require(binding['appScheme'] in schemes,'IPA_CALLBACK_SCHEME_MISSING')
    require(schemes.count('fcztcx-alipay-pay')==1 and info.get('IdoAlipayCallbackScheme')=='fcztcx-alipay-pay','ALIPAY_SCHEME_MISMATCH')
    require(info.get('IdoAlipayCandidateId')=='alipay-ios-internal-20260912-v1' and info.get('IdoAlipayCandidateProductionEligible') is False,'ALIPAY_CANDIDATE_MISMATCH')
    require(info.get('NSAppTransportSecurity')=={'NSAllowsArbitraryLoads':False,'NSAllowsLocalNetworking':False},'ALIPAY_ATS_MISMATCH')
    binary=read(app+info['CFBundleExecutable'],256*1024**2)
    require(all(symbol in binary for symbol in (b'IdoAlipayModule',b'AlipaySDK')),'ALIPAY_NATIVE_MODULE_MISSING')
    report['alipayNativeSymbolsPresent']=True
    report['alipayInternalCandidateVerified']=True
    report['bundle']={key:info.get(key) for key in ('CFBundleIdentifier','CFBundleVersion','CFBundleShortVersionString','MinimumOSVersion')}
    report['urlSchemes']=schemes
    report['iconMetadata']=info.get('CFBundleIcons',{})
    report['iconFiles']=[{'path':entry.filename,'bytes':entry.file_size} for entry in infos if entry.filename.startswith(app) and 'AppIcon' in entry.filename and entry.filename.endswith('.png')]
    require(bool(report['iconMetadata'].get('CFBundlePrimaryIcon')) and bool(report['iconFiles']),'IPA_LAUNCHER_ICON_MISSING')
    cms=read(app+'embedded.mobileprovision',10*1024**2)
    environment={k:v for k,v in os.environ.items() if k.lower() in ('systemroot','windir')}
    environment.update({'OPENSSL_CONF':'NUL','PATH':str(OPENSSL.parent)})
    decoded=subprocess.run([str(OPENSSL),'cms','-verify','-inform','DER','-noverify'],input=cms,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
        env=environment,cwd=args.output.parent,timeout=20,creationflags=subprocess.CREATE_NO_WINDOW)
    require(decoded.returncode==0 and 0<len(decoded.stdout)<=10*1024**2,'EMBEDDED_PROFILE_CMS_INVALID')
    profile=plistlib.loads(decoded.stdout);entitlements=profile['Entitlements'];devices=profile.get('ProvisionedDevices')
    require(profile.get('TeamIdentifier')==[expected['appleTeamIdentifier']]
            and entitlements.get('application-identifier')==expected['appleTeamIdentifier']+'.'+expected['bundleIdentifier']
            and entitlements.get('get-task-allow') is False and profile.get('ProvisionsAllDevices',False) is False,'IPA_PROFILE_BINDING_MISMATCH')
    require(isinstance(devices,list) and len(devices)==len(set(devices))==expected['deviceCount'],'IPA_PROFILE_DEVICE_COUNT_MISMATCH')
    registered=json.loads((ROOT/'.tmp/b41/devices.json').read_text(encoding='utf-8'))
    require(set(devices)=={device['identifier'] for device in registered if device.get('enabled') is True},'IPA_REGISTERED_DEVICE_MISMATCH')
    report['profileDevicesMatchRegisteredEasDevices']=True
    expires=profile['ExpirationDate'].replace(tzinfo=datetime.timezone.utc)
    require(expires>datetime.datetime.now(datetime.timezone.utc),'IPA_PROFILE_EXPIRED')
    certificates=profile.get('DeveloperCertificates');require(isinstance(certificates,list) and len(certificates)==1,'IPA_PROFILE_CERTIFICATES_AMBIGUOUS')
    certificate=x509.load_der_x509_certificate(certificates[0])
    require(certificate.serial_number==int(expected['certificateSerial'],16),'IPA_PROFILE_CERTIFICATE_MISMATCH')
    require(certificate.not_valid_before_utc<=datetime.datetime.now(datetime.timezone.utc)<certificate.not_valid_after_utc,'IPA_PROFILE_CERTIFICATE_EXPIRED')
    report['embeddedProfile']={'sha256':sha(cms),'uuid':profile.get('UUID'),'teamIdentifiers':profile['TeamIdentifier'],
        'applicationIdentifier':entitlements['application-identifier'],'getTaskAllow':False,'provisionsAllDevices':False,
        'registeredDeviceCount':len(devices),'expiration':expires.isoformat(),'cmsSignatureVerifiedWithEmbeddedSigner':True,
        'signerTrustChainVerified':False,'expectedEasProfileRecordId':expected['profileId'],'expectedEasPortalIdentifier':expected['profilePortalId'],
        'easProfileIdEqualsEmbeddedUuidClaimed':False,
        'developerCertificate':{'serialNumber':format(certificate.serial_number,'X'),'sha256':certificate.fingerprint(hashes.SHA256()).hex(),
        'notBefore':certificate.not_valid_before_utc.isoformat(),'notAfter':certificate.not_valid_after_utc.isoformat()}}
    bundles=[n for n in names if n.startswith(app) and '/' not in n[len(app):] and n.endswith('.jsbundle')]
    require(len(bundles)==1,'IPA_JS_BUNDLE_AMBIGUOUS')
    data=read(bundles[0],64*1024**2)
    require(len(data)>=12 and struct.unpack_from('<Q',data)[0]==0x1F1903C103BC1FC6,'IPA_HERMES_MAGIC_MISMATCH')
    probes={'apiBaseUrl':binding['apiBaseUrl'],'oidcIssuer':binding['oidcIssuer'],'oidcClientId':binding['oidcClientId'],
        'callback':binding['appScheme']+'://oauth/callback','oldApi':'https://staging.fcztcx.com/app-api','oldIssuer':'https://staging.fcztcx.com/auth/realms/ido-staging'}
    matches={key:{'value':value,'count':data.count(value.encode()),'firstByteOffset':data.find(value.encode())} for key,value in probes.items()}
    require(all(matches[k]['count']>=1 for k in ('apiBaseUrl','oidcIssuer','oidcClientId','callback'))
            and matches['oldApi']['count']==matches['oldIssuer']['count']==0,'IPA_JS_BINDING_BYTES_MISMATCH')
    require(all(value.encode() in data for value in ('alipay-ios-internal-20260912-v1','fcztcx-alipay-pay','2021006197615874','2088451735216282')),'ALIPAY_RUNTIME_BINDING_MISSING')
    require(b'outerwear_bottom' in data,'IPA_TWO_PIECE_BINDING_MISSING')
    report['twoPieceBindingStringPresent']=True
    require(b'0123_management_account_domains' in data,'IPA_0123_COMPATIBILITY_MISSING')
    require(b'/api/auth/registration/' in data,'IPA_PHONE_REGISTRATION_BINDING_MISSING')
    report['management0123AndPhoneRegistrationStringsPresent']=True
    designer_probes=['0117_designer_session_candidate','/api/ai/designer/sessions']
    require(all(probe.encode() in data for probe in designer_probes),'IPA_DESIGNER_BINDINGS_MISSING')
    media_probes=['public_image_timeout','public_image_load_failed','.mobile-v1.jpg']
    require(all(probe.encode() in data for probe in media_probes),'IPA_MEDIA_REPAIR_BINDINGS_MISSING')
    report['mediaRepairBindingStringsPresent']=True
    report['hermes']={'path':bundles[0],'bytes':len(data),'sha256':sha(data),'version':struct.unpack_from('<I',data,8)[0],'matches':matches,
        'designerBindingStringsPresent':True,
        'instructionsExecuted':False,'controlFlowVerified':False}
after=args.ipa.stat()
require((before.st_size,before.st_ino,before.st_mtime_ns)==(after.st_size,after.st_ino,after.st_mtime_ns) and sha_file(args.ipa)==args.sha256,'IPA_CHANGED_DURING_INSPECTION')
report['status']='static-checks-passed-with-macos-and-runtime-limitations'
report['limitations']=['Windows static inspection does not verify the complete Apple Mach-O code signature, app entitlements signature, or install eligibility.',
    'CMS mathematical signature is verified with its embedded signer; Apple trust chain and revocation are not validated.',
    'Embedded profile UUID and EAS record/portal IDs are different identifier kinds; equality is not asserted.',
    'Embedded devices match the EAS registered devices; the user confirmed their phone, but no physical-device inspection was performed.',
    'Exact Hermes byte strings do not prove runtime service routing, server deployment or successful login.']
report['helperSha256']=sha_file(pathlib.Path(__file__).resolve())
with args.output.open('x',encoding='utf-8',newline='\n') as handle:json.dump(report,handle,indent=2);handle.write('\n')
print(json.dumps({'status':report['status'],'receipt':str(args.output),'sha256':sha_file(args.output)}))
