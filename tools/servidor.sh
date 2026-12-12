#!/bin/bash
# Pacote para servidor Linux (Ubuntu, ARM ou Intel). Rode depois de tools/pacote.sh. uso: tools/servidor.sh <pasta de trabalho> <saida.tar.gz> [x64|arm64]
set -euo pipefail
W=$1; OUT=$2; R=$(cd "$(dirname "$0")/.." && pwd); S="$W/codfax-servidor"; PGV=$(node -p "JSON.parse(require('fs').readFileSync('$R/node_modules/embedded-postgres/package.json')).version")
rm -rf "$S"; mkdir -p "$S" "$W/cache"; cp -r "$W/CODFAX/app" "$S/app"; rm -rf "$S/app/node_modules/@embedded-postgres"; cp "$R"/scripts/{local,env,nova-senha}.mjs "$S/app/scripts/"; cp "$R/tools/instalar-servidor.sh" "$S/instalar.sh"; chmod 755 "$S/instalar.sh"
for a in ${3:-arm64 x64}; do
  mkdir -p "$S/$a/pg"; cd "$W/cache"
  ls embedded-postgres-linux-$a-$PGV.tgz >/dev/null 2>&1 || npm pack "@embedded-postgres/linux-$a@$PGV" >/dev/null 2>&1; tar xzf "embedded-postgres-linux-$a-$PGV.tgz" -C "$S/$a/pg" --strip-components=1
  (cd "$S/$a/pg" && node -e 'const f=require("fs"),p=require("path");for(const l of JSON.parse(f.readFileSync("native/pg-symlinks.json")))if(!f.existsSync(l.target)){f.mkdirSync(p.dirname(l.target),{recursive:true});f.symlinkSync(p.relative(p.dirname(l.target),l.source),l.target)}')
  ls node-linux-$a-22*.tgz >/dev/null 2>&1 || npm pack "node-linux-$a@$(npm view node-linux-$a@22 version --json | node -p 'const v=JSON.parse(require("fs").readFileSync(0));Array.isArray(v)?v.filter(x=>!x.includes("-")).at(-1):v')" >/dev/null 2>&1
  rm -rf n; mkdir n; tar xzf "$(ls -v node-linux-$a-22*.tgz | tail -1)" -C n; cp "$(find n -path '*bin/node' -type f | head -1)" "$S/$a/node"; chmod 755 "$S/$a/node"
done
tar czf "$OUT" -C "$W" codfax-servidor; ls -la "$OUT"
