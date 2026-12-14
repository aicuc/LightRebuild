#!/usr/bin/env python3
from pathlib import Path
import subprocess, plistlib, shutil, sys
root=Path(__file__).resolve().parents[1]
project=sys.argv[1]
assert project in ('ClipHarbor','ServerKeeper')
name='拾贴' if project=='ClipHarbor' else '望台'
version='1.0.1' if project=='ServerKeeper' else '1.0.0'
folder=root/project
build=folder/'.build'; build.mkdir(exist_ok=True)
app=folder/'dist'/(name+'.app')
(app/'Contents/MacOS').mkdir(parents=True,exist_ok=True)
(app/'Contents/Resources').mkdir(parents=True,exist_ok=True)
sources=[root/'MacToolShared/ProcessRunner.swift',root/'MacToolShared/Snapshot.swift',*sorted((folder/'Sources'/project).glob('*.swift'))]
subprocess.run(['swiftc','-swift-version','6','-O','-target','arm64-apple-macos14.0',*map(str,sources),'-o',str(build/project)],check=True)
shutil.copy2(build/project,app/'Contents/MacOS'/project)
info=dict(CFBundleExecutable=project,CFBundleIdentifier='cn.aihhhh.'+project.lower(),CFBundleName=name,CFBundleDisplayName=name,CFBundlePackageType='APPL',CFBundleShortVersionString=version,CFBundleVersion='2' if project=='ServerKeeper' else '1',LSMinimumSystemVersion='14.0',NSHighResolutionCapable=True,NSPrincipalClass='NSApplication',CFBundleIconFile='AppIcon')
with (app/'Contents/Info.plist').open('wb') as f: plistlib.dump(info,f)
subprocess.run(['swift',str(root/'MacToolShared/icon.swift'),str(build/'AppIcon.iconset'),project],check=True)
subprocess.run(['iconutil','-c','icns',str(build/'AppIcon.iconset'),'-o',str(app/'Contents/Resources/AppIcon.icns')],check=True)
shutil.copy2(folder/'README.md',app/'Contents/Resources/使用说明.md')
subprocess.run(['codesign','--force','--sign','-',str(app)],check=True)
subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
zipfile=folder/'dist'/(project+'-'+version+'-arm64.zip')
subprocess.run(['ditto','-c','-k','--sequesterRsrc','--keepParent',str(app),str(zipfile)],check=True)
print(app)
print(zipfile)
