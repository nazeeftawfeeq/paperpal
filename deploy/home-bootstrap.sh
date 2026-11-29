#!/usr/bin/env bash
# Base setup for a home server that runs PaperPal's compose stack behind Cloudflare Tunnel
# (deploy/README.md "Home server"). Safe to run again: every step checks before it changes things.
#
# What it does, in order:
#   1. updates the system and installs a few tools (htop, iw, curl, git, unattended-upgrades)
#   2. SSH: keys only, no root login (refuses if the admin user has no authorized key yet)
#   3. firewall (ufw): deny incoming; allow SSH from the LAN and over Tailscale only
#   4. never sleep or suspend
#   5. optional: Wi-Fi power saving off at every boot (--wifi)
#   6. security updates may reboot the machine at night when they need to (--reboot-time, UTC)
#   7. Docker Engine + Compose plugin, started at boot; the admin user joins the docker group
#   8. a `deploy` user (docker group, no sudo, no password) for GitHub Actions deploys
#   9. Tailscale installed (you run `sudo tailscale up` afterwards to log it in)
#  10. optional: an NVIDIA driver with persistence mode so the GPU idles at its lowest power (--nvidia)
#
# It holds no secrets. The app itself (clone, deploy/.env.prod, `docker compose up`) is a separate
# step: see deploy/README.md.
#
# Usage (on the server, Ubuntu Server 24.04):
#   sudo ./deploy/home-bootstrap.sh --lan 192.168.1.0/24 [--wifi wlan0] [--nvidia 580-server]
#                                   [--admin-user alice] [--reboot-time 21:30] [--skip-upgrade]
#
#   --lan CIDR          your home network, allowed to SSH in (required), e.g. 192.168.1.0/24
#   --wifi IFACE        Wi-Fi interface to keep out of power saving (`ip -br link`, starts with wl)
#   --nvidia BRANCH     NVIDIA driver branch from `ubuntu-drivers list --gpgpu`, e.g. 580-server
#   --admin-user USER   your own login (default: the user who ran sudo)
#   --reboot-time HH:MM when unattended upgrades may reboot, in the server's time zone (UTC)
#   --skip-upgrade      don't run apt full-upgrade (tools are still installed)

set -euo pipefail

LAN_CIDR=""
WIFI_IFACE=""
NVIDIA_BRANCH=""
ADMIN_USER="${SUDO_USER:-}"
REBOOT_TIME="21:30"
SKIP_UPGRADE=0
DEPLOY_USER="deploy"

log() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --lan) LAN_CIDR="${2:-}"; shift 2 ;;
    --wifi) WIFI_IFACE="${2:-}"; shift 2 ;;
    --nvidia) NVIDIA_BRANCH="${2:-}"; shift 2 ;;
    --admin-user) ADMIN_USER="${2:-}"; shift 2 ;;
    --reboot-time) REBOOT_TIME="${2:-}"; shift 2 ;;
    --skip-upgrade) SKIP_UPGRADE=1; shift ;;
    -h|--help) usage 0 ;;
    *) printf 'Unknown option: %s\n\n' "$1" >&2; usage 1 ;;
  esac
done

# --- checks before touching anything ------------------------------------------------------------
[[ $EUID -eq 0 ]] || die "Run it with sudo: sudo $0 --lan <cidr> ..."
[[ -n "$LAN_CIDR" ]] || die "--lan is required (e.g. --lan 192.168.1.0/24), so SSH from home keeps working."
[[ "$LAN_CIDR" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]] || die "--lan must look like 192.168.1.0/24, got '$LAN_CIDR'."
[[ "$REBOOT_TIME" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || die "--reboot-time must be HH:MM (24-hour), got '$REBOOT_TIME'."
[[ -n "$ADMIN_USER" && "$ADMIN_USER" != "root" ]] || die "Couldn't tell who you are; pass --admin-user <your login>."
id "$ADMIN_USER" >/dev/null 2>&1 || die "User '$ADMIN_USER' doesn't exist."
if [[ -n "$WIFI_IFACE" && ! -e "/sys/class/net/$WIFI_IFACE" ]]; then
  die "No network interface '$WIFI_IFACE' (see: ip -br link)."
fi
if [[ -n "$NVIDIA_BRANCH" && ! "$NVIDIA_BRANCH" =~ ^[0-9]+(-server|-open|-server-open)?$ ]]; then
  die "--nvidia must look like 580-server, got '$NVIDIA_BRANCH'."
fi
# shellcheck source=/dev/null
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || die "This script is for Ubuntu (found '${ID:-unknown}')."

ADMIN_HOME="$(getent passwd "$ADMIN_USER" | cut -d: -f6)"
export DEBIAN_FRONTEND=noninteractive
APT_OPTS=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
NEEDS_REBOOT=0

# --- 1. updates and tools -----------------------------------------------------------------------
log "1/10 Updates and tools"
apt-get update -q
if [[ $SKIP_UPGRADE -eq 0 ]]; then
  apt-get full-upgrade "${APT_OPTS[@]}"
else
  note "Skipping full-upgrade (--skip-upgrade)."
fi
apt-get install "${APT_OPTS[@]}" htop iw curl git ca-certificates unattended-upgrades ufw

# --- 2. SSH hardening ---------------------------------------------------------------------------
log "2/10 SSH: keys only, no root login"
HARDENING=/etc/ssh/sshd_config.d/01-hardening.conf
if ! grep -qsE '^(ssh-|ecdsa-|sk-)' "$ADMIN_HOME/.ssh/authorized_keys"; then
  die "$ADMIN_USER has no key in $ADMIN_HOME/.ssh/authorized_keys. Add your public key first, or turning passwords off would lock you out."
fi
# "01-" sorts before the installer's 50-cloud-init.conf, and sshd keeps the first value it reads.
cat > "$HARDENING.new" <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
if ! cmp -s "$HARDENING.new" "$HARDENING"; then
  mv "$HARDENING.new" "$HARDENING"
  chmod 644 "$HARDENING"
  sshd -t || die "sshd rejected the config; check $HARDENING."
  systemctl reload ssh
  note "Wrote $HARDENING and reloaded ssh."
else
  rm -f "$HARDENING.new"
  note "Already in place."
fi
sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin) ' | sed 's/^/    /'

# --- 3. firewall --------------------------------------------------------------------------------
log "3/10 Firewall (ufw)"
# The SSH rules go in before `ufw enable`, so this session isn't cut off.
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow from "$LAN_CIDR" to any port 22 proto tcp comment 'SSH from the LAN' >/dev/null
ufw allow in on tailscale0 to any port 22 proto tcp comment 'SSH over Tailscale' >/dev/null
ufw --force enable >/dev/null
ufw status verbose | sed 's/^/    /'
note "Reminder: ports Docker publishes (compose 'ports:') skip these rules. The home stack publishes none."

# --- 4. never sleep -----------------------------------------------------------------------------
log "4/10 Never sleep"
systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target >/dev/null 2>&1
note "Sleep, suspend and hibernate are masked."

# --- 5. Wi-Fi power saving ----------------------------------------------------------------------
log "5/10 Wi-Fi power saving"
if [[ -n "$WIFI_IFACE" ]]; then
  UNIT=/etc/systemd/system/wifi-powersave-off.service
  cat > "$UNIT.new" <<EOF
[Unit]
Description=Turn off Wi-Fi power saving
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=$(command -v iw) dev $WIFI_IFACE set power_save off

[Install]
WantedBy=multi-user.target
EOF
  if ! cmp -s "$UNIT.new" "$UNIT"; then
    mv "$UNIT.new" "$UNIT"
    systemctl daemon-reload
  else
    rm -f "$UNIT.new"
  fi
  systemctl enable wifi-powersave-off.service >/dev/null 2>&1
  systemctl restart wifi-powersave-off.service
  iw dev "$WIFI_IFACE" get power_save | sed 's/^/    /'
else
  note "Skipped (no --wifi)."
fi

# --- 6. nightly reboots for updates -------------------------------------------------------------
log "6/10 Security updates may reboot at $REBOOT_TIME"
cat > /etc/apt/apt.conf.d/52-auto-reboot <<EOF
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "$REBOOT_TIME";
EOF
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
note "Server time zone: $(timedatectl show -p Timezone --value 2>/dev/null || echo unknown) (keep it on UTC)."

# --- 7. Docker ----------------------------------------------------------------------------------
log "7/10 Docker"
if ! command -v docker >/dev/null 2>&1; then
  tmp="$(mktemp)"
  curl -fsSL https://get.docker.com -o "$tmp"
  sh "$tmp"
  rm -f "$tmp"
else
  note "Already installed: $(docker --version)"
fi
systemctl enable --now docker >/dev/null 2>&1
if ! id -nG "$ADMIN_USER" | tr ' ' '\n' | grep -qx docker; then
  usermod -aG docker "$ADMIN_USER"
  note "$ADMIN_USER joined the docker group (log out and back in for it to apply)."
fi
docker compose version | sed 's/^/    /'

# --- 8. deploy user -----------------------------------------------------------------------------
log "8/10 The '$DEPLOY_USER' user"
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$DEPLOY_USER" >/dev/null
  note "Created $DEPLOY_USER (no password, no sudo)."
fi
usermod -aG docker "$DEPLOY_USER"
note "$DEPLOY_USER: $(id "$DEPLOY_USER")"

# --- 9. Tailscale -------------------------------------------------------------------------------
log "9/10 Tailscale"
if ! command -v tailscale >/dev/null 2>&1; then
  tmp="$(mktemp)"
  curl -fsSL https://tailscale.com/install.sh -o "$tmp"
  sh "$tmp"
  rm -f "$tmp"
else
  note "Already installed: $(tailscale version | head -n1)"
fi
systemctl enable --now tailscaled >/dev/null 2>&1

# --- 10. NVIDIA ---------------------------------------------------------------------------------
log "10/10 NVIDIA driver"
if [[ -n "$NVIDIA_BRANCH" ]]; then
  apt-get install "${APT_OPTS[@]}" ubuntu-drivers-common
  if ! dpkg -s "nvidia-utils-$NVIDIA_BRANCH" >/dev/null 2>&1; then
    ubuntu-drivers install --gpgpu "nvidia:$NVIDIA_BRANCH"
    apt-get install "${APT_OPTS[@]}" "nvidia-utils-$NVIDIA_BRANCH"
    NEEDS_REBOOT=1
  else
    note "nvidia-utils-$NVIDIA_BRANCH is already installed."
  fi
  # Ubuntu's nvidia-persistenced starts with --no-persistence-mode, which leaves the card at P0.
  UNIT=/etc/systemd/system/nvidia-pm-on.service
  cat > "$UNIT.new" <<'EOF'
[Unit]
Description=Turn on NVIDIA persistence mode (lets the GPU idle at P8)
After=nvidia-persistenced.service
Wants=nvidia-persistenced.service

[Service]
Type=oneshot
ExecStart=/usr/bin/nvidia-smi -pm 1

[Install]
WantedBy=multi-user.target
EOF
  if ! cmp -s "$UNIT.new" "$UNIT"; then
    mv "$UNIT.new" "$UNIT"
    systemctl daemon-reload
  else
    rm -f "$UNIT.new"
  fi
  systemctl enable nvidia-persistenced >/dev/null 2>&1 || true
  systemctl enable nvidia-pm-on.service >/dev/null 2>&1
  note "After the reboot: nvidia-smi --query-gpu=persistence_mode,pstate --format=csv  ->  Enabled, P8"
  note "If a blue 'Perform MOK management' screen appears: Enroll MOK -> Continue -> Yes, then the password."
else
  note "Skipped (no --nvidia)."
fi

# --- done ---------------------------------------------------------------------------------------
[[ -f /var/run/reboot-required ]] && NEEDS_REBOOT=1
log "Done"
note "Next:"
note "  1. sudo tailscale up        (once; then disable key expiry for this machine in the admin console)"
[[ $NEEDS_REBOOT -eq 1 ]] && note "  2. sudo reboot              (updates or the driver need it)"
note "  Then the app: deploy/README.md, 'Home server' (clone as $DEPLOY_USER, deploy/.env.prod, docker compose up)."
