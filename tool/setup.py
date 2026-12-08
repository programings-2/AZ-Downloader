"""Generate standard platform runners using the installed Flutter SDK. Run from any directory."""
from pathlib import Path
import argparse, plistlib, shutil, subprocess, tempfile
import xml.etree.ElementTree as ET
root=Path(__file__).resolve().parents[1]
arg=argparse.ArgumentParser()
arg.add_argument('--group',default='group.com.azstudio.downloader')
args=arg.parse_args()
def run(*cmd,cwd=root): subprocess.run(cmd,cwd=cwd,check=True)
if not shutil.which('flutter'): raise SystemExit('Install Flutter stable and add flutter to PATH.')
with tempfile.TemporaryDirectory() as temp:
    src=Path(temp)/'az_downloader_pro'
    run('flutter','create','--no-pub','--platforms=android,ios','--org','com.azstudio',str(src))
    for name in ['android','ios','.metadata']:
        dst=root/name
        if dst.exists(): continue
        if (src/name).is_dir(): shutil.copytree(src/name,dst)
        else: shutil.copy(src/name,dst)
ns='http://schemas.android.com/apk/res/android';ET.register_namespace('android',ns)
key=lambda x:'{'+ns+'}'+x
path=root/'android/app/src/main/AndroidManifest.xml';tree=ET.parse(path);manifest=tree.getroot()
if not any(p.get(key('name'))=='android.permission.INTERNET' for p in manifest.findall('uses-permission')):
    ET.SubElement(manifest,'uses-permission',{key('name'):'android.permission.INTERNET'})
app=manifest.find('application');app.set(key('label'),'AZ Downloader PRO')
activity=app.find('activity')
if not any(a.get(key('name'))=='android.intent.action.SEND' for a in activity.findall('intent-filter/action')):
    filt=ET.SubElement(activity,'intent-filter')
    for tag,attr,val in [('action','name','android.intent.action.SEND'),('category','name','android.intent.category.DEFAULT'),('data','mimeType','text/plain')]:
        ET.SubElement(filt,tag,{key(attr):val})
tree.write(path,encoding='utf-8',xml_declaration=True)
activityPath=next((root/'android/app/src/main/kotlin').rglob('MainActivity.kt'))
shutil.copy(root/'platform/MainActivity.kt',activityPath)
def dump(path,data):
    with path.open('wb') as f: plistlib.dump(data,f)
runner=root/'ios/Runner';ext=root/'ios/AZShare';ext.mkdir(exist_ok=True)
shutil.copy(root/'platform/IncomingPlugin.swift',runner)
shutil.copy(root/'platform/ShareViewController.swift',ext)
info=plistlib.loads((runner/'Info.plist').read_bytes()); info.update(AZGroup=args.group,CFBundleDisplayName='AZ Downloader PRO')
dump(runner/'Info.plist',info)
for p in [runner/'AZ.entitlements',ext/'AZ.entitlements']:
    dump(p,{'com.apple.security.application-groups':[args.group]})
dump(ext/'Info.plist',dict(AZGroup=args.group,CFBundleDisplayName='AZ Downloader PRO',CFBundleIdentifier='$(PRODUCT_BUNDLE_IDENTIFIER)',CFBundleExecutable='$(EXECUTABLE_NAME)',CFBundleName='$(PRODUCT_NAME)',CFBundlePackageType='XPC!',CFBundleShortVersionString='$(MARKETING_VERSION)',CFBundleVersion='$(CURRENT_PROJECT_VERSION)',NSExtension=dict(NSExtensionPointIdentifier='com.apple.share-services',NSExtensionPrincipalClass='$(PRODUCT_MODULE_NAME).ShareViewController',NSExtensionAttributes=dict(NSExtensionActivationRule=dict(NSExtensionActivationSupportsWebURLWithMaxCount=1,NSExtensionActivationSupportsText=True)))))
delegate=runner/'AppDelegate.swift';s=delegate.read_text()
if 'IncomingPlugin.register' not in s:
    newer='GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)'
    older='GeneratedPluginRegistrant.register(with: self)'
    if newer in s:s=s.replace(newer,newer+'\n    if let r = engineBridge.pluginRegistry.registrar(forPlugin: "AZIncoming") { IncomingPlugin.register(with: r) }')
    elif older in s:s=s.replace(older,older+'\n    if let r = self.registrar(forPlugin: "AZIncoming") { IncomingPlugin.register(with: r) }')
    else:raise SystemExit('Unknown Flutter iOS runner template. Register IncomingPlugin in AppDelegate.')
    delegate.write_text(s)
if shutil.which('ruby') and subprocess.run(['ruby','-e',"require 'xcodeproj'"],capture_output=True).returncode==0:
    run('ruby','tool/ios_project.rb')
else: print('iOS requires Ruby gem xcodeproj. On macOS run ruby tool/ios_project.rb before building.')
from fonts import prepare
prepare()
run('flutter','pub','get')
