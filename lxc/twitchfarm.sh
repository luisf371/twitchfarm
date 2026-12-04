#!/usr/bin/env bash
# Creates a TwitchFarm LXC container on a Proxmox VE node (run as root on the PVE host):
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/luisf371/twitchfarm/main/lxc/twitchfarm.sh)"
# Set mode=default or mode=advanced (plus var_* overrides, see lxc/README.md) to skip the menus.
set -Eeuo pipefail

if (( BASH_VERSINFO[0] < 4 )); then
    printf "twitchfarm.sh needs bash 4 or newer.\n" >&2
    exit 1
fi

REPO_URL=${TWITCHFARM_REPO:-https://github.com/luisf371/twitchfarm}
BRANCH=${TWITCHFARM_BRANCH:-main}
APP=/opt/twitchfarm
TITLE="TwitchFarm LXC"
SWAP=256
FALLBACK_TZ="America/New_York"

MODE=${mode:-}
CTID=""
CREATED=0
declare -A S

msg() { printf "%s\n" "$*" >&2; }
die() { msg "ERROR: $*"; exit 1; }
wt() { whiptail --title "$TITLE" "$@" 3>&1 1>&2 2>&3; }

trap 'msg "error on line $LINENO"' ERR
trap 'exit 130' INT TERM
trap cleanup EXIT

# Only a container created by this run is ever destroyed, and only when the user agrees
cleanup() {
    local rc=$?
    trap - EXIT
    if [ "$rc" -ne 0 ] && [ "$CREATED" = 1 ]; then
        msg "Install failed after creating container $CTID."
        if [ -t 0 ] && wt --defaultno --yesno "Install failed. Destroy container $CTID?" 9 60; then
            pct stop "$CTID" >/dev/null 2>&1 || true
            pct destroy "$CTID" --purge >/dev/null 2>&1 || true
            msg "Container $CTID destroyed."
        else
            msg "Kept container $CTID. Inspect with: pct config $CTID"
        fi
    fi
    exit "$rc"
}

# ---- validators (value in $1) ----------------------------------------------

valid_int() { [[ $1 =~ ^[0-9]+$ ]] && (( 10#$1 >= $2 && 10#$1 <= $3 )); }

valid_ip() {
    [[ $1 =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
    local o
    for o in "${BASH_REMATCH[@]:1}"; do
        (( 10#$o <= 255 )) || return 1
    done
}

valid_net() { [ "$1" = dhcp ] || { [[ $1 == */* ]] && valid_ip "${1%/*}" && valid_int "${1#*/}" 1 32; }; }
valid_vlan() { [ -z "$1" ] || valid_int "$1" 1 4094; }
valid_hostname() { [[ $1 =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; }
valid_bridge() { [[ $1 =~ ^[A-Za-z0-9._-]+$ ]] && [ -e "/sys/class/net/$1" ]; }
valid_tz() { [[ $1 =~ ^[A-Za-z0-9_+/-]+$ && $1 != *..* ]] && [ -f "/usr/share/zoneinfo/$1" ]; }
valid_os() { [ "$1" = debian ] || [ "$1" = ubuntu ]; }
valid_version() { [[ $1 =~ ^[0-9]+(\.[0-9]+)?$ ]]; }
valid_pw() { [ -z "$1" ] || (( ${#1} >= 5 )); }

valid_ctid() {
    valid_int "$1" 100 999999999 || return 1
    local ids
    ids=$({ pct list; qm list; } 2>/dev/null | awk '{print $1}') || true
    ! grep -qx "$1" <<<"$ids" && ! grep -q "\"$1\":" /etc/pve/.vmlist 2>/dev/null
}

# ---- prompts ----------------------------------------------------------------

# field NAME LABEL DEFAULT CHECK [CHECK-ARGS...]: value from var_NAME, else DEFAULT, stored in S[NAME].
# Advanced mode asks (re-asking until valid); every other mode refuses an invalid value.
field() {
    local name=$1 label=$2 default=$3 check=$4 envname="var_$1" val
    shift 4
    val=${!envname:-$default}
    if [ "$MODE" = advanced ]; then
        while :; do
            val=$(wt --inputbox "$label" 10 64 "$val") || exit 0
            "$check" "$val" "$@" && break
            wt --msgbox "Invalid value: $val" 8 50
        done
    else
        "$check" "$val" "$@" || die "invalid $envname: '$val'"
    fi
    S[$name]=$val
}

# choose_storage CONTENT NAME: pick a storage with the given content type
choose_storage() {
    local content=$1 name=$2 envname="var_$2" list pick items=() s
    list=$(pvesm status -content "$content" 2>/dev/null | awk 'NR>1 && $3=="active" {print $1}') || true
    [ -n "$list" ] || die "no active storage with content type '$content' (enable it under Datacenter > Storage)"
    pick=${!envname:-}
    if [ -n "$pick" ]; then
        grep -qx -- "$pick" <<<"$list" || die "invalid $envname: '$pick' (usable: $(tr '\n' ' ' <<<"$list"))"
    elif [ "$MODE" = advanced ] && [ "$(wc -l <<<"$list")" -gt 1 ]; then
        for s in $list; do items+=("$s" ""); done
        pick=$(wt --menu "Storage for $content" 15 60 6 "${items[@]}") || exit 0
    else
        pick=$(head -n1 <<<"$list")
    fi
    S[$name]=$pick
}

host_tz() {
    local tz
    tz=$(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null) || true
    if [ -n "$tz" ] && valid_tz "$tz"; then printf "%s" "$tz"; else printf "%s" "$FALLBACK_TZ"; fi
}

collect_settings() {
    field ctid "Container ID" "$(pvesh get /cluster/nextid)" valid_ctid
    field hostname "Hostname" twitchfarm valid_hostname
    field cpu "CPU cores" 1 valid_int 1 64
    field ram "Memory (MiB)" 512 valid_int 256 65536
    field disk "Disk size (GiB)" 4 valid_int 2 4096
    field bridge "Network bridge" vmbr0 valid_bridge
    field net "IPv4: dhcp or address/prefix (e.g. 192.168.1.50/24)" dhcp valid_net
    S[gateway]=""
    if [ "${S[net]}" != dhcp ]; then
        field gateway "IPv4 gateway" "" valid_ip
    fi
    field vlan "VLAN tag (empty for none)" "" valid_vlan
    field tz "Timezone for the miner" "$(host_tz)" valid_tz
    field os "Template OS (debian or ubuntu)" debian valid_os
    local ver_default=13 package_version min_package=""
    if [ "${S[os]}" = ubuntu ]; then
        ver_default=24.04
    elif [ -z "${var_version:-}" ] && package_version=$(dpkg-query -W -f='${Version}' pve-container 2>/dev/null); then
        case "${package_version#*:}" in
            5.*) min_package=5.3.1 ;;
            6.*) min_package=6.0.10 ;;
        esac
        if [ -n "$min_package" ] && dpkg --compare-versions "$package_version" lt "$min_package"; then
            ver_default=12
            msg "Defaulting to Debian 12 because pve-container $package_version can reject Debian 13 point releases."
        fi
    fi
    field version "Template version (debian 13/12, ubuntu 24.04)" "$ver_default" valid_version
    field unprivileged "Unprivileged container (1 or 0)" 1 valid_int 0 1
    choose_storage rootdir storage
    choose_storage vztmpl template_storage
    S[pw]=${var_pw:-}
    if [ "$MODE" = advanced ]; then
        while :; do
            S[pw]=$(wt --passwordbox "Root password (empty: no password, use 'pct enter')" 10 64) || exit 0
            valid_pw "${S[pw]}" && break
            wt --msgbox "The password needs at least 5 characters." 8 50
        done
    fi
    valid_pw "${S[pw]}" || die "var_pw needs at least 5 characters"
}

# ---- steps ------------------------------------------------------------------

preflight() {
    [ "$(id -u)" = 0 ] || die "run this as root on the Proxmox VE host"
    local c ver
    for c in pct pvesm pveam pvesh pveversion whiptail; do
        command -v "$c" >/dev/null 2>&1 || die "'$c' not found: this must run on a Proxmox VE host"
    done
    if systemd-detect-virt -cq 2>/dev/null; then
        die "this is a container; run the script on the Proxmox VE host, not inside a CT"
    fi
    ver=$(pveversion | sed -n 's|^pve-manager/\([0-9]*\).*|\1|p')
    if [ "$ver" != 8 ] && [ "$ver" != 9 ]; then
        msg "WARNING: tested on Proxmox VE 8 and 9, found '$(pveversion)'."
        if [ -z "$MODE" ]; then wt --yesno "Untested Proxmox VE version. Continue?" 8 60 || exit 0; fi
    fi
}

choose_mode() {
    if [ -z "$MODE" ]; then
        [ -t 0 ] || die "no terminal: set mode=default or mode=advanced"
        MODE=$(wt --menu "Create a TwitchFarm container on this node?" 14 66 3 \
            default "Default install (1 vCPU, 512 MiB, 4 GiB, DHCP)" \
            advanced "Advanced install (choose every setting)" \
            cancel "Cancel") || exit 0
        [ "$MODE" != cancel ] || exit 0
        ASK_SUMMARY=1
    fi
    case "$MODE" in default|advanced) ;; *) die "mode must be 'default' or 'advanced', got '$MODE'" ;; esac
}

confirm_summary() {
    [ "${ASK_SUMMARY:-0}" = 1 ] || return 0
    local text
    text="ID ${S[ctid]}, hostname ${S[hostname]}
${S[os]} ${S[version]}, unprivileged=${S[unprivileged]}
${S[cpu]} vCPU, ${S[ram]} MiB RAM, ${S[disk]} GiB on ${S[storage]}
bridge ${S[bridge]}, ip ${S[net]}${S[gateway]:+ gw ${S[gateway]}}${S[vlan]:+, VLAN ${S[vlan]}}
timezone ${S[tz]}
source $REPO_URL ($BRANCH)

Create it?"
    wt --yesno "$text" 18 66 || exit 0
}

find_template() {
    local versions=("${S[version]}") v list arch
    arch=$(dpkg --print-architecture) || die "could not determine the Proxmox host architecture"
    if [ -z "${var_version:-}" ] && [ "${S[os]}" = debian ] && [ "${S[version]}" != 12 ]; then versions+=(12); fi
    pveam update >/dev/null 2>&1 || msg "pveam update failed; using the cached template list"
    list=$( { pveam available --section system | awk '{print $2}'; pveam list "${S[template_storage]}" | awk '{print $1}' | sed 's|.*/||'; } 2>/dev/null) || true
    for v in "${versions[@]}"; do
        TEMPLATE=$(awk -v prefix="${S[os]}-${v}-standard_" -v arch="$arch" '
            index($0, prefix) == 1 && $0 ~ "_" arch "[.]tar[.](zst|xz|gz)$"
        ' <<<"$list" | sort -V | tail -n1)
        [ -z "$TEMPLATE" ] || break
    done
    [ -n "$TEMPLATE" ] || die "no ${S[os]}-${S[version]}-standard template found for $arch (check: pveam available --section system)"
    msg "Using template $TEMPLATE"
    local have
    have=$(pveam list "${S[template_storage]}" || true)
    grep -qF "$TEMPLATE" <<<"$have" || pveam download "${S[template_storage]}" "$TEMPLATE"
}

create_ct() {
    local net="name=eth0,bridge=${S[bridge]},ip=${S[net]}"
    if [ "${S[net]}" != dhcp ]; then net+=",gw=${S[gateway]}"; fi
    if [ -n "${S[vlan]}" ]; then net+=",tag=${S[vlan]}"; fi
    local args=("$CTID" "${S[template_storage]}:vztmpl/$TEMPLATE"
        --hostname "${S[hostname]}" --cores "${S[cpu]}" --memory "${S[ram]}" --swap "$SWAP"
        --rootfs "${S[storage]}:${S[disk]}" --unprivileged "${S[unprivileged]}" --onboot 1
        --tags twitchfarm --ostype "${S[os]}" --net0 "$net")
    # Debian 13's systemd needs nesting in an unprivileged CT (journald/getty fail without it); the PVE GUI enables it too
    if [ "${S[unprivileged]}" = 1 ]; then args+=(--features nesting=1); fi
    if [ -n "${S[pw]}" ]; then args+=(--password "${S[pw]}"); fi
    msg "Creating container $CTID ..."
    pct create "${args[@]}" || {
        if [[ $TEMPLATE == debian-13-standard_* ]]; then
            msg "If Proxmox rejected the Debian version, update pve-container or retry with mode=default var_version=12."
        fi
        die "Proxmox could not create container $CTID using $TEMPLATE."
    }
    CREATED=1
    pct start "$CTID" --debug || die "Proxmox could not start container $CTID. Keep it to inspect the startup failure."
}

wait_for_network() {
    local i
    msg "Waiting for the container network ..."
    for i in $(seq 1 60); do
        if pct exec "$CTID" -- getent hosts github.com >/dev/null 2>&1; then return 0; fi
        sleep 1
    done
    die "container has no network or DNS after 60s (check bridge ${S[bridge]}, VLAN, DHCP, gateway, firewall)"
}

inct() { pct exec "$CTID" -- env DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 "$@"; }

provision() {
    msg "Installing TwitchFarm in the container (source $REPO_URL, branch $BRANCH) ..."
    inct apt-get update -qq
    inct apt-get install -y -qq git ca-certificates
    inct git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP"
    inct "TZ=${S[tz]}" "$APP/lxc/install.sh"
}

finish() {
    local ip unit
    ip=$(pct exec "$CTID" -- hostname -I | awk '{print $1}') || true
    : "${ip:=<container-ip>}"
    sleep 3
    for unit in twitch-miner twitch-web; do
        pct exec "$CTID" -- systemctl is-active --quiet "$unit" ||
            msg "WARNING: $unit is not active yet: pct exec $CTID -- journalctl -u $unit -n 50"
    done
    printf "\nTwitchFarm is installed.\n"
    printf "  Container : %s (%s)\n" "$CTID" "${S[hostname]}"
    printf "  WebGUI    : http://%s:8080\n" "$ip"
    printf "\nNext: open the WebGUI, log in through the Dashboard link and paste the twitch.tv/#access_token=... address back into the form.\n"
    printf "  Shell     : pct enter %s\n" "$CTID"
    printf "  Logs      : pct exec %s -- journalctl -u twitch-miner -f\n" "$CTID"
    printf "  Update    : pct exec %s -- update\n" "$CTID"
    printf "The WebGUI has no login of its own: keep port 8080 on a trusted network.\n"
}

main() {
    preflight
    choose_mode
    collect_settings
    confirm_summary
    CTID=${S[ctid]}
    find_template
    create_ct
    wait_for_network
    provision
    finish
}

main
