#!/bin/bash
# Monta o programa para Windows. uso: tools/pacote.sh <pasta de trabalho> <inicial.env> <saida.exe>
set -euo pipefail
W=$1; INI=$2; OUT=$3; R=$(cd "$(dirname "$0")/.." && pwd); cd "$R"; V=$(node -p "require('./package.json').version"); PGV=$(node -p "JSON.parse(require('fs').readFileSync('node_modules/embedded-postgres/package.json')).version")
rm -rf "$W/CODFAX" .next; mkdir -p "$W/CODFAX/runtime" "$W/CODFAX/app"; A="$W/CODFAX/app"
CODFAX_PACOTE=1 DATABASE_URL=postgres://x npx next build >/dev/null
cp -r .next/standalone/. "$A/"; rm -rf "$A"/{.env,.env.*,src,tests,tools,docs,scripts,tsconfig*,Dockerfile,docker-compose.yml,.data} "$A"/*.bat "$A"/*.sh "$A/node_modules/@img" "$A/node_modules/sharp" "$A/node_modules/typescript"
cp -r .next/static "$A/.next/static"; rm -rf "$A/public"; cp -r public "$A/public"; mkdir -p "$A/scripts" "$A/migrations"; cp scripts/local.mjs scripts/env.mjs scripts/nova-senha.mjs "$A/scripts/"; cp src/db/migrations/*.sql "$A/migrations/"; cp .env.example LEIA-ME.md "$A/"; cp "$INI" "$A/inicial.env"
npx esbuild src/worker/main.ts --bundle --platform=node --format=esm --target=node22 --external:pg --outfile="$A/motor.mjs" --log-level=error
npx esbuild src/db/migrate.ts --bundle --platform=node --format=esm --target=node22 --external:pg --outfile="$A/migrar.mjs" --log-level=error
# dependências do banco embutido, só a versão de Windows
for m in embedded-postgres async-exit-hook pg pg-types pg-pool pg-protocol pg-connection-string pgpass pg-int8 postgres-array postgres-bytea postgres-date postgres-interval split2 xtend; do [ -d "node_modules/$m" ] && { rm -rf "$A/node_modules/$m"; cp -r "node_modules/$m" "$A/node_modules/$m"; }; done
D="$A/node_modules/@embedded-postgres/windows-x64"; mkdir -p "$D" "$W/cache"; cd "$W/cache"; ls embedded-postgres-windows-x64-$PGV.tgz >/dev/null 2>&1 || npm pack "@embedded-postgres/windows-x64@$PGV" >/dev/null 2>&1; tar xzf "embedded-postgres-windows-x64-$PGV.tgz" -C "$D" --strip-components=1; rm -f "$D"/native/bin/wx*.dll "$D"/native/bin/testplug.dll
ls node-win-x64-22*.tgz >/dev/null 2>&1 || npm pack "node-win-x64@$(npm view node-win-x64@22 version --json | node -p 'const v=JSON.parse(require("fs").readFileSync(0));Array.isArray(v)?v.filter(x=>!x.includes("-")).at(-1):v')" >/dev/null 2>&1; T=$(ls -v node-win-x64-22*.tgz | tail -1); rm -rf n; mkdir -p n; tar xzf "$T" -C n; cp "$(find n -name node.exe | head -1)" "$W/CODFAX/runtime/node.exe"; cd "$R"
python3 -c "from PIL import Image; Image.open('public/app-512.png').save('$W/CODFAX/codfax.ico', sizes=[(n,n) for n in (16,24,32,48,64,128,256)])"
makensis -V2 -INPUTCHARSET UTF8 -DORIGEM="$W/CODFAX" -DSAIDA="$OUT" -DVERSAO="$V" tools/instalador.nsi; ls -la "$OUT"; du -sh "$W/CODFAX"
