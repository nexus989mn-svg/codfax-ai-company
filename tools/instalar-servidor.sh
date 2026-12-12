#!/bin/bash
# Instala ou atualiza a CODFAX num servidor Ubuntu. uso: sudo bash instalar.sh
# Nada fica aberto na internet: o acesso é só pelo Tailscale. Os dados ficam em /opt/codfax/dados e nunca são apagados aqui.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Rode com sudo: sudo bash instalar.sh"; exit 1; }
cd "$(dirname "$0")"; D=/opt/codfax
case "$(uname -m)" in aarch64|arm64) A=arm64;; x86_64) A=x64;; *) echo "Processador não suportado: $(uname -m)"; exit 1;; esac
[ -d "$A" ] || { echo "Este pacote não serve para esta máquina ($A)."; exit 1; }
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 2000 ] && [ "$(wc -l < /proc/swaps)" -lt 2 ] && [ ! -e /swapfile ]; then
  echo "Máquina pequena: criando 2 GB de memória de reserva no disco…"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab || { rm -f /swapfile; echo "Não deu para criar. Continuando sem ela."; }
fi
if ! systemctl is-active -q codfax && (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null; then echo "Outro programa já usa a porta 3000 nesta máquina. Não mexi em nada."; exit 1; fi
echo "1/4 Copiando a CODFAX…"
id codfax >/dev/null 2>&1 || useradd --system --home-dir "$D" --shell /usr/sbin/nologin codfax
systemctl stop codfax 2>/dev/null || true
mkdir -p "$D/dados" "$D/runtime"; rm -rf "$D/app"; cp -r app "$D/app"; mkdir -p "$D/app/node_modules/@embedded-postgres"; cp -a "$A/pg" "$D/app/node_modules/@embedded-postgres/linux-$A"; install -m 755 "$A/node" "$D/runtime/node"
chown -R root:root "$D/app" "$D/runtime"; chmod -R a+rX "$D/app" "$D/runtime"; chmod a+x "$D/app/node_modules/@embedded-postgres/linux-$A/native/bin/"*
chown root:codfax "$D/app/inicial.env"; chmod 640 "$D/app/inicial.env"; chown -R codfax:codfax "$D/dados"; chmod 700 "$D/dados"
cat > /etc/systemd/system/codfax.service <<U
[Unit]
Description=CODFAX AI COMPANY
After=network-online.target
Wants=network-online.target
[Service]
User=codfax
WorkingDirectory=$D/app
ExecStart=$D/runtime/node $D/app/scripts/local.mjs
Restart=always
RestartSec=5
KillMode=mixed
TimeoutStopSec=40
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$D/dados
[Install]
WantedBy=multi-user.target
U
cat > /usr/local/bin/codfax-nova-senha <<U
#!/bin/bash
exec sudo -u codfax $D/runtime/node $D/app/scripts/nova-senha.mjs
U
chmod 755 /usr/local/bin/codfax-nova-senha
echo "2/4 Ligando a equipe… (em máquina pequena pode levar até 10 minutos)"
systemctl daemon-reload; systemctl enable -q codfax; systemctl start codfax
ok=; for _ in $(seq 300); do "$D/runtime/node" -e 'fetch("http://127.0.0.1:3000/api/health").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' && { ok=1; break; }; sleep 2; done
[ -n "$ok" ] || { echo "A CODFAX não ligou. Mande este texto para o Claude:"; journalctl -u codfax -n 30 --no-pager; exit 1; }
echo "    Site, banco e motor funcionando."
[ "${SEM_TAILSCALE:-}" = 1 ] && exit 0
echo "3/4 Tailscale…"
command -v tailscale >/dev/null || { curl -fsSL https://tailscale.com/install.sh -o /tmp/tailscale.sh; sh /tmp/tailscale.sh; }
echo "    Se aparecer um link, abra e entre com a mesma conta do celular."
tailscale up --hostname=codfax
echo "4/4 Endereço do celular…"
tailscale serve --bg 3000
echo; echo "Pronto. Abra o endereço https acima no celular e crie sua conta."
