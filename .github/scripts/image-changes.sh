#!/bin/sh
set -eu

if [ "$EVENT_NAME" = schedule ] || [ "$EVENT_NAME" = workflow_dispatch ]; then
    printf 'build=true\ntest=true\n' >> "$GITHUB_OUTPUT"
    exit
fi

if [ "$EVENT_NAME" != push ] && [ "$EVENT_NAME" != pull_request ] && [ "$EVENT_NAME" != merge_group ]; then
    echo >&2 "Unsupported event: $EVENT_NAME"
    exit 1
fi

# A newly created branch has no previous commit to compare.
if [ "$EVENT_NAME" = push ] && [ "$BASE_SHA" = 0000000000000000000000000000000000000000 ]; then
    printf 'build=true\ntest=true\n' >> "$GITHUB_OUTPUT"
    exit
fi

changed() {
    if git diff --quiet "$BASE_SHA" "$HEAD_SHA" -- "$@"; then
        return 1
    else
        status=$?
        if [ "$status" -ne 1 ]; then
            echo >&2 "Could not compare $BASE_SHA with $HEAD_SHA"
            exit "$status"
        fi
        return 0
    fi
}

if changed Dockerfile .dockerignore LICENSE image/ package.json package-lock.json .github/workflows/ .github/scripts/; then
    printf 'build=true\ntest=true\n' >> "$GITHUB_OUTPUT"
elif changed tests/ example/; then
    printf 'build=false\ntest=true\n' >> "$GITHUB_OUTPUT"
else
    printf 'build=false\ntest=false\n' >> "$GITHUB_OUTPUT"
fi
