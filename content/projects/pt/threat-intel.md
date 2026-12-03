---
title: 'Threat Intel'
description: 'Honeypot SSH/HTTP numa VPS própria e o feed público que produz.'
tags: ['python', 'terraform', 'oracle-cloud']
order: 2
---

Um sensor de verdade, exposto à Internet sem proxy à frente, numa máquina
que não tem nada a ver com este site. O que apanha é tratado, enriquecido e
publicado em [intel.danielmala.co](https://intel.danielmala.co/): relatório,
dossiês, uma página por endereço e por artefacto, e um feed legível por
máquinas.

## O que corre no sensor

Quatro coletores lado a lado, cada um com o nome que tem no feed:

- **`access` — acesso SSH emulado**: uma shell emulada por completo, nunca
  uma shell real, que regista o que o atacante escreve. As credenciais-isco
  do sistema de ficheiros falso são geradas em cada instalação e nunca ficam
  guardadas no repositório.
- **`web` — um labirinto HTTP**: texto gerado sem fim, com ligações que só
  levam a mais texto, para prender crawlers e scanners. Tem tetos de
  ligações, bytes e tempo, para não ser o próprio sensor a esgotar-se
  primeiro.
- **`ports` — as portas de serviços cloud** que os scanners mais procuram
  (Redis, Docker, Elasticsearch…): regista o primeiro pedido e segura a
  ligação em silêncio, como um serviço real que espera que o cliente fale.
  Sem emular o protocolo, compara tudo o que o cliente envia com uma lista
  fechada de tentativas de exploração conhecidas (um `CONFIG SET` no
  Redis, um contentor criado na API do Docker…).
- **`tarpit` — um tarpit SSH**: nunca chega ao banner do protocolo. Vai
  enviando linhas de lixo, uma de cada vez, e é sempre o cliente que desiste
  primeiro.

## Do registo ao feed

Os eventos dos serviços entram numa base de estado e saem, a cada
15 minutos, como `feed.json`/`feed.txt`, uma exportação MISP, um bundle
STIX 2.1 e o relatório em HTML. Pelo caminho:

- **ATT&CK por comando, não por palavra-chave solta**: o acesso SSH capta
  o que o atacante escreve, por isso cada padrão (`curl … | sh`, `chmod +x`,
  `crontab`, mineradores, leitura de `.ssh/id_rsa`…) mapeia para a técnica
  que lhe corresponde. Sem padrão claro, não há técnica: nunca um palpite.
- **Enriquecimento com regras explícitas**: listas locais (Spamhaus DROP,
  saídas Tor) e mais de uma dúzia de serviços (RDAP, AbuseIPDB, GreyNoise,
  ThreatFox, OTX, Shodan, ANY.RUN…), cada um com o que pode e
  não pode concluir. O Shodan, por exemplo, nunca decide se um IP é
  malicioso. Um desacordo resolve-se pela fiabilidade de cada fonte, e o
  que falta diz que falta.
- **Malware**: os ficheiros que os atacantes tentam descarregar ficam
  presos com limites de tamanho e de ritmo, e o hash é consultado em
  serviços de análise (MalwareBazaar, VirusTotal…). Submeter a própria
  amostra é opcional e tem regras apertadas. A página do artefacto mostra
  o hash e o veredicto, nunca a amostra.
- **Dossiês que agrupam comportamento, não pessoas**: endereços ligados
  pelos mesmos hashes (uma chave SSH reutilizada, os mesmos artefactos)
  ficam juntos, publicados como inferência que o leitor pode rejeitar,
  sem nomes de campanha nem de atores. Só se nomeia uma campanha quando
  o que se viu corresponde ao que investigação já publicada descreve, e
  essa campanha tem página própria, com as fontes.

## Privacidade e retenção

Um IP é um dado pessoal, mesmo quando é quase sempre infraestrutura de
botnet. A base legal é interesse legítimo (RGPD, art. 6.º, n.º 1, al. f)),
com salvaguardas: um endereço sai da publicação ao fim de 75 dias sem nova
deteção e da base de dados ao fim de 365; endereços privados e reservados
nunca entram; um IP visto uma única vez de forma passiva não é publicado.
Pares utilizador/password do SSH só são publicados quando vêm de pelo
menos 5 ASN **e** 5 redes /24 diferentes, ao longo de pelo menos 3 dias.
Sem dados de ASN, falha fechado e não publica nada. Os logins escritos nos
formulários falsos do labirinto web são poucos demais para esse teste e
publicam-se sem ele, mas uma password que pareça real (8 ou mais
caracteres, 3 tipos de carácter, fora da lista de passwords comuns) é
retida.

## Operação

O sensor é descartável: tudo o que é preciso para o reconstruir do zero está
no repositório de infraestrutura, e a base de estado é cifrada e copiada para
fora da máquina em cada execução. O CI corre os testes, a análise das
dependências, a análise estática e verificações de que a documentação bate
certo com o código. As páginas publicadas não têm JavaScript nenhum, com uma
CSP que não permite scripts.
