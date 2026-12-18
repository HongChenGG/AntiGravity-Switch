"""Build an offline, allowlisted read-only VSIX from compiled display-only JS."""
from pathlib import Path
from xml.etree import ElementTree as E
import json, zipfile, sys
base = Path(__file__).resolve().parent
repo = base.parent
pkg=json.loads((base/'package.json').read_text('utf-8')); ver=pkg['version']
target = Path(sys.argv[1]) if len(sys.argv)>1 else base / (pkg['name']+'-'+ver+'.vsix')
xml="""<?xml version="1.0" encoding="utf-8"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="antigravity-membership-lens" Version="%s" Publisher="local-dev"/><DisplayName>Antigravity 会员来源（只读）</DisplayName><Description xml:space="preserve">本地订阅来源，只读</Description><Tags>visualization</Tags><Categories>Visualization</Categories><GalleryFlags>Public</GalleryFlags><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.80.0"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>""" % ver
ct="""<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="cjs" ContentType="application/javascript"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="md" ContentType="text/markdown"/><Default Extension="txt" ContentType="text/plain"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>"""
files={'extension.vsixmanifest':xml.encode(),'[Content_Types].xml':ct.encode(),
'extension/package.json':(base/'package.json').read_bytes(),'extension/README.md':(base/'README.md').read_bytes(),
'extension/extension.cjs':(base/'extension.cjs').read_bytes(),'extension/membershipDisplay.js':(repo/'out/membershipDisplay.js').read_text('utf-8').split('//# sourceMappingURL=')[0].encode(),'extension/LICENSE.txt':(repo/'LICENSE').read_bytes()}
with zipfile.ZipFile(target,'w') as z:
 for n, data in files.items():
  info=zipfile.ZipInfo(n,(2026,1,1,0,0,0));z.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(target) as z: assert set(z.namelist())==set(files) and z.testzip() is None
print(target)
