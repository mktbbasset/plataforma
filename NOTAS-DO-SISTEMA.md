# Notas do sistema "Promoção e patrocínio" (BB Asset)

Última atualização: 16/12/2026. Este arquivo existe para que qualquer conversa nova com o Claude (ou qualquer pessoa) consiga retomar o trabalho sem depender da memória de uma conversa antiga. Não coloque senhas nem chaves aqui: o repositório é público.

## O que é

Um sistema web de uma página só (`index.html`, JavaScript puro, sem framework) para a equipe de marketing gerir projetos de promoção e patrocínio. Tem também a página pública de brindes (`brindes.html`), usada pela equipe e pelo formulário aberto ao público.

Dono e pessoa que pede as mudanças: Paulo (analista de marketing da BB Asset). O Claude sobe as atualizações direto neste repositório quando Paulo pede.

## Onde cada coisa fica

- **Código:** este repositório, `mktbbasset/plataforma`, ramo `main`.
- **Site no ar:** Vercel, projeto `mktbbasset`, endereço `mktbbasset.vercel.app`. Cada envio para o `main` publica sozinho, em 1 a 2 minutos.
- **Dados e login:** Firebase, projeto `marketing-bb-asset` (Firestore + login por e-mail e senha). Os dados NÃO ficam no repositório.
- **Projeto antigo:** o projeto `mktbbasset-antigo` no Vercel (conta anterior) ainda existe. A ideia é apagá-lo depois de 1 a 2 dias de uso normal do endereço novo.

Outros arquivos no repositório (jogos de ativação, como Tourinho Turbo e Prodist Turbo, e uma versão antiga da gestão de projetos) não fazem parte do sistema principal.

## Regras combinadas

1. A etiqueta de versão (`VERSAO`) em `index.html` fica em `'2.7'` de propósito. Não mexer sem Paulo pedir.
2. Quando uma mudança alterar as regras do Firestore, publicar as regras primeiro e só depois o HTML. O arquivo `firestore.rules` não está neste repositório (conferido em 16/12/2026); perguntar a Paulo onde está a cópia atual antes de mudar regras.
3. Só enviar para o repositório com o "pode" explícito de Paulo, a cada vez.
4. Ser sempre honesto sobre os testes: eles rodam no Playwright com um Firestore simulado (mock). NÃO são o emulador oficial do Google nem o Firebase real. Login e formulário público precisam ser testados por Paulo no site de verdade.
5. Responder a Paulo em português do Brasil, em linguagem simples, sem jargão. Ele usa muito o celular. Textos longos em prosa, com títulos em negrito, não em caixa de código.
6. Nunca inventar fatos, citações, livros, artigos, links ou dados.

## Radar semanal (aba Radar)

A aba reúne cases, notícias e artigos de marketing e marca, em português, com link para o original. Nada é publicado sem a revisão de Paulo.

Como funciona toda semana:
1. Toda segunda, 7h23 (São Paulo), a tarefa agendada "Radar semanal de marketing e marca" pesquisa 2 a 3 itens, lê as fontes e manda a Paulo um arquivo `radar-AAAA-MM-DD.json` e o mesmo conteúdo em um bloco de texto para copiar.
2. Paulo copia o bloco, cola numa conversa com o Claude e escreve "sobe o radar".
3. O Claude confere o JSON (válido, trecho literal de no máximo 14 palavras, links, itens repetidos), grava só o arquivo `radar-pendente.json` na raiz e envia para o `main`.
4. Em 1 a 2 minutos, ao abrir a aba Radar, um gestor vê o aviso "Chegou o pacote da semana". Clica em "Revisar itens", escolhe e usa "Publicar selecionados".

Por que o Claude sobe o arquivo e a tarefa agendada não: as tarefas agendadas não conseguem gravar neste repositório (o acesso é recusado). Isso foi testado em 15 e 16/12/2026. O envio funcionou a partir de uma conversa normal com o Claude. Em conversa nova, o acesso ao repositório ainda não foi testado: conferir antes de contar com ele.

Plano B: o botão "Importar pacote da semana" na própria aba Radar aceita o arquivo ou o texto do JSON.

Miniaturas: cada item sempre mostra um cartão do sistema (ícone, tipo e veículo). Se houver o campo `imagem` (endereço https) e ela carregar, a capa aparece por cima; se falhar, o cartão genérico continua. O sistema guarda só o endereço, nunca copia a imagem. As imagens pertencem aos veículos. A tarefa agendada deixa `imagem` vazio, porque não consegue conferir se carrega. Paulo pode colar um endereço pelo botão "Editar".

No código (`index.html`): `normRadar`, `rdThumb`, `radarCard`, `modalRadar`, `rdParse`, `rdProblemas`; `RADAR_IMAGENS` guarda capas de itens antigos por link, sem gravar no Firestore.

## Avaliação de patrocínios (avaliacao.html)

Página separada, criada em 21/12/2026 e atualizada no mesmo dia para a régua versão 2. A régua classifica o projeto por natureza (F1 cultura, F2 grande evento, F3 mídia, F4 relacionamento, F5 social), aplica filtros eliminatórios e duas camadas de notas: qualidade da propriedade (Q1–Q9, pesos por natureza) e aderência à BB Asset (A1–A8, perfil padrão ou social). Depois vêm a eficiência (custo por pessoa efetiva contra a meta da natureza, com grau de confiança do dado A/B/C), o risco (cinco dimensões), o Índice de Viabilidade e a matriz Q × A. A página também faz teste de sensibilidade e emite alertas. Usa o mesmo login e o mesmo Firebase do sistema principal; quem não está logado é mandado para `index.html`. Perfis admin, gestor e analista editam; leitura só vê; brindes não entra.

- Dados: coleção `avaliacoes` no Firestore. Regra (enviada a Paulo em 22/12/2026, dentro do arquivo completo de regras, versão 2.2): `match /avaliacoes/{id} { allow read: if membro(); allow write: if escritor(); }`, usando as funções que já existem nas regras. Enquanto a regra não estiver publicada, a página avisa que o Firebase recusou a leitura.
- Preenchimento automático: o botão "Copiar comando para IA" gera um comando que qualquer IA usa junto com o PDF da proposta para devolver um JSON (campos `projeto`, `custos`, `publico`, `filtros`, `qualidade`, `aderencia`, `risco`, `contrato`, `evidencias`, `pendencias`); "Importar preenchimento" aceita esse JSON (ou o que o Claude gerar na conversa) e ainda entende o formato antigo. O que vem de IA fica marcado como pré-preenchido.
- Os parâmetros estão no início do script: `ORC_INC` (verba incentivada, R$ 23 mi), `ORC_DIR` (patrocínio direto, R$ 11,35 mi), `LIMITE_CONC` (30%, desde 22/12/2026; antes 10%), `NATUREZAS` (metas), `QUALIDADE`, `PESOS_Q`, `ADERENCIA`, `PESOS_A`, `RISCOS`, `GRAUS`, `FILTROS` e `DECISOES`.
- Avaliações salvas na régua antiga (`metodo: 'v1'`) aparecem marcadas no ranking; ao abrir, as notas com correspondência são convertidas e a avaliação é salva como `v2`.
- Concentração (22/12/2026): o custo é separado em parte incentivada e parte direta (campo "Parte em patrocínio direto", `custoDireto`; a ativação conta como direta). Cada parte é comparada com 30% da sua verba: até R$ 6,9 mi no incentivado e R$ 3,4 mi no direto. Acima disso aparece um alerta, e o filtro de concentração pede decisão expressa da diretoria. O campo novo não exige mudança na regra do Firestore.
- A página não altera `index.html` nem as coleções do sistema principal.

## Pendências conhecidas (16/12/2026)

- Paulo testar o login e o formulário público de brindes no endereço novo.
- Apagar o projeto antigo `mktbbasset-antigo` no Vercel depois de 1 a 2 dias de uso normal.
- Decidir: desativar o GitHub Pages ou adicionar `mktbbasset.github.io` aos domínios autorizados do Firebase.
- Manter os dois donos do Firebase até tudo estar verificado.
- Pedido de TI para login com conta Microsoft: oferecido, sem decisão.
- Erro "Acesso desativado" ao entrar com o avatar: não resolvido.
- Recarregar a planilha de Indicadores 2026; a falha por tempo esgotado da rodada 4 nunca foi conferida de novo; carga do PAC com "Substituir tudo".

## Como abrir uma conversa nova com o Claude

Escreva algo como: "Vou mexer no sistema Promoção e patrocínio, repositório mktbbasset/plataforma. Leia o NOTAS-DO-SISTEMA.md primeiro e confira se você consegue enviar arquivos para o repositório." Se o acesso falhar, o Claude avisa e o trabalho segue com arquivos entregues a Paulo para ele subir à mão.
