<div align="center">

# Bancada

**Laboratório local de benchmarks para LLMs tiny e decision models, com a GPU no máximo.**

Você inicia pelo terminal e abre o app web. Escolhe modelos de 2026 com até 2B de parâmetros e recebe
notas com intervalo de confiança ao lado de tokens por segundo, latência, watts e joules, tudo medido na sua GPU.

[English](README.md) · [Modelos](docs/models.md) · [Adicionar modelos](docs/adding-models.pt-BR.md) · [Benchmarks](docs/benchmarks.md) · [Motores](docs/engines.md)

![Visão geral do Bancada: GPU, motores e telemetria ao vivo](docs/images/overview.png)

</div>

## Por quê

Os leaderboards medem modelos no hardware de outra pessoa, com as configurações dela. O Bancada responde a
pergunta que você tem de verdade: *qual modelo pequeno é o melhor **e** o mais rápido **nesta máquina**?*

- **Duas famílias lado a lado.** De um lado, LLMs tiny: modelos de chat, que geram texto. Do outro, decision
  models, também chamados System One models (SOM): encoders e decisores de passada única, que devolvem rótulos
  com probabilidades em vez de texto.
- **GPU no máximo.** Os modelos carregam com offload total na GPU, flash attention e cache KV na memória de vídeo.
  O GLiNER roda em bf16, no tamanho de lote que mediu mais rápido. O Bancada não traz um motor de inferência
  próprio. Ele comanda motores consolidados: o [LM Studio](https://lmstudio.ai) (llama.cpp com CUDA) e o
  [GLiNER2](https://github.com/fastino-ai/GLiNER2) sobre PyTorch com CUDA.
- **Números confiáveis.** Todos os modelos recebem os mesmos itens, sorteados com semente. Toda nota vem com
  intervalo de confiança de 95%. As notas publicadas pelos fabricantes aparecem ao lado das suas, cada uma com
  a fonte e o modo de medição.
- **Velocidade como resultado de primeira classe.** São medidos:
  - tokens/s de geração e de prompt;
  - tempo até o primeiro token e vazão concorrente;
  - itens/s por tamanho de lote e latência p50/p95;
  - potência média, energia por token ou item e pico de VRAM.
- **Tudo local.** O servidor escuta em `127.0.0.1`. Execuções, datasets e configurações ficam em `~/.bancada`,
  e nada é enviado para fora.

![Leaderboard com acurácia, velocidade e eficiência](docs/images/leaderboard.png)

## Começo rápido

Você precisa de:
- uma GPU NVIDIA com driver recente;
- o [LM Studio](https://lmstudio.ai) 0.4.30 ou mais novo (o Bancada liga o servidor dele para você);
- Python 3.12 com [uv](https://docs.astral.sh/uv/);
- Node.js 22 ou mais novo, para compilar o app web uma vez.

```bash
git clone https://github.com/frederico-kluser/bancada.git
cd bancada
uv sync                                    # dependências Python; PyTorch com CUDA no Windows e no Linux
cd web && npm ci && npm run build && cd ..   # compila o app web
uv run bancada                             # abre http://127.0.0.1:7531
```

No app:
- **Modelos** baixa os modelos;
- **Nova execução** escolhe modelos e benchmarks;
- **Resultados** mostra o leaderboard.

Toda execução pode ser exportada em JSON, CSV ou Markdown.

### Pelo terminal

```bash
uv run bancada doctor                      # GPU, driver, motores e disco: o que está pronto e o que falta
uv run bancada models                      # catálogo e o que já está baixado
uv run bancada add LiquidAI/LFM2.5-350M-GGUF   # adiciona um modelo por link do Hugging Face
uv run bancada add ~/Downloads/modelo.gguf     # …ou por um arquivo .gguf que você já tem
uv run bancada remove meu-modelo           # tira do catálogo (embutidos são ocultados, não apagados)
uv run bancada pull lfm3-1.7b              # baixa direto na pasta de modelos do LM Studio
uv run bancada pull gliner2.5-decide       # baixa um modelo GLiNER em ~/.bancada/models
uv run bancada run --models lfm3-1.7b,gliner2.5-decide --tasks fast-decisions,banking77,speed --samples 100
uv run bancada runs                        # execuções anteriores
```

[docs/adding-models.pt-BR.md](docs/adding-models.pt-BR.md) explica como adicionar, remover e restaurar
modelos, e como propor um modelo para o catálogo curado.

## O que vem incluído

**13 modelos**, todos lançados em 2026 e com até 2B de parâmetros:
- **8 LLMs:** LFM3 1.7B, LFM3-VL 2B, MiniCPM5 1B, MiniCPM-V 4.6, LFM2.5 1.2B Thinking, K2-Horizon 0.9B,
  LFM2.5 1.2B Instruct e Qwen3.5 0.8B.
- **5 decision models:** GLiNER2.5-Decide, GLiNER2.5-Decide 1B, d1 2B, GLiNER2.5-multi-Decide (multilíngue,
  inclusive português) e d1-omni 600M.

O motivo de cada escolha e a lista do que ficou de fora estão em [docs/models.md](docs/models.md).

**12 benchmarks:**
- **Conhecimento e raciocínio:** MMLU-Pro, MMLU e ARC-Challenge.
- **Matemática:** GSM8K.
- **Português:** ENEM, OAB e ASSIN2.
- **Decisões e classificação:** Fast Decisions, Banking77, AG News e SST-2.
- **Velocidade e eficiência**, medidas na sua GPU.

Os detalhes estão em [docs/benchmarks.md](docs/benchmarks.md).

## Medido aqui

Estes números são testes de fumaça, não benchmarks completos: provam que o pipeline inteiro roda na GPU.
Foram medidos numa RTX 4070 Laptop (8 GB) com Windows 11, LM Studio 0.4.30 (llama.cpp 2.86.0, CUDA 13)
e PyTorch 2.11 (CUDA 12.8).

| Modelo | Qualidade (amostras pequenas, IC 95%) | Velocidade |
|---|---|---|
| LFM3 1.7B · Q8_0 | ARC-Challenge 75,0% (53–89, n=20) · GSM8K 85,0% (64–95, n=20) · Banking77 75,0% (n=20) · Fast Decisions 55,0% (290 decisões) | 110–115 tok/s na geração · ~11 mil tok/s de prompt · 33 ms até o primeiro token · 316–333 tok/s com 8 fluxos · 50–82 W |
| GLiNER2.5-Decide · BF16 | Fast Decisions 68,1% (63–73, 290 decisões, split de desenvolvimento) · Banking77 85,0% (n=20) | 87 itens/s com lote 4 · p50 28,8 ms · ~1 GB de pesos em bf16 |

## Motores: LM Studio e a observação sobre o Ollama

O LM Studio é o motor do Bancada: o projeto só consome a API e a CLI dele (`lms`) e não reimplementa
inferência. **Observação:** se o LM Studio não conseguir rodar algum modelo, o Ollama parece conseguir.
É o caso, por exemplo, de uma arquitetura de decisão que o runtime embutido do LM Studio ainda não traz.
O `llama-server` do próprio llama.cpp também documenta o endpoint `/v1/systemone` para essas arquiteturas.
A camada de motores do Bancada é isolada (`src/bancada/engines/`), então um adaptador para o Ollama é uma
adição contida. Os detalhes estão em [docs/engines.md](docs/engines.md).

## Projeto

- [CONTRIBUTING.md](CONTRIBUTING.md) explica a preparação do ambiente, as verificações e os Conventional
  Commits, e mostra como adicionar um modelo ou um benchmark.
- [SECURITY.md](SECURITY.md) traz o modelo de ameaças (só local) e como reportar uma vulnerabilidade em privado.
- O app web fica em [`web/`](web/) e é feito em React 19, TypeScript e Vite. Tem inglês e português,
  tema claro e escuro, e modo de demonstração (`?mock=1`).

## Licença

O código é [Apache-2.0](LICENSE). Modelos e datasets mantêm as licenças próprias, que aparecem no app e na
documentação:
- vários modelos da Liquid AI usam a LFM Open License, que limita o uso comercial por empresas maiores;
- o AG News é só para pesquisa não comercial.

Confira a licença antes de usar um resultado comercialmente.
