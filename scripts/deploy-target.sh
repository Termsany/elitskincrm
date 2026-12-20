#!/usr/bin/env bash
# Which commit auto-deploy.sh deploys (sourced, not run). Kept apart from the docker steps so it can be tested
# (tests/deploy-target.test.ts) in a throwaway repository.
#
# The GitHub deploy job runs only after the checks passed for ONE commit, and passes that commit's SHA. main can move
# while the job waits in the queue; without the SHA the server would deploy whatever origin/main is by then — a commit
# whose own checks may still be running, or failed. So: deploy exactly the SHA that was checked.

# requested_sha [arg] — the SHA asked for: the first argument, or (when the SSH key is pinned to this script by a forced
# command, which drops the arguments) the last word of SSH_ORIGINAL_COMMAND. Prints nothing when none was given.
# Returns 2 for anything that is not a full 40-character lowercase hex SHA.
requested_sha() {
  local asked="${1:-}"
  if [ -z "$asked" ] && [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
    local last="${SSH_ORIGINAL_COMMAND##* }"
    # the script path alone means "no SHA"; any other trailing word is taken as one and validated below
    case "$last" in */auto-deploy.sh|auto-deploy.sh|"") asked="" ;; *) asked="$last" ;; esac
  fi
  [ -n "$asked" ] || return 0
  case "$asked" in *[!0-9a-f]*) return 2 ;; esac
  [ "${#asked}" = 40 ] || return 2
  printf '%s\n' "$asked"
}

# deploy_target <requested-or-empty> — run after `git fetch origin main`. Prints the commit to deploy:
# the requested SHA when it is a commit on origin/main, or origin/main's head when none was requested (a manual run).
# Returns 3 when the requested SHA is unknown here or is not part of origin/main (e.g. a branch commit).
deploy_target() {
  local asked="${1:-}"
  if [ -z "$asked" ]; then git rev-parse origin/main; return 0; fi
  git cat-file -e "${asked}^{commit}" 2>/dev/null || return 3
  git merge-base --is-ancestor "$asked" origin/main || return 3
  printf '%s\n' "$asked"
}

# already_deployed <target> <deployed-sha-or-none> — true when the running version is the target or a later commit
# that contains it (a newer checked commit was deployed first; an older job arriving late must not roll the site back).
already_deployed() {
  local target="$1" deployed="${2:-none}"
  [ "$deployed" != none ] || return 1
  [ "$deployed" = "$target" ] && return 0
  git cat-file -e "${deployed}^{commit}" 2>/dev/null || return 1
  git merge-base --is-ancestor "$target" "$deployed"
}
