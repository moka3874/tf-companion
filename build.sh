#!/bin/sh
set -e
cd "$(dirname "$0")"

VER=$(sed -n 's/^version=//p' module.prop)
OUT="../TF-Companion-${VER}.zip"

rm -f "$OUT"
python3 - "$OUT" <<'EOF'
import os, sys, zipfile
out = sys.argv[1]
files = ['module.prop', 'customize.sh', 'service.sh', 'uninstall.sh', 'labeldex.jar']
roots = ['META-INF', 'webui']
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    z.write(files[0], files[0])
    for f in files[1:]:
        z.write(f, f)
    for r in roots:
        for base, dirs, names in os.walk(r):
            dirs.sort()
            for n in sorted(names):
                p = os.path.join(base, n)
                z.write(p, p)
print('Built', out)
EOF
