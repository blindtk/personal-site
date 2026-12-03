#!/bin/bash -eu
# SPDX-FileCopyrightText: Copyright the personal-site contributors
# SPDX-License-Identifier: MIT

# package.json + package-lock.json (copied from .clusterfuzzlite/ by the
# Dockerfile) pin @jazzer.js/core and its whole transitive dependency tree —
# `npm ci` resolves nothing new on each build, unlike `npm install`. Without
# this, a Jazzer.js release (or one of any transitive dependency) could
# break the weekly build with no change in this repo.
npm ci --ignore-scripts

# Jazzer.js native addon: since 4.0.0 the prebuilds ship inside the npm
# package itself (@jazzer.js/fuzzer/prebuilds/), so their integrity is
# covered by package-lock.json and there is no separate download. The
# linux-x64 one needs glibc >= 2.38 — the OSS-Fuzz/ClusterFuzzLite images
# moved to Ubuntu 24.04 (glibc 2.39) in 2026-12; until then the project
# stayed on 2.1.0, with the prebuild downloaded and checked by SHA-256
# (#211).
#
# cmake-js (a dependency of @jazzer.js/fuzzer) would only be used by the
# install script, to build the addon from source, and that never runs here
# (--ignore-scripts). package.json forces a tar version with no known
# vulnerabilities through overrides; tar's new API doesn't matter. tar 8
# declares node >= 22 and the image ships 20: `npm ci` warns (EBADENGINE)
# but installs, and tar is never loaded.
#
# 4.x instruments ESM (2.1.0 only hooked CommonJS require), so libFuzzer now
# gets coverage feedback from sanitize.js.

compile_javascript_fuzzer repo .clusterfuzzlite/fuzz/sanitize_fuzz.js --sync

# Dictionary (markup tokens, C0/C1 controls, bidi, surrogates, ASN
# formats): ClusterFuzz's libFuzzer engine picks up $OUT/<target>.dict on
# its own.
cp .clusterfuzzlite/fuzz/sanitize_fuzz.dict "$OUT/"
