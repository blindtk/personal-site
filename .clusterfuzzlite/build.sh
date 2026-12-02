#!/bin/bash -eu
# SPDX-FileCopyrightText: Copyright the personal-site contributors
# SPDX-License-Identifier: MIT

# package.json + package-lock.json (copiados de .clusterfuzzlite/ pelo
# Dockerfile) fixam @jazzer.js/core e toda a árvore de dependências
# transitivas — `npm ci` não resolve nada de novo a cada build, ao
# contrário de `npm install`. Sem isto, um release do Jazzer.js (ou de
# qualquer dependência transitiva) podia partir o build semanal sem
# nenhuma alteração deste repo.
npm ci --ignore-scripts

# Addon nativo do Jazzer.js: desde o 4.0.0 os prebuilds vêm dentro do
# próprio pacote npm (@jazzer.js/fuzzer/prebuilds/), por isso a integridade
# fica coberta pelo package-lock.json e não há download à parte. O de
# linux-x64 precisa de glibc >= 2.38 — as imagens do OSS-Fuzz/ClusterFuzzLite
# passaram a Ubuntu 24.04 (glibc 2.39) em 2026-12; até lá ficou-se pelo
# 2.1.0, com o prebuild descarregado e verificado por SHA-256 (#211).
#
# O cmake-js (dependência do @jazzer.js/fuzzer) só seria usado pelo install
# script, para compilar o addon de raiz, e esse nunca corre aqui
# (--ignore-scripts). O package.json força uma versão do tar sem
# vulnerabilidades conhecidas via overrides; a API nova do tar não importa.
# O tar 8 declara node >= 22 e a imagem traz o 20: o `npm ci` avisa
# (EBADENGINE) mas instala, e o tar nunca é carregado.
#
# O 4.x instrumenta ESM (o 2.1.0 só fazia hook no require do CommonJS),
# por isso o libFuzzer já tem feedback de cobertura do sanitize.js.

compile_javascript_fuzzer repo .clusterfuzzlite/fuzz/sanitize_fuzz.js --sync

# Dicionário (tokens de markup, controlo C0/C1, bidi, surrogates, formatos
# ASN): o motor libFuzzer do ClusterFuzz usa $OUT/<alvo>.dict sozinho.
cp .clusterfuzzlite/fuzz/sanitize_fuzz.dict "$OUT/"
