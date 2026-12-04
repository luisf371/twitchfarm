#!/usr/bin/env bash

if (( BASH_VERSINFO[0] < 4 )); then
    printf "management.sh needs bash 4 or newer (macOS ships 3.2: brew install bash).\n" >&2
    exit 1
fi

# 8048 is the single-instance docker-compose.yml port, so the range starts after it
PORT_RANGE_START=8049
PORT_RANGE_SIZE=10
DEFAULT_TZ="America/New_York"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

STATE_ROOT="./state"
COMPOSE_FILE="./docker-compose-multi.yml"
# Docker Compose project names must be lowercase and start with a letter or digit
INSTANCE_RE='^[a-z0-9][a-z0-9_-]*$'

mkdir -p "$STATE_ROOT"

pause() {
    printf "\nPress Enter to continue..."
    read -r _ || exit 0
}

print_command() {
    local arg
    printf "Running:" >&2
    for arg in "$@"; do
        printf " %q" "$arg" >&2
    done
    printf "\n" >&2
}

run_command() {
    print_command "$@"
    "$@"
}

env_file_for() {
    printf "%s/%s/instance.env" "$STATE_ROOT" "$1"
}

project_name_for() {
    printf "twitch_miner_cli_%s" "$1"
}

valid_instance_name() {
    [[ "$1" =~ $INSTANCE_RE ]]
}

read_env_value() {
    local key="$1"
    local env_file="$2"
    grep -E "^${key}=" "$env_file" | tail -n 1 | cut -d= -f2- | tr -d '\r'
}

load_instance_env() {
    local instance="$1"
    local env_file
    env_file="$(env_file_for "$instance")"
    if [[ ! -f "$env_file" ]]; then
        printf "Missing %s\n" "$env_file"
        return 1
    fi
    INSTANCE="$(read_env_value INSTANCE "$env_file")"
    WEB_PORT="$(read_env_value WEB_PORT "$env_file")"
    TZ="$(read_env_value TZ "$env_file")"
    TZ="${TZ:-$DEFAULT_TZ}"
    if [[ -z "${INSTANCE:-}" || -z "${WEB_PORT:-}" ]]; then
        printf "%s must define INSTANCE and WEB_PORT\n" "$env_file"
        return 1
    fi
    if ! valid_instance_name "$INSTANCE"; then
        printf "%s has invalid INSTANCE=%s\n" "$env_file" "$INSTANCE"
        return 1
    fi
    if [[ ! "$WEB_PORT" =~ ^[0-9]+$ ]]; then
        printf "%s has invalid WEB_PORT=%s\n" "$env_file" "$WEB_PORT"
        return 1
    fi
    if [[ "$INSTANCE" != "$instance" ]]; then
        printf "%s INSTANCE=%s does not match folder name %s\n" "$env_file" "$INSTANCE" "$instance"
        return 1
    fi
    export INSTANCE WEB_PORT TZ
}

compose_for() {
    local instance="$1"
    shift
    load_instance_env "$instance" || return 1
    run_command docker compose -p "$(project_name_for "$INSTANCE")" -f "$COMPOSE_FILE" "$@"
}

instance_dirs() {
    local dir
    for dir in "$STATE_ROOT"/*; do
        [[ -d "$dir" ]] || continue
        basename "$dir"
    done
}

container_can_write() {
    # Linux bind mounts keep host ownership and the container runs as uid 1000.
    # Docker Desktop (macOS/Windows) maps ownership, so only Linux is checked.
    [[ "$(uname -s)" == "Linux" ]] || return 0
    local dir="$1" owner mode
    owner="$(stat -c %u "$dir" 2>/dev/null)" || return 0
    mode="$(stat -c %a "$dir")"
    [[ "$owner" == "1000" ]] || (( 8#$mode & 2 ))
}

port_bound() {
    local port="$1"
    if command -v ss >/dev/null 2>&1; then
        ss -ltn "( sport = :$port )" 2>/dev/null | grep -q ":$port"
        return
    fi
    if command -v lsof >/dev/null 2>&1; then
        lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
        return
    fi
    if command -v netstat >/dev/null 2>&1; then
        netstat -an 2>/dev/null | grep -E "[.:]$port[[:space:]].*LISTEN" >/dev/null
        return
    fi
    return 1
}

configured_ports() {
    local env_file value
    for env_file in "$STATE_ROOT"/*/instance.env; do
        [[ -f "$env_file" ]] || continue
        value="$(read_env_value WEB_PORT "$env_file")"
        [[ -n "$value" ]] && printf "%s\n" "$value"
    done
}

port_is_configured() {
    local port="$1"
    configured_ports | grep -qx "$port"
}

pick_web_port() {
    local start="$PORT_RANGE_START"
    local end=$((PORT_RANGE_START + PORT_RANGE_SIZE - 1))
    local candidates=()
    local port index chosen

    for ((port = start; port <= end; port++)); do
        if ! port_is_configured "$port" && ! port_bound "$port"; then
            candidates+=("$port")
        fi
    done
    if (( ${#candidates[@]} == 0 )); then
        return 1
    fi
    index=$((RANDOM % ${#candidates[@]}))
    chosen="${candidates[$index]}"
    printf "%s" "$chosen"
}

select_instance() {
    local allow_all="${1:-0}"
    local instances=()
    local instance index choice
    SELECTED_INSTANCE=""
    SELECTED_ALL=0
    while IFS= read -r instance; do
        [[ -n "$instance" ]] && instances+=("$instance")
    done < <(instance_dirs | sort)

    if (( ${#instances[@]} == 0 )); then
        printf "No instances found. Create one first.\n"
        return 1
    fi

    printf "\nInstances:\n"
    if [[ "$allow_all" == "1" ]]; then
        printf "  0) All\n"
    fi
    for index in "${!instances[@]}"; do
        printf "  %d) %s\n" "$((index + 1))" "${instances[$index]}"
    done
    printf "Select instance: "
    read -r choice
    if [[ "$allow_all" == "1" && ( "$choice" == "0" || "${choice,,}" == "all" ) ]]; then
        SELECTED_ALL=1
        return 0
    fi
    if [[ "$choice" =~ ^[0-9]+$ ]] && (( choice >= 1 && choice <= ${#instances[@]} )); then
        SELECTED_INSTANCE="${instances[$((choice - 1))]}"
        return 0
    fi
    if valid_instance_name "$choice" && [[ -d "$STATE_ROOT/$choice" ]]; then
        SELECTED_INSTANCE="$choice"
        return 0
    fi
    printf "Invalid selection.\n"
    return 1
}

run_for_selected_instances() {
    local action_label="$1"
    shift
    local instance failed=0

    if [[ "${SELECTED_ALL:-0}" == "1" ]]; then
        while IFS= read -r instance; do
            [[ -n "$instance" ]] || continue
            printf "\n%s %s...\n" "$action_label" "$instance"
            # compose must not read the instance list this loop is reading
            compose_for "$instance" "$@" </dev/null || failed=1
        done < <(instance_dirs | sort)
        return "$failed"
    fi

    compose_for "$SELECTED_INSTANCE" "$@"
}

list_instances() {
    local instance env_file web_port cookies status
    printf "\nInstances:\n"
    while IFS= read -r instance; do
        env_file="$(env_file_for "$instance")"
        web_port="missing"
        [[ -f "$env_file" ]] && web_port="$(read_env_value WEB_PORT "$env_file")"
        [[ -f "$STATE_ROOT/$instance/cookies.jar" ]] && cookies="cookies: yes" || cookies="cookies: no"
        status="$(docker ps --filter "name=^/twitch-drops-web_${instance}$" --format "{{.Status}}" 2>/dev/null)"
        [[ -n "$status" ]] || status="stopped"
        printf "  %-24s port: %-6s %-12s web: %s\n" "$instance" "$web_port" "$cookies" "$status"
    done < <(instance_dirs | sort)
}

create_instance() {
    local instance port env_file
    printf "Instance name: "
    read -r instance
    if ! valid_instance_name "$instance"; then
        printf "Use only lowercase letters, numbers, underscores, and hyphens, starting with a letter or number.\n"
        return 1
    fi
    if [[ -e "$STATE_ROOT/$instance" ]]; then
        printf "%s already exists.\n" "$STATE_ROOT/$instance"
        return 1
    fi
    port="$(pick_web_port)" || {
        printf "No free WEB_PORT found in %s-%s. Increase PORT_RANGE_SIZE or free a port.\n" \
            "$PORT_RANGE_START" "$((PORT_RANGE_START + PORT_RANGE_SIZE - 1))"
        return 1
    }
    mkdir -p "$STATE_ROOT/$instance"
    env_file="$(env_file_for "$instance")"
    {
        printf "INSTANCE=%s\n" "$instance"
        printf "WEB_PORT=%s\n" "$port"
        printf "TZ=%s\n" "$DEFAULT_TZ"
    } > "$env_file"
    printf "Created %s on http://localhost:%s\n" "$instance" "$port"
    container_can_write "$STATE_ROOT/$instance" || printf \
        "Warning: the container user (uid 1000) cannot write %s. Fix: sudo chown -R 1000:1000 %s\n" \
        "$STATE_ROOT/$instance" "$STATE_ROOT/$instance"
    printf "No settings.json or cookies.jar were copied; first login will create account state for this instance.\n"
}

start_instance() {
    select_instance 1 || return 1
    run_for_selected_instances "Starting" up -d --build
}

stop_instance() {
    select_instance 1 || return 1
    run_for_selected_instances "Stopping" down
}

restart_instance() {
    select_instance 1 || return 1
    run_for_selected_instances "Restarting" restart
}

update_sources() {
    # A rebuild only packages what is on disk, so an update has to pull first.
    local before after
    if ! command -v git >/dev/null 2>&1; then
        printf "git is not installed; rebuilding the files on disk without pulling.\n" >&2
        return 0
    fi
    if ! git -C "$SCRIPT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
        printf "%s is not a git checkout; rebuilding the files on disk without pulling.\n" "$SCRIPT_DIR" >&2
        return 0
    fi
    before="$(git -C "$SCRIPT_DIR" rev-parse --short HEAD 2>/dev/null)"
    if ! run_command git -C "$SCRIPT_DIR" pull --ff-only; then
        printf "Nothing was rebuilt. Fix the problem above (usually local changes or no network) and retry.\n" >&2
        return 1
    fi
    after="$(git -C "$SCRIPT_DIR" rev-parse --short HEAD 2>/dev/null)"
    if [[ "$before" == "$after" ]]; then
        printf "Already at %s.\n" "$after"
    else
        printf "Updated %s -> %s.\n" "$before" "$after"
    fi
}

force_recreate_instance() {
    select_instance 1 || return 1
    update_sources || return 1
    run_for_selected_instances "Rebuilding and force recreating" up -d --build --force-recreate
}

view_logs() {
    local instance
    select_instance || return 1
    instance="$SELECTED_INSTANCE"
    printf "Press Ctrl+C to return to the menu.\n"
    # Ctrl+C stops compose (children get the default handler) but not this script
    trap ':' INT
    compose_for "$instance" logs -f
    trap - INT
}

container_status() {
    local name="$1"
    local status
    status="$(docker ps -a --filter "name=^/${name}$" --format "{{.Status}}" 2>/dev/null)"
    [[ -n "$status" ]] && printf "%s" "$status" || printf "missing"
}

show_status() {
    local instance env_file file
    select_instance || return 1
    instance="$SELECTED_INSTANCE"
    load_instance_env "$instance" || return 1
    env_file="$(env_file_for "$instance")"

    printf "\nInstance: %s\n" "$INSTANCE"
    printf "Env file: %s\n" "$env_file"
    printf "Web URL: http://localhost:%s\n" "$WEB_PORT"
    printf "Miner container: %s\n" "$(container_status "twitch-drops-miner_${INSTANCE}")"
    printf "Web container: %s\n" "$(container_status "twitch-drops-web_${INSTANCE}")"
    [[ -f "$STATE_ROOT/$INSTANCE/cookies.jar" ]] && printf "cookies.jar: present\n" || printf "cookies.jar: missing (expected before first login)\n"
    for file in settings.json miner_overrides.json web_cache.json drop_tracker.json log.txt; do
        if [[ -e "$STATE_ROOT/$INSTANCE/$file" ]]; then
            printf "%s: %s\n" "$file" "$(date -r "$STATE_ROOT/$INSTANCE/$file" "+%Y-%m-%d %H:%M:%S" 2>/dev/null || printf "present")"
        fi
    done
}

remove_instance() {
    local instance answer
    select_instance || return 1
    instance="$SELECTED_INSTANCE"
    printf "Delete %s/%s? Type DELETE to confirm: " "$STATE_ROOT" "$instance"
    read -r answer
    if [[ "$answer" == "DELETE" ]]; then
        if ! compose_for "$instance" down; then
            printf "Could not stop %s. Instance files were kept.\n" "$instance" >&2
            return 1
        fi
        if ! rm -rf -- "$STATE_ROOT/$instance"; then
            printf "Could not delete %s/%s.\n" "$STATE_ROOT" "$instance" >&2
            return 1
        fi
        printf "Removed %s.\n" "$instance"
    else
        printf "Removal cancelled.\n"
    fi
}

doctor() {
    local instance env_file web_port root_file container base
    local failed=0
    declare -A seen_ports=()

    [[ -f "$COMPOSE_FILE" ]] || { printf "Missing %s\n" "$COMPOSE_FILE"; failed=1; }

    while IFS= read -r instance; do
        valid_instance_name "$instance" || { printf "Invalid instance folder: %s\n" "$instance"; failed=1; }
        container_can_write "$STATE_ROOT/$instance" || {
            printf "%s is not writable by the container user (uid 1000). Fix: sudo chown -R 1000:1000 %s\n" \
                "$STATE_ROOT/$instance" "$STATE_ROOT/$instance"
            failed=1
        }
        env_file="$(env_file_for "$instance")"
        if [[ ! -f "$env_file" ]]; then
            printf "Missing %s\n" "$env_file"
            failed=1
            continue
        fi
        web_port="$(read_env_value WEB_PORT "$env_file")"
        if [[ -z "$web_port" ]]; then
            printf "%s missing WEB_PORT\n" "$env_file"
            failed=1
        elif [[ -n "${seen_ports[$web_port]:-}" ]]; then
            printf "Duplicate WEB_PORT %s used by %s and %s\n" "$web_port" "$instance" "${seen_ports[$web_port]}"
            failed=1
        else
            seen_ports[$web_port]="$instance"
            port_bound "$web_port" && printf "Port %s is currently bound on host.\n" "$web_port"
        fi
        [[ -f "$STATE_ROOT/$instance/cookies.jar" ]] || printf "%s missing cookies.jar (normal before first login).\n" "$instance"
    done < <(instance_dirs | sort)

    for container in $(docker ps -a --format "{{.Names}}" 2>/dev/null | grep -E '^twitch-drops-(miner|web)_' || true); do
        base="${container#twitch-drops-miner_}"
        base="${base#twitch-drops-web_}"
        [[ -d "$STATE_ROOT/$base" ]] || { printf "Container without state folder: %s\n" "$container"; failed=1; }
    done

    for root_file in miner_overrides.json web_cache.json drop_tracker.json miner_control.json miner_apply_required.json; do
        [[ -e "$root_file" ]] && printf "Root mutable file exists: %s\n" "$root_file"
    done

    (( failed == 0 )) && printf "Doctor finished with no blocking issues.\n" || printf "Doctor found issues.\n"
}

menu() {
    while true; do
        cat <<'MENU'

Multi-instance manager
1) List instances
2) Create instance
3) Start instance
4) Stop instance
5) Restart instance
6) Update (git pull), rebuild and force recreate instance
7) View logs
8) Show status
9) Remove instance
10) Doctor/check setup
0) Exit
MENU
        printf "Choice: "
        read -r choice || { printf "\n"; exit 0; }
        case "$choice" in
            1) list_instances; pause ;;
            2) create_instance; pause ;;
            3) start_instance; pause ;;
            4) stop_instance; pause ;;
            5) restart_instance; pause ;;
            6) force_recreate_instance; pause ;;
            7) view_logs ;;
            8) show_status; pause ;;
            9) remove_instance; pause ;;
            10) doctor; pause ;;
            0) exit 0 ;;
            *) printf "Unknown choice.\n"; pause ;;
        esac
    done
}

menu
