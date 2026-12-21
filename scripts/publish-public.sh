#!/usr/bin/env bash
# Publish the tracked files of a commit in the private microGRASP-dev to the public
# microGRASP as a pull request: one commit with the files only, no history or branches.
# Merging that pull request deploys the site from the public repository.
#
# Usage, from anywhere in the private clone:  scripts/publish-public.sh [ref]   (default: origin/main)
set -euo pipefail

public=nhgowtham/microGRASP
ref=${1:-origin/main}
root=$(git rev-parse --show-toplevel)

git -C "$root" fetch -q origin
sha=$(git -C "$root" rev-parse --verify "$ref^{commit}")
short=$(git -C "$root" rev-parse --short "$sha")

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Over HTTPS with gh's login, so it works whatever protocol gh is set to use.
git -c credential.helper='!gh auth git-credential' clone -q --depth 1 "https://github.com/$public.git" "$work/public"
cd "$work/public"
git config credential.helper '!gh auth git-credential'

branch="release/$short"
git switch -q -c "$branch"
git rm -rq --ignore-unmatch .
git -C "$root" archive "$sha" | tar -x -C .
git add -A

# The public tree must be exactly the private commit's tree.
if [ "$(git write-tree)" != "$(git -C "$root" rev-parse "$sha^{tree}")" ]; then
  echo "Public tree differs from $short; nothing pushed." >&2
  exit 1
fi
if git diff --cached --quiet; then
  echo "Public microGRASP already matches $short; nothing to publish."
  exit 0
fi

git commit -q -m "Release $short"
git push -q -u origin "$branch"
gh pr create -R "$public" --base main --head "$branch" \
  --title "Release $short" --body "Files of microGRASP-dev at $short. Merging deploys the site."
