#!/usr/bin/env bash

set -euo pipefail

script_dir="${BASH_SOURCE[0]%/*}"
export ACCQUI_PLATFORM_ENVIRONMENT=production
exec "${script_dir}/bootstrap-platform-staging.sh" "$@"
