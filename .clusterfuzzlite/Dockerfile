# Pinned by digest (it used to be a floating :latest — that fails the
# OpenSSF Scorecard's Pinned-Dependencies, and without a pin an upstream
# rebuild could change the fuzzer's behaviour with no change in this repo).
# Renovate tracks the digest from here (dockerfile manager, included in
# config:recommended).
FROM gcr.io/oss-fuzz-base/base-builder-javascript@sha256:cdf6ee33dd590903eb6e223c8541b509a8ad38725cbf874e14d99ae8500e64b7

# Only copy what the harnesses need (lib/ with the pure functions to fuzz,
# and the harnesses themselves) — not the whole monorepo. The relative
# layout mirrors the real repo (dynamic/worker/... and .clusterfuzzlite/fuzz/
# sit at the same paths relative to each other), so the imports in
# fuzz/*.js work unchanged between a local run (node --test / jazzer
# straight in the repo) and the build inside this container.
COPY dynamic/worker/package.json $SRC/repo/dynamic/worker/package.json
COPY dynamic/worker/src/lib $SRC/repo/dynamic/worker/src/lib
COPY .clusterfuzzlite/fuzz $SRC/repo/.clusterfuzzlite/fuzz

# package.json/package-lock.json at the root of the synthetic "repo" (not
# inside .clusterfuzzlite/): that is where compile_javascript_fuzzer
# expects node_modules/@jazzer.js/core after build.sh's `npm ci`. The
# "type": "module" here already covers .clusterfuzzlite/fuzz/*.js through
# the nearest ancestor package.json, just as dynamic/worker/package.json
# covers dynamic/worker/src/lib/*.js.
COPY .clusterfuzzlite/package.json $SRC/repo/package.json
COPY .clusterfuzzlite/package-lock.json $SRC/repo/package-lock.json
COPY .clusterfuzzlite/build.sh $SRC/

# With sanitizer: coverage (the only one accepted for JS, see
# ci-fuzzing.yml), OSS-Fuzz's compile step copies all of $SRC to $OUT/src
# after build.sh, for the coverage reports. The base image's $SRC ships
# honggfuzz, whose compiler wrappers (hfuzz_cc/hfuzz-clang, …) contain the
# string LLVMFuzzerTestOneInput — run_fuzzers picked them up as targets and
# they always "crashed" (execvp('clang'): No such file or directory). With
# libFuzzer (the only engine for JS) honggfuzz is not used.
RUN rm -rf $SRC/honggfuzz

WORKDIR $SRC/repo
