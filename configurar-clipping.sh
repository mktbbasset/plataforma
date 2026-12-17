#!/bin/bash
# Configuração única do Clipping dos projetos. Roda no Cloud Shell, logado como dono do projeto.
# Não imprime a chave. Os passos são independentes: se algum falhar, rode o script de novo.
set -e
PROJ=marketing-bb-asset
SA=clipping-robo
EMAIL="$SA@$PROJ.iam.gserviceaccount.com"
REPO=mktbbasset/plataforma

gcloud config set project "$PROJ" -q
gcloud services enable iam.googleapis.com cloudresourcemanager.googleapis.com firestore.googleapis.com firebaserules.googleapis.com -q

# 1) Conta do robô: só lê e grava no Firestore (papel "Usuário do Cloud Datastore"); não mexe em hospedagem nem em contas de login.
gcloud iam service-accounts describe "$EMAIL" >/dev/null 2>&1 || gcloud iam service-accounts create "$SA" --display-name="Robo do Clipping (GitHub)" -q
gcloud projects add-iam-policy-binding "$PROJ" --member="serviceAccount:$EMAIL" --role="roles/datastore.user" --condition=None -q >/dev/null
rm -f /tmp/chave-clipping.json
gcloud iam service-accounts keys create /tmp/chave-clipping.json --iam-account="$EMAIL" -q
echo "ETAPA 1 OK: conta do robo e chave criadas"

# 2) Guarda a chave como segredo do GitHub e apaga o arquivo
echo "Agora o login do GitHub: aparece um codigo, aperte Enter e autorize no navegador."
gh auth login --hostname github.com --git-protocol https --web --scopes "repo,workflow"
gh auth setup-git
gh secret set FIREBASE_CLIPPING_KEY --repo "$REPO" < /tmp/chave-clipping.json
rm -f /tmp/chave-clipping.json
echo "ETAPA 2 OK: segredo guardado no GitHub e chave apagada do Cloud Shell"

# 3) Copia as regras atuais do Firestore para o repositorio (as regras nao sao segredo) e envia o fluxo do robo
cd ~
[ -d plataforma ] || git clone -q "https://github.com/$REPO" plataforma
cd ~/plataforma
git config user.name "mktbbasset"
git config user.email "mktbbasset@gmail.com"
git pull --rebase -q origin main
TOKEN=$(gcloud auth print-access-token)
RS=$(curl -s -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: $PROJ" "https://firebaserules.googleapis.com/v1/projects/$PROJ/releases/cloud.firestore" | python3 -c "import sys,json;print(json.load(sys.stdin)['rulesetName'])")
curl -s -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: $PROJ" "https://firebaserules.googleapis.com/v1/$RS" | python3 -c "import sys,json;d=json.load(sys.stdin);sys.stdout.write(d['source']['files'][0]['content'])" > firestore.rules.atual
echo "Regras atuais copiadas: $(wc -l < firestore.rules.atual) linhas"

mkdir -p .github/workflows
cat > .github/workflows/clipping.yml <<'EOY'
name: Clipping dos projetos
on:
  schedule:
    - cron: '17 10,20 * * *'
  workflow_dispatch:
    inputs:
      dias:
        description: 'Quantos dias para tras buscar (3 = rotina; 190 = carga dos ultimos 6 meses)'
        default: '3'
concurrency:
  group: clipping
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  buscar:
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci --prefix clipping --no-audit --no-fund
      - run: node clipping/robo.mjs --dias "$DIAS"
        env:
          DIAS: ${{ github.event.inputs.dias || '3' }}
          FIREBASE_CLIPPING_KEY: ${{ secrets.FIREBASE_CLIPPING_KEY }}
EOY
git add .github/workflows/clipping.yml firestore.rules.atual
git commit -q -m "Clipping: fluxo do robô (2 vezes por dia) e cópia das regras atuais do Firestore"
git push origin HEAD:main
echo "ETAPA 3 OK: fluxo do robo e regras atuais enviados ao GitHub"

# 4) Primeira carga: ultimos 6 meses
for i in 1 2 3 4 5 6; do
  sleep 8
  if gh workflow run clipping.yml --repo "$REPO" -f dias=190; then echo "ETAPA 4 OK: carga dos ultimos 6 meses iniciada"; break; fi
done
yes | gh auth logout --hostname github.com || true
echo "FIM"
