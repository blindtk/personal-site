---
title: 'Homelab'
description: 'A zero-trust home network: Raspberry Pi, firewall and GitOps.'
tags: ['docker', 'k3s', 'tailscale']
order: 4
---

My homelab is a small home network made of three Raspberry Pi, a firewall, a
switch, access points and laptops. It is where I practise, in miniature, what
I do at work: network segmentation, controlled remote access, automation and
verification. The design and the decisions are documented in a repository of
their own.

<div class="diagram-scroll" role="region" aria-label="Homelab diagram" tabindex="0">
<svg class="diagram-homelab" viewBox="0 0 640 214" role="img" aria-label="Simplified homelab diagram: a firewall connecting four segments (vault, archive, workshop and bench) and blocking everything by default">
  <rect class="diagram-node" x="40" y="20" width="560" height="44" rx="6"></rect>
  <text class="diagram-node-title" x="320" y="47" text-anchor="middle">firewall · deny all by default</text>
  <path class="diagram-edge" d="M80,64 L80,110"></path>
  <rect class="diagram-node" x="12" y="110" width="136" height="84" rx="6"></rect>
  <text class="diagram-node-title" x="80" y="146" text-anchor="middle">vault</text>
  <text class="diagram-node-sub" x="80" y="164" text-anchor="middle">what must not be lost</text>
  <path class="diagram-edge" d="M240,64 L240,110"></path>
  <rect class="diagram-node" x="172" y="110" width="136" height="84" rx="6"></rect>
  <text class="diagram-node-title" x="240" y="146" text-anchor="middle">archive</text>
  <text class="diagram-node-sub" x="240" y="164" text-anchor="middle">a copy of what matters</text>
  <path class="diagram-edge" d="M400,64 L400,110"></path>
  <rect class="diagram-node" x="332" y="110" width="136" height="84" rx="6"></rect>
  <text class="diagram-node-title" x="400" y="146" text-anchor="middle">workshop</text>
  <text class="diagram-node-sub" x="400" y="164" text-anchor="middle">where I test and break</text>
  <path class="diagram-edge" d="M560,64 L560,110"></path>
  <rect class="diagram-node diagram-node--prod" x="492" y="110" width="136" height="84" rx="6"></rect>
  <text class="diagram-node-title" x="560" y="146" text-anchor="middle">bench</text>
  <text class="diagram-node-sub" x="560" y="164" text-anchor="middle">where I manage everything</text>
</svg>
</div>
<p class="diagram-hint" aria-hidden="true">swipe to see all four segments →</p>

*The segments only talk through the firewall, which blocks anything without an explicit rule.*

## Zero trust by default

No machine trusts another just because it is on the same network. The
firewall denies all traffic between segments by default (deny all) and only
opens what each role needs, with an explicit rule. Each Raspberry Pi has one
role (vault, archive or workshop) and lives in its own segment, and the
laptops form the bench, from which I administer the rest.

## What it uses

- **Firewall, switch and access points.** The firewall enforces the
  boundaries between segments, and the switch and access points carry the
  VLANs to the machines.
- **Tailscale.** The mesh VPN for remote access.
- **Docker.** Services run in containers, managed with Compose, each with its
  own user.
- **Password manager.** Self-hosted.
- **GitHub Actions runners.** My own CI.
- **k3s.** A lightweight Kubernetes, for learning and testing.

## How I keep it

- **Verify, don't assume.** Every network rule has a mechanism that enforces
  it and a test that confirms it, and that test runs automatically.
- **Configuration as code.** The machines are configured with versioned
  scripts, applied by CI.
- **Secrets out of the repository.** No secret goes into git, and a scanner
  makes sure of it.
- **Decisions on record.** Every choice has its own record, with the context
  and the reason, so that a year from now I can tell what I decided.
