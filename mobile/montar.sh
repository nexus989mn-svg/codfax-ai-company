#!/bin/bash
# uso: mobile/montar.sh <chave.jks> <senha> <saida.apk>
set -euo pipefail; unset JAVA_TOOL_OPTIONS; K=$1; S=$2; OUT=$3; cd "$(dirname "$0")"; J=/usr/lib/android-sdk/platforms/android-23/android.jar; B=$(mktemp -d)
python3 -c "
from PIL import Image
for d,n in (('xxhdpi',144),('xxxhdpi',192)): Image.open('../public/app-512.png').resize((n,n),Image.LANCZOS).save(f'res/mipmap-{d}/ic.png')"
aapt package -f -m -J "$B" -M AndroidManifest.xml -S res -I $J -F "$B/a.apk" -0 arsc
mkdir "$B/c"; javac --release 8 -Xlint:-options -encoding UTF-8 -cp $J -d "$B/c" $(find src "$B" -name '*.java'); (cd "$B" && dalvik-exchange --dex --min-sdk-version=24 --output=classes.dex c && zip -q a.apk classes.dex)
zipalign -f -p 4 "$B/a.apk" "$B/b.apk"; [ -f "$K" ] || keytool -genkeypair -keystore "$K" -storepass "$S" -keypass "$S" -alias codfax -keyalg RSA -keysize 3072 -validity 12000 -dname CN=CODFAX 2>/dev/null
apksigner sign --ks "$K" --ks-pass "pass:$S" --out "$OUT" "$B/b.apk"; apksigner verify --print-certs -v "$OUT" | head -6; zipalign -c -p 4 "$OUT" && echo alinhado; aapt dump badging "$OUT" | grep -E "package|sdk|target|launchable|permission"; aapt list -v "$OUT" | grep -E "arsc|dex"
