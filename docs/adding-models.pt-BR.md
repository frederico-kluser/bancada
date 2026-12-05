# Adicionar e remover modelos

O Bancada vem com 13 modelos escolhidos a dedo, mas o catálogo é seu: você pode adicionar qualquer
modelo GGUF que o LM Studio carregue, qualquer checkpoint GLiNER2, e tirar da lista os modelos que não
quiser ver.

Há dois jeitos de adicionar — por **link do Hugging Face** ou por um **arquivo que já está neste
computador** — e os dois funcionam no app (Modelos → **Adicionar modelo**) e no terminal
(`bancada add …`). Os dois gravam um arquivo TOML pequeno na sua pasta de catálogo, e os dois deixam a
decisão de baixar os pesos para você.

- [A. Pelo link do Hugging Face](#a-pelo-link-do-hugging-face)
- [B. Com as informações do modelo e o arquivo](#b-com-as-informações-do-modelo-e-o-arquivo)
- [C. Editar o catálogo à mão](#c-editar-o-catálogo-à-mão)
- [D. Remover e restaurar](#d-remover-e-restaurar)
- [E. Onde fica cada coisa](#e-onde-fica-cada-coisa)
- [F. Propor um modelo para o catálogo embutido](#f-propor-um-modelo-para-o-catálogo-embutido)

## A. Pelo link do Hugging Face

### No app

1. **Modelos** → **Adicionar modelo** → aba **Link do Hugging Face**.
2. Cole o link e clique em **Consultar** (ou Enter).
3. Confira a pré-visualização, ajuste o nome ou o arquivo padrão se quiser, e clique em
   **Adicionar ao meu catálogo**. Marque **Baixar agora** para o download começar na hora.

### No terminal

```bash
uv run bancada add https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF
uv run bancada add LiquidAI/LFM2.5-350M-GGUF --quant Q4_K_M --download
```

### Quais links funcionam

| Você cola | O Bancada usa |
|---|---|
| `https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF` | esse repositório |
| `huggingface.co/LiquidAI/LFM3-1.7B-GGUF` | a mesma coisa |
| `hf.co/LiquidAI/LFM3-1.7B-GGUF` | a mesma coisa |
| `LiquidAI/LFM3-1.7B-GGUF` | a mesma coisa |
| `https://huggingface.co/…/blob/main/LFM3-1.7B-Q8_0.gguf` | o repositório, com esse arquivo como padrão |
| `https://huggingface.co/…/resolve/main/sub/model-Q4_K_M.gguf` | a mesma coisa |

Links de `datasets/` e `spaces/` são recusados com uma explicação: o Bancada faz benchmark de modelos.

### O que o Bancada lê do Hub

Uma chamada a `https://huggingface.co/api/models/{dono}/{nome}` e outra à árvore de arquivos:

- **Nome**, tirado do repositório sem o `-GGUF` (`LFM3-1.7B-GGUF` → `LFM3 1.7B`).
- **Fabricante**, pela organização do modelo base.
- **Parâmetros**, de `gguf.total`; um checkpoint GLiNER2 usa `safetensors.total`. Se o Hub não informa,
  o Bancada estima pelo tamanho do arquivo e avisa.
- **Data de lançamento**: o `createdAt` do **modelo base** quando o repositório é uma reconversão GGUF,
  e o do próprio repositório nos outros casos.
- **Licença**, do cartão do modelo (`lfm1.0` → "LFM Open License v1.0").
- **Idiomas** e **modalidades** (um arquivo `mmproj-*` significa entrada de imagem).
- **Tipo e motor**: `gguf.decision_type` (por exemplo `lfm3-d1`) faz dele um modelo de **decisão** que
  roda pela API System One do LM Studio; um `model_type` ou tag `gliner2` faz dele um modelo de
  **decisão** do motor GLiNER2 em processo; o resto é **LLM**.
- **Descrição**: o primeiro parágrafo do cartão do modelo, sem links nem badges.

### Escolher a quantização

Todo arquivo `.gguf` do repositório aparece com o tamanho real. O Bancada marca um como padrão:

1. **Q8_0**, depois Q6_K, depois Q5_K_M, depois Q4_K_M — a não ser que o modelo passe de 4B, e aí
   Q4_K_M vem primeiro.
2. Se o link apontava para um arquivo (`/blob/main/…`), esse arquivo ganha.

Projetores de visão (`mmproj-*`) e arquivos divididos (`…-00001-of-00002.gguf`) ficam de fora. Quando
dois arquivos dariam o mesmo rótulo (`QAD-Q4_0` e `Q4_0`), o Bancada usa o nome sem o prefixo comum,
para você conseguir diferenciar na lista.

Troque no app em **Arquivo padrão**, ou no terminal com `--quant Q4_K_M`.

### Repositórios *gated* e privados

O Hugging Face responde `401` tanto para "não existe" quanto para "você não pode ver", então o Bancada
diz as duas coisas:

> That repository does not exist on Hugging Face, or it is private or gated.

Para um modelo *gated*, abra a página dele, aceite os termos, e cole um token do Hugging Face em
**Configurações** (ou defina `HF_TOKEN`) e tente de novo. O token fica neste computador e nunca vai para
o navegador.

### Repositórios sem GGUF

Alguns repositórios publicam só safetensors (`Qwen/Qwen3.5-0.8B`, por exemplo). O LM Studio não carrega
isso, então o Bancada não adiciona. Em vez disso explica o motivo e lista os repositórios GGUF do mesmo
modelo, do melhor para o pior — o do próprio fabricante, depois `lmstudio-community`, `ggml-org`,
`unsloth` e `bartowski`. No app eles são botões: um clique troca o link e faz a consulta de novo.

### Avisos, que nunca bloqueiam

O catálogo embutido só aceita modelos lançados em 2026 com até cerca de 2B de parâmetros. **Seus** modelos
não precisam seguir essa regra; o Bancada só avisa quando você sai dela:

- lançado antes de 2026;
- mais de cerca de 2B de parâmetros;
- licença não comercial;
- parâmetros estimados em vez de informados.

O modelo é adicionado de qualquer jeito.

### Se o modelo já estiver lá

Se o repositório — ou o modelo base dele — já está no catálogo, o Bancada diz qual é o id e para. Remova
aquela entrada antes se quiser mesmo adicionar de novo. Um modelo embutido **oculto** pode ser restaurado
no fim da página Modelos (`bancada restore <id>`).

## B. Com as informações do modelo e o arquivo

Use quando os pesos já estão neste computador e o Hugging Face não entra na história (um ajuste fino
privado, um modelo convertido, uma pasta que alguém te mandou).

### No app

1. **Modelos** → **Adicionar modelo** → aba **Arquivo neste computador**.
2. **Escolher um arquivo .gguf** ou **Escolher uma pasta GLiNER2**.

   O diálogo do próprio sistema abre **na frente do navegador**. Ele roda num processo Python separado e
   isolado no servidor; o navegador nunca manda um caminho, só o token que o servidor devolve para o
   arquivo que ele escolheu. Um diálogo por vez.

3. Confira o formulário já preenchido e clique em **Adicionar ao meu catálogo**.

### No terminal

```bash
uv run bancada add ~/Downloads/LFM2.5-350M-Q8_0.gguf
uv run bancada add ~/models/gliner2-tiny --kind decision --name "Meu GLiNER2"
```

O terminal não precisa de diálogo: o caminho é o argumento.

### Flags que corrigem o que foi lido

As mesmas flags valem para um link e para um arquivo; elas sobrepõem o que o Bancada detectou.

| Flag | O que define |
|---|---|
| `--name` | Nome exibido |
| `--kind llm\|decision` | Tipo do modelo (e as capacidades) |
| `--quant` | Arquivo padrão, para um link com vários GGUF |
| `--id` | Id do modelo (padrão: feito a partir do nome) |
| `--vendor` | Fabricante |
| `--params` | Parâmetros, em bilhões |
| `--license` | Nome da licença |
| `--released` | Data de lançamento, `AAAA-MM-DD` |
| `--description` | Uma ou duas frases |
| `--languages` | Códigos separados por vírgula, ex.: `en,pt` |
| `--download` | Baixa logo depois de adicionar |

### GGUF ou pasta GLiNER2

| | Arquivo GGUF | Pasta GLiNER2 |
|---|---|---|
| O que é | Um arquivo `.gguf` | Uma pasta com `config.json` e `model.safetensors` |
| Lido do cabeçalho | `general.name`, `general.file_type` (a quantização), `general.license`, `general.languages` e a forma de cada tensor — os parâmetros são a soma dos elementos | As formas dos tensores no `safetensors` (8 bytes com o tamanho do cabeçalho, depois um cabeçalho JSON) |
| Exige | Nada além | `config.json` com `model_type: "gliner2"` ou `Gliner2ForSchemaExtraction` em `architectures` |
| Roda em | LM Studio | Motor GLiNER2 em processo (PyTorch) |
| Tipo | LLM | Decisão (você pode mudar) |

Uma pasta que falha em qualquer uma das checagens é recusada com o motivo, nunca importada pela metade.

### O que acontece com o seu arquivo

Nada é movido nem apagado. O Bancada cria um *hard link* do arquivo na pasta dele — ou uma cópia quando o
sistema de arquivos não permite o link (outro disco, por exemplo):

| Modelo | Onde vai a cópia ligada |
|---|---|
| GGUF | `<pasta de modelos do LM Studio>/local/<id>/<arquivo>.gguf` |
| Pasta GLiNER2 | `~/.bancada/models/local/<id>/` (arquivo a arquivo, ignorando `.cache`) |

Hard link não ocupa espaço extra. Remover o modelo do Bancada apaga o link, e o original fica exatamente
onde estava, a não ser que você marque **Apagar também os arquivos** — que também só remove a cópia
ligada. Para uma cópia (não um link) vale o mesmo: só a cópia do Bancada é apagada.

A entrada do catálogo usa `hf_repo = "local/<id>"` e `source = "file"`, e é por isso que o cartão esconde
o botão de download e o link do Hugging Face: não há o que baixar.

## C. Editar o catálogo à mão

Cada modelo do seu catálogo é um arquivo TOML pequeno em `~/.bancada/catalog/`. Escreva um você mesmo, ou
edite o que o Bancada gravou — ele é relido assim que muda, sem reiniciar.

```toml
# ~/.bancada/catalog/meu-modelo.toml
[[models]]
id = "meu-modelo"                   # único, minúsculo: letras, dígitos, ".", "_" e "-"
name = "Meu Modelo 1B"
vendor = "Eu"
family = "Meu"
kind = "llm"                        # "llm" ou "decision"
params_b = 1.08
release_date = "2026-11-01"         # pode ficar vazio
license = "Apache-2.0"
languages = ["en", "pt"]
modalities = ["text"]               # ["text", "image"] para visão
description = "Uma ou duas frases que aparecem no cartão."
hf_repo = "eu/meu-modelo-GGUF"      # de onde vêm os pesos
homepage = "https://huggingface.co/eu/meu-modelo"
tags = ["reasoning"]
engine = "lmstudio"                 # "lmstudio" ou "gliner2"
adapter = "chat"                    # "chat", "systemone" ou "gliner2"
capabilities = ["mcq", "math", "classification", "decision", "speed"]
source = "file"                     # omita para um modelo do Hugging Face
why_included = "Opcional: por que você o tem."

[[models.files]]
quant = "Q8_0"
file = "Meu-Modelo-1B-Q8_0.gguf"
size_bytes = 1150000000             # opcional: ajuda a detectar download parcial
default = true

[[models.files]]
quant = "Q4_K_M"
file = "Meu-Modelo-1B-Q4_K_M.gguf"
```

### Pontuações publicadas

Adicione os números que os autores publicaram, para eles ficarem ao lado das suas medições. O `task_id`
é opcional e só vale para um benchmark que o Bancada roda (`mmlu-pro`, `gsm8k`, `fast-decisions`, …).

```toml
[[models.reference]]
benchmark = "MMLU-Pro"
task_id = "mmlu-pro"
value = 48.85
source = "https://huggingface.co/eu/meu-modelo"
note = "Cartão do modelo, modo thinking. O Bancada roda com o raciocínio desligado."
```

### Ocultar um modelo embutido à mão

`~/.bancada/catalog/hidden.toml` lista os ids dos modelos embutidos que você não quer ver:

```toml
hidden = ["lfm3-1.7b", "d1-omni-600m"]
```

Apague um id para o modelo voltar.

### Quando um arquivo está errado

O Bancada nunca cai por causa de um arquivo de catálogo ruim: ele reporta. Um arquivo quebrado aparece no
app no topo da página Modelos, e `bancada models` imprime `Catalog problem: …`. Causas comuns: TOML
inválido, id repetido, id que pertence a um modelo embutido, falta de `[[models.files]]`, ou `hf_repo` sem
uma `/`.

## D. Remover e restaurar

### Modelos embutidos são ocultados, nunca apagados

O catálogo curado mora dentro do pacote instalado, então "remover" um desses modelos escreve o id dele em
`hidden.toml`. Nada se perde: **Restaurar** no fim da página Modelos (ou `bancada restore <id>`) o traz de
volta.

### Seus modelos são apagados do catálogo

Remover um modelo que você adicionou apaga o arquivo TOML que o Bancada escreveu para ele. Os arquivos
continuam no disco, a não ser que você peça para irem junto.

### No app

O menu **⋯** do cartão do modelo → **Remover do catálogo** → confirme. A confirmação oferece
**Apagar também os arquivos (tamanho)** quando o modelo está no disco.

### No terminal

```bash
uv run bancada remove lfm3-1.7b             # embutido: fica oculto
uv run bancada remove meu-modelo            # seu: o arquivo do catálogo vai embora
uv run bancada remove meu-modelo --delete-files  # …e os pesos também
uv run bancada restore lfm3-1.7b            # traz um embutido de volta
```

O Bancada se recusa a remover um modelo que está baixando ou que faz parte de uma execução em andamento,
e diz o motivo. Cancele aquilo primeiro.

> O botão **Apagar** do cartão (o ícone de lixeira) é outra ação: apaga os arquivos baixados para liberar
> espaço e mantém o modelo no catálogo, para você baixar de novo depois.

## E. Onde fica cada coisa

| O quê | Onde |
|---|---|
| Seus modelos e o `hidden.toml` | `~/.bancada/catalog/` |
| Pesos GGUF | `<pasta de modelos do LM Studio>/<dono>/<repo>/`, e `…/local/<id>/` para modelos vindos de arquivo |
| Pesos GLiNER2 | `~/.bancada/models/<dono>/<repo>/`, e `~/.bancada/models/local/<id>/` para pastas importadas |
| Datasets | `~/.bancada/datasets/` |
| Execuções e leaderboard | `~/.bancada/runs/` |
| Logs | `~/.bancada/logs/bancada.log` |
| Configurações (inclusive o token do Hugging Face) | `~/.bancada/settings.json` |
| O catálogo embutido | `src/bancada/data/models.toml` no código-fonte |

Defina `BANCADA_HOME` para mover todo o `~/.bancada` para outro lugar; defina `LMSTUDIO_HOME` para
apontar o Bancada para uma instalação do LM Studio fora do padrão.

## F. Propor um modelo para o catálogo embutido

A lista curada faz parte do repositório, então adicionar a ela é um pull request que muda
[`src/bancada/data/models.toml`](../src/bancada/data/models.toml) (e as tabelas de
[docs/models.md](models.md)). As regras:

1. **Lançado em 2026.** `release_date` é a data de criação do repositório no Hugging Face (do modelo base,
   quando o repositório é uma conversão GGUF).
2. **Até cerca de 2B de parâmetros**, contando tudo o que está nos safetensors: embeddings e codificadores
   de visão inclusive. Os badges do Hub arredondam, então confira `safetensors.total` ou `gguf.total`.
3. **Bom, com evidência.** LLMs vêm do
   [ranking tiny de modelos abertos da Artificial Analysis](https://artificialanalysis.ai/models/open-source/tiny);
   modelos de decisão, dos resultados publicados de Fast Decisions ou Decision Index.
4. **Roda aqui.** Arquivos GGUF que o LM Studio carrega, checkpoints `gliner2` para o motor em processo,
   ou um modelo `d1` da Liquid AI pela API System One. Repositórios do fabricante são preferidos aos
   reenvios.
5. **Licença aberta.** Licenças não comerciais ficam de fora.

Para cada modelo: todos os tamanhos de `[[models.files]]` tirados da API de árvore de arquivos, as
pontuações publicadas em `[[models.reference]]` com a URL da fonte, e uma frase em `why_included`. Os
modelos considerados e recusados entram na tabela "Considered and left out" de `docs/models.md`, com o
motivo.

Você não precisa de um PR para usar um modelo você mesmo: a seção A ou a B já resolve, e ele não é
tocado pelas atualizações.
